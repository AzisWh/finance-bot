// src/report.js
// Builds the monthly finance report text.
// Covers: opening snapshot, total income, total expenses, net, per-bank breakdown,
// and current balances. Defaults to the previous month on the 1st-of-month push,
// or the current month when asked on demand with `laporan`.

import { getAllBalances, getTotalBalance, getTransactions } from "./db.js";
import { fmtRupiah, fmtNum } from "./finance.js";

const MONTH_NAMES_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

// monthIndex is 1-12. year is full (e.g. 2026).
function monthRange(year, monthIndex) {
  const mm = String(monthIndex).padStart(2, "0");
  const from = `${year}-${mm}-01`;
  // last day of month
  const lastDay = new Date(year, monthIndex, 0).getDate();
  const to = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;
  return { from, to };
}

// Summarize income/expense for a given month range.
function monthTotals(year, monthIndex) {
  const { from, to } = monthRange(year, monthIndex);
  const txs = getTransactions({ from, to }).filter((t) => t.type !== "set");
  let income = 0;
  let expense = 0;
  for (const t of txs) {
    if (t.type === "in") income += t.amount;
    else if (t.type === "out") expense += t.amount;
  }
  return { income, expense, count: txs.length };
}

// Same as monthTotals but grouped per bank.
// Returns an array of { bankKey, bankName, income, expense, net, count }
// for banks that had income/expense activity in that month (sorted by bank_id).
function monthTotalsByBank(year, monthIndex) {
  const { from, to } = monthRange(year, monthIndex);
  const txs = getTransactions({ from, to }).filter((t) => t.type !== "set");
  const byBank = new Map();
  for (const t of txs) {
    let row = byBank.get(t.bank_key);
    if (!row) {
      row = {
        bankKey: t.bank_key,
        bankName: t.bank_name,
        income: 0,
        expense: 0,
        count: 0,
      };
      byBank.set(t.bank_key, row);
    }
    if (t.type === "in") row.income += t.amount;
    else if (t.type === "out") row.expense += t.amount;
    row.count += 1;
  }
  const rows = [...byBank.values()];
  for (const r of rows) r.net = r.income - r.expense;
  return rows;
}

/**
 * Build a report string.
 * @param {object} opts
 * @param {number} [opts.year]  - defaults to previous month's year (on 1st) or current
 * @param {number} [opts.month] - 1-12
 */
export function buildReport({ year, month } = {}) {
  const now = new Date();
  const explicit = year !== undefined && month !== undefined;
  // Default: previous month (so the 1st-of-month push reports on the month that just ended).
  let y = year ?? now.getFullYear();
  let m = month ?? now.getMonth() + 1; // JS months are 0-based
  if (!explicit && now.getDate() <= 3) {
    // If we're generating near the 1st, report on the previous month.
    m = now.getMonth(); // 0-based previous month
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }

  const { income, expense, count } = monthTotals(y, m);
  const byBank = monthTotalsByBank(y, m);
  const net = income - expense;
  const balances = getAllBalances();
  const total = getTotalBalance();
  const label = `${MONTH_NAMES_ID[m - 1]} ${y}`;

  const lines = [];
  lines.push(`📊 *Laporan Keuangan*`);
  lines.push(`*${label}*`);
  lines.push("");
  lines.push(`📥 Pemasukan: ${fmtRupiah(income)}`);
  lines.push(`📤 Pengeluaran: ${fmtRupiah(expense)}`);
  lines.push(`💰 Selisih (net): ${fmtRupiah(net)}`);
  lines.push(`📝 Transaksi: ${count} catatan`);

  // Per-bank income/expense breakdown for this month.
  if (byBank.length > 0) {
    lines.push("");
    lines.push(`*Per bank (${MONTH_NAMES_ID[m - 1]}):*`);
    for (const r of byBank) {
      lines.push(
        `• ${r.bankName}: 📥 ${fmtRupiah(r.income)} | 📤 ${fmtRupiah(r.expense)} | net ${fmtRupiah(r.net)}`
      );
    }
  }

  lines.push("");
  lines.push(`*Saldo per bank (saat ini):*`);
  if (balances.length === 0) {
    lines.push(`(belum ada bank)`);
  } else {
    for (const b of balances) {
      lines.push(`• ${b.bank_name}: ${fmtRupiah(b.balance)}`);
    }
    lines.push("");
    lines.push(`*Total saldo: ${fmtRupiah(total)}*`);
  }
  return lines.join("\n");
}
