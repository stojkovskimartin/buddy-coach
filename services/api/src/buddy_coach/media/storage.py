"""Where photo files live: local disk now; an S3-compatible store can implement the Protocol.
Files are encrypted at rest (``EncryptedPhotoStorage``, ADR-0013)."""

from __future__ import annotations

import logging
import os
import shutil
import tempfile
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Literal, Protocol

from anyio import to_thread
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from buddy_coach.core.errors import NotFoundError, PhotoUnreadableError
from buddy_coach.core.security import Keyring

logger = logging.getLogger(__name__)

Size = Literal["full", "thumb"]


class PhotoStorage(Protocol):
    """Stores the two JPEGs of a photo under the owner's id."""

    async def put(
        self, user_id: uuid.UUID, photo_id: uuid.UUID, full: bytes, thumb: bytes
    ) -> None: ...

    async def get(self, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes: ...

    async def delete(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> None: ...

    async def delete_user(self, user_id: uuid.UUID) -> None:
        """Remove every file of the user; nothing happens if there are none."""
        ...

    async def owners(self) -> list[uuid.UUID]:
        """Ids of every user that has files stored."""
        ...


class LocalPhotoStorage:
    """Files under ``root/<user_id>/<photo_id>[_thumb].jpg``. Paths are built from UUIDs only, so
    no input can point outside the root."""

    def __init__(self, root: str) -> None:
        self._root = Path(root)

    def path(self, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> Path:
        """Where one file of a photo is (it may not exist)."""
        suffix = "_thumb" if size == "thumb" else ""
        return self._root / str(user_id) / f"{photo_id}{suffix}.jpg"

    def files_of(self, user_id: uuid.UUID) -> list[tuple[uuid.UUID, Size]]:
        """Photo id and size of every photo file in the user's folder; other names are left
        out. Reads the disk directly (call it from a worker thread)."""
        folder = self._root / str(user_id)
        if folder.is_symlink() or not folder.is_dir():
            return []
        found: list[tuple[uuid.UUID, Size]] = []
        for entry in sorted(folder.iterdir()):
            if entry.is_symlink() or not entry.is_file() or entry.suffix != ".jpg":
                continue
            stem, size = entry.stem, "full"
            if stem.endswith("_thumb"):
                stem, size = stem.removesuffix("_thumb"), "thumb"
            try:
                photo_id = uuid.UUID(stem)
            except ValueError:
                continue
            if str(photo_id) == stem:
                found.append((photo_id, "thumb" if size == "thumb" else "full"))
        return found

    def _put(self, user_id: uuid.UUID, photo_id: uuid.UUID, full: bytes, thumb: bytes) -> None:
        (self._root / str(user_id)).mkdir(parents=True, exist_ok=True)
        self.path(user_id, photo_id, "full").write_bytes(full)
        self.path(user_id, photo_id, "thumb").write_bytes(thumb)

    def _delete(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> None:
        self.path(user_id, photo_id, "full").unlink(missing_ok=True)
        self.path(user_id, photo_id, "thumb").unlink(missing_ok=True)

    # Disk access runs in a worker thread so it never blocks the event loop.
    async def put(self, user_id: uuid.UUID, photo_id: uuid.UUID, full: bytes, thumb: bytes) -> None:
        await to_thread.run_sync(self._put, user_id, photo_id, full, thumb)

    async def get(self, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes:
        try:
            return await to_thread.run_sync(self.path(user_id, photo_id, size).read_bytes)
        except FileNotFoundError as exc:
            raise NotFoundError("Photo not found.") from exc

    async def delete(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> None:
        await to_thread.run_sync(self._delete, user_id, photo_id)

    async def delete_user(self, user_id: uuid.UUID) -> None:
        await to_thread.run_sync(self._delete_user, user_id)

    async def owners(self) -> list[uuid.UUID]:
        return await to_thread.run_sync(self._owners)

    def _owners(self) -> list[uuid.UUID]:
        if not self._root.is_dir():
            return []
        owners = []
        for entry in self._root.iterdir():
            if entry.is_symlink() or not entry.is_dir():
                continue  # the app writes neither; left alone
            try:
                owner = uuid.UUID(entry.name)
            except ValueError:
                continue  # not a user's folder; left alone
            if str(owner) == entry.name:
                owners.append(owner)
        return owners

    def _delete_user(self, user_id: uuid.UUID) -> None:
        folder = self._root / str(user_id)
        if folder.exists():
            shutil.rmtree(folder)


# Encryption at rest (ADR-0013): b"BCE1", the media key's id (ADR-0020), a random 96-bit nonce,
# then AES-256-GCM ciphertext and tag. The associated data binds a file to its owner, photo and
# size, so a file copied to another path does not decrypt.
MAGIC = b"BCE1"
NONCE_BYTES = 12
JPEG_MAGIC = b"\xff\xd8\xff"
"""Files written before encryption are plain JPEGs; they are read while
``BUDDY_MEDIA_READ_PLAINTEXT`` is on (until encrypt-photos has run, docs/hosting.md)."""


def _associated_data(user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes:
    return f"{user_id}/{photo_id}/{size}".encode()


def encrypt_photo(
    keys: Keyring, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size, plain: bytes
) -> bytes:
    """One photo file, encrypted under the current key for this user, photo and size."""
    nonce = os.urandom(NONCE_BYTES)
    sealed = AESGCM(keys.current).encrypt(nonce, plain, _associated_data(user_id, photo_id, size))
    return MAGIC + bytes([keys.current_id]) + nonce + sealed


def is_encrypted(data: bytes) -> bool:
    """True for a file in the encrypted format (whatever its key)."""
    return data.startswith(MAGIC)


def file_key_id(data: bytes) -> int | None:
    """The key id of an encrypted photo file (None for any other file)."""
    return data[len(MAGIC)] if is_encrypted(data) and len(data) > len(MAGIC) else None


def decrypt_photo(
    keys: Keyring | bytes, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size, data: bytes
) -> bytes:
    """The JPEG of an encrypted photo file; ``PhotoUnreadableError`` when no configured key opens
    it. The restore drill passes a bare key: it knows no id."""
    ring = Keyring.single(keys) if isinstance(keys, bytes) else keys
    return _open_photo(ring, user_id, photo_id, size, data)[1]


def _open_photo(
    keys: Keyring, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size, data: bytes
) -> tuple[int, bytes]:
    """The id of the key that opened the file (the file may name another) and its JPEG."""
    header = len(MAGIC) + 1
    # Shorter than header + nonce + tag (a cut-off write) cannot decrypt either.
    too_short = len(data) < header + NONCE_BYTES + 16
    key_id = file_key_id(data)
    if too_short or key_id is None:
        raise PhotoUnreadableError(user_id, photo_id)
    nonce = data[header : header + NONCE_BYTES]
    try:
        return keys.decrypt(
            key_id, nonce, data[header + NONCE_BYTES :], _associated_data(user_id, photo_id, size)
        )
    except InvalidTag as exc:
        raise PhotoUnreadableError(user_id, photo_id) from exc


class EncryptedPhotoStorage:
    """Encrypts every file written by the wrapped storage under the current key and decrypts on
    read with the key the file names (AES-256-GCM, ADR-0013, ADR-0020). Deleting and listing work
    on the wrapped storage unchanged. Plain JPEGs from before encryption are read only while
    ``read_plaintext`` is true."""

    def __init__(
        self, inner: LocalPhotoStorage, keys: Keyring, *, read_plaintext: bool = True
    ) -> None:
        self._inner = inner
        self._keys = keys
        self._read_plaintext = read_plaintext

    async def put(self, user_id: uuid.UUID, photo_id: uuid.UUID, full: bytes, thumb: bytes) -> None:
        await self._inner.put(
            user_id,
            photo_id,
            encrypt_photo(self._keys, user_id, photo_id, "full", full),
            encrypt_photo(self._keys, user_id, photo_id, "thumb", thumb),
        )

    async def get(self, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes:
        data = await self._inner.get(user_id, photo_id, size)
        if data.startswith(JPEG_MAGIC):
            # Written before encryption; encrypt-photos turns it into the encrypted format.
            if not self._read_plaintext:
                raise PhotoUnreadableError(user_id, photo_id)
            logger.warning("photo_plaintext_read", extra={"user_id": str(user_id)})
            return data
        return decrypt_photo(self._keys, user_id, photo_id, size, data)

    async def delete(self, user_id: uuid.UUID, photo_id: uuid.UUID) -> None:
        await self._inner.delete(user_id, photo_id)

    async def delete_user(self, user_id: uuid.UUID) -> None:
        await self._inner.delete_user(user_id)

    async def owners(self) -> list[uuid.UUID]:
        return await self._inner.owners()

    async def files_of(self, user_id: uuid.UUID) -> list[tuple[uuid.UUID, Size]]:
        """Photo id and size of every photo file of the user (for encrypt-photos)."""
        return await to_thread.run_sync(self._inner.files_of, user_id)

    async def encrypt_in_place(
        self,
        user_id: uuid.UUID,
        photo_id: uuid.UUID,
        size: Size,
        still_wanted: Callable[[], Awaitable[bool]],
    ) -> Literal["encrypted", "reencrypted", "already", "gone", "unreadable"]:
        """Bring one file to the current key: encrypt a plain JPEG left from before encryption
        (``encrypted``) or re-encrypt a file of the previous key (``reencrypted``, ADR-0020). The
        new copy goes to a temporary file, is synced to disk, and replaces the original in one
        step (``os.replace``) only if ``still_wanted()`` is true just before; a reader sees
        either file, never half of one. Repeating it changes nothing."""
        target = self._inner.path(user_id, photo_id, size)
        copy = await to_thread.run_sync(self._write_encrypted_copy, target, user_id, photo_id, size)
        if isinstance(copy, str):
            return copy  # nothing to do: already under the current key, gone or unreadable
        temporary, outcome = copy
        try:
            if not await still_wanted():
                return "gone"
            await to_thread.run_sync(_replace, temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
        return outcome

    def _write_encrypted_copy(
        self, target: Path, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size
    ) -> (
        tuple[Path, Literal["encrypted", "reencrypted"]] | Literal["already", "gone", "unreadable"]
    ):
        """The temporary file with the copy under the current key and what it is, or why there
        is none."""
        try:
            data = target.read_bytes()
        except FileNotFoundError:
            return "gone"
        outcome: Literal["encrypted", "reencrypted"]
        if is_encrypted(data):
            named_id = file_key_id(data)
            try:
                opened_by, data = _open_photo(self._keys, user_id, photo_id, size, data)
            except PhotoUnreadableError:
                return "unreadable"  # no configured key opens it: left as it is
            if named_id == opened_by == self._keys.current_id:
                return "already"
            outcome = "reencrypted"
        elif data.startswith(JPEG_MAGIC):
            outcome = "encrypted"
        else:
            return "unreadable"
        sealed = encrypt_photo(self._keys, user_id, photo_id, size, data)
        # A unique name in the same folder (so os.replace stays one step on one file system);
        # it does not end in .jpg, so listings and backups checks pass it by.
        handle, name = tempfile.mkstemp(dir=target.parent, prefix=f".{target.name}.", suffix=".tmp")
        try:
            with os.fdopen(handle, "wb") as out:
                out.write(sealed)
                out.flush()
                os.fsync(out.fileno())
        except BaseException:
            Path(name).unlink(missing_ok=True)
            raise
        return Path(name), outcome


def _replace(temporary: Path, target: Path) -> None:
    """Swap the file in, then sync the folder so the swap itself survives a power cut."""
    os.replace(temporary, target)
    folder = os.open(target.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)
