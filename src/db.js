// src/db.js
// SQLite layer using better-sqlite3 (synchronous, fast, simple).
// One DB file holds: banks + transactions. A view tracks running balances.

import Database from "better-sqlite3";
import fs from "fs";
import { fileURLToPath } from "url";
import path from "path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Tests point us at a temp file via FINBOT_TEST_DB so they never touch real data.
const DB_PATH = process.env.FINBOT_TEST_DB
  ? path.resolve(process.env.FINBOT_TEST_DB)
  : path.resolve(process.env.DB_PATH || path.join(__dirname, "..", "data", "finance.db"));

let db;

export function getDb() {
  if (!db) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL"); // safer concurrent access, faster writes
    initSchema(db);
  }
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS banks (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      key        TEXT    UNIQUE NOT NULL,   -- normalized key, e.g. "bca", "blu_bca"
      name       TEXT    NOT NULL,          -- display name, e.g. "BCA", "BLU BCA"
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      bank_id    INTEGER NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
      type       TEXT    NOT NULL CHECK (type IN ('set','in','out')),
      amount     INTEGER NOT NULL CHECK (amount >= 0),
      note       TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_tx_created ON transactions(created_at);
    CREATE INDEX IF NOT EXISTS idx_tx_bank ON transactions(bank_id);

    -- Running balance per bank: 'set' replaces balance (absolute), 'in' adds, 'out' subtracts.
    -- We take the latest 'set' snapshot (by id, which is monotonic — avoids the
    -- 1-second resolution problem of created_at when many txs land in the same
    -- second), then add all 'in'/'out' rows whose id is greater than that set.
    DROP VIEW IF EXISTS bank_balances;
    CREATE VIEW bank_balances AS
      SELECT
        b.id AS bank_id,
        b.key AS bank_key,
        b.name AS bank_name,
        COALESCE((
          SELECT t0.amount
          FROM transactions t0
          WHERE t0.bank_id = b.id AND t0.type = 'set'
          ORDER BY t0.id DESC LIMIT 1
        ), 0)
        +
        COALESCE((
          SELECT SUM(CASE WHEN t.type = 'in' THEN t.amount WHEN t.type = 'out' THEN -t.amount ELSE 0 END)
          FROM transactions t
          WHERE t.bank_id = b.id
            AND t.type IN ('in','out')
            AND t.id > COALESCE((
              SELECT t1.id
              FROM transactions t1
              WHERE t1.bank_id = b.id AND t1.type = 'set'
              ORDER BY t1.id DESC LIMIT 1
            ), 0)
        ), 0) AS balance
      FROM banks b;
  `);
}

// --- Banks --------------------------------------------------------------

export function upsertBank(key, name) {
  const d = getDb();
  d.prepare(
    "INSERT INTO banks (key, name) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET name=excluded.name"
  ).run(key, name);
  return getBank(key);
}

export function getBank(key) {
  return getDb().prepare("SELECT * FROM banks WHERE key = ?").get(key);
}

export function listBanks() {
  return getDb().prepare("SELECT * FROM banks ORDER BY id").all();
}

// --- Transactions -------------------------------------------------------

// Record a transaction. For 'set' we store the absolute balance snapshot.
export function addTransaction(bankId, type, amount, note = "") {
  getDb()
    .prepare(
      "INSERT INTO transactions (bank_id, type, amount, note) VALUES (?, ?, ?, ?)"
    )
    .run(bankId, type, amount, note);
}

// Delete the most recent transaction for a bank (used by 'batal'/undo).
// Returns the deleted row, or undefined if nothing to delete.
export function deleteLatestTransaction(bankId) {
  const d = getDb();
  const row = d
    .prepare(
      "SELECT * FROM transactions WHERE bank_id = ? ORDER BY id DESC LIMIT 1"
    )
    .get(bankId);
  if (row) {
    d.prepare("DELETE FROM transactions WHERE id = ?").run(row.id);
  }
  return row;
}

// --- Balances & queries -------------------------------------------------

export function getBalance(bankKey) {
  return getDb()
    .prepare("SELECT * FROM bank_balances WHERE bank_key = ?")
    .get(bankKey);
}

export function getAllBalances() {
  return getDb()
    .prepare("SELECT * FROM bank_balances ORDER BY bank_id")
    .all();
}

export function getTotalBalance() {
  const row = getDb().prepare("SELECT COALESCE(SUM(balance),0) AS total FROM bank_balances").get();
  return row.total;
}

// Transactions for a bank, optionally within a date range (inclusive, YYYY-MM-DD).
export function getTransactions({ bankKey = null, from = null, to = null, limit = null } = {}) {
  const d = getDb();
  let sql =
    "SELECT t.*, b.key AS bank_key, b.name AS bank_name FROM transactions t JOIN banks b ON b.id = t.bank_id WHERE 1=1";
  const params = [];
  if (bankKey) {
    sql += " AND b.key = ?";
    params.push(bankKey);
  }
  if (from) {
    sql += " AND date(t.created_at) >= date(?)";
    params.push(from);
  }
  if (to) {
    sql += " AND date(t.created_at) <= date(?)";
    params.push(to);
  }
  sql += " ORDER BY t.created_at DESC, t.id DESC";
  if (limit) {
    sql += " LIMIT ?";
    params.push(limit);
  }
  return d.prepare(sql).all(...params);
}
