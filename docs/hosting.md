# Hosting Buddy Coach on one free server

This guide puts Buddy Coach on the internet with HTTPS, nightly encrypted backups and a tested
restore, for CHF 0 a month. Everything the server runs is in `infra/production/`; the reasons
are in [ADR-0010](adr/0010-hosting.md). Plan an evening for steps 1 to 9 and an hour for
steps 10 and 11.

These steps reduce common risks. They do not make the server secure or legally compliant by
themselves: you remain responsible for the server, the data on it and the privacy notice.

What you need: a laptop with an SSH client (Windows 10/11 has one), a credit card for Oracle's
identity check, a password manager, and a printer or pen and paper.

## 1. Check these facts before you start

Free offers change without notice. Open Oracle's page
[Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)
and check each point; if one differs, stop and ask before going on.

| Fact | As of December 2026 |
| --- | --- |
| Home region | Chosen once at sign-up and **cannot be changed**. Always Free servers exist only in the home region. Choose **Switzerland North (Zurich), `eu-zurich-1`**. |
| Ampere A1 (Arm) limits | 2 OCPUs and 12 GB memory in total (1,500 OCPU hours and 9,000 GB hours a month); it was 4 OCPUs and 24 GB until June 2026. |
| E2.1.Micro (AMD) limits | Up to 2 servers, each 1/8 OCPU and 1 GB memory. |
| Disk | 200 GB in total; each server's boot disk takes about 50 GB. |
| Idle servers | Oracle may take back ("reclaim") a free server if over 7 days its CPU (95th percentile), network and, on A1, memory use all stay below 20 %. A server with few users can look idle. Your backups are the protection; read step 10 before you rely on the server. |
| Credit card | Required to verify your identity. Always Free resources cost nothing; Oracle may place a small temporary hold. |
| Capacity | A1 servers in Zurich are often "out of host capacity". Retry later (another day, another time of day). If it keeps failing, use the E2.1.Micro fallback below. |

Never click "Upgrade to Pay As You Go" unless you have decided to: it removes the idle rule but
anything outside the free limits is then billed.

## 2. Create the Oracle account

1. Sign up at https://www.oracle.com/cloud/free/. Home region: **Switzerland North (Zurich)**.
2. Turn on two-factor sign-in for your Oracle account (Profile → Security, or the prompt after
   the first login).
3. Store the account password in your password manager.

## 3. Create the server

On your laptop, create an SSH key (once; press Enter for the default file and give it a
passphrase):

```bash
ssh-keygen -t ed25519 -C buddy-coach-server
```

In the Oracle console: Compute → Instances → Create instance.

- Name: `buddy-coach`.
- Image: **Canonical Ubuntu 24.04** (not "Minimal", not Oracle Linux; this guide assumes Ubuntu
  and its user `ubuntu`).
- Shape: **VM.Standard.A1.Flex** with 2 OCPUs and 12 GB memory (Ampere, "Always Free-eligible").
  Fallback when A1 is out of capacity: **VM.Standard.E2.1.Micro** (see "The 1 GB fallback").
- Networking: create a new virtual cloud network with a public subnet; "Assign a public IPv4
  address": yes.
- SSH keys: "Upload public key files", choose `~/.ssh/id_ed25519.pub` (never the file without
  `.pub`).
- Boot volume: the default size.

Write down the **public IP address** shown on the instance page. Log in:

```bash
ssh ubuntu@<public IP>
```

### The 1 GB fallback (E2.1.Micro)

Everything works on 1 GB with these differences:

- Add swap right after the first login:
  ```bash
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile
  sudo swapon /swapfile && echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- Building the web app needs more memory than the server has, so build it on your laptop
  (Docker Desktop) and copy the image over; the Micro is an AMD (x86) server like most laptops.
  In the repository on the laptop:
  ```bash
  docker build -f infra/production/web.Dockerfile --build-arg DOMAIN=<your domain> -t buddy-coach-web:latest .
  docker save buddy-coach-web:latest | gzip | ssh ubuntu@<public IP> 'gunzip | docker load'
  ```
  and deploy with `deploy.sh --no-web-build` (step 9 and step 12). Repeat both commands
  whenever the web app changed.
- No AI model on the server (Ollama needs several GB): the AI coach needs a paid provider.

## 4. Open ports 80 and 443

Two firewalls must both allow web traffic.

**Oracle's firewall (security list):** Instance page → the subnet → the default security list →
Add ingress rules: source `0.0.0.0/0`, TCP, destination port `80`; again for `443`. Port 22
(SSH) is already open.

**The server's firewall:** Oracle's Ubuntu images block everything except SSH with `iptables`
rules. Do not install or enable `ufw`; it conflicts with these rules and Docker bypasses it.
Do this **before installing Docker** (step 6), so Docker's own rules are not saved with yours:

```bash
sudo iptables -L INPUT --line-numbers   # find the line number of the REJECT rule (often 6)
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo apt-get update && sudo apt-get install -y iptables-persistent
sudo netfilter-persistent save
```

Use the REJECT rule's number instead of 6 if it differs. The new ACCEPT lines must come before it.

Good to know: Docker's published ports (80 and 443 of Caddy) do not pass these `INPUT` rules,
so the security list in Oracle's console is the gate that really decides what is reachable.
Never add a rule there for any other port.

## 5. Basic protection

**SSH with keys only, no root login.** Oracle's images already work this way; make it explicit:

```bash
printf 'PasswordAuthentication no\nPermitRootLogin no\nKbdInteractiveAuthentication no\n' \
  | sudo tee /etc/ssh/sshd_config.d/10-buddy.conf
sudo systemctl restart ssh
```

Open a **second** terminal and check `ssh ubuntu@<public IP>` still works before closing the
first one.

**Automatic security updates:**

```bash
sudo apt-get install -y unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades   # answer "Yes"
```

Updates that need a restart wait for one: run `sudo reboot` when you log in and see
"System restart required". Docker starts the app again by itself.

## 6. Install Docker and the tools

```bash
curl -fsSL https://get.docker.com | sudo sh
sudo apt-get install -y git age rclone
sudo usermod -aG docker ubuntu
exit
```

Log in again so the group applies, then check `docker run --rm hello-world`.

**Warning:** membership in the `docker` group is equal to root access to the server. The
`ubuntu` user already has root rights through `sudo` without a password on Oracle's images, so
treat your SSH key (and its passphrase) as the key to everything on the server, including all
health data. Never add other people to this server.

## 7. A free domain (DuckDNS)

1. Sign in at https://www.duckdns.org (with a GitHub or Google account).
2. Add a subdomain, e.g. `buddy-coach-martin` → your domain is `buddy-coach-martin.duckdns.org`.
3. Enter the server's public IP in "current ip" and press "update ip". The IP stays the same
   while the server exists, so no update script is needed.
4. Check from your laptop: `nslookup <your domain>` shows the IP.

**If the domain ever changes**, everything tied to it changes too:

- `DOMAIN` in `infra/production/.env`, then `deploy.sh` (the web app is rebuilt, because the
  API address and the Content Security Policy are built into it; CORS and the OAuth callback
  follow `DOMAIN` by themselves);
- the callback URL in your Withings, WHOOP and Polar developer apps
  (`https://<new domain>/connections/callback`);
- the phone app's `EXPO_PUBLIC_API_BASE_URL`;
- everyone logs in again (the browser keeps logins per domain).

## 8. The code and the settings file

```bash
cd ~
git clone https://github.com/stojkovskimartin/buddy-coach.git buddy-coach
cd buddy-coach/infra/production
cp .env.production.example .env
chmod 600 .env
nano .env
```

If the repository is private by then, add a read-only deploy key (GitHub → repository →
Settings → Deploy keys) instead of using your own credentials on the server.

**Logs kept 14 days** (step 13 explains how to read them):

```bash
sudo mkdir -p /etc/systemd/journald.conf.d
sudo cp ~/buddy-coach/infra/production/journald.conf /etc/systemd/journald.conf.d/buddy.conf
sudo systemctl restart systemd-journald
```

The journal then starts a new file every day and deletes files older than 14 days, and no
longer copies messages to `/var/log/syslog` (whose older entries from the set-up disappear by
Ubuntu's own rotation within a few weeks).

Fill in `.env` as its comments say. Generate each secret on the server:

```bash
openssl rand -hex 32   # POSTGRES_PASSWORD
openssl rand -hex 48   # BUDDY_JWT_SECRET
python3 -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"   # BUDDY_MEDIA_KEY
```

Copy each value into `.env` and nowhere else (no chat, no e-mail). Save `.env`'s content in your
password manager too: without the database password the backups still restore, but the running
server would have to be set up again.

**The media key** (`BUDDY_MEDIA_KEY`) encrypts every photo file and every conversation with the
coach, on the server and in the
backups. Store it like the age private key (step 10): in your password manager as "Buddy Coach
media key" and on paper with your important documents. **Losing it loses every photo**, and
nobody can recover them. Change it only as in "Changing the media key" (step 12), and never put it in
`.env.backup` or anywhere near the backups: then a stolen backup or disk shows no photos.

### AI coach

The server refuses to start with the development stand-in model. Choose before the first
deploy (also an open decision in `PROGRESS.md`):

- **Free:** a model on this server with Ollama (Ampere A1 only). Answers take from several
  seconds to a minute. Remove the `#` before the Ollama block in `.env`, and after the first
  deploy download the model once:
  `docker compose -f ~/buddy-coach/infra/production/compose.prod.yml exec ollama ollama pull qwen3:4b`.
  The coach's data then never leaves the server.
- **Paid:** a provider such as Anthropic, only after you signed its data processing agreement
  and named it in the privacy notice. Free hosted tiers that may use the data for training are
  not an option for health data.

## 9. First deploy and your own account

```bash
~/buddy-coach/infra/production/scripts/deploy.sh
```

(1 GB fallback: `deploy.sh --no-web-build` after loading the web image, step 3.)

It builds the images (the first time takes several minutes), starts everything, waits until the
API is healthy and opens `https://<your domain>/`. Caddy gets the HTTPS certificate from Let's
Encrypt by itself on the first visit.

`BUDDY_REGISTRATION_OPEN=false` keeps strangers from creating accounts. Sign-ups confirm their
e-mail address with a 6-digit code, so the server needs an e-mail provider before registration
opens (it refuses to start with `true` and no provider).

### E-mail

1. Choose a provider in Switzerland or the EU that signs a data processing agreement (DPA), for
   example Infomaniak (Swiss) or Brevo (French, free tier). Not Gmail: no DPA, and its mails often
   land in spam. A domain of your own (about CHF 10 a year) makes delivery reliable; the provider's
   guide shows the DNS records (SPF, DKIM) to add.
2. Create an SMTP login for the sending address at the provider.
3. In `infra/production/.env`, remove the `#` in front of the `BUDDY_SMTP_*` lines and fill them in:
   host and port from the provider (587 with `starttls`, or 465 with `ssl`), the login, and the
   sender, e.g. `Buddy Coach <no-reply@your-domain>`.
4. Only then set registration open and restart:

```bash
cd ~/buddy-coach/infra/production
sed -i 's/^BUDDY_REGISTRATION_OPEN=false/BUDDY_REGISTRATION_OPEN=true/' .env
docker compose -f compose.prod.yml up -d
```

Sign up at `https://<your domain>/` and enter the code from the e-mail. If no mail arrives,
`docker compose -f compose.prod.yml logs api | grep mail_send_failed` shows that sending failed
(the log names the error type only, never the address); check the `BUDDY_SMTP_*` values.

To stop new sign-ups later, set `BUDDY_REGISTRATION_OPEN=false` again; existing accounts keep
logging in and resetting their password. Login, password reset by code and
account deletion have attempt limits per IP address and per account (429 with `Retry-After`);
accounts that never confirmed their address are deleted after 7 days by the nightly job.

Check that `https://<your domain>/` shows the login page with a padlock.

## 10. Backups

Each night the server dumps the database, packs the photos, encrypts both with `age` to your
public key and uploads the file to Backblaze B2 (10 GB free). Only your private key can open
it; the server never has it. The server's B2 key cannot delete, and the bucket's Object Lock
keeps every backup for at least 15 days, so someone who takes over the server cannot erase the
recent backups; old backups are removed by the bucket's own rules.

**B2 account and bucket**

1. Sign up at https://www.backblaze.com/cloud-storage. Choose the region **EU Central** at
   sign-up (it cannot be changed later). Turn on two-factor sign-in.
2. Buckets → Create a bucket: a unique name such as `buddy-coach-backups-martin`, **Private**,
   default encryption on, **Object Lock on**.
3. The bucket → Object Lock → default retention: mode **Compliance**, **15 days**.

   Why: the server's key cannot delete, but it can upload a file with the same name or hide a
   file, and the lifecycle rules would then delete the original. Object Lock keeps every
   uploaded file for 15 days no matter what, so even someone who took over the server cannot
   destroy the last two weeks of backups. Nobody can shorten it, not even you; that is the point.
   It costs nothing extra: backups are kept about that long anyway. Each backup also gets a new
   name (date and time), so nothing is ever overwritten on purpose.
4. The bucket → Lifecycle Settings → custom rules:
   - prefix `daily/`: hide after **14** days, delete **1** day after hiding;
   - prefix `weekly/`: hide after **56** days, delete **1** day after hiding.

   That keeps the last 14 nightly and the last 8 Sunday backups (the Sunday copy is made inside
   B2 from the nightly one).

**An application key without delete.** The web console only offers keys that can delete, so
create this one with the B2 command line tool on your laptop (needs Python; `uvx` comes with
`uv`):

```bash
uvx b2 account authorize          # paste the master keyID and key from "Application Keys"
uvx b2 key create --bucket buddy-coach-backups-martin buddy-server listBuckets,listFiles,readFiles,writeFiles
uvx b2 account clear              # forget the master key on the laptop
```

It prints a keyID and a key: they go into `.env.backup` below. If the command's form changed,
`uvx b2 key create --help` shows it.

**Your encryption keys (on the laptop, never on the server)**

```bash
age-keygen -o buddy-backup-key.txt
```

(Windows: install age with `winget install FiloSottile.age`, or use WSL, see step 11.) It
prints `Public key: age1...`. Then:

1. Copy the whole content of `buddy-backup-key.txt` (the line `AGE-SECRET-KEY-...`) into your
   password manager as "Buddy Coach backup key".
2. Write the `AGE-SECRET-KEY-...` line on paper and keep it with your important documents.
3. Without this key no backup can ever be opened. Nobody, including Backblaze, can recover it.

**On the server**

```bash
cd ~/buddy-coach/infra/production
cp .env.backup.example .env.backup
chmod 600 .env.backup
nano .env.backup   # bucket name, keyID, key, and the PUBLIC key age1...
sudo cp systemd/buddy-* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now buddy-maintenance.timer buddy-backup.timer buddy-sync.timer buddy-worker.timer
sudo systemctl start buddy-backup.service      # a first backup now
journalctl -u buddy-backup.service --since today
```

The last line should say `Backup uploaded: buddy-....tar.age`, and the file appears in the
bucket under `daily/`. `systemctl list-timers 'buddy-*'` shows the next runs (clean-up at 02:30,
backup at 03:15, server time UTC). The clean-up removes meal photos, messages to the coach and device sleep values past their retention period
and photo folders and rows of deleted accounts, and background jobs finished more than 14 days ago.
It also deletes the dumps made before deploys once they are 14 days old (step 12).

`buddy-sync.timer` starts the sync of connected accounts every hour; it does nothing until you turn
the automatic sync on (step 12). `journalctl -u buddy-sync.service` shows how many accounts were
synced, never whose. `buddy-worker.timer` runs the syncs that webhooks ask for every 5 minutes (step 13,
"Background jobs").

## 11. Restore drill (on your laptop)

A backup counts only once a restore worked. Do this now, then every three months and after big
changes.

On Windows use WSL (`wsl --install`, then Ubuntu) with Docker Desktop's WSL integration turned
on; on macOS or Linux a terminal is enough.

```bash
sudo apt-get install -y age rclone   # macOS: brew install age rclone
curl -LsSf https://astral.sh/uv/install.sh | sh   # uv (decrypts a photo with the app's code)
git clone https://github.com/stojkovskimartin/buddy-coach.git && cd buddy-coach
cp infra/production/.env.backup.example infra/production/.env.backup
chmod 600 infra/production/.env.backup
```

Fill in `.env.backup` like on the server, and set `AGE_IDENTITY` to a file holding your private
key (paste it from the password manager into e.g. `~/buddy-backup-key.txt`, `chmod 600`). Then
run the drill:

```bash
infra/production/scripts/restore.sh
```

It asks for the media key first: paste it from the password manager (it is not shown, not
stored, and only the decryption step gets it; never type it on the command line, where it would
stay in the shell history). After "Changing the media key" (step 12), a backup from before the
change needs the previous key. The drill does not check the key's id in your notes: compare it
with `BUDDY_MEDIA_KEY_ID` in the server's `.env` yourself. If you put it in `BUDDY_MEDIA_KEY` yourself, run
`unset BUDDY_MEDIA_KEY` afterwards.

It downloads the newest backup, decrypts it, restores it into a throwaway database container and
prints the rows per table and a photo check, then decrypts up to five random photos with the
media key; it ends with "Restore drill passed" or a clear failure. At least one photo must be
encrypted and decrypt: a failure means the media key in your password manager is not the
server's (fix that now, while the server still has it), and "NOT verified" means the backup
holds only photos from before encryption (deploy, wait for the next backup, run the drill
again). Afterwards delete the key file from the laptop (`rm ~/buddy-backup-key.txt`).

Last successful restore drill: ____________ (write the date here when it passes)

**Real disaster** (server gone): set up a new server with steps 3 to 10, with the same
media key settings as before (the key and its `BUDDY_MEDIA_KEY_ID`, from the password manager; a new
key cannot read the photos). A backup from before "Changing the media key" (step 12) also needs
the old key as `BUDDY_MEDIA_KEY_PREVIOUS` with its id; run `rotate-media-key` after restoring it.
Then on the laptop, in the repository, download the newest backup, decrypt it and copy it over:

```bash
set -a && source infra/production/.env.backup && set +a
rclone lsf "b2:$B2_BUCKET/daily/"                  # the newest name is last
rclone copyto "b2:$B2_BUCKET/daily/<newest name>" backup.tar.age
age -d -i ~/buddy-backup-key.txt backup.tar.age > backup.tar
scp backup.tar ubuntu@<public IP>:~
rm backup.tar backup.tar.age ~/buddy-backup-key.txt
```

On the server (the API is stopped, so nobody writes while the data comes back):

```bash
cd ~ && tar -xf backup.tar          # gives db.dump and photos.tar
c="docker compose -f $HOME/buddy-coach/infra/production/compose.prod.yml"
$c stop api
$c exec -T db pg_restore -U buddy -d buddy --clean --if-exists --no-owner < db.dump
$c run --rm --no-deps -T api tar -C /app/media -xf - < photos.tar
$c up -d
rm -f backup.tar db.dump photos.tar
```

## 12. Updating

```bash
~/buddy-coach/infra/production/scripts/deploy.sh
```

It pulls the latest `main`, saves a database dump in `infra/production/backups/` (the five
newest are kept, each at most 14 days, see below), rebuilds, restarts (database changes run as the API starts), checks the API
and the HTTPS page, and encrypts photo files stored before encryption at rest or under the previous media key
(`encrypt-photos: 0 encrypted, 0 reencrypted, ...` once all are). If a photo file opens with no
configured key, the deploy ends with "PROBLEM" after the new version has started: see step 4 of
"Changing the media key" below. The site is unavailable for a minute or so.

**Updating to the version with encrypted photos:** before that `deploy.sh`, add
`BUDDY_MEDIA_KEY` to `.env` (step 8; the deploy running from the older script does not check it,
and the new API does not start without it). Once a deploy prints `encrypt-photos: 0 encrypted`,
add `BUDDY_MEDIA_READ_PLAINTEXT=false` to `.env` and deploy again: from then on a plain photo file
on the server is refused instead of shown.

**Turning on the automatic sync of connected accounts (WHOOP, Polar):** it is off until you do this
once, after a `deploy.sh`. First the timers (`buddy-worker` runs the syncs that webhooks ask for):

```bash
sudo cp ~/buddy-coach/infra/production/systemd/buddy-{sync,worker}.* /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now buddy-sync.timer buddy-worker.timer
```

Then set `BUDDY_AUTO_SYNC_HOURS=6` in `infra/production/.env` and apply it with
`docker compose -f ~/buddy-coach/infra/production/compose.prod.yml up -d`. Each account then syncs about
every 6 hours and the app says so, so never set it without the timers; `0` turns it off again, for
webhooks too.
`BUDDY_AUTO_SYNC_PROVIDERS` names the providers (default `whoop,polar`); add `withings` only once
Withings has answered the question in step 14.

Every change to `main` has passed the CI job "Deploy setup (scripts, Caddy, images)": `shellcheck`
on the scripts in `infra/production/scripts`, `caddy validate` on the Caddyfile with the Caddy
image of `web.Dockerfile`, `docker compose config` on `compose.prod.yml` with the example
settings, and a build of both production images (API and web). The server still builds its own.

### Changing the media key

Do this if the key may have leaked. It takes minutes and the site stays up apart from the
restarts (ADR-0020). Run `deploy.sh` once before you start, so that the server's version knows
key ids, and check that last night's backup exists.

1. Generate a new key: `python3 -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"`.
   Save it in the password manager and on paper next to the old one, each with its id (the first
   key has id 1). **Keep the old key.**
2. In `infra/production/.env`, move the old key to the previous settings **with the id it has
   now** (`BUDDY_MEDIA_KEY_ID`, or 1 if that line is not there), and put in the new key **with the
   next unused id**, one that no key ever had. The 2 and 1 below are only the
   example of the first rotation; the second one has 3 and 2:
   ```
   BUDDY_MEDIA_KEY=<new key>
   BUDDY_MEDIA_KEY_ID=2
   BUDDY_MEDIA_KEY_PREVIOUS=<old key>
   BUDDY_MEDIA_KEY_PREVIOUS_ID=1
   ```
3. Run `deploy.sh`, then the rotation. It re-encrypts the photos, the authenticator secrets and
   the conversations with the coach and can be repeated at any time:
   ```bash
   c="docker compose -f $HOME/buddy-coach/infra/production/compose.prod.yml"
   $c exec -T api python -m buddy_coach.maintenance rotate-media-key
   ```
4. Its last lines say what to do (a "PROBLEM" comes first, then what is known about the previous
   key):
   - "Nothing needs the previous key any more": go on with step 5.
   - "STILL NEEDED: recovery codes of N account(s)": those codes cannot be converted. Keep the
     previous key and run the job again later; the number falls as users use up their codes or
     make new ones in the settings. N may include codes made with the new key while it had a wrong
     id: they work, but cannot be told apart. To finish now (for example after a leak), delete the
     remaining old codes: `$c exec -T api python -m buddy_coach.maintenance drop-old-recovery-codes`.
     It skips accounts whose authenticator secret is not under the new key yet, so run it only
     after `rotate-media-key` and with the previous key still in `.env`. Look up whom to tell
     afterwards: these accounts have two-step login but no codes any more (also those who had used up
     theirs before):
     `$c exec -T db psql -U buddy -d buddy -c "SELECT u.email FROM identity_users u JOIN identity_totp t ON t.user_id = u.id WHERE t.confirmed_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM identity_recovery_codes c WHERE c.user_id = u.id)"`.
     Write to them to make new codes: they still log in with their app, but without codes a lost phone
     means the 7-day recovery. Then run `rotate-media-key` again.
   - "PROBLEM: ... name another id": the `BUDDY_MEDIA_KEY_ID` line was lost or changed. Put back
     the id this key has in the password manager, `deploy.sh`, and run the job again. If that id is
     already set, secrets were written while it was not: set the previous key and its id again
     (step 2) and run the job, which corrects them.
   - "PROBLEM: ... open with no configured key": this also means recovery codes that name an id
     that is not configured (`missing key`). Remove nothing. Compare the keys and ids in `.env` with the
     password manager, fix them, `deploy.sh`, and run the job again. A key that was in use for a
     while under a wrong id is no loss: the job finds the right key among the two and corrects the
     id. If a third key was ever in `.env`, what it wrote needs that key: set it as the previous
     one with an id of its own, run the job, then put the real previous key back. Only when every
     key ever used has been tried is a photo file that stays `unreadable` damaged.
   - A damaged exchange with the coach (`exchanges with the coach: ... unreadable`, and a line
     `coach_turn_unreadable` with its `user_id` and `turn_id`), once every key ever used has been
     tried: the app already leaves it out. It goes by itself after 90 days, or delete it now:
     `$c exec -T db psql -U buddy -d buddy -c "DELETE FROM coach_turns WHERE user_id = '<user_id>' AND id = '<turn_id>'"`.
   - A damaged photo file: the job prints a line `photo_unreadable` with its `user_id`, `photo_id`
     and `size` (`full` or `thumb`). Get a good copy from a backup from before the damage: open the
     backup as in "Real disaster" (step 11), but take only this file out of `photos.tar`, and copy
     it to the server. The file is `<user_id>/<photo_id>.jpg`, for `thumb`
     `<user_id>/<photo_id>_thumb.jpg`. A copy from before the rotation needs the previous key, so
     do this while it is still in `.env`:
     ```bash
     tar -xf photos.tar ./<user_id>/<photo_id>.jpg     # laptop; then scp the file to the server
     $c exec -T api sh -c 'cat > /app/media/<user_id>/<photo_id>.jpg' < <photo_id>.jpg   # server
     ```
     If no backup has a good copy, delete the photo (its record and both files; it cannot be
     undone):
     ```bash
     $c exec -T db psql -U buddy -d buddy -c "DELETE FROM media_photos WHERE id = '<photo_id>'"
     $c exec -T api rm -f /app/media/<user_id>/<photo_id>.jpg /app/media/<user_id>/<photo_id>_thumb.jpg
     ```
     Run the job again. Once it reports no problem and nothing needs the previous key, step 5 may
     go on. While a damaged file is still there, step 5 may go on too if the last line says "Apart
     from the unreadable photo files, nothing needs a previous key" and you have confirmed that
     every unreadable file is damaged and does not just need a key that is not configured (try every
     key ever used, as above); the job and each deploy then keep ending with "PROBLEM".
5. Delete `BUDDY_MEDIA_KEY_PREVIOUS` and `BUDDY_MEDIA_KEY_PREVIOUS_ID` from `.env`, but **keep
   `BUDDY_MEDIA_KEY_ID`** with the new key's id. Run `deploy.sh` and `rotate-media-key` once more: it must say
   "Everything is under the current key" (with confirmed damaged files still there: the same
   "Apart from ..." line as before). If it reports any other problem, put the previous key back with
   its id, check that `BUDDY_MEDIA_KEY_ID` is still there, and go back to step 3.
   If step 5 reports `missing key`, finish that before ever starting another rotation: only two keys
   fit in `.env`, and a third would push out the one those codes need.
6. After the next nightly backup run the restore drill (step 11) with the new key. Keep the old
   key in the password manager for two months: older backups need it.

From then on never go back to a version before media key ids
(`git log --oneline --grep "rotate the media key"`): it cannot read photos and secrets under the new id.

### The dumps made before a deploy

They exist only to go back to the previous version ("When a deploy fails"). The nightly clean-up
(02:30) deletes those older than 14 days, so what someone deleted leaves the server too:

- After 14 days of working, going back with a dump would throw away two weeks of everyone's entries;
  a fault is then fixed with a new version instead. So the newest dump goes as well.
- Only while the clean-up's jobs fail (the API is down, or its database does not answer) does the
  newest dump stay, whatever its age: the running version may not work, and then it is the way
  back. That the jobs ran shows only that the API's container and the database work, not the website or
  the certificate: open the site after each deploy, and do not leave a broken one for two weeks. `journalctl -u buddy-maintenance.service` says "Kept ..." each night; once the version
  works, the next night deletes it.
- They are **not encrypted** (folder `700`, files `600`, never copied off the server). The server holds
  only the public `age` key, so an encrypted dump would need your private key from the password
  manager in the middle of a failed deploy, and would protect little: the database itself lies
  unencrypted on the same disk.

### When a deploy fails

Once a deploy has run `encrypt-photos`, the photo files are encrypted: going back to a commit
before encryption at rest would show no photo. Go back only to the commit that added it
(`git log --oneline --grep "photos encrypted at rest"`) or a later one.

1. Read the API's log: `docker compose -f ~/buddy-coach/infra/production/compose.prod.yml logs --tail 50 api`.
2. To go back to the previous version and the data before the update:
   ```bash
   cd ~/buddy-coach
   c="docker compose -f infra/production/compose.prod.yml"
   git log --oneline -5                      # the commit before the update
   git checkout <that commit>
   $c stop api
   $c exec -T db psql -U buddy -d postgres -c "DROP DATABASE buddy WITH (FORCE)" -c "CREATE DATABASE buddy OWNER buddy"
   $c exec -T db pg_restore -U buddy -d buddy --no-owner < infra/production/backups/<newest pre-deploy file>.dump
   $c build api caddy && $c up -d
   git checkout main                         # once a fix is on main, deploy.sh again
   ```

## 13. Logs, metrics & alerts

All containers log to the server's journal, kept 14 days (step 8). There are no access logs:
neither Caddy nor the API records visitors' IP addresses per request, and Caddy's error log
drops them. The app's own logs carry `request_id` and W3C `trace_id` (propagated via the
`traceparent` header), never health data.

```bash
c="docker compose -f $HOME/buddy-coach/infra/production/compose.prod.yml"
$c ps                         # what runs, and whether it is healthy
$c logs --tail 100 api        # the API (also: caddy, db)
journalctl -t buddy-coach-prod-api-1 --since "1 hour ago"
journalctl -u buddy-backup.service -u buddy-maintenance.service -u buddy-sync.service -u buddy-worker.service --since "2 days ago"
```

### Prometheus metrics (`GET /metrics`)

The API exposes lightweight, PII-free Prometheus metrics (`http_requests_total`,
`http_request_duration_seconds`, `http_unhandled_errors_total`) using only matched route templates,
allowlisted HTTP methods, and status classes (single-process in-memory counters; reset on restart,
matching `--workers 1`).

- Set `BUDDY_METRICS_TOKEN` in `.env` to a secret of visible ASCII characters without spaces
  (`openssl rand -hex 32`, at least 32 characters in staging and production). While unset, `GET /metrics` returns `404`.
- Caddy does **not** proxy `/metrics` or `/health/*` to the API — requesting them on
  `https://<domain>/metrics` serves the SPA's `index.html` unless you explicitly add a route.
  Scrape internally over the Docker network (`http://api:8000/metrics`) with
  `Authorization: Bearer $BUDDY_METRICS_TOKEN` every 30–60 seconds (faster scraping adds log lines
  to journald's 14-day buffer).
- Suggested alert thresholds (exclude slow AI and export routes `/api/v1/coach/chat`,
  `/api/v1/photos/{photo_id}/recognition`, and `/api/v1/privacy/export*` because local Ollama
  replies and streaming exports legitimately take seconds up to the 90 s limit; the 10 s histogram
  ceiling clips them into `+Inf`):
  - **5xx rate:** `> 1%` of requests over 5 minutes
  - **Unhandled errors:** `increase(http_unhandled_errors_total[5m]) > 0`
  - **API latency (fast routes):** p95 `> 2 s` over 5 minutes
- API metrics do **not** detect a down host, full disk, or failed nightly backups — pair them with
  an external uptime check (after exposing or tunneling `/health/ready`) and a periodic check of
  `journalctl -u buddy-backup.service` and the B2 bucket.

### Background jobs (`background_jobs`)

A provider's webhook queues a sync in Postgres (`core/jobs.py`, ADR-0034). Every 5 minutes
`buddy-worker.timer` runs what is due inside the API container (`scripts/worker.sh`, which calls
`python -m buddy_coach.worker --once`, one database connection). Payloads hold our ids only, never
tokens or health data; `purge-jobs` deletes finished rows after 14 days (nightly clean-up), and
deleting an account deletes its jobs at once.

```bash
systemctl list-timers buddy-worker.timer       # is it on, and when does it run next?
journalctl -u buddy-worker.service --since "1 hour ago"
```

A run prints `worker: 2 done, 0 retried, 0 failed, 0 lost`; `lost` counts jobs that took longer than 15
minutes and were taken over by another worker, or whose account was deleted meanwhile. Without the timer the jobs wait, and accounts still
sync every `BUDDY_AUTO_SYNC_HOURS` through `buddy-sync.timer`.

On a server with more memory the worker can stay running instead (`python -m buddy_coach.worker`, a
check every 5 seconds); SIGTERM ends it after the job at work.

## 14. What is not included

- **E-mail provider:** you choose and set it up (step 9, "E-mail"; open decision in
  `PROGRESS.md`). Bounces and complaints are only visible at the provider.
- **Monitoring and alerts:** nothing tells you when the site is down, a backup failed or the
  disk is full. Look at the site and at `journalctl -u buddy-backup.service` weekly.
- **Backups that stop are not noticed:** if the nightly backup fails for weeks, the old ones
  still expire by the lifecycle rules, until none is left. Once a month, look in the B2 bucket
  that `daily/` has a file from the last day or two.
- **High availability:** one server; if it or Oracle's Zurich region is down, so is Buddy Coach.
- **Legal:** the privacy notice still lacks the controller, contact and hosting details, and a
  legal review; a data processing agreement with every provider that receives data is needed
  before others use the server (`SECURITY.md`).
- **Ask before going live: WHOOP and Withings.** Their terms (read on 25 December 2026; read them again
  then) leave questions only they can answer. Until they have, leave their client ids out of `.env`.
  - **Withings, number of users:** at most ten active users until Withings has reviewed the app (5.5).
    Ask for the review in time.
  - **Withings, AI:** its data may not be given to an AI model without its agreement (11.2). The coach
    gets no Withings weight and no sleep; ask whether calorie and protein targets calculated from such a
    weight may go to it (ADR-0026).
  - **Withings, automatic sync:** calls are allowed only for an action of the user or an identified
    functional need (13.2). Ask: is a sync every 6 hours for athletes seen in the last 3 days a functional
    need? Until then Withings syncs only on request (step 12, ADR-0029).
  - **WHOOP, copies:** no permanent copies of its data (4.2). Sleep and heart values are deleted after 30
    days, but workouts and the values in saved check-ins stay. Ask whether that is allowed for data the
    member chose to keep.
  - **WHOOP, AI:** its data may not be used to create, train or improve a language model (4.2). The coach
    does none of that, but an AI provider that trains on what it receives would. Choose one that does not,
    and ask WHOOP whether workouts and readiness may go to a coach at all.
  - **Both, encryption at rest:** both ask for it (WHOOP 2.4, Withings 10.1). Photos, access tokens and
    backups are encrypted by the app; the database tables are not. Check that the server's disk is
    encrypted by the hosting provider, and who holds the key.
