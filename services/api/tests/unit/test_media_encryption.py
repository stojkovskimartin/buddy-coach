"""Photo files encrypted at rest (ADR-0013): format, integrity, legacy files, encrypt-photos."""

from __future__ import annotations

import io
import logging
import os
import uuid
from pathlib import Path

import pytest
from PIL import Image

from buddy_coach.core.errors import PhotoUnreadableError
from buddy_coach.media.storage import MAGIC, EncryptedPhotoStorage, LocalPhotoStorage

KEY = os.urandom(32)


def _jpeg() -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (40, 30), "green").save(out, format="JPEG")
    return out.getvalue()


def _storage(root: Path, key: bytes = KEY) -> EncryptedPhotoStorage:
    return EncryptedPhotoStorage(LocalPhotoStorage(str(root)), key)


def _temporary_files(folder: Path) -> list[str]:
    return [p.name for p in folder.iterdir() if p.suffix == ".tmp"]


async def _yes() -> bool:
    return True


async def _no() -> bool:
    return False


async def test_round_trip_and_the_bytes_on_disk_are_not_the_photo(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo, full, thumb = uuid.uuid4(), uuid.uuid4(), _jpeg(), b"\xff\xd8\xffthumb"
    await storage.put(user, photo, full, thumb)

    assert await storage.get(user, photo, "full") == full
    assert await storage.get(user, photo, "thumb") == thumb
    on_disk = (tmp_path / str(user) / f"{photo}.jpg").read_bytes()
    assert on_disk.startswith(MAGIC + b"\x01")
    assert full not in on_disk
    assert len(on_disk) == len(full) + 4 + 1 + 12 + 16  # header, key id, nonce, tag


async def test_the_same_photo_encrypts_differently_each_time(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    path = tmp_path / str(user) / f"{photo}.jpg"
    await storage.put(user, photo, b"same", b"same")
    first = path.read_bytes()
    await storage.put(user, photo, b"same", b"same")
    assert path.read_bytes() != first  # a fresh nonce


async def test_a_changed_byte_is_refused(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    await storage.put(user, photo, _jpeg(), b"thumb")
    path = tmp_path / str(user) / f"{photo}.jpg"
    data = bytearray(path.read_bytes())
    data[-20] ^= 0x01
    path.write_bytes(bytes(data))

    with pytest.raises(PhotoUnreadableError):
        await storage.get(user, photo, "full")


async def test_a_file_moved_to_another_photo_user_or_size_is_refused(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, other_user, photo, other_photo = uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), uuid.uuid4()
    await storage.put(user, photo, _jpeg(), b"thumb")
    sealed = (tmp_path / str(user) / f"{photo}.jpg").read_bytes()

    await storage.put(user, other_photo, b"x", b"x")
    (tmp_path / str(user) / f"{other_photo}.jpg").write_bytes(sealed)
    await storage.put(other_user, photo, b"x", b"x")
    (tmp_path / str(other_user) / f"{photo}.jpg").write_bytes(sealed)
    (tmp_path / str(user) / f"{photo}_thumb.jpg").write_bytes(sealed)

    for owner, photo_id, size in [
        (user, other_photo, "full"),
        (other_user, photo, "full"),
        (user, photo, "thumb"),
    ]:
        with pytest.raises(PhotoUnreadableError):
            await storage.get(owner, photo_id, size)  # type: ignore[arg-type]


async def test_another_key_cannot_read_it(tmp_path: Path) -> None:
    user, photo = uuid.uuid4(), uuid.uuid4()
    await _storage(tmp_path).put(user, photo, _jpeg(), b"thumb")

    with pytest.raises(PhotoUnreadableError):
        await _storage(tmp_path, os.urandom(32)).get(user, photo, "full")


async def test_an_unknown_key_id_or_format_is_refused(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    await storage.put(user, photo, _jpeg(), b"thumb")
    path = tmp_path / str(user) / f"{photo}.jpg"
    data = path.read_bytes()
    path.write_bytes(MAGIC + b"\x02" + data[5:])
    with pytest.raises(PhotoUnreadableError):
        await storage.get(user, photo, "full")
    path.write_bytes(b"GIF89a not a photo")
    with pytest.raises(PhotoUnreadableError):
        await storage.get(user, photo, "full")


@pytest.mark.parametrize("cut", [4, 5, 16, 32])
async def test_a_cut_off_file_is_refused_as_unreadable(tmp_path: Path, cut: int) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    await storage.put(user, photo, _jpeg(), b"thumb")
    path = tmp_path / str(user) / f"{photo}.jpg"
    path.write_bytes(path.read_bytes()[:cut])  # a write that stopped part-way
    with pytest.raises(PhotoUnreadableError):
        await storage.get(user, photo, "full")


async def test_a_plain_jpeg_from_before_encryption_is_still_read_and_logged_with_the_user_only(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    user, photo, jpeg = uuid.uuid4(), uuid.uuid4(), _jpeg()
    await LocalPhotoStorage(str(tmp_path)).put(user, photo, jpeg, jpeg)

    with caplog.at_level(logging.WARNING):
        assert await _storage(tmp_path).get(user, photo, "full") == jpeg

    assert [(r.message, r.__dict__.get("user_id")) for r in caplog.records] == [
        ("photo_plaintext_read", str(user))
    ]
    assert str(photo) not in caplog.text


async def test_a_plain_file_is_refused_once_plain_reads_are_off(tmp_path: Path) -> None:
    user, photo, jpeg = uuid.uuid4(), uuid.uuid4(), _jpeg()
    await LocalPhotoStorage(str(tmp_path)).put(user, photo, jpeg, jpeg)
    strict = EncryptedPhotoStorage(LocalPhotoStorage(str(tmp_path)), KEY, read_plaintext=False)

    with pytest.raises(PhotoUnreadableError) as refused:
        await strict.get(user, photo, "full")
    assert (refused.value.user_id, refused.value.photo_id) == (str(user), str(photo))

    await strict.put(user, photo, jpeg, jpeg)  # encrypted files are read as always
    assert await strict.get(user, photo, "full") == jpeg


def test_the_key_must_be_32_bytes(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="32 bytes"):
        _storage(tmp_path, os.urandom(16))


async def test_delete_and_owners_work_on_encrypted_files(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    await storage.put(user, photo, b"a", b"b")
    assert await storage.owners() == [user]
    assert sorted(await storage.files_of(user)) == [(photo, "full"), (photo, "thumb")]
    await storage.delete(user, photo)
    assert await storage.files_of(user) == []


async def test_files_of_lists_photo_files_only(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    await storage.put(user, photo, b"a", b"b")
    folder = tmp_path / str(user)
    (folder / "notes.txt").write_text("x")
    (folder / f"{photo}.jpg.tmp").write_bytes(b"x")
    (folder / "not-a-uuid.jpg").write_bytes(b"x")
    (folder / f"{str(uuid.uuid4()).upper()}.jpg").write_bytes(b"x")

    assert sorted(await storage.files_of(user)) == sorted([(photo, "full"), (photo, "thumb")])
    assert await storage.files_of(uuid.uuid4()) == []


async def test_encrypt_in_place_encrypts_a_plain_file_once(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo, jpeg = uuid.uuid4(), uuid.uuid4(), _jpeg()
    await LocalPhotoStorage(str(tmp_path)).put(user, photo, jpeg, jpeg)
    path = tmp_path / str(user) / f"{photo}.jpg"

    assert await storage.encrypt_in_place(user, photo, "full", _yes) == "encrypted"
    sealed = path.read_bytes()
    assert sealed.startswith(MAGIC)
    assert await storage.get(user, photo, "full") == jpeg
    assert _temporary_files(path.parent) == []

    assert await storage.encrypt_in_place(user, photo, "full", _yes) == "already"
    assert path.read_bytes() == sealed  # not touched again
    assert sorted(p.name for p in path.parent.iterdir()) == [f"{photo}.jpg", f"{photo}_thumb.jpg"]


async def test_encrypt_in_place_leaves_the_file_when_the_photo_was_deleted_meanwhile(
    tmp_path: Path,
) -> None:
    storage = _storage(tmp_path)
    user, photo, jpeg = uuid.uuid4(), uuid.uuid4(), _jpeg()
    await LocalPhotoStorage(str(tmp_path)).put(user, photo, jpeg, jpeg)
    path = tmp_path / str(user) / f"{photo}.jpg"

    assert await storage.encrypt_in_place(user, photo, "full", _no) == "gone"
    assert path.read_bytes() == jpeg
    assert _temporary_files(path.parent) == []
    assert await storage.encrypt_in_place(user, uuid.uuid4(), "full", _yes) == "gone"


async def test_encrypt_in_place_never_leaves_half_a_file(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    storage = _storage(tmp_path)
    user, photo, jpeg = uuid.uuid4(), uuid.uuid4(), _jpeg()
    await LocalPhotoStorage(str(tmp_path)).put(user, photo, jpeg, jpeg)
    path = tmp_path / str(user) / f"{photo}.jpg"

    def crash(*_: object) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(os, "replace", crash)
    with pytest.raises(OSError, match="disk full"):
        await storage.encrypt_in_place(user, photo, "full", _yes)

    assert path.read_bytes() == jpeg  # the original, whole
    assert _temporary_files(path.parent) == []


async def test_encrypt_in_place_leaves_an_unknown_file_alone(tmp_path: Path) -> None:
    storage = _storage(tmp_path)
    user, photo = uuid.uuid4(), uuid.uuid4()
    await LocalPhotoStorage(str(tmp_path)).put(user, photo, b"PNG?", b"PNG?")

    assert await storage.encrypt_in_place(user, photo, "full", _yes) == "unreadable"
    assert (tmp_path / str(user) / f"{photo}.jpg").read_bytes() == b"PNG?"
