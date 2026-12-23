import { supabase } from "./supabase";
import { billV2, lineTotal, isBillV2, DEFAULT_ITEM_GST } from "./supplyBill";
import { collected, balanceDue } from "../theme";

/* ------------------------------------------------------------------ */
/*  Read helpers                                                       */
/* ------------------------------------------------------------------ */

// PostgREST caps every response at 1000 rows (Supabase's default
// max-rows), silently truncating anything bigger. Page through with
// .range() until a short page comes back. `build` must return a fresh
// query each call, with a stable ORDER BY so pages don't overlap.
const PAGE = 1000;
async function fetchAll(build) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

export async function fetchProducts() {
  const { data, error } = await supabase
    .from("products")
    .select("*")
    .eq("active", true)
    .order("name");
  if (error) throw error;
  return data;
}

export async function fetchAllProducts() {
  const { data, error } = await supabase
    .from("products")
    .select("*")
    .order("name");
  if (error) throw error;
  return data;
}

export async function fetchCustomers() {
  return fetchAll(() => supabase
    .from("customers")
    .select("*")
    .order("created_at", { ascending: false })
    .order("id"));
}

export async function fetchOrders() {
  return fetchAll(() => supabase
    .from("orders")
    .select("*")
    .order("order_no", { ascending: false }));
}

export async function fetchExpenses() {
  return fetchAll(() => supabase
    .from("expenses")
    .select("*")
    .order("spent_on", { ascending: false })
    .order("id"));
}

export async function fetchProfiles() {
  return fetchAll(() => supabase
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: false })
    .order("id"));
}

/* Customer-paid totals are derived from orders, not stored, so they
   always reconcile with real invoices. */
export function rollupCustomer(cust, orders) {
  // Match by customer_id first — the reliable link. Only fall back to a
  // name match for legacy orders that have NO customer_id at all (never
  // as an OR against an already-linked order), otherwise two different
  // customers who happen to share a name end up merged into each
  // other's totals/outstanding balance.
  const mine = orders.filter(
    (o) => o.customer_id === cust.id
      || (!o.customer_id && o.customer_name === `${cust.first_name} ${cust.last_name}`.trim())
  );
  // Cancelled orders are void: they add nothing to what the customer was
  // billed, so they can't inflate the outstanding balance either.
  const live = mine.filter((o) => String(o.order_status || "").toLowerCase() !== "cancelled");
  const total = live.reduce((a, o) => a + Number(o.total || 0), 0);
  const paid = live.reduce((a, o) => a + collected(o), 0);
  const rest = live.reduce((a, o) => a + balanceDue(o), 0);
  return { total, paid, rest, orders: mine };
}

/* ------------------------------------------------------------------ */
/*  Mutations                                                          */
/* ------------------------------------------------------------------ */
// The ONLY columns that exist on order_items. Any other key (UI flags
// like `key`, `original`, `addons`, the row `id`, `created_at`, …) must
// be dropped before insert/update or PostgREST rejects the whole batch
// with "Could not find the 'X' column in the schema cache".
const ORDER_ITEM_COLS = [
  "product_name", "service_type", "express", "qty",
  "weight_kg", "unit", "unit_price", "line_total",
];
function sanitizeOrderItem(it, orderId) {
  const row = { order_id: orderId };
  for (const c of ORDER_ITEM_COLS) {
    if (it[c] !== undefined) row[c] = it[c];
  }
  return row;
}

// `order.client_ref` is a one-time id for this bill (supabase/order_dedupe.sql).
// If the same bill arrives twice (Pay pressed twice, or a retry after the
// internet dropped), the database refuses the copy and we hand back the bill
// that was already saved, marked `reused`, instead of creating a second one.
let clientRefOff = false;
async function fillMissingItems(orderId, items) {
  if (!items?.length) return;
  const { count, error } = await supabase.from("order_items").select("id", { count: "exact", head: true }).eq("order_id", orderId);
  if (error || count) return;
  const { error: e2 } = await supabase.from("order_items").insert(items.map((i) => sanitizeOrderItem(i, orderId)));
  if (e2) throw e2;
}
export async function createOrder({ order, items }) {
  let row = clientRefOff ? { ...order, client_ref: undefined } : order;
  if (row.client_ref === undefined) { const { client_ref, ...rest } = row; row = rest; } // eslint-disable-line no-unused-vars
  let { data: created, error } = await supabase.from("orders").insert(row).select().single();

  // Database not updated yet: save without the id (the on-screen guard still applies).
  if (error && row.client_ref && /client_ref/i.test(error.message) && !/duplicate|unique/i.test(error.message)) {
    clientRefOff = true;
    const { client_ref, ...rest } = row; // eslint-disable-line no-unused-vars
    ({ data: created, error } = await supabase.from("orders").insert(rest).select().single());
  }
  // The same bill was already saved: return that one (and finish it if its items never arrived).
  if (error && row.client_ref && (error.code === "23505" || /duplicate|unique/i.test(error.message)) && /client_ref/i.test(`${error.message} ${error.details || ""}`)) {
    const { data: existing, error: e3 } = await supabase.from("orders").select("*").eq("client_ref", row.client_ref).maybeSingle();
    if (e3 || !existing) throw error;
    await fillMissingItems(existing.id, items);
    return { ...existing, reused: true };
  }
  if (error) throw error;

  if (items?.length) {
    const rows = items.map((i) => sanitizeOrderItem(i, created.id));
    const { error: e2 } = await supabase.from("order_items").insert(rows);
    if (e2) {
      // Roll back the order so we don't leave an orphan visible in Sales.
      const { error: e4 } = await supabase.from("orders").delete().eq("id", created.id);
      if (e4) {
        // Couldn't remove it: say so plainly. Retrying this same bill fills in
        // its items instead of creating a second order (when client_ref is on).
        throw new Error(`The bill was saved as #${created.order_label || created.order_no} but its items weren't. Press Pay again to finish it (it won't be billed twice), or ask your admin to check #${created.order_label || created.order_no}.`);
      }
      throw e2;
    }
  }
  return created;
}

export async function updateOrderStatus(id, order_status) {
  const { error } = await supabase
    .from("orders")
    .update({ order_status })
    .eq("id", id);
  if (error) throw error;
}

export async function updateOrderFields(id, fields) {
  const { error } = await supabase.from("orders").update(fields).eq("id", id);
  if (error) throw error;
}

// All line items for ONE order, with the fields the weigh-in modal needs.
export async function fetchItemsForOrder(orderId) {
  const { data, error } = await supabase
    .from("order_items")
    .select("id, product_name, unit, express, qty, weight_kg, est_weight_kg, unit_price, line_total")
    .eq("order_id", orderId)
    .order("id");
  if (error) throw error;
  return data;
}

// Weigh-in at the outlet: submit actual kg for each kg item. The RPC
// recomputes each line + the order subtotal/total (re-applying any coin/
// coupon discount), stamps weighed_at, and notifies the customer.
// items = [{ id, weight_kg }]
export async function applyActualWeights(orderId, items) {
  const { data, error } = await supabase.rpc("apply_actual_weights", {
    p_order_id: orderId,
    p_items: items,
  });
  if (error) throw error;
  if (data && data.success === false) throw new Error(data.error || "Could not save weights");
  return data;
}

/* ------------------------------------------------------------------ */
/*  Order editing + audit                                              */
/* ------------------------------------------------------------------ */

// Build a [{field, from, to}] diff of two flat objects, for the audit log.
export function diffFields(before, after, labels = {}) {
  const out = [];
  Object.keys(after).forEach((k) => {
    const a = before?.[k];
    const b = after[k];
    if (String(a ?? "") !== String(b ?? "")) {
      out.push({ field: labels[k] || k, from: a ?? null, to: b ?? null });
    }
  });
  return out;
}

// Write one audit row. `editor` = { id, name }.
// Best-effort: if the audit insert fails (e.g. RLS, or the order_edits
// table/migration isn't present), we DON'T blow up the core action that
// already succeeded. We log a console warning instead.
export async function logOrderEdit({ order_id, editor, kind = "edit", changes = [], note = null }) {
  try {
    const { error } = await supabase.from("order_edits").insert({
      order_id,
      edited_by: editor?.id || null,
      editor_name: editor?.name || null,
      kind,
      changes,
      note,
    });
    if (error) console.warn("order_edits log skipped:", error.message);
  } catch (e) {
    console.warn("order_edits log skipped:", e?.message || e);
  }
}

// Fetch the edit history for one order (newest first).
export async function fetchOrderEdits(orderId) {
  const { data, error } = await supabase
    .from("order_edits")
    .select("*")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

// Full edit of an existing sale: replace fields + (optionally) line items,
// stamp the audit columns, and write an order_edits row. `editor`={id,name}.
export async function updateOrderFull({ id, before, fields, items, editor }) {
  const changes = diffFields(before, fields, ORDER_FIELD_LABELS);

  const stamped = {
    ...fields,
    edited_at: new Date().toISOString(),
    edited_by: editor?.id || null,
    edited_by_name: editor?.name || null,
    edit_count: (Number(before?.edit_count) || 0) + 1,
  };
  const { error } = await supabase.from("orders").update(stamped).eq("id", id);
  if (error) throw error;

  // Reconcile line items if a new set was supplied. We UPDATE existing
  // rows in place and INSERT only genuinely new ones — no delete-then-
  // insert, so a failure can never wipe an order down to zero items.
  if (Array.isArray(items)) {
    const existing = items.filter((i) => i.id);          // had a real DB id
    const fresh = items.filter((i) => !i.id);            // added this edit
    const keepIds = existing.map((i) => i.id);

    // 1) Delete any original rows the editor removed (kept set excludes them).
    let del = supabase.from("order_items").delete().eq("order_id", id);
    if (keepIds.length) del = del.not("id", "in", `(${keepIds.join(",")})`);
    const { error: delErr } = await del;
    if (delErr) throw delErr;

    // 2) Update each surviving original row (qty / price may have changed).
    for (const it of existing) {
      const row = sanitizeOrderItem(it, id);
      const { error: upErr } = await supabase.from("order_items").update(row).eq("id", it.id);
      if (upErr) throw upErr;
    }

    // 3) Insert the brand-new rows.
    if (fresh.length) {
      const rows = fresh.map((i) => sanitizeOrderItem(i, id));
      const { error: insErr } = await supabase.from("order_items").insert(rows);
      if (insErr) throw insErr;
    }

    changes.push({ field: "items", from: "(previous)", to: `${items.length} item(s)` });
  }

  await logOrderEdit({ order_id: id, editor, kind: "edit", changes });
}

// Change just the delivery date, with a reason — logged separately.
export async function changeDeliveryDate({ id, before, due_date, reason, editor }) {
  const stamped = {
    due_date,
    delivery_changed_at: new Date().toISOString(),
    delivery_change_reason: reason || null,
    edited_at: new Date().toISOString(),
    edited_by: editor?.id || null,
    edited_by_name: editor?.name || null,
    edit_count: (Number(before?.edit_count) || 0) + 1,
  };
  const { error } = await supabase.from("orders").update(stamped).eq("id", id);
  if (error) throw error;
  await logOrderEdit({
    order_id: id,
    editor,
    kind: "delivery_date",
    changes: [{ field: "Delivery date", from: before?.due_date || null, to: due_date }],
    note: reason || null,
  });
}

// Mark that a delay notice was sent to the customer.
export async function markDelayNotified(id) {
  const { error } = await supabase
    .from("orders")
    .update({ delay_notified_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

export async function deleteOrder({ id, editor, before }) {
  // order_edits rows cascade-delete with the order, so the audit trail for
  // a deletion is written to the console AND kept on a best-effort basis
  // in order_edits with a null order_id (works once the FK allows it —
  // see supabase/order_delete_audit.sql). order_items cascade via FK.
  const snapshot = before ? {
    order_ref: before.order_label || before.order_no, customer: before.customer_name,
    total: before.total, amount_paid: before.amount_paid, outlet_id: before.outlet_id, created_at: before.created_at,
  } : null;
  try {
    const { error: logErr } = await supabase.from("order_edits").insert({
      order_id: null, edited_by: editor?.id || null, editor_name: editor?.name || null,
      kind: "delete", changes: snapshot ? [{ field: "order", from: snapshot, to: null }] : [], note: `Deleted order ${snapshot?.order_ref ?? id}`,
    });
    if (logErr) console.warn("delete audit skipped:", logErr.message, snapshot);
  } catch (e) { console.warn("delete audit skipped:", e?.message || e, snapshot); }
  const { error } = await supabase.from("orders").delete().eq("id", id);
  if (error) throw error;
}

const ORDER_FIELD_LABELS = {
  customer_name: "Customer", phone: "Phone", address: "Address",
  fulfilment: "Fulfilment", due_date: "Delivery date",
  subtotal: "Subtotal", discount_pct: "Discount %", tax_pct: "Tax %",
  total: "Total", amount_paid: "Amount paid",
  payment_method: "Payment method", payment_status: "Payment status",
  order_status: "Order status", notes: "Notes",
};

export async function createCustomer(c) {
  const { data, error } = await supabase
    .from("customers")
    .insert(c)
    .select()
    .single();
  if (!error) return data;
  // 23505 = unique_violation on (outlet_id, phone_norm). Someone (or
  // another tab / a stale customers list) already created this person —
  // fetch them and return so the POS upsert flow keeps moving.
  if (error.code === "23505" && c.phone) {
    const phoneNorm = String(c.phone).replace(/\D/g, "").slice(-10);
    if (phoneNorm.length === 10) {
      const { data: existing } = await supabase
        .from("customers")
        .select("*")
        .eq("phone_norm", phoneNorm)
        .limit(1)
        .maybeSingle();
      if (existing) return existing;
    }
  }
  throw error;
}

export async function updateCustomer(id, fields) {
  const { data, error } = await supabase.from("customers").update(fields).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Record that this year's birthday/anniversary wish went out, so other
// counters don't send a second one.
export async function markOccasionWished(customerId, kind, year) {
  const { error } = await supabase.from("customers").update({ [`${kind}_wished_year`]: year }).eq("id", customerId);
  if (error) throw error;
}

export async function deleteCustomer(id) {
  const { error } = await supabase.from("customers").delete().eq("id", id);
  if (error) throw error;
}

export async function createExpense(e) {
  const { data, error } = await supabase
    .from("expenses")
    .insert(e)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateExpense(id, fields) {
  const { error } = await supabase.from("expenses").update(fields).eq("id", id);
  if (error) throw error;
}

export async function deleteExpense(id) {
  const { error } = await supabase.from("expenses").delete().eq("id", id);
  if (error) throw error;
}

export async function createProduct(p) {
  const { data, error } = await supabase
    .from("products")
    .insert(p)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateProduct(id, fields) {
  const { error } = await supabase
    .from("products")
    .update(fields)
    .eq("id", id);
  if (error) throw error;
}

export async function deleteProduct(id) {
  const { error } = await supabase
    .from("products")
    .update({ active: false })
    .eq("id", id);
  if (error) throw error;
}

export async function fetchOrderItems() {
  return fetchAll(() => supabase
    .from("order_items")
    .select("product_name, qty, unit, order_id, unit_price")
    .order("id"));
}

// HQ: every line item with its parent order_id, so we can attribute
// services to outlets (via orders.outlet_id). Super_admin gets all rows.
export async function fetchAllOrderItems() {
  return fetchAll(() => supabase
    .from("order_items")
    .select("order_id, product_name, service_type, qty, weight_kg, unit, line_total")
    .order("id"));
}

export async function fetchOrderItemsForOrder(orderId) {
  const { data, error } = await supabase
    .from("order_items")
    .select("*")
    .eq("order_id", orderId)
    .order("id");
  if (error) throw error;
  return data;
}

// Upload a File to the order-photos bucket and return its public URL.
export async function uploadOrderPhoto(file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("order-photos")
    .upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  const { data } = supabase.storage.from("order-photos").getPublicUrl(path);
  return data.publicUrl;
}

// Upload a service/product image to the public service-images bucket and
// return its public URL (stored on products.image_url). Powers the
// customer app's service cards / detail page / recommended row.
export async function uploadServiceImage(file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("service-images")
    .upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  const { data } = supabase.storage.from("service-images").getPublicUrl(path);
  return data.publicUrl;
}

// Permanently delete the listed photos from the order-photos bucket.
// Accepts the public URLs we store in `orders.image_urls`.
export async function deleteOrderPhotos(urls) {
  if (!Array.isArray(urls) || !urls.length) return;
  const marker = "/order-photos/";
  const paths = urls
    .map((u) => {
      const i = String(u || "").indexOf(marker);
      return i >= 0 ? u.slice(i + marker.length) : null;
    })
    .filter(Boolean);
  if (!paths.length) return;
  const { error } = await supabase.storage.from("order-photos").remove(paths);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/*  HQ / multi-outlet (super_admin only — RLS enforces this)           */
/* ------------------------------------------------------------------ */
export async function fetchOutlets() {
  const { data, error } = await supabase
    .from("outlets")
    .select("*")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}

export async function createOutlet({ code, name, address, phone }) {
  const { data, error } = await supabase
    .from("outlets")
    .insert({ code, name, address, phone })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateOutlet(id, fields) {
  const { error } = await supabase.from("outlets").update(fields).eq("id", id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/*  Supply / stock ordering (outlet → HQ)                              */
/* ------------------------------------------------------------------ */

// The global master supply catalogue (chemicals + packaging).
export async function fetchSupplyItems() {
  const { data, error } = await supabase
    .from("supply_items")
    .select("*")
    .eq("active", true)
    .order("sort", { ascending: true })
    .order("name", { ascending: true });
  if (error) throw error;
  return data;
}

// Supply orders. RLS scopes: outlet sees its own, super_admin sees all.
export async function fetchSupplyOrders() {
  const { data, error } = await supabase
    .from("supply_orders")
    .select("*, outlet:outlets(name, code)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

export async function fetchSupplyOrderItems(orderId) {
  const { data, error } = await supabase
    .from("supply_order_items")
    .select("*")
    .eq("supply_order_id", orderId);
  if (error) throw error;
  return data;
}

// Raise a new supply order for the caller's outlet. `outletId` is only
// needed for a super_admin (who has no home outlet).
export async function createSupplyOrder({ items, note, requester, outletId }) {
  // New billing: GST per item (18 % until HQ changes it), rounded total.
  const bill = billV2(items.map((i) => ({ qty: i.qty, unit_price: i.unit_price, gst_pct: DEFAULT_ITEM_GST })), 0);
  const base = { requester: requester || null, note: note || null };
  if (outletId) base.outlet_id = outletId;   // super_admin path
  let { data: created, error } = await supabase.from("supply_orders")
    .insert({ ...base, bill_version: 2, total: bill.total, items_total: bill.goods, gst_amount: bill.gst, round_off: bill.roundOff })
    .select().single();
  if (error && /bill_version|items_total|round_off|schema cache|does not exist/i.test(error.message || "")) {
    // supply_order_editing.sql not run yet: old-style order.
    ({ data: created, error } = await supabase.from("supply_orders")
      .insert({ ...base, total: items.reduce((a, i) => a + Number(i.line_total || 0), 0) }).select().single());
  }
  if (error) throw error;

  const rows = items.map((i) => ({
    supply_order_id: created.id,
    item_name: i.item_name,
    category: i.category || null,
    unit: i.unit || null,
    qty: Number(i.qty) || 0,
    unit_price: Number(i.unit_price) || 0,
    line_total: Number(i.line_total) || 0,
  }));
  const { error: e2 } = await supabase.from("supply_order_items").insert(rows);
  if (e2) {
    await supabase.from("supply_orders").delete().eq("id", created.id);
    throw e2;
  }
  return created;
}

// HQ moves the order through the workflow (or an outlet cancels its own).
export async function updateSupplyOrderStatus(id, status, hq_note) {
  const patch = { status };
  if (hq_note !== undefined) patch.hq_note = hq_note;
  const { error } = await supabase.from("supply_orders").update(patch).eq("id", id);
  if (error) throw error;
}

// HQ quotes an unpriced supply line, then the order total is re-summed
// from its lines so it can't drift.
export async function priceSupplyOrderLine(orderId, lineId, unitPrice, qty) {
  const { error } = await supabase.from("supply_order_items")
    .update({ unit_price: unitPrice, line_total: Math.round(unitPrice * qty * 100) / 100 })
    .eq("id", lineId);
  if (error) throw error;
  await recalcSupplyOrder(orderId);
}

// Re-total a supply order from its lines plus courier and GST, so the CRM
// matches the invoice HQ emails: items + courier + GST% of (items + courier).
// `charges` = { courier, gstPct } to change them; omitted = keep current.
export async function recalcSupplyOrder(orderId, charges) {
  const lines = await fetchSupplyOrderItems(orderId);
  const { data: head, error: eh } = await supabase.from("supply_orders").select("*").eq("id", orderId).single();
  if (eh) throw eh;
  if (isBillV2(head)) {
    // New billing: GST per item + 18 % on courier, rounded to the rupee.
    const courier = Number(charges?.courier ?? head.courier_charge ?? 0) || 0;
    const b = billV2(lines, courier);
    const patch = { items_total: b.goods, courier_charge: b.courier, gst_amount: b.gst, courier_gst: b.courierGst, round_off: b.roundOff, total: b.total, gst_pct: 0 };
    const { error } = await supabase.from("supply_orders").update(patch).eq("id", orderId);
    if (error) throw error;
    return { ...patch, bill: b };
  }
  const items = Math.round(lines.reduce((a, l) => a + Number(l.line_total || 0), 0) * 100) / 100;
  const { data: cur, error: e0 } = await supabase.from("supply_orders").select("*").eq("id", orderId).single();
  if (e0) throw e0;
  const courier = Number(charges?.courier ?? cur.courier_charge ?? 0) || 0;
  const gstPct = Number(charges?.gstPct ?? cur.gst_pct ?? 0) || 0;
  const gst = Math.round((items + courier) * gstPct) / 100;
  const total = Math.round((items + courier + gst) * 100) / 100;
  const full = { total, items_total: items, courier_charge: courier, gst_pct: gstPct, gst_amount: gst };
  let { error } = await supabase.from("supply_orders").update(full).eq("id", orderId);
  // supply_payments.sql not run yet: keep the old behaviour (items only).
  if (error && /items_total|courier_charge|gst_pct|gst_amount|schema cache|does not exist/i.test(error.message || "")) {
    if (charges && (courier || gstPct)) throw new Error("Run supabase/supply_payments.sql first to add courier and GST.");
    ({ error } = await supabase.from("supply_orders").update({ total: items }).eq("id", orderId));
  }
  if (error) throw error;
  return full;
}

// HQ edits a line on a still-requested order: qty, unit, rate, GST %.
export async function updateSupplyLine(orderId, lineId, patch) {
  const { data: cur, error: e0 } = await supabase.from("supply_order_items").select("*").eq("id", lineId).single();
  if (e0) throw e0;
  const next = { ...cur, ...patch };
  const row = {
    qty: Number(next.qty) || 0, unit: next.unit || null,
    unit_price: Number(next.unit_price) || 0,
    gst_pct: next.gst_pct == null ? DEFAULT_ITEM_GST : Number(next.gst_pct),
    line_total: lineTotal(next.qty, next.unit_price),
  };
  // First change by HQ: keep the outlet's own quantity on record.
  if (cur.requested_qty == null && !cur.added_by_hq) row.requested_qty = cur.qty;
  const { error } = await supabase.from("supply_order_items").update(row).eq("id", lineId);
  if (error) throw error;
  return recalcSupplyOrder(orderId);
}

// HQ adds an item the outlet didn't ask for.
export async function addSupplyLine(orderId, { item_name, category, unit, qty, unit_price, gst_pct }) {
  if (!String(item_name || "").trim()) throw new Error("Enter the item name.");
  const { error } = await supabase.from("supply_order_items").insert({
    supply_order_id: orderId, item_name: String(item_name).trim(), category: category || null, unit: unit || null,
    qty: Number(qty) || 0, unit_price: Number(unit_price) || 0,
    gst_pct: gst_pct == null || gst_pct === "" ? DEFAULT_ITEM_GST : Number(gst_pct),
    line_total: lineTotal(qty, unit_price), added_by_hq: true,
  });
  if (error) throw error;
  return recalcSupplyOrder(orderId);
}

export async function removeSupplyLine(orderId, lineId) {
  const { error } = await supabase.from("supply_order_items").delete().eq("id", lineId);
  if (error) throw error;
  return recalcSupplyOrder(orderId);
}

// HQ moves an OLD still-requested order onto the new billing (GST per
// item, 18 % on courier, rounded). Nothing changes until HQ does this.
export async function switchSupplyToItemGst(orderId) {
  const lines = await fetchSupplyOrderItems(orderId);
  for (const l of lines) {
    const row = {};
    if (l.gst_pct == null) row.gst_pct = DEFAULT_ITEM_GST;
    if (l.requested_qty == null && !l.added_by_hq) row.requested_qty = l.qty;
    if (Object.keys(row).length) {
      const { error } = await supabase.from("supply_order_items").update(row).eq("id", l.id);
      if (error) throw error;
    }
  }
  const { error } = await supabase.from("supply_orders").update({ bill_version: 2, gst_pct: 0 }).eq("id", orderId);
  if (error) throw error;
  return recalcSupplyOrder(orderId);
}

// HQ records a supply payment made another way (bank transfer, cash).
export async function markSupplyPaid(orderId, method = "Bank transfer") {
  const { data: cur, error: e0 } = await supabase.from("supply_orders").select("total").eq("id", orderId).single();
  if (e0) throw e0;
  const { error } = await supabase.from("supply_orders")
    .update({ payment_status: "paid", paid_amount: cur.total, paid_at: new Date().toISOString(), payment_method: method })
    .eq("id", orderId);
  if (error) throw error;
}

// One-time Razorpay UPI QR for an approved supply order (server works out
// the amount). Returns { imageUrl, amount, breakdown }.
export async function getSupplyPaymentQr(supplyOrderId) {
  const { data, error } = await supabase.functions.invoke("razorpay-supply-qr", { body: { supply_order_id: supplyOrderId } });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep msg */ }
    throw new Error(msg || "Could not load the payment QR.");
  }
  if (!data?.success) { const e = new Error(data?.error || "Could not load the payment QR."); e.paid = !!data?.paid; throw e; }
  return { imageUrl: data.image_url, amount: data.amount, breakdown: data.breakdown };
}

// HQ reopens an approved, unpaid order to change its items. The open QR is
// cancelled first, so the outlet can't pay the old amount meanwhile.
export async function reopenSupplyOrder(orderId) {
  const { data: cur, error: e0 } = await supabase.from("supply_orders").select("*").eq("id", orderId).single();
  if (e0) throw e0;
  if (cur.payment_status === "paid") throw new Error("This order is already paid.");
  if (cur.status !== "approved") throw new Error("Only an approved order that hasn't been dispatched can be reopened.");
  if (cur.qr_id) {
    const { data, error } = await supabase.functions.invoke("razorpay-supply-qr", { body: { supply_order_id: orderId, action: "close" } });
    if (error) {
      let msg = error.message;
      try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep msg */ }
      throw new Error(msg || "Could not cancel the old payment QR.");
    }
    if (!data?.closed) throw new Error(data?.error || "Could not cancel the old payment QR.");
  }
  const { error } = await supabase.from("supply_orders").update({ status: "requested" }).eq("id", orderId).eq("status", "approved");
  if (error) throw error;
}

export async function fetchSupplyPaymentStatus(supplyOrderId) {
  const { data } = await supabase.from("supply_orders").select("payment_status").eq("id", supplyOrderId).maybeSingle();
  return data?.payment_status || null;
}

// ── Customer subscriptions ──────────────────────────────────────────
export async function fetchSubscriptionPlans() {
  const { data, error } = await supabase
    .from("subscription_plans")
    .select("*")
    .eq("active", true)
    .order("sort", { ascending: true });
  if (error) throw error;
  return data;
}

export async function fetchAllSubscriptionPlans() {
  const { data, error } = await supabase
    .from("subscription_plans")
    .select("*")
    .order("sort", { ascending: true });
  if (error) throw error;
  return data;
}

export async function createSubscriptionPlan(p) {
  const { data, error } = await supabase.from("subscription_plans").insert(p).select().single();
  if (error) throw error;
  return data;
}

export async function updateSubscriptionPlan(id, patch) {
  const { data, error } = await supabase.from("subscription_plans").update(patch).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Fetch every customer subscription. RLS scopes: outlet sees its own,
// super_admin sees all.
export async function fetchCustomerSubscriptions() {
  return fetchAll(() => supabase
    .from("customer_subscriptions")
    .select("*")
    .order("created_at", { ascending: false })
    .order("id"));
}

// Sell a plan to a customer. `outletId` is only needed for a super_admin
// (who has no home outlet). Blocked by a DB unique index if the customer
// already holds an active subscription.
export async function createCustomerSubscription({ customerId, plan, outletId }) {
  // Bake in any bonus weight (e.g. Elite's "5% Extra Wash") once, at sale
  // time, into the snapshotted limit — everywhere else in the app just
  // reads weight_limit_kg off this row, so the bonus is honoured
  // automatically at billing with no other code needing to know about it.
  const baseKg = Number(plan.weight_limit_kg) || 0;
  const bonusPct = Number(plan.bonus_weight_pct) || 0;
  const effectiveKg = Math.round(baseKg * (1 + bonusPct / 100) * 100) / 100;
  const row = {
    customer_id: customerId,
    plan_id: plan.id,
    plan_name: plan.name,
    price_paid: Number(plan.price) || 0,
    weight_limit_kg: effectiveKg,
  };
  if (outletId) row.outlet_id = outletId; // super_admin path
  const { data, error } = await supabase.from("customer_subscriptions").insert(row).select().single();
  if (error) throw error;
  return data;
}

// Deduct kg used against an active subscription (POS billing hook).
// Read-modify-write with a compare-and-swap on the old value, so two
// counters billing the same plan at once can't overwrite each other's
// deduction. Returns the new running total.
export async function useSubscriptionWeight(id, kgUsed) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: cur, error: readErr } = await supabase
      .from("customer_subscriptions").select("weight_used_kg").eq("id", id).single();
    if (readErr) throw readErr;
    const before = Number(cur.weight_used_kg) || 0;
    const next = Math.round((before + Number(kgUsed)) * 100) / 100;
    const { data, error } = await supabase
      .from("customer_subscriptions")
      .update({ weight_used_kg: next })
      .eq("id", id)
      .eq("weight_used_kg", cur.weight_used_kg)
      .select("id");
    if (error) throw error;
    if (data?.length) return next;          // swap won
  }
  throw new Error("Subscription balance changed elsewhere — please refresh and retry.");
}

export async function cancelCustomerSubscription(id) {
  const { error } = await supabase.from("customer_subscriptions").update({ status: "cancelled" }).eq("id", id);
  if (error) throw error;
}

// Retire a subscription that's genuinely finished — past its expiry date
// or fully used up. The DB never auto-flips `status`, and a partial unique
// index blocks a second row while one is still marked 'active', so a
// finished plan has to be closed out before the customer can buy again.
export async function expireCustomerSubscription(id) {
  const { error } = await supabase.from("customer_subscriptions").update({ status: "expired" }).eq("id", id);
  if (error) throw error;
}

// A super_admin's normal fetchOrders/fetchCustomers/fetchExpenses/
// fetchProfiles already return EVERY outlet's rows (RLS grants the
// bypass), so HQ reuses those — no separate "all outlets" query needed.

/* ------------------------------------------------------------------ */
/*  App channel — customer-app orders, drivers, tasks (Step 0)         */
/* ------------------------------------------------------------------ */

// App-placed orders (channel='app'). RLS already scopes to the outlet.
export async function fetchAppOrders() {
  const { data, error } = await supabase
    .from("orders")
    .select("*")
    .eq("channel", "app")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

// Live subscription to app orders for this outlet. Returns the channel so
// the caller can unsubscribe on unmount. `onChange` fires on any insert/
// update/delete to an `orders` row — the caller re-fetches to stay simple
// (RLS guarantees we only ever receive our own outlet's rows).
// `onStatus` receives the channel state ("SUBSCRIBED", "CHANNEL_ERROR",
// "TIMED_OUT", "CLOSED"). Each caller needs its own channel `name` —
// two subscriptions sharing one name would tear each other down.
export function subscribeAppOrders(onChange, onStatus, name = "app-orders") {
  const channel = supabase
    .channel(name)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "orders" },
      (payload) => onChange(payload)
    )
    .subscribe((status) => onStatus && onStatus(status));
  return channel;
}

export function unsubscribe(channel) {
  if (channel) supabase.removeChannel(channel);
}

export async function fetchDrivers() {
  const { data, error } = await supabase
    .from("drivers")
    .select("*")
    .eq("active", true)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}

// Driver-role accounts (people who signed up in the driver app). Used by
// the legacy "Link driver app" modal. RLS lets a super_admin/admin read
// profiles; we filter to role='driver'.
export async function fetchDriverAccounts() {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, name, email")
    .eq("role", "driver")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

// Driver signups awaiting approval AT THIS OUTLET (scoped server-side by
// the driver's chosen outlet code → requested_outlet_id; migration 0018).
// Excludes anyone already linked to a drivers row. Legacy no-code signups
// surface to every outlet as a fallback.
export async function fetchPendingDriverAccounts() {
  const { data, error } = await supabase.rpc("pending_driver_accounts");
  if (error) throw error;
  return data ?? [];
}

// The caller's own outlet (code + name) — for showing staff the join code
// to share with new drivers. (migration 0018)
export async function fetchMyOutlet() {
  const { data, error } = await supabase.rpc("my_outlet");
  if (error) throw error;
  return Array.isArray(data) ? data[0] || null : data || null;
}

// Link a drivers row to a driver-app auth account. Uses the
// link_driver_account RPC (migration 0016) which sets drivers.user_id AND
// backfills the driver's name/phone from their signup profile (only filling
// blanks), so the driver app — which reads the drivers row — shows their
// real details.
export async function linkDriverAccount(driverId, userId) {
  const { error } = await supabase.rpc("link_driver_account", {
    p_driver_id: driverId,
    p_user_id: userId,
  });
  if (error) throw error;
}

export async function createDriver({ name, phone }) {
  const { data, error } = await supabase
    .from("drivers")
    .insert({ name, phone })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// Approve a driver-app signup in one click: creates a drivers row for this
// outlet, copies the signup name/phone, and links it to the auth account
// (RPC approve_driver_account, migration 0017). Idempotent. Returns the
// drivers.id.
export async function approveDriverAccount(userId) {
  const { data, error } = await supabase.rpc("approve_driver_account", {
    p_user_id: userId,
  });
  if (error) throw error;
  return data;
}

// Tasks for the outlet, newest first, with the linked order's basics so
// Live Tracking can show "Driver → order #" without a second query.
export async function fetchTasks() {
  const { data, error } = await supabase
    .from("tasks")
    // orders(*) rather than naming order_label, so this keeps working
    // whether or not per_outlet_order_numbers.sql has been run yet.
    .select("*, order:orders(*)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

// Manager assigns a driver to an app order (manual assignment — the
// launch model). Writes a tasks row. For a PICKUP we nudge the order into
// pickup_assigned so the apps reflect it; for a DELIVERY we leave the
// status alone (it's 'ready' — the driver advances it to out_for_delivery
// when they collect from the outlet). outlet_id is stamped by the column
// DEFAULT (current_outlet_id()), so we don't send it.
export async function assignDriver({ order_id, driver_id, type = "pickup" }) {
  // Idempotent: if an OPEN task of this type already exists for this order,
  // don't create a duplicate (prevents flooding the driver with repeated
  // assignments + duplicate notifications when "Assign" is clicked twice).
  const { data: existing } = await supabase
    .from("tasks")
    .select("id, driver_id")
    .eq("order_id", order_id)
    .eq("type", type)
    .not("status", "in", "(done,cancelled)")
    .limit(1);

  let task = existing?.[0] ?? null;
  if (task) {
    // Already assigned. Allow re-pointing it to a different driver, but
    // never create a second row.
    if (driver_id && task.driver_id !== driver_id) {
      await supabase.from("tasks").update({ driver_id }).eq("id", task.id);
    }
  } else {
    const { data: created, error } = await supabase
      .from("tasks")
      .insert({ order_id, driver_id, type })
      .select()
      .single();
    if (error) throw error;
    task = created;
  }

  // Best-effort status bump (pickup only) + driver flag.
  if (type === "pickup") {
    await supabase.from("orders").update({ order_status: "pickup_assigned" }).eq("id", order_id);
  }
  if (driver_id) await supabase.from("drivers").update({ status: "on_task" }).eq("id", driver_id);
  return task;
}

export async function setDriverStatus(id, status) {
  const { error } = await supabase.from("drivers").update({ status }).eq("id", id);
  if (error) throw error;
}

export async function updateTaskStatus(id, status) {
  const { error } = await supabase.from("tasks").update({ status }).eq("id", id);
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/*  Offers / promo banners (HQ-managed, global — super_admin only)      */
/* ------------------------------------------------------------------ */

// Upload a banner image to the public offer-banners bucket, return its URL.
export async function uploadOfferBanner(file) {
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("offer-banners")
    .upload(path, file, { contentType: file.type || "image/jpeg" });
  if (error) throw error;
  const { data } = supabase.storage.from("offer-banners").getPublicUrl(path);
  return data.publicUrl;
}

export async function fetchOffers() {
  const { data, error } = await supabase
    .from("offers")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data;
}

// Create an offer. Expects all fields (the HQ form makes them mandatory):
// { image_url, description, coupon_code, discount_type, discount_value,
//   max_discount, min_order, is_active }
export async function createOffer(offer) {
  const { data, error } = await supabase
    .from("offers")
    .insert({ ...offer, coupon_code: String(offer.coupon_code || "").trim().toUpperCase() })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateOffer(id, patch) {
  const next = { ...patch };
  if (next.coupon_code != null) next.coupon_code = String(next.coupon_code).trim().toUpperCase();
  const { data, error } = await supabase
    .from("offers")
    .update(next)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteOffer(id) {
  const { error } = await supabase.from("offers").delete().eq("id", id);
  if (error) throw error;
}

/* ── Brighty ───────────────────────────────────────────────────
   Tables from supabase/assistant.sql. Every call throws the raw error so
   the UI can tell "table not created yet" apart from a real failure. */
export const isMissingTable = (e) => /assistant_(knowledge|questions)/i.test(e?.message || "") && /(does not exist|schema cache|not find)/i.test(e?.message || "");

export async function fetchAssistantKnowledge() {
  return fetchAll(() => supabase
    .from("assistant_knowledge")
    .select("*")
    .order("sort", { ascending: true })
    .order("id"));
}

export async function saveAssistantKnowledge(row) {
  const { id, ...fields } = row;
  const payload = { ...fields, updated_at: new Date().toISOString() };
  const q = id
    ? supabase.from("assistant_knowledge").update(payload).eq("id", id)
    : supabase.from("assistant_knowledge").insert(payload);
  const { data, error } = await q.select().single();
  if (error) throw error;
  return data;
}

export async function deleteAssistantKnowledge(id) {
  const { error } = await supabase.from("assistant_knowledge").delete().eq("id", id);
  if (error) throw error;
}

export async function createAssistantQuestion(q) {
  const { data, error } = await supabase.from("assistant_questions").insert(q).select().single();
  if (error) throw error;
  return data;
}

export async function fetchAssistantQuestions({ limit = 300 } = {}) {
  const { data, error } = await supabase
    .from("assistant_questions")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function updateAssistantQuestion(id, fields) {
  const { data, error } = await supabase.from("assistant_questions").update(fields).eq("id", id).select().single();
  if (error) throw error;
  return data;
}

// Attach the bill a "price to confirm" item went onto.
export async function linkAssistantQuestions(ids, order) {
  if (!ids?.length || !order?.id) return;
  const { error } = await supabase.from("assistant_questions")
    .update({ order_id: order.id, order_label: order.order_label || String(order.order_no || "") })
    .in("id", ids);
  if (error) throw error;
}

export async function markAssistantAnswersSeen(ids) {
  if (!ids?.length) return;
  const { error } = await supabase.from("assistant_questions").update({ seen_by_asker: true }).in("id", ids);
  if (error) throw error;
}

export function subscribeAssistantQuestions(onChange, name = "assistant-questions") {
  return supabase
    .channel(name)
    .on("postgres_changes", { event: "*", schema: "public", table: "assistant_questions" }, (payload) => onChange(payload))
    .subscribe();
}

/* ── Brighty: reference photos (supabase/assistant_v2.sql) ───── */
export const isMissingPhotos = (e) => /assistant_photos|assistant-photos|bucket not found/i.test(e?.message || "") && /(does not exist|schema cache|not find|not found)/i.test(e?.message || "");

export async function fetchAssistantPhotos({ withImages = false } = {}) {
  return fetchAll(() => supabase
    .from("assistant_photos")
    .select(withImages ? "id, knowledge_id, label, emb, emb_scale, image_url, source, added_by, added_by_name, created_at" : "id, knowledge_id, emb, emb_scale")
    .order("created_at", { ascending: false })
    .order("id"));
}

export async function uploadAssistantPhoto(blob) {
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from("assistant-photos").upload(path, blob, { contentType: "image/jpeg" });
  if (error) throw error;
  return supabase.storage.from("assistant-photos").getPublicUrl(path).data.publicUrl;
}

export async function saveAssistantPhoto(row) {
  const { data, error } = await supabase.from("assistant_photos").insert(row).select("id, knowledge_id, label, emb, emb_scale, image_url, source, added_by_name, created_at").single();
  if (error) throw error;
  return data;
}

export async function deleteAssistantPhoto(photo) {
  const { error } = await supabase.from("assistant_photos").delete().eq("id", photo.id);
  if (error) throw error;
  const path = String(photo.image_url || "").split("/assistant-photos/")[1];
  if (path) await supabase.storage.from("assistant-photos").remove([decodeURIComponent(path)]).catch(() => {});
}

export async function deleteAssistantQuestion(id) {
  const { error } = await supabase.from("assistant_questions").delete().eq("id", id);
  if (error) throw error;
}

/* ── Brighty: self-learning (supabase/assistant_v2.sql) ──────── */
export async function fetchAssistantLearning() {
  return fetchAll(() => supabase.from("assistant_learning").select("id, phrase, knowledge_id, picks, last_used").order("picks", { ascending: false }).order("id"));
}
export async function learnAssistant(phrase, knowledgeId) {
  const { error } = await supabase.rpc("assistant_learn", { p_phrase: phrase, p_knowledge: knowledgeId });
  if (error) throw error;
}
export async function deleteAssistantLearning(id) {
  const { error } = await supabase.from("assistant_learning").delete().eq("id", id);
  if (error) throw error;
}
// Generic live updates for a table (used for the assistant's price list).
export function subscribeTable(table, onChange, name = `table-${table}`) {
  return supabase
    .channel(name)
    .on("postgres_changes", { event: "*", schema: "public", table }, (payload) => onChange(payload))
    .subscribe();
}

/* ── Brighty: usage log (supabase/assistant_v3.sql) ──────────────────── */
// One row per question asked, so HQ sees what each outlet asks and what
// Brighty couldn't answer. Failing silently is fine: it's only a log.
let logOff = false;
export async function logAssistantAsk(row) {
  if (logOff) return;
  const { error } = await supabase.from("assistant_log").insert(row);
  if (error) { if (/assistant_log|schema cache|does not exist/i.test(error.message)) logOff = true; throw error; }
}
export async function fetchAssistantLog(days = 30) {
  const since = new Date(Date.now() - days * 864e5).toISOString();
  return fetchAll(() => supabase.from("assistant_log").select("id, outlet_id, asker, question, result, matched, missed_words, created_at")
    .gte("created_at", since).order("created_at", { ascending: false }).order("id"));
}

/* ── Leads & pickups (supabase/leads.sql) ─────────────────────────────── */
// Staff see their outlet's leads; HQ sees all (RLS). `leadsMissing` lets the
// screens say "run leads.sql" instead of showing a raw schema error.
export const leadsMissing = (e) => /leads|lead_events|schema cache|does not exist/i.test(e?.message || "");
export async function fetchLeads() {
  return fetchAll(() => supabase.from("leads").select("*").order("created_at", { ascending: false }).order("id"));
}
export async function fetchLeadEvents(leadId) {
  const { data, error } = await supabase.from("lead_events").select("*").eq("lead_id", leadId).order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}
// outletId is required for HQ (no home outlet); staff get their own by default.
export async function createLead(lead, { by_name } = {}) {
  const row = { ...lead };
  if (!row.outlet_id) delete row.outlet_id;
  const { data, error } = await supabase.from("leads").insert(row).select().single();
  if (error) throw error;
  await supabase.from("lead_events").insert({ lead_id: data.id, outcome: "created", note: lead.note || null, by_name: by_name || null });
  return data;
}
// Save a call outcome: the timeline row first, then the lead itself.
export async function logLeadOutcome(leadId, patch, event) {
  const { error: e1 } = await supabase.from("lead_events").insert({ lead_id: leadId, ...event });
  if (e1) throw e1;
  if (patch && Object.keys(patch).length) {
    const { data, error } = await supabase.from("leads").update(patch).eq("id", leadId).select().single();
    if (error) throw error;
    return data;
  }
  return null;
}
export async function updateLead(id, fields) {
  const { data, error } = await supabase.from("leads").update(fields).eq("id", id).select().single();
  if (error) throw error;
  return data;
}
export async function deleteLead(id) {
  const { error } = await supabase.from("leads").delete().eq("id", id);
  if (error) throw error;
}

/* ── App orders: staff cancel (supabase/app_order_followup.sql) ───────── */
// Cancels an app order that hasn't been picked up; refunds redeemed coins
// and closes the driver's task on the server. Throws with a readable message.
export async function staffCancelAppOrder(orderId, reason, byName) {
  const { data, error } = await supabase.rpc("staff_cancel_app_order", { p_order_id: orderId, p_reason: reason, p_by: byName || null });
  if (error) {
    if (/staff_cancel_app_order|schema cache|does not exist/i.test(error.message)) throw new Error("Cancelling needs a one-time database update (supabase/app_order_followup.sql).");
    throw error;
  }
  if (!data?.success) throw new Error(data?.error || "Could not cancel the order.");
  return data;
}

/* ------------------------------------------------------------------ */
/*  Royalty payments (outlet → HQ, 6 % of monthly profit)              */
/* ------------------------------------------------------------------ */
const royaltyTableMissing = (e) => /royalty_payments/i.test(e?.message || "") && /(does not exist|schema cache|not find)/i.test(e?.message || "");

export async function fetchRoyaltyPayments() {
  const { data, error } = await supabase.from("royalty_payments").select("*").order("month", { ascending: false });
  if (error) {
    if (royaltyTableMissing(error)) return [];   // supabase/royalty.sql not run yet
    throw error;
  }
  return data || [];
}

// HQ records that an outlet has paid a month's royalty. month: "YYYY-MM".
export async function recordRoyaltyPayment({ outletId, month, profit, amount, utr, note }) {
  const { data, error } = await supabase
    .from("royalty_payments")
    .insert({ outlet_id: outletId, month: `${month}-01`, profit, amount, utr: utr || null, note: note || null })
    .select()
    .single();
  if (error) {
    if (royaltyTableMissing(error)) throw new Error("Run supabase/royalty.sql first — the royalty table doesn't exist yet.");
    if (error.code === "23505") throw new Error("This month is already marked paid.");
    throw error;
  }
  return data;
}

// An outlet admin pays a month's royalty online. Asks the razorpay-royalty
// server function for a Razorpay Order, then opens Razorpay Checkout in the
// page. Resolves { paid: true, paymentId } when the customer completes it,
// { paid: false } if they close it. The month is recorded as paid by the
// razorpay-webhook function (order.paid), not by this page.
export async function payRoyaltyOnline({ outletId, month, amount, profit, outletName, email }) {
  const { data, error } = await supabase.functions.invoke("razorpay-royalty", {
    body: { outlet_id: outletId, month, amount, profit },
  });
  if (error) {
    let msg = error.message;
    try { const b = await error.context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep msg */ }
    throw new Error(msg || "Could not start the payment.");
  }
  if (!data?.success) throw new Error(data?.error || "Could not start the payment.");
  // Demo mode: no real Razorpay; the page shows a pretend checkout.
  if (data.demo) return { demo: true, amount: data.amount };

  await loadScript("https://checkout.razorpay.com/v1/checkout.js");
  return new Promise((resolve, reject) => {
    const rzp = new window.Razorpay({
      key: data.key_id,
      order_id: data.order_id,
      amount: Math.round(data.amount * 100),
      currency: "INR",
      name: "Whites & Brights",
      description: `Royalty · ${outletName || data.outlet_name} · ${month}`,
      prefill: email ? { email } : undefined,
      theme: { color: "#163A52" },
      handler: (resp) => resolve({ paid: true, paymentId: resp.razorpay_payment_id }),
      modal: { ondismiss: () => resolve({ paid: false }) },
    });
    rzp.on("payment.failed", (r) => reject(new Error(r?.error?.description || "Payment failed.")));
    rzp.open();
  });
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`) && window.Razorpay) return resolve();
    const s = document.createElement("script");
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error("Could not load Razorpay. Check the internet connection."));
    document.body.appendChild(s);
  });
}
