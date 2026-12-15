// Counter-billing rules kept apart from the screen so they can be tested:
// which cart lines a laundry plan (subscription) may pay for, how much of
// the bill it covers, and spotting a bill that was already saved.

const norm = (s) => String(s || "").toLowerCase();

// A plan is bought for wash-and-fold style laundry by weight. It must never
// pay for dry cleaning, polish or steam press, even when those happen to be
// priced per kg in the catalogue.
const NOT_LAUNDRY = /dry\s*-?\s*cl|dry\s*clining|polish|steam|press(?!.*iron)|starch|darn|alter|stitch/;
const LAUNDRY = /laundry|wash/;
export function planCovers(line, category) {
  if (!line || line.unit !== "kg" || !(Number(line.weight_kg) > 0)) return false;
  const text = `${norm(category)} ${norm(line.product_name)} ${norm(line.service_type)}`;
  if (NOT_LAUNDRY.test(text)) return false;
  return LAUNDRY.test(text);
}

// How much of the bill the plan covers. Walks the cart in order and covers
// eligible kg until the plan's balance runs out (at each line's own ₹/kg,
// so express pricing is respected). `catOf(line)` gives the line's
// catalogue category. Returns { kg, amount, lines: Set of covered keys }.
export function planSplit(cart, remainingKg, usePlan, catOf = () => "") {
  const out = { kg: 0, amount: 0, keys: new Set(), eligibleKg: 0 };
  for (const i of cart || []) if (planCovers(i, catOf(i))) out.eligibleKg += Number(i.weight_kg);
  if (!usePlan || !(remainingKg > 0)) return out;
  let left = remainingKg;
  let amount = 0;
  for (const i of cart) {
    if (left <= 0) break;
    if (!planCovers(i, catOf(i))) continue;
    const w = Number(i.weight_kg);
    const covered = Math.min(left, w);
    amount += covered * (Number(i.line_total) / w);
    out.kg += covered;
    out.keys.add(i.key);
    left -= covered;
  }
  out.kg = Math.round(out.kg * 100) / 100;
  out.amount = Math.round(amount);
  return out;
}

const digits10 = (p) => { const d = String(p || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : d; };
const cancelled = (o) => norm(o.order_status) === "cancelled";

// A bill for the same phone and the same amount at the same outlet, saved
// in the last few minutes: almost certainly the same bill pressed twice.
export const DUPLICATE_WINDOW_MIN = 15;
export function recentSameBill(orders, draft, now = Date.now(), windowMin = DUPLICATE_WINDOW_MIN) {
  const ph = digits10(draft.phone);
  if (ph.length !== 10) return null;
  const total = Math.round(Number(draft.total) || 0);
  let best = null;
  for (const o of orders || []) {
    if (!o || cancelled(o) || o.channel === "app") continue;
    if (draft.outlet_id && o.outlet_id && o.outlet_id !== draft.outlet_id) continue;
    if (digits10(o.phone) !== ph || Math.round(Number(o.total) || 0) !== total) continue;
    const at = new Date(o.created_at).getTime();
    if (Number.isNaN(at) || now - at > windowMin * 60000 || at - now > 60000) continue;
    if (!best || at > new Date(best.created_at).getTime()) best = o;
  }
  return best;
}

// Pairs of saved bills that look like the same bill twice (same outlet,
// phone and total, a few minutes apart). Maps each later order's id to the
// earlier one, for a "possible duplicate" flag in Sales.
export function duplicateOf(orders, windowMin = DUPLICATE_WINDOW_MIN) {
  const map = new Map();
  const groups = new Map();
  for (const o of orders || []) {
    if (!o || cancelled(o) || o.channel === "app") continue;
    const ph = digits10(o.phone);
    if (ph.length !== 10) continue;
    const k = `${o.outlet_id || ""}|${ph}|${Math.round(Number(o.total) || 0)}`;
    (groups.get(k) || groups.set(k, []).get(k)).push(o);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    for (let i = 1; i < list.length; i++) {
      const gap = new Date(list[i].created_at) - new Date(list[i - 1].created_at);
      if (gap >= 0 && gap <= windowMin * 60000) map.set(list[i].id, list[i - 1]);
    }
  }
  return map;
}

// A fresh id for one bill, so a retry after a dropped connection can't save
// it twice (the database keeps one order per id).
export function newBillRef() {
  try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID(); } catch { /* fall through */ }
  return `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
