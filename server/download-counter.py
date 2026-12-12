#!/usr/bin/env python3
"""Counts complete downloads of /arivo.apk for the landing page.

Apache pipes every /arivo.apk request to this script (piped CustomLog in the vhost, see
README), one line per request in the format:

    %m %>s %B %O %X %{Content-Length}o "%{User-Agent}i"

A download counts only when it really went through: GET, status 200, connection not
aborted (%X is not "X"), and as many bytes sent on the wire (%O, TLS included) as the body
size (Content-Length). Apache logs %B as the full size even when the client hangs up, hence
%X and %O. HEAD, ranges (206), redirects and crawlers (link previews, bots) do not count.

The total is kept in /var/www/arivo-files/downloads.json, outside the git clone, so it
survives deploys and reboots; it holds only {"count": N, "updated": "..."}, no IP.

    download-counter.py                    read Apache lines on stdin (piped log)
    download-counter.py --seed LOG [...]   set the count from existing combined logs (.gz ok)
"""
import gzip
import json
import os
import re
import sys
from datetime import datetime, timezone

COUNT_FILE = os.environ.get('ARIVO_COUNT_FILE', '/var/www/arivo-files/downloads.json')
APK_FILE = os.environ.get('ARIVO_APK_FILE', '/var/www/arivo-files/arivo.apk')

BOTS = re.compile(r'bot|crawl|spider|slurp|facebookexternalhit|preview|embedly|scrape', re.I)
PIPED_LINE = re.compile(r'^(\S+) (\d{3}) (\d+|-) (\d+|-) (\S) (\d+|-) "(.*)"$')
COMBINED_LINE = re.compile(r'^\S+ \S+ \S+ \[[^\]]+\] "(\S+) (\S+) [^"]*" (\d{3}) (\d+|-) "(?:[^"\\]|\\.)*" "((?:[^"\\]|\\.)*)"')
# Old combined logs only have %O, which includes TLS framing (about 0.28 % of the body):
# a full transfer sends noticeably more than the body, an aborted one less.
TLS_OVERHEAD = 0.0025


def is_complete(line):
    """True when a piped log line is a complete download by a person (not a crawler)."""
    m = PIPED_LINE.match(line.strip())
    if not m:
        return False
    method, status, body, wire, conn, length, agent = m.groups()
    if method != 'GET' or status != '200' or conn == 'X' or '-' in (body, wire, length):
        return False
    length = int(length)
    return length > 0 and int(body) == length and int(wire) >= length and not BOTS.search(agent)


def is_complete_combined(line, size):
    """Same test on a line of the standard combined access log, for the initial count."""
    m = COMBINED_LINE.match(line)
    if not m:
        return False
    method, path, status, wire, agent = m.groups()
    return (
        method == 'GET'
        and path.split('?')[0] == '/arivo.apk'
        and status == '200'
        and wire != '-'
        and int(wire) >= size * (1 + TLS_OVERHEAD)
        and not BOTS.search(agent)
    )


def read_count():
    try:
        with open(COUNT_FILE) as f:
            return int(json.load(f)['count'])
    except (OSError, ValueError, KeyError, TypeError):
        return 0


def write_count(count):
    data = {'count': count, 'updated': datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
    tmp = COUNT_FILE + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(data, f)
    os.chmod(tmp, 0o644)
    os.replace(tmp, COUNT_FILE)


def seed(paths):
    size = os.path.getsize(APK_FILE)
    count = 0
    for path in paths:
        opener = gzip.open if path.endswith('.gz') else open
        with opener(path, 'rt', errors='replace') as f:
            count += sum(1 for line in f if is_complete_combined(line, size))
    write_count(count)
    print(count)


def main():
    if sys.argv[1:2] == ['--seed']:
        seed(sys.argv[2:])
        return
    count = read_count()
    if not os.path.exists(COUNT_FILE):
        write_count(count)
    for line in sys.stdin:
        if is_complete(line):
            # Re-read first: a --seed run may have changed the file meanwhile.
            count = read_count() + 1
            write_count(count)


if __name__ == '__main__':
    main()
