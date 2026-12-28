"""EPUBs waiting for an e-reader: fetched from TorBox, handed out once, then deleted.

The app asks for a book by hash and file id. This server fetches it with its own TorBox key and answers with an id and a
one-time code; the e-reader gets the file with those and nothing else. It says when it has all of it, and only then is
the file deleted, so a broken download can be started again. What nobody collects goes after ``KEEP_SECONDS``.

Only the code's SHA-256 is kept. Neither the code nor a TorBox address may reach the log or an error message.
Only the standard library is used.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile

MAX_BYTES = 50 * 1024 * 1024        # the same as isUsableEpub in src/readalong/source.ts
MAX_WAITING = 20
KEEP_SECONDS = 7 * 24 * 3600
TORBOX_TIMEOUT = 20
FETCH_SECONDS = 90
ID = re.compile(r"^[0-9a-f]{32}$")  # uuid4().hex
HASH = re.compile(r"^[0-9a-f]{32,64}$")  # a web download's hash is shorter than a torrent's

log = logging.getLogger("readalong.pickup")


class PickupError(Exception):
    """Something the person who sent the book should read."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class Pickups:
    def __init__(self, data_dir: str, torbox_key: str, torbox_api: str):
        self.root = os.path.join(data_dir, "pickups")
        self._key = torbox_key
        self._api = torbox_api.rstrip("/")
        self._lock = threading.RLock()
        self._fetching = 0
        os.makedirs(self.root, mode=0o700, exist_ok=True)

    # -- files: <id>.epub, and <id>.json written last, without which nothing is handed out ----

    def _path(self, pickup_id: str, ending: str) -> str:
        return os.path.join(self.root, f"{pickup_id}.{ending}")

    def _read(self, pickup_id: str) -> dict | None:
        try:
            with open(self._path(pickup_id, "json"), encoding="utf-8") as fh:
                return json.load(fh)
        except (OSError, ValueError):
            return None

    def _delete(self, pickup_id: str) -> None:
        for ending in ("json", "epub", "part"):
            try:
                os.remove(self._path(pickup_id, ending))
            except FileNotFoundError:
                pass

    def _ids(self) -> list[str]:
        return [name[:-5] for name in os.listdir(self.root)
                if name.endswith(".json") and ID.match(name[:-5])]

    def clear_unfinished(self) -> None:
        """At the start: what an earlier run was still fetching."""
        with self._lock:
            whole = set(self._ids())
            for name in os.listdir(self.root):
                stem = name.split(".")[0]
                if ID.match(stem) and (stem not in whole or name.endswith((".part", ".tmp"))):
                    os.remove(os.path.join(self.root, name))

    def sweep(self) -> None:
        """Deletes what was not collected in time."""
        with self._lock:
            for pickup_id in self._ids():
                info = self._read(pickup_id)
                if not info or info["expires"] <= time.time():
                    self._delete(pickup_id)
                    log.info("pickup %s was not collected; deleted", pickup_id)

    # -- for the app ----

    def add(self, body) -> dict:
        if not isinstance(body, dict):
            raise PickupError(400, "body must be a JSON object")
        file_hash, file_id = body.get("hash"), body.get("fileId")
        if not isinstance(file_hash, str) or not HASH.match(file_hash.lower()):
            raise PickupError(400, "hash must be 32 to 64 hex characters")
        if not isinstance(file_id, int) or isinstance(file_id, bool) or file_id < 0:
            raise PickupError(400, "fileId must be a whole number")
        file_hash = file_hash.lower()
        if not self._key:
            raise PickupError(409, "The server has no TorBox key.")
        self.sweep()
        with self._lock:
            if len(self._ids()) + self._fetching >= MAX_WAITING:
                raise PickupError(409, "Too many books are waiting to be collected.")
            self._fetching += 1
        pickup_id, code = uuid.uuid4().hex, secrets.token_urlsafe(32)
        try:
            size = self._fetch(file_hash, file_id, self._path(pickup_id, "part"))
            expires = int(time.time()) + KEEP_SECONDS
            info = {"hash": file_hash, "fileId": file_id, "size": size, "expires": expires,
                    "code": hashlib.sha256(code.encode()).hexdigest()}
            with self._lock:
                # Sent again: the app forgets the earlier code, so nobody can collect that one.
                for other in self._ids():
                    had = self._read(other)
                    if had and (had["hash"], had["fileId"]) == (file_hash, file_id):
                        self._delete(other)
                os.replace(self._path(pickup_id, "part"), self._path(pickup_id, "epub"))
                with open(self._path(pickup_id, "tmp"), "w", encoding="utf-8") as fh:
                    json.dump(info, fh)
                os.replace(self._path(pickup_id, "tmp"), self._path(pickup_id, "json"))
        except BaseException:
            self._delete(pickup_id)
            raise
        finally:
            with self._lock:
                self._fetching -= 1
        log.info("pickup %s is ready (%d bytes)", pickup_id, size)
        return {"id": pickup_id, "code": code, "size": size, "expires": expires * 1000}

    # -- for the e-reader ----

    def _allowed(self, pickup_id: str, code: str | None) -> dict | None:
        info = self._read(pickup_id) if ID.match(pickup_id) else None
        given = hashlib.sha256((code or "").encode("utf-8", "replace")).hexdigest()
        if not info or not hmac.compare_digest(given, info["code"]) or info["expires"] <= time.time():
            return None
        return info

    def open(self, pickup_id: str, code: str | None):
        """The open file and its size, or None. Deleting it meanwhile does not cut the download off."""
        with self._lock:
            info = self._allowed(pickup_id, code)
            if not info:
                return None
            try:
                return open(self._path(pickup_id, "epub"), "rb"), info["size"]
            except FileNotFoundError:
                return None

    def collected(self, pickup_id: str, code: str | None) -> bool:
        with self._lock:
            if not self._allowed(pickup_id, code):
                return False
            self._delete(pickup_id)
        log.info("pickup %s was collected; deleted", pickup_id)
        return True

    # -- TorBox ----

    def _torbox(self, path: str):
        req = urllib.request.Request(self._api + path, headers={
            "Authorization": f"Bearer {self._key}", "Accept": "application/json", "User-Agent": "Earmark-server"})
        try:
            with urllib.request.urlopen(req, timeout=TORBOX_TIMEOUT) as res:
                answer = json.loads(res.read())
        except (OSError, ValueError):
            # `from None`: the address in the original error can hold the key.
            raise PickupError(502, "TorBox didn’t answer the server. Try again later.") from None
        if not isinstance(answer, dict) or not answer.get("success"):
            raise PickupError(502, "TorBox refused the server’s request.")
        return answer.get("data")

    def _link(self, file_hash: str, file_id: int) -> str:
        key = urllib.parse.quote(self._key, safe="")
        # Torrents, then files TorBox fetched from a link: kept apart there, as in src/torbox.ts.
        for kind, id_name in (("torrents", "torrent_id"), ("webdl", "web_id")):
            for item in self._torbox(f"/{kind}/mylist?bypass_cache=true") or []:
                if str(item.get("hash", "")).lower() != file_hash:
                    continue
                file = next((f for f in item.get("files") or [] if f.get("id") == file_id), None)
                if not file:
                    continue
                if int(file.get("size") or 0) > MAX_BYTES:
                    raise PickupError(409, "That file is too large for an EPUB.")
                link = self._torbox(f"/{kind}/requestdl?token={key}&{id_name}={int(item['id'])}"
                                    f"&file_id={file_id}&redirect=false")
                if not isinstance(link, str) or not re.match(r"^https?://", link):
                    raise PickupError(502, "TorBox gave no link for that file.")
                return link
        raise PickupError(409, "That EPUB isn’t in the server’s TorBox account.")

    def _fetch(self, file_hash: str, file_id: int, to: str) -> int:
        link = self._link(file_hash, file_id)
        size, until = 0, time.monotonic() + FETCH_SECONDS
        try:
            req = urllib.request.Request(link, headers={"User-Agent": "Earmark-server"})
            with urllib.request.urlopen(req, timeout=TORBOX_TIMEOUT) as res, open(to, "wb") as out:
                said = res.headers.get("Content-Length")
                while chunk := res.read(256 * 1024):
                    size += len(chunk)
                    if size > MAX_BYTES:
                        raise PickupError(409, "That file is too large for an EPUB.")
                    if time.monotonic() > until:
                        raise PickupError(502, "TorBox sent the book too slowly. Try again later.")
                    out.write(chunk)
        except (OSError, ValueError) as e:
            # Only what kind of trouble it was: the text can hold the link.
            log.warning("fetching an EPUB failed: %s", type(e).__name__)
            raise PickupError(502, "The server couldn’t fetch the book from TorBox.") from None
        if said and said.isdigit() and int(said) != size:
            raise PickupError(502, "The book didn’t arrive completely from TorBox. Try again.")
        try:
            with zipfile.ZipFile(to) as book:
                book.getinfo("META-INF/container.xml")
        except (zipfile.BadZipFile, KeyError, OSError):
            raise PickupError(409, "That file isn’t an EPUB.") from None
        return size
