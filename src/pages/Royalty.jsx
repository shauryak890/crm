import React, { useEffect, useMemo, useState } from "react";
import { Lock, Clock, Percent, CheckCircle2, Landmark } from "lucide-react";
import { C, inr, fmtDate } from "../theme";
import { Card, PageHead, Btn, Badge, Modal, IconCircle, field, fieldLabel } from "../components/ui";
import { royaltyTerms, royaltyState, royaltyMonths, monthLabel, royaltySummary, royaltyStatusLabel } from "../lib/royalty";
import * as api from "../lib/api";

// Losses read "−₹27,053", not "₹-27,053".
const money = (n) => (n < 0 ? `−${inr(-n)}` : inr(n));
const shortName = (o) => (o?.name || "").replace(/^Patna\s*-\s*/i, "") || "Outlet";
const startLabel = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
};

/* Royalty: each outlet pays HQ a % (6) of its monthly profit, from its
   start month. Before that the page is locked (start is close) or shows
   "coming soon" (start is further off). Outlet admins see their own
   outlet; HQ sees every outlet and records payments. */
export default function Royalty({ profile, isSuperAdmin, outlets = [], orders = [], subscriptions = [], expenses = [], supplyOrders = [], toast }) {
  const stores = outlets.filter((o) => o.kind !== "virtual" && o.active !== false);
  const [pick, setPick] = useState("");
  const outletId = isSuperAdmin ? (pick || stores[0]?.id || "") : profile?.outlet_id;
  const outlet = outlets.find((o) => o.id === outletId);
  const [payments, setPayments] = useState([]);
  const [payFor, setPayFor] = useState(null);
  const [paying, setPaying] = useState("");     // month being paid online
  const [demoPay, setDemoPay] = useState(null); // demo mode: pretend Razorpay checkout

  const load = () => api.fetchRoyaltyPayments().then(setPayments).catch((e) => toast && toast("Could not load royalty payments: " + e.message, "error"));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const terms = royaltyTerms(outlet);
  const { state, daysLeft } = royaltyState(terms);
  const months = useMemo(
    () => (state === "active" ? royaltyMonths({ outletId, terms, orders, subscriptions, expenses, supplyOrders }) : []),
    [state, outletId, terms.start, terms.pct, orders, subscriptions, expenses, supplyOrders] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const paidMap = new Map(payments.filter((p) => p.outlet_id === outletId).map((p) => [String(p.month).slice(0, 7), p]));

  // Outlet admin pays a month online (Razorpay Checkout). The month is
  // recorded by the server when Razorpay confirms, so wait for it here.
  const payOnline = async (row) => {
    setPaying(row.month);
    try {
      const r = await api.payRoyaltyOnline({ outletId, month: row.month, amount: row.royalty, profit: row.profit, outletName: shortName(outlet) });
      if (r.demo) { setDemoPay(row); return; }
      if (!r.paid) { setPaying(""); return; }
      toast && toast("Payment received — confirming with Razorpay…");
      for (let i = 0; i < 15; i++) {
        const list = await api.fetchRoyaltyPayments().catch(() => null);
        if (list) {
          setPayments(list);
          if (list.some((p) => p.outlet_id === outletId && String(p.month).slice(0, 7) === row.month)) {
            toast && toast(`${monthLabel(row.month)} royalty paid. Thank you!`);
            setPaying(""); return;
          }
        }
        await new Promise((res) => setTimeout(res, 2000));
      }
      toast && toast("Paid. It can take a minute to show here; refresh shortly.");
    } catch (e) {
      toast && toast(e.message || "Payment didn't go through.", "error");
    }
    setPaying("");
  };

  return (
    <div>
      <PageHead title="Royalty" sub={`${terms.pct || 6}% of each month's profit, paid to Whites & Brights HQ`}>
        {isSuperAdmin && stores.length > 1 && (
          <select style={{ ...field, width: "auto" }} value={outletId} onChange={(e) => setPick(e.target.value)}>
            {stores.map((o) => <option key={o.id} value={o.id}>{shortName(o)}</option>)}
          </select>
        )}
      </PageHead>

      {isSuperAdmin && <AllOutlets stores={stores} onOpen={setPick} selected={outletId} />}

      {!outlet ? (
        <Card><p style={{ color: C.textMute, fontSize: 13 }}>Pick an outlet.</p></Card>
      ) : state === "none" ? (
        <Card><p style={{ color: C.textMute, fontSize: 13 }}>No royalty is set up for {shortName(outlet)}.</p></Card>
      ) : state === "locked" ? (
        <NotStarted outlet={outlet} terms={terms} daysLeft={daysLeft} variant="locked" />
      ) : state === "soon" ? (
        <NotStarted outlet={outlet} terms={terms} daysLeft={daysLeft} variant="soon" />
      ) : (
        <Active outlet={outlet} terms={terms} months={months} paidMap={paidMap} isSuperAdmin={isSuperAdmin} onPay={setPayFor}
          onPayOnline={payOnline} paying={paying} />
      )}

      {demoPay && (
        <DemoCheckout outlet={outlet} row={demoPay}
          onClose={() => { setDemoPay(null); setPaying(""); }}
          onPaid={async (method) => {
            await api.recordRoyaltyPayment({ outletId, month: demoPay.month, profit: demoPay.profit, amount: demoPay.royalty,
              utr: `pay_DEMO${Date.now().toString(36).toUpperCase()}`, note: `Paid online (Razorpay ${method}) · demo` });
            await load();
            toast && toast(`${monthLabel(demoPay.month)} royalty paid. Thank you! (demo)`);
            setDemoPay(null); setPaying("");
          }} />
      )}

      {payFor && (
        <PayModal outlet={outlet} row={payFor} onClose={() => setPayFor(null)} toast={toast}
          onSaved={async () => { setPayFor(null); await load(); }} />
      )}
    </div>
  );
}

function HowItWorks({ pct }) {
  const ex = { collected: 100000, costs: 60000 };
  const profit = ex.collected - ex.costs;
  return (
    <div style={{ background: C.paper, border: `1px solid ${C.borderSoft}`, borderRadius: 12, padding: "14px 16px", marginTop: 18, textAlign: "left" }}>
      <p style={{ fontWeight: 700, color: C.navy, fontSize: 13.5, marginBottom: 6 }}>How it will work</p>
      <ul style={{ fontSize: 13, color: C.textMute, lineHeight: 1.7, paddingLeft: 18, listStyle: "disc" }}>
        <li>Each month's profit = money collected (bills + plan sales) − expenses and supplies, the same as "Net" in Reports.</li>
        <li>Royalty is {pct}% of that profit, paid to Whites &amp; Brights HQ after the month ends.</li>
        <li>A month with a loss owes no royalty.</li>
      </ul>
      <p style={{ fontSize: 12.5, color: C.textMute, marginTop: 8 }}>
        Example: {inr(ex.collected)} collected − {inr(ex.costs)} costs = {inr(profit)} profit → <b style={{ color: C.navy }}>{inr(profit * pct / 100)}</b> royalty.
      </p>
    </div>
  );
}

function NotStarted({ outlet, terms, daysLeft, variant }) {
  const locked = variant === "locked";
  const [y, m] = terms.start.split("-").map(Number);
  return (
    <Card style={{ textAlign: "center", padding: "36px 24px" }}>
      <div className="flex justify-center"><IconCircle icon={locked ? Lock : Clock} tone={locked ? "navy" : "teal"} size={56} /></div>
      <p className="wb-eyebrow" style={{ marginTop: 16, color: locked ? C.navy : C.tealDark }}>{locked ? "Locked" : "Coming soon"}</p>
      <h2 style={{ fontSize: 22, fontWeight: 800, color: C.navy, marginTop: 6 }}>
        {locked
          ? `Royalty for ${shortName(outlet)} starts on ${startLabel(terms.start)}`
          : `Royalty for ${shortName(outlet)} begins in ${monthLabel(`${y}-${String(m).padStart(2, "0")}`)}`}
      </h2>
      <p style={{ color: C.textMute, fontSize: 13.5, marginTop: 8 }}>
        {locked
          ? `${daysLeft} day${daysLeft === 1 ? "" : "s"} to go. This page unlocks on its own; nothing is owed before then.`
          : "Nothing is owed until then. This page will open on its own when it starts."}
      </p>
      <div style={{ maxWidth: 560, margin: "0 auto" }}><HowItWorks pct={terms.pct} /></div>
    </Card>
  );
}

function Active({ outlet, terms, months, paidMap, isSuperAdmin, onPay, onPayOnline, paying }) {
  const current = months.find((r) => r.current);
  const past = months.filter((r) => !r.current);
  const due = past.filter((r) => r.royalty > 0 && !paidMap.has(r.month));
  const paidTotal = [...paidMap.values()].reduce((a, p) => a + Number(p.amount || 0), 0);
  const tile = (icon, label, value, sub, color = C.navy) => (
    <Card>
      <p className="flex items-center gap-1" style={{ color: C.textMute, fontSize: 12.5, fontWeight: 600 }}>{React.createElement(icon, { size: 13 })} {label}</p>
      <p style={{ fontSize: 24, fontWeight: 800, color, marginTop: 4 }}>{value}</p>
      {sub && <p style={{ color: C.textFaint, fontSize: 11.5, marginTop: 4 }}>{sub}</p>}
    </Card>
  );
  return (
    <>
      <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", marginBottom: 18 }}>
        {tile(Percent, `This month so far · ${current ? monthLabel(current.month, { month: "short" }) : ""}`, inr(current?.royalty || 0),
          current ? `on ${money(current.profit)} profit so far · final after month end` : "")}
        {tile(Landmark, "Due to HQ", inr(due.reduce((a, r) => a + r.royalty, 0)), `${due.length} month${due.length === 1 ? "" : "s"} not paid yet`, due.length ? C.amber : C.green)}
        {tile(CheckCircle2, "Paid so far", inr(paidTotal), `since ${startLabel(terms.start)}`, C.green)}
      </div>

      <Card>
        <h3 style={{ fontWeight: 700, fontSize: 15, color: C.navy, marginBottom: 4 }}>Month by month · {shortName(outlet)}</h3>
        <p style={{ color: C.textMute, fontSize: 12.5, marginBottom: 12 }}>
          Profit = collected − expenses &amp; supplies. Royalty = {terms.pct}% of profit; a loss month owes nothing.
          {!isSuperAdmin && " Pay each month online once it's over (UPI, card or net banking); it's marked paid by itself."}
        </p>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ color: C.textMute, textAlign: "left" }}>
                {["Month", "Collected", "Expenses & supplies", "Profit", `Royalty (${terms.pct}%)`, "Status", ""].map((h) => (
                  <th key={h} style={{ padding: "8px 10px", borderBottom: `1px solid ${C.border}`, fontWeight: 600 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {months.map((r) => {
                const paid = paidMap.get(r.month);
                return (
                  <tr key={r.month} style={{ borderBottom: `1px solid ${C.borderSoft}` }}>
                    <td style={{ padding: "8px 10px", fontWeight: 700, color: C.navy }}>{monthLabel(r.month)}</td>
                    <td style={{ padding: "8px 10px" }}>{inr(r.collected)}</td>
                    <td style={{ padding: "8px 10px" }}>{inr(r.costs)}</td>
                    <td style={{ padding: "8px 10px", color: r.profit < 0 ? C.red : C.text, fontWeight: 600 }}>{money(r.profit)}</td>
                    <td style={{ padding: "8px 10px", fontWeight: 800, color: C.navy }}>{inr(paid ? paid.amount : r.royalty)}</td>
                    <td style={{ padding: "8px 10px" }}>
                      {r.current ? <Badge tone="info">Month running</Badge>
                        : paid ? <span title={[paid.note, paid.utr ? `Ref ${paid.utr}` : ""].filter(Boolean).join(" · ")}><Badge tone="success">Paid {fmtDate(paid.created_at)}</Badge></span>
                        : r.royalty > 0 ? <Badge tone="warn">Due</Badge>
                        : <Badge tone="muted">Nothing owed</Badge>}
                    </td>
                    <td style={{ padding: "8px 10px", textAlign: "right" }}>
                      {isSuperAdmin && !r.current && !paid && r.royalty > 0 && (
                        <Btn variant="success" small onClick={() => onPay(r)}>Mark paid</Btn>
                      )}
                      {!isSuperAdmin && !r.current && !paid && r.royalty > 0 && (
                        <Btn variant="success" small onClick={() => onPayOnline(r)} disabled={!!paying}>
                          {paying === r.month ? "Paying…" : `Pay ${inr(r.royalty)} online`}
                        </Btn>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

// HQ: every store's royalty status at a glance.
function AllOutlets({ stores, onOpen, selected }) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", marginBottom: 18 }}>
      {stores.map((o) => {
        const t = royaltyTerms(o);
        const { state, daysLeft } = royaltyState(t);
        const label = state === "active" ? "Active" : state === "locked" ? `Locked · ${daysLeft} days` : state === "soon" ? `Coming soon · ${monthLabel(t.start.slice(0, 7), { month: "short", year: "numeric" })}` : "No royalty";
        const tone = state === "active" ? "success" : state === "locked" ? "navy" : state === "soon" ? "info" : "muted";
        return (
          <button key={o.id} onClick={() => onOpen(o.id)} className="wb-row"
            style={{ textAlign: "left", background: "#fff", border: `1px solid ${o.id === selected ? C.teal : C.border}`, borderRadius: 12, padding: "12px 14px", cursor: "pointer" }}>
            <p style={{ fontWeight: 700, color: C.navy, fontSize: 14 }}>{shortName(o)}</p>
            <p style={{ fontSize: 12, color: C.textMute, margin: "2px 0 8px" }}>{t.start ? `${t.pct}% of profit from ${startLabel(t.start)}` : "—"}</p>
            <Badge tone={tone}>{label}</Badge>
          </button>
        );
      })}
    </div>
  );
}

function PayModal({ outlet, row, onClose, onSaved, toast }) {
  const [amount, setAmount] = useState(String(row.royalty));
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setErr("");
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt < 0) { setErr("Enter the amount received."); return; }
    if (!utr.trim()) { setErr("Enter the bank reference (UTR) of the payment."); return; }
    setBusy(true);
    try {
      await api.recordRoyaltyPayment({ outletId: outlet.id, month: row.month, profit: row.profit, amount: amt, utr: utr.trim() });
      toast && toast(`${monthLabel(row.month)} royalty from ${shortName(outlet)} marked paid`);
      await onSaved();
    } catch (e) { setErr(e.message || "Could not save."); setBusy(false); }
  };
  return (
    <Modal title={`Royalty received · ${monthLabel(row.month)}`} sub={`${shortName(outlet)} · profit ${money(row.profit)}`} onClose={onClose} width={420}>
      <label style={fieldLabel}>Amount received (₹)</label>
      <input style={field} type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <label style={{ ...fieldLabel, marginTop: 12 }}>Bank reference (UTR)</label>
      <input style={field} value={utr} onChange={(e) => setUtr(e.target.value)} autoFocus placeholder="e.g. 4321 0987 6543" />
      {err && <div style={{ background: C.redLt, color: C.red, fontSize: 12.5, fontWeight: 600, padding: "9px 12px", borderRadius: 9, marginTop: 14 }}>{err}</div>}
      <div className="flex justify-end gap-2" style={{ marginTop: 18 }}>
        <Btn variant="outline" small onClick={onClose}>Cancel</Btn>
        <Btn variant="success" small onClick={save} disabled={busy}>Mark paid</Btn>
      </div>
    </Modal>
  );
}

// Demo mode only: looks like Razorpay's checkout so the flow can be shown
// without real money. The live CRM opens Razorpay's own window instead.
function DemoCheckout({ outlet, row, onClose, onPaid }) {
  const [method, setMethod] = useState("upi");
  const [busy, setBusy] = useState(false);
  const opt = (k, label, sub) => (
    <button onClick={() => setMethod(k)} style={{ width: "100%", textAlign: "left", border: `1.5px solid ${method === k ? "#3395FF" : C.border}`,
      background: method === k ? "#F3F8FF" : "#fff", borderRadius: 10, padding: "10px 12px", marginBottom: 8, cursor: "pointer" }}>
      <b style={{ fontSize: 13.5, color: C.text }}>{label}</b><span style={{ display: "block", fontSize: 11.5, color: C.textMute }}>{sub}</span>
    </button>
  );
  return (
    <Modal title="Razorpay Checkout (demo)" sub={`Whites & Brights · Royalty · ${shortName(outlet)} · ${monthLabel(row.month)}`} onClose={onClose} width={400}>
      <div style={{ background: "#0B1F33", color: "#fff", borderRadius: 12, padding: "14px 16px", marginBottom: 14 }}>
        <p style={{ fontSize: 12, opacity: .75 }}>Amount to pay</p>
        <p style={{ fontSize: 28, fontWeight: 800 }}>{inr(row.royalty)}</p>
        <p style={{ fontSize: 11.5, opacity: .75 }}>6% of {money(row.profit)} profit</p>
      </div>
      {opt("upi", "UPI", "GPay, PhonePe, Paytm or any UPI app")}
      {opt("card", "Card", "Debit or credit card")}
      {opt("netbanking", "Netbanking", "All major banks")}
      <p style={{ fontSize: 11.5, color: C.red, fontWeight: 700, margin: "6px 0 12px" }}>DEMO: no money moves. The live CRM opens Razorpay's real window.</p>
      <Btn variant="success" onClick={async () => { setBusy(true); await new Promise((r) => setTimeout(r, 900)); await onPaid(method); }} disabled={busy}>
        {busy ? "Processing…" : `Pay ${inr(row.royalty)}`}
      </Btn>
    </Modal>
  );
}

// Every store's royalty at a glance: for the HQ Command Centre and the
// super admin's Dashboard. Fetches the payments itself.
export function RoyaltyOverviewCard({ outlets = [], orders = [], subscriptions = [], expenses = [], supplyOrders = [], onOpen }) {
  const [payments, setPayments] = useState([]);
  useEffect(() => { api.fetchRoyaltyPayments().then(setPayments).catch(() => {}); }, []);
  const stores = outlets.filter((o) => o.kind !== "virtual" && o.active !== false);
  const rows = stores.map((o) => royaltySummary(o, { orders, subscriptions, expenses, supplyOrders, payments }));
  if (!rows.some((r) => r.state !== "none")) return null;
  const due = rows.reduce((a, r) => a + r.due, 0);
  return (
    <Card style={{ marginBottom: 20 }}>
      <div className="flex items-center justify-between gap-2" style={{ flexWrap: "wrap", marginBottom: 12 }}>
        <div>
          <h3 style={{ fontWeight: 700, fontSize: 15, color: C.navy }}>Royalty</h3>
          <p style={{ color: C.textMute, fontSize: 12.5, marginTop: 2 }}>6% of each outlet's monthly profit, paid to HQ.{due > 0 ? ` ${inr(due)} due in total.` : ""}</p>
        </div>
        {onOpen && <Btn variant="outline" small onClick={onOpen}>Open Royalty</Btn>}
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        {rows.map((r) => {
          const tone = r.state === "active" ? (r.due > 0 ? "warn" : "success") : r.state === "locked" ? "navy" : r.state === "soon" ? "info" : "muted";
          return (
            <div key={r.outlet.id} style={{ background: C.paper, border: `1px solid ${C.borderSoft}`, borderRadius: 12, padding: "12px 14px" }}>
              <p style={{ fontWeight: 700, color: C.navy, fontSize: 14 }}>{r.name}</p>
              <p style={{ fontSize: 12, color: C.textMute, margin: "2px 0 8px" }}>{r.start ? `${r.pct}% from ${startLabel(r.start)}` : "—"}</p>
              <Badge tone={tone}>{royaltyStatusLabel(r)}</Badge>
              {r.state === "active" && (
                <p style={{ fontSize: 12.5, color: C.textMute, marginTop: 8 }}>
                  This month so far <b style={{ color: C.navy }}>{inr(r.thisMonth?.royalty || 0)}</b>
                  {r.due > 0 && <> · due <b style={{ color: C.amber }}>{inr(r.due)}</b></>}
                  {r.paidTotal > 0 && <> · paid <b style={{ color: C.green }}>{inr(r.paidTotal)}</b></>}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}
