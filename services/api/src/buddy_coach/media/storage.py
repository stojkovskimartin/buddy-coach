"""Where photo files live: local disk now; an S3-compatible store can implement the Protocol.
Files are encrypted at rest (``EncryptedPhotoStorage``, ADR-0013)."""

from __future__ import annotations

import logging
import os
import shutil
import uuid
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Literal, Protocol

from anyio import to_thread
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from buddy_coach.core.errors import NotFoundError

logger = logging.getLogger(__name__)

Size = Literal["full", "thumb"]
SIZES: tuple[Size, ...] = ("full", "thumb")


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


# Encryption at rest (ADR-0013): b"BCE1", a key id, a random 96-bit nonce, then AES-256-GCM
# ciphertext and tag. The associated data binds a file to its owner, photo and size, so a file
# copied to another path does not decrypt.
MAGIC = b"BCE1"
KEY_ID = 1
NONCE_BYTES = 12
JPEG_MAGIC = b"\xff\xd8\xff"
"""Files written before encryption are plain JPEGs; they are still read until encrypt-photos has
run everywhere (docs/backlog.md)."""


class PhotoUnreadableError(Exception):
    """A stored photo file is neither a valid encrypted photo nor a plain JPEG (tampered,
    moved, or encrypted with another key). The message carries no content."""


def _associated_data(user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes:
    return f"{user_id}/{photo_id}/{size}".encode()


def encrypt_photo(
    key: bytes, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size, plain: bytes
) -> bytes:
    """One photo file, encrypted for this user, photo and size."""
    nonce = os.urandom(NONCE_BYTES)
    sealed = AESGCM(key).encrypt(nonce, plain, _associated_data(user_id, photo_id, size))
    return MAGIC + bytes([KEY_ID]) + nonce + sealed


def is_encrypted(data: bytes) -> bool:
    """True for a file in the encrypted format (whatever its key)."""
    return data.startswith(MAGIC)


def decrypt_photo(
    key: bytes, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size, data: bytes
) -> bytes:
    """The JPEG of an encrypted photo file; ``PhotoUnreadableError`` if it does not decrypt."""
    header = len(MAGIC) + 1
    if not is_encrypted(data) or data[len(MAGIC)] != KEY_ID:
        raise PhotoUnreadableError("Not an encrypted photo file of a known key.")
    nonce = data[header : header + NONCE_BYTES]
    try:
        return AESGCM(key).decrypt(
            nonce, data[header + NONCE_BYTES :], _associated_data(user_id, photo_id, size)
        )
    except InvalidTag as exc:
        raise PhotoUnreadableError("The photo file does not decrypt.") from exc


class EncryptedPhotoStorage:
    """Encrypts every file written by the wrapped storage and decrypts on read (AES-256-GCM,
    ADR-0013). Deleting and listing work on the wrapped storage unchanged."""

    def __init__(self, inner: LocalPhotoStorage, key: bytes) -> None:
        if len(key) != 32:  # AES-256
            msg = "the media key must be 32 bytes"
            raise ValueError(msg)
        self._inner = inner
        self._key = key

    async def put(self, user_id: uuid.UUID, photo_id: uuid.UUID, full: bytes, thumb: bytes) -> None:
        await self._inner.put(
            user_id,
            photo_id,
            encrypt_photo(self._key, user_id, photo_id, "full", full),
            encrypt_photo(self._key, user_id, photo_id, "thumb", thumb),
        )

    async def get(self, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size) -> bytes:
        data = await self._inner.get(user_id, photo_id, size)
        if data.startswith(JPEG_MAGIC):
            # Written before encryption; encrypt-photos turns it into the encrypted format.
            logger.warning("photo_plaintext_read", extra={"user_id": str(user_id)})
            return data
        return decrypt_photo(self._key, user_id, photo_id, size, data)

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
    ) -> Literal["encrypted", "already", "gone", "unreadable"]:
        """Encrypt one plain JPEG file left from before encryption. The encrypted copy goes to a
        temporary file, is synced to disk, and replaces the original in one step (``os.replace``)
        only if ``still_wanted()`` is true just before; a reader sees either file, never half of
        one. Repeating it changes nothing."""
        target = self._inner.path(user_id, photo_id, size)
        temporary = target.with_name(target.name + ".tmp")
        status = await to_thread.run_sync(
            self._write_encrypted_copy, target, temporary, user_id, photo_id, size
        )
        if status != "written":
            return status
        try:
            if not await still_wanted():
                return "gone"
            await to_thread.run_sync(_replace, temporary, target)
        finally:
            temporary.unlink(missing_ok=True)
        return "encrypted"

    def _write_encrypted_copy(
        self, target: Path, temporary: Path, user_id: uuid.UUID, photo_id: uuid.UUID, size: Size
    ) -> Literal["written", "already", "gone", "unreadable"]:
        try:
            data = target.read_bytes()
        except FileNotFoundError:
            return "gone"
        if is_encrypted(data):
            return "already"
        if not data.startswith(JPEG_MAGIC):
            return "unreadable"
        sealed = encrypt_photo(self._key, user_id, photo_id, size, data)
        with temporary.open("wb") as out:
            out.write(sealed)
            out.flush()
            os.fsync(out.fileno())
        return "written"


def _replace(temporary: Path, target: Path) -> None:
    """Swap the file in, then sync the folder so the swap itself survives a power cut."""
    os.replace(temporary, target)
    folder = os.open(target.parent, os.O_RDONLY)
    try:
        os.fsync(folder)
    finally:
        os.close(folder)
