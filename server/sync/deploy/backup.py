#!/usr/bin/env python3
"""Nightly backup of the family sync database (docs/sync-famille.md §7.3), kept on the VPS.

A consistent snapshot through sqlite3's backup API (the sqlite3 CLI is not installed), gzip,
then symmetric encryption by gpg (AES256) with the passphrase of /etc/arivo-sync/backup.key.
The base only holds ciphertexts already; this second layer is for when the copies leave the
VPS (external storage still to be chosen). Rotation: 7 daily copies and 4 weekly (Sundays).

    backup.py                       make today's backup and rotate
    backup.py --restore FILE OUT    decrypt FILE into the SQLite file OUT (never over the live base)
"""
from __future__ import annotations

import argparse
import gzip
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

DB = Path(os.environ.get('ARIVO_SYNC_DB', '/var/lib/arivo-sync/sync.db'))
DIR = Path(os.environ.get('ARIVO_SYNC_BACKUPS', '/var/backups/arivo-sync'))
KEY = Path(os.environ.get('ARIVO_SYNC_BACKUP_KEY', '/etc/arivo-sync/backup.key'))
KEEP = {'daily': 7, 'weekly': 4}


def gpg(args: list[str], src: Path, dst: Path) -> None:
    with tempfile.TemporaryDirectory() as home:
        subprocess.run(
            ['gpg', '--homedir', home, '--batch', '--yes', '--quiet', '--pinentry-mode', 'loopback',
             '--passphrase-file', str(KEY), *args, '--output', str(dst), str(src)],
            check=True,
        )


def backup() -> Path:
    stamp = datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')
    (DIR / 'daily').mkdir(parents=True, exist_ok=True, mode=0o700)
    (DIR / 'weekly').mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.TemporaryDirectory(dir=DIR) as tmp:
        snap = Path(tmp) / 'sync.db'
        src = sqlite3.connect(f'file:{DB}?mode=ro', uri=True)
        dst = sqlite3.connect(snap)
        try:
            src.backup(dst)
            if dst.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise RuntimeError('snapshot failed its integrity check')
        finally:
            dst.close()
            src.close()
        packed = Path(tmp) / 'sync.db.gz'
        with open(snap, 'rb') as f, gzip.open(packed, 'wb') as g:
            shutil.copyfileobj(f, g)
        out = DIR / 'daily' / f'sync-{stamp}.db.gz.gpg'
        gpg(['--symmetric', '--cipher-algo', 'AES256'], packed, out)
    os.chmod(out, 0o600)
    if datetime.now(timezone.utc).weekday() == 6:
        shutil.copy2(out, DIR / 'weekly' / out.name)
    for kind, keep in KEEP.items():
        for old in sorted((DIR / kind).glob('sync-*.db.gz.gpg'))[:-keep]:
            old.unlink()
    return out


def restore(file: Path, out: Path) -> None:
    if out.resolve() == DB.resolve():
        sys.exit('refusing to write over the live base: restore elsewhere, stop the service, then move it')
    with tempfile.TemporaryDirectory() as tmp:
        packed = Path(tmp) / 'sync.db.gz'
        gpg(['--decrypt'], file, packed)
        with gzip.open(packed, 'rb') as g, open(out, 'wb') as f:
            shutil.copyfileobj(g, f)
    con = sqlite3.connect(out)
    try:
        print(con.execute('PRAGMA integrity_check').fetchone()[0], con.execute('SELECT count(*) FROM families').fetchone()[0], 'families')
    finally:
        con.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--restore', nargs=2, metavar=('FILE', 'OUT'), type=Path)
    args = parser.parse_args()
    if args.restore:
        restore(*args.restore)
    else:
        print(backup())


if __name__ == '__main__':
    main()
