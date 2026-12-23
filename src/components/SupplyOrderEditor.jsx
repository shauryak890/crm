import React, { useEffect, useMemo, useRef, useState } from "react";
import { Trash2, Plus } from "lucide-react";
import { C } from "../theme";
import { Btn } from "./ui";
import { inr } from "./SupplyPayment";
import { billV2, gstByRate, lineTotal, GST_RATES, COURIER_GST_PCT, DEFAULT_ITEM_GST } from "../lib/supplyBill";
import * as api from "../lib/api";

/* A supply order's lines and bill (new billing: GST per item, 18 % on
   courier, rounded to the rupee).
   • HQ, while the order is still "requested": change qty / unit / rate /
     GST % on any line (even one already priced), add or remove items,
     and set the courier. The outlet's own quantity stays visible.
   • Everyone else, or after approval: read-only, same numbers.          */
// Values typed in an open editor but not saved yet (a box saves when you
// leave it). HQ's Approve calls this first, so an order can never be
// approved with an older quantity, rate or courier than the one on screen.
const openEditors = new Map();
export async function flushSupplyEdits(orderId) {
  const flush = openEditors.get(orderId);
  if (flush) await flush();
}

export default function SupplyOrderEditor({ order, lines, editable, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [catalogue, setCatalogue] = useState([]);
  const [add, setAdd] = useState({ item_name: "", unit: "", qty: "1", unit_price: "", gst_pct: String(DEFAULT_ITEM_GST) });

  useEffect(() => { if (editable) api.fetchSupplyItems().then(setCatalogue).catch(() => {}); }, [editable]);

  const bill = useMemo(() => billV2(lines, order.courier_charge), [lines, order.courier_charge]);
  const byRate = useMemo(() => gstByRate(lines), [lines]);

  const drafts = useRef({});                    // { lineId: {field: typed}, courier: typed }
  const saving = useRef(Promise.resolve());     // the save in progress, if any
  const latest = useRef(null);
  latest.current = { lines, order, onChanged };
  const note = (id, field) => (e) => { drafts.current[id] = { ...drafts.current[id], [field]: e.currentTarget.value }; };

  const run = (fn) => {
    setErr(""); setBusy(true);
    const job = (async () => {
      try { await fn(); await onChanged(); } catch (e) { setErr(e.message || "Could not save."); throw e; } finally { setBusy(false); }
    })();
    saving.current = job;
    job.catch(() => {});                        // shown on screen; flush re-throws it
    return job;
  };

  useEffect(() => {
    if (!editable) return undefined;
    const flush = async () => {
      await saving.current.catch(() => {});   // a failed value is back in drafts, retried below
      const { lines: ls, order: o, onChanged: done } = latest.current;
      const typed = drafts.current; drafts.current = {};
      let changed = false;
      try {
        for (const l of ls) {
          const d = typed[l.id];
          if (!d) continue;
          const patch = Object.fromEntries(Object.entries(d).filter(([k, v]) => String(l[k] ?? "") !== String(v ?? "")));
          if (Object.keys(patch).length) { await api.updateSupplyLine(o.id, l.id, patch); changed = true; }
        }
        const c = typed.courier?.value;
        if (c !== undefined && Number(c || 0) !== Number(o.courier_charge || 0)) { await api.recalcSupplyOrder(o.id, { courier: Number(c || 0) }); changed = true; }
      } catch (e) { drafts.current = typed; throw e; }
      if (changed) await done();
    };
    openEditors.set(order.id, flush);
    return () => { if (openEditors.get(order.id) === flush) openEditors.delete(order.id); };
  }, [editable, order.id]);
  const saveLine = (l, patch) => {
    const left = { ...drafts.current[l.id] };
    Object.keys(patch).forEach((k) => delete left[k]);
    drafts.current[l.id] = left;
    const same = Object.entries(patch).every(([k, v]) => String(l[k] ?? "") === String(v ?? ""));
    if (!same) run(() => api.updateSupplyLine(order.id, l.id, patch)).catch(() => { drafts.current[l.id] = { ...patch, ...drafts.current[l.id] }; });
  };
  const pick = (name) => {
    const it = catalogue.find((c) => c.name === name);
    setAdd((a) => ({ ...a, item_name: name, unit: it?.unit || a.unit, unit_price: it?.price ? String(it.price) : a.unit_price }));
  };
  const addLine = () => run(async () => {
    if (!add.item_name.trim()) throw new Error("Enter the item name.");
    if (!(Number(add.qty) > 0)) throw new Error("Enter a quantity.");
    const it = catalogue.find((c) => c.name === add.item_name);
    await api.addSupplyLine(order.id, { ...add, category: it?.category });
    setAdd({ item_name: "", unit: "", qty: "1", unit_price: "", gst_pct: String(DEFAULT_ITEM_GST) });
  });

  // Explicit colour: the HQ page is dark, and read-only cells came out white.
  const cell = { padding: "6px 6px", fontSize: 12.5, verticalAlign: "middle", color: C.text };
  // Explicit text colour: the HQ page is dark and would make typed text white.
  const inp = (w) => ({ width: w, border: `1px solid ${C.border}`, borderRadius: 7, padding: "4px 6px", fontSize: 12.5, background: "#fff", color: C.text });
  const row = (k, v, strong = false) => (
    <div className="flex items-center justify-between" style={{ fontSize: strong ? 13.5 : 12.5, padding: "3px 0", fontWeight: strong ? 800 : 500, color: strong ? C.navy : C.text }}>
      <span style={{ color: strong ? C.navy : C.textMute }}>{k}</span><span>{v}</span>
    </div>
  );

  return (
    <div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr style={{ color: C.textMute, fontSize: 11.5, textAlign: "left" }}>
              {["Item", "Qty", "Unit", "Rate", "GST"].map((h) => <th key={h} style={{ ...cell, color: C.textMute }}>{h}</th>)}
              <th style={{ ...cell, color: C.textMute, textAlign: "right" }}>Amount</th>
              {editable && <th style={cell} />}
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const asked = l.requested_qty != null && Number(l.requested_qty) !== Number(l.qty);
              return (
                <tr key={`${l.id}:${l.qty}:${l.unit}:${l.unit_price}:${l.gst_pct}`} style={{ borderTop: `1px solid ${C.borderSoft}` }}>
                  <td style={cell}>
                    <span style={{ color: C.text, fontWeight: 600 }}>{l.item_name}</span>
                    {l.added_by_hq && <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 700, color: C.tealDark, background: C.tealLight, padding: "1px 6px", borderRadius: 99 }}>Added by HQ</span>}
                    {asked && <div style={{ fontSize: 11, color: C.amber, fontWeight: 600 }}>Outlet asked for {Number(l.requested_qty)}{l.unit ? ` ${l.unit}` : ""}</div>}
                  </td>
                  {editable ? (
                    <>
                      <td style={cell}><input type="number" min="0" step="any" defaultValue={l.qty} style={inp(62)} disabled={busy} onChange={note(l.id, "qty")}
                        onBlur={(e) => saveLine(l, { qty: e.currentTarget.value })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></td>
                      <td style={cell}><input defaultValue={l.unit || ""} style={inp(58)} disabled={busy} onChange={note(l.id, "unit")}
                        onBlur={(e) => saveLine(l, { unit: e.currentTarget.value.trim() })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></td>
                      <td style={cell}><input type="number" min="0" step="any" defaultValue={Number(l.unit_price) || ""} placeholder="₹ rate" disabled={busy} onChange={note(l.id, "unit_price")}
                        style={{ ...inp(80), borderColor: Number(l.unit_price) > 0 ? C.border : C.amber }}
                        onBlur={(e) => saveLine(l, { unit_price: e.currentTarget.value || 0 })} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} /></td>
                      <td style={cell}>
                        <select value={String(l.gst_pct ?? DEFAULT_ITEM_GST)} style={inp(62)} disabled={busy} onChange={(e) => saveLine(l, { gst_pct: e.target.value })}>
                          {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
                        </select>
                      </td>
                    </>
                  ) : (
                    <>
                      <td style={cell}>{Number(l.qty)}</td><td style={cell}>{l.unit || "—"}</td>
                      <td style={cell}>{Number(l.unit_price) > 0 ? inr(l.unit_price) : <span style={{ color: C.amber }}>to be priced</span>}</td>
                      <td style={cell}>{l.gst_pct ?? DEFAULT_ITEM_GST}%</td>
                    </>
                  )}
                  <td style={{ ...cell, textAlign: "right", fontWeight: 700, color: C.navy }}>{inr(lineTotal(l.qty, l.unit_price))}</td>
                  {editable && (
                    <td style={cell}>
                      <button title="Remove item" disabled={busy} onClick={() => confirm(`Remove ${l.item_name} from this order?`) && run(() => api.removeSupplyLine(order.id, l.id))}
                        style={{ border: "none", background: "none", color: C.red, cursor: "pointer", padding: 2 }}><Trash2 size={14} /></button>
                    </td>
                  )}
                </tr>
              );
            })}
            {editable && (
              <tr style={{ borderTop: `1px dashed ${C.border}` }}>
                <td style={cell}>
                  <input list={`supply-cat-${order.id}`} placeholder="Add an item…" value={add.item_name} style={inp(180)}
                    onChange={(e) => pick(e.target.value)} />
                  <datalist id={`supply-cat-${order.id}`}>{catalogue.map((c) => <option key={c.id} value={c.name} />)}</datalist>
                </td>
                <td style={cell}><input type="number" min="0" step="any" value={add.qty} style={inp(62)} onChange={(e) => setAdd({ ...add, qty: e.target.value })} /></td>
                <td style={cell}><input value={add.unit} placeholder="unit" style={inp(58)} onChange={(e) => setAdd({ ...add, unit: e.target.value })} /></td>
                <td style={cell}><input type="number" min="0" step="any" value={add.unit_price} placeholder="₹ rate" style={inp(80)} onChange={(e) => setAdd({ ...add, unit_price: e.target.value })} /></td>
                <td style={cell}>
                  <select value={add.gst_pct} style={inp(62)} onChange={(e) => setAdd({ ...add, gst_pct: e.target.value })}>
                    {GST_RATES.map((g) => <option key={g} value={g}>{g}%</option>)}
                  </select>
                </td>
                <td style={{ ...cell, textAlign: "right", color: C.textMute }}>{inr(lineTotal(add.qty, add.unit_price))}</td>
                <td style={cell}><Btn variant="outline" small icon={Plus} onClick={addLine} disabled={busy}>Add</Btn></td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-start justify-between gap-4" style={{ borderTop: `1px solid ${C.border}`, marginTop: 8, paddingTop: 10, flexWrap: "wrap" }}>
        <div style={{ fontSize: 12.5, color: C.textMute }}>
          {editable ? (
            <label className="flex items-center gap-2">Courier ₹
              <input key={`courier:${order.courier_charge}`} type="number" min="0" step="any" defaultValue={Number(order.courier_charge) || ""} placeholder="0" style={inp(90)} disabled={busy} onChange={note("courier", "value")}
                onBlur={(e) => {
                  const v = Number(e.currentTarget.value || 0);
                  delete drafts.current.courier;
                  if (v !== Number(order.courier_charge || 0)) run(() => api.recalcSupplyOrder(order.id, { courier: v })).catch(() => { drafts.current.courier = { value: v }; });
                }}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
              <span style={{ fontSize: 11.5 }}>(+{COURIER_GST_PCT}% GST)</span>
            </label>
          ) : null}
          {err && <p style={{ color: C.red, fontWeight: 600, marginTop: 6 }}>{err}</p>}
          {busy && <p style={{ marginTop: 6 }}>Saving…</p>}
        </div>
        <div style={{ minWidth: 260 }}>
          {row("Goods value", inr(bill.goods))}
          {bill.courier > 0 && row("Courier", inr(bill.courier))}
          {byRate.map((r) => r.gst > 0 && row(`GST ${r.pct}% on ${inr(r.base)}`, inr(r.gst)))}
          {bill.courierGst > 0 && row(`GST ${COURIER_GST_PCT}% on courier`, inr(bill.courierGst))}
          {bill.roundOff !== 0 && row("Round off", `${bill.roundOff > 0 ? "+" : "−"}${inr(Math.abs(bill.roundOff))}`)}
          <div style={{ borderTop: `1px solid ${C.borderSoft}`, marginTop: 4, paddingTop: 4 }}>{row("Total", inr(bill.total), true)}</div>
        </div>
      </div>
    </div>
  );
}
