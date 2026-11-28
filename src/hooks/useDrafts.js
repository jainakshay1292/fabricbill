// ─────────────────────────────────────────────
// hooks/useDrafts.js
// Scanned-bill drafts: photo → Gemini → draft row.
// Drafts are NOT invoices — no invoice number, not in
// reports. They become invoices only via Confirm Payment.
// ─────────────────────────────────────────────

import { useState, useEffect, useMemo } from "react";
import { getDrafts, insertDraft, deleteDraft, scanBill } from "../lib/api";
import { compressImage } from "../utils/image";
import { genId, getFinYear } from "../utils/misc";

export function useDrafts({ shopCode, role, products, transactions }) {
  const [drafts, setDrafts]     = useState([]);
  const [scanning, setScanning] = useState(""); // progress text, "" when idle

  useEffect(() => {
    if (!shopCode || !role) return;
    getDrafts(shopCode).then((d) => setDrafts(d || [])).catch(() => {});
  }, [shopCode, role]);

  // Item vocabulary for the AI: product master first, then most-used bill item names
  const vocab = useMemo(() => {
    const counts = {};
    transactions.forEach((t) => (t.items || []).forEach((i) => {
      if (i.name) counts[i.name] = (counts[i.name] || 0) + 1;
    }));
    const fromTxns = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    const all = [...products.map((p) => p.name), ...fromTxns];
    const seen = new Set();
    return all.filter((n) => {
      const k = n.trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, 40);
  }, [products, transactions]);

  // Next app invoice number in the current FY (for the book-number check display)
  const nextSeq = useMemo(() => {
    const fy = getFinYear();
    const max = transactions.reduce((m, t) => {
      const [tfy, n] = String(t.invoiceNo || "").split("/");
      return tfy === fy && /^\d+$/.test(n || "") ? Math.max(m, parseInt(n, 10)) : m;
    }, 0);
    return max + 1;
  }, [transactions]);

  const matchName = (name) => {
    const n = (name || "").trim().toLowerCase();
    if (!n) return "";
    return vocab.find((v) => v.toLowerCase() === n)
        || vocab.find((v) => v.toLowerCase().startsWith(n) || n.startsWith(v.toLowerCase()))
        || name.trim();
  };

  const scanFiles = async (files) => {
    const list = Array.from(files || []);
    for (let i = 0; i < list.length; i++) {
      setScanning(list.length > 1 ? `Reading bill ${i + 1} of ${list.length}…` : "Reading bill…");
      try {
        const { base64, mimeType } = await compressImage(list[i]);
        const r = await scanBill(shopCode, base64, mimeType, vocab);

        const today = new Date().toISOString().slice(0, 10);
        const date  = /^\d{4}-\d{2}-\d{2}$/.test(r.date || "") && r.date <= today ? r.date : null;

        const draft = {
          id:           genId(),
          createdAt:    new Date().toISOString(),
          createdBy:    role,
          photo:        base64,
          bookNo:       String(r.bookNo || "").replace(/\D/g, "") || null,
          date,
          buyerName:    r.buyerName || "",
          items:        (r.items || []).map((it) => ({
                          name:   matchName(it.name),
                          qty:    it.qty ?? null,
                          rate:   it.rate ?? null,
                          amount: Number(it.amount) || 0,
                        })),
          writtenTotal: r.writtenTotal ?? null,
          netCollected: r.netCollected ?? null,
          upi:          !!r.upi,
          upiAmount:    r.upiAmount ?? null,
          confidence:   r.confidence || "low",
          notes:        r.notes || "",
        };
        await insertDraft(shopCode, draft);
        setDrafts((p) => [draft, ...p]);
      } catch (e) {
        alert(`Bill ${i + 1}: ${e.message}`);
      }
    }
    setScanning("");
  };

  const removeDraft = async (id) => {
    try {
      await deleteDraft(shopCode, id);
      setDrafts((p) => p.filter((d) => d.id !== id));
    } catch (e) {
      alert("Delete failed: " + e.message);
    }
  };

  // Book numbers already used as invoice numbers this FY (duplicate warning)
  const usedNos = useMemo(() => {
    const fy = getFinYear();
    return new Set(transactions
      .map((t) => String(t.invoiceNo || "").split("/"))
      .filter(([tfy, n]) => tfy === fy && /^\d+$/.test(n || ""))
      .map(([, n]) => parseInt(n, 10)));
  }, [transactions]);

  return { drafts, scanning, scanFiles, removeDraft, nextSeq, usedNos };
}
