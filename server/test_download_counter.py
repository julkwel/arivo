"""python3 -m unittest discover server"""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, 'download-counter.py')
spec = importlib.util.spec_from_file_location('counter', SCRIPT)
counter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(counter)

SIZE = 92133619
CURL = '"curl/8.7.1"'
CHROME = '"Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36"'


def full(ip='1.2.3.4', agent=CURL):
    return f'{ip} GET 200 {SIZE} 92391444 + {SIZE} "-" {agent}'


def ranged(start, wire, conn='X', ip='1.2.3.4', agent=CHROME):
    """A 206 from start to the end of the file, as Chrome asks for it."""
    length = SIZE - start
    return f'{ip} GET 206 {length} {wire} {conn} {length} "bytes {start}-{SIZE - 1}/{SIZE}" {agent}'


def first(wire, ip='1.2.3.4', agent=CHROME):
    """The 200 that opens a parallel download, cancelled when it reaches the next range."""
    return f'{ip} GET 200 {SIZE} {wire} X {SIZE} "-" {agent}'


# Chrome on Android splits the file in three: 0-, 1/3-, 2/3-.
THIRD = SIZE // 3


class PipedLines(unittest.TestCase):
    # Lines as logged by Apache for real requests (see the vhost format).
    def test_full_download_counts(self):
        self.assertTrue(counter.is_complete(full()))
        self.assertTrue(counter.is_complete(full(agent='"Mozilla/5.0 (Linux; Android 15)"').replace(' + ', ' - ')))

    def test_aborted_download_does_not_count(self):
        # Apache still logs the full %B when the client hangs up.
        self.assertFalse(counter.is_complete(f'1.2.3.4 GET 200 {SIZE} 6333199 X {SIZE} "-" {CURL}'))
        self.assertFalse(counter.is_complete(f'1.2.3.4 GET 200 {SIZE} 6333199 + {SIZE} "-" {CURL}'))

    def test_head_range_and_redirect_do_not_count(self):
        self.assertFalse(counter.is_complete(f'1.2.3.4 HEAD 200 0 4473 + {SIZE} "-" {CURL}'))
        self.assertFalse(counter.is_complete(f'1.2.3.4 GET 206 1000 5520 + 1000 "bytes 0-999/{SIZE}" {CURL}'))
        self.assertFalse(counter.is_complete(f'1.2.3.4 GET 301 230 753 + - "-" {CURL}'))

    def test_crawlers_do_not_count(self):
        agent = '"facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"'
        self.assertFalse(counter.is_complete(full(agent=agent)))

    def test_garbage_does_not_count(self):
        self.assertFalse(counter.is_complete(''))
        self.assertFalse(counter.is_complete('1.2.3.4 GET 200 - - + - "-" "-"'))


class ParallelDownloads(unittest.TestCase):
    # Real pattern from the logs: one 200 and two 206, out of order, overlapping a little.
    def chrome(self, ip='1.2.3.4'):
        return [
            ranged(2 * THIRD, 30797654, conn='+', ip=ip),
            first(33206236, ip=ip),
            ranged(THIRD, 33506229, ip=ip),
        ]

    def test_chrome_parallel_download_counts_once(self):
        d = counter.Downloads()
        self.assertEqual([d.add(line, now=0) for line in self.chrome()], [False, False, True])
        self.assertEqual(d.sessions, {})

    def test_interrupted_parallel_download_does_not_count(self):
        d = counter.Downloads()
        lines = [first(10191722), ranged(THIRD, 9144817), ranged(2 * THIRD, 1261906)]
        self.assertEqual([d.add(line, now=0) for line in lines], [False, False, False])

    def test_last_range_cut_short_does_not_count(self):
        # Without %X, the end of the file is not proven delivered.
        d = counter.Downloads()
        lines = self.chrome()
        lines[0] = ranged(2 * THIRD, 30797654, conn='X')
        self.assertFalse(any(d.add(line, now=0) for line in lines))

    def test_clients_are_kept_apart(self):
        d = counter.Downloads()
        a, b = self.chrome('1.1.1.1'), self.chrome('2.2.2.2')
        results = [d.add(line, now=0) for line in (a[0], b[0], a[1], b[1], a[2], b[2])]
        self.assertEqual(results, [False, False, False, False, True, True])

    def test_partial_requests_expire(self):
        d = counter.Downloads()
        lines = self.chrome()
        d.add(lines[0], now=0)
        d.add(lines[1], now=0)
        self.assertFalse(d.add(lines[2], now=counter.SESSION_TTL + 1))

    def test_no_ip_kept_in_clear(self):
        d = counter.Downloads()
        d.add(first(33206236, ip='102.18.157.72'), now=0)
        self.assertNotIn(b'102.18.157.72', b''.join(d.sessions))


class CombinedLines(unittest.TestCase):
    def line(self, method, status, wire, agent='curl/8.7.1', path='/arivo.apk', ip='1.2.3.4', time='07:07:56'):
        return f'{ip} - - [12/Dec/2026:{time} +0000] "{method} {path} HTTP/1.1" {status} {wire} "-" "{agent}"\n'

    def test_seed_rules(self):
        count = lambda *lines: counter.count_combined(list(lines), SIZE)
        self.assertEqual(count(self.line('GET', 200, 92391444)), 1)
        self.assertEqual(count(self.line('GET', 200, 6333199)), 0)
        self.assertEqual(count(self.line('HEAD', 200, 4473)), 0)
        self.assertEqual(count(self.line('GET', 200, 92391444, path='/')), 0)
        self.assertEqual(count(self.line('GET', 200, 92391500, agent='ClaudeBot/1.0')), 0)

    def test_seed_counts_parallel_downloads(self):
        chrome = CHROME.strip('"')
        complete = [
            self.line('GET', 200, 33206236, chrome, time='08:11:21'),
            self.line('GET', 206, 30797654, chrome, time='08:11:23'),
            self.line('GET', 206, 33506229, chrome, time='08:11:23'),
        ]
        interrupted = [
            self.line('GET', 200, 10191722, chrome, ip='5.6.7.8', time='08:54:04'),
            self.line('GET', 206, 9144817, chrome, ip='5.6.7.8', time='08:54:04'),
            self.line('GET', 206, 1261906, chrome, ip='5.6.7.8', time='08:54:04'),
        ]
        self.assertEqual(counter.count_combined(complete + interrupted, SIZE), 1)


class Process(unittest.TestCase):
    def test_counts_from_stdin_and_keeps_the_total(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, ARIVO_COUNT_FILE=os.path.join(tmp, 'downloads.json'))
            with open(env['ARIVO_COUNT_FILE'], 'w') as f:
                json.dump({'count': 4}, f)
            lines = [full(), f'1.2.3.4 HEAD 200 0 4473 + {SIZE} "-" {CURL}']
            lines += [first(33206236, ip='9.9.9.9'), ranged(THIRD, 33506229, ip='9.9.9.9')]
            lines += [ranged(2 * THIRD, 30797654, conn='+', ip='9.9.9.9')]
            subprocess.run([sys.executable, SCRIPT], input='\n'.join(lines) + '\n', text=True, env=env, check=True)
            with open(env['ARIVO_COUNT_FILE']) as f:
                data = json.load(f)
            self.assertEqual(data['count'], 6)
            self.assertEqual(sorted(data), ['count', 'updated'])


if __name__ == '__main__':
    unittest.main()
