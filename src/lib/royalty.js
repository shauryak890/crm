/* ── Royalty: what an outlet pays HQ each month ─────────────────────────
   Royalty = royalty % (6) of the month's profit, where profit is the same
   "Net" the Reports page shows: money collected that month (bills and plan
   sales) minus expenses and supplies received. A month with a loss owes
   nothing. Royalty only applies from the outlet's start month:
     • Phulwari Sharif → January 2027
     • RK Puram        → June 2027
   The start month and % live on the outlet (outlets.royalty_start /
   royalty_pct, from supabase/royalty.sql). Until that's run, the dates
   above are used by outlet name.                                         */
import { revenueEvents, costEvents } from "./aggregate";

const FALLBACK = [
  { test: (o) => /phulwari/i.test(o?.name || ""), start: "2027-01-01" },
  { test: (o) => /rk\s*puram/i.test(o?.name || "") || /RKP/i.test(o?.code || ""), start: "2027-06-01" },
];

export const monthKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}`;
};
export const monthLabel = (key, opts = { month: "long", year: "numeric" }) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-IN", opts);
};

// The outlet's royalty terms: { pct, start: "YYYY-MM-DD" | null }.
export function royaltyTerms(outlet) {
  if (!outlet || outlet.kind === "virtual") return { pct: 0, start: null };
  const pct = Number(outlet.royalty_pct) || 6;
  const start = outlet.royalty_start || FALLBACK.find((f) => f.test(outlet))?.start || null;
  return { pct, start: start ? String(start).slice(0, 10) : null };
}

// 'none' (no royalty), 'locked' (starts within ~6 weeks), 'soon' (later),
// or 'active'. daysLeft counts whole days to the start.
export function royaltyState(terms, now = new Date()) {
  if (!terms?.start) return { state: "none", daysLeft: null };
  const [y, m, d] = terms.start.split("-").map(Number);
  const start = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const daysLeft = Math.round((start - today) / 86400000);
  if (daysLeft <= 0) return { state: "active", daysLeft: 0 };
  return { state: daysLeft <= 45 ? "locked" : "soon", daysLeft };
}

const r2 = (n) => Math.round(n * 100) / 100;

// One row per month from the start month up to this month, newest first.
export function royaltyMonths({ outletId, terms, orders = [], subscriptions = [], expenses = [], supplyOrders = [], now = new Date() }) {
  if (!terms?.start) return [];
  const mine = (e) => !outletId || e.outlet_id === outletId;
  const revenue = revenueEvents(orders, subscriptions).filter(mine);
  const costs = costEvents(expenses, supplyOrders).filter(mine);
  const sums = new Map();
  const add = (key, k, v) => {
    const row = sums.get(key) || { collected: 0, costs: 0 };
    row[k] += v; sums.set(key, row);
  };
  revenue.forEach((e) => add(monthKey(e.date), "collected", e.amount));
  costs.forEach((e) => add(monthKey(e.date), "costs", e.amount));

  const rows = [];
  const [sy, sm] = terms.start.split("-").map(Number);
  const cur = monthKey(now);
  for (let y = sy, m = sm; `${y}-${String(m).padStart(2, "0")}` <= cur; m === 12 ? (y++, m = 1) : m++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const s = sums.get(key) || { collected: 0, costs: 0 };
    const profit = r2(s.collected - s.costs);
    rows.push({ month: key, collected: r2(s.collected), costs: r2(s.costs), profit, royalty: r2(Math.max(0, profit) * terms.pct / 100), current: key === cur });
  }
  return rows.reverse();
}

// One outlet's royalty at a glance, for HQ cards and Brighty:
// { outlet, name, pct, start, state, daysLeft, thisMonth, due, dueMonths, paidTotal }
export function royaltySummary(outlet, { orders = [], subscriptions = [], expenses = [], supplyOrders = [], payments = [] } = {}, now = new Date()) {
  const terms = royaltyTerms(outlet);
  const { state, daysLeft } = royaltyState(terms, now);
  const name = (outlet?.name || "").replace(/^Patna\s*-\s*/i, "") || "Outlet";
  const base = { outlet, name, pct: terms.pct, start: terms.start, state, daysLeft, thisMonth: null, due: 0, dueMonths: [], paidTotal: 0 };
  const mine = payments.filter((p) => p.outlet_id === outlet?.id);
  base.paidTotal = mine.reduce((a, p) => a + Number(p.amount || 0), 0);
  if (state !== "active") return base;
  const rows = royaltyMonths({ outletId: outlet.id, terms, orders, subscriptions, expenses, supplyOrders, now });
  const paid = new Set(mine.map((p) => String(p.month).slice(0, 7)));
  base.thisMonth = rows.find((r) => r.current) || null;
  base.dueMonths = rows.filter((r) => !r.current && r.royalty > 0 && !paid.has(r.month));
  base.due = base.dueMonths.reduce((a, r) => a + r.royalty, 0);
  return base;
}

// Short status line: "Locked · 10 days", "Coming soon · Jun 2027", "Active".
export function royaltyStatusLabel(s) {
  if (s.state === "active") return s.due > 0 ? `${s.dueMonths.length} month${s.dueMonths.length === 1 ? "" : "s"} due` : "Active · all paid";
  if (s.state === "locked") return `Locked · starts in ${s.daysLeft} day${s.daysLeft === 1 ? "" : "s"}`;
  if (s.state === "soon") return `Coming soon · ${monthLabel(s.start.slice(0, 7), { month: "short", year: "numeric" })}`;
  return "No royalty";
}
