"""Outgoing e-mail: a ``Mailer`` port with an SMTP, a file and a capturing implementation.

Mails are handed to the mailer after the request's transaction is committed and the response is
sent (FastAPI background tasks, through ``Outbox``), so a slow or failing mail server never
slows down or breaks the request. Nothing here logs an address, a subject or a body: they can
carry codes.
"""

from __future__ import annotations

import json
import logging
import uuid
from dataclasses import asdict, dataclass
from email.message import EmailMessage
from email.utils import formatdate, make_msgid, parseaddr
from pathlib import Path
from typing import Literal, Protocol

import aiosmtplib
import anyio
from fastapi import BackgroundTasks

from buddy_coach.core.config import MailBackend, Settings, SmtpTls

logger = logging.getLogger(__name__)

MailLocale = Literal["en", "de", "mk"]
SMTP_TIMEOUT_SECONDS = 15


@dataclass(frozen=True, slots=True)
class MailMessage:
    """One plain-text e-mail to one recipient."""

    to: str
    subject: str
    body: str


class Mailer(Protocol):
    """Sends an e-mail or raises."""

    async def send(self, message: MailMessage) -> None: ...


class SmtpMailer:
    """Sends through an SMTP server: Mailpit in development, the provider in production."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    async def send(self, message: MailMessage) -> None:
        """Send one mail over SMTP (TLS as configured)."""
        s = self._settings
        mail = EmailMessage()
        mail["From"] = s.smtp_from
        mail["To"] = message.to
        mail["Subject"] = message.subject
        mail["Date"] = formatdate(localtime=False)
        domain = parseaddr(s.smtp_from)[1].rpartition("@")[2] or None
        mail["Message-ID"] = make_msgid(domain=domain)
        mail.set_content(message.body)
        await aiosmtplib.send(
            mail,
            hostname=s.smtp_host,
            port=s.smtp_port,
            username=s.smtp_user or None,
            password=s.smtp_password.get_secret_value() if s.smtp_password else None,
            use_tls=s.smtp_tls is SmtpTls.SSL,
            start_tls=s.smtp_tls is SmtpTls.STARTTLS,
            timeout=SMTP_TIMEOUT_SECONDS,
        )


class FileMailer:
    """Writes each mail as a JSON file into a folder (development and the end-to-end tests;
    settings refuse it elsewhere)."""

    def __init__(self, folder: str) -> None:
        self._folder = Path(folder)

    async def send(self, message: MailMessage) -> None:
        """Write the mail to ``<folder>/<uuid>.json``, whole: written aside, then renamed."""
        await anyio.Path(self._folder).mkdir(parents=True, exist_ok=True)
        name = uuid.uuid4().hex
        partial = anyio.Path(self._folder / f"{name}.part")
        await partial.write_text(json.dumps(asdict(message), ensure_ascii=False), encoding="utf-8")
        await partial.rename(self._folder / f"{name}.json")


class CapturingMailer:
    """Keeps every mail in memory, for tests."""

    def __init__(self) -> None:
        self.sent: list[MailMessage] = []

    async def send(self, message: MailMessage) -> None:
        """Remember the mail."""
        self.sent.append(message)

    def to(self, address: str) -> list[MailMessage]:
        """Mails sent to an address, oldest first."""
        return [m for m in self.sent if m.to == address]


def build_mailer(settings: Settings) -> Mailer:
    """The mailer the settings ask for."""
    if settings.mail_backend is MailBackend.FILE:
        return FileMailer(settings.mail_dir)
    return SmtpMailer(settings)


async def deliver(mailer: Mailer, message: MailMessage) -> None:
    """Send a mail; a failure is logged by its type only (no address, no content)."""
    try:
        await mailer.send(message)
    except Exception as exc:  # a lost mail must not break anything else
        logger.warning("mail_send_failed", extra={"error": type(exc).__name__})


class Outbox:
    """The mails of one request, sent after the response (call ``send`` only after commit)."""

    def __init__(self, mailer: Mailer, background: BackgroundTasks) -> None:
        self._mailer = mailer
        self._background = background

    def send(self, message: MailMessage) -> None:
        """Queue a mail for delivery once the response is sent."""
        self._background.add_task(deliver, self._mailer, message)


def mail_locale(explicit: str | None, accept_language: str | None) -> MailLocale:
    """The language of a mail: the request's ``locale`` field, else the first supported
    language of ``Accept-Language``, else English."""
    if explicit == "mk":
        return "mk"
    if explicit == "de":
        return "de"
    if explicit == "en":
        return "en"
    for part in (accept_language or "").split(","):
        tag = part.split(";")[0].strip().lower()
        if tag == "mk" or tag.startswith("mk-"):
            return "mk"
        if tag == "de" or tag.startswith("de-"):
            return "de"
        if tag == "en" or tag.startswith("en-"):
            return "en"
    return "en"
