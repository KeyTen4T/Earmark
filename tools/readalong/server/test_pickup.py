#!/usr/bin/env python3
"""Offline tests for EPUBs waiting for an e-reader, against a made-up TorBox: python3 -m unittest -v test_pickup"""

import http.server
import io
import json
import logging
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import pickup  # noqa: E402
import server as sv  # noqa: E402

API_TOKEN, KEY = "A" * 43, "torbox-secret-key"
TORRENT, WEB = "2" * 40, "3" * 32


def an_epub() -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("META-INF/container.xml", "<container/>")
        z.writestr("a.xhtml", os.urandom(400_000))
    return out.getvalue()


EPUB = an_epub()


class TorBox(http.server.BaseHTTPRequestHandler):
    files = {"/epub": EPUB, "/web": EPUB, "/audio": b"ID3 not a book"}

    def log_message(self, *args):
        return

    def do_GET(self):
        path = self.path.split("?")[0]
        base = f"http://127.0.0.1:{self.server.server_address[1]}"
        if path in self.files:
            body = self.files[path]
            self.send_response(200)
            self.send_header("Content-Length", str(len(body) + self.server.missing))
            self.end_headers()
            self.wfile.write(body)
            return
        assert self.headers["Authorization"] == f"Bearer {KEY}"
        data = None
        if path == "/torrents/mylist":
            data = [{"id": 7, "hash": TORRENT.upper(), "files": [
                {"id": 1, "size": len(EPUB)}, {"id": 2, "size": 9}, {"id": 3, "size": 10 ** 9}]}]
        elif path == "/webdl/mylist":
            data = [{"id": 7, "hash": WEB, "files": [{"id": 0, "size": len(EPUB)}]}]
        elif path == "/torrents/requestdl":
            data = base + ("/epub" if "torrent_id=7&file_id=1&" in self.path else "/audio")
        elif path == "/webdl/requestdl" and "web_id=7&file_id=0&" in self.path:
            data = base + "/web"
        body = json.dumps({"success": data is not None, "data": data, "detail": self.path}).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class PickupTests(unittest.TestCase):
    def setUp(self):
        self.torbox = http.server.ThreadingHTTPServer(("127.0.0.1", 0), TorBox)
        self.torbox.missing = 0
        threading.Thread(target=self.torbox.serve_forever, args=(0.02,), daemon=True).start()
        self.tmp = tempfile.mkdtemp(prefix="pickup-test-")
        self.app = sv.ReadalongServer(sv.Config(
            api_token=API_TOKEN, torbox_api_key=KEY, github_gist_token="", data_dir=self.tmp,
            torbox_api=f"http://127.0.0.1:{self.torbox.server_address[1]}"))
        self.httpd = sv.make_server(self.app)
        threading.Thread(target=self.httpd.serve_forever, args=(0.02,), daemon=True).start()

    def tearDown(self):
        for s in (self.httpd, self.torbox):
            s.shutdown()
            s.server_close()
        self.app.stop()
        self.app.store.close()
        shutil.rmtree(self.tmp)

    def ask(self, method, path, token, body=None):
        req = urllib.request.Request(f"http://127.0.0.1:{self.httpd.server_address[1]}/readalong/v1{path}", method=method,
                                     data=None if body is None else json.dumps(body).encode(),
                                     headers={"Authorization": f"Bearer {token}"} if token else {})
        try:
            with urllib.request.urlopen(req, timeout=10) as res:
                return res.status, res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.read()

    def send(self, file_hash=TORRENT, file_id=1, token=API_TOKEN):
        status, body = self.ask("POST", "/pickups", token, {"hash": file_hash, "fileId": file_id})
        return status, json.loads(body)

    def left(self):
        return os.listdir(self.app.pickups.root)

    def test_stays_until_the_reader_says_it_has_it(self):
        with self.assertLogs("readalong", logging.INFO) as logged:
            status, p = self.send()
            self.assertEqual((status, p["size"]), (200, len(EPUB)))
            self.assertGreater(p["expires"], time.time() * 1000)
            path = f"/pickups/{p['id']}"
            for _ in range(2):  # the first download broke off
                self.assertEqual(self.ask("GET", path, p["code"]), (200, EPUB))
            self.assertEqual(self.ask("DELETE", path, p["code"])[0], 200)
            self.assertEqual(self.left(), [])
            self.assertEqual(self.ask("GET", path, p["code"])[0], 404)
            self.assertEqual(self.ask("DELETE", path, p["code"])[0], 404)
        text = "\n".join(logged.output)
        for secret in (p["code"], KEY, API_TOKEN):
            self.assertNotIn(secret, text)

    def test_the_code_opens_one_book_and_nothing_else(self):
        one, two = self.send()[1], self.send(WEB, 0)[1]
        for token in (None, "", "x", "ü", two["code"], API_TOKEN):
            token = token.encode().decode("latin-1") if token else token
            for method in ("GET", "DELETE"):
                self.assertEqual(self.ask(method, f"/pickups/{one['id']}", token)[0], 404)
        self.assertEqual(self.send(token=one["code"])[0], 401)
        self.assertEqual(self.ask("GET", "/pickups/..%2Freadalong.db", one["code"])[0], 404)
        self.assertEqual(self.ask("GET", "/pickups/../../x", one["code"])[0], 404)
        self.assertEqual(self.ask("GET", f"/pickups/{two['id']}", two["code"]), (200, EPUB))
        with open(os.path.join(self.app.pickups.root, one["id"] + ".json")) as fh:
            self.assertNotIn(one["code"], fh.read())

    def test_what_it_refuses_leaves_nothing_behind(self):
        for args, status in (((TORRENT, 2), 409), ((TORRENT, 3), 409), ((TORRENT, 4), 409), (("9" * 40, 1), 409),
                             (("zz", 1), 400), ((TORRENT, "1"), 400), ((TORRENT, True), 400), ((TORRENT, -1), 400)):
            got, body = self.send(*args)
            self.assertEqual(got, status, args)
            self.assertNotIn(KEY, json.dumps(body))
        self.torbox.missing = 5
        self.assertEqual(self.send()[0], 502)
        self.assertEqual(self.left(), [])

    def test_torbox_trouble_does_not_show_the_key(self):
        self.app.pickups._api = "http://127.0.0.1:1"
        status, body = self.send()
        self.assertEqual(status, 502)
        self.assertNotIn(KEY, json.dumps(body))

    def test_uncollected_and_unfinished_ones_go(self):
        p = self.send()[1]
        file = os.path.join(self.app.pickups.root, p["id"] + ".json")
        with open(file) as fh:
            info = json.load(fh)
        self.app.pickups.sweep()
        self.assertEqual(len(self.left()), 2)
        with open(os.path.join(self.app.pickups.root, "f" * 32 + ".part"), "w"):
            pass
        self.app.pickups.clear_unfinished()
        self.assertEqual(len(self.left()), 2)
        with open(file, "w") as fh:
            json.dump({**info, "expires": time.time() - 1}, fh)
        self.assertEqual(self.ask("GET", f"/pickups/{p['id']}", p["code"])[0], 404)
        self.app.pickups.sweep()
        self.assertEqual(self.left(), [])

    def test_sent_again_replaces_the_first_and_there_is_a_limit(self):
        first, second = self.send()[1], self.send()[1]
        self.assertEqual(self.ask("GET", f"/pickups/{first['id']}", first["code"])[0], 404)
        self.assertEqual(self.ask("GET", f"/pickups/{second['id']}", second["code"])[0], 200)
        was, pickup.MAX_WAITING = pickup.MAX_WAITING, 1
        try:
            self.assertEqual(self.send(WEB, 0)[0], 409)
        finally:
            pickup.MAX_WAITING = was


if __name__ == "__main__":
    unittest.main(verbosity=2)
