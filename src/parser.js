// src/parser.js
// Turns free-text like "bca keluar 1000 makan" into a structured command.
// Supports: setting balance, income (masuk), expense (keluar), and meta commands.

// Bank aliases -> normalized key + display name.
// "blu bca" / "blu" map to blu_bca. Add more here any time.
export const BANK_ALIASES = {
  bca: { key: "bca", name: "BCA" },
  "blu bca": { key: "blu_bca", name: "BLU BCA" },
  blu: { key: "blu_bca", name: "BLU BCA" },
  bni: { key: "bni", name: "BNI" },
  bri: { key: "bri", name: "BRI" },
  mandiri: { key: "mandiri", name: "Mandiri" },
  "bank mandiri": { key: "mandiri", name: "Mandiri" },
  cimb: { key: "cimb", name: "CIMB" },
  jago: { key: "jago", name: "Jago" },
  ovo: { key: "ovo", name: "OVO" },
  gopay: { key: "gopay", name: "GoPay" },
  dana: { key: "dana", name: "DANA" },
  shopeepay: { key: "shopeepay", name: "ShopeePay" },
  sea: { key: "seabank", name: "SeaBank" },
  seabank: { key: "seabank", name: "SeaBank" },
};

// Direction keywords.
const IN_KEYWORDS = ["masuk", "in", "terima", "pendapatan", "gajian", "income"];
const OUT_KEYWORDS = ["keluar", "out", "beli", "bayar", "spend", "expense"];

// Month names (Indonesian + English) -> month number 1-12.
// Used by the `report <month> <year>` command.
const MONTH_NAMES = {
  januari: 1, january: 1,
  februari: 2, february: 2,
  maret: 3, march: 3,
  april: 4,
  mei: 5, may: 5,
  juni: 6, june: 6,
  juli: 7, july: 7,
  agustus: 8, august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  oktober: 10, october: 10, okt: 10, oct: 10,
  november: 11, nov: 11,
  desember: 12, december: 12, des: 12, dec: 12,
};

// Parse a `report`/`laporan <month> <year>` argument string.
// Returns { kind: "laporan", month, year } on success,
// or { kind: "error", message } when the month/year can't be understood.
function parseReportArgs(argStr) {
  const tokens = argStr.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // Find a recognizable month name and a 4-digit year, in any order.
  let month = null;
  let year = null;
  for (const tok of tokens) {
    if (month === null && MONTH_NAMES[tok]) month = MONTH_NAMES[tok];
    else if (year === null && /^\d{4}$/.test(tok)) year = parseInt(tok, 10);
  }
  if (month === null || year === null) {
    return {
      kind: "error",
      message: "Format: `report <bulan> <tahun>`. Contoh: `report juli 2026`.",
    };
  }
  return { kind: "laporan", month, year };
}

// Meta commands (no bank needed).
export function parseMeta(raw) {
  const text = raw.trim().toLowerCase();
  if (!text) return null;

  if (text === "/start" || text === "start") return { kind: "help" };
  if (text === "/help" || text === "help" || text === "bantuan" || text === "menu") return { kind: "help" };

  if (text === "saldo" || text === "balance" || text === "saldo semua") return { kind: "saldo" };
  if (text === "mutasi" || text === "history" || text === "riwayat") return { kind: "mutasi" };
  if (text === "laporan" || text === "report") return { kind: "laporan" };

  // `report <bulan> <tahun>` / `laporan <bulan> <tahun>` — report for any month.
  if (text.startsWith("laporan ") || text.startsWith("report ")) {
    const argStr = text.slice(text.indexOf(" ") + 1);
    if (!argStr.trim()) return { kind: "laporan" };
    return parseReportArgs(argStr);
  }
  if (text === "batal" || text === "undo" || text === "batalkan") return { kind: "undo" };
  if (text === "reset") return { kind: "reset" };
  if (text === "bank" || text === "banks" || text === "daftar bank") return { kind: "listBanks" };

  return null;
}

// Parse "<bank> saldo" / "<bank> mutasi"
function parseBankMeta(lower) {
  const trimmed = lower.trim();
  const bank = matchBank(trimmed);
  if (!bank) return null;
  const rest = trimmed.slice(bank.matched.length).trim();

  if (!rest) {
    // "bca" alone -> show that bank's balance (also acts like set if number given,
    // but no number here so treat as query)
    return { kind: "saldoBank", bank };
  }
  if (rest === "saldo" || rest === "balance") return { kind: "saldoBank", bank };
  if (rest === "mutasi" || rest === "history" || rest === "riwayat")
    return { kind: "mutasiBank", bank };
  return null;
}

// Try to match a known bank alias at the start of a string.
// Returns { key, name, matched } or null.
function matchBank(str) {
  // Try multi-word aliases first (e.g. "blu bca") before single words.
  const sortedAliases = Object.keys(BANK_ALIASES).sort(
    (a, b) => b.length - a.length
  );
  const lower = str.toLowerCase();
  for (const alias of sortedAliases) {
    // Match as a whole word/phrase.
    const re = new RegExp(`^${escapeRegExp(alias)}\\b`, "u");
    if (re.test(lower)) {
      return { ...BANK_ALIASES[alias], matched: lower.match(re)[0] };
    }
  }
  return null;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Parse an amount from a string. Handles:
//  "1000", "1.000" (ID thousand separator), "1,000" (also thousand sep),
//  "10rb"/"10rbu" = 10000, "2jt" = 2000000, "1juta" = 1000000.
function parseAmount(token) {
  if (!token) return null;
  const t = String(token).toLowerCase().trim();

  // Multipliers: jt/juta = 1.000.000, rb/rbu/ribu/k = 1.000
  let mult = 1;
  let core = t;
  const multMatch = t.match(/(juta|jt|ribu|rbu|rb|k)$/);
  if (multMatch) {
    const m = multMatch[1];
    if (m === "juta" || m === "jt") mult = 1_000_000;
    else mult = 1_000; // ribu/rbu/rb/k
    core = t.slice(0, t.length - m.length);
  }

  // Remove thousand separators (. and ,) -> keep only digits.
  const digits = core.replace(/[.,\s]/g, "");
  if (!/^\d+$/.test(digits)) return null;
  const num = parseInt(digits, 10);
  if (Number.isNaN(num)) return null;
  return num * mult;
}

/**
 * Main parser.
 * @param {string} raw - the user's message text
 * @returns {object|null} parsed command, or { kind:'unknown', input }
 */
export function parse(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  const lower = text.toLowerCase();

  // 1) Meta commands (highest priority, exact matches).
  const meta = parseMeta(lower);
  if (meta) return meta;

  // 2) Bank-prefixed meta: "bca saldo", "bni mutasi".
  const bankMeta = parseBankMeta(lower);
  if (bankMeta) return bankMeta;

  // 3) Bank-prefixed action: must start with a bank alias.
  const bank = matchBank(lower);
  if (!bank) {
    // Maybe it's a bare number or bare direction without bank.
    return { kind: "unknown", input: text };
  }

  const afterBank = text.slice(bank.matched.length).trim();
  if (!afterBank) {
    // Just "bca" -> treat as query for that bank.
    return { kind: "saldoBank", bank };
  }

  const afterLower = afterBank.toLowerCase();

  // Find direction keyword (if any).
  let type = null;
  let restForAmountAndNote = afterBank;

  // Match direction as the first word after the bank.
  const firstWord = afterLower.split(/\s+/)[0];
  if (IN_KEYWORDS.includes(firstWord)) {
    type = "in";
    restForAmountAndNote = afterBank.slice(firstWord.length).trim();
  } else if (OUT_KEYWORDS.includes(firstWord)) {
    type = "out";
    restForAmountAndNote = afterBank.slice(firstWord.length).trim();
  }

  // If no direction keyword but there's a number, it's a 'set' (balance snapshot).
  // Tokenize the remainder.
  const tokens = restForAmountAndNote.split(/\s+/).filter(Boolean);

  // Find the first token that parses as an amount.
  let amount = null;
  let amountIndex = -1;
  for (let i = 0; i < tokens.length; i++) {
    const a = parseAmount(tokens[i]);
    if (a !== null) {
      amount = a;
      amountIndex = i;
      break;
    }
  }

  if (amount === null) {
    // Bank + direction but no amount -> error.
    if (type) return { kind: "error", message: "Nominalnya berapa? Contoh: `bca keluar 1000 makan`.", bank };
    return { kind: "unknown", input: text };
  }

  // Everything after the amount is the note.
  const note = tokens.slice(amountIndex + 1).join(" ").trim();

  if (!type) type = "set";

  return { kind: "tx", bank, type, amount, note };
}
