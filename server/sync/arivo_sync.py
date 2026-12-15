#!/usr/bin/env python3
"""Relay of the Arivo family sync (docs/sync-famille.md §5).

The server only sees opaque record ids (kid), clocks (hlc) and ciphertexts (blob): the
phones encrypt everything with the family key (§6). It keeps the latest version of each
record and hands them out in the order they were written (seq, the family's cursor).

Python 3 standard library only (http.server + sqlite3), like ../download-counter.py:
nothing to install on the VPS. Behind Apache (reverse proxy on 127.0.0.1), one SQLite file
in WAL mode, writes serialized by a lock (a few families, a few MB each).

    arivo_sync.py [--host 127.0.0.1] [--port 8790] [--db /var/lib/arivo-sync/sync.db]

Environment: ARIVO_SYNC_DB, ARIVO_SYNC_ORIGINS (comma-separated origins allowed by CORS,
for the PWA), ARIVO_SYNC_TRUST_PROXY=1 (client IP from X-Forwarded-For when the peer is
local), ARIVO_SYNC_MAX_FAMILIES, ARIVO_SYNC_QUOTA (bytes per family).

Logs: method, path, status and duration; never a body, a token or a key.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

FAMILY_ID = re.compile(r'^[A-Za-z0-9_-]{22}$')
# 32 bytes in base64url without padding: auth keys, kids, tokens, invites.
KEY32 = re.compile(r'^[A-Za-z0-9_-]{43}$')
HLC = re.compile(r'^\d{13}-\d{4}-[0-9a-z]{0,32}$')
B64URL = re.compile(r'^[A-Za-z0-9_-]*$')

# nonce (24) + tag (16): the smallest possible blob.
MIN_BLOB = 40
# Invoices photos travel in their own records (§4.4): 1 MB, the rest is far smaller.
MAX_BLOB = 1024 * 1024
MAX_LABEL = 512
MAX_BODY = 16 * 1024 * 1024
PUSH_MAX = 200
PULL_MAX = 500
INVITE_TTL = 10 * 60
MAX_DEVICES = 20
MAX_INVITES = 10


class HttpError(Exception):
    def __init__(self, status: int, code: str):
        super().__init__(code)
        self.status = status
        self.code = code


def now_iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def b64decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + '=' * (-len(text) % 4))


def b64encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def new_token() -> str:
    return b64encode(secrets.token_bytes(32))


class RateLimiter:
    """Token buckets: `burst` requests at once, then `rate` per second, per key."""

    def __init__(self, rate: float, burst: float, clock=time.monotonic):
        self.rate = rate
        self.burst = burst
        self.clock = clock
        self.buckets: dict[str, tuple[float, float]] = {}
        self.lock = threading.Lock()

    def allow(self, key: str) -> bool:
        with self.lock:
            now = self.clock()
            if len(self.buckets) > 10000:
                full = self.burst / self.rate
                self.buckets = {k: v for k, v in self.buckets.items() if now - v[1] < full}
            tokens, last = self.buckets.get(key, (self.burst, now))
            tokens = min(self.burst, tokens + (now - last) * self.rate)
            if tokens < 1:
                self.buckets[key] = (tokens, now)
                return False
            self.buckets[key] = (tokens - 1, now)
            return True


SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  auth_hash TEXT NOT NULL,
  next_seq INTEGER NOT NULL DEFAULT 1,
  bytes INTEGER NOT NULL DEFAULT 0,
  created_at TEXT
);
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  label_enc TEXT,
  created_at TEXT,
  last_seen TEXT,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS devices_family ON devices(family_id);
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  expires_at REAL NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS records (
  family_id TEXT NOT NULL,
  kid TEXT NOT NULL,
  seq INTEGER NOT NULL,
  hlc TEXT NOT NULL,
  blob BLOB NOT NULL,
  device_id TEXT,
  PRIMARY KEY (family_id, kid)
);
CREATE INDEX IF NOT EXISTS records_seq ON records(family_id, seq);
"""


class App:
    """The API (docs §5.3) on one SQLite file. `handle` is the whole server minus HTTP."""

    def __init__(self, db_path: str, clock=time.time, max_families: int = 1000, quota: int = 200 * 1024 * 1024):
        self.clock = clock
        self.max_families = max_families
        self.quota = quota
        self.lock = threading.Lock()
        self.db = sqlite3.connect(db_path, check_same_thread=False, isolation_level=None)
        self.db.execute('PRAGMA journal_mode = WAL')
        self.db.execute('PRAGMA synchronous = NORMAL')
        self.db.executescript(SCHEMA)
        self.db.execute('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', ('server_epoch', str(uuid.uuid4())))
        self.epoch = self.db.execute("SELECT value FROM meta WHERE key = 'server_epoch'").fetchone()[0]
        self.per_ip = RateLimiter(rate=5, burst=120)
        self.per_device = RateLimiter(rate=2, burst=60)
        # Creating, joining: what a stolen invite or a guessed key would need.
        self.auth_per_ip = RateLimiter(rate=1 / 30, burst=10)

    def close(self):
        self.db.close()

    # HTTP-free entry point

    def handle(self, method: str, target: str, headers: dict, body: bytes, ip: str) -> tuple[int, dict]:
        """(status, JSON payload) of a request; every payload carries server_epoch."""
        try:
            if not self.per_ip.allow(ip):
                raise HttpError(429, 'rate_limited')
            payload = self.route(method, target, headers, body, ip)
            return 200, {**payload, 'server_epoch': self.epoch}
        except HttpError as e:
            return e.status, {'error': e.code, 'server_epoch': self.epoch}

    def route(self, method: str, target: str, headers: dict, body: bytes, ip: str) -> dict:
        url = urlsplit(target)
        path = url.path.rstrip('/')
        if method == 'GET' and path == '/v1/health':
            return {'ok': True}
        if method == 'POST' and path == '/v1/families':
            return self.create_family(self.json(body), ip)
        if method == 'POST' and path == '/v1/join':
            return self.join(self.json(body), ip)
        m = re.fullmatch(r'/v1/families/([A-Za-z0-9_-]{22})/invites', path)
        if method == 'POST' and m:
            return self.invite(self.device(headers), m.group(1))
        if method == 'POST' and path == '/v1/push':
            return self.push(self.device(headers), self.json(body))
        if method == 'GET' and path == '/v1/pull':
            return self.pull(self.device(headers), parse_qs(url.query))
        if method == 'GET' and path == '/v1/devices':
            return self.devices(self.device(headers))
        m = re.fullmatch(r'/v1/devices/([0-9a-f-]{36})', path)
        if method == 'DELETE' and m:
            return self.revoke(self.device(headers), m.group(1))
        raise HttpError(404, 'not_found')

    @staticmethod
    def json(body: bytes) -> dict:
        try:
            data = json.loads(body or b'{}')
        except (ValueError, UnicodeDecodeError):
            raise HttpError(400, 'bad_json') from None
        if not isinstance(data, dict):
            raise HttpError(400, 'bad_json')
        return data

    def device(self, headers: dict) -> sqlite3.Row:
        """The calling device, from `Authorization: Bearer <device_token>`."""
        auth = headers.get('authorization') or ''
        token = auth[7:] if auth.lower().startswith('bearer ') else ''
        if not KEY32.match(token):
            raise HttpError(401, 'unauthorized')
        with self.lock:
            row = self.db.execute(
                'SELECT id, family_id, revoked FROM devices WHERE token_hash = ?', (sha256(token),)
            ).fetchone()
            if row is None:
                # Unknown token: the server was emptied or replaced, the phone re-creates the family (§7.2).
                raise HttpError(401, 'unknown_device')
            if row[2]:
                raise HttpError(403, 'revoked')
            if not self.per_device.allow(row[0]):
                raise HttpError(429, 'rate_limited')
            self.db.execute('UPDATE devices SET last_seen = ? WHERE id = ?', (now_iso(self.clock()), row[0]))
        return row

    @staticmethod
    def label(data: dict):
        label = data.get('label')
        if label is None:
            return None
        if not isinstance(label, str) or len(label) > MAX_LABEL or not B64URL.match(label):
            raise HttpError(400, 'bad_label')
        return label

    def add_device(self, family_id: str, label) -> dict:
        """Called inside a write transaction."""
        active = self.db.execute(
            'SELECT COUNT(*) FROM devices WHERE family_id = ? AND revoked = 0', (family_id,)
        ).fetchone()[0]
        if active >= MAX_DEVICES:
            raise HttpError(409, 'too_many_devices')
        device_id = str(uuid.uuid4())
        token = new_token()
        stamp = now_iso(self.clock())
        self.db.execute(
            'INSERT INTO devices (id, family_id, token_hash, label_enc, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?)',
            (device_id, family_id, sha256(token), label, stamp, stamp),
        )
        return {'family_id': family_id, 'device_id': device_id, 'device_token': token}

    def write(self):
        return Transaction(self)

    # Routes

    def create_family(self, data: dict, ip: str) -> dict:
        """Creates the family, or adds a device to it when the auth key matches: a phone
        re-creates its family on an emptied server this way (§7.2)."""
        if not self.auth_per_ip.allow(ip):
            raise HttpError(429, 'rate_limited')
        family_id, auth_key = data.get('family_id'), data.get('auth_key')
        if not isinstance(family_id, str) or not FAMILY_ID.match(family_id):
            raise HttpError(400, 'bad_family_id')
        if not isinstance(auth_key, str) or not KEY32.match(auth_key):
            raise HttpError(400, 'bad_auth_key')
        label = self.label(data)
        with self.write():
            row = self.db.execute('SELECT auth_hash FROM families WHERE id = ?', (family_id,)).fetchone()
            if row is None:
                if self.db.execute('SELECT COUNT(*) FROM families').fetchone()[0] >= self.max_families:
                    raise HttpError(503, 'full')
                self.db.execute(
                    'INSERT INTO families (id, auth_hash, created_at) VALUES (?, ?, ?)',
                    (family_id, sha256(auth_key), now_iso(self.clock())),
                )
            elif not secrets.compare_digest(row[0], sha256(auth_key)):
                raise HttpError(403, 'forbidden')
            return self.add_device(family_id, label)

    def join(self, data: dict, ip: str) -> dict:
        """With a one-time invite (QR of a member), or with the auth key (the 12 words)."""
        if not self.auth_per_ip.allow(ip):
            raise HttpError(429, 'rate_limited')
        label = self.label(data)
        invite = data.get('invite')
        if invite is None:
            family_id, auth_key = data.get('family_id'), data.get('auth_key')
            if not isinstance(family_id, str) or not FAMILY_ID.match(family_id):
                raise HttpError(400, 'bad_family_id')
            if not isinstance(auth_key, str) or not KEY32.match(auth_key):
                raise HttpError(400, 'bad_auth_key')
            with self.write():
                row = self.db.execute('SELECT auth_hash FROM families WHERE id = ?', (family_id,)).fetchone()
                if row is None:
                    raise HttpError(404, 'unknown_family')
                if not secrets.compare_digest(row[0], sha256(auth_key)):
                    raise HttpError(403, 'forbidden')
                return self.add_device(family_id, label)
        if not isinstance(invite, str) or not KEY32.match(invite):
            raise HttpError(400, 'bad_invite')
        with self.write():
            row = self.db.execute(
                'SELECT family_id, expires_at, used FROM invites WHERE token_hash = ?', (sha256(invite),)
            ).fetchone()
            if row is None or row[2] or row[1] < self.clock():
                raise HttpError(403, 'bad_invite')
            self.db.execute('UPDATE invites SET used = 1 WHERE token_hash = ?', (sha256(invite),))
            return self.add_device(row[0], label)

    def invite(self, device: sqlite3.Row, family_id: str) -> dict:
        if device[1] != family_id:
            raise HttpError(403, 'forbidden')
        token = new_token()
        now = self.clock()
        with self.write():
            self.db.execute('DELETE FROM invites WHERE expires_at < ? OR used = 1', (now,))
            pending = self.db.execute('SELECT COUNT(*) FROM invites WHERE family_id = ?', (family_id,)).fetchone()[0]
            if pending >= MAX_INVITES:
                raise HttpError(429, 'too_many_invites')
            self.db.execute(
                'INSERT INTO invites (token_hash, family_id, expires_at) VALUES (?, ?, ?)',
                (sha256(token), family_id, now + INVITE_TTL),
            )
        return {'invite': token, 'expires_at': now_iso(now + INVITE_TTL)}

    def push(self, device: sqlite3.Row, data: dict) -> dict:
        """Keeps a version only if its clock is newer than the stored one. An older one is
        `stale`: the phone gets the newer one at its next pull. The same one again is accepted."""
        records = data.get('records')
        if not isinstance(records, list) or len(records) > PUSH_MAX:
            raise HttpError(400, 'bad_records')
        parsed = []
        for r in records:
            if not isinstance(r, dict):
                raise HttpError(400, 'bad_records')
            kid, hlc, blob = r.get('kid'), r.get('hlc'), r.get('blob')
            if not isinstance(kid, str) or not KEY32.match(kid):
                raise HttpError(400, 'bad_kid')
            if not isinstance(hlc, str) or not HLC.match(hlc):
                raise HttpError(400, 'bad_hlc')
            if not isinstance(blob, str) or not B64URL.match(blob) or len(blob) % 4 == 1:
                raise HttpError(400, 'bad_blob')
            raw = b64decode(blob)
            if len(raw) < MIN_BLOB:
                raise HttpError(400, 'bad_blob')
            if len(raw) > MAX_BLOB:
                raise HttpError(413, 'blob_too_large')
            parsed.append((kid, hlc, raw))
        family_id = device[1]
        accepted, stale = [], []
        with self.write():
            seq, used = self.db.execute(
                'SELECT next_seq, bytes FROM families WHERE id = ?', (family_id,)
            ).fetchone()
            for kid, hlc, raw in parsed:
                old = self.db.execute(
                    'SELECT hlc, LENGTH(blob) FROM records WHERE family_id = ? AND kid = ?', (family_id, kid)
                ).fetchone()
                if old is not None and old[0] >= hlc:
                    (accepted if old[0] == hlc else stale).append(kid)
                    continue
                used += len(raw) - (old[1] if old else 0)
                if used > self.quota:
                    raise HttpError(413, 'quota_exceeded')
                self.db.execute(
                    'INSERT INTO records (family_id, kid, seq, hlc, blob, device_id) VALUES (?, ?, ?, ?, ?, ?) '
                    'ON CONFLICT (family_id, kid) DO UPDATE SET seq = excluded.seq, hlc = excluded.hlc, '
                    'blob = excluded.blob, device_id = excluded.device_id',
                    (family_id, kid, seq, hlc, raw, device[0]),
                )
                seq += 1
                accepted.append(kid)
            self.db.execute('UPDATE families SET next_seq = ?, bytes = ? WHERE id = ?', (seq, used, family_id))
        return {'accepted': accepted, 'stale': stale}

    def pull(self, device: sqlite3.Row, query: dict) -> dict:
        try:
            after = int(query.get('after', ['0'])[0])
            limit = int(query.get('limit', [str(PULL_MAX)])[0])
        except ValueError:
            raise HttpError(400, 'bad_query') from None
        if after < 0 or not 1 <= limit <= PULL_MAX:
            raise HttpError(400, 'bad_query')
        with self.lock:
            rows = self.db.execute(
                'SELECT kid, seq, hlc, blob FROM records WHERE family_id = ? AND seq > ? ORDER BY seq LIMIT ?',
                (device[1], after, limit + 1),
            ).fetchall()
        more = len(rows) > limit
        rows = rows[:limit]
        return {
            'records': [{'kid': k, 'seq': s, 'hlc': h, 'blob': b64encode(b)} for k, s, h, b in rows],
            'next': rows[-1][1] if rows else after,
            'more': more,
        }

    def devices(self, device: sqlite3.Row) -> dict:
        with self.lock:
            rows = self.db.execute(
                'SELECT id, label_enc, created_at, last_seen, revoked FROM devices WHERE family_id = ? ORDER BY rowid',
                (device[1],),
            ).fetchall()
        return {
            'devices': [
                {'id': i, 'label': lbl, 'created_at': c, 'last_seen': s, 'revoked': bool(r), 'current': i == device[0]}
                for i, lbl, c, s, r in rows
            ]
        }

    def revoke(self, device: sqlite3.Row, device_id: str) -> dict:
        with self.write():
            n = self.db.execute(
                'UPDATE devices SET revoked = 1 WHERE id = ? AND family_id = ?', (device_id, device[1])
            ).rowcount
        if not n:
            raise HttpError(404, 'unknown_device')
        return {'revoked': device_id}


class Transaction:
    """BEGIN IMMEDIATE … COMMIT under the app lock; ROLLBACK on any error."""

    def __init__(self, app: App):
        self.app = app

    def __enter__(self):
        self.app.lock.acquire()
        self.app.db.execute('BEGIN IMMEDIATE')

    def __exit__(self, exc_type, exc, tb):
        try:
            self.app.db.execute('ROLLBACK' if exc_type else 'COMMIT')
        finally:
            self.app.lock.release()
        return False


# HTTP


def make_handler(app: App, origins: set, trust_proxy: bool):
    class Handler(BaseHTTPRequestHandler):
        server_version = 'arivo-sync'
        sys_version = ''
        protocol_version = 'HTTP/1.1'

        def do_GET(self):
            self.serve('GET')

        def do_POST(self):
            self.serve('POST')

        def do_DELETE(self):
            self.serve('DELETE')

        def do_OPTIONS(self):
            self.serve('OPTIONS')

        def client_ip(self) -> str:
            peer = self.client_address[0]
            forwarded = self.headers.get('X-Forwarded-For')
            if trust_proxy and forwarded and peer in ('127.0.0.1', '::1'):
                return forwarded.split(',')[-1].strip()
            return peer

        def serve(self, method: str):
            start = time.monotonic()
            origin = self.headers.get('Origin')
            if method == 'OPTIONS':
                status, payload = 204, None
            else:
                try:
                    length = int(self.headers.get('Content-Length') or 0)
                except ValueError:
                    length = -1
                if not 0 <= length <= MAX_BODY:
                    status, payload = 413, {'error': 'body_too_large', 'server_epoch': app.epoch}
                    self.close_connection = True
                else:
                    body = self.rfile.read(length) if length else b''
                    headers = {k.lower(): v for k, v in self.headers.items()}
                    status, payload = app.handle(method, self.path, headers, body, self.client_ip())
            data = b'' if payload is None else json.dumps(payload, separators=(',', ':')).encode()
            self.send_response(status)
            if origin and origin in origins:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Vary', 'Origin')
                self.send_header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
                self.send_header('Access-Control-Allow-Headers', 'Authorization, Content-Type')
                self.send_header('Access-Control-Max-Age', '86400')
            self.send_header('Cache-Control', 'no-store')
            if payload is not None:
                self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            ms = (time.monotonic() - start) * 1000
            sys.stderr.write(f'{method} {urlsplit(self.path).path} {status} {ms:.0f}ms\n')

        def log_message(self, format, *args):
            pass

    return Handler


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8790)
    parser.add_argument('--db', default=os.environ.get('ARIVO_SYNC_DB', '/var/lib/arivo-sync/sync.db'))
    args = parser.parse_args(argv)
    origins = {o.strip() for o in os.environ.get('ARIVO_SYNC_ORIGINS', 'https://arivo.evolueoo.com').split(',') if o.strip()}
    app = App(
        args.db,
        max_families=int(os.environ.get('ARIVO_SYNC_MAX_FAMILIES', '1000')),
        quota=int(os.environ.get('ARIVO_SYNC_QUOTA', str(200 * 1024 * 1024))),
    )
    trust_proxy = os.environ.get('ARIVO_SYNC_TRUST_PROXY') == '1'
    server = ThreadingHTTPServer((args.host, args.port), make_handler(app, origins, trust_proxy))
    sys.stderr.write(f'arivo-sync on {args.host}:{args.port}, epoch {app.epoch}\n')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        app.close()


if __name__ == '__main__':
    main()
