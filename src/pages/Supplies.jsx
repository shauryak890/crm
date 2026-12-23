import React, { useState, useEffect, useMemo, useCallback } from "react";
import { Search, Plus, Minus, Trash2, Send, PackagePlus, X, Clock, CheckCircle2 } from "lucide-react";
import { C, inr, fmtDate } from "../theme";
import * as api from "../lib/api";
import { PageHead, Card, Btn, Badge, IconCircle } from "../components/ui";
import { inr as supInr, SupplyBill, SupplyPaidBadge, PayQrButton } from "../components/SupplyPayment";
import SupplyOrderEditor from "../components/SupplyOrderEditor";
import { isBillV2 } from "../lib/supplyBill";

const STATUS_TONE = { requested: "warn", approved: "info", dispatched: "info", received: "success", cancelled: "danger" };
const STATUS_LABEL = { requested: "Requested", approved: "Approved by HQ", dispatched: "Dispatched", received: "Received", cancelled: "Cancelled" };

export default function Supplies({ profile, isSuperAdmin, outlets = [], billingOutletId, setBillingOutletId, toast, onChanged }) {
  const [items, setItems] = useState([]);
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [cart, setCart] = useState({});        // { itemId: qty }
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [history, setHistory] = useState([]); // [{ id, lines }], newest first

  // Outlet: open an order to see its lines (and what HQ changed).
  const [openItems, setOpenItems] = useState(null);
  const [itemLines, setItemLines] = useState([]);
  const toggleItems = async (o) => {
    if (openItems === o.id) { setOpenItems(null); return; }
    setOpenItems(o.id); setItemLines([]);
    try { setItemLines(await api.fetchSupplyOrderItems(o.id)); } catch { /* keep empty */ }
  };
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [it, ord] = await Promise.all([api.fetchSupplyItems(), api.fetchSupplyOrders()]);
      setItems(it); setOrders(ord);
      // Line items of the last 10 (non-cancelled) orders — for "repeat last
      // order" and to float the usual items to the top of the list.
      const recent = ord.filter((o) => o.status !== "cancelled").slice(0, 10);
      const lines = await Promise.all(recent.map((o) => api.fetchSupplyOrderItems(o.id).then((l) => ({ id: o.id, lines: l })).catch(() => ({ id: o.id, lines: [] }))));
      setHistory(lines);
    } catch (e) { toast && toast("Load error: " + e.message); }
    setLoading(false);
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const categories = useMemo(() => ["All", ...Array.from(new Set(items.map((i) => i.category))).sort()], [items]);
  // How often each item appears in recent orders → usual items first.
  const freq = useMemo(() => {
    const m = new Map();
    history.forEach((h) => h.lines.forEach((l) => m.set(l.item_name, (m.get(l.item_name) || 0) + 1)));
    return m;
  }, [history]);
  const visible = items.filter((i) =>
    (category === "All" || i.category === category) &&
    i.name.toLowerCase().includes(search.toLowerCase())
  ).sort((a, b) => (freq.get(b.name) || 0) - (freq.get(a.name) || 0));
  const lastOrder = history.find((h) => h.lines.length);
  const repeatLast = () => {
    if (!lastOrder) return;
    const byName = new Map(items.map((i) => [i.name, i]));
    const next = {};
    lastOrder.lines.forEach((l) => { const it = byName.get(l.item_name); if (it) next[it.id] = Number(l.qty) || 1; });
    setCart(next);
  };

  // Chemicals are quoted by HQ at order time, so their rates are never
  // shown to the outlet — only packaging carries a visible price.
  const isChemical = (it) => String(it.category || "").toLowerCase() === "chemical";
  const hasPrice = (it) => !isChemical(it) && it.price != null && Number(it.price) > 0;
  const setQty = (id, q) => setCart((c) => { const n = { ...c }; if (q <= 0) delete n[id]; else n[id] = q; return n; });
  const cartLines = Object.entries(cart).map(([id, qty]) => {
    const it = items.find((x) => x.id === id);
    if (!it) return null;
    // A chemical has no outlet-visible rate, so it contributes nothing to
    // the estimate — HQ prices it when they confirm the order.
    const price = hasPrice(it) ? Number(it.price) : 0;
    return { ...it, qty, line_total: Math.round(price * qty) };
  }).filter(Boolean);
  const cartTotal = cartLines.reduce((a, l) => a + l.line_total, 0);

  const submit = async () => {
    setErr("");
    if (cartLines.length === 0) { setErr("Add at least one item to reorder."); return; }
    const outletId = isSuperAdmin ? billingOutletId : null;
    if (isSuperAdmin && !outletId) { setErr("Pick which outlet this order is for."); return; }
    // The outlet picker is shared with POS / Subscriptions, so a value set
    // there silently carries over here — confirm before filing the order.
    if (isSuperAdmin) {
      const name = outlets.find((o) => o.id === outletId)?.name || "the selected outlet";
      if (!confirm(`Send this ${cartLines.length}-item reorder for ${name}?`)) return;
    }
    setBusy(true);
    try {
      await api.createSupplyOrder({
        // Chemicals go out unpriced (0) — HQ quotes them on confirmation,
        // same as any item whose price is "N/A" in the master catalogue.
        items: cartLines.map((l) => ({ item_name: l.name, category: l.category, unit: l.unit, qty: l.qty, unit_price: hasPrice(l) ? l.price : 0, line_total: l.line_total })),
        note,
        requester: profile?.name || profile?.email,
        outletId,
      });
      toast && toast("Supply order sent to HQ");
      setCart({}); setNote("");
      await load();
    } catch (e) { setErr(e.message || "Could not submit."); }
    setBusy(false);
  };

  const cancelOrder = async (o) => {
    if (!confirm(`Cancel supply order #${o.order_no}?`)) return;
    try { await api.updateSupplyOrderStatus(o.id, "cancelled"); toast && toast("Order cancelled"); await load(); }
    catch (e) { toast && toast("Could not cancel: " + e.message); }
  };

  return (
    <div>
      <PageHead title="Reorder Stock" sub="Order chemicals & packaging from HQ. Your request is sent to HQ for approval & dispatch. Prices shown exclude 18% GST; transportation charges may vary and are billed separately.">
        {isSuperAdmin && (
          <select value={billingOutletId || ""} onChange={(e) => setBillingOutletId(e.target.value)}
            style={{ border: `1px solid ${C.border}`, borderRadius: 11, padding: "8px 12px", fontSize: 13, fontWeight: 600, color: C.navy, background: "#fff" }}>
            <option value="">Order for outlet…</option>
            {outlets.filter((o) => o.active !== false).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        )}
      </PageHead>

      <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)" }}>
        {/* Catalogue */}
        <Card pad={false} style={{ display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 200px)" }}>
          <div style={{ padding: 16, borderBottom: `1px solid ${C.borderSoft}`, display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="flex items-center gap-2 rounded-xl" style={{ border: `1px solid ${C.border}`, padding: "9px 12px" }}>
              <Search size={15} color={C.textFaint} />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find an item…" style={{ border: "none", outline: "none", fontSize: 13.5, width: "100%", background: "transparent" }} />
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {categories.map((c) => (
                <button key={c} onClick={() => setCategory(c)} className="wb-press"
                  style={{ padding: "6px 12px", borderRadius: 99, fontSize: 12, fontWeight: 600, cursor: "pointer",
                    border: category === c ? "none" : `1px solid ${C.border}`, background: category === c ? C.navy : "#fff", color: category === c ? "#fff" : C.textMute }}>{c}</button>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: 8 }}>
            {loading ? <div style={{ padding: 30, textAlign: "center", color: C.textFaint }}>Loading…</div>
              : visible.length === 0 ? <div style={{ padding: 30, textAlign: "center", color: C.textFaint, fontSize: 13 }}>No items. Run supply_orders.sql to seed the master catalogue.</div>
              : visible.map((it) => {
                const q = cart[it.id] || 0;
                return (
                  <div key={it.id} className="flex items-center gap-3" style={{ padding: "10px 12px", borderTop: `1px solid ${C.borderSoft}` }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="flex items-center gap-2">
                        <p style={{ fontSize: 13.5, fontWeight: 600, color: C.navy }}>{it.name}</p>
                        {it.specification && <span style={{ fontSize: 11, color: C.textMute, background: C.bg, padding: "1px 7px", borderRadius: 99 }}>{it.specification}</span>}
                      </div>
                      <p style={{ fontSize: 11.5, color: C.textFaint, marginTop: 2 }}>
                        <b style={{ color: hasPrice(it) ? C.tealDark : C.amber }}>{hasPrice(it) ? inr(it.price) : "N/A"}</b>
                        {it.moq ? ` · MOQ ${it.moq}` : ""}
                      </p>
                    </div>
                    {q > 0 ? (
                      <div className="flex items-center gap-2">
                        <button onClick={() => setQty(it.id, q - 1)} style={roundBtn}><Minus size={13} /></button>
                        <input type="number" value={q} min={0} onChange={(e) => setQty(it.id, Math.max(0, Math.floor(+e.target.value || 0)))}
                          style={{ width: 44, textAlign: "center", border: `1px solid ${C.border}`, borderRadius: 8, padding: "5px 4px", fontSize: 13, fontWeight: 700 }} />
                        <button onClick={() => setQty(it.id, q + 1)} style={roundBtn}><Plus size={13} /></button>
                      </div>
                    ) : (
                      <Btn variant="outline" small icon={Plus} onClick={() => setQty(it.id, 1)}>Add</Btn>
                    )}
                  </div>
                );
              })}
          </div>
        </Card>

        {/* Cart / submit */}
        <Card pad={false} style={{ display: "flex", flexDirection: "column", maxHeight: "calc(100vh - 200px)" }}>
          <div style={{ padding: "16px 18px", borderBottom: `1px solid ${C.borderSoft}` }}>
            <div className="flex items-center justify-between gap-2">
              <h3 style={{ fontWeight: 700, fontSize: 15, color: C.navy }}>Your reorder · {cartLines.length} item{cartLines.length === 1 ? "" : "s"}</h3>
              {lastOrder && (
                <button onClick={repeatLast} title={`Fill the cart with supply order #${orders.find((o) => o.id === lastOrder.id)?.order_no || ""}`}
                  style={{ border: `1px solid ${C.border}`, background: "#fff", borderRadius: 8, padding: "5px 10px", fontSize: 12, fontWeight: 600, color: C.tealDark, cursor: "pointer" }}>
                  ↻ Repeat last order
                </button>
              )}
            </div>
          </div>
          <div style={{ flex: 1, overflowY: "auto" }}>
            {cartLines.length === 0 ? (
              <div className="flex flex-col items-center justify-center" style={{ padding: "40px 20px", color: C.textFaint, gap: 10 }}>
                <PackagePlus size={28} /><span style={{ fontSize: 13, textAlign: "center" }}>Add items on the left to build your reorder.</span>
              </div>
            ) : cartLines.map((l) => (
              <div key={l.id} className="flex items-center justify-between" style={{ padding: "11px 18px", borderTop: `1px solid ${C.borderSoft}` }}>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 13, fontWeight: 600, color: C.navy, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.name}</p>
                  <p style={{ fontSize: 11.5, color: C.textFaint }}>{l.qty} {l.unit} × {hasPrice(l) ? inr(l.price) : "N/A"}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span style={{ fontWeight: 700, fontSize: 13, color: hasPrice(l) ? C.navy : C.amber }}>{hasPrice(l) ? inr(l.line_total) : "N/A"}</span>
                  <button onClick={() => setQty(l.id, 0)} style={{ border: "none", background: C.redLt, color: C.red, width: 28, height: 28, borderRadius: 8, cursor: "pointer" }}><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
          </div>
          <div style={{ padding: 18, borderTop: `1px solid ${C.borderSoft}`, background: C.paper }}>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Note for HQ (optional) — e.g. urgent, running low on…"
              style={{ width: "100%", border: `1px solid ${C.border}`, borderRadius: 10, padding: "9px 11px", fontSize: 13, outline: "none", resize: "vertical", marginBottom: 10 }} />
            <div className="flex items-center justify-between" style={{ marginBottom: 4 }}>
              <span style={{ fontSize: 13, color: C.textMute }}>Estimated total</span>
              <span style={{ fontSize: 18, fontWeight: 800, color: C.navy }}>{inr(cartTotal)}</span>
            </div>
            <p style={{ fontSize: 11, color: C.textFaint, marginBottom: cartLines.some((l) => !hasPrice(l)) ? 4 : 12 }}>
              + 18% GST on items. Transportation charges may vary and are billed separately.
            </p>
            {cartLines.some((l) => !hasPrice(l)) && (
              <p style={{ fontSize: 11, color: C.amber, marginBottom: 12 }}>
                {cartLines.some((l) => isChemical(l))
                  ? "Chemicals are quoted by HQ — their cost is confirmed when your order is approved, and isn't included in the estimate above."
                  : 'Some items are priced "N/A" — HQ will confirm their cost.'}
              </p>
            )}
            {err && <div style={{ background: C.redLt, color: C.red, fontSize: 12.5, fontWeight: 600, padding: "9px 12px", borderRadius: 9, marginBottom: 10 }}>{err}</div>}
            <Btn variant="primary" icon={Send} full onClick={submit} disabled={busy}>Send order to HQ</Btn>
          </div>
        </Card>
      </div>

      {/* Past supply orders */}
      <div style={{ marginTop: 22 }}>
        <h3 style={{ fontWeight: 700, fontSize: 15, color: C.navy, marginBottom: 12 }}>{isSuperAdmin ? "All supply orders" : "Your supply orders"}</h3>
        <div className="flex flex-col gap-3">
          {orders.length === 0 ? (
            <Card><p style={{ color: C.textMute, fontSize: 13.5, padding: 6 }}>No supply orders yet.</p></Card>
          ) : orders.map((o) => (
            <Card key={o.id} hover>
              {/* read-only lines: what HQ priced or changed */}
              <div className="flex items-center justify-between gap-4" style={{ flexWrap: "wrap" }}>
                <div className="flex items-center gap-3">
                  <IconCircle icon={o.status === "received" ? CheckCircle2 : Clock} tone={o.status === "received" ? "green" : "amber"} size={40} />
                  <div>
                    <div className="flex items-center gap-2">
                      <span style={{ fontWeight: 700, color: C.navy, fontSize: 14.5 }}>Supply #{o.order_no}</span>
                      <Badge tone={STATUS_TONE[o.status] || "muted"}>{STATUS_LABEL[o.status] || o.status}</Badge>
                      <SupplyPaidBadge o={o} />
                    </div>
                    <p style={{ fontSize: 12, color: C.textFaint, marginTop: 2 }}>
                      {isSuperAdmin && o.outlet ? `${o.outlet.name} · ` : ""}{fmtDate(o.created_at)}{o.requester ? ` · ${o.requester}` : ""}
                    </p>
                    {o.note && <p style={{ fontSize: 12, color: C.textMute, marginTop: 3, fontStyle: "italic" }}>"{o.note}"</p>}
                    {o.hq_note && <p style={{ fontSize: 12, color: C.tealDark, marginTop: 3 }}>HQ: {o.hq_note}</p>}
                  </div>
                </div>
                <div className="flex items-center gap-3" style={{ flexWrap: "wrap" }}>
                  <SupplyBill o={o} compact />
                  <span style={{ fontWeight: 800, color: Number(o.total) > 0 ? C.navy : ["requested", "approved"].includes(o.status) ? C.amber : C.textFaint, fontSize: Number(o.total) > 0 ? 16 : 12.5 }}>
                    {Number(o.total) > 0 ? supInr(o.total)
                      // Only an order HQ is still working on is "awaiting a quote".
                      : ["requested", "approved"].includes(o.status) ? "Awaiting HQ quote" : "—"}
                  </span>
                  {!isSuperAdmin && <PayQrButton o={o} onPaid={() => { load(); onChanged && onChanged(); }} />}
                  {o.status === "requested" && !isSuperAdmin && (
                    <Btn variant="danger" small icon={X} onClick={() => cancelOrder(o)}>Cancel</Btn>
                  )}
                  {o.status === "dispatched" && (
                    <Btn variant="success" small icon={CheckCircle2} onClick={async () => {
                      try { await api.updateSupplyOrderStatus(o.id, "received"); toast && toast(`Supply #${o.order_no} marked received`); await load(); onChanged && onChanged(); }
                      catch (e) { toast && toast("Could not update: " + e.message); }
                    }}>Mark received</Btn>
                  )}
                  {isBillV2(o) && <Btn variant="ghost" small onClick={() => toggleItems(o)}>{openItems === o.id ? "Hide items" : "View items"}</Btn>}
                </div>
              </div>
              {openItems === o.id && (
                <div style={{ marginTop: 12, borderTop: `1px solid ${C.borderSoft}`, paddingTop: 10 }}>
                  {itemLines.length === 0 ? <p style={{ fontSize: 12.5, color: C.textFaint }}>Loading items…</p>
                    : <SupplyOrderEditor order={o} lines={itemLines} editable={false} onChanged={() => {}} />}
                </div>
              )}
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

const roundBtn = { border: "none", background: "#EEF2F5", color: "#163A52", width: 28, height: 28, borderRadius: 8, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center" };
