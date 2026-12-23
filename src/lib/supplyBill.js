/* ── Supply order bill ─────────────────────────────────────────────────
   Two kinds of order:
     • Old orders (bill_version empty): items + courier + one GST % on
       (items + courier), stored as they were. Never recalculated this way.
     • New billing (bill_version 2):
         goods     = Σ qty × rate                  (each line to the paisa)
         GST       = Σ line × its GST %  +  18 % of courier
         total     = goods + courier + GST, rounded to the nearest rupee
         round off = total − (goods + courier + GST)
   The razorpay-supply-qr server function uses the same rules, so the QR
   amount always equals the total the CRM shows.                       */

export const COURIER_GST_PCT = 18;
export const DEFAULT_ITEM_GST = 18;
export const GST_RATES = [0, 5, 12, 18, 28];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const lineTotal = (qty, rate) => r2((Number(qty) || 0) * (Number(rate) || 0));

export function billV2(lines = [], courier = 0) {
  const goods = r2(lines.reduce((a, l) => a + lineTotal(l.qty, l.unit_price), 0));
  const itemGst = r2(lines.reduce((a, l) => a + r2(lineTotal(l.qty, l.unit_price) * (l.gst_pct == null ? DEFAULT_ITEM_GST : Number(l.gst_pct)) / 100), 0));
  const c = r2(courier);
  const courierGst = r2(c * COURIER_GST_PCT / 100);
  const gst = r2(itemGst + courierGst);
  const exact = r2(goods + c + gst);
  const total = Math.round(exact);
  return { goods, courier: c, itemGst, courierGst, gst, exact, roundOff: r2(total - exact), total };
}

// GST split by rate for the summary: [{ pct, base, gst }]
export function gstByRate(lines = [], courier = 0) {
  const m = new Map();
  const add = (pct, base) => {
    const row = m.get(pct) || { pct, base: 0, gst: 0 };
    row.base = r2(row.base + base); row.gst = r2(row.gst + r2(base * pct / 100)); m.set(pct, row);
  };
  lines.forEach((l) => add(l.gst_pct == null ? DEFAULT_ITEM_GST : Number(l.gst_pct), lineTotal(l.qty, l.unit_price)));
  return [...m.values()].sort((a, b) => b.pct - a.pct);
}

export const isBillV2 = (o) => Number(o?.bill_version) === 2;
