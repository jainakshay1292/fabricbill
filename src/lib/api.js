// ─────────────────────────────────────────────────────────────
// src/lib/api.js
// All DB calls go through /api proxy — Supabase key never
// exposed in the browser.
//
// Session token is stored in memory (set after login via
// setSessionToken) and attached to every mutating request.
// ─────────────────────────────────────────────────────────────

// ── Session token (in-memory, not localStorage) ───────────
// Set by App.js after a successful login. Cleared on logout.
let _sessionToken = null;

export function setSessionToken(token) {
  _sessionToken = token;
}

export function clearSessionToken() {
  _sessionToken = null;
}

// ── Core fetch wrapper ────────────────────────────────────
const call = async (body) => {
  // Attach session token to every request that needs it.
  // The server ignores it for public actions (login, get, getAll).
  const payload = _sessionToken
    ? { ...body, token: _sessionToken }
    : body;

  const r = await fetch("/api/db", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(payload),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || "Request failed");
  return data;
};

// ── Auth ──────────────────────────────────────────────────────
export const loginWithPin = (shopCode, role, pin) =>
  call({ action: "login", shopCode, role, pin });

// ── Settings ──────────────────────────────────────────────────
export const getSettings = (shopCode) =>
  call({ action: "get", shopCode, table: "settings", id: "main" });

export const saveSettings = (shopCode, data) =>
  call({ action: "upsert", shopCode, table: "settings", id: "main", data });

// ── Transactions ──────────────────────────────────────────────
export const getTransactions = (shopCode) =>
  call({ action: "getAll", shopCode, table: "transactions" });

export const insertTransaction = (shopCode, txn) =>
  call({ action: "insert", shopCode, table: "transactions", data: txn });

export const updateTransaction = (shopCode, txn) =>
  call({ action: "upsert", shopCode, table: "transactions", id: txn.id, data: txn });

export const validateInvoiceEdit = (shopCode, invoiceId) =>
  call({ action: "validateEdit", shopCode, id: invoiceId });

// ── Customers ─────────────────────────────────────────────────
export const getCustomers = (shopCode) =>
  call({ action: "getAll", shopCode, table: "customers" });

export const upsertCustomer = (shopCode, customer) =>
  call({ action: "upsert", shopCode, table: "customers", id: customer.id, data: customer });

// ── Products ──────────────────────────────────────────────────
export const getProducts = (shopCode) =>
  call({ action: "getAll", shopCode, table: "products" });

export const insertProduct = (shopCode, prod) =>
  call({ action: "insert", shopCode, table: "products", data: prod });

export const updateProduct = (shopCode, prod) =>
  call({ action: "upsert", shopCode, table: "products", id: prod.id, data: prod });

export const deleteProduct = (shopCode, id) =>
  call({ action: "delete", shopCode, table: "products", id });

// ── Invoice sequence ──────────────────────────────────────────
export const getNextInvoiceNo = async (shopCode) => {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const s = m >= 3 ? y : y - 1;
  const fy = `${s}-${String(s + 1).slice(2)}`;
  const { invoiceNo } = await call({ action: "nextInvoice", shopCode, query: fy });
  return invoiceNo;
};

// Combines getNextInvoiceNo + insertTransaction into ONE server round trip
// This cuts invoice save time from ~4s to ~1s
// bookSeq (optional): bill-book number from a scanned bill — used AS the
// invoice number. Server refuses (409) if that number already exists.
export const saveInvoice = async (shopCode, txnData, bookSeq = null) => {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const s = m >= 3 ? y : y - 1;
  const fy = `${s}-${String(s + 1).slice(2)}`;
  const payload = { action: "saveInvoice", shopCode, query: fy, data: txnData };
  if (bookSeq != null) payload.bookSeq = bookSeq;
  const r = await fetch("/api/db", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify(_sessionToken ? { ...payload, token: _sessionToken } : payload),
  });
  const out = await r.json();
  if (!r.ok) throw new Error(out.error || "Request failed");
  return out.invoiceNo;
};

// ── Settlements ───────────────────────────────────────────────
export const getSettlements = (shopCode) =>
  call({ action: "getAll", shopCode, table: "settlements" });

export const insertSettlement = (shopCode, settlement) =>
  call({ action: "insert", shopCode, table: "settlements", data: settlement });

export const getNextVoucherNo = async (shopCode) => {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth();
  const s = m >= 3 ? y : y - 1;
  const fy = `${s}-${String(s + 1).slice(2)}`;
  const { voucherNo } = await call({ action: "nextVoucher", shopCode, query: fy });
  return voucherNo;
};

// ── Shop registration — single public call, no token needed ──
export const registerShop = async (shopCode, settings) => {
  await call({ action: "register", shopCode, data: settings });
};

// ── PIN hashing (client-side, for registration only) ──────────
export const hashPin = async (pin) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pin));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
};

// ── PDF upload ────────────────────────────────────────────────
export async function uploadPDF(base64, filename) {
  const res = await fetch("/api/uploadPDF", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ base64, filename }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || "PDF upload failed");
  }
  const data = await res.json();
  return data.url;
}

// ── Journal Entries (manual cash book entries) ────────────────
export const getJournalEntries = (shopCode) =>
  call({ action: "getAll", shopCode, table: "journal_entries" });

export const insertJournalEntry = (shopCode, entry) =>
  call({ action: "insert", shopCode, table: "journal_entries", data: entry });

export const deleteJournalEntry = (shopCode, id) =>
  call({ action: "delete", shopCode, table: "journal_entries", id });

// ── WhatsApp ──────────────────────────────────────────────────
export async function sendWhatsApp(phone, templateName, variables, mediaUrl = "", mediaFilename = "") {
  if (!phone || phone.length !== 10) {
    throw new Error("Invalid phone number — must be 10 digits");
  }
  const res = await fetch("/api/sendWhatsApp", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ phone, templateName, variables, mediaUrl, mediaFilename }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || "WhatsApp send failed");
  }
  return res.json();
}

// ── Scanned bill drafts ───────────────────────────────────────
export const getDrafts = (shopCode) =>
  call({ action: "getAll", shopCode, table: "drafts" });

export const insertDraft = (shopCode, draft) =>
  call({ action: "insert", shopCode, table: "drafts", data: draft });

export const deleteDraft = (shopCode, id) =>
  call({ action: "delete", shopCode, table: "drafts", id });

// Sends a bill photo to /api/scanBill (Gemini) and returns extracted fields
export async function scanBill(shopCode, image, mimeType, productNames) {
  const res = await fetch("/api/scanBill", {
    method:  "POST",
    headers: { "Content-Type": "application/json" },
    body:    JSON.stringify({ shopCode, token: _sessionToken, image, mimeType, productNames }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Scan failed");
  return data;
}
