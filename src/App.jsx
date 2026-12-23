import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  LayoutDashboard, ShoppingCart, ReceiptText, Truck, Users as UsersIcon, UserCog,
  BarChart3, ClipboardList, Settings as SettingsIcon, Smartphone, MapPin, Search, Bell,
  Menu, Check, X, LogOut, Tag, Lock, Minimize2, PackagePlus, Wallet, BadgePercent, Sparkles, Megaphone, Percent,
} from "lucide-react";

import { C, DISPLAY, inr, collected, balanceDue, orderRef, localIsoDate, isDelivered, isCancelled, APP_LIFECYCLE_LABEL } from "./theme";
import { supabase, isConfigured } from "./lib/supabase";
import * as api from "./lib/api";
import { isToday } from "./lib/aggregate";
import { Logo, iconBtn } from "./components/ui";

import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import POS from "./pages/POS";
import Sales from "./pages/Sales";
import OrderStatus from "./pages/OrderStatus";
import Delivery from "./pages/Delivery";
import Customers from "./pages/Customers";
import Supplies from "./pages/Supplies";
import Subscriptions from "./pages/Subscriptions";
import Expenses from "./pages/Expenses";
import Reports from "./pages/Reports";
import Royalty from "./pages/Royalty";
import Users from "./pages/Users";
import Settings from "./pages/Settings";
import Catalogue from "./pages/Catalogue";
import AppOrders from "./pages/AppOrders";
import LiveTracking from "./pages/LiveTracking";
import Invoice from "./components/Invoice";
import DeliveryAlert from "./components/DeliveryAlert";
import GlobalSearch from "./components/GlobalSearch";
import HQPanel from "./pages/hq/HQPanel";
import Assistant from "./components/Assistant";
import Leads from "./pages/Leads";
import { needsAction as leadNeedsAction, missedAppPickup, leadFromAppOrder } from "./lib/leads";

const NAV = [
  { section: "Operations", items: [
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "pos", label: "Point of Sale", icon: ShoppingCart },
    { id: "sales", label: "Sales", icon: ReceiptText },
    { id: "orderstatus", label: "Order Status", icon: ClipboardList },
    { id: "delivery", label: "Delivery List", icon: Truck },
    { id: "leads", label: "Leads & Pickups", icon: Megaphone },
  ]},
  { section: "Directory", items: [
    { id: "customers", label: "Customers", icon: UsersIcon },
    { id: "supplies", label: "Reorder Stock", icon: PackagePlus },
    { id: "subscriptions", label: "Subscriptions", icon: BadgePercent },
    { id: "expenses", label: "Expenses", icon: Wallet },
  ]},
  { section: "Insights", items: [
    { id: "reports", label: "Reports", icon: BarChart3 },
    // Outlet owners (admins) and HQ only: it shows the outlet's profit.
    { id: "royalty", label: "Royalty", icon: Percent, adminOnly: true },
  ]},
  { section: "App Channel", items: [
    { id: "apporders", label: "App Orders", icon: Smartphone },
    { id: "tracking", label: "Live Tracking", icon: MapPin },
  ]},
  { section: "System", items: [
    { id: "catalogue", label: "Catalogue", icon: Tag, adminOnly: true },
    { id: "users", label: "System Users", icon: UserCog, adminOnly: true },
    { id: "settings", label: "Settings", icon: SettingsIcon },
  ]},
];

const ADMIN_VIEWS = new Set(["catalogue", "users", "royalty"]);
const VIEW_IDS = new Set(NAV.flatMap((g) => g.items.map((i) => i.id)));
const viewFromPath = () => {
  const p = typeof window !== "undefined" ? window.location.pathname.replace(/^\/+|\/+$/g, "") : "";
  return VIEW_IDS.has(p) ? p : "dashboard";
};

function AccessDenied() {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "60vh" }}>
      <div style={{ background: "#fff", border: `1px solid ${C.border}`, borderRadius: 18, padding: 32, maxWidth: 440, textAlign: "center" }}>
        <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 56, height: 56, borderRadius: 16, background: C.tealLight, marginBottom: 14 }}>
          <Lock size={26} color={C.tealDark} />
        </div>
        <h2 style={{ fontFamily: DISPLAY, fontSize: 18, fontWeight: 800, color: C.navy, marginBottom: 6 }}>Admin only</h2>
        <p style={{ color: C.textMute, fontSize: 13.5, lineHeight: 1.5 }}>This area is restricted to outlet admins. Ask an admin to sign in, or have them upgrade your role from System Users.</p>
      </div>
    </div>
  );
}

/* Missing-env guard ------------------------------------------------ */
function ConfigNeeded() {
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: C.navy }}>
      <div style={{ background: "#fff", borderRadius: 18, padding: 32, maxWidth: 560 }}>
        <h1 style={{ fontFamily: DISPLAY, fontSize: 20, fontWeight: 800, color: C.navy, marginBottom: 10 }}>Connect your database</h1>
        <p style={{ color: C.textMute, fontSize: 14, lineHeight: 1.6, marginBottom: 14 }}>
          The app can't find your Supabase keys. Create a <code style={{ background: "#EEF2F5", padding: "1px 6px", borderRadius: 6 }}>.env</code> file
          (copy <code style={{ background: "#EEF2F5", padding: "1px 6px", borderRadius: 6 }}>.env.example</code>) with:
        </p>
        <pre style={{ background: "#0E2A3D", color: "#CFE6EE", padding: 16, borderRadius: 12, fontSize: 12.5, overflowX: "auto" }}>{`VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJhbGci...`}</pre>
        <p style={{ color: C.textFaint, fontSize: 12.5, marginTop: 14 }}>On Netlify, add the same two variables under Site settings → Environment variables, then redeploy. Full steps are in README.md.</p>
      </div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  // The page lives in the URL path (/sales, /expenses …) so a refresh or
  // the browser's back button keeps you where you were.
  const [view, setView] = useState(() => viewFromPath());
  // A one-shot "open this page filtered like so" request, e.g. Dashboard
  // → Sales filtered to Unpaid. Pages read it as their initial state.
  const [navIntent, setNavIntent] = useState(null);
  const [sidebar, setSidebar] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);

  const [profile, setProfile] = useState(null);
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [orders, setOrders] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [subscriptions, setSubscriptions] = useState([]);
  const [subscriptionPlans, setSubscriptionPlans] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [orderItems, setOrderItems] = useState([]);
  const [outlets, setOutlets] = useState([]);
  const [supplyOrders, setSupplyOrders] = useState([]);
  const [leads, setLeads] = useState([]);
  const [leadsMissing, setLeadsMissing] = useState(false);
  const [leadsReady, setLeadsReady] = useState(false);     // first load finished
  const autoLeadTried = useRef(new Set());                  // app orders already turned into leads this session
  const [nowTick, setNowTick] = useState(() => Date.now()); // re-checks follow-ups that fall due
  const [billingOutletId, setBillingOutletId] = useState("");  // super-admin's chosen outlet for POS
  const [dashOutletId, setDashOutletId] = useState("");        // super-admin's Dashboard filter ("" = all outlets)
  const [loading, setLoading] = useState(true);
  const [invoiceOrder, setInvoiceOrder] = useState(null);
  const [focusMode, setFocusMode] = useState(false);
  const [customerQuery, setCustomerQuery] = useState(""); // pre-fills Customers search (from header search)
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantUnread, setAssistantUnread] = useState(0);
  // Ctrl+J (⌘J on Mac) opens / closes Brighty, the assistant, from any page.
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") { e.preventDefault(); setAssistantOpen((o) => !o); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // "Ask Brighty" buttons elsewhere (e.g. an empty POS search) open the panel.
  useEffect(() => {
    const onAsk = () => setAssistantOpen(true);
    window.addEventListener("wb:ask-brighty", onAsk);
    return () => window.removeEventListener("wb:ask-brighty", onAsk);
  }, []);

  // HQ is reached only via the URL hash #hq — there is no button or nav
  // link anywhere in the app. Even with the hash, it only opens for a
  // super_admin (and the database RLS independently enforces that).
  const [hash, setHash] = useState(() => (typeof window !== "undefined" ? window.location.hash : ""));
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    const onPop = () => { setView(viewFromPath()); setNavIntent(null); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Exit focus when leaving POS or when the user hits Escape.
  useEffect(() => { if (view !== "pos") setFocusMode(false); }, [view]);
  useEffect(() => {
    if (!focusMode) return;
    const onKey = (e) => { if (e.key === "Escape") setFocusMode(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode]);

  // tone: "success" | "error". Error toasts are inferred from the usual
  // "Could not… / …failed" wording when no tone is passed. A new toast
  // resets the timer so it can't be hidden early by the previous one's.
  const toastTimer = useRef(null);
  // opts.undo: a function — shows an "Undo" button and keeps the toast up
  // longer, so reversible actions don't need an "are you sure?" first.
  const toast = useCallback((m, tone, opts = {}) => {
    const t = tone || (/^(could not|load error|update failed|edit failed|delete failed|.*failed:)/i.test(m) ? "error" : "success");
    setToastMsg({ text: m, tone: t, undo: opts.undo || null, id: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), opts.undo ? 7000 : t === "error" ? 6000 : 3200);
  }, []);

  /* auth bootstrap */
  useEffect(() => {
    if (!isConfigured) { setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setAuthReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  /* data load */
  const refresh = useCallback(async () => {
    if (!session) return;
    setLoading(true);
    try {
      const [prod, cust, ord, exp, subs, plans, profs, items, outs, supply] = await Promise.all([
        api.fetchProducts(), api.fetchCustomers(), api.fetchOrders(),
        api.fetchExpenses(), api.fetchCustomerSubscriptions().catch((e) => { console.error("fetchCustomerSubscriptions failed:", e); toast("Could not load subscriptions: " + e.message); return []; }),
        api.fetchSubscriptionPlans().catch((e) => { console.error("fetchSubscriptionPlans failed:", e); toast("Could not load plans: " + e.message); return []; }),
        api.fetchProfiles(), api.fetchOrderItems(),
        api.fetchOutlets().catch((e) => { console.error("fetchOutlets failed:", e); toast("Could not load outlets: " + e.message); return []; }),
        api.fetchSupplyOrders().catch((e) => { console.error("fetchSupplyOrders failed:", e); return []; }),
      ]);
      setProducts(prod); setCustomers(cust); setOrders(ord);
      setExpenses(exp); setSubscriptions(subs); setSubscriptionPlans(plans); setProfiles(profs); setOrderItems(items); setOutlets(outs); setSupplyOrders(supply);
      setProfile(profs.find((p) => p.id === session.user.id) || null);
    } catch (e) {
      toast("Load error: " + e.message);
    }
    setLoading(false);
  }, [session, toast]);

  useEffect(() => { if (session) refresh(); }, [session, refresh]);

  // Leads load on their own so a missing table (leads.sql not run yet)
  // never blocks the rest of the app.
  const loadLeads = useCallback(async () => {
    try { setLeads(await api.fetchLeads()); setLeadsMissing(false); setLeadsReady(true); }
    catch (e) { if (api.leadsMissing(e)) setLeadsMissing(true); else console.warn("leads load failed:", e.message); }
  }, []);
  useEffect(() => {
    if (!session) return;
    loadLeads();
    let timer = null;
    const ch = api.subscribeTable("leads", (payload) => {
      if (payload?.eventType === "INSERT" && payload.new?.created_by && payload.new.created_by !== session.user.id) {
        toast(`New lead${payload.new.name ? " · " + payload.new.name : ""}: call ${payload.new.phone}`);
      }
      clearTimeout(timer);
      timer = setTimeout(loadLeads, 800);
    }, "app-shell-leads");
    const tick = setInterval(() => setNowTick(Date.now()), 60000);
    return () => { clearTimeout(timer); clearInterval(tick); api.unsubscribe(ch); };
  }, [session, loadLeads, toast]);
  const onLeadSaved = useCallback((l) => {
    if (!l) return;
    setLeads((p) => (p.some((x) => x.id === l.id) ? p.map((x) => (x.id === l.id ? { ...x, ...l } : x)) : [l, ...p]));
  }, []);
  const onLeadDeleted = useCallback((id) => setLeads((p) => p.filter((x) => x.id !== id)), []);

  // An app order whose pickup window passed without a pickup becomes a lead
  // to call (once — the database allows one lead per app order). Runs only
  // after leads have loaded, so it never duplicates an existing lead.
  useEffect(() => {
    if (!session || !leadsReady || leadsMissing || loading) return;
    const have = new Set(leads.map((l) => l.app_order_id).filter(Boolean));
    const due = orders.filter((o) => missedAppPickup(o, nowTick) && !have.has(o.id) && !autoLeadTried.current.has(o.id));
    if (!due.length) return;
    due.forEach((o) => autoLeadTried.current.add(o.id));
    (async () => {
      let made = 0;
      for (const o of due) {
        try { onLeadSaved(await api.createLead(leadFromAppOrder(o, orderRef(o)), { by_name: "Auto · missed app pickup" })); made++; }
        catch (e) {
          if (/app_order_id/i.test(e.message)) { console.warn("Missed-pickup leads need supabase/app_order_followup.sql"); break; }
          if (!/duplicate|unique/i.test(e.message)) console.warn("auto lead failed:", e.message);
        }
      }
      if (made) toast(`${made} missed app pickup${made === 1 ? "" : "s"} added to Leads & Pickups to call`);
    })();
  }, [session, leadsReady, leadsMissing, loading, orders, leads, nowTick, onLeadSaved, toast]);

  // Keep orders live across the whole app — status changes from the
  // customer/driver apps or another counter show up in Sales, Order
  // Status and the Delivery List without a reload. Changes are batched
  // (debounced) into one orders re-fetch; a brand-new app order also
  // gets a toast so it isn't missed while staff are on another page.
  useEffect(() => {
    if (!session) return;
    let timer = null;
    const ch = api.subscribeAppOrders((payload) => {
      if (payload?.eventType === "INSERT" && payload.new?.channel === "app") {
        toast(`New app order${payload.new.customer_name ? " from " + payload.new.customer_name : ""}`);
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        api.fetchOrders().then(setOrders).catch((e) => console.warn("live orders refresh failed:", e.message));
      }, 1500);
    }, null, "app-shell-orders");
    return () => { clearTimeout(timer); api.unsubscribe(ch); };
  }, [session, toast]);

  if (!isConfigured) return <ConfigNeeded />;
  if (!authReady) return <div style={{ height: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: C.textMute }}>Loading…</div>;
  if (!session) return <Login />;

  // ── HQ gate ─────────────────────────────────────────────────────────
  // Open the corporate HQ panel only when the URL hash is #hq AND the
  // signed-in user is a super_admin. Anyone else who types #hq is bounced
  // straight back to the normal app — they never even see it exists.
  const wantsHQ = hash === "#hq" || hash === "#/hq";
  if (wantsHQ) {
    // Still resolving the profile? Hold with a spinner rather than flashing.
    if (!profile) {
      return <div style={{ height: "100vh", display: "flex", alignItems: "center", justifyContent: "center", color: C.textMute }}>Loading…</div>;
    }
    if (profile.role === "super_admin") {
      return <HQPanel profile={profile} onExit={() => { window.location.hash = ""; }} />;
    }
    // Not authorised — quietly drop the hash and fall through to the app.
    if (typeof window !== "undefined" && window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }

  const go = (v, intent = null) => {
    if (v !== "customers") setCustomerQuery("");
    setNavIntent(intent ? { ...intent, view: v, id: Date.now() } : null);
    if (v !== view || window.location.pathname !== "/" + v) window.history.pushState(null, "", "/" + v + window.location.search);
    setView(v); setSidebar(false);
  };

  /* mutators — each returns true/false and refreshes on success */
  const onPay = async (order, items) => {
    try {
      const o = await api.createOrder({ order, items });
      toast(o.reused ? `This bill was already saved as #${orderRef(o)}. It was not billed twice.` : `Order #${orderRef(o)} billed · ${inr(o.total)}`);
      await refresh();
      setInvoiceOrder(o);
      return o;
    } catch (e) {
      toast("Could not save order: " + schemaHint(e));
      return false;
    }
  };
  // Returns true when the change went through (false = blocked/cancelled),
  // so callers like the barcode scanner can report accurately.
  const onStatus = async (id, status) => {
    const o = orders.find((x) => x.id === id);
    // App orders must be weighed before they're marked "At outlet" — the
    // weigh-in recomputes the bill from actual kg. Only App Orders has the
    // weigh-in modal, so block the shortcut from Sales / Order Status.
    if (status === "at_outlet" && o?.channel === "app" && !o.weighed_at) {
      toast(`Weigh #${orderRef(o)} in App Orders first — the bill is based on actual kg.`, "error");
      return false;
    }
    const delivering = String(status).toLowerCase() === "delivered";
    // Only ask first when the step can't be undone (photos get deleted) or
    // money is still owed; otherwise just do it and offer Undo.
    if (delivering && o && (o.image_urls?.length || balanceDue(o) > 0) && !confirm(`Mark #${orderRef(o)} as delivered?`
        + (o.image_urls?.length ? `

Its ${o.image_urls.length} damage photo(s) will be permanently deleted.` : "")
        + (balanceDue(o) > 0 ? `

${inr(balanceDue(o))} is still unpaid on this order.` : ""))) {
      return false;
    }
    setOrders((p) => p.map((x) => (x.id === id ? { ...x, order_status: status, ...(delivering ? { delivery_status: "Delivered" } : {}) } : x)));
    try {
      // Walk-in orders use "Delivered"; app orders use "delivered". Treat
      // both as the terminal state that clears the prior-damage record.
      if (delivering) {
        // Once an order is delivered, the prior-damage record has served
        // its purpose. Wipe the photos from Storage and clear both
        // columns in one update. The DB has a safety-net trigger too.
        if (o?.image_urls?.length) {
          try { await api.deleteOrderPhotos(o.image_urls); } catch {/* best-effort */}
        }
        await api.updateOrderFields(id, {
          order_status: status,
          delivery_status: "Delivered",
          damage_note: null,
          image_urls: [],
          delivered_at: new Date().toISOString(),
        });
        await refresh();
      } else {
        await api.updateOrderStatus(id, status);
      }
      if (o) {
        const label = o.channel === "app" ? (APP_LIFECYCLE_LABEL[status] || status) : status;
        const canUndo = !(delivering && o.image_urls?.length);
        toast(`#${orderRef(o)} → ${label}`, "success", canUndo ? { undo: async () => {
          const back = { order_status: o.order_status };
          if (delivering) Object.assign(back, { delivery_status: o.delivery_status, delivered_at: o.delivered_at || null, damage_note: o.damage_note || null });
          setOrders((p) => p.map((x) => (x.id === id ? { ...x, ...back } : x)));
          try { await api.updateOrderFields(id, back); toast(`#${orderRef(o)} moved back to ${o.order_status}`); }
          catch (e) { toast("Undo failed: " + e.message); refresh(); }
        } } : {});
      }
      return true;
    } catch (e) {
      toast("Update failed: " + e.message);
      refresh();
      return false;
    }
  };
  // Record money received against an order. Keeps amount_paid in step so
  // revenue (which reads collected money) stays accurate, and stamps
  // paid_at the moment the order becomes fully paid.
  const onCollectPayment = async ({ order: o, amount, method }) => {
    const total = Number(o.total) || 0;
    const amount_paid = Math.min(total, collected(o) + Number(amount));
    const payment_status = amount_paid >= total ? "Paid" : amount_paid > 0 ? "Partial" : "Unpaid";
    const fields = {
      payment_status, amount_paid, payment_method: method,
      paid_at: payment_status === "Paid" ? new Date().toISOString() : null,
    };
    try {
      await api.updateOrderFields(o.id, fields);
      setOrders((p) => p.map((x) => (x.id === o.id ? { ...x, ...fields } : x)));
      const before = { payment_status: o.payment_status, amount_paid: o.amount_paid, payment_method: o.payment_method, paid_at: o.paid_at || null };
      toast(`${inr(amount)} received on #${orderRef(o)}${payment_status === "Paid" ? " · fully paid" : ""}`, "success", { undo: async () => {
        try {
          await api.updateOrderFields(o.id, before);
          setOrders((p) => p.map((x) => (x.id === o.id ? { ...x, ...before } : x)));
          toast(`Payment on #${orderRef(o)} undone`);
        } catch (e) { toast("Undo failed: " + e.message); }
      } });
      return true;
    } catch (e) { toast("Could not record payment: " + e.message); return false; }
  };
  const onResetPayment = async (o) => {
    const fields = { payment_status: "Unpaid", amount_paid: 0, paid_at: null };
    try {
      await api.updateOrderFields(o.id, fields);
      setOrders((p) => p.map((x) => (x.id === o.id ? { ...x, ...fields } : x)));
      toast(`#${orderRef(o)} reset to unpaid`);
      return true;
    } catch (e) { toast("Could not reset payment: " + e.message); return false; }
  };
  // who is making the edit — stamped into the audit trail
  const editor = { id: profile?.id || session.user.id, name: profile?.name || session.user.email };
  const onEditOrder = async ({ id, before, fields, items }) => {
    try {
      await api.updateOrderFull({ id, before, fields, items, editor });
      toast(`Order #${orderRef(before)} updated`);
      await refresh();
      return true;
    } catch (e) { toast("Edit failed: " + e.message); return false; }
  };
  const onDeleteOrder = async (o) => {
    if (!confirm(`Delete order #${orderRef(o)} permanently? This cannot be undone.`)) return;
    try {
      if (o.image_urls?.length) { try { await api.deleteOrderPhotos(o.image_urls); } catch {/* best effort */} }
      await api.deleteOrder({ id: o.id, editor, before: o });
      toast(`Order #${orderRef(o)} deleted`);
      await refresh();
    } catch (e) { toast("Delete failed: " + e.message); }
  };
  const onChangeDeliveryDate = async ({ id, before, due_date, reason }) => {
    try {
      await api.changeDeliveryDate({ id, before, due_date, reason, editor });
      toast(`Delivery date updated for #${orderRef(before)}`);
      await refresh();
      return true;
    } catch (e) { toast("Could not update date: " + e.message); return false; }
  };
  const onMarkDelayNotified = async (id) => {
    try { await api.markDelayNotified(id); await refresh(); } catch {/* best-effort */}
  };
  // Birthday/anniversary columns come from supabase/occasions.sql — if it
  // hasn't been run yet, say so instead of a raw schema-cache error.
  const schemaHint = (e) => (/birthday|anniversary|wished_year|occasion_offer/i.test(e.message) && /column|schema/i.test(e.message)
    ? "Birthday/anniversary fields need a one-time database update (supabase/occasions.sql)." : e.message);
  const onUpdateCustomer = async (id, fields, msg = "Customer updated") => {
    try {
      const updated = await api.updateCustomer(id, fields);
      setCustomers((p) => p.map((c) => (c.id === id ? { ...c, ...updated } : c)));
      if (msg) toast(msg);
      return true;
    } catch (e) { toast("Could not update: " + schemaHint(e)); return false; }
  };
  const onMarkWished = async (c, kind, year) => {
    setCustomers((p) => p.map((x) => (x.id === c.id ? { ...x, [`${kind}_wished_year`]: year } : x)));
    try { await api.markOccasionWished(c.id, kind, year); }
    catch (e) { toast("Could not save that the wish was sent: " + schemaHint(e)); }
  };
  const onAddCustomer = async (c) => {
    try { await api.createCustomer(c); toast("Customer added"); await refresh(); return true; }
    catch (e) { toast("Could not add: " + schemaHint(e)); return false; }
  };
  // Quick-add a brand-new product from the POS counter (admin only).
  // Saves to the catalogue and returns the created product so the POS can
  // drop it straight into the cart.
  const onQuickAddProduct = async (p) => {
    try {
      const created = await api.createProduct(p);
      toast(`"${created.name}" added to catalogue`);
      await refresh();
      return created;
    } catch (e) {
      toast("Could not add product: " + e.message);
      return null;
    }
  };
  const onAddExpense = async (e) => {
    try { await api.createExpense(e); toast("Expense added"); await refresh(); return true; }
    catch (err) { toast("Could not add: " + err.message); return false; }
  };
  const onUpdateExpense = async (id, fields) => {
    try { await api.updateExpense(id, fields); toast("Expense updated"); await refresh(); return true; }
    catch (err) { toast("Could not update: " + err.message); return false; }
  };
  const onDeleteExpense = async (e) => {
    if (!confirm(`Delete expense ${e.expense_no || ""} "${e.title}" (${inr(e.amount)})? This cannot be undone.`)) return false;
    try { await api.deleteExpense(e.id); toast("Expense deleted"); await refresh(); return true; }
    catch (err) { toast("Could not delete: " + err.message); return false; }
  };
  // Deduct kg from a customer's active subscription after a POS sale bills
  // against it. Called with the subscription row + the kg consumed by
  // this order; the CRM keeps a local optimistic update so the POS badge
  // reflects the new balance immediately, then reconciles on refresh.
  const onUseSubscription = async (sub, kgUsed) => {
    setSubscriptions((p) => p.map((s) => (s.id === sub.id ? { ...s, weight_used_kg: Number(s.weight_used_kg) + kgUsed } : s)));
    try {
      const newTotal = await api.useSubscriptionWeight(sub.id, kgUsed);
      setSubscriptions((p) => p.map((s) => (s.id === sub.id ? { ...s, weight_used_kg: newTotal } : s)));
    }
    catch (e) { toast("Subscription update failed: " + e.message, "error"); await refresh(); }
  };
  // Sell a subscription plan straight from the POS counter. Returns the
  // created row (or null on failure) so POS can trigger the WhatsApp
  // activation notice with the real purchased/expiry dates.
  const onSellSubscription = async (customer, plan) => {
    // File the plan under the customer's own outlet (super_admin path).
    const outletId = isSuperAdmin ? (customer.outlet_id || billingOutletId) : null;
    if (isSuperAdmin && !outletId) { toast("Pick the outlet this order belongs to first.", "error"); return null; }
    try {
      // Close out a plan that's really finished (past expiry, or fully
      // used up) but still marked 'active' in the DB — a partial unique
      // index would otherwise reject the new sale.
      const now = new Date();
      const stale = subscriptions.find((s) =>
        s.customer_id === customer.id && s.status === "active"
        && (new Date(s.expires_at) < now || Number(s.weight_used_kg) >= Number(s.weight_limit_kg))
      );
      if (stale) await api.expireCustomerSubscription(stale.id);

      const created = await api.createCustomerSubscription({ customerId: customer.id, plan, outletId });
      toast(`${plan.name} subscription sold to ${customer.first_name}`);
      await refresh();
      return created;
    } catch (e) {
      const msg = /duplicate key|unique/i.test(e.message) ? "This customer already has an active subscription." : e.message;
      toast("Could not sell plan: " + msg);
      return null;
    }
  };
  const logout = async () => { await supabase.auth.signOut(); };

  const displayName = profile?.name || session.user.email;
  const isSuperAdmin = profile?.role === "super_admin";
  // A super_admin gets full admin access inside the store panel too.
  const isAdmin = profile?.role === "admin" || isSuperAdmin;
  const roleLabel = isSuperAdmin ? "Super Admin" : profile?.role === "admin" ? "Admin" : "Staff";

  // A super_admin's data spans every outlet. The Dashboard lets them
  // narrow it to one store ("" = the whole network), so the figures
  // below are filtered before they ever reach the page — every tile and
  // chart in it then scopes itself without needing to know about outlets.
  const dashOrders = dashOutletId ? orders.filter((o) => o.outlet_id === dashOutletId) : orders;
  const dashExpenses = dashOutletId ? expenses.filter((e) => e.outlet_id === dashOutletId) : expenses;
  const dashCustomers = dashOutletId ? customers.filter((c) => c.outlet_id === dashOutletId) : customers;
  const dashSubscriptions = dashOutletId ? subscriptions.filter((s) => s.outlet_id === dashOutletId) : subscriptions;
  const dashSupply = dashOutletId ? supplyOrders.filter((s) => s.outlet_id === dashOutletId) : supplyOrders;
  const dashLeads = dashOutletId ? leads.filter((l) => l.outlet_id === dashOutletId) : leads;
  // "Bill now" on a lead: open POS with the customer filled in (and, for
  // HQ, billing set to the lead's outlet).
  const onBillLead = (l) => {
    if (isSuperAdmin && l.outlet_id) setBillingOutletId(l.outlet_id);
    go("pos", { customer: { name: l.name || "", phone: String(l.phone || "").replace(/\D/g, "").slice(-10), address: l.area || "" } });
  };

  // Sidebar badges — work waiting on each page, visible from anywhere.
  const today = localIsoDate();
  const openOrders = orders.filter((o) => !isDelivered(o) && !isCancelled(o) && o.delivery_status !== "Cancelled");
  const dueToday = openOrders.filter((o) => o.due_date === today).length;
  const overdue = openOrders.filter((o) => o.due_date && o.due_date < today).length;
  const in7 = localIsoDate(7);
  const badges = {
    delivery: dueToday ? { n: dueToday, tone: "teal", title: `${dueToday} due today${overdue ? ` · ${overdue} overdue` : ""}` }
      : overdue ? { n: overdue, tone: "red", title: `${overdue} overdue` } : null,
    apporders: (() => { const n = orders.filter((o) => o.channel === "app" && o.order_status === "pending_pickup").length; return n ? { n, tone: "red", title: `${n} awaiting pickup` } : null; })(),
    leads: (() => {
      const n = leads.filter((l) => leadNeedsAction(l, Math.max(nowTick, Date.now()))).length;
      return n ? { n, tone: "red", title: `${n} lead${n === 1 ? "" : "s"} to call or pick up` } : null;
    })(),
    supplies: (() => {
      const n = supplyOrders.filter((s) => (isSuperAdmin ? s.status === "requested" : s.status === "dispatched")).length;
      return n ? { n, tone: "amber", title: isSuperAdmin ? `${n} awaiting HQ approval` : `${n} on the way` } : null;
    })(),
    subscriptions: (() => {
      const n = subscriptions.filter((s) => s.status === "active" && String(s.expires_at).slice(0, 10) >= today && String(s.expires_at).slice(0, 10) <= in7).length;
      return n ? { n, tone: "amber", title: `${n} plan(s) expiring this week` } : null;
    })(),
  };

  const visibleNav = NAV
    .map((grp) => ({ ...grp, items: grp.items.filter((it) => !it.adminOnly || isAdmin) }))
    .filter((grp) => grp.items.length > 0);

  return (
    <div className="wb-app-shell" style={{ display: "flex", height: "100vh", background: C.bg, color: C.text, overflow: "hidden" }}>
      {/* Sidebar — white, modern dashboard style */}
      {!focusMode && <aside className="wb-sidebar" data-open={sidebar}
        style={{ width: 248, flexShrink: 0, background: "#fff",
          display: "flex", flexDirection: "column", position: "relative", zIndex: 40,
          borderRight: `1px solid ${C.border}` }}>
        <div className="flex items-center gap-3" style={{ padding: "20px 18px 22px" }}>
          <div className="flex items-center justify-center rounded-xl" style={{ background: "#fff", width: 40, height: 40, border: `1px solid ${C.border}` }}>
            <Logo size={32} />
          </div>
          <div>
            <p style={{ color: C.navy, fontWeight: 700, fontSize: 15, lineHeight: 1, letterSpacing: "-.01em" }}>Whites &amp; Brights</p>
            <p style={{ color: C.textFaint, fontSize: 10.5, fontWeight: 500, letterSpacing: ".05em", marginTop: 4 }}>
              {isSuperAdmin ? "HQ · All outlets" : `Store · ${profile?.outlet || "—"}`}
            </p>
          </div>
        </div>

        <nav style={{ flex: 1, overflowY: "auto", padding: "4px 16px 16px" }}>
          {visibleNav.map((grp) => (
            <div key={grp.section} style={{ marginBottom: 18 }}>
              <p style={{ color: C.textFaint, fontSize: 10.5, fontWeight: 600, letterSpacing: ".14em", textTransform: "uppercase", padding: "6px 8px 8px" }}>{grp.section}</p>
              {grp.items.map((it) => {
                const active = view === it.id;
                return (
                  <button key={it.id} onClick={() => go(it.id)}
                    className="wb-nav"
                    data-active={active}>
                    <it.icon size={17} strokeWidth={active ? 2.2 : 1.7} color={active ? C.teal : C.textMute} />
                    <span style={{ flex: 1 }}>{it.label}</span>
                    {badges[it.id] && (
                      <span title={badges[it.id].title} style={{ fontSize: 10.5, fontWeight: 700, minWidth: 20, height: 20, padding: "0 6px", borderRadius: 99,
                        display: "inline-flex", alignItems: "center", justifyContent: "center",
                        color: "#fff", background: { teal: C.teal, red: C.red, amber: C.amber }[badges[it.id].tone] }}>{badges[it.id].n}</span>
                    )}
                    {it.soon && <span style={{ fontSize: 9.5, fontWeight: 600, color: C.tealDark, background: C.tealLight, padding: "2px 7px", borderRadius: 99, letterSpacing: ".04em" }}>SOON</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* Sign out — quiet button at the foot of the rail */}
        <div style={{ padding: "12px 16px 18px", borderTop: `1px solid ${C.borderSoft}` }}>
          <button onClick={logout}
            className="wb-press w-full inline-flex items-center justify-center gap-2"
            style={{ background: C.bg, color: C.navy, border: `1px solid ${C.border}`,
              padding: "9px 12px", borderRadius: 10, fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}>
            <LogOut size={13} /> Sign out
          </button>
        </div>
      </aside>}

      {/* Main */}
      <div className="wb-app-main" style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {!focusMode && <header className="wb-app-header flex items-center justify-between" style={{ background: "#fff", borderBottom: `1px solid ${C.border}`, padding: "0 28px", height: 68, flexShrink: 0, gap: 18 }}>
          <button className="wb-burger wb-press" onClick={() => setSidebar((s) => !s)} style={{ ...iconBtn(C.bg, C.navy), display: "none" }}><Menu size={18} /></button>

          {/* Centered search */}
          <GlobalSearch orders={orders} customers={customers}
            onOpenOrder={setInvoiceOrder}
            onOpenCustomer={(c) => { setCustomerQuery(c.phone || c.code || c.first_name); go("customers"); }} />

          <div className="flex items-center" style={{ gap: 10 }}>
          <button className="wb-ai-launch" onClick={() => setAssistantOpen((o) => !o)} title="Ask Brighty (Ctrl+J)">
            <span className="wb-ai-orb"><Sparkles size={15} /></span>
            <span className="wb-ai-launch-text">Ask Brighty</span>
            <kbd>Ctrl J</kbd>
            {assistantUnread > 0 && <span className="wb-ai-badge">{assistantUnread}</span>}
          </button>
          {/* Profile chip — info only, no chevron / no menu */}
          <div className="wb-profile-chip flex items-center gap-2" style={{ paddingLeft: 8, paddingRight: 12, height: 40, borderRadius: 12, background: C.bg, border: `1px solid ${C.border}` }}>
            <div className="flex items-center justify-center rounded-full" style={{ width: 28, height: 28, background: C.navy, color: "#fff", fontWeight: 600, fontSize: 12 }}>{(displayName || "W")[0].toUpperCase()}</div>
            <div className="wb-hide-sm" style={{ lineHeight: 1.1 }}>
              <p style={{ fontSize: 12.5, fontWeight: 600, color: C.navy, maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{displayName}</p>
              <p style={{ fontSize: 10, color: C.textFaint, marginTop: 2, fontWeight: 500 }}>{roleLabel}</p>
            </div>
          </div>
          </div>
        </header>}

        <main className="wb-main" style={{ flex: 1, overflowY: "auto", padding: focusMode ? "24px 32px" : "32px 36px", background: C.bg }}>
          <div key={view + (navIntent?.id || "")} className="wb-enter">
          {ADMIN_VIEWS.has(view) && !isAdmin ? <AccessDenied /> : (
            <>
          {view === "dashboard" && <Dashboard orders={dashOrders} expenses={dashExpenses} subscriptions={dashSubscriptions} supplyOrders={dashSupply} leads={dashLeads} go={go} displayName={displayName} customers={dashCustomers}
            isSuperAdmin={isSuperAdmin} isAdmin={isAdmin} outlets={outlets} dashOutletId={dashOutletId} setDashOutletId={setDashOutletId} loading={loading} />}
          {view === "pos" && <POS products={products} customers={customers} orders={orders} onPay={onPay} profile={profile} focusMode={focusMode} setFocusMode={setFocusMode} isAdmin={isAdmin} onQuickAddProduct={onQuickAddProduct}
            isSuperAdmin={isSuperAdmin} outlets={outlets} billingOutletId={billingOutletId} setBillingOutletId={setBillingOutletId}
            subscriptions={subscriptions} onUseSubscription={onUseSubscription}
            subscriptionPlans={subscriptionPlans} onSellSubscription={onSellSubscription} orderItems={orderItems} intent={navIntent} onUpdateCustomer={onUpdateCustomer} />}
          {view === "sales" && <Sales orders={orders} loading={loading} products={products} isAdmin={isAdmin} intent={navIntent}
            isSuperAdmin={isSuperAdmin} outlets={outlets} onDeleteOrder={onDeleteOrder}
            onStatus={onStatus} onCollectPayment={onCollectPayment} onResetPayment={onResetPayment} onOpenInvoice={setInvoiceOrder}
            onEditOrder={onEditOrder} onQuickAddProduct={onQuickAddProduct}
            onChangeDeliveryDate={onChangeDeliveryDate} onMarkDelayNotified={onMarkDelayNotified} />}
          {view === "leads" && <Leads leads={leads} leadsMissing={leadsMissing} orders={orders} customers={customers} outlets={outlets} isSuperAdmin={isSuperAdmin}
            byName={displayName} toast={toast} onSaved={onLeadSaved} onDeleted={onLeadDeleted} onBill={onBillLead} intent={navIntent}
            onOpenAppOrders={() => go("apporders")} onOrdersChanged={refresh} />}
          {view === "orderstatus" && <OrderStatus orders={orders} onStatus={onStatus} onOpenInvoice={setInvoiceOrder} />}
          {view === "delivery" && <Delivery orders={orders} onStatus={onStatus} onCollectPayment={onCollectPayment} onResetPayment={onResetPayment}
            isAdmin={isAdmin} isSuperAdmin={isSuperAdmin} outlets={outlets} intent={navIntent} onOpenInvoice={setInvoiceOrder} />}
          {view === "customers" && <Customers customers={customers} orders={orders} subscriptions={subscriptions} loading={loading} onAdd={onAddCustomer} onUpdateCustomer={onUpdateCustomer} onMarkWished={onMarkWished}
            isSuperAdmin={isSuperAdmin} outlets={outlets} onOpenInvoice={setInvoiceOrder} initialQuery={customerQuery} intent={navIntent}
            onCollectPayment={onCollectPayment} onResetPayment={onResetPayment} isAdmin={isAdmin} go={go} />}
          {view === "supplies" && <Supplies profile={profile} toast={toast} onChanged={refresh} isSuperAdmin={isSuperAdmin} outlets={outlets} billingOutletId={billingOutletId} setBillingOutletId={setBillingOutletId} />}
          {view === "subscriptions" && <Subscriptions profile={profile} isAdmin={isAdmin} isSuperAdmin={isSuperAdmin} customers={customers} intent={navIntent} outlets={outlets} billingOutletId={billingOutletId} setBillingOutletId={setBillingOutletId} toast={toast} onRefresh={refresh} />}
          {view === "expenses" && <Expenses expenses={expenses} loading={loading} intent={navIntent} onAdd={onAddExpense} onUpdate={onUpdateExpense} onDelete={onDeleteExpense}
            isAdmin={isAdmin} isSuperAdmin={isSuperAdmin} outlets={outlets} />}
          {view === "reports" && <Reports orders={orders} expenses={expenses} customers={customers} orderItems={orderItems} outlets={outlets} isSuperAdmin={isSuperAdmin}
            subscriptions={subscriptions} supplyOrders={supplyOrders} go={go} />}
          {view === "royalty" && <Royalty profile={profile} isSuperAdmin={isSuperAdmin} outlets={outlets} orders={orders} subscriptions={subscriptions}
            expenses={expenses} supplyOrders={supplyOrders} toast={toast} />}
          {view === "catalogue" && <Catalogue onRefresh={refresh} toast={toast} isSuperAdmin={isSuperAdmin} outlets={outlets} />}
          {view === "users" && <Users profiles={profiles} loading={loading} onRefresh={refresh} toast={toast} outlets={outlets} isSuperAdmin={isSuperAdmin} currentOutletId={profile?.outlet_id} />}
          {view === "settings" && <Settings profile={profile} session={session} toast={toast} onRefresh={refresh} />}
          {view === "apporders" && <AppOrders toast={toast} byName={displayName} onChanged={() => { loadLeads(); refresh(); }} onLeadsChanged={loadLeads} />}
          {view === "tracking" && <LiveTracking toast={toast} />}
            </>
          )}
          </div>
        </main>
      </div>

      <Assistant open={assistantOpen} onClose={() => setAssistantOpen(false)} profile={profile}
        products={products} orders={orders} orderItems={orderItems} outlets={outlets} leads={leads}
        expenses={expenses} subscriptions={subscriptions} supplyOrders={supplyOrders}
        isSuperAdmin={isSuperAdmin} billingOutletId={billingOutletId} go={go} toast={toast}
        onUnreadChange={setAssistantUnread} />

      {sidebar && <div onClick={() => setSidebar(false)} style={{ position: "fixed", inset: 0, background: "rgba(10,34,49,.45)", zIndex: 35 }} />}

      {invoiceOrder && (
        <Invoice
          order={invoiceOrder}
          customers={customers}
          orders={orders}
          subscriptions={subscriptions}
          outlets={outlets}
          onClose={() => setInvoiceOrder(null)}
        />
      )}

      {/* Hidden on the counter screens, where its corner sits on top of
          the Pay / Send buttons. */}
      {view !== "pos" && view !== "supplies" && view !== "delivery" && view !== "leads" && !assistantOpen && (
        <DeliveryAlert orders={orders} onJump={() => go("delivery")} />
      )}

      {focusMode && (
        <button onClick={() => setFocusMode(false)} className="wb-press wb-toast-in"
          style={{ position: "fixed", top: 18, right: 18, zIndex: 1100,
            background: C.navy, color: "#fff", border: "none", borderRadius: 99,
            padding: "8px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer",
            display: "inline-flex", alignItems: "center", gap: 6,
            boxShadow: "0 14px 30px -14px rgba(15,42,59,.45)" }}>
          <Minimize2 size={13} /> Exit focus <span style={{ opacity: .65, marginLeft: 4 }}>· Esc</span>
        </button>
      )}

      {toastMsg && (
        <div className="wb-no-print" style={{ position: "fixed", bottom: 28, left: 0, right: 0, display: "flex", justifyContent: "center", zIndex: 60, pointerEvents: "none", padding: "0 16px" }}>
          <div key={toastMsg.id} className="wb-toast-in flex items-center gap-3" role={toastMsg.tone === "error" ? "alert" : "status"}
            style={{ pointerEvents: "auto", background: C.navy, color: "#fff", padding: "12px 14px 12px 14px", borderRadius: 16, boxShadow: "0 28px 60px -18px rgba(15,42,59,.5)", maxWidth: 520 }}>
            <div className="flex items-center justify-center rounded-full" style={{ width: 30, height: 30, background: toastMsg.tone === "error" ? C.red : C.green, flexShrink: 0 }}>
              {toastMsg.tone === "error" ? <X size={16} /> : <Check size={16} />}
            </div>
            <span style={{ fontWeight: 500, fontSize: 13.5, letterSpacing: ".005em" }}>{toastMsg.text}</span>
            {toastMsg.undo && (
              <button onClick={() => { const u = toastMsg.undo; setToastMsg(null); u(); }}
                style={{ marginLeft: 6, background: "rgba(255,255,255,.12)", color: C.tealMid, border: "none", borderRadius: 9, padding: "6px 12px", fontWeight: 700, fontSize: 12.5, cursor: "pointer" }}>
                Undo
              </button>
            )}
            <button onClick={() => setToastMsg(null)} aria-label="Dismiss" style={{ background: "transparent", border: "none", color: "#9FB5C5", cursor: "pointer", padding: 4, display: "inline-flex" }}><X size={14} /></button>
          </div>
        </div>
      )}
    </div>
  );
}
