import React, { useEffect, useMemo, useState } from "react";
import { Truck, Building2, Landmark, Download } from "lucide-react";
import { C, inr, orderRef, localIsoDate, fmtDate } from "../theme";
import { Card, Btn, Badge, Modal, field, fieldLabel, BookedBadge } from "./ui";
import { settlementRows } from "../lib/billing";
import * as api from "../lib/api";

const kgFmt = (n) => `${Math.round((Number(n) || 0) * 10) / 10} kg`;
const inRange = (iso, from, to) => {
  const d = String(iso || "").slice(0, 10);
  return (!from || d >= from) && (!to || d <= to);
};

/* ── Outlet view: what this outlet earns for washing virtual-outlet orders ──
   Shown on the Dashboard of the processing outlet (Phulwari). Its share is
   only earned once the customer has paid HQ; HQ then pays it out. */
export function ProcessingEarningsCard({ orders = [] }) {
  const rows = useMemo(() => settlementRows(orders), [orders]);
  if (rows.length === 0) return null;
  const month = localIsoDate().slice(0, 7);
  const thisMonth = rows.filter((r) => String(r.order.created_at).slice(0, 7) === month);
  const sum = (l, k) => l.reduce((a, r) => a + r[k], 0);
  const paidOut = rows.filter((r) => r.processorSettled);
  const due = rows.filter((r) => r.paid && !r.processorSettled);
  const waiting = rows.filter((r) => !r.paid);
  const names = [...new Set(rows.map((r) => r.order.booked_via).filter(Boolean))].map((n) => n.replace(/^Patna\s*-\s*/i, ""));
  const tile = (label, value, sub, color = C.navy) => (
    <div style={{ background: C.paper, border: `1px solid ${C.borderSoft}`, borderRadius: 12, padding: "10px 12px" }}>
      <p style={{ fontSize: 11.5, color: C.textMute, fontWeight: 600 }}>{label}</p>
      <p style={{ fontSize: 18, fontWeight: 800, color, marginTop: 2 }}>{value}</p>
      {sub && <p style={{ fontSize: 11, color: C.textFaint, marginTop: 1 }}>{sub}</p>}
    </div>
  );
  return (
    <Card style={{ marginBottom: 20 }}>
      <div className="flex items-center justify-between gap-2" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <h3 style={{ fontWeight: 700, fontSize: 15, color: C.navy }}>Processing for {names.join(", ") || "virtual outlets"}</h3>
          <p style={{ color: C.textMute, fontSize: 12.5, marginTop: 2 }}>
            Orders customers booked online and you washed. They pay HQ; you get {rows[0]?.pct ?? 60}% of each bill.
          </p>
        </div>
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))" }}>
        {tile("This month", `${thisMonth.length} orders`, kgFmt(sum(thisMonth, "kg")))}
        {tile("Your share · this month", inr(sum(thisMonth, "processor")), "on orders paid or due")}
        {tile("Due to you from HQ", inr(sum(due, "processor")), `${due.length} paid order${due.length === 1 ? "" : "s"} not yet settled`, C.green)}
        {tile("Waiting for customer", inr(sum(waiting, "processor")), `${waiting.length} order${waiting.length === 1 ? "" : "s"} not paid yet`, C.amber)}
        {tile("Paid out to you", inr(sum(paidOut, "processor")), `${paidOut.length} order${paidOut.length === 1 ? "" : "s"}`, C.textMute)}
      </div>
    </Card>
  );
}

/* ── HQ view: settle virtual-outlet orders with the processing outlet and
   the delivery partner ─────────────────────────────────────────────────── */
export function SettlementsPanel({ orders = [], orderItems = [], outlets = [], toast, onChanged }) {
  const virtuals = outlets.filter((o) => o.kind === "virtual");
  const [vid, setVid] = useState(virtuals[0]?.id || "");
  const [from, setFrom] = useState(localIsoDate().slice(0, 8) + "01");
  const [to, setTo] = useState(localIsoDate());
  const [history, setHistory] = useState([]);
  const [pay, setPay] = useState(null); // { party, rows, amount }

  useEffect(() => { if (!vid && virtuals[0]) setVid(virtuals[0].id); }, [virtuals, vid]);
  const loadHistory = () => api.fetchSettlements().then(setHistory).catch((e) => toast && toast("Could not load payouts: " + e.message, "error"));
  useEffect(() => { loadHistory(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const v = outlets.find((o) => o.id === vid);
  const processor = outlets.find((o) => o.id === v?.processing_outlet_id);
  const rows = useMemo(
    () => settlementRows(orders.filter((o) => o.booked_outlet_id === vid && inRange(o.created_at, from, to)), orderItems),
    [orders, orderItems, vid, from, to]
  );
  if (virtuals.length === 0) return null;

  const sum = (l, k) => l.reduce((a, r) => a + r[k], 0);
  const paid = rows.filter((r) => r.paid);
  const unpaid = rows.filter((r) => !r.paid);
  const procDue = paid.filter((r) => !r.processorSettled);
  const delDue = rows.filter((r) => r.delivered && !r.deliverySettled);   // partner is owed once it's delivered
  const noKg = rows.filter((r) => r.kg <= 0 && r.delivered);

  const exportCsv = () => {
    const head = ["Order", "Date", "Customer", "Status", "Paid", "Bill", "Delivery kg", "Delivery ₹", `${processor?.name || "Outlet"} ₹`, "HQ ₹", "Outlet settled", "Delivery settled"];
    const lines = rows.map((r) => [orderRef(r.order), String(r.order.created_at).slice(0, 10), r.order.customer_name, r.order.order_status,
      r.paid ? "Yes" : "No", r.bill, r.kg, r.delivery, r.processor, r.hq, r.processorSettled ? "Yes" : "No", r.deliverySettled ? "Yes" : "No"]);
    const csv = [head, ...lines].map((l) => l.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv" }));
    a.download = `settlement-${(v?.order_prefix || "virtual").toLowerCase()}-${from}-to-${to}.csv`;
    a.click();
  };

  const stat = (icon, label, value, sub, color = C.navy) => (
    <div style={{ background: C.paper, border: `1px solid ${C.borderSoft}`, borderRadius: 12, padding: "10px 12px" }}>
      <p className="flex items-center gap-1" style={{ fontSize: 11.5, color: C.textMute, fontWeight: 600 }}>{React.createElement(icon, { size: 12 })} {label}</p>
      <p style={{ fontSize: 18, fontWeight: 800, color, marginTop: 2 }}>{value}</p>
      {sub && <p style={{ fontSize: 11, color: C.textFaint, marginTop: 1 }}>{sub}</p>}
    </div>
  );

  return (
    <Card style={{ marginBottom: 20 }}>
      <div className="flex items-center justify-between gap-3" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <h3 style={{ fontWeight: 700, fontSize: 15, color: C.navy }}>Virtual outlet settlements</h3>
          <p style={{ color: C.textMute, fontSize: 12.5, marginTop: 2 }}>
            Per order: {v?.processor_share_pct ?? 60}% of the bill to {processor?.name?.replace(/^Patna\s*-\s*/i, "") || "the outlet"}; HQ keeps the rest and pays the delivery partner ₹{v?.delivery_rate_per_kg ?? 10}/kg out of it.
          </p>
        </div>
        <div className="flex items-center gap-2" style={{ flexWrap: "wrap" }}>
          {virtuals.length > 1 && (
            <select style={{ ...field, width: "auto" }} value={vid} onChange={(e) => setVid(e.target.value)}>
              {virtuals.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          )}
          <input type="date" style={{ ...field, width: "auto" }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <span style={{ color: C.textFaint }}>to</span>
          <input type="date" style={{ ...field, width: "auto" }} value={to} onChange={(e) => setTo(e.target.value)} />
          <Btn variant="outline" small icon={Download} onClick={exportCsv} disabled={!rows.length}>CSV</Btn>
        </div>
      </div>

      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", marginBottom: 14 }}>
        {stat(Landmark, "Collected from customers", inr(sum(paid, "bill")), `${paid.length} paid · ${inr(sum(unpaid, "bill"))} still due`)}
        {stat(Truck, "Delivery partner", inr(sum(rows, "delivery")), `${kgFmt(sum(rows, "kg"))} · ${inr(sum(delDue, "delivery"))} to pay`, C.amber)}
        {stat(Building2, `${processor?.name?.replace(/^Patna\s*-\s*/i, "") || "Outlet"} share`, inr(sum(paid, "processor")), `${inr(sum(procDue, "processor"))} to pay`, C.green)}
        {stat(Landmark, "HQ share", inr(sum(paid, "hq")), "on paid orders, after delivery", sum(paid, "hq") < 0 ? C.red : C.navy)}
      </div>

      {noKg.length > 0 && (
        <p style={{ background: C.amberLt, color: C.amber, fontSize: 12.5, fontWeight: 600, padding: "8px 12px", borderRadius: 9, marginBottom: 12 }}>
          {noKg.length} delivered order{noKg.length === 1 ? " has" : "s have"} no delivery weight ({noKg.map((r) => "#" + orderRef(r.order)).join(", ")}). Their delivery charge counts as ₹0 until the weight is set at weigh-in.
        </p>
      )}

      <div className="flex gap-2" style={{ flexWrap: "wrap", marginBottom: 14 }}>
        <Btn variant="success" small icon={Building2} disabled={!procDue.length}
          onClick={() => setPay({ party: "processor", rows: procDue, amount: sum(procDue, "processor") })}>
          Record payout to {processor?.name?.replace(/^Patna\s*-\s*/i, "") || "outlet"} · {inr(sum(procDue, "processor"))}
        </Btn>
        <Btn variant="outline" small icon={Truck} disabled={!delDue.length}
          onClick={() => setPay({ party: "delivery", rows: delDue, amount: sum(delDue, "delivery") })}>
          Record payout to delivery partner · {inr(sum(delDue, "delivery"))}
        </Btn>
      </div>

      {rows.length === 0 ? (
        <p style={{ color: C.textFaint, fontSize: 13, padding: "12px 0" }}>No {v?.name?.replace(/^Patna\s*-\s*/i, "") || ""} orders in these dates.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ color: C.textMute, textAlign: "left" }}>
                {["Order", "Customer", "Bill", "Kg", "Delivery", "Outlet", "HQ", "Status"].map((h) => (
                  <th key={h} style={{ padding: "6px 8px", borderBottom: `1px solid ${C.border}`, fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 200).map((r) => (
                <tr key={r.order.id} style={{ borderBottom: `1px solid ${C.borderSoft}` }}>
                  <td style={{ padding: "6px 8px", fontWeight: 700, color: C.navy, whiteSpace: "nowrap" }}>#{orderRef(r.order)} <span style={{ color: C.textFaint, fontWeight: 500 }}>{fmtDate(r.order.created_at)}</span></td>
                  <td style={{ padding: "6px 8px" }}>{r.order.customer_name}</td>
                  <td style={{ padding: "6px 8px" }}>{inr(r.bill)}</td>
                  <td style={{ padding: "6px 8px" }}>{r.kg ? kgFmt(r.kg) : "—"}</td>
                  <td style={{ padding: "6px 8px" }}>{inr(r.delivery)}{r.deliverySettled && <span style={{ color: C.green }}> ✓</span>}</td>
                  <td style={{ padding: "6px 8px" }}>{inr(r.processor)}{r.processorSettled && <span style={{ color: C.green }}> ✓</span>}</td>
                  <td style={{ padding: "6px 8px" }}>{inr(r.hq)}</td>
                  <td style={{ padding: "6px 8px" }}>
                    {r.paid ? <Badge tone="success">Paid</Badge> : <Badge tone="warn">Customer to pay</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {history.filter((h) => h.booked_outlet_id === vid).length > 0 && (
        <div style={{ marginTop: 16 }}>
          <p style={{ fontSize: 12.5, fontWeight: 700, color: C.navy, marginBottom: 6 }}>Payouts recorded</p>
          {history.filter((h) => h.booked_outlet_id === vid).slice(0, 10).map((h) => (
            <p key={h.id} style={{ fontSize: 12.5, color: C.textMute, padding: "3px 0" }}>
              {fmtDate(h.created_at)} · {h.party === "processor" ? (processor?.name?.replace(/^Patna\s*-\s*/i, "") || "Outlet") : "Delivery partner"} · <b style={{ color: C.navy }}>{inr(h.amount)}</b> · {h.order_count} orders · {h.period_from} to {h.period_to}{h.utr ? ` · UTR ${h.utr}` : ""}
            </p>
          ))}
        </div>
      )}

      {pay && (
        <PayoutModal pay={pay} from={from} to={to} virtual={v} processor={processor}
          onClose={() => setPay(null)}
          onSaved={async () => { setPay(null); await loadHistory(); onChanged && (await onChanged()); }}
          toast={toast} />
      )}
    </Card>
  );
}

function PayoutModal({ pay, from, to, virtual, processor, onClose, onSaved, toast }) {
  const [utr, setUtr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const who = pay.party === "processor" ? (processor?.name || "Outlet") : "Delivery partner";
  const save = async () => {
    setErr("");
    if (!utr.trim()) { setErr("Enter the bank reference (UTR) of the transfer."); return; }
    setBusy(true);
    try {
      await api.createSettlement({
        bookedOutletId: virtual.id, processingOutletId: virtual.processing_outlet_id, party: pay.party,
        from, to, amount: Math.round(pay.amount * 100) / 100, utr: utr.trim(), note: note.trim(),
        orderIds: pay.rows.map((r) => r.order.id),
      });
      toast && toast(`Payout of ${inr(pay.amount)} to ${who} recorded`);
      await onSaved();
    } catch (e) {
      setErr(e.message || "Could not save the payout.");
      setBusy(false);
    }
  };
  return (
    <Modal title={`Record payout · ${who}`} sub={`${pay.rows.length} orders · ${from} to ${to}`} onClose={onClose} width={440}>
      <div style={{ background: C.bg, borderRadius: 12, padding: "10px 14px", marginBottom: 14, fontSize: 13 }}>
        Pay <b style={{ color: C.navy }}>{inr(pay.amount)}</b> to {who} from the company account first, then record it here. These orders are then marked settled and never counted again.
      </div>
      <label style={fieldLabel}>Bank reference (UTR)</label>
      <input style={field} value={utr} onChange={(e) => setUtr(e.target.value)} autoFocus placeholder="e.g. 4321 0987 6543" />
      <label style={{ ...fieldLabel, marginTop: 12 }}>Note (optional)</label>
      <input style={field} value={note} onChange={(e) => setNote(e.target.value)} />
      {err && <div style={{ background: C.redLt, color: C.red, fontSize: 12.5, fontWeight: 600, padding: "9px 12px", borderRadius: 9, marginTop: 14 }}>{err}</div>}
      <div className="flex justify-end gap-2" style={{ marginTop: 18 }}>
        <Btn variant="outline" small onClick={onClose}>Cancel</Btn>
        <Btn variant="success" small onClick={save} disabled={busy}>Record payout</Btn>
      </div>
    </Modal>
  );
}
