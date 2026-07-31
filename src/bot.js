// src/bot.js
// Telegram finance bot — entry point.
// Reads BOT_TOKEN and ALLOWED_USER_IDS from env, wires up parser + finance + scheduler.

import "dotenv/config";
import { Bot } from "grammy";
import { parse } from "./parser.js";
import {
  applyTransaction,
  saldoSummary,
  mutasiSummary,
  undoLast,
  clearTransactions,
} from "./finance.js";
import { buildReport } from "./report.js";
import { startScheduler } from "./scheduler.js";
import { listBanks } from "./db.js";

const BOT_TOKEN = process.env.BOT_TOKEN;
const ALLOWED_RAW = process.env.ALLOWED_USER_IDS || "";
const ALLOWED_USER_IDS = new Set(
  ALLOWED_RAW.split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number)
    .filter((n) => !Number.isNaN(n))
);

if (!BOT_TOKEN) {
  console.error("❌ BOT_TOKEN belum di-set. Buat file .env (lihat .env.example).");
  process.exit(1);
}
if (ALLOWED_USER_IDS.size === 0) {
  console.error(
    "❌ ALLOWED_USER_IDS belum di-set. Isi dengan Telegram User ID kamu (lihat .env.example)."
  );
  process.exit(1);
}

const bot = new Bot(BOT_TOKEN);

// Destination chat for the monthly push. Optional in .env; otherwise we capture it
// from the first allowed user who messages the bot.
let monthlyChatId = process.env.CHAT_ID ? Number(process.env.CHAT_ID) : null;

// Whitelist middleware: runs first. Only allowed users proceed; we also remember
// their chat id so the scheduler knows where to push the monthly report.
bot.use(async (ctx, next) => {
  const uid = ctx.from?.id;
  if (!uid || !ALLOWED_USER_IDS.has(uid)) {
    return; // silently ignore strangers
  }
  const cid = ctx.chat?.id;
  if (cid && (monthlyChatId === null || monthlyChatId === undefined)) {
    monthlyChatId = cid;
    console.log(`[bot] capturing chat id for monthly push: ${cid}`);
  }
  return next();
});

const HELP_TEXT = [
  "🤖 *Finance Bot — cara pakai*",
  "",
  "*Atur saldo awal:*",
  "`bca 1000000`  → set saldo BCA jadi 1.000.000",
  "`bni 2000000`  → set saldo BNI jadi 2.000.000",
  "`blu bca 1000000` → set saldo BLU BCA",
  "",
  "*Catat transaksi:*",
  "`bca keluar 1000 makan` → pengeluaran 1.000, keterangan: makan",
  "`bni masuk 50000` → pemasukan 50.000",
  "(angka boleh pakai titik: `1.000`, atau singkatan: `10rb`, `2jt`)",
  "",
  "*Cek info:*",
  "`saldo` → lihat saldo semua bank",
  "`bca saldo` → lihat saldo BCA saja",
  "`mutasi` → 10 transaksi terakhir",
  "`bca mutasi` → mutasi BCA saja",
  "`laporan` → laporan bulan ini",
  "`report juli 2026` → laporan bulan & tahun tertentu (semua bank)",
  "",
  "*Lain-lain:*",
  "`batal` → batalkan transaksi terakhir",
  "`bank` → daftar bank tersimpan",
  "`help` → tampilkan ini lagi",
  "",
  "📊 Setiap tanggal 1 jam 08:00 bot otomatis kirim laporan bulan sebelumnya.",
].join("\n");

async function sendLong(ctx, text) {
  // Telegram messages cap ~4096 chars; split naively if needed.
  const MAX = 3800;
  if (text.length <= MAX) {
    await ctx.reply(text, { parse_mode: "Markdown" });
    return;
  }
  for (let i = 0; i < text.length; i += MAX) {
    await ctx.reply(text.slice(i, i + MAX), { parse_mode: "Markdown" });
  }
}

bot.command("start", (ctx) => sendLong(ctx, HELP_TEXT));
bot.command("help", (ctx) => sendLong(ctx, HELP_TEXT));

bot.on("message:text", async (ctx) => {
  const text = ctx.message.text.trim();

  // Reset requires a confirmation step to avoid accidental wipes.
  if (text.toLowerCase() === "reset") {
    await ctx.reply(
      "⚠️ Ini akan menghapus SEMUA transaksi (saldo semua bank jadi 0). Ketik `reset yakin` untuk konfirmasi.",
      { parse_mode: "Markdown" }
    );
    return;
  }
  if (text.toLowerCase() === "reset yakin") {
    clearTransactions();
    await ctx.reply("🧹 Semua transaksi dihapus. Saldo semua bank jadi Rp0.");
    return;
  }

  const parsed = parse(text);

  try {
    switch (parsed?.kind) {
      case "help":
        await sendLong(ctx, HELP_TEXT);
        break;
      case "saldo":
        await sendLong(ctx, saldoSummary());
        break;
      case "saldoBank":
        await sendLong(ctx, saldoSummary(parsed.bank.key));
        break;
      case "mutasi":
        await sendLong(ctx, mutasiSummary());
        break;
      case "mutasiBank":
        await sendLong(ctx, mutasiSummary(parsed.bank.key));
        break;
      case "laporan":
        await sendLong(
          ctx,
          buildReport({ month: parsed.month, year: parsed.year })
        );
        break;
      case "undo":
        await sendLong(ctx, undoLast());
        break;
      case "listBanks": {
        const banks = listBanks();
        if (banks.length === 0) {
          await ctx.reply("Belum ada bank tersimpan. Set dengan: `bca 1000000`.", {
            parse_mode: "Markdown",
          });
        } else {
          const lines = banks.map((b) => `• ${b.name} (\`${b.key}\`)`).join("\n");
          await ctx.reply("*Bank tersimpan:*\n" + lines, { parse_mode: "Markdown" });
        }
        break;
      }
      case "tx":
        await sendLong(ctx, applyTransaction(parsed));
        break;
      case "error":
        await ctx.reply(parsed.message, { parse_mode: "Markdown" });
        break;
      default:
        await ctx.reply(
          "Hmm, aku nggak ngerti itu. Ketik `help` untuk lihat cara pakai.",
          { parse_mode: "Markdown" }
        );
    }
  } catch (err) {
    console.error("[bot] handler error:", err);
    await ctx.reply("Ada error pas ngerjain itu 😅. Coba lagi ya.");
  }
});

// Start long-polling.
bot.start({
  onStart: (info) => {
    console.log(`✅ Bot online: @${info.username}`);
    startScheduler({
      chatId: monthlyChatId,
      onReport: async (chatId, text) => {
        if (chatId) {
          await bot.api.sendMessage(chatId, text, { parse_mode: "Markdown" });
        } else {
          console.warn(
            "[scheduler] belum tahu chat id tujuan — kirim pesan apa pun ke bot dulu, atau set CHAT_ID di .env."
          );
        }
      },
      timezone: process.env.TZ,
    });
  },
});

// Graceful shutdown.
const shutdown = (sig) => {
  console.log(`\n[${sig}] shutting down...`);
  process.exit(0);
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
