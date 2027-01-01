"""The identity module's e-mails, in English, German and Macedonian (plain text)."""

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
        "email_code": (
            "Your Buddy Coach code",
            "Someone (probably you) wants to make this address the e-mail address of a "
            "Buddy Coach account. Enter this code in the app to confirm it:\n\n"
            "    {code}\n\n"
            "The code is valid for {minutes} minutes. Once it is confirmed, you log in "
            "with this address.\n\n"
            "If this was not you, ignore this e-mail; nothing changes.\n",
        ),
        "email_taken": (
            "This address cannot be used for Buddy Coach",
            "Someone (probably you) wanted to make this address the e-mail address of a "
            "Buddy Coach account. That is not possible: another account uses it, someone "
            "is signing up with it, or it belonged to another account until a few days "
            "ago.\n\n"
            "Choose another address, or log in to the other account if it is yours.\n\n"
            "If this was not you, ignore this e-mail; nothing has changed.\n",
        ),
        "email_asked": (
            "Buddy Coach security notice",
            "Someone asked to change the e-mail address of your Buddy Coach account to "
            "{new}. Nothing changes until the code sent there is entered in the app.\n\n"
            'If this was not you, choose "Forgot password" in the app at once and set a '
            "new password: that stops the change and logs out every device. Whoever "
            "asked knew your password.\n",
        ),
        "email_changed": (
            "Buddy Coach security notice",
            "The e-mail address of your Buddy Coach account was changed from {old} to "
            "{new}. From now on you log in with the new address. Every other device was "
            "logged out.\n\n"
            'If this was not you, choose "Forgot password" in the app or on the website, '
            'then "I already have a code", and enter this address and this code:\n\n'
            "    {code}\n\n"
            "It works until {when}. It brings this address back, sets a new password and "
            "logs out every device. Do not give it to anyone.\n",
        ),
        "email_changed_backup": (
            "Buddy Coach security notice",
            "The e-mail address of your Buddy Coach account was changed from {old} to "
            "{new}. From now on you log in with the new address. Every other device was "
            "logged out.\n\n"
            "If this was not you, look in the inbox of the previous address: we sent a "
            "code there that undoes the change until {when}.\n",
        ),
        "email_undo": (
            "Your Buddy Coach password reset code",
            "Until a few days ago this was the e-mail address of your Buddy Coach "
            "account. With this code you make it the account's address again and choose "
            "a new password:\n\n"
            "    {code}\n\n"
            "Enter it in the app or on the website. It works until {when} and logs you "
            "out on every device. Do not give it to anyone.\n\n"
            "If you changed the address yourself and want to keep the new one, do not "
            'use this code: choose "Forgot password" with the new address.\n\n'
            "If you did not ask for this, ignore this e-mail; nothing changes.\n",
        ),
        "email_undone": (
            "Buddy Coach security notice",
            "The change of the e-mail address of your Buddy Coach account was undone "
            "with a code sent to the previous address. That address is the account's "
            "address again, and a new password was set. Every device was logged out, and "
            "a backup e-mail address added or confirmed in the 7 days before the change "
            "or after it was removed.\n\n"
            "If this was not you, check that your e-mail accounts are safe, then choose "
            '"Forgot password" in the app with the previous address.{backup}\n',
        ),
        "email_reserved": (
            "Your Buddy Coach sign-up",
            "Someone (probably you) tried to create a Buddy Coach account with this "
            "e-mail address. Until a few days ago it belonged to another account, and it "
            "stays reserved for that account until {when}. After that you can sign up "
            "with it.\n\n"
            'If that account is yours and you did not change its address, choose "Forgot '
            'password" in the app and enter this address to get it back.\n\n'
            "If this was not you, ignore this e-mail; nothing has changed.\n",
        ),
    },
    "de": {
        "verify": (
            "Dein Buddy-Coach-Code",
            "Willkommen bei Buddy Coach!\n\n"
            "Gib diesen Code in der App ein, um deine E-Mail-Adresse zu bestätigen:\n\n"
            "    {code}\n\n"
            "Der Code ist {minutes} Minuten gültig.\n\n"
            "Falls du kein Konto erstellt hast, ignoriere diese E-Mail; das Konto wird nach "
            "7 Tagen gelöscht.\n",
        ),
        "reset": (
            "Dein Code zum Zurücksetzen des Passworts",
            "Gib diesen Code in der App ein, um ein neues Passwort festzulegen:\n\n"
            "    {code}\n\n"
            "Der Code ist {minutes} Minuten gültig. Mit einem neuen Passwort wirst du auf "
            "allen Geräten abgemeldet.\n\n"
            "Falls du dies nicht angefordert hast, ignoriere diese E-Mail; dein Passwort "
            "bleibt unverändert.\n",
        ),
        "exists": (
            "Du hast bereits ein Buddy-Coach-Konto",
            "Jemand (wahrscheinlich du) hat versucht, ein Buddy-Coach-Konto mit dieser "
            "E-Mail-Adresse zu erstellen, aber sie hat bereits eines.\n\n"
            "Melde dich mit deinem Passwort an. Falls du es vergessen hast, wähle "
            "„Passwort vergessen“ in der App, um einen Code für ein neues zu erhalten.\n\n"
            "Falls du das nicht warst, ignoriere diese E-Mail; nichts wurde geändert.\n",
        ),
        "mfa_on": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die zweistufige Anmeldung ist jetzt für dein Buddy-Coach-Konto aktiviert: Nach "
            "dem Passwort fragt die Anmeldung nach einem Code aus deiner Authenticator-App.\n\n"
            "Bewahre deine Wiederherstellungscodes sicher auf; jeder gilt einmal, falls du "
            "dein Smartphone verlierst. Alle Geräte wurden abgemeldet; melde dich erneut mit "
            "einem Code aus der App an.\n\n"
            "Falls du das nicht warst, wähle innerhalb von 7 Tagen „Passwort vergessen“ in der "
            "App: Das entfernt die zweistufige Anmeldung und meldet alle Geräte ab.\n\n"
            "{backup}\n",
        ),
        "mfa_off": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die zweistufige Anmeldung ist jetzt für dein Buddy-Coach-Konto ausgeschaltet: Die "
            "Anmeldung fragt nur noch nach dem Passwort. Alle Geräte wurden abgemeldet.\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App, lege ein "
            "neues Passwort fest und aktiviere die zweistufige Anmeldung wieder in den "
            "Einstellungen.\n",
        ),
        "recovery_used": (
            "Buddy-Coach-Sicherheitshinweis",
            "Ein Wiederherstellungscode wurde gerade genutzt, um dich in deinem "
            "Buddy-Coach-Konto anzumelden oder ein neues Passwort festzulegen. Verbleibende "
            "Wiederherstellungscodes: {left}.\n\n"
            "Wenn nur noch wenige übrig sind, erstelle neue in den Einstellungen (die alten "
            "werden dann ungültig).\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App, um ein "
            "neues Passwort festzulegen.\n",
        ),
        "backup_verify": (
            "Dein Buddy-Coach-Code",
            "Jemand (wahrscheinlich du) möchte diese Adresse als Backup-E-Mail-Adresse für "
            "ein Buddy-Coach-Konto nutzen. Gib diesen Code in der App ein, um sie zu "
            "bestätigen:\n\n"
            "    {code}\n\n"
            "Der Code ist {minutes} Minuten gültig. Eine Backup-E-Mail-Adresse erhält "
            "Sicherheitshinweise und Codes für „Passwort vergessen“; sie wird nie zur "
            "Anmeldung genutzt.\n\n"
            "Falls du das nicht warst, ignoriere diese E-Mail; diese Adresse erhält keine "
            "weiteren E-Mails.\n",
        ),
        "backup_set": (
            "Buddy-Coach-Sicherheitshinweis",
            "Deinem Buddy-Coach-Konto wurde eine Backup-E-Mail-Adresse hinzugefügt. Sobald "
            "sie bestätigt ist, erhält sie dieselben Sicherheitshinweise und Passwort-Reset-Codes "
            "wie diese Adresse.\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App, lege ein "
            "neues Passwort fest und entferne die Backup-E-Mail-Adresse in den Einstellungen.\n",
        ),
        "backup_removed": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die Backup-E-Mail-Adresse deines Buddy-Coach-Kontos wurde entfernt; "
            "Sicherheitshinweise und Reset-Codes gehen nun nur noch an die Kontoadresse.\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App, um ein "
            "neues Passwort festzulegen.\n",
        ),
        "password_reset": (
            "Buddy-Coach-Sicherheitshinweis",
            "Das Passwort deines Buddy-Coach-Kontos wurde gerade mit einem per E-Mail "
            "gesendeten Code geändert. Alle Geräte wurden abgemeldet.\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App, lege ein "
            "neues Passwort fest und prüfe, ob deine E-Mail-Konten sicher sind.\n\n"
            "{backup}\n",
        ),
        "recovery_started": (
            "Buddy-Coach-Sicherheitshinweis",
            "Jemand hat angegeben, das Smartphone mit der Authenticator-App und die "
            "Wiederherstellungscodes deines Buddy-Coach-Kontos verloren zu haben, und hat "
            "beantragt, die zweistufige Anmeldung zu entfernen.\n\n"
            "Ab {when} entfernt ein Passwort-Reset mit dem per E-Mail gesendeten Code die "
            "zweistufige Anmeldung. Bis dahin ändert sich nichts.\n\n"
            "Falls du das nicht warst: Melde dich mit deiner Authenticator-App oder einem "
            "Wiederherstellungscode an oder brich die Anfrage in den Einstellungen unter "
            "Sicherheit ab. Beides stoppt den Vorgang. Lege danach ein neues Passwort fest: "
            "Wer die Anfrage gestellt hat, kannte dein Passwort oder hatte einen Reset-Code.\n",
        ),
        "recovery_cancelled": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die Anfrage zum Entfernen der zweistufigen Anmeldung von deinem "
            "Buddy-Coach-Konto wurde abgebrochen. Die zweistufige Anmeldung bleibt aktiv.\n",
        ),
        "recovery_completed": (
            "Buddy-Coach-Sicherheitshinweis",
            "Nach der 7-tägigen Wartezeit wurde die zweistufige Anmeldung von deinem "
            "Buddy-Coach-Konto entfernt und ein neues Passwort festgelegt. Alle Geräte wurden "
            "abgemeldet.\n\n"
            "Aktiviere die zweistufige Anmeldung in den Einstellungen mit deinem neuen "
            "Smartphone erneut.\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App und prüfe, "
            "ob deine E-Mail-Konten sicher sind.\n",
        ),
        "email_code": (
            "Dein Buddy-Coach-Code",
            "Jemand (wahrscheinlich du) möchte diese Adresse als E-Mail-Adresse eines "
            "Buddy-Coach-Kontos verwenden. Gib diesen Code in der App ein, um sie zu "
            "bestätigen:\n\n"
            "    {code}\n\n"
            "Der Code ist {minutes} Minuten gültig. Sobald die Adresse bestätigt ist, "
            "meldest du dich damit an.\n\n"
            "Falls du das nicht warst, ignoriere diese E-Mail; nichts wird geändert.\n",
        ),
        "email_taken": (
            "Diese Adresse ist für Buddy Coach nicht verfügbar",
            "Jemand (wahrscheinlich du) wollte diese Adresse als E-Mail-Adresse eines "
            "Buddy-Coach-Kontos verwenden. Das ist nicht möglich: Ein anderes Konto "
            "nutzt sie, jemand registriert sich gerade damit, oder sie gehörte bis vor "
            "wenigen Tagen zu einem anderen Konto.\n\n"
            "Wähle eine andere Adresse oder melde dich beim anderen Konto an, falls es "
            "deines ist.\n\n"
            "Falls du das nicht warst, ignoriere diese E-Mail; nichts wurde geändert.\n",
        ),
        "email_asked": (
            "Buddy-Coach-Sicherheitshinweis",
            "Jemand möchte die E-Mail-Adresse deines Buddy-Coach-Kontos auf {new} "
            "ändern. Bis der dorthin gesendete Code in der App eingegeben wird, ändert "
            "sich nichts.\n\n"
            "Falls du das nicht warst, wähle sofort „Passwort vergessen“ in der App und "
            "lege ein neues Passwort fest: Das stoppt die Änderung und meldet alle "
            "Geräte ab. Wer das angefordert hat, kannte dein Passwort.\n",
        ),
        "email_changed": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die E-Mail-Adresse deines Buddy-Coach-Kontos wurde von {old} auf {new} "
            "geändert. Ab jetzt meldest du dich mit der neuen Adresse an. Alle anderen "
            "Geräte wurden abgemeldet.\n\n"
            "Falls du das nicht warst, wähle in der App oder auf der Website „Passwort "
            "vergessen“, dann „Ich habe bereits einen Code“, und gib diese Adresse und "
            "diesen Code ein:\n\n"
            "    {code}\n\n"
            "Er gilt bis {when}. Damit erhältst du diese Adresse zurück, legst ein neues "
            "Passwort fest und meldest alle Geräte ab. Gib ihn niemandem weiter.\n",
        ),
        "email_changed_backup": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die E-Mail-Adresse deines Buddy-Coach-Kontos wurde von {old} auf {new} "
            "geändert. Ab jetzt meldest du dich mit der neuen Adresse an. Alle anderen "
            "Geräte wurden abgemeldet.\n\n"
            "Falls du das nicht warst, sieh im Posteingang der vorherigen Adresse nach: "
            "Dorthin haben wir einen Code gesendet, der die Änderung bis {when} "
            "rückgängig macht.\n",
        ),
        "email_undo": (
            "Dein Code zum Zurücksetzen des Passworts",
            "Bis vor wenigen Tagen war dies die E-Mail-Adresse deines "
            "Buddy-Coach-Kontos. Mit diesem Code machst du sie wieder zur Adresse des "
            "Kontos und legst ein neues Passwort fest:\n\n"
            "    {code}\n\n"
            "Gib ihn in der App oder auf der Website ein. Er gilt bis {when} und meldet "
            "dich auf allen Geräten ab. Gib ihn niemandem weiter.\n\n"
            "Falls du die Adresse selbst geändert hast und die neue behalten möchtest, "
            "verwende diesen Code nicht: Wähle „Passwort vergessen“ mit der neuen "
            "Adresse.\n\n"
            "Falls du dies nicht angefordert hast, ignoriere diese E-Mail; nichts wird "
            "geändert.\n",
        ),
        "email_undone": (
            "Buddy-Coach-Sicherheitshinweis",
            "Die Änderung der E-Mail-Adresse deines Buddy-Coach-Kontos wurde mit einem "
            "Code rückgängig gemacht, der an die vorherige Adresse gesendet wurde. Diese "
            "ist wieder die Adresse des Kontos, und ein neues Passwort wurde festgelegt. "
            "Alle Geräte wurden abgemeldet, und eine Backup-E-Mail-Adresse, die in den 7 "
            "Tagen vor der Änderung oder danach hinzugefügt oder bestätigt wurde, wurde "
            "entfernt.\n\n"
            "Falls du das nicht warst, prüfe, ob deine E-Mail-Konten sicher sind, und "
            "wähle dann „Passwort vergessen“ in der App mit der vorherigen "
            "Adresse.{backup}\n",
        ),
        "email_reserved": (
            "Deine Registrierung bei Buddy Coach",
            "Jemand (wahrscheinlich du) hat versucht, ein Buddy-Coach-Konto mit dieser "
            "E-Mail-Adresse zu erstellen. Bis vor wenigen Tagen gehörte sie zu einem "
            "anderen Konto und bleibt bis {when} für dieses reserviert. Danach kannst du "
            "dich damit registrieren.\n\n"
            "Falls jenes Konto deines ist und du die Adresse nicht geändert hast, wähle "
            "„Passwort vergessen“ in der App und gib diese Adresse ein, um sie "
            "zurückzuerhalten.\n\n"
            "Falls du das nicht warst, ignoriere diese E-Mail; nichts wurde geändert.\n",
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
        "email_code": (
            "Твојот код за Buddy Coach",
            "Некој (најверојатно ти) сака оваа адреса да биде е-пошта на сметка на Buddy "
            "Coach. Внеси го овој код во апликацијата за да ја потврдиш:\n\n"
            "    {code}\n\n"
            "Кодот важи {minutes} минути. Откако ќе се потврди, се најавуваш со оваа "
            "адреса.\n\n"
            "Ако тоа не беше ти, игнорирај ја пораката; ништо не се менува.\n",
        ),
        "email_taken": (
            "Оваа адреса не може да се користи за Buddy Coach",
            "Некој (најверојатно ти) сакаше оваа адреса да биде е-пошта на сметка на "
            "Buddy Coach. Тоа не е можно: ја користи друга сметка, некој токму се "
            "регистрира со неа или до пред неколку дена беше на друга сметка.\n\n"
            "Избери друга адреса или најави се на другата сметка ако е твоја.\n\n"
            "Ако тоа не беше ти, игнорирај ја пораката; ништо не е променето.\n",
        ),
        "email_asked": (
            "Безбедносно известување од Buddy Coach",
            "Некој побара е-поштата на твојата сметка на Buddy Coach да се смени во "
            "{new}. Ништо не се менува додека во апликацијата не се внесе кодот испратен "
            "таму.\n\n"
            "Ако тоа не беше ти, веднаш избери „Заборавена лозинка“ во апликацијата и "
            "постави нова лозинка: тоа ја запира промената и ги одјавува сите уреди. Тој "
            "што го побарал ова ја знаел твојата лозинка.\n",
        ),
        "email_changed": (
            "Безбедносно известување од Buddy Coach",
            "Е-поштата на твојата сметка на Buddy Coach е сменета од {old} во {new}. "
            "Отсега се најавуваш со новата адреса. Сите други уреди се одјавени.\n\n"
            "Ако тоа не беше ти, избери „Заборавена лозинка“ во апликацијата или "
            "на веб-страницата, потоа „Веќе имам код“, и внеси ја оваа адреса и овој "
            "код:\n\n"
            "    {code}\n\n"
            "Важи до {when}. Со него ја враќаш оваа адреса, поставуваш нова лозинка и ги "
            "одјавуваш сите уреди. Не му го давај никому.\n",
        ),
        "email_changed_backup": (
            "Безбедносно известување од Buddy Coach",
            "Е-поштата на твојата сметка на Buddy Coach е сменета од {old} во {new}. "
            "Отсега се најавуваш со новата адреса. Сите други уреди се одјавени.\n\n"
            "Ако тоа не беше ти, погледни во сандачето на претходната адреса: таму "
            "испративме код што ја поништува промената до {when}.\n",
        ),
        "email_undo": (
            "Код за нова лозинка за Buddy Coach",
            "До пред неколку дена ова беше е-поштата на твојата сметка на Buddy Coach. "
            "Со овој код повторно ја правиш адреса на сметката и избираш нова лозинка:\n\n"
            "    {code}\n\n"
            "Внеси го во апликацијата или на веб-страницата. Важи до {when} и те одјавува "
            "на сите уреди. Не му го давај никому.\n\n"
            "Ако ти ја смени адресата и сакаш да ја задржиш новата, не го користи овој "
            "код: избери „Заборавена лозинка“ со новата адреса.\n\n"
            "Ако не си го побарал(а) ова, игнорирај ја пораката; ништо не се менува.\n",
        ),
        "email_undone": (
            "Безбедносно известување од Buddy Coach",
            "Промената на е-поштата на твојата сметка на Buddy Coach е поништена со код "
            "испратен на претходната адреса. Таа повторно е адреса на сметката и е "
            "поставена нова лозинка. Сите уреди се одјавени, а резервна е-пошта додадена "
            "или потврдена во 7-те дена пред промената или по неа е отстранета.\n\n"
            "Ако тоа не беше ти, провери дали твоите сметки за е-пошта се безбедни, а "
            "потоа избери „Заборавена лозинка“ во апликацијата со претходната "
            "адреса.{backup}\n",
        ),
        "email_reserved": (
            "Твојата регистрација на Buddy Coach",
            "Некој (најверојатно ти) се обиде да направи сметка на Buddy Coach со оваа "
            "е-пошта. До пред неколку дена таа беше на друга сметка и останува "
            "резервирана за неа до {when}. Потоа можеш да се регистрираш со неа.\n\n"
            "Ако таа сметка е твоја и не си ја сменил(а) адресата, избери „Заборавена "
            "лозинка“ во апликацијата и внеси ја оваа адреса за да ја вратиш.\n\n"
            "Ако тоа не беше ти, игнорирај ја пораката; ништо не е променето.\n",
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
    "de": {
        "none": "Dieses Konto hat keine Backup-E-Mail-Adresse.",
        "on": "Backup-E-Mail-Adresse dieses Kontos: {address}. Falls du sie nicht kennst, "
        "entferne sie in den Einstellungen.",
        "again": "Die Backup-E-Mail-Adresse {address} erhält keine E-Mails, bis sie in den "
        "Einstellungen erneut bestätigt wird (wir haben ihr einen Code gesendet). Falls du sie "
        "nicht kennst, entferne sie.",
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
    new: str = "",
    old: str = "",
) -> MailMessage:
    subject, body = _TEXTS[locale][kind]
    return MailMessage(
        to=to,
        subject=subject,
        body=body.format(
            code=code, minutes=_MINUTES, left=left, when=when, backup=backup, new=new, old=old
        ),
    )


def mail_time(at: datetime) -> str:
    """A moment as the mails write it, in UTC and the same in all languages."""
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


def email_code_mail(to: str, code: str, locale: MailLocale) -> MailMessage:
    """The code that confirms a new address of an account; sent to that address."""
    return _mail("email_code", to, locale, code)


def email_taken_mail(to: str, locale: MailLocale) -> MailMessage:
    """Sent instead of that code when the address is another account's or reserved for one."""
    return _mail("email_taken", to, locale)


def email_change_asked_mail(to: str, new: str, locale: MailLocale) -> MailMessage:
    """Someone asked for another address (``new``, masked); says how to stop it."""
    return _mail("email_asked", to, locale, new=new)


def email_changed_mail(
    to: str, new: str, old: str, undo_until: datetime, code: str | None, locale: MailLocale
) -> MailMessage:
    """The address was changed (both masked); says how and until when to undo it. Only the previous
    address gets the ``code`` for that; the backup address gets None."""
    kind = "email_changed" if code else "email_changed_backup"
    return _mail(kind, to, locale, code or "", new=new, old=old, when=mail_time(undo_until))


def email_undo_mail(to: str, code: str, undo_until: datetime, locale: MailLocale) -> MailMessage:
    """The reset code for the previous address: it also undoes the change."""
    return _mail("email_undo", to, locale, code, when=mail_time(undo_until))


def email_undone_mail(
    to: str, backup: str | None, locale: MailLocale, *, replaced: bool = False
) -> MailMessage:
    """A change of the address was undone and a new password set; names the masked backup address
    that is left. The address that was ``replaced`` learns nothing about that."""
    line = "" if replaced else f"\n\n{_backup_line(locale, backup)}"
    return _mail("email_undone", to, locale, backup=line)


def email_reserved_mail(to: str, until: datetime, locale: MailLocale) -> MailMessage:
    """Sent instead of a code when someone signs up with an address reserved for the account that
    had it."""
    return _mail("email_reserved", to, locale, when=mail_time(until))
