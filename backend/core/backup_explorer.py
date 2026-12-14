import csv
from datetime import datetime
import gzip
import hashlib
import html
import os
import pathlib
import plistlib
import re
import shutil
import sqlite3
import struct
import tempfile
from typing import Any

from core.settings_store import settings_store

APPLE_EPOCH_OFFSET = 978307200  # 2001-01-01 00:00:00 UTC

# Standardowe sciezki baz danych w kopii zapasowej iOS (Manifest.db)
DB_TARGETS = {
    "contacts": ("HomeDomain", "Library/AddressBook/AddressBook.sqlitedb"),
    "messages": ("HomeDomain", "Library/SMS/sms.db"),
    "notes_modern": ("AppDomainGroup-group.com.apple.notes", "NoteStore.sqlite"),
    "notes_legacy": ("HomeDomain", "Library/Notes/notes.sqlite"),
    "calls": ("HomeDomain", "Library/CallHistoryDB/CallHistory.storedata"),
}


class BackupExplorerError(Exception):
    """Bazowy błąd przeglądarki kopii zapasowych."""


class BackupPasswordRequiredError(BackupExplorerError):
    """Kopia jest zaszyfrowana i wymaga podania hasła."""


class WrongBackupPasswordError(BackupExplorerError):
    """Podane hasło do zaszyfrowanej kopii jest nieprawidłowe."""


def _apple_ts_to_iso(val: Any) -> str | None:
    if val is None:
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if num <= 0:
        return None
    if num > 1e14:
        num = num / 1e9
    elif num > 1e11:
        num = num / 1e3
    unix_ts = num + APPLE_EPOCH_OFFSET
    try:
        return datetime.fromtimestamp(unix_ts).strftime("%Y-%m-%d %H:%M:%S")
    except (OSError, OverflowError, ValueError):
        return None


def _dir_size_mb(path: pathlib.Path) -> float:
    if not path.exists():
        return 0.0
    total = 0
    for root, _, files in os.walk(path):
        for name in files:
            try:
                total += os.path.getsize(os.path.join(root, name))
            except OSError:
                pass
    return round(total / (1024 * 1024), 1)


def _backups_root() -> pathlib.Path:
    return pathlib.Path(settings_store.get().files.backups_dir)


def _exports_root() -> pathlib.Path:
    root = _backups_root() / "_exports"
    root.mkdir(parents=True, exist_ok=True)
    return root


def _make_backup_id(backup_dir: pathlib.Path, root: pathlib.Path) -> str:
    rel = backup_dir.relative_to(root).as_posix()
    digest = hashlib.sha1(rel.encode("utf-8")).hexdigest()[:10]
    slug = re.sub(r"[^A-Za-z0-9_-]+", "_", rel).strip("_")[:40] or "backup"
    return f"{slug}_{digest}"


def _read_plist_safe(path: pathlib.Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        with open(path, "rb") as f:
            data = plistlib.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _is_backup_dir(path: pathlib.Path) -> bool:
    return (
        (path / "Manifest.db").is_file()
        or (path / "Manifest.plist").is_file()
        or (path / "Info.plist").is_file()
    )


def _discover_backup_dirs() -> list[pathlib.Path]:
    root = _backups_root()
    if not root.exists():
        return []
    found: list[pathlib.Path] = []
    seen: set[str] = set()

    def add_dir(p: pathlib.Path) -> None:
        key = str(p.resolve()).lower()
        if key not in seen:
            seen.add(key)
            found.append(p)

    for entry in sorted(root.iterdir()):
        if not entry.is_dir() or entry.name.startswith("_"):
            continue
        if _is_backup_dir(entry):
            add_dir(entry)
            continue
        # pymobiledevice3 backup2 tworzy podkatalog <UDID> wewnatrz katalogu docelowego
        for sub in sorted(entry.iterdir()):
            if sub.is_dir() and not sub.name.startswith("_") and _is_backup_dir(sub):
                add_dir(sub)

    return found


def list_local_backups() -> list[dict[str, Any]]:
    """Zwraca listę wszystkich lokalnych kopii zapasowych w folderze backups_dir."""
    root = _backups_root()
    items: list[dict[str, Any]] = []
    for bdir in _discover_backup_dirs():
        info = _read_plist_safe(bdir / "Info.plist")
        manifest = _read_plist_safe(bdir / "Manifest.plist")
        status = _read_plist_safe(bdir / "Status.plist")

        last_dt = info.get("Last Backup Date") or status.get("Date")
        if isinstance(last_dt, datetime):
            last_str = last_dt.strftime("%Y-%m-%d %H:%M")
            sort_ts = last_dt.timestamp()
        else:
            try:
                st_mtime = (bdir / "Manifest.db").stat().st_mtime
                last_str = datetime.fromtimestamp(st_mtime).strftime("%Y-%m-%d %H:%M")
                sort_ts = st_mtime
            except OSError:
                last_str = None
                sort_ts = 0.0

        has_manifest_db = (bdir / "Manifest.db").is_file()
        is_encrypted = bool(manifest.get("IsEncrypted", False))

        items.append(
            {
                "id": _make_backup_id(bdir, root),
                "path": str(bdir),
                "device_name": str(info.get("Device Name") or bdir.name),
                "product_type": str(info.get("Product Type") or ""),
                "product_version": str(info.get("Product Version") or ""),
                "serial_number": str(info.get("Serial Number") or ""),
                "udid": str(info.get("Unique Identifier") or info.get("Target Identifier") or ""),
                "last_backup_date": last_str,
                "is_encrypted": is_encrypted,
                "has_manifest_db": has_manifest_db,
                "size_mb": _dir_size_mb(bdir),
                "_sort_ts": sort_ts,
            }
        )

    items.sort(key=lambda x: x["_sort_ts"], reverse=True)
    for item in items:
        item.pop("_sort_ts", None)
    return items


def resolve_backup_dir(backup_id: str) -> pathlib.Path:
    """Bezpiecznie mapuje backup_id na ścieżkę katalogu kopii (bez path traversal)."""
    root = _backups_root()
    for bdir in _discover_backup_dirs():
        if _make_backup_id(bdir, root) == backup_id:
            return bdir
    raise BackupExplorerError("Nie znaleziono wskazanej kopii zapasowej na dysku.")


# ---------------------------------------------------------------------------
# Deszyfrowanie kopii zapasowej iOS (Keybag + AES-KW + AES-256-CBC)
# ---------------------------------------------------------------------------

class _IOSBackupKeybag:
    """Obsługuje deszyfrowanie Manifest.db oraz plików w zaszyfrowanej kopii iOS 10.2+."""

    def __init__(self, keybag_bytes: bytes, password: str) -> None:
        self._class_keys: dict[int, bytes] = {}
        self._unlock(keybag_bytes, password)

    @staticmethod
    def _parse_tlv(blob: bytes) -> list[tuple[str, bytes]]:
        out: list[tuple[str, bytes]] = []
        pos = 0
        total = len(blob)
        while pos + 8 <= total:
            tag = blob[pos : pos + 4].decode("latin-1", errors="ignore")
            length = struct.unpack(">I", blob[pos + 4 : pos + 8])[0]
            pos += 8
            val = blob[pos : pos + length]
            pos += length
            out.append((tag, val))
        return out

    def _unlock(self, keybag_bytes: bytes, password: str) -> None:
        from cryptography.hazmat.primitives.keywrap import InvalidUnwrap, aes_key_unwrap

        attrs: dict[str, bytes] = {}
        blocks: list[dict[str, bytes]] = []
        cur: dict[str, bytes] | None = None

        for tag, val in self._parse_tlv(keybag_bytes):
            if tag == "UUID":
                if cur is None and "UUID" not in attrs:
                    attrs["UUID"] = val
                else:
                    if cur is not None:
                        blocks.append(cur)
                    cur = {"UUID": val}
            elif cur is not None:
                cur[tag] = val
            else:
                attrs[tag] = val
        if cur is not None:
            blocks.append(cur)

        pwd_bytes = password.encode("utf-8")
        if "DPSL" in attrs and "DPIC" in attrs:
            dpic = struct.unpack(">I", attrs["DPIC"])[0]
            step1 = hashlib.pbkdf2_hmac("sha256", pwd_bytes, attrs["DPSL"], dpic, dklen=32)
        else:
            step1 = pwd_bytes

        if "SALT" not in attrs or "ITER" not in attrs:
            raise BackupExplorerError("Uszkodzony nagłówek BackupKeyBag w Manifest.plist.")
        iterations = struct.unpack(">I", attrs["ITER"])[0]
        passkey = hashlib.pbkdf2_hmac("sha1", step1, attrs["SALT"], iterations, dklen=32)

        unwrapped_any = False
        for blk in blocks:
            if "CLAS" not in blk or "WPKY" not in blk or "WRAP" not in blk:
                continue
            wrap = struct.unpack(">I", blk["WRAP"])[0]
            clas = struct.unpack(">I", blk["CLAS"])[0]
            if wrap & 2:
                try:
                    self._class_keys[clas] = aes_key_unwrap(passkey, blk["WPKY"])
                    unwrapped_any = True
                except InvalidUnwrap:
                    continue

        if not unwrapped_any:
            raise WrongBackupPasswordError("Nieprawidłowe hasło do zaszyfrowanej kopii zapasowej.")

    def unwrap_file_key(self, encryption_key_blob: bytes) -> bytes:
        from cryptography.hazmat.primitives.keywrap import InvalidUnwrap, aes_key_unwrap

        if len(encryption_key_blob) < 44:
            raise BackupExplorerError("Nieprawidłowa długość klucza szyfrującego pliku.")
        pclass = struct.unpack("<I", encryption_key_blob[:4])[0]
        wrapped = encryption_key_blob[4:]
        class_key = self._class_keys.get(pclass)
        if not class_key:
            raise WrongBackupPasswordError(
                f"Brak klucza klasy ochrony {pclass} — hasło może być nieprawidłowe."
            )
        try:
            return aes_key_unwrap(class_key, wrapped)
        except InvalidUnwrap as exc:
            raise WrongBackupPasswordError("Nieprawidłowe hasło do kopii zapasowej.") from exc

    def decrypt_file(
        self,
        src_path: pathlib.Path,
        dst_path: pathlib.Path,
        encryption_key_blob: bytes,
        expected_size: int | None = None,
    ) -> None:
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

        file_key = self.unwrap_file_key(encryption_key_blob)
        cipher = Cipher(algorithms.AES(file_key), modes.CBC(b"\x00" * 16))
        decryptor = cipher.decryptor()

        remaining = expected_size
        with open(src_path, "rb") as fin, open(dst_path, "wb") as fout:
            while True:
                chunk = fin.read(256 * 1024)
                if not chunk:
                    break
                plain = decryptor.update(chunk)
                if remaining is not None:
                    if len(plain) > remaining:
                        plain = plain[:remaining]
                    remaining -= len(plain)
                fout.write(plain)
            tail = decryptor.finalize()
            if tail:
                if remaining is not None:
                    tail = tail[: max(0, remaining)]
                fout.write(tail)


def _extract_file_plist_meta(blob: bytes | None) -> tuple[bytes | None, int | None]:
    """Wyciąga EncryptionKey i Size z binarnego plistu (kolumna file w Manifest.db)."""
    if not blob:
        return None, None
    try:
        plist = plistlib.loads(blob)
    except Exception:
        return None, None

    objects = plist.get("$objects") if isinstance(plist, dict) else None
    if not isinstance(objects, list):
        return None, None

    enc_key: bytes | None = None
    size: int | None = None

    for obj in objects:
        if not isinstance(obj, dict):
            continue
        if "Size" in obj and isinstance(obj["Size"], int):
            size = obj["Size"]
        if "EncryptionKey" in obj:
            ref = obj["EncryptionKey"]
            target = objects[ref.data] if isinstance(ref, plistlib.UID) and ref.data < len(objects) else ref
            if isinstance(target, bytes):
                enc_key = target
            elif isinstance(target, dict) and isinstance(target.get("NS.data"), bytes):
                enc_key = target["NS.data"]
    return enc_key, size


class _BackupSession:
    """Kontekst bezpiecznego odczytu kopii (obsługuje kopie nieszyfrowane i zaszyfrowane)."""

    def __init__(self, backup_dir: pathlib.Path, password: str | None = None) -> None:
        self.backup_dir = backup_dir
        self.password = password or ""
        self.manifest_plist = _read_plist_safe(backup_dir / "Manifest.plist")
        self.info_plist = _read_plist_safe(backup_dir / "Info.plist")
        self.is_encrypted = bool(self.manifest_plist.get("IsEncrypted", False))
        self._tmpdir: tempfile.TemporaryDirectory[str] | None = None
        self._keybag: _IOSBackupKeybag | None = None
        self._manifest_conn: sqlite3.Connection | None = None

    def __enter__(self) -> "_BackupSession":
        manifest_src = self.backup_dir / "Manifest.db"
        if not manifest_src.is_file():
            raise BackupExplorerError(
                "Wybrana kopia jest niekompletna — brak pliku Manifest.db."
            )

        self._tmpdir = tempfile.TemporaryDirectory(prefix="omnicontrol_bkp_")
        tmp_path = pathlib.Path(self._tmpdir.name)

        if self.is_encrypted:
            if not self.password:
                raise BackupPasswordRequiredError(
                    "Ta kopia zapasowa jest zaszyfrowana. Podaj hasło kopii iTunes/iPhone, aby ją otworzyć."
                )
            keybag_bytes = self.manifest_plist.get("BackupKeyBag")
            manifest_key = self.manifest_plist.get("ManifestKey")
            if not isinstance(keybag_bytes, bytes) or not isinstance(manifest_key, bytes):
                raise BackupExplorerError("Brak danych szyfrowania w Manifest.plist.")

            self._keybag = _IOSBackupKeybag(keybag_bytes, self.password)
            decrypted_manifest = tmp_path / "Manifest.db"
            self._keybag.decrypt_file(manifest_src, decrypted_manifest, manifest_key)
            with open(decrypted_manifest, "rb") as f:
                header = f.read(16)
            if not header.startswith(b"SQLite format 3"):
                raise WrongBackupPasswordError(
                    "Nieprawidłowe hasło — nie udało się odszyfrować Manifest.db."
                )
            manifest_to_open = decrypted_manifest
        else:
            manifest_to_open = manifest_src

        self._manifest_conn = sqlite3.connect(str(manifest_to_open))
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        if self._manifest_conn is not None:
            try:
                self._manifest_conn.close()
            except Exception:
                pass
            self._manifest_conn = None
        if self._tmpdir is not None:
            try:
                self._tmpdir.cleanup()
            except Exception:
                pass
            self._tmpdir = None

    def extract_db(self, domain: str, relative_path: str) -> pathlib.Path | None:
        """Lokalizuje (i ewentualnie odszyfrowuje) wskazany plik bazy danych z kopii."""
        if self._manifest_conn is None or self._tmpdir is None:
            return None

        cur = self._manifest_conn.execute(
            "SELECT fileID, file FROM Files WHERE domain = ? AND relativePath = ? AND flags = 1 LIMIT 1",
            (domain, relative_path),
        )
        row = cur.fetchone()
        if not row:
            return None

        file_id, file_blob = row[0], row[1]
        if not file_id or len(file_id) < 2:
            return None

        # Layout iOS 10+: <backup>/<2-char prefix>/<fileID>, starszy: <backup>/<fileID>
        src = self.backup_dir / file_id[:2] / file_id
        if not src.is_file():
            src = self.backup_dir / file_id
        if not src.is_file():
            return None

        dst = pathlib.Path(self._tmpdir.name) / f"{file_id}.sqlite"
        if self.is_encrypted and self._keybag is not None:
            enc_key, size = _extract_file_plist_meta(file_blob)
            if not enc_key:
                return None
            self._keybag.decrypt_file(src, dst, enc_key, expected_size=size)
            return dst

        shutil.copy2(src, dst)
        return dst


# ---------------------------------------------------------------------------
# Parsery baz danych iOS: Kontakty, SMS/iMessage, Notatki, Połączenia
# ---------------------------------------------------------------------------

def _extract_attributed_body_text(blob: bytes | None) -> str:
    """Wyciąga czysty tekst z kolumny attributedBody (iOS 16+ NSStreamTyped)."""
    if not blob or not isinstance(blob, (bytes, bytearray)):
        return ""
    data = bytes(blob)
    idx = data.find(b"NSString")
    if idx == -1:
        return ""
    chunk = data[idx + 8 :]
    plus = chunk.find(b"+")
    if plus == -1 or plus + 2 > len(chunk):
        return ""

    pos = plus + 1
    first = chunk[pos]
    pos += 1
    if first < 0x80:
        length = first
    elif first == 0x81 and pos + 2 <= len(chunk):
        length = struct.unpack("<H", chunk[pos : pos + 2])[0]
        pos += 2
    elif first == 0x82 and pos + 4 <= len(chunk):
        length = struct.unpack("<I", chunk[pos : pos + 4])[0]
        pos += 4
    elif first == 0x83 and pos + 8 <= len(chunk):
        length = struct.unpack("<Q", chunk[pos : pos + 8])[0]
        pos += 8
    else:
        return ""

    if length <= 0 or pos + length > len(chunk):
        return ""
    return chunk[pos : pos + length].decode("utf-8", errors="replace").strip()


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    val = 0
    shift = 0
    while pos < len(buf):
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
    return val, pos


def _iter_proto_fields(buf: bytes) -> list[tuple[int, int, Any]]:
    fields: list[tuple[int, int, Any]] = []
    pos = 0
    total = len(buf)
    while pos < total:
        key, pos = _read_varint(buf, pos)
        field_num = key >> 3
        wire_type = key & 0x07
        if wire_type == 0:
            v, pos = _read_varint(buf, pos)
            fields.append((field_num, wire_type, v))
        elif wire_type == 1:
            fields.append((field_num, wire_type, buf[pos : pos + 8]))
            pos += 8
        elif wire_type == 2:
            ln, pos = _read_varint(buf, pos)
            fields.append((field_num, wire_type, buf[pos : pos + ln]))
            pos += ln
        elif wire_type == 5:
            fields.append((field_num, wire_type, buf[pos : pos + 4]))
            pos += 4
        else:
            break
    return fields


def _extract_note_protobuf_text(blob: bytes | None) -> str:
    """Dekompresuje ZICNOTEDATA.ZDATA (gzip + protobuf Apple Notes) do czystego tekstu UTF-8."""
    if not blob:
        return ""
    raw = bytes(blob)
    if raw.startswith(b"\x1f\x8b"):
        try:
            raw = gzip.decompress(raw)
        except Exception:
            return ""
    try:
        for fnum, wtype, val in _iter_proto_fields(raw):
            if fnum == 2 and wtype == 2 and isinstance(val, bytes):
                for fnum2, wtype2, val2 in _iter_proto_fields(val):
                    if fnum2 == 3 and wtype2 == 2 and isinstance(val2, bytes):
                        for fnum3, wtype3, val3 in _iter_proto_fields(val2):
                            if fnum3 == 2 and wtype3 == 2 and isinstance(val3, bytes):
                                return val3.decode("utf-8", errors="replace").strip()
    except Exception:
        pass
    return ""


def _parse_contacts(db_path: pathlib.Path | None) -> list[dict[str, Any]]:
    if not db_path or not db_path.is_file():
        return []
    conn = sqlite3.connect(str(db_path))
    try:
        people: dict[int, dict[str, Any]] = {}
        cur = conn.execute(
            """
            SELECT ROWID, First, Middle, Last, Organization, Note
            FROM ABPerson
            ORDER BY COALESCE(First, Last, Organization, '') COLLATE NOCASE
            """
        )
        for row in cur.fetchall():
            rid = int(row[0])
            first = (row[1] or "").strip()
            middle = (row[2] or "").strip()
            last = (row[3] or "").strip()
            org = (row[4] or "").strip()
            note = (row[5] or "").strip()
            full_name = " ".join(p for p in (first, middle, last) if p).strip() or org or "(Bez nazwy)"
            people[rid] = {
                "id": rid,
                "first_name": first,
                "middle_name": middle,
                "last_name": last,
                "full_name": full_name,
                "organization": org,
                "note": note,
                "phones": [],
                "emails": [],
            }

        cur_mv = conn.execute(
            """
            SELECT record_id, property, value
            FROM ABMultiValue
            WHERE value IS NOT NULL AND TRIM(value) != ''
            """
        )
        for rec_id, prop, val in cur_mv.fetchall():
            p = people.get(int(rec_id))
            if not p:
                continue
            sval = str(val).strip()
            if prop == 3 and sval not in p["phones"]:
                p["phones"].append(sval)
            elif prop == 4 and sval not in p["emails"]:
                p["emails"].append(sval)

        return list(people.values())
    except sqlite3.Error:
        return []
    finally:
        conn.close()


def _parse_chats(db_path: pathlib.Path | None) -> tuple[list[dict[str, Any]], int]:
    if not db_path or not db_path.is_file():
        return [], 0
    conn = sqlite3.connect(str(db_path))
    try:
        total_msgs = int(conn.execute("SELECT COUNT(*) FROM message").fetchone()[0] or 0)
        cols = {row[1] for row in conn.execute("PRAGMA table_info(message)").fetchall()}
        has_attr = "attributedBody" in cols

        cur = conn.execute(
            """
            SELECT
                c.ROWID,
                c.chat_identifier,
                c.display_name,
                c.service_name,
                COUNT(cmj.message_id) AS msg_count,
                MAX(m.date) AS last_date,
                MAX(cmj.message_id) AS last_msg_id
            FROM chat c
            LEFT JOIN chat_message_join cmj ON cmj.chat_id = c.ROWID
            LEFT JOIN message m ON m.ROWID = cmj.message_id
            GROUP BY c.ROWID
            HAVING msg_count > 0
            ORDER BY last_date DESC
            """
        )

        chats: list[dict[str, Any]] = []
        for row in cur.fetchall():
            chat_id, ident, display, service, msg_count, last_date, last_msg_id = row
            preview = ""
            if last_msg_id:
                q = (
                    "SELECT text, attributedBody FROM message WHERE ROWID = ?"
                    if has_attr
                    else "SELECT text, NULL FROM message WHERE ROWID = ?"
                )
                mrow = conn.execute(q, (last_msg_id,)).fetchone()
                if mrow:
                    txt = (mrow[0] or "").strip()
                    if not txt and mrow[1]:
                        txt = _extract_attributed_body_text(mrow[1])
                    preview = txt[:120]

            chats.append(
                {
                    "id": int(chat_id),
                    "identifier": str(ident or ""),
                    "display_name": str(display or ident or f"Czat #{chat_id}"),
                    "service": str(service or "SMS"),
                    "message_count": int(msg_count or 0),
                    "last_date": _apple_ts_to_iso(last_date),
                    "preview": preview,
                }
            )
        return chats, total_msgs
    except sqlite3.Error:
        return [], 0
    finally:
        conn.close()


def _parse_chat_messages(
    db_path: pathlib.Path | None,
    chat_id: int,
    limit: int = 400,
) -> list[dict[str, Any]]:
    if not db_path or not db_path.is_file():
        return []
    conn = sqlite3.connect(str(db_path))
    try:
        cols = {row[1] for row in conn.execute("PRAGMA table_info(message)").fetchall()}
        has_attr = "attributedBody" in cols
        attr_col = "m.attributedBody" if has_attr else "NULL"

        cur = conn.execute(
            f"""
            SELECT
                m.ROWID,
                m.text,
                {attr_col},
                m.is_from_me,
                m.date,
                m.service,
                h.id AS sender
            FROM message m
            INNER JOIN chat_message_join cmj ON cmj.message_id = m.ROWID
            LEFT JOIN handle h ON h.ROWID = m.handle_id
            WHERE cmj.chat_id = ?
            ORDER BY m.date DESC
            LIMIT ?
            """,
            (chat_id, max(1, min(limit, 5000))),
        )
        rows = cur.fetchall()
        rows.reverse()

        messages: list[dict[str, Any]] = []
        for row in rows:
            mid, text, attr_body, is_from_me, dt, service, sender = row
            body = (text or "").strip()
            if not body and attr_body:
                body = _extract_attributed_body_text(attr_body)
            if not body:
                body = "[Załącznik / multimedia]"
            messages.append(
                {
                    "id": int(mid),
                    "text": body,
                    "is_from_me": bool(is_from_me),
                    "date": _apple_ts_to_iso(dt),
                    "service": str(service or "SMS"),
                    "sender": "Ja" if is_from_me else str(sender or ""),
                }
            )
        return messages
    except sqlite3.Error:
        return []
    finally:
        conn.close()


def _parse_notes(
    modern_db: pathlib.Path | None,
    legacy_db: pathlib.Path | None,
) -> list[dict[str, Any]]:
    notes: list[dict[str, Any]] = []

    if modern_db and modern_db.is_file():
        conn = sqlite3.connect(str(modern_db))
        try:
            cols = {
                row[1]
                for row in conn.execute("PRAGMA table_info(ZICCLOUDSYNCINGOBJECT)").fetchall()
            }
            if cols:
                title_col = "o.ZTITLE1" if "ZTITLE1" in cols else "NULL"
                snippet_col = "o.ZSNIPPET" if "ZSNIPPET" in cols else "NULL"
                mod_col = (
                    "o.ZMODIFICATIONDATE1"
                    if "ZMODIFICATIONDATE1" in cols
                    else ("o.ZMODIFICATIONDATE" if "ZMODIFICATIONDATE" in cols else "NULL")
                )
                cre_col = (
                    "o.ZCREATIONDATE3"
                    if "ZCREATIONDATE3" in cols
                    else ("o.ZCREATIONDATE1" if "ZCREATIONDATE1" in cols else "NULL")
                )
                folder_col = "o.ZFOLDER" if "ZFOLDER" in cols else "NULL"
                del_cond = "AND COALESCE(o.ZMARKEDFORDELETION, 0) = 0" if "ZMARKEDFORDELETION" in cols else ""

                folders: dict[int, str] = {}
                if "ZTITLE2" in cols:
                    try:
                        for fpk, ftitle in conn.execute(
                            "SELECT Z_PK, ZTITLE2 FROM ZICCLOUDSYNCINGOBJECT WHERE ZTITLE2 IS NOT NULL"
                        ).fetchall():
                            folders[int(fpk)] = str(ftitle)
                    except sqlite3.Error:
                        pass

                has_data_table = bool(
                    conn.execute(
                        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='ZICNOTEDATA'"
                    ).fetchone()
                )
                if has_data_table and "ZNOTEDATA" in cols:
                    sql = f"""
                        SELECT o.Z_PK, {title_col}, {snippet_col}, {cre_col}, {mod_col}, {folder_col}, d.ZDATA
                        FROM ZICCLOUDSYNCINGOBJECT o
                        LEFT JOIN ZICNOTEDATA d ON d.Z_PK = o.ZNOTEDATA
                        WHERE (o.ZNOTEDATA IS NOT NULL OR {title_col} IS NOT NULL) {del_cond}
                        ORDER BY {mod_col} DESC
                    """
                else:
                    sql = f"""
                        SELECT o.Z_PK, {title_col}, {snippet_col}, {cre_col}, {mod_col}, {folder_col}, NULL
                        FROM ZICCLOUDSYNCINGOBJECT o
                        WHERE {title_col} IS NOT NULL {del_cond}
                        ORDER BY {mod_col} DESC
                    """

                for row in conn.execute(sql).fetchall():
                    pk, title, snippet, cre, mod, fpk, zdata = row
                    body = _extract_note_protobuf_text(zdata)
                    if not body:
                        body = "\n".join(p for p in (title, snippet) if p).strip()
                    clean_title = (title or "").strip()
                    if not clean_title and body:
                        clean_title = body.splitlines()[0][:80]
                    if not clean_title and not body:
                        continue
                    notes.append(
                        {
                            "id": int(pk),
                            "title": clean_title or "(Bez tytułu)",
                            "body": body,
                            "folder": folders.get(int(fpk), "Notatki") if fpk is not None else "Notatki",
                            "created_at": _apple_ts_to_iso(cre),
                            "modified_at": _apple_ts_to_iso(mod),
                        }
                    )
        except sqlite3.Error:
            pass
        finally:
            conn.close()

    if not notes and legacy_db and legacy_db.is_file():
        conn = sqlite3.connect(str(legacy_db))
        try:
            for row in conn.execute(
                """
                SELECT n.Z_PK, n.ZTITLE, b.ZCONTENT, n.ZCREATIONDATE, n.ZMODIFICATIONDATE
                FROM ZNOTE n
                LEFT JOIN ZNOTEBODY b ON b.Z_PK = n.ZBODY
                ORDER BY n.ZMODIFICATIONDATE DESC
                """
            ).fetchall():
                pk, title, content, cre, mod = row
                plain = re.sub(r"<[^>]+>", "", str(content or "")).strip()
                notes.append(
                    {
                        "id": int(pk),
                        "title": str(title or "(Bez tytułu)"),
                        "body": plain,
                        "folder": "Notatki",
                        "created_at": _apple_ts_to_iso(cre),
                        "modified_at": _apple_ts_to_iso(mod),
                    }
                )
        except sqlite3.Error:
            pass
        finally:
            conn.close()

    return notes


def _parse_calls(db_path: pathlib.Path | None, limit: int = 1000) -> list[dict[str, Any]]:
    if not db_path or not db_path.is_file():
        return []
    conn = sqlite3.connect(str(db_path))
    try:
        cols = {row[1] for row in conn.execute("PRAGMA table_info(ZCALLRECORD)").fetchall()}
        if not cols:
            return []
        addr_col = "ZADDRESS" if "ZADDRESS" in cols else "NULL"
        date_col = "ZDATE" if "ZDATE" in cols else "NULL"
        dur_col = "ZDURATION" if "ZDURATION" in cols else "0"
        ans_col = "ZANSWERED" if "ZANSWERED" in cols else "0"
        orig_col = "ZORIGINATED" if "ZORIGINATED" in cols else "0"
        svc_col = "ZSERVICE_PROVIDER" if "ZSERVICE_PROVIDER" in cols else "NULL"

        cur = conn.execute(
            f"""
            SELECT Z_PK, {addr_col}, {date_col}, {dur_col}, {ans_col}, {orig_col}, {svc_col}
            FROM ZCALLRECORD
            ORDER BY {date_col} DESC
            LIMIT ?
            """,
            (max(1, min(limit, 5000)),),
        )
        calls: list[dict[str, Any]] = []
        for row in cur.fetchall():
            pk, addr, dt, dur, answered, originated, svc = row
            if isinstance(addr, bytes):
                addr_str = addr.decode("utf-8", errors="replace")
            else:
                addr_str = str(addr or "Nieznany numer")
            is_outgoing = bool(originated)
            is_answered = bool(answered)
            direction = (
                "Wychodzące"
                if is_outgoing
                else ("Odebrane" if is_answered else "Nieodebrane")
            )
            svc_raw = str(svc or "")
            if "facetime" in svc_raw.lower():
                service_label = "FaceTime"
            elif "whatsapp" in svc_raw.lower():
                service_label = "WhatsApp"
            elif "telephony" in svc_raw.lower() or not svc_raw:
                service_label = "Telefon"
            else:
                service_label = svc_raw.split(".")[-1]

            calls.append(
                {
                    "id": int(pk),
                    "address": addr_str,
                    "date": _apple_ts_to_iso(dt),
                    "duration_s": round(float(dur or 0), 1),
                    "direction": direction,
                    "answered": is_answered,
                    "outgoing": is_outgoing,
                    "service": service_label,
                }
            )
        return calls
    except sqlite3.Error:
        return []
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Publiczne API przeglądarki kopii zapasowych (podgląd + eksport na dysk)
# ---------------------------------------------------------------------------

def get_backup_summary(backup_id: str, password: str | None = None) -> dict[str, Any]:
    bdir = resolve_backup_dir(backup_id)
    with _BackupSession(bdir, password=password) as session:
        contacts_db = session.extract_db(*DB_TARGETS["contacts"])
        messages_db = session.extract_db(*DB_TARGETS["messages"])
        notes_modern = session.extract_db(*DB_TARGETS["notes_modern"])
        notes_legacy = session.extract_db(*DB_TARGETS["notes_legacy"])
        calls_db = session.extract_db(*DB_TARGETS["calls"])

        contacts = _parse_contacts(contacts_db)
        chats, msg_count = _parse_chats(messages_db)
        notes = _parse_notes(notes_modern, notes_legacy)
        calls = _parse_calls(calls_db, limit=5000)

        return {
            "backup_id": backup_id,
            "device_name": str(session.info_plist.get("Device Name") or bdir.name),
            "product_version": str(session.info_plist.get("Product Version") or ""),
            "is_encrypted": session.is_encrypted,
            "counts": {
                "contacts": len(contacts),
                "chats": len(chats),
                "messages": msg_count,
                "notes": len(notes),
                "calls": len(calls),
            },
        }


def get_backup_contacts(
    backup_id: str,
    password: str | None = None,
    query: str = "",
) -> list[dict[str, Any]]:
    bdir = resolve_backup_dir(backup_id)
    with _BackupSession(bdir, password=password) as session:
        contacts = _parse_contacts(session.extract_db(*DB_TARGETS["contacts"]))
        q = query.strip().lower()
        if not q:
            return contacts
        return [
            c
            for c in contacts
            if q in c["full_name"].lower()
            or q in c["organization"].lower()
            or any(q in ph.lower() for ph in c["phones"])
            or any(q in em.lower() for em in c["emails"])
        ]


def get_backup_chats(backup_id: str, password: str | None = None) -> list[dict[str, Any]]:
    bdir = resolve_backup_dir(backup_id)
    with _BackupSession(bdir, password=password) as session:
        chats, _ = _parse_chats(session.extract_db(*DB_TARGETS["messages"]))
        return chats


def get_backup_chat_messages(
    backup_id: str,
    chat_id: int,
    password: str | None = None,
    limit: int = 400,
) -> list[dict[str, Any]]:
    bdir = resolve_backup_dir(backup_id)
    with _BackupSession(bdir, password=password) as session:
        return _parse_chat_messages(session.extract_db(*DB_TARGETS["messages"]), chat_id, limit=limit)


def get_backup_notes(backup_id: str, password: str | None = None) -> list[dict[str, Any]]:
    bdir = resolve_backup_dir(backup_id)
    with _BackupSession(bdir, password=password) as session:
        return _parse_notes(
            session.extract_db(*DB_TARGETS["notes_modern"]),
            session.extract_db(*DB_TARGETS["notes_legacy"]),
        )


def get_backup_calls(
    backup_id: str,
    password: str | None = None,
    limit: int = 500,
) -> list[dict[str, Any]]:
    bdir = resolve_backup_dir(backup_id)
    with _BackupSession(bdir, password=password) as session:
        return _parse_calls(session.extract_db(*DB_TARGETS["calls"]), limit=limit)


# ---------------------------------------------------------------------------
# Eksportery do czytelnych plików (.vcf, .csv, .html, .txt)
# ---------------------------------------------------------------------------

def _vcf_escape(val: str) -> str:
    return (
        val.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
    )


def _write_contacts_vcf(contacts: list[dict[str, Any]], out_path: pathlib.Path) -> int:
    lines: list[str] = []
    for c in contacts:
        lines.append("BEGIN:VCARD")
        lines.append("VERSION:3.0")
        lines.append(
            f"N:{_vcf_escape(c['last_name'])};{_vcf_escape(c['first_name'])};{_vcf_escape(c['middle_name'])};;"
        )
        lines.append(f"FN:{_vcf_escape(c['full_name'])}")
        if c["organization"]:
            lines.append(f"ORG:{_vcf_escape(c['organization'])}")
        for ph in c["phones"]:
            lines.append(f"TEL;TYPE=CELL:{ph}")
        for em in c["emails"]:
            lines.append(f"EMAIL;TYPE=INTERNET:{em}")
        if c["note"]:
            lines.append(f"NOTE:{_vcf_escape(c['note'])}")
        lines.append("END:VCARD")
    out_path.write_text("\r\n".join(lines) + ("\r\n" if lines else ""), encoding="utf-8")
    return len(contacts)


def _write_contacts_csv(contacts: list[dict[str, Any]], out_path: pathlib.Path) -> int:
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["Imię i nazwisko", "Imię", "Nazwisko", "Firma", "Telefony", "E-maile", "Notatka"])
        for c in contacts:
            w.writerow(
                [
                    c["full_name"],
                    c["first_name"],
                    c["last_name"],
                    c["organization"],
                    ", ".join(c["phones"]),
                    ", ".join(c["emails"]),
                    c["note"],
                ]
            )
    return len(contacts)


def _write_messages_html(
    device_name: str,
    chats_with_msgs: list[tuple[dict[str, Any], list[dict[str, Any]]]],
    out_path: pathlib.Path,
) -> int:
    total = sum(len(msgs) for _, msgs in chats_with_msgs)
    sections: list[str] = []
    for chat, msgs in chats_with_msgs:
        bubbles: list[str] = []
        for m in msgs:
            cls = "me" if m["is_from_me"] else "them"
            meta = f"{html.escape(m['sender'])} · {html.escape(m['date'] or '')} ({html.escape(m['service'])})"
            body = html.escape(m["text"]).replace("\n", "<br>")
            bubbles.append(
                f"<div class='msg {cls}'><div class='meta'>{meta}</div><div class='body'>{body}</div></div>"
            )
        sections.append(
            f"<section class='chat'><h2>{html.escape(chat['display_name'])} "
            f"<span>({html.escape(chat['identifier'])} · {len(msgs)} wiad.)</span></h2>"
            + "".join(bubbles)
            + "</section>"
        )

    doc = f"""<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<title>Wiadomości SMS/iMessage — {html.escape(device_name)}</title>
<style>
  body {{ font-family: -apple-system, Segoe UI, Roboto, sans-serif; background: #141416; color: #ececf0; max-width: 880px; margin: 0 auto; padding: 24px; }}
  h1 {{ font-size: 20px; margin-bottom: 4px; }}
  .sub {{ color: #9a9aa4; font-size: 13px; margin-bottom: 24px; }}
  .chat {{ background: #1e1e22; border: 1px solid #2e2e34; border-radius: 14px; padding: 16px; margin-bottom: 20px; }}
  .chat h2 {{ font-size: 15px; margin: 0 0 12px 0; border-bottom: 1px solid #2c2c32; padding-bottom: 8px; }}
  .chat h2 span {{ font-weight: 400; color: #8c8c96; font-size: 12px; }}
  .msg {{ max-width: 78%; padding: 9px 12px; border-radius: 12px; margin: 6px 0; line-height: 1.45; font-size: 13.5px; word-break: break-word; }}
  .msg.them {{ background: #2c2c32; margin-right: auto; }}
  .msg.me {{ background: #0a84ff; color: #fff; margin-left: auto; }}
  .msg .meta {{ font-size: 10.5px; opacity: 0.72; margin-bottom: 3px; }}
  @media print {{ body {{ background: #fff; color: #111; }} .chat {{ border-color: #ddd; background: #fff; }} .msg.them {{ background: #f1f1f4; color: #111; }} .msg.me {{ background: #0a84ff; color: #fff; }} }}
</style>
</head>
<body>
  <h1>Wiadomości SMS i iMessage — {html.escape(device_name)}</h1>
  <div class="sub">Wyeksportowano przez OmniControl · {len(chats_with_msgs)} konwersacji · {total} wiadomości</div>
  {"".join(sections)}
</body>
</html>"""
    out_path.write_text(doc, encoding="utf-8")
    return total


def _write_messages_csv(
    chats_with_msgs: list[tuple[dict[str, Any], list[dict[str, Any]]]],
    out_path: pathlib.Path,
) -> int:
    total = 0
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["Konwersacja", "Data", "Nadawca", "Usługa", "Treść"])
        for chat, msgs in chats_with_msgs:
            for m in msgs:
                w.writerow([chat["display_name"], m["date"] or "", m["sender"], m["service"], m["text"]])
                total += 1
    return total


def _write_notes_html(device_name: str, notes: list[dict[str, Any]], out_path: pathlib.Path) -> int:
    cards: list[str] = []
    for n in notes:
        meta = f"Folder: {html.escape(n['folder'])} · Zmodyfikowano: {html.escape(n['modified_at'] or '—')}"
        body = html.escape(n["body"]).replace("\n", "<br>")
        cards.append(
            f"<article class='note'><h2>{html.escape(n['title'])}</h2>"
            f"<div class='meta'>{meta}</div><div class='body'>{body}</div></article>"
        )
    doc = f"""<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<title>Notatki — {html.escape(device_name)}</title>
<style>
  body {{ font-family: -apple-system, Segoe UI, Roboto, sans-serif; background: #141416; color: #ececf0; max-width: 860px; margin: 0 auto; padding: 24px; }}
  .note {{ background: #1e1e22; border: 1px solid #2e2e34; border-radius: 14px; padding: 16px; margin-bottom: 16px; }}
  .note h2 {{ margin: 0 0 4px 0; font-size: 16px; }}
  .meta {{ color: #8c8c96; font-size: 11.5px; margin-bottom: 10px; }}
  .body {{ font-size: 13.5px; line-height: 1.55; white-space: pre-wrap; }}
</style>
</head>
<body>
  <h1>Notatki iPhone — {html.escape(device_name)}</h1>
  <p style="color:#8c8c96;font-size:13px">Łącznie notatek: {len(notes)}</p>
  {"".join(cards)}
</body>
</html>"""
    out_path.write_text(doc, encoding="utf-8")
    return len(notes)


def _write_notes_txt(notes: list[dict[str, Any]], out_path: pathlib.Path) -> int:
    parts: list[str] = []
    for n in notes:
        parts.append(
            f"=== {n['title']} ===\n"
            f"Folder: {n['folder']} | Data: {n['modified_at'] or '—'}\n\n"
            f"{n['body']}\n"
        )
    out_path.write_text("\n".join(parts), encoding="utf-8")
    return len(notes)


def _write_calls_csv(calls: list[dict[str, Any]], out_path: pathlib.Path) -> int:
    with open(out_path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f, delimiter=";")
        w.writerow(["Numer / Kontakt", "Data", "Kierunek", "Czas (s)", "Usługa"])
        for c in calls:
            w.writerow([c["address"], c["date"] or "", c["direction"], c["duration_s"], c["service"]])
    return len(calls)


def export_backup_data(
    backup_id: str,
    kind: str,
    password: str | None = None,
    chat_id: int | None = None,
) -> dict[str, Any]:
    """Eksportuje wybraną kategorię (lub wszystko) z kopii zapasowej do czytelnych plików."""
    bdir = resolve_backup_dir(backup_id)
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")

    with _BackupSession(bdir, password=password) as session:
        device_name = str(session.info_plist.get("Device Name") or bdir.name)
        safe_dev = re.sub(r"[^A-Za-z0-9._-]+", "_", device_name).strip("_") or "iPhone"
        out_dir = _exports_root() / f"{safe_dev}_{ts}"
        out_dir.mkdir(parents=True, exist_ok=True)
        created_files: list[str] = []
        exported_counts: dict[str, int] = {}

        if kind in ("contacts_vcf", "contacts_csv", "all"):
            contacts = _parse_contacts(session.extract_db(*DB_TARGETS["contacts"]))
            if kind in ("contacts_vcf", "all"):
                p = out_dir / "Kontakty.vcf"
                exported_counts["contacts_vcf"] = _write_contacts_vcf(contacts, p)
                created_files.append(str(p))
            if kind in ("contacts_csv", "all"):
                p = out_dir / "Kontakty.csv"
                exported_counts["contacts_csv"] = _write_contacts_csv(contacts, p)
                created_files.append(str(p))

        if kind in ("messages_html", "messages_csv", "all"):
            msg_db = session.extract_db(*DB_TARGETS["messages"])
            chats, _ = _parse_chats(msg_db)
            if chat_id is not None:
                chats = [c for c in chats if c["id"] == chat_id]
            chats_with_msgs = [
                (c, _parse_chat_messages(msg_db, c["id"], limit=5000)) for c in chats
            ]
            suffix = f"_czat_{chat_id}" if chat_id is not None else ""
            if kind in ("messages_html", "all"):
                p = out_dir / f"Wiadomosci{suffix}.html"
                exported_counts["messages_html"] = _write_messages_html(device_name, chats_with_msgs, p)
                created_files.append(str(p))
            if kind in ("messages_csv", "all"):
                p = out_dir / f"Wiadomosci{suffix}.csv"
                exported_counts["messages_csv"] = _write_messages_csv(chats_with_msgs, p)
                created_files.append(str(p))

        if kind in ("notes_html", "notes_txt", "all"):
            notes = _parse_notes(
                session.extract_db(*DB_TARGETS["notes_modern"]),
                session.extract_db(*DB_TARGETS["notes_legacy"]),
            )
            if kind in ("notes_html", "all"):
                p = out_dir / "Notatki.html"
                exported_counts["notes_html"] = _write_notes_html(device_name, notes, p)
                created_files.append(str(p))
            if kind in ("notes_txt", "all"):
                p = out_dir / "Notatki.txt"
                exported_counts["notes_txt"] = _write_notes_txt(notes, p)
                created_files.append(str(p))

        if kind in ("calls_csv", "all"):
            calls = _parse_calls(session.extract_db(*DB_TARGETS["calls"]), limit=5000)
            p = out_dir / "Historia_polaczen.csv"
            exported_counts["calls_csv"] = _write_calls_csv(calls, p)
            created_files.append(str(p))

        return {
            "ok": True,
            "folder": str(out_dir),
            "files": created_files,
            "counts": exported_counts,
        }
