# 💰 Finance Bot (Telegram)

A personal finance tracker bot for Telegram. Log income & expenses across all
your banks in plain Indonesian-ish text, check balances, and get an automatic
monthly report on the 1st of every month. **Rp 0/month** to run.

## ✨ What it does

You chat with the bot on Telegram like texting a friend:

```
bca 1000000            ← set saldo awal BCA = 1.000.000
bni 2000000            ← set saldo awal BNI = 2.000.000
blu bca 1000000        ← set saldo awal BLU BCA = 1.000.000

bca keluar 1000 makan  ← pengeluaran 1.000, keterangan "makan"
bni masuk 50000        ← pemasukan 50.000
blu bca masuk 200000   ← pemasukan 200.000 ke BLU BCA

saldo                  ← lihat semua saldo
bca saldo              ← saldo BCA saja
mutasi                 ← 10 transaksi terakhir
laporan                ← laporan bulan ini
batal                  ← batalkan transaksi terakhir
help                   ← bantuan
```

Every **1st of the month at 08:00** the bot pushes a summary of the previous
month to your chat.

## 🧱 Tech

- **Node.js 18+** (ESM)
- **grammy** — Telegram bot framework (long-polling, no public URL needed)
- **better-sqlite3** — single-file database (`data/finance.db`)
- **node-cron** — monthly report scheduler

## 🚀 Setup (local)

1. **Create the bot**
   - In Telegram, open **@BotFather** → `/newbot` → copy the **Bot Token**.
   - Open **@userinfobot** → copy your numeric **User ID**.

2. **Configure**
   ```sh
   cp .env.example .env
   ```
   Fill in `BOT_TOKEN` and `ALLOWED_USER_IDS` (your user ID).

3. **Install & test**
   ```sh
   npm install
   npm test          # runs the parser + finance tests (no token needed)
   ```

4. **Run**
   ```sh
   npm start
   ```
   Send `/start` to your bot in Telegram. Done.

## ☁️ Deploy to Oracle Cloud Always Free (recommended)

1. **Create the instance** (free): `oracle.com/cloud/free` → Compute → Create instance,
   shape **VM.Standard.A1.Flex** (ARM Ampere), Ubuntu 22.04/24.04. Save the SSH key.
2. **Open port 22** (SSH) in the VCN security list. (No 80/443 needed — long-polling is outbound.)
3. **On the server:**
   ```sh
   sudo apt update && sudo apt install -y nodejs npm git
   git clone <your-repo-url> finance-bot && cd finance-bot
   npm ci
   cp .env.example .env && nano .env   # fill BOT_TOKEN + ALLOWED_USER_IDS
   ```
4. **Keep it running** with a process manager. Simplest: `pm2`
   ```sh
   sudo npm i -g pm2
   pm2 start "npm start" --name finance-bot
   pm2 save
   pm2 startup        # follow the printed instruction to auto-start on boot
   ```
   Alternatively use systemd directly.

> **Fallback:** if Oracle won't approve, use **Render** → New → **Background Worker**
> → connect your GitHub repo, set env vars in the dashboard, build `npm ci`,
> start command `npm start`. Free, but sleeps after ~15 min idle.

## 🗃️ Backup

Your data is just `data/finance.db`. Copy it occasionally:
```sh
scp ubuntu@<server-ip>:~/finance-bot/data/finance.db ./finance-backup.db
```

## ➕ Adding more banks

Edit the `BANK_ALIASES` table in `src/parser.js`, e.g.:
```js
mybank: { key: "mybank", name: "My Bank" },
```
Restart the bot. Then `mybank 500000` works.

## 🔒 Notes

- Only users in `ALLOWED_USER_IDS` can use the bot — everyone else is ignored.
- Amounts: dots are thousand separators (`1.000`), or use `10rb` / `2jt` / `1juta`.
- "Set" replaces a bank's balance snapshot; income/expenses apply on top of the
  latest snapshot (so re-setting a balance is safe — it just creates a new baseline).
