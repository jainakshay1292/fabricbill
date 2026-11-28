// ─────────────────────────────────────────────────────────────
// /api/scanBill.js — Vercel Serverless Function
// Reads a photo of a handwritten bill-book invoice with Gemini
// and returns structured fields for a DRAFT invoice.
// GST is NOT read from the photo — the app recalculates it.
//
// Env vars (Vercel → Settings → Environment Variables):
//   GEMINI_API_KEY  — free key from https://aistudio.google.com/apikey
//   GEMINI_MODEL    — optional, defaults to gemini-flash-latest (auto-updating alias)
// ─────────────────────────────────────────────────────────────

import { verifyToken } from "./db.js";

export const config = { maxDuration: 60 };

const GEMINI_KEY = process.env.GEMINI_API_KEY;
const MODEL      = process.env.GEMINI_MODEL || "gemini-flash-latest";
// Free tier often answers 503 "high demand" — retry, then fall back to the lite model
const MODELS     = [MODEL, MODEL, "gemini-flash-lite-latest"];
const MAX_B64    = 4 * 1024 * 1024; // Vercel body limit is 4.5 MB

const SCHEMA = {
  type: "OBJECT",
  properties: {
    bookNo:       { type: "STRING", nullable: true, description: "Pre-printed invoice number, digits only" },
    date:         { type: "STRING", nullable: true, description: "Bill date as YYYY-MM-DD" },
    buyerName:    { type: "STRING", nullable: true },
    items: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          name:   { type: "STRING" },
          qty:    { type: "NUMBER", nullable: true },
          rate:   { type: "NUMBER", nullable: true },
          amount: { type: "NUMBER" },
        },
        required: ["name", "amount"],
      },
    },
    writtenTotal: { type: "NUMBER", nullable: true, description: "Total written under the Amount column" },
    netCollected: { type: "NUMBER", nullable: true, description: "Final round amount the customer paid" },
    upi:          { type: "BOOLEAN", description: "True if a PP / PD mark is present" },
    upiAmount:    { type: "NUMBER", nullable: true, description: "Amount written next to PP/PD; null if mark has no number" },
    confidence:   { type: "STRING", enum: ["high", "medium", "low"] },
    notes:        { type: "STRING", nullable: true, description: "Anything unclear, in one short line" },
  },
  required: ["items", "upi", "confidence"],
};

const buildPrompt = (productNames) => `
You are reading a photo of ONE handwritten GST invoice from an Indian saree / fabric shop's carbon bill book.

Layout: printed header (shop name, GSTIN), printed Invoice No. (bookNo), Date, Buyer's Name,
a table with Particulars | HSN | Qnty | Rate | Amount, then Less Discount, Taxable Value, CGST, SGST, Net Value.

Rules:
- Particulars are fast scribbles. Map each to the closest name from this list of the shop's items:
  ${productNames.length ? productNames.join(", ") : "Saree, Saya, Suit, Poplin, Frock, Blanket"}
  A loop/squiggle starting with "S" is usually "Saree". "Pop" = Poplin. Use the list spelling exactly.
- Amounts often end with a stroke like "L", "/-" or "2" tail meaning rupees — drop it ("573L" = 573, "825L" = 825).
- A lone "|" or "/" in a column is a ditto/blank mark, not a number.
- If Qnty and Rate are written, amount = qty × rate (e.g. 9.00 × 80 = 720). Otherwise leave qty and rate null.
- writtenTotal = the total written under the Amount column (below a line), if any.
- netCollected = the round figure actually paid: the Net Value, or a circled number in "Amount in words",
  or the number near "Authorised Signatory". Prefer a round number (e.g. 1120 over 1120.01).
- IGNORE Taxable Value, CGST, SGST and their rates completely.
- "PP" or "PD" marks mean paid by UPI. Set upi=true and upiAmount to the number written next to it
  (e.g. "2200 PD" → 2200). If the mark has no number, upiAmount = null.
- buyerName only if a person's name is clearly written; do not treat PP/PD or item names as a name.
- Dates are DD/MM/YY; YY means 20YY.
- Never invent items. If unreadable, give your best guess and say so in notes with confidence "low".
`.trim();

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!GEMINI_KEY) return res.status(500).json({ error: "GEMINI_API_KEY not configured" });

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  } catch {
    return res.status(400).json({ error: "Invalid JSON" });
  }

  const { shopCode, token, image, mimeType, productNames } = body || {};
  if (!shopCode || !/^[A-Z0-9]{4,20}$/.test(shopCode)) return res.status(400).json({ error: "Invalid shop code" });

  try {
    await verifyToken(token, shopCode);
  } catch (e) {
    return res.status(401).json({ error: "Unauthorised: " + e.message });
  }

  if (!image || typeof image !== "string" || image.length > MAX_B64)
    return res.status(400).json({ error: "Image missing or too large" });
  if (!/^image\/(jpeg|png|webp)$/.test(mimeType || ""))
    return res.status(400).json({ error: "Unsupported image type" });

  const names = Array.isArray(productNames)
    ? productNames.filter((n) => typeof n === "string").map((n) => n.slice(0, 60)).slice(0, 60)
    : [];

  try {
    const reqBody = JSON.stringify({
      contents: [{
        parts: [
          { text: buildPrompt(names) },
          { inline_data: { mime_type: mimeType, data: image } },
        ],
      }],
      generationConfig: {
        temperature:      0,
        responseMimeType: "application/json",
        responseSchema:   SCHEMA,
      },
    });

    let r;
    for (let i = 0; i < MODELS.length; i++) {
      if (i > 0) await new Promise((ok) => setTimeout(ok, 1500));
      r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${MODELS[i]}:generateContent`,
        { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": GEMINI_KEY }, body: reqBody }
      );
      if (r.status !== 503 && r.status !== 500) break;
    }

    if (r.status === 429) return res.status(429).json({ error: "Free scan limit reached. Try again in a few minutes." });
    if (r.status === 503) return res.status(503).json({ error: "Google AI is busy right now. Try again in a minute." });
    const out = await r.json();
    if (!r.ok) {
      console.error("Gemini error:", out);
      return res.status(502).json({ error: out?.error?.message || "Scan failed" });
    }

    const text = out?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return res.status(502).json({ error: "Could not read the bill. Try a clearer photo." });

    return res.status(200).json(JSON.parse(text));
  } catch (err) {
    console.error("scanBill error:", err);
    return res.status(500).json({ error: "Scan failed" });
  }
}
