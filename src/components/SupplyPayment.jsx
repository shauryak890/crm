import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, QrCode } from "lucide-react";
import { C, fmtDate } from "../theme";
import { Badge, Btn, Modal } from "./ui";
import * as api from "../lib/api";

/* Supply orders: what the outlet owes HQ — items + courier + GST — and how
   it's paid (a one-time Razorpay UPI QR, or marked paid by HQ). Shared by
   HQ's supply card and the outlet's Reorder Stock page so both show the
   same numbers as the invoice HQ emails. */

// Rupees with paise when there are any: ₹5,345.40, ₹4,380.
export const inr = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return "₹" + v.toLocaleString("en-IN", Number.isInteger(v) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export function supplyBreakdown(o) {
  const total = Number(o?.total) || 0;
  const courier = Number(o?.courier_charge) || 0;
  const gstPct = Number(o?.gst_pct) || 0;
  const gst = Number(o?.gst_amount) || 0;
  const roundOff = Number(o?.round_off) || 0;
  const items = o?.items_total != null ? Number(o.items_total) : Math.max(0, total - courier - gst - roundOff);
  return { items, courier, gstPct, gst, roundOff, total, v2: Number(o?.bill_version) === 2 };
}

export const isSupplyPaid = (o) => o?.payment_status === "paid";
// The outlet can pay once HQ has approved and priced it.
export const isSupplyPayable = (o) =>
  !!o && !isSupplyPaid(o) && ["approved", "dispatched", "received"].includes(o.status) && Number(o.total) > 0;

export function SupplyBill({ o, compact = false }) {
  const b = supplyBreakdown(o);
  if (!b.v2 && !b.courier && !b.gst) return null;
  const row = (k, v) => (
    <div className="flex items-center justify-between" style={{ fontSize: 12.5, padding: "2px 0" }}>
      <span style={{ color: C.textMute }}>{k}</span><span style={{ color: C.text, fontWeight: 600 }}>{v}</span>
    </div>
  );
  return (
    <div style={{ minWidth: compact ? 200 : 240 }}>
      {row(b.v2 ? "Goods value" : "Items", inr(b.items))}
      {b.courier > 0 && row("Courier", inr(b.courier))}
      {b.gst > 0 && row(b.v2 ? "GST" : `GST ${b.gstPct}%`, inr(b.gst))}
      {b.v2 && b.roundOff !== 0 && row("Round off", `${b.roundOff > 0 ? "+" : "−"}${inr(Math.abs(b.roundOff))}`)}
      <div className="flex items-center justify-between" style={{ fontSize: 13, padding: "4px 0 0", borderTop: `1px solid ${C.borderSoft}`, marginTop: 3 }}>
        <span style={{ color: C.navy, fontWeight: 700 }}>Total</span><span style={{ color: C.navy, fontWeight: 800 }}>{inr(b.total)}</span>
      </div>
    </div>
  );
}

export function SupplyPaidBadge({ o }) {
  if (isSupplyPaid(o)) {
    return <span title={[o.payment_method, o.razorpay_payment_id, o.paid_at && fmtDate(o.paid_at)].filter(Boolean).join(" · ")}>
      <Badge tone="success"><CheckCircle2 size={11} /> Paid</Badge></span>;
  }
  if (isSupplyPayable(o)) return <Badge tone="warn">Unpaid</Badge>;
  return null;
}

// One-time UPI QR the outlet scans to pay HQ. Checks every few seconds and
// turns green when Razorpay confirms (the webhook marks it paid).
export function SupplyPayQr({ o, onClose, onPaid }) {
  const [qr, setQr] = useState(null);
  const [err, setErr] = useState("");
  const [paid, setPaid] = useState(false);
  const timer = useRef(null);

  useEffect(() => {
    let live = true;
    api.getSupplyPaymentQr(o.id)
      .then((q) => live && setQr(q))
      .catch((e) => { if (!live) return; if (e.paid) { setPaid(true); onPaid && onPaid(); } else setErr(e.message); });
    timer.current = setInterval(async () => {
      const s = await api.fetchSupplyPaymentStatus(o.id).catch(() => null);
      if (live && s === "paid") { setPaid(true); clearInterval(timer.current); onPaid && onPaid(); }
    }, 3000);
    return () => { live = false; clearInterval(timer.current); };
  }, [o.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const b = qr?.breakdown;
  return (
    <Modal title={`Pay for supply #${o.order_no}`} sub="Scan with any UPI app: GPay, PhonePe, Paytm" onClose={onClose} width={480}>
      {paid ? (
        <div style={{ textAlign: "center", padding: "18px 0" }}>
          <CheckCircle2 size={64} color={C.green} />
          <p style={{ fontSize: 24, fontWeight: 800, color: C.green, marginTop: 8 }}>Paid</p>
          <p style={{ fontSize: 13, color: C.textMute }}>Supply #{o.order_no} · received by Whites &amp; Brights HQ</p>
          <div style={{ marginTop: 16 }}><Btn variant="success" small onClick={onClose}>Done</Btn></div>
        </div>
      ) : err ? (
        <div style={{ background: C.redLt, color: C.red, fontSize: 13, fontWeight: 600, padding: "12px 14px", borderRadius: 10 }}>{err}</div>
      ) : !qr ? (
        <p style={{ textAlign: "center", color: C.textMute, fontSize: 13, padding: "30px 0" }}>Loading payment QR…</p>
      ) : (
        <div style={{ textAlign: "center" }}>
          <p style={{ fontSize: 32, fontWeight: 900, color: C.navy }}>{inr(qr.amount)}</p>
          {b && (b.courier > 0 || b.gst > 0) && (
            <p style={{ fontSize: 12, color: C.textMute }}>
              {b.gst_pct == null ? "Goods" : "Items"} {inr(b.items)}{b.courier > 0 ? ` + courier ${inr(b.courier)}` : ""}
              {b.gst > 0 ? ` + GST${b.gst_pct == null ? "" : ` ${b.gst_pct}%`} ${inr(b.gst)}` : ""}
              {b.round_off ? ` ${b.round_off > 0 ? "+" : "−"} round off ${inr(Math.abs(b.round_off))}` : ""}
            </p>
          )}
          {/* Razorpay's QR is a tall card (about 0.42 wide) with blank space at the
              top and bottom. Trim ~14% / ~8% of that so the code itself is bigger,
              sized to the room left so nothing scrolls on a normal screen. */}
          <div style={{ position: "relative", overflow: "hidden", margin: "8px auto 0", width: "100%",
            height: "max(280px, min(calc(100dvh - 290px), 700px, calc((100vw - 74px) * 1.85)))" }}>
            <img src={qr.imageUrl} alt="UPI payment QR"
              style={{ position: "absolute", top: "-17.95%", left: "50%", transform: "translateX(-50%)", height: "128.2%", width: "auto", maxWidth: "none" }} />
          </div>
          <p style={{ fontSize: 12.5, color: C.textMute, marginTop: 10 }}>Waiting for payment… this updates by itself.</p>
        </div>
      )}
    </Modal>
  );
}

export function PayQrButton({ o, onPaid, small = true }) {
  const [open, setOpen] = useState(false);
  // Keep the window open after payment so the outlet sees the green "Paid".
  if (!isSupplyPayable(o) && !open) return null;
  return (
    <>
      {isSupplyPayable(o) && <Btn variant="success" small={small} icon={QrCode} onClick={() => setOpen(true)}>Pay {inr(o.total)}</Btn>}
      {open && <SupplyPayQr o={o} onClose={() => setOpen(false)} onPaid={onPaid} />}
    </>
  );
}
