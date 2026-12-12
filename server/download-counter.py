#!/usr/bin/env python3
"""Counts complete downloads of /arivo.apk for the landing page.

Apache pipes every /arivo.apk request to this script (piped CustomLog in the vhost, see
README), one line per request in the format:

    %a %m %>s %B %O %X %{Content-Length}o "%{Content-Range}o" "%{User-Agent}i"

A download counts only when the whole file really went through. Chrome on Android does not
fetch the APK in one request: it opens a 200 and two or three ranges (206) in parallel, each
from a third of the file, and cancels each one when it reaches the start of the next. So the
requests of a client (IP + user agent, kept in memory only, hashed) are merged: the download
counts once the bytes delivered cover the whole file.

Bytes delivered per request: the full response when it completed (connection not aborted,
%X is not "X", and %O, TLS included, at least the body size); otherwise a lower bound from
%O. Apache logs %B as the full size even when the client hangs up, hence %X and %O.
HEAD, redirects, interrupted downloads and crawlers (link previews, bots) do not count.

The total is kept in /var/www/arivo-files/downloads.json, outside the git clone, so it
survives deploys and reboots; it holds only {"count": N, "updated": "..."}, no IP.

    download-counter.py                    read Apache lines on stdin (piped log)
    download-counter.py --seed LOG [...]   set the count from existing combined logs (.gz ok)
"""
import gzip
import hashlib
import json
import os
import re
import secrets
import sys
import time
from datetime import datetime, timezone

COUNT_FILE = os.environ.get('ARIVO_COUNT_FILE', '/var/www/arivo-files/downloads.json')
APK_FILE = os.environ.get('ARIVO_APK_FILE', '/var/www/arivo-files/arivo.apk')

BOTS = re.compile(r'bot|crawl|spider|slurp|facebookexternalhit|preview|embedly|scrape', re.I)
PIPED_LINE = re.compile(r'^(\S+) (\S+) (\d{3}) (\d+|-) (\d+|-) (\S) (\d+|-) "([^"]*)" "(.*)"$')
CONTENT_RANGE = re.compile(r'^bytes (\d+)-(\d+)/(\d+)$')
COMBINED_LINE = re.compile(
    r'^(\S+) \S+ \S+ \[([^\]]+)\] "(\S+) (\S+) [^"]*" (\d{3}) (\d+|-) "(?:[^"\\]|\\.)*" "((?:[^"\\]|\\.)*)"'
)
# %O includes the response headers and TLS framing (about 0.28 % of the body): a full
# transfer sends a bit more than the body. For an aborted request, the body delivered is
# at least %O minus these upper bounds.
HEADERS_MAX = 2048
TLS_MAX = 0.004
TLS_OVERHEAD = 0.0025
# A client's partial requests are forgotten after this long without news.
SESSION_TTL = 6 * 3600
# Combined logs (seed): requests of one client this close in time belong to one download.
SEED_GAP = 120


def parse(line):
    """(client, start, delivered, total) for a GET of the APK by a person, else None."""
    m = PIPED_LINE.match(line.strip())
    if not m:
        return None
    client, method, status, body, wire, conn, length, crange, agent = m.groups()
    if method != 'GET' or status not in ('200', '206') or '-' in (body, wire, length) or BOTS.search(agent):
        return None
    body, wire, length = int(body), int(wire), int(length)
    if status == '200':
        start, total = 0, length
    else:
        r = CONTENT_RANGE.match(crange)
        if not r:
            return None  # multipart ranges: not a download
        start, end, total = (int(g) for g in r.groups())
        if end - start + 1 != length:
            return None
    if total <= 0:
        return None
    if conn != 'X' and body == length and wire >= length:
        delivered = length
    else:
        delivered = min(length, max(0, int((wire - HEADERS_MAX) / (1 + TLS_MAX))))
    return client, start, delivered, total


def is_complete(line):
    """True when a single piped log line is a whole download by a person."""
    p = parse(line)
    return p is not None and p[1] == 0 and p[2] == p[3]


class Downloads:
    """Merges the requests of each client until they cover the whole file."""

    def __init__(self):
        self.salt = secrets.token_bytes(16)
        self.sessions = {}  # key -> (last seen, [(start, end)])

    def add(self, line, now=None):
        """True when this line completes a download."""
        p = parse(line)
        if p is None:
            return False
        now = time.time() if now is None else now
        client, start, delivered, total = p
        self.sessions = {k: v for k, v in self.sessions.items() if now - v[0] < SESSION_TTL}
        if delivered == 0:
            return False
        key = hashlib.sha256(self.salt + f'{client}\n{total}'.encode()).digest()
        spans = sorted(self.sessions.get(key, (now, []))[1] + [(start, start + delivered)])
        merged = [spans[0]]
        for s, e in spans[1:]:
            if s <= merged[-1][1]:
                merged[-1] = (merged[-1][0], max(merged[-1][1], e))
            else:
                merged.append((s, e))
        if merged[0][0] == 0 and merged[0][1] >= total:
            self.sessions.pop(key, None)
            return True
        self.sessions[key] = (now, merged)
        return False


def count_combined(lines, size):
    """Complete downloads in a combined access log, for the initial count.

    The log has neither ranges nor %X, so: a 200 counts when %O exceeds the size plus TLS
    framing; a group of parallel requests (one client, a few seconds apart, with ranges)
    counts when their bytes together exceed it (the ranges overlap a little when complete).
    """
    groups = {}
    for line in lines:
        m = COMBINED_LINE.match(line)
        if not m:
            continue
        ip, when, method, path, status, wire, agent = m.groups()
        if method != 'GET' or path.split('?')[0] != '/arivo.apk' or wire == '-' or BOTS.search(agent):
            continue
        if status not in ('200', '206'):
            continue
        t = datetime.strptime(when, '%d/%b/%Y:%H:%M:%S %z').timestamp()
        groups.setdefault((ip, agent), []).append((t, status, int(wire)))
    threshold = size * (1 + TLS_OVERHEAD)
    count = 0
    for requests in groups.values():
        requests.sort()
        bursts = [[requests[0]]]
        for r in requests[1:]:
            if r[0] - bursts[-1][-1][0] <= SEED_GAP:
                bursts[-1].append(r)
            else:
                bursts.append([r])
        for burst in bursts:
            full = sum(1 for _, status, wire in burst if status == '200' and wire >= threshold)
            ranged = any(status == '206' for _, status, _ in burst)
            if full:
                count += full
            elif ranged and sum(wire for _, _, wire in burst) >= threshold:
                count += 1
    return count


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
    lines = []
    for path in paths:
        opener = gzip.open if path.endswith('.gz') else open
        with opener(path, 'rt', errors='replace') as f:
            lines.extend(f)
    count = count_combined(lines, os.path.getsize(APK_FILE))
    write_count(count)
    print(count)


def main():
    if sys.argv[1:2] == ['--seed']:
        seed(sys.argv[2:])
        return
    count = read_count()
    if not os.path.exists(COUNT_FILE):
        write_count(count)
    downloads = Downloads()
    for line in sys.stdin:
        if downloads.add(line):
            # Re-read first: a --seed run may have changed the file meanwhile.
            count = read_count() + 1
            write_count(count)


if __name__ == '__main__':
    main()
