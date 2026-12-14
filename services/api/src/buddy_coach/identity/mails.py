"""The identity module's e-mails, in English and Macedonian (plain text)."""

from __future__ import annotations

from buddy_coach.core.mail import MailLocale, MailMessage
from buddy_coach.identity.domain import CODE_TTL

_MINUTES = int(CODE_TTL.total_seconds() // 60)

_TEXTS: dict[MailLocale, dict[str, tuple[str, str]]] = {
    "en": {
        "verify": (
            "Your Buddy Coach code",
            "Welcome to Buddy Coach!\n\n"
            "Enter this code in the app to confirm your e-mail address:\n\n"
            "    {code}\n\n"
            "The code is valid for {minutes} minutes.\n\n"
            "If you did not create an account, ignore this e-mail; the account is deleted "
            "after 7 days.\n",
        ),
        "reset": (
            "Your Buddy Coach password reset code",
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
        "mfa_on": (
            "Buddy Coach security notice",
            "Two-step login is now on for your Buddy Coach account: logging in asks for a code "
            "from your authenticator app after the password.\n\n"
            "Keep your recovery codes somewhere safe; each one works once if you lose your "
            "phone. Every device was logged out; log in again with a code from the app.\n\n"
            'If this was not you, use "Forgot password" in the app within 7 days: it removes '
            "two-step login and logs out every device.\n",
        ),
        "mfa_off": (
            "Buddy Coach security notice",
            "Two-step login is now off for your Buddy Coach account: logging in asks only for "
            "the password. Every device was logged out.\n\n"
            'If this was not you, choose "Forgot password" in the app at once to set a new '
            "password, then turn two-step login on again in the settings.\n",
        ),
        "recovery_used": (
            "Buddy Coach security notice",
            "A recovery code was just used to log in to your Buddy Coach account or to set a "
            "new password. Recovery codes left: {left}.\n\n"
            "When few are left, make new ones in the settings (the old ones then stop "
            "working).\n\n"
            'If this was not you, choose "Forgot password" in the app at once to set a new '
            "password.\n",
        ),
    },
    "mk": {
        "verify": (
            "Твојот код за Buddy Coach",
            "Добредојде во Buddy Coach!\n\n"
            "Внеси го овој код во апликацијата за да ја потврдиш својата е-пошта:\n\n"
            "    {code}\n\n"
            "Кодот важи {minutes} минути.\n\n"
            "Ако не си направил(а) сметка, игнорирај ја оваа порака; сметката се брише по "
            "7 дена.\n",
        ),
        "reset": (
            "Код за нова лозинка за Buddy Coach",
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
        "mfa_on": (
            "Безбедносно известување од Buddy Coach",
            "Најавата во два чекора е вклучена за твојата сметка на Buddy Coach: по лозинката "
            "најавата бара код од твојата апликација за автентикација.\n\n"
            "Чувај ги кодовите за обнова на безбедно место; секој важи еднаш ако го изгубиш "
            "телефонот. Сите уреди се одјавени; најави се повторно со код од апликацијата.\n\n"
            "Ако тоа не беше ти, искористи „Заборавена лозинка“ во апликацијата во рок од 7 "
            "дена: тоа ја отстранува најавата во два чекора и ги одјавува сите уреди.\n",
        ),
        "mfa_off": (
            "Безбедносно известување од Buddy Coach",
            "Најавата во два чекора е исклучена за твојата сметка на Buddy Coach: најавата бара "
            "само лозинка. Сите уреди се одјавени.\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата, постави нова "
            "лозинка и повторно вклучи ја најавата во два чекора во поставките.\n",
        ),
        "recovery_used": (
            "Безбедносно известување од Buddy Coach",
            "Штотуку е искористен код за обнова за најава на твојата сметка на Buddy Coach или "
            "за нова лозинка. Преостанати кодови за обнова: {left}.\n\n"
            "Кога ќе останат малку, направи нови во поставките (старите тогаш престануваат да "
            "важат).\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата и постави "
            "нова лозинка.\n",
        ),
    },
}


def _mail(kind: str, to: str, locale: MailLocale, code: str = "", left: int = 0) -> MailMessage:
    subject, body = _TEXTS[locale][kind]
    return MailMessage(
        to=to,
        subject=subject,
        body=body.format(code=code, minutes=_MINUTES, left=left),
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


def mfa_enabled_mail(to: str, locale: MailLocale) -> MailMessage:
    """Two-step login was turned on (no code or secret in it)."""
    return _mail("mfa_on", to, locale)


def mfa_disabled_mail(to: str, locale: MailLocale) -> MailMessage:
    """Two-step login was turned off."""
    return _mail("mfa_off", to, locale)


def recovery_code_used_mail(to: str, left: int, locale: MailLocale) -> MailMessage:
    """A recovery code was used; says how many are left."""
    return _mail("recovery_used", to, locale, left=left)
