"""The identity module's e-mails, in English and Macedonian (plain text)."""

from __future__ import annotations

from buddy_coach.core.mail import MailLocale, MailMessage
from buddy_coach.identity.domain import CODE_TTL

_MINUTES = int(CODE_TTL.total_seconds() // 60)

_TEXTS: dict[MailLocale, dict[str, tuple[str, str]]] = {
    "en": {
        "verify": (
            "Your Buddy Coach code: {code}",
            "Welcome to Buddy Coach!\n\n"
            "Enter this code in the app to confirm your e-mail address:\n\n"
            "    {code}\n\n"
            "The code is valid for {minutes} minutes.\n\n"
            "If you did not create an account, ignore this e-mail; the account is deleted "
            "after 7 days.\n",
        ),
        "reset": (
            "Reset your Buddy Coach password: {code}",
            "Enter this code in the app to choose a new password:\n\n"
            "    {code}\n\n"
            "The code is valid for {minutes} minutes. Choosing a new password logs you out on "
            "every device.\n\n"
            "If you did not ask for this, ignore this e-mail; your password stays the same.\n",
        ),
        "exists": (
            "You already have a Buddy Coach account",
            "Someone (probably you) tried to create a Buddy Coach account with this e-mail "
            "address, but it already has one.\n\n"
            'Log in with your password. If you forgot it, choose "Forgot password" in the app '
            "to get a code for a new one.\n\n"
            "If this was not you, ignore this e-mail; nothing has changed.\n",
        ),
    },
    "mk": {
        "verify": (
            "Твојот код за Buddy Coach: {code}",
            "Добредојде во Buddy Coach!\n\n"
            "Внеси го овој код во апликацијата за да ја потврдиш својата е-пошта:\n\n"
            "    {code}\n\n"
            "Кодот важи {minutes} минути.\n\n"
            "Ако не си направил(а) сметка, игнорирај ја оваа порака; сметката се брише по "
            "7 дена.\n",
        ),
        "reset": (
            "Нова лозинка за Buddy Coach: {code}",
            "Внеси го овој код во апликацијата за да избереш нова лозинка:\n\n"
            "    {code}\n\n"
            "Кодот важи {minutes} минути. Со новата лозинка се одјавуваш на сите уреди.\n\n"
            "Ако не си го побарал(а) ова, игнорирај ја пораката; лозинката останува иста.\n",
        ),
        "exists": (
            "Веќе имаш сметка на Buddy Coach",
            "Некој (најверојатно ти) се обиде да направи сметка на Buddy Coach со оваа "
            "е-пошта, но таа веќе има сметка.\n\n"
            "Најави се со својата лозинка. Ако си ја заборавил(а), избери „Заборавена лозинка“ "
            "во апликацијата за да добиеш код за нова.\n\n"
            "Ако тоа не беше ти, игнорирај ја пораката; ништо не е променето.\n",
        ),
    },
}


def _mail(kind: str, to: str, locale: MailLocale, code: str = "") -> MailMessage:
    subject, body = _TEXTS[locale][kind]
    return MailMessage(
        to=to,
        subject=subject.format(code=code),
        body=body.format(code=code, minutes=_MINUTES),
    )


def verify_mail(to: str, code: str, locale: MailLocale) -> MailMessage:
    """The code that confirms a new account's e-mail address."""
    return _mail("verify", to, locale, code)


def reset_mail(to: str, code: str, locale: MailLocale) -> MailMessage:
    """The code that sets a new password."""
    return _mail("reset", to, locale, code)


def account_exists_mail(to: str, locale: MailLocale) -> MailMessage:
    """Sent instead of a code when someone signs up with an address that has an account."""
    return _mail("exists", to, locale)
