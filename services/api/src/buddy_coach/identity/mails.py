"""The identity module's e-mails, in English and Macedonian (plain text)."""

from __future__ import annotations

from datetime import datetime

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
            "two-step login and logs out every device.\n\n"
            "{backup}\n",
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
        "backup_verify": (
            "Your Buddy Coach code",
            "Someone (probably you) wants to use this address as the backup e-mail address of "
            "a Buddy Coach account. Enter this code in the app to confirm it:\n\n"
            "    {code}\n\n"
            "The code is valid for {minutes} minutes. A backup address gets security notices "
            "and password reset codes; it is never used to log in.\n\n"
            "If this was not you, ignore this e-mail; this address gets no further mail.\n",
        ),
        "backup_set": (
            "Buddy Coach security notice",
            "A backup e-mail address was added to your Buddy Coach account. Once confirmed, it "
            "gets the same security notices and password reset codes as this address.\n\n"
            'If this was not you, choose "Forgot password" in the app at once to set a new '
            "password, then remove the backup address in the settings.\n",
        ),
        "backup_removed": (
            "Buddy Coach security notice",
            "The backup e-mail address of your Buddy Coach account was removed; security "
            "notices and reset codes go only to the account's address now.\n\n"
            'If this was not you, choose "Forgot password" in the app at once to set a new '
            "password.\n",
        ),
        "password_reset": (
            "Buddy Coach security notice",
            "The password of your Buddy Coach account was just changed with a code sent by "
            "e-mail. Every device was logged out.\n\n"
            'If this was not you, choose "Forgot password" in the app at once to set a new '
            "password, and check that your e-mail accounts are safe.\n\n"
            "{backup}\n",
        ),
        "recovery_started": (
            "Buddy Coach security notice",
            "Someone said they lost the phone with the authenticator app and the recovery codes "
            "of your Buddy Coach account and asked to remove two-step login.\n\n"
            "From {when} a password reset with the code sent by e-mail will remove two-step "
            "login. Until then nothing changes.\n\n"
            "If this was not you: log in with your authenticator app or a recovery code, or "
            "cancel it in the settings under Security. Either stops it. Then set a new "
            "password: whoever asked knew your password or had a reset code.\n",
        ),
        "recovery_cancelled": (
            "Buddy Coach security notice",
            "The request to remove two-step login from your Buddy Coach account was cancelled. "
            "Two-step login stays on.\n",
        ),
        "recovery_completed": (
            "Buddy Coach security notice",
            "After the 7-day wait, two-step login was removed from your Buddy Coach account and "
            "a new password was set. Every device was logged out.\n\n"
            "Turn two-step login on again in the settings with your new phone.\n\n"
            'If this was not you, choose "Forgot password" in the app at once and check that '
            "your e-mail accounts are safe.\n",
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
            "дена: тоа ја отстранува најавата во два чекора и ги одјавува сите уреди.\n\n"
            "{backup}\n",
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
        "backup_verify": (
            "Твојот код за Buddy Coach",
            "Некој (најверојатно ти) сака да ја користи оваа адреса како резервна е-пошта на "
            "сметка на Buddy Coach. Внеси го овој код во апликацијата за да ја потврдиш:\n\n"
            "    {code}\n\n"
            "Кодот важи {minutes} минути. Резервната адреса добива безбедносни известувања и "
            "кодови за нова лозинка; со неа никогаш не се најавува.\n\n"
            "Ако тоа не беше ти, игнорирај ја пораката; оваа адреса нема да добива други "
            "пораки.\n",
        ),
        "backup_set": (
            "Безбедносно известување од Buddy Coach",
            "На твојата сметка на Buddy Coach е додадена резервна е-пошта. Откако ќе се потврди, "
            "добива исти безбедносни известувања и кодови за нова лозинка како оваа адреса.\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата, постави нова "
            "лозинка и отстрани ја резервната адреса во поставките.\n",
        ),
        "backup_removed": (
            "Безбедносно известување од Buddy Coach",
            "Резервната е-пошта на твојата сметка на Buddy Coach е отстранета; безбедносните "
            "известувања и кодовите сега одат само на адресата на сметката.\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата и постави "
            "нова лозинка.\n",
        ),
        "password_reset": (
            "Безбедносно известување од Buddy Coach",
            "Лозинката на твојата сметка на Buddy Coach штотуку е променета со код испратен по "
            "е-пошта. Сите уреди се одјавени.\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата, постави нова "
            "лозинка и провери дали твоите сметки за е-пошта се безбедни.\n\n"
            "{backup}\n",
        ),
        "recovery_started": (
            "Безбедносно известување од Buddy Coach",
            "Некој рече дека ги изгубил телефонот со апликацијата за автентикација и кодовите "
            "за обнова на твојата сметка на Buddy Coach и побара да се отстрани најавата во два "
            "чекора.\n\n"
            "Од {when} нова лозинка со кодот испратен по е-пошта ќе ја отстрани најавата во два "
            "чекора. Дотогаш ништо не се менува.\n\n"
            "Ако тоа не беше ти: најави се со апликацијата за автентикација или со код за "
            "обнова, или откажи го барањето во поставките под Безбедност. И едното и другото го "
            "запираат. Потоа постави нова лозинка: тој што побарал ја знаел твојата лозинка или "
            "имал код за нова.\n",
        ),
        "recovery_cancelled": (
            "Безбедносно известување од Buddy Coach",
            "Барањето за отстранување на најавата во два чекора од твојата сметка на Buddy Coach "
            "е откажано. Најавата во два чекора останува вклучена.\n",
        ),
        "recovery_completed": (
            "Безбедносно известување од Buddy Coach",
            "По 7 дена чекање, најавата во два чекора е отстранета од твојата сметка на Buddy "
            "Coach и е поставена нова лозинка. Сите уреди се одјавени.\n\n"
            "Вклучи ја повторно најавата во два чекора во поставките со новиот телефон.\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата и провери "
            "дали твоите сметки за е-пошта се безбедни.\n",
        ),
    },
}


_BACKUP_LINES: dict[MailLocale, dict[str, str]] = {
    "en": {
        "none": "This account has no backup e-mail address.",
        "on": "Backup e-mail address of this account: {address}. If you do not know it, remove "
        "it in the settings.",
        "again": "The backup e-mail address {address} gets no mail until it is confirmed again "
        "in the settings (we sent it a code). If you do not know it, remove it.",
    },
    "mk": {
        "none": "Оваа сметка нема резервна е-пошта.",
        "on": "Резервна е-пошта на оваа сметка: {address}. Ако не ја познаваш, отстрани ја во "
        "поставките.",
        "again": "Резервната е-пошта {address} не добива пораки додека повторно не се потврди во "
        "поставките (ѝ испративме код). Ако не ја познаваш, отстрани ја.",
    },
}


def _backup_line(locale: MailLocale, masked: str | None, again: bool = False) -> str:
    if masked is None:
        return _BACKUP_LINES[locale]["none"]
    return _BACKUP_LINES[locale]["again" if again else "on"].format(address=masked)


def _mail(
    kind: str,
    to: str,
    locale: MailLocale,
    code: str = "",
    left: int = 0,
    when: str = "",
    backup: str = "",
) -> MailMessage:
    subject, body = _TEXTS[locale][kind]
    return MailMessage(
        to=to,
        subject=subject,
        body=body.format(code=code, minutes=_MINUTES, left=left, when=when, backup=backup),
    )


def mail_time(at: datetime) -> str:
    """A moment as the mails write it, in UTC and the same in both languages."""
    return at.strftime("%Y-%m-%d %H:%M UTC")


def verify_mail(to: str, code: str, locale: MailLocale) -> MailMessage:
    """The code that confirms a new account's e-mail address."""
    return _mail("verify", to, locale, code)


def reset_mail(to: str, code: str, locale: MailLocale) -> MailMessage:
    """The code that sets a new password."""
    return _mail("reset", to, locale, code)


def account_exists_mail(to: str, locale: MailLocale) -> MailMessage:
    """Sent instead of a code when someone signs up with an address that has an account."""
    return _mail("exists", to, locale)


def mfa_enabled_mail(to: str, backup: str | None, locale: MailLocale) -> MailMessage:
    """Two-step login was turned on (no code or secret in it); names the masked backup address,
    which must be confirmed again."""
    return _mail("mfa_on", to, locale, backup=_backup_line(locale, backup, again=True))


def mfa_disabled_mail(to: str, locale: MailLocale) -> MailMessage:
    """Two-step login was turned off."""
    return _mail("mfa_off", to, locale)


def recovery_code_used_mail(to: str, left: int, locale: MailLocale) -> MailMessage:
    """A recovery code was used; says how many are left."""
    return _mail("recovery_used", to, locale, left=left)


def backup_verify_mail(to: str, code: str, locale: MailLocale) -> MailMessage:
    """The code that confirms a backup address; sent to that address."""
    return _mail("backup_verify", to, locale, code)


def backup_set_mail(to: str, locale: MailLocale) -> MailMessage:
    """A backup address was added or replaced (to the account's addresses, not the new one)."""
    return _mail("backup_set", to, locale)


def backup_removed_mail(to: str, locale: MailLocale) -> MailMessage:
    """The backup address was removed."""
    return _mail("backup_removed", to, locale)


def password_reset_mail(to: str, backup: str | None, locale: MailLocale) -> MailMessage:
    """The password was set with an e-mailed reset code; names the masked backup address."""
    return _mail("password_reset", to, locale, backup=_backup_line(locale, backup))


def recovery_started_mail(to: str, eligible_at: datetime, locale: MailLocale) -> MailMessage:
    """A recovery after a lost phone started; says from when it works and how to stop it."""
    return _mail("recovery_started", to, locale, when=mail_time(eligible_at))


def recovery_cancelled_mail(to: str, locale: MailLocale) -> MailMessage:
    """An open recovery was cancelled (a login with the second factor, or in the settings)."""
    return _mail("recovery_cancelled", to, locale)


def recovery_completed_mail(to: str, locale: MailLocale) -> MailMessage:
    """A recovery removed two-step login and set a new password."""
    return _mail("recovery_completed", to, locale)
