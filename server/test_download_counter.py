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


class PipedLines(unittest.TestCase):
    # Lines as logged by Apache for real requests (see the vhost format).
    def test_full_download_counts(self):
        self.assertTrue(counter.is_complete(f'GET 200 {SIZE} 92391444 + {SIZE} {CURL}'))
        self.assertTrue(counter.is_complete(f'GET 200 {SIZE} 92391444 - {SIZE} "Mozilla/5.0 (Linux; Android 15)"'))

    def test_aborted_download_does_not_count(self):
        # Apache still logs the full %B when the client hangs up.
        self.assertFalse(counter.is_complete(f'GET 200 {SIZE} 6333199 X {SIZE} {CURL}'))
        self.assertFalse(counter.is_complete(f'GET 200 {SIZE} 6333199 + {SIZE} {CURL}'))

    def test_head_range_and_redirect_do_not_count(self):
        self.assertFalse(counter.is_complete(f'HEAD 200 0 4473 + {SIZE} {CURL}'))
        self.assertFalse(counter.is_complete(f'GET 206 1000 5520 + 1000 {CURL}'))
        self.assertFalse(counter.is_complete(f'GET 301 230 753 + - {CURL}'))

    def test_crawlers_do_not_count(self):
        agent = '"facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"'
        self.assertFalse(counter.is_complete(f'GET 200 {SIZE} 92391500 + {SIZE} {agent}'))

    def test_garbage_does_not_count(self):
        self.assertFalse(counter.is_complete(''))
        self.assertFalse(counter.is_complete('GET 200 - - + - "-"'))


class CombinedLines(unittest.TestCase):
    def line(self, method, status, wire, agent='curl/8.7.1', path='/arivo.apk'):
        return f'1.2.3.4 - - [12/Dec/2026:07:07:56 +0000] "{method} {path} HTTP/1.1" {status} {wire} "-" "{agent}"\n'

    def test_seed_rules(self):
        self.assertTrue(counter.is_complete_combined(self.line('GET', 200, 92391444), SIZE))
        self.assertFalse(counter.is_complete_combined(self.line('GET', 200, 6333199), SIZE))
        self.assertFalse(counter.is_complete_combined(self.line('HEAD', 200, 4473), SIZE))
        self.assertFalse(counter.is_complete_combined(self.line('GET', 200, 92391444, path='/'), SIZE))
        self.assertFalse(counter.is_complete_combined(self.line('GET', 200, 92391500, agent='ClaudeBot/1.0'), SIZE))


class Process(unittest.TestCase):
    def test_counts_from_stdin_and_keeps_the_total(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = dict(os.environ, ARIVO_COUNT_FILE=os.path.join(tmp, 'downloads.json'))
            with open(env['ARIVO_COUNT_FILE'], 'w') as f:
                json.dump({'count': 4}, f)
            lines = f'GET 200 {SIZE} 92391444 + {SIZE} {CURL}\nHEAD 200 0 4473 + {SIZE} {CURL}\n'
            subprocess.run([sys.executable, SCRIPT], input=lines, text=True, env=env, check=True)
            with open(env['ARIVO_COUNT_FILE']) as f:
                data = json.load(f)
            self.assertEqual(data['count'], 5)
            self.assertEqual(sorted(data), ['count', 'updated'])


if __name__ == '__main__':
    unittest.main()
