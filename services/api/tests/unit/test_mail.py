"""The mail port: SMTP settings, the file mailer for end-to-end tests, and the mail language."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from pydantic import ValidationError

from buddy_coach.core import mail as mail_module
from buddy_coach.core.config import Environment
from buddy_coach.core.mail import (
    FileMailer,
    MailMessage,
    SmtpMailer,
    build_mailer,
    mail_locale,
)
from buddy_coach.identity.mails import account_exists_mail, reset_mail, verify_mail
from tests.support import make_settings, production_settings

MESSAGE = MailMessage(to="a@example.com", subject="Subject", body="Body 123456")


@pytest.mark.parametrize(
    ("explicit", "header", "expected"),
    [
        ("mk", "en-GB", "mk"),
        ("de", "en-GB", "de"),
        ("en", "de-CH", "en"),
        ("en", "mk", "en"),
        (None, "mk-MK,mk;q=0.9,en;q=0.8", "mk"),
        (None, "de-CH,en;q=0.8,mk;q=0.5", "de"),
        (None, "de-CH", "de"),
        (None, "fr-FR,en;q=0.8", "en"),
        (None, None, "en"),
    ],
)
def test_mail_language(explicit: str | None, header: str | None, expected: str) -> None:
    assert mail_locale(explicit, header) == expected


@pytest.mark.parametrize("make", [verify_mail, reset_mail])
@pytest.mark.parametrize("locale", ["en", "de", "mk"])
def test_code_mails_carry_the_code(make: Any, locale: Any) -> None:
    message = make("a@example.com", "042317", locale)
    assert not any(c.isdigit() for c in message.subject)  # the code only in the body
    assert "    042317\n" in message.body
    assert "15" in message.body


def test_account_exists_mail_has_no_code() -> None:
    for locale in ("en", "de", "mk"):
        assert not any(c.isdigit() for c in account_exists_mail("a@b.ch", locale).subject)


@pytest.mark.parametrize(
    ("tls", "use_tls", "start_tls"),
    [("none", False, False), ("starttls", False, True), ("ssl", True, False)],
)
async def test_smtp_mailer_uses_the_configured_tls(
    monkeypatch: pytest.MonkeyPatch, tls: str, use_tls: bool, start_tls: bool
) -> None:
    sent: dict[str, Any] = {}

    async def fake_send(message: Any, **kwargs: Any) -> None:
        sent.update(kwargs, message=message)

    monkeypatch.setattr(mail_module.aiosmtplib, "send", fake_send)
    settings = make_settings(
        smtp_host="smtp.example.ch",
        smtp_port=587,
        smtp_user="user",
        smtp_password="pw",
        smtp_tls=tls,
        smtp_from="Buddy Coach <no-reply@example.ch>",
    )
    await SmtpMailer(settings).send(MESSAGE)
    assert sent["hostname"] == "smtp.example.ch"
    assert sent["port"] == 587
    assert (sent["use_tls"], sent["start_tls"]) == (use_tls, start_tls)
    assert (sent["username"], sent["password"]) == ("user", "pw")
    mail = sent["message"]
    assert mail["From"] == "Buddy Coach <no-reply@example.ch>"
    assert mail["To"] == "a@example.com"
    assert mail["Message-ID"].endswith("@example.ch>")
    assert mail.get_content().strip() == "Body 123456"


async def test_file_mailer_writes_one_json_file_per_mail(tmp_path: Path) -> None:
    mailer = build_mailer(make_settings(mail_backend="file", mail_dir=str(tmp_path / "mail")))
    assert isinstance(mailer, FileMailer)
    await mailer.send(MESSAGE)
    [file] = (tmp_path / "mail").iterdir()
    assert json.loads(file.read_text(encoding="utf-8")) == {
        "to": "a@example.com",
        "subject": "Subject",
        "body": "Body 123456",
    }


def test_smtp_is_the_default_mailer() -> None:
    assert isinstance(build_mailer(make_settings()), SmtpMailer)


@pytest.mark.parametrize("switch", [{"mail_backend": "file"}, {"attempt_limits": False}])
def test_the_file_mailer_and_switched_off_limits_stay_local(switch: dict[str, Any]) -> None:
    with pytest.raises(ValidationError, match="development and tests only"):
        make_settings(environment=Environment.STAGING, **switch)
    with pytest.raises(ValidationError, match="development and tests only"):
        production_settings(**switch)
    assert make_settings(environment=Environment.DEVELOPMENT, **switch)


@pytest.mark.parametrize(
    "overrides",
    [
        {"smtp_host": "localhost"},
        {"smtp_host": "mailpit"},
        {"smtp_host": "mail"},
        {"smtp_host": ""},
        {"smtp_tls": "none"},
        {"smtp_from": "Buddy Coach <no-reply@buddy-coach.localhost>"},
    ],
)
def test_staging_and_production_with_open_registration_need_a_real_mail_provider(
    overrides: dict[str, str],
) -> None:
    with pytest.raises(ValidationError, match="needs an e-mail provider"):
        production_settings(**overrides)
    with pytest.raises(ValidationError, match="needs an e-mail provider"):
        make_settings(environment=Environment.STAGING, **overrides)
    assert make_settings(environment=Environment.DEVELOPMENT, **overrides)
    closed = production_settings(registration_open=False, **overrides)
    assert not closed.registration_open
