// Brand palette — pulled from the Whites & Brights logo (navy + teal),
// paired with a neutral modern-dashboard gray scale.
export const C = {
  // Brand
  navy: "#163A52",
  navyDark: "#0E2A3D",
  navyDeep: "#0A2231",
  navyLine: "#22506E",
  navyMute: "#7C97AA",
  teal: "#2BA9C7",
  tealDark: "#1E8BA3",
  tealLight: "#E7F4F8",
  tealMid: "#5FC4DA",
  tealSoft: "#F2F9FB",   // very pale wash for icon circles

  // Neutrals (modern dashboard)
  bg: "#F4F6F8",         // page background
  paper: "#FAFBFC",      // sections inside cards
  card: "#FFFFFF",
  border: "#E6EAEE",
  borderSoft: "#EFF2F5",
  text: "#0F2030",
  textMute: "#5C6B78",
  textFaint: "#92A0AC",

  // Status
  green: "#1FA971",
  greenLt: "#E4F6EE",
  red: "#E0484D",
  redLt: "#FBEAEB",
  amber: "#D8902A",
  amberLt: "#FBF1E0",
};

// Single, clean modern sans — no editorial serif anymore.
export const SANS    = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
export const DISPLAY = SANS;
export const SERIF   = SANS; // kept as alias so older imports don't break

// Motion — quick, modern, springy-ish but restrained.
export const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

// Existing standalone constants — unchanged.
export const KANBAN = [
  "Order Placed",
  "Picked up by Delivery Van",
  "Delivered at Plant",
  "Received at Plant",
  "Sorting & Processing",
  "Packing & Dispatch",
  "Out for Delivery",
  "Delivered",
];

// App-order lifecycle (channel='app'). SAME lowercase vocabulary the
// customer + driver apps read, so an outlet status change here flows live
// to both apps. Pickup/delivery transitions are driver-driven; the outlet
// owns the middle (at_outlet → washing → ready). Order matters: it's the
// progression shown left→right on the app Kanban board.
export const APP_LIFECYCLE = [
  "pending_pickup",
  "pickup_assigned",
  "picked_up",
  "at_outlet",
  "washing",
  "ready",
  "out_for_delivery",
  "delivered",
];

export const APP_LIFECYCLE_LABEL = {
  pending_pickup: "Pending pickup",
  pickup_assigned: "Driver assigned",
  picked_up: "Picked up",
  at_outlet: "At outlet",
  washing: "Washing",
  ready: "Ready",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};

export const SERVICE_TYPES = [
  "Laundry",
  "Ironing",
  "Laundry & Ironing",
  "Dry Clean",
  "Other Services",
];

export const PAYMENT_METHODS = ["UPI", "Cash", "Card", "Cheque"];

// Reasons a delivery date might be pushed back. Picked from a dropdown
// when an admin changes the delivery date, and used in the apology
// message sent to the customer.
export const DELAY_REASONS = [
  "Higher than usual order volume",
  "Staff not available",
  "Electricity / power issue at the outlet",
  "Machine breakdown / maintenance",
  "Delicate garment needs extra care time",
  "Stain removal taking longer than expected",
  "Delivery partner unavailable",
  "Outlet closed (holiday / emergency)",
  "Other",
];

// How many garments the plant can process in a single day. Used by the
// POS to stop a delivery date being booked past what we can actually
// turn around, so we don't over-promise and run late.
export const DAILY_CAPACITY = 250;

// Today (or today + n days) as a LOCAL YYYY-MM-DD. toISOString() is UTC,
// which in IST rolls back a day between midnight and 05:30.
export const localIsoDate = (days = 0, from = new Date()) => {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

// Last 10 digits of a phone — '+91 87579 38961', '08757938961' and
// '918757938961' all normalise to '8757938961'.
export const normPhone = (s) => {
  const digits = String(s || "").replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : digits;
};
// A usable Indian mobile: exactly 10 digits, optionally prefixed 0 / 91.
export const isValidPhone = (s) => {
  const d = String(s || "").replace(/\D/g, "");
  return /^[6-9]\d{9}$/.test(d) || /^0[6-9]\d{9}$/.test(d) || /^91[6-9]\d{9}$/.test(d);
};

export const isCancelled = (o) => String(o?.order_status || "").toLowerCase() === "cancelled";
export const isDelivered = (o) =>
  String(o?.order_status || "").toLowerCase() === "delivered" || o?.delivery_status === "Delivered";

// The date an order's collected money is attributed to. A fully paid
// order counts on the day it was paid (orders are often billed unpaid and
// settled at pickup); partial advances and legacy rows fall back to the
// day the order was created.
export const revenueDate = (o) => (o.payment_status === "Paid" && o.paid_at ? o.paid_at : o.created_at);

// Money actually collected on an order. Fully-paid orders have collected
// their whole total; "Partial" orders only the recorded advance; unpaid
// orders nothing. A cancelled order (walk-in "Cancelled" or app-order
// "cancelled") never counts toward revenue even if it was paid online —
// that money is owed back to the customer, not store income.
// One source of truth for every revenue calculation.
export const collected = (o) => {
  const status = String(o.order_status || "").toLowerCase();
  if (status === "cancelled") return 0;
  return o.payment_status === "Paid" ? Number(o.total || 0) : Number(o.amount_paid || 0);
};

// What's still owed on an order (never negative). Cancelled orders owe
// nothing — they're void, not outstanding.
export const balanceDue = (o) =>
  String(o.order_status || "").toLowerCase() === "cancelled" ? 0 : Math.max(0, Number(o.total || 0) - collected(o));
// What THIS outlet should still collect on an order. Orders booked through
// a virtual outlet (Keshri Nagar) are paid to HQ, so the outlet never
// chases that money.
export const outletDue = (o) => (o?.booked_outlet_id ? 0 : balanceDue(o));

// The order number staff and customers see: the per-outlet label
// ("RKP-883"), so each outlet's register runs without gaps. Falls back to
// the global order_no for rows from before per_outlet_order_numbers.sql.
export const orderRef = (o) => (o?.order_label || String(o?.order_no ?? ""));

// Resolve a scanned barcode or a typed number to orders.
//  • New barcodes carry the label: "RKP-883" (invoice) / "RKP-883-2" (tag).
//  • Tags printed earlier carry the bare global number: "876" / "876-2".
//  • A number typed by hand is the outlet number staff read off the
//    register, which for older orders is the same as the global number.
// Returns every match. More than one only happens for a super_admin
// typing a bare number that exists at two outlets.
export function findOrdersByRef(orders, raw) {
  const s = String(raw || "").trim().toUpperCase();
  const label = s.match(/^([A-Z][A-Z0-9]*)-(\d+)/);
  if (label) return orders.filter((o) => o.order_label === `${label[1]}-${label[2]}`);
  const num = (s.match(/\d+/) || [])[0];
  if (!num) return [];
  const byOutlet = orders.filter((o) => String(o.outlet_order_no) === num);
  return byOutlet.length ? byOutlet : orders.filter((o) => String(o.order_no) === num);
}

export const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

// One date style everywhere: "25 Oct 2026", "25 Oct", "25 Oct, 16:52".
// Date-only strings are read as local dates (see lib/period.js toDate).
const asDate = (v) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + "T00:00:00") : new Date(v));
export const fmtDate = (v) => (v ? asDate(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—");
export const fmtDay = (v) => (v ? asDate(v).toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) : "—");
export const fmtDateTime = (v) => (v ? asDate(v).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

// WhatsApp deep link for an Indian mobile (null when the number is unusable).
export function waLink(phone, text = "") {
  const d = String(phone || "").replace(/\D/g, "");
  const ten = d.length >= 10 ? d.slice(-10) : "";
  if (!/^[6-9]\d{9}$/.test(ten)) return null;
  return `https://wa.me/91${ten}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export const STORE = {
  name: "Whites & Brights",
  tagline: "Laundry · Dry Clean · Express Care",
  phone: "9308140181",
  address: "Patna · Bihar",
};
