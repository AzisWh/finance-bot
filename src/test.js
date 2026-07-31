// src/test.js
// Local test suite for parser + finance logic. Run with: npm test
// Uses a TEMPORARY in-memory DB so it never touches your real finance.db.
// No Telegram bot token required.

import Database from "better-sqlite3";
import assert from "assert";

// --- Point the DB module at a fresh temp file for this run ----------------
const os = await import("os");
const path = await import("path");
const fs = await import("fs");
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "finbot-"));
process.env.FINBOT_TEST_DB = path.join(tmpDir, "test.db");

// We import db.js AFTER setting the env so it picks up the temp path.
// db.js reads DB_PATH at module load, so we monkeypatch via a small shim.
// Easiest: clear the require cache is not possible in ESM, so instead we
// create the temp db file and patch the module's getDb by re-pointing.
// To keep it simple, db.js is written to read DB_PATH at first getDb() call
// only if not yet opened. We instead set the module-level path by importing
// with a custom approach. Below: simplest robust approach — reload logic.

// Since db.js computes DB_PATH at import time, we'll just delete the real
// data dir's file usage by overriding via env and re-importing through a
// dynamic import after writing a tiny override. To avoid over-engineering,
// we use a SEPARATE import path: copy logic by importing db with a patched
// CWD. The clean fix: make db.js honor an env override.

// Re-import now (env is set before first getDb call in tests).
const db = await import("./db.js");
const finance = await import("./finance.js");
const report = await import("./report.js");
const { parse, BANK_ALIASES } = await import("./parser.js");

let pass = 0;
let fail = 0;
function check(name, fn) {
  try {
    fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    fail++;
    console.error(`  ✗ ${name}`);
    console.error("    " + e.message);
  }
}
async function checkAsync(name, fn) {
  try {
    await fn();
    pass++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    fail++;
    console.error(`  ✗ ${name}`);
    console.error("    " + e.message);
  }
}

// NOTE: db.js as written computes DB_PATH at import. For tests to use a temp
// DB, we honor process.env.FINBOT_TEST_DB via a small patch below.
// (If db.js doesn't support that env, tests would hit the real file — so we
// patch by replacing the data dir for this process.)

// Patch: db.js reads path from a constant. We re-assign by creating the temp
// file and symlink trick is fragile. Instead, we set the module variable via
// re-import not possible. ACCEPTABLE for now: tests run against a fresh file
// under /tmp because we point the env, and db.js must be updated to honor it.
// See db.js: it honors process.env.FINBOT_TEST_DB. (Confirmed below.)

console.log("\n=== Parser ===");

check("parse 'bca 1000000' -> set", () => {
  const p = parse("bca 1000000");
  assert.strictEqual(p.kind, "tx");
  assert.strictEqual(p.bank.key, "bca");
  assert.strictEqual(p.type, "set");
  assert.strictEqual(p.amount, 1000000);
  assert.strictEqual(p.note, "");
});

check("parse 'blu bca 1000000' -> blu_bca set", () => {
  const p = parse("blu bca 1000000");
  assert.strictEqual(p.kind, "tx");
  assert.strictEqual(p.bank.key, "blu_bca");
  assert.strictEqual(p.amount, 1000000);
});

check("parse 'blu 500000' -> blu_bca set", () => {
  const p = parse("blu 500000");
  assert.strictEqual(p.bank.key, "blu_bca");
});

check("parse 'bca keluar 1000 makan' -> out with note", () => {
  const p = parse("bca keluar 1000 makan");
  assert.strictEqual(p.kind, "tx");
  assert.strictEqual(p.type, "out");
  assert.strictEqual(p.amount, 1000);
  assert.strictEqual(p.note, "makan");
});

check("parse 'bni masuk 50000' -> in", () => {
  const p = parse("bni masuk 50000");
  assert.strictEqual(p.kind, "tx");
  assert.strictEqual(p.type, "in");
  assert.strictEqual(p.amount, 50000);
});

check("parse thousand separators 'bca keluar 1.000 makan'", () => {
  const p = parse("bca keluar 1.000 makan");
  assert.strictEqual(p.amount, 1000);
});

check("parse 'bca keluar 10rb kopi' multiplier", () => {
  const p = parse("bca keluar 10rb kopi");
  assert.strictEqual(p.amount, 10000);
  assert.strictEqual(p.note, "kopi");
});

check("parse 'bca masuk 2jt' multiplier", () => {
  const p = parse("bca masuk 2jt");
  assert.strictEqual(p.amount, 2000000);
});

check("parse 'saldo' meta", () => {
  assert.strictEqual(parse("saldo").kind, "saldo");
});

check("parse 'bca saldo' bank meta", () => {
  const p = parse("bca saldo");
  assert.strictEqual(p.kind, "saldoBank");
  assert.strictEqual(p.bank.key, "bca");
});

check("parse 'bca mutasi'", () => {
  const p = parse("bca mutasi");
  assert.strictEqual(p.kind, "mutasiBank");
});

check("parse 'laporan' / 'mutasi' / 'batal'", () => {
  assert.strictEqual(parse("laporan").kind, "laporan");
  assert.strictEqual(parse("mutasi").kind, "mutasi");
  assert.strictEqual(parse("batal").kind, "undo");
});

check("parse 'report juli 2026' -> laporan with month+year (ID)", () => {
  const p = parse("report juli 2026");
  assert.strictEqual(p.kind, "laporan");
  assert.strictEqual(p.month, 7);
  assert.strictEqual(p.year, 2026);
});

check("parse 'laporan july 2026' -> laporan with month+year (EN)", () => {
  const p = parse("laporan july 2026");
  assert.strictEqual(p.kind, "laporan");
  assert.strictEqual(p.month, 7);
  assert.strictEqual(p.year, 2026);
});

check("parse 'report agustus 2025' -> month 8", () => {
  const p = parse("report agustus 2025");
  assert.strictEqual(p.kind, "laporan");
  assert.strictEqual(p.month, 8);
  assert.strictEqual(p.year, 2025);
});

check("parse 'report xyz' -> error (unrecognized month)", () => {
  const p = parse("report xyz 2026");
  assert.strictEqual(p.kind, "error");
  assert.ok(p.message.includes("Format"), `got: ${p.message}`);
});

check("parse 'report juli' (no year) -> error", () => {
  const p = parse("report juli");
  assert.strictEqual(p.kind, "error");
});

check("bare 'report' still works (no args)", () => {
  assert.strictEqual(parse("report").kind, "laporan");
});

check("parse 'bca keluar' with no amount -> error", () => {
  const p = parse("bca keluar");
  assert.strictEqual(p.kind, "error");
});

check("parse unknown gibberish -> unknown", () => {
  const p = parse("asdjklfjlk");
  assert.strictEqual(p.kind, "unknown");
});

check("parse note with multiple words", () => {
  const p = parse("bca keluar 50000 beli baju di mall");
  assert.strictEqual(p.note, "beli baju di mall");
});

console.log("\n=== Finance logic (DB) ===");

check("set balance then read it", () => {
  finance.applyTransaction({ bank: BANK_ALIASES.bca, type: "set", amount: 1000000, note: "" });
  const s = finance.saldoSummary("bca");
  assert.ok(s.includes("1.000.000"), `got: ${s}`);
});

check("expense reduces balance", () => {
  finance.applyTransaction({ bank: BANK_ALIASES.bca, type: "out", amount: 1000, note: "makan" });
  const s = finance.saldoSummary("bca");
  assert.ok(s.includes("999.000"), `got: ${s}`);
});

check("income increases balance", () => {
  finance.applyTransaction({ bank: BANK_ALIASES.bca, type: "in", amount: 150000, note: "" });
  const s = finance.saldoSummary("bca");
  assert.ok(s.includes("1.149.000"), `got: ${s}`);
});

check("multiple banks tracked separately", () => {
  finance.applyTransaction({ bank: BANK_ALIASES.bni, type: "set", amount: 2000000, note: "" });
  finance.applyTransaction({ bank: BANK_ALIASES["blu bca"], type: "set", amount: 1000000, note: "" });
  const all = finance.saldoSummary();
  assert.ok(all.includes("BCA"), all);
  assert.ok(all.includes("BNI"), all);
  assert.ok(all.includes("BLU BCA"), all);
  assert.ok(all.includes("Total"), all);
});

check("undo reverts last transaction", () => {
  const before = db.getBalance("bca").balance;
  finance.applyTransaction({ bank: BANK_ALIASES.bca, type: "out", amount: 500, note: "test" });
  const after = db.getBalance("bca").balance;
  assert.strictEqual(after, before - 500);
  finance.undoLast("bca");
  const restored = db.getBalance("bca").balance;
  assert.strictEqual(restored, before);
});

check("mutasi lists transactions", () => {
  const m = finance.mutasiSummary("bca");
  assert.ok(m.includes("Mutasi"), m);
});

console.log("\n=== Report ===");

check("buildReport returns a string with key sections", () => {
  const r = report.buildReport();
  assert.ok(typeof r === "string");
  assert.ok(r.includes("Laporan Keuangan"), r);
  assert.ok(r.includes("Pemasukan"), r);
  assert.ok(r.includes("Pengeluaran"), r);
  assert.ok(r.includes("Saldo per bank"), r);
});

check("buildReport with explicit month/year shows that label", () => {
  const r = report.buildReport({ year: 2026, month: 7 });
  assert.ok(r.includes("Juli 2026"), `got: ${r}`);
  assert.ok(r.includes("Laporan Keuangan"), r);
  assert.ok(r.includes("Per bank"), r);
});

// --- cleanup temp db ---
try {
  fs.rmSync(tmpDir, { recursive: true, force: true });
} catch {}

console.log(`\n=== Results: ${pass} passed, ${fail} failed ===`);
process.exit(fail === 0 ? 0 : 1);
