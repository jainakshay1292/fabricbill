// ─────────────────────────────────────────────
// components/ScanDrafts.jsx
// Top of Billing tab: "Scan Bill" button + list of
// scanned drafts. While a draft is open, shows the
// photo and checks so staff can verify before confirming.
// ─────────────────────────────────────────────
import { useState, useRef } from "react";
import { card } from "../styles";
import { fmt, fmtDate } from "../utils/format";

export function draftWarnings(d) {
  const w   = [];
  const sum = d.items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  if (!d.bookNo) w.push("Book no. not read");
  if (d.writtenTotal != null && Math.abs(sum - d.writtenTotal) > 1)
    w.push(`Lines add to ${sum}, bill total says ${d.writtenTotal}`);
  if (!d.netCollected) w.push("Amount collected not read");
  else if (d.netCollected > sum + 1) w.push(`Collected ${d.netCollected} is more than bill total ${sum}`);
  if (d.confidence === "low") w.push("Hard to read — check items");
  return w;
}

export function ScanDrafts({
  drafts, scanning, onScanFiles, onOpenDraft, onDeleteDraft,
  activeDraft, onCancelDraft, onBookNoChange, nextSeq, usedNos, settings,
}) {
  const fileRef = useRef(null);
  const [bigPhoto, setBigPhoto] = useState(false);
  const f = (n) => fmt(n, settings.currency);

  // ── Review mode: a draft is loaded in the form below ──
  if (activeDraft) {
    const d       = activeDraft;
    const warns   = draftWarnings(d);
    const bookN   = parseInt(d.bookNo, 10);
    const dup     = bookN && usedNos.has(bookN);
    return (
      <div style={{ ...card, border: "2px solid #f59e0b", background: "#fffbeb" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <div style={{ fontWeight: 800, fontSize: 14, color: "#92400e" }}>
            📷 Reviewing Book #{d.bookNo || "?"}
          </div>
          <button onClick={onCancelDraft}
            style={{ background: "#fff", border: "1px solid #d1d5db", borderRadius: 8, padding: "5px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
            Close
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "#92400e" }}>Invoice no. (from book)</span>
          <input
            value={d.bookNo || ""}
            inputMode="numeric"
            onChange={(e) => onBookNoChange(e.target.value)}
            style={{ width: 90, padding: "6px 8px", border: `1px solid ${!bookN || dup ? "#dc2626" : "#d1d5db"}`, borderRadius: 6, fontSize: 14, fontWeight: 800 }}
          />
        </div>
        {!bookN && <div style={{ fontSize: 12, fontWeight: 700, color: "#dc2626", marginBottom: 4 }}>⚠ Type the book number from the photo</div>}
        {dup && <div style={{ fontSize: 12, fontWeight: 700, color: "#dc2626", marginBottom: 4 }}>⚠ Invoice no. {bookN} already exists — check the photo</div>}
        {bookN && !dup && bookN !== nextSeq && (
          <div style={{ fontSize: 12, color: "#b45309", marginBottom: 4 }}>⚠ Next in sequence is {nextSeq} — a bill may be missing or out of order</div>
        )}
        {warns.map((w) => (
          <div key={w} style={{ fontSize: 12, color: "#b45309", marginBottom: 3 }}>⚠ {w}</div>
        ))}
        {d.notes && <div style={{ fontSize: 12, color: "#6b7280", margin: "4px 0" }}>AI note: {d.notes}</div>}
        {d.buyerName && <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 4 }}>Name on bill: {d.buyerName}</div>}
        <img
          src={`data:image/jpeg;base64,${d.photo}`}
          alt="Scanned bill"
          onClick={() => setBigPhoto((b) => !b)}
          style={{ width: "100%", maxHeight: bigPhoto ? "none" : 220, objectFit: bigPhoto ? "contain" : "cover", objectPosition: "top", borderRadius: 8, border: "1px solid #e5e7eb", marginTop: 6, cursor: "zoom-in" }}
        />
        <div style={{ fontSize: 10, color: "#9ca3af", marginTop: 4 }}>Tap photo to enlarge · Check items below, then Confirm Payment</div>
      </div>
    );
  }

  // ── List mode ──
  const sorted = [...drafts].sort((a, b) => (parseInt(a.bookNo, 10) || 1e9) - (parseInt(b.bookNo, 10) || 1e9));

  return (
    <div style={card}>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        style={{ display: "none" }}
        onChange={(e) => { onScanFiles(e.target.files); e.target.value = ""; }}
      />
      <button
        onClick={() => fileRef.current?.click()}
        disabled={!!scanning}
        style={{ width: "100%", padding: "12px 0", background: scanning ? "#9ca3af" : "#1e3a5f", color: "#fff", border: "none", borderRadius: 10, fontSize: 14, fontWeight: 800, cursor: "pointer" }}>
        {scanning || "📷 Scan Bill Photo"}
      </button>

      {sorted.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#6b7280", marginBottom: 6 }}>
            Drafts ({sorted.length}) — confirm in book order
          </div>
          {sorted.map((d) => {
            const sum   = d.items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
            const warns = draftWarnings(d);
            return (
              <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 10px", marginBottom: 6, background: "#f9fafb", border: `1px solid ${warns.length ? "#fcd34d" : "#e5e7eb"}`, borderRadius: 8 }}>
                <div style={{ flex: 1, minWidth: 0, cursor: "pointer" }} onClick={() => onOpenDraft(d)}>
                  <div style={{ fontWeight: 700, fontSize: 13, color: "#1e3a5f" }}>
                    Book #{d.bookNo || "?"} · {f(d.netCollected || sum)}
                    {warns.length > 0 && <span style={{ color: "#d97706" }}> ⚠</span>}
                  </div>
                  <div style={{ fontSize: 11, color: "#9ca3af", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {d.date ? fmtDate(d.date) : "No date"} · {d.items.map((i) => i.name).join(", ") || "No items"}
                    {d.upi ? " · UPI" : ""}
                  </div>
                </div>
                <button onClick={() => onOpenDraft(d)}
                  style={{ background: "#16a34a", color: "#fff", border: "none", borderRadius: 6, padding: "7px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                  Open
                </button>
                <button onClick={() => window.confirm(`Delete draft Book #${d.bookNo || "?"}?`) && onDeleteDraft(d.id)}
                  style={{ background: "#fee2e2", color: "#dc2626", border: "none", borderRadius: 6, padding: "7px 9px", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
