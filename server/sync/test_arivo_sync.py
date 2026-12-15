"""Tests of the family sync relay: python3 -m unittest discover -s server/sync"""
import base64
import json
import os
import secrets
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(__file__))
import arivo_sync  # noqa: E402
from arivo_sync import App, RateLimiter, make_handler  # noqa: E402


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode()


def key() -> str:
    return b64(secrets.token_bytes(32))


def family_id() -> str:
    return b64(secrets.token_bytes(16))


def blob(size=60) -> str:
    return b64(secrets.token_bytes(size))


def hlc(ms: int, counter=0, node='a1b2c3d4') -> str:
    return f'{ms:013d}-{counter:04d}-{node}'


class Clock:
    def __init__(self, t=1_800_000_000.0):
        self.t = t

    def __call__(self):
        return self.t


class AppTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = os.path.join(self.dir.name, 'sync.db')
        self.clock = Clock()
        self.app = self.open()

    def tearDown(self):
        self.app.close()
        self.dir.cleanup()

    def open(self, **kw):
        app = App(self.path, clock=self.clock, **kw)
        # Tests send many requests from one IP: only the dedicated tests check the limits.
        app.per_ip = app.per_device = app.auth_per_ip = RateLimiter(rate=1e9, burst=1e9)
        return app

    def call(self, method, target, body=None, token=None, ip='1.2.3.4'):
        headers = {'authorization': f'Bearer {token}'} if token else {}
        data = json.dumps(body).encode() if body is not None else b''
        return self.app.handle(method, target, headers, data, ip)

    def ok(self, *args, **kw):
        status, payload = self.call(*args, **kw)
        self.assertEqual(status, 200, payload)
        self.assertEqual(payload['server_epoch'], self.app.epoch)
        return payload

    def family(self):
        fid, auth = family_id(), key()
        dev = self.ok('POST', '/v1/families', {'family_id': fid, 'auth_key': auth})
        return fid, auth, dev['device_token']

    # Families and devices

    def test_create_family_then_recreate_with_the_same_key(self):
        fid, auth = family_id(), key()
        a = self.ok('POST', '/v1/families', {'family_id': fid, 'auth_key': auth})
        self.assertEqual(a['family_id'], fid)
        # The server was emptied, or a second phone recovers: same key, a new device.
        b = self.ok('POST', '/v1/families', {'family_id': fid, 'auth_key': auth})
        self.assertNotEqual(a['device_id'], b['device_id'])
        status, payload = self.call('POST', '/v1/families', {'family_id': fid, 'auth_key': key()})
        self.assertEqual((status, payload['error']), (403, 'forbidden'))

    def test_secrets_are_stored_hashed(self):
        fid, auth, token = self.family()
        dump = '\n'.join(self.app.db.iterdump())
        self.assertNotIn(auth, dump)
        self.assertNotIn(token, dump)

    def test_bad_input_is_rejected(self):
        cases = [
            ({'family_id': 'short', 'auth_key': key()}, 'bad_family_id'),
            ({'family_id': family_id(), 'auth_key': 'x' * 42}, 'bad_auth_key'),
            ({'family_id': family_id(), 'auth_key': key(), 'label': 'a b'}, 'bad_label'),
        ]
        for body, error in cases:
            status, payload = self.call('POST', '/v1/families', body)
            self.assertEqual((status, payload['error']), (400, error))
        status, payload = self.app.handle('POST', '/v1/families', {}, b'{not json', '1.2.3.4')
        self.assertEqual((status, payload['error']), (400, 'bad_json'))
        status, payload = self.call('GET', '/v1/nothing')
        self.assertEqual(status, 404)

    def test_join_with_an_invite_once(self):
        fid, _, token = self.family()
        inv = self.ok('POST', f'/v1/families/{fid}/invites', token=token)
        joined = self.ok('POST', '/v1/join', {'invite': inv['invite'], 'label': 'UGl4ZWw'})
        self.assertEqual(joined['family_id'], fid)
        status, payload = self.call('POST', '/v1/join', {'invite': inv['invite']})
        self.assertEqual((status, payload['error']), (403, 'bad_invite'))
        devices = self.ok('GET', '/v1/devices', token=joined['device_token'])['devices']
        self.assertEqual(len(devices), 2)
        self.assertEqual([d['current'] for d in devices], [False, True])
        self.assertEqual(devices[1]['label'], 'UGl4ZWw')

    def test_invite_expires_after_ten_minutes(self):
        fid, _, token = self.family()
        inv = self.ok('POST', f'/v1/families/{fid}/invites', token=token)
        self.clock.t += 10 * 60 + 1
        status, payload = self.call('POST', '/v1/join', {'invite': inv['invite']})
        self.assertEqual((status, payload['error']), (403, 'bad_invite'))

    def test_invite_only_for_its_own_family(self):
        _, _, token = self.family()
        other, _, _ = self.family()
        status, payload = self.call('POST', f'/v1/families/{other}/invites', token=token)
        self.assertEqual((status, payload['error']), (403, 'forbidden'))

    def test_join_with_the_recovery_key(self):
        fid, auth, _ = self.family()
        self.ok('POST', '/v1/join', {'family_id': fid, 'auth_key': auth})
        status, payload = self.call('POST', '/v1/join', {'family_id': fid, 'auth_key': key()})
        self.assertEqual((status, payload['error']), (403, 'forbidden'))
        status, payload = self.call('POST', '/v1/join', {'family_id': family_id(), 'auth_key': auth})
        self.assertEqual((status, payload['error']), (404, 'unknown_family'))

    def test_revoked_device_is_locked_out(self):
        fid, auth, token = self.family()
        lost = self.ok('POST', '/v1/join', {'family_id': fid, 'auth_key': auth})
        self.ok('DELETE', f"/v1/devices/{lost['device_id']}", token=token)
        status, payload = self.call('GET', '/v1/pull', token=lost['device_token'])
        self.assertEqual((status, payload['error']), (403, 'revoked'))
        # Not a device of another family.
        _, _, stranger = self.family()
        status, _ = self.call('DELETE', f"/v1/devices/{lost['device_id']}", token=stranger)
        self.assertEqual(status, 404)

    def test_unknown_token(self):
        status, payload = self.call('GET', '/v1/pull', token=key())
        self.assertEqual((status, payload['error']), (401, 'unknown_device'))
        status, payload = self.call('GET', '/v1/pull')
        self.assertEqual((status, payload['error']), (401, 'unauthorized'))

    def test_device_limit(self):
        fid, auth, _ = self.family()
        for _ in range(arivo_sync.MAX_DEVICES - 1):
            self.ok('POST', '/v1/join', {'family_id': fid, 'auth_key': auth})
        status, payload = self.call('POST', '/v1/join', {'family_id': fid, 'auth_key': auth})
        self.assertEqual((status, payload['error']), (409, 'too_many_devices'))

    def test_family_limit(self):
        self.app.close()
        self.app = self.open(max_families=1)
        self.family()
        status, payload = self.call('POST', '/v1/families', {'family_id': family_id(), 'auth_key': key()})
        self.assertEqual((status, payload['error']), (503, 'full'))

    # Records

    def test_push_keeps_the_latest_clock_and_pull_follows_seq(self):
        _, _, token = self.family()
        k1, k2 = key(), key()
        b1, b2, b3 = blob(), blob(), blob()
        r = self.ok('POST', '/v1/push', {'records': [{'kid': k1, 'hlc': hlc(1000), 'blob': b1}, {'kid': k2, 'hlc': hlc(1000), 'blob': b2}]}, token=token)
        self.assertEqual(r['accepted'], [k1, k2])
        # Older: stale. Same: accepted again (a phone that crashed before saving the answer).
        r = self.ok('POST', '/v1/push', {'records': [{'kid': k1, 'hlc': hlc(999), 'blob': b3}, {'kid': k2, 'hlc': hlc(1000), 'blob': b2}]}, token=token)
        self.assertEqual((r['accepted'], r['stale']), ([k2], [k1]))
        r = self.ok('POST', '/v1/push', {'records': [{'kid': k1, 'hlc': hlc(1000, 1), 'blob': b3}]}, token=token)
        self.assertEqual(r['accepted'], [k1])

        pulled = self.ok('GET', '/v1/pull?after=0', token=token)
        # k1 was rewritten last: it moves after k2, one version only.
        self.assertEqual([(x['kid'], x['seq'], x['blob']) for x in pulled['records']], [(k2, 2, b2), (k1, 3, b3)])
        self.assertEqual((pulled['next'], pulled['more']), (3, False))
        self.assertEqual(self.ok('GET', '/v1/pull?after=3', token=token)['records'], [])

    def test_pull_pages(self):
        _, _, token = self.family()
        records = [{'kid': key(), 'hlc': hlc(1000 + i), 'blob': blob()} for i in range(5)]
        self.ok('POST', '/v1/push', {'records': records}, token=token)
        page = self.ok('GET', '/v1/pull?after=0&limit=2', token=token)
        self.assertEqual((len(page['records']), page['next'], page['more']), (2, 2, True))
        page = self.ok('GET', '/v1/pull?after=4&limit=2', token=token)
        self.assertEqual((len(page['records']), page['next'], page['more']), (1, 5, False))
        for q in ('after=-1', 'limit=0', 'limit=501', 'after=x'):
            status, _ = self.call('GET', f'/v1/pull?{q}', token=token)
            self.assertEqual(status, 400, q)

    def test_families_do_not_see_each_other(self):
        _, _, a = self.family()
        _, _, b = self.family()
        kid = key()
        self.ok('POST', '/v1/push', {'records': [{'kid': kid, 'hlc': hlc(1), 'blob': blob()}]}, token=a)
        self.assertEqual(self.ok('GET', '/v1/pull', token=b)['records'], [])
        # The same kid in another family is another record.
        self.ok('POST', '/v1/push', {'records': [{'kid': kid, 'hlc': hlc(0), 'blob': blob()}]}, token=b)
        self.assertEqual(len(self.ok('GET', '/v1/pull', token=b)['records']), 1)

    def test_push_validation(self):
        _, _, token = self.family()
        cases = [
            ({'records': 'x'}, 400, 'bad_records'),
            ({'records': [{'kid': key(), 'hlc': hlc(1), 'blob': blob()}] * 201}, 400, 'bad_records'),
            ({'records': [{'kid': 'k', 'hlc': hlc(1), 'blob': blob()}]}, 400, 'bad_kid'),
            ({'records': [{'kid': key(), 'hlc': '12-3', 'blob': blob()}]}, 400, 'bad_hlc'),
            ({'records': [{'kid': key(), 'hlc': hlc(1), 'blob': 'a+b/'}]}, 400, 'bad_blob'),
            ({'records': [{'kid': key(), 'hlc': hlc(1), 'blob': blob(39)}]}, 400, 'bad_blob'),
            ({'records': [{'kid': key(), 'hlc': hlc(1), 'blob': blob(1024 * 1024 + 1)}]}, 413, 'blob_too_large'),
        ]
        for body, status, error in cases:
            got, payload = self.call('POST', '/v1/push', body, token=token)
            self.assertEqual((got, payload['error']), (status, error))
        # Nothing was written by a rejected batch.
        self.assertEqual(self.ok('GET', '/v1/pull', token=token)['records'], [])

    def test_quota_rejects_the_whole_batch(self):
        self.app.close()
        self.app = self.open(quota=150)
        _, _, token = self.family()
        kid = key()
        self.ok('POST', '/v1/push', {'records': [{'kid': kid, 'hlc': hlc(1), 'blob': blob(100)}]}, token=token)
        # Replacing a record counts its new size only.
        self.ok('POST', '/v1/push', {'records': [{'kid': kid, 'hlc': hlc(2), 'blob': blob(140)}]}, token=token)
        status, payload = self.call('POST', '/v1/push', {'records': [{'kid': key(), 'hlc': hlc(3), 'blob': blob(40)}]}, token=token)
        self.assertEqual((status, payload['error']), (413, 'quota_exceeded'))
        self.assertEqual(len(self.ok('GET', '/v1/pull', token=token)['records']), 1)

    def test_epoch_survives_restart_and_changes_on_a_new_database(self):
        epoch = self.app.epoch
        _, _, token = self.family()
        self.app.close()
        self.app = self.open()
        self.assertEqual(self.app.epoch, epoch)
        self.ok('GET', '/v1/pull', token=token)
        self.app.close()
        os.remove(self.path)
        self.app = self.open()
        self.assertNotEqual(self.app.epoch, epoch)
        status, payload = self.call('GET', '/v1/pull', token=token)
        self.assertEqual((status, payload['error']), (401, 'unknown_device'))


class RateLimitTest(unittest.TestCase):
    def test_bucket(self):
        clock = Clock(0)
        limiter = RateLimiter(rate=1, burst=3, clock=clock)
        self.assertEqual([limiter.allow('ip') for _ in range(4)], [True, True, True, False])
        self.assertTrue(limiter.allow('other'))
        clock.t += 1
        self.assertTrue(limiter.allow('ip'))
        self.assertFalse(limiter.allow('ip'))

    def test_family_creation_is_limited_per_ip(self):
        with tempfile.TemporaryDirectory() as d:
            app = App(os.path.join(d, 'sync.db'))
            try:
                statuses = [
                    app.handle('POST', '/v1/families', {}, json.dumps({'family_id': family_id(), 'auth_key': key()}).encode(), '9.9.9.9')[0]
                    for _ in range(11)
                ]
                self.assertEqual(statuses, [200] * 10 + [429])
                ok = app.handle('POST', '/v1/families', {}, json.dumps({'family_id': family_id(), 'auth_key': key()}).encode(), '8.8.8.8')
                self.assertEqual(ok[0], 200)
            finally:
                app.close()


class HttpTest(unittest.TestCase):
    """The real HTTP layer: JSON, CORS for the PWA, body limit."""

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.app = App(os.path.join(self.dir.name, 'sync.db'))
        handler = make_handler(self.app, {'https://arivo.evolueoo.com'}, trust_proxy=False)
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
        self.base = f'http://127.0.0.1:{self.server.server_address[1]}'
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self._stderr = sys.stderr
        sys.stderr = open(os.devnull, 'w')

    def tearDown(self):
        sys.stderr.close()
        sys.stderr = self._stderr
        self.server.shutdown()
        self.server.server_close()
        self.app.close()
        self.dir.cleanup()

    def request(self, method, path, body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers or {})
        if data:
            req.add_header('Content-Type', 'application/json')
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, res.headers, res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    def test_round_trip_over_http(self):
        status, _, data = self.request('POST', '/v1/families', {'family_id': family_id(), 'auth_key': key()})
        self.assertEqual(status, 200)
        token = json.loads(data)['device_token']
        auth = {'Authorization': f'Bearer {token}'}
        kid = key()
        status, _, _ = self.request('POST', '/v1/push', {'records': [{'kid': kid, 'hlc': hlc(5), 'blob': blob()}]}, auth)
        self.assertEqual(status, 200)
        status, headers, data = self.request('GET', '/v1/pull?after=0', headers=auth)
        self.assertEqual(status, 200)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(json.loads(data)['records'][0]['kid'], kid)

    def test_cors_only_for_the_app_origin(self):
        status, headers, _ = self.request('OPTIONS', '/v1/push', headers={'Origin': 'https://arivo.evolueoo.com'})
        self.assertEqual(status, 204)
        self.assertEqual(headers['Access-Control-Allow-Origin'], 'https://arivo.evolueoo.com')
        self.assertIn('Authorization', headers['Access-Control-Allow-Headers'])
        _, headers, _ = self.request('GET', '/v1/health', headers={'Origin': 'https://evil.example'})
        self.assertIsNone(headers.get('Access-Control-Allow-Origin'))

    def test_body_limit(self):
        req = urllib.request.Request(self.base + '/v1/push', data=b'', method='POST', headers={'Content-Length': str(arivo_sync.MAX_BODY + 1)})
        try:
            urllib.request.urlopen(req)
            self.fail('accepted')
        except urllib.error.HTTPError as e:
            self.assertEqual(e.code, 413)


if __name__ == '__main__':
    unittest.main()
