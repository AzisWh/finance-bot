// src/finance.js
// Business logic: apply a parsed command to the DB and return a reply string.

import {
  upsertBank,
  getBank,
  listBanks,
  addTransaction,
  deleteLatestTransaction,
  getBalance,
  getAllBalances,
  getTotalBalance,
  getTransactions,
  getDb,
} from "./db.js";

// Format a number as Indonesian rupiah with thousand separators.
export function fmtRupiah(n) {
  const neg = n < 0;
  const grouped = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (neg ? "-Rp" : "Rp") + grouped;
}

// Short dotted number with sign, e.g. -1.000
export function fmtNum(n) {
  const neg = n < 0;
  const grouped = Math.abs(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (neg ? "-" : "") + grouped;
}

function ensureBank(bankAlias) {
  return upsertBank(bankAlias.key, bankAlias.name);
}

// Apply a parsed transaction command and return the reply text.
export function applyTransaction({ bank, type, amount, note }) {
  const b = ensureBank(bank);
  addTransaction(b.id, type, amount, note);
  const bal = getBalance(b.key);
  const verb =
    type === "in" ? "Dana masuk" : type === "out" ? "Pengeluaran" : "Saldo diset";
  const sign = type === "in" ? "+" : type === "out" ? "-" : "=";
  return (
    `✅ ${verb}\n` +
    `${b.name}: ${fmtRupiah(bal.balance)}\n` +
    `(${sign}${fmtNum(amount)}${note ? " • " + note : ""})`
  );
}

// Build a one-bank or all-bank saldo summary.
export function saldoSummary(bankKey = null) {
  if (bankKey) {
    const b = getBank(bankKey);
    if (!b)
      return `Belum ada bank itu. Set dulu, contoh: \`${bankKey} 1000000\`.`;
    const bal = getBalance(bankKey);
    if (!bal) return `${b.name}: Rp0`;
    return `${b.name}: ${fmtRupiah(bal.balance)}`;
  }
  const rows = getAllBalances();
  if (rows.length === 0) return `Belum ada bank. Mulai dengan: \`bca 1000000\`.`;
  const lines = rows.map((r) => `${r.bank_name}: ${fmtRupiah(r.balance)}`);
  const total = getTotalBalance();
  lines.push("");
  lines.push(`*Total: ${fmtRupiah(total)}*`);
  return lines.join("\n");
}

// Build a recent-history (mutasi) summary.
export function mutasiSummary(bankKey = null, limit = 10) {
  const txs = getTransactions({ bankKey, limit });
  if (txs.length === 0)
    return `Belum ada transaksi${bankKey ? " untuk bank itu" : ""}.`;
  const lines = txs.map((t) => {
    const date = t.created_at.slice(0, 16).replace("T", " ");
    const symbol = t.type === "in" ? "+" : t.type === "out" ? "-" : "=";
    const verb = t.type === "in" ? "masuk" : t.type === "out" ? "keluar" : "set";
    return `${date}  ${t.bank_name} ${symbol}${fmtNum(t.amount)}  [${verb}]${
      t.note ? " " + t.note : ""
    }`;
  });
  return ["*Mutasi terbaru:*", ...lines].join("\n");
}

// Undo last transaction (optionally scoped to one bank).
export function undoLast(bankKey = null) {
  const banks = bankKey ? [getBank(bankKey)].filter(Boolean) : listBanks();
  if (banks.length === 0) return `Belum ada transaksi untuk dibatalkan.`;
  let deleted = null;
  for (const b of banks) {
    const row = deleteLatestTransaction(b.id);
    if (row) {
      deleted = { ...row, bankName: b.name };
      break; // one undo per command
    }
  }
  if (!deleted) return `Tidak ada transaksi untuk dibatalkan.`;
  const verb =
    deleted.type === "in"
      ? "masuk"
      : deleted.type === "out"
      ? "keluar"
      : "set saldo";
  return `↩️ Dibatalkan: ${deleted.bankName} ${verb} ${fmtRupiah(deleted.amount)}${
    deleted.note ? " • " + deleted.note : ""
  }.`;
}

// Wipe all transactions (keeps bank list). Destructive — call only after confirmation.
export function clearTransactions() {
  getDb().exec("DELETE FROM transactions;");
}
