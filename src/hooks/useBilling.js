// ─────────────────────────────────────────────
// hooks/useBilling.js
// Owns all billing screen state and logic:
//   - Cart (add / update / remove lines)
//   - Payment rows (split payment support)
//   - GST calculation (blended rate, taxable, round-off)
//   - Saving a new invoice to DB
//
// GST rule (from settings):
//   If item gross taxable >= inclusiveThreshold → gstHigh
//   Otherwise → gstLow
//   Products with gstOverride always use their fixed rate.
// ─────────────────────────────────────────────

import { useState } from "react";
import { saveInvoice } from "../lib/api";
import { PAYMENT_MODES } from "../constants";
import { getItemGstRate } from "../utils/gst";
import { genId } from "../utils/misc";

export function useBilling({ shopCode, role, settings, products, customers, setTransactions }) {

  // ── Cart ──────────────────────────────────────────────────
  const [cart, setCart]                       = useState([]);
  const [selectedCustomer, setSelectedCustomer] = useState("c1");
  const [discount, setDiscount]               = useState("");
  const [amountCollected, setAmountCollected] = useState("");
  const [payments, setPayments]               = useState([
    { mode: settings.defaultPaymentMode, amount: "" },
  ]);
  const [saving, setSaving]                   = useState(false);
  const [billDate, setBillDate]               = useState(() => new Date().toISOString().slice(0, 10)); // YYYY-MM-DD
  const [activeDraft, setActiveDraft]         = useState(null); // scanned draft being reviewed

  // ── Load a scanned draft into the normal billing form ─────
  const loadDraft = (d) => {
    setCart(d.items.map((it) => {
      const hasQR = it.qty != null && it.rate != null && it.qty !== 0;
      return { uid: genId(), name: it.name, price: String(hasQR ? it.rate : it.amount), qty: hasQR ? it.qty : 1 };
    }));
    setDiscount("");
    const net = Number(d.netCollected) || 0;
    setAmountCollected(net ? String(net) : "");
    // PP/PD = UPI; the rest is cash (e.g. "2200 PD" on 2500 → UPI 2200 + Cash 300)
    const upiAmt = d.upi ? (Number(d.upiAmount) || net) : 0;
    if (d.upi && net && upiAmt < net) {
      setPayments([{ mode: "Cash", amount: String(net - upiAmt) }, { mode: "UPI", amount: String(upiAmt) }]);
    } else {
      setPayments([{ mode: d.upi ? "UPI" : "Cash", amount: "" }]);
    }
    const name = (d.buyerName || "").trim().toLowerCase();
    const cust = name && customers.find((c) => c.id !== "c1" && c.name.trim().toLowerCase() === name);
    setSelectedCustomer(cust ? cust.id : "c1");
    setBillDate(d.date || new Date().toISOString().slice(0, 10));
    setActiveDraft(d);
  };

  // ── Cart helpers ──────────────────────────────────────────
  const addLine    = () => setCart((p) => [...p, { uid: genId(), name: "", price: "", qty: 1 }]);
  const removeLine = (uid) => setCart((p) => p.filter((i) => i.uid !== uid));
  const updateLine = (uid, field, value) =>
    setCart((p) => p.map((i) => (i.uid === uid ? { ...i, [field]: value } : i)));

  // ── Payment row helpers ───────────────────────────────────
  const usedModes       = payments.map((p) => p.mode);
  const availableModesFor = (cur) => PAYMENT_MODES.filter((m) => m === cur || !usedModes.includes(m));
  const canAddPaymentRow  = payments.length < PAYMENT_MODES.length;

  const addPaymentRow = (currentNetAmount, currentPayments) => {
    const remaining = PAYMENT_MODES.filter((m) => !usedModes.includes(m));
    if (!remaining.length) return;
    const net = currentNetAmount || 0;
    // Sum what's already entered across all current payment rows
    const alreadyEntered = (currentPayments || [])
      .reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
    const leftover = Math.max(0, net - alreadyEntered);
    setPayments((p) => [...p, { mode: remaining[0], amount: leftover > 0 ? String(leftover) : "" }]);
  };
  const removePaymentRow  = (idx) => setPayments((p) => p.filter((_, i) => i !== idx));
  const updatePaymentRow  = (idx, field, value) =>
    setPayments((p) => p.map((pm, i) => (i === idx ? { ...pm, [field]: value } : pm)));

  // ── GST calculations (derived from cart) ──────────────────
  // Attach gstRate to each cart item based on its value after discount share
  const cartWithTax = cart.map((item) => {
    const price    = parseFloat(item.price) || 0;
    const qty      = parseFloat(item.qty)   || 0;
    const subtotal = price * qty;
    const grandSub = cart.reduce((s, i) => (parseFloat(i.price) || 0) * (parseFloat(i.qty) || 0) + s, 0);
    const manualDisc    = Math.min(parseFloat(discount) || 0, grandSub);
    const collected     = parseFloat(amountCollected) || 0;
    const effectiveDisc = collected > 0 ? Math.max(0, grandSub - collected) : manualDisc;
    const itemDiscShare    = grandSub > 0 ? (subtotal / grandSub) * effectiveDisc : 0;
    const grossItemTaxable = subtotal - itemDiscShare;
    const rate = getItemGstRate(item.name, grossItemTaxable, products, settings);
    return { ...item, price, qty, subtotal, gstRate: rate, total: subtotal * (1 + rate) };
  });

  const grandSubtotal  = cartWithTax.reduce((s, i) => s + i.subtotal, 0);
  const manualDiscount = Math.min(parseFloat(discount) || 0, grandSubtotal);
  const collected      = parseFloat(amountCollected) || 0;
  const useCollected   = collected > 0 && grandSubtotal > 0;

  // Blended GST rate across all items (weighted by subtotal)
  const blendedRate = grandSubtotal > 0
    ? cartWithTax.reduce((s, i) => s + (i.subtotal / grandSubtotal) * i.gstRate, 0)
    : 0;

  const grossAfterDiscount = useCollected
    ? Math.max(0, collected)
    : grandSubtotal - manualDiscount;

  // Round taxable to 2 decimal places using standard rounding
  // GST is split equally — round total GST to even paisa so CGST === SGST
  const collectedTaxable  = Math.round(grossAfterDiscount / (1 + blendedRate) * 100) / 100;
  const rawGST            = grossAfterDiscount - collectedTaxable;
  // Round GST to nearest 0.02 so it splits equally into two identical halves
  const collectedGST      = Math.round(rawGST * 50) / 50;
  const collectedDiscount = useCollected
    ? Math.round(Math.max(0, grandSubtotal - grossAfterDiscount) * 100) / 100
    : manualDiscount;

  // Net = taxable + GST, rounded to nearest rupee with explicit round-off line
  const netBeforeRound = Math.round((collectedTaxable + collectedGST) * 100) / 100;
  const netAmount      = useCollected ? Math.round(collected) : Math.round(netBeforeRound);
  const roundOff       = Math.round((netAmount - netBeforeRound) * 100) / 100;

  // ── Validation flags ──────────────────────────────────────
  const validCart         = cartWithTax.filter((i) => i.name && i.price !== 0 && i.qty !== 0);
  const totalPayments     = payments.reduce((s, p) => s + (parseFloat(p.amount) || 0), 0);
  const creditInPayments  = payments.find((p) => p.mode === "Credit");
  const creditAmount      = parseFloat(creditInPayments?.amount) || 0;
  const hasCredit         = creditAmount > 0;
  const creditNeedsCustomer   = hasCredit && selectedCustomer === "c1";
  const paymentSplitMismatch  = payments.length > 1 && totalPayments > 0 && Math.abs(totalPayments - netAmount) > 1;

  // ── Save invoice ──────────────────────────────────────────
  const handleConfirmPayment = async () => {
    if (validCart.length === 0) return;
    if (creditNeedsCustomer) {
      alert("Credit sales require a named customer. Please select or create a customer.");
      return;
    }
    if (paymentSplitMismatch) {
      alert(`Payment total doesn't match net amount. Please fix.`);
      return;
    }

    setSaving(true);
    try {
      // If single payment row with no amount entered, default to full net amount
      const finalPayments = payments.map((p, i) =>
        i === 0 && payments.length === 1 && !p.amount
          ? { ...p, amount: netAmount }
          : { ...p, amount: parseFloat(p.amount) || 0 }
      );

      const cust  = customers.find((c) => c.id === selectedCustomer) || customers[0];
      const txnId = genId();

      const txn = {
        id: txnId,
        invoiceNo: null, // assigned by saveInvoice
        date:          new Date(billDate + 'T' + new Date().toTimeString().slice(0,8)).toISOString(),
        customer:      cust,
        customerName:  cust.name,
        customerPhone: cust.phone || "",
        items:         validCart,
        subtotal:      grandSubtotal,
        discount:      collectedDiscount,
        taxable:       collectedTaxable,
        gst:           collectedGST,
        roundOff,
        total:         netAmount,
        payments:      finalPayments,
        paymentMode:   finalPayments[0]?.mode || "Cash",
        createdBy:     role,
        ...(activeDraft ? { source: "scan", draftId: activeDraft.id, bookNo: activeDraft.bookNo } : {}),
      };

      // Save invoice — gets invoice number AND inserts in one round trip.
      // Scanned drafts always use the bill-book number as the invoice number.
      if (activeDraft && !/^\d+$/.test(activeDraft.bookNo || "")) {
        alert("Enter the bill book number before confirming.");
        return;
      }
      const invoiceNo = await saveInvoice(shopCode, txn, activeDraft ? parseInt(activeDraft.bookNo, 10) : null);
      const txnFinal  = { ...txn, invoiceNo };

      // Update local state with the final invoice number
      setTransactions((p) => [txnFinal, ...p]);

      // Reset billing form
      resetForm(settings.defaultPaymentMode);
      return txnFinal; // caller (App.js) uses this to show the receipt
    } catch (e) {
      alert("Save failed: " + e.message);
    } finally {
      setSaving(false);
    }
  };

  const resetForm = (defaultMode) => {
    setCart([]);
    setDiscount("");
    setAmountCollected("");
    setPayments([{ mode: defaultMode, amount: "" }]);
    setSelectedCustomer("c1");
    setBillDate(new Date().toISOString().slice(0, 10));
    setActiveDraft(null);
  };

  return {
    // Cart state
    cart,
    cartWithTax,
    validCart,
    addLine,
    updateLine,
    removeLine,

    // Customer selection
    selectedCustomer,
    setSelectedCustomer,

    // Bill date (defaults to today, can be changed for backdated invoices)
    billDate,
    setBillDate,

    // Discount / amount collected
    discount,
    setDiscount,
    amountCollected,
    setAmountCollected,

    // Payment rows
    payments,
    availableModesFor,
    canAddPaymentRow,
    addPaymentRow,
    removePaymentRow,
    updatePaymentRow,

    // Computed totals
    grandSubtotal,
    blendedRate,
    collectedTaxable,
    collectedGST,
    collectedDiscount,
    netAmount,
    roundOff,

    // Credit helpers
    creditAmount,
    hasCredit,
    creditNeedsCustomer,

    // Validation
    totalPayments,
    paymentSplitMismatch,

    // Actions
    saving,
    handleConfirmPayment,

    // Scanned drafts
    activeDraft,
    loadDraft,
    setDraftBookNo: (no) => setActiveDraft((d) => (d ? { ...d, bookNo: no.replace(/\D/g, "") } : d)),
    cancelDraft: () => resetForm(settings.defaultPaymentMode),
  };
}
