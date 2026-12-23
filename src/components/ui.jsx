import React, { useState, useMemo } from "react";
import { createPortal } from "react-dom";
import wnbMark from "../assets/brand/wnb-mark.png";
import { Search, X } from "lucide-react";
import { C, DISPLAY } from "../theme";

// The real Whites & Brights mark (hanger + swoosh), on a transparent
// background. Put it on a white tile: it's navy and teal.
export function Logo({ size = 38 }) {
  return <img src={wnbMark} width={size} height={size} alt="Whites & Brights" style={{ display: "block", objectFit: "contain" }} />;
}

export function Badge({ tone = "muted", children }) {
  const map = {
    success: { bg: C.greenLt, fg: C.green },
    danger: { bg: C.redLt, fg: C.red },
    warn: { bg: C.amberLt, fg: C.amber },
    info: { bg: C.tealLight, fg: C.tealDark },
    navy: { bg: "#E8EEF2", fg: C.navy },
    muted: { bg: "#EEF2F5", fg: C.textMute },
  }[tone];
  return (
    <span className="inline-flex items-center gap-1 rounded-full"
      style={{ background: map.bg, color: map.fg, fontSize: 11.5, fontWeight: 700, padding: "4px 10px", letterSpacing: ".01em" }}>
      {children}
    </span>
  );
}

export function Btn({ variant = "primary", icon: Icon, children, onClick, full, small, type = "button", disabled }) {
  const styles = {
    primary: { background: C.teal,  color: "#fff", border: "none" },
    navy:    { background: C.navy,  color: "#fff", border: "none" },
    outline: { background: "#fff", color: C.navy, border: `1px solid ${C.border}` },
    ghost:   { background: "transparent", color: C.textMute, border: "none" },
    danger:  { background: C.redLt, color: C.red, border: "none" },
    success: { background: C.green, color: "#fff", border: "none" },
  }[variant];
  return (
    <button type={type} onClick={onClick} disabled={disabled}
      className={`wb-press inline-flex items-center justify-center gap-2 rounded-xl ${full ? "w-full" : ""}`}
      style={{ ...styles, padding: small ? "8px 14px" : "10px 18px", fontWeight: 600, fontSize: small ? 12.5 : 13.5, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.55 : 1, whiteSpace: "nowrap" }}>
      {Icon && <Icon size={small ? 15 : 16} />}
      {children}
    </button>
  );
}

export function Card({ children, pad = true, style, hover = false }) {
  return (
    <div className={hover ? "wb-lift" : undefined}
      style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 18, boxShadow: "0 1px 2px rgba(15,42,59,.02)", padding: pad ? 22 : 0, ...style }}>
      {children}
    </div>
  );
}

export function PageHead({ title, sub, children }) {
  return (
    <div className="flex items-end justify-between flex-wrap gap-3" style={{ marginBottom: 24 }}>
      <div>
        <h1 style={{ fontSize: 26, fontWeight: 700, color: C.navy, letterSpacing: "-0.02em", lineHeight: 1.15 }}>{title}</h1>
        {sub && <p style={{ color: C.textMute, fontSize: 13.5, marginTop: 6, maxWidth: 560, lineHeight: 1.5 }}>{sub}</p>}
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}

// Soft-circle icon background — used by stat cards & list items.
export function IconCircle({ icon: Icon, tone = "teal", size = 42 }) {
  const palette = {
    teal:  { bg: C.tealSoft, fg: C.tealDark },
    navy:  { bg: "#EEF2F5",  fg: C.navy },
    green: { bg: C.greenLt,  fg: C.green },
    red:   { bg: C.redLt,    fg: C.red },
    amber: { bg: C.amberLt,  fg: C.amber },
  }[tone] || { bg: C.tealSoft, fg: C.tealDark };
  return (
    <div className="flex items-center justify-center rounded-full"
      style={{ width: size, height: size, background: palette.bg, color: palette.fg, flexShrink: 0 }}>
      <Icon size={Math.round(size * 0.46)} strokeWidth={1.8} />
    </div>
  );
}

// Tiny trend chip used on stat cards (e.g. "+3.2% from last month").
export function Trend({ delta, label = "from last month" }) {
  const n = Number(delta) || 0;
  const up = n >= 0;
  return (
    <div className="inline-flex items-center gap-1" style={{ marginTop: 8, fontSize: 11.5, fontWeight: 600 }}>
      <span style={{
        display: "inline-flex", alignItems: "center", gap: 2,
        background: up ? C.greenLt : C.redLt, color: up ? C.green : C.red,
        padding: "2px 8px", borderRadius: 99,
      }}>
        {up ? "▲" : "▼"} {Math.abs(n).toFixed(1)}%
      </span>
      <span style={{ color: C.textFaint, fontWeight: 500 }}>{label}</span>
    </div>
  );
}

export const td = { padding: "14px 18px", fontSize: 13.5, color: C.text, borderBottom: `1px solid ${C.borderSoft}`, verticalAlign: "middle" };
export const iconBtn = (bg, fg) => ({ width: 36, height: 36, borderRadius: 10, background: bg, color: fg, border: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", cursor: "pointer", transition: "background .2s var(--ease)" });
export const field = { width: "100%", border: `1px solid ${C.border}`, borderRadius: 11, padding: "11px 14px", fontSize: 14, outline: "none", color: C.text, background: "#fff", transition: "border-color .2s var(--ease), box-shadow .2s var(--ease)" };
export const fieldLabel = { fontSize: 12.5, fontWeight: 600, color: C.navy, marginBottom: 6, display: "block" };

// Page buttons to show: first, last, and a window around the current
// page, with "…" for the gaps — e.g. 1 … 4 5 6 … 79.
function pageList(cur, pages) {
  const want = new Set([1, pages, cur - 1, cur, cur + 1].filter((p) => p >= 1 && p <= pages));
  const sorted = [...want].sort((a, b) => a - b);
  const out = [];
  sorted.forEach((p, i) => { if (i && p - sorted[i - 1] > 1) out.push("…"); out.push(p); });
  return out;
}

/* Searchable, paginated table ------------------------------------- */
// Optional extras:
//   toolbar      — node rendered above the table (filter chips etc.)
//   footer(rows) — render prop given the search-filtered rows (totals)
//   groupBy(row) — key; a header row is inserted whenever it changes
//   renderGroup(key, rowsInGroup) — that header's content
//   emptyText    — message when nothing matches
export function DataTable({ columns, data, searchKeys, renderRow, placeholder = "Search…", defaultEntries = 10, loading, initialQuery = "",
  toolbar, footer, groupBy, renderGroup, emptyText = "No records yet.", entriesKey }) {
  const [q, setQ] = useState(initialQuery);
  // The page size is remembered per table when `entriesKey` is given.
  const [entries, setEntriesState] = useState(() => {
    try { return Number(entriesKey && localStorage.getItem("wb:entries:" + entriesKey)) || defaultEntries; } catch { return defaultEntries; }
  });
  const setEntries = (n) => { setEntriesState(n); try { entriesKey && localStorage.setItem("wb:entries:" + entriesKey, String(n)); } catch { /* blocked */ } };
  const [page, setPage] = useState(1);

  // A search key is a field name, or a function for a derived value
  // (so rows never need extra fields bolted on just to be searchable).
  const filtered = useMemo(
    () => data.filter((r) => searchKeys.some((k) =>
      String((typeof k === "function" ? k(r) : r[k]) ?? "").toLowerCase().includes(q.toLowerCase()))),
    [q, data, searchKeys]
  );
  const pages = Math.max(1, Math.ceil(filtered.length / entries));
  const cur = Math.min(page, pages);
  const start = (cur - 1) * entries;
  const shown = filtered.slice(start, start + entries);

  // Group headers: subtotal rows are computed over ALL filtered rows in the
  // group (not just this page's slice), so a day split across pages still
  // shows its full total.
  const groups = useMemo(() => {
    if (!groupBy) return null;
    const m = new Map();
    filtered.forEach((r) => { const k = groupBy(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); });
    return m;
  }, [filtered, groupBy]);
  const body = [];
  let lastKey;
  shown.forEach((r, i) => {
    if (groups) {
      const k = groupBy(r);
      if (i === 0 || k !== lastKey) {
        body.push(
          <tr key={"g:" + k + ":" + i} style={{ background: C.paper }}>
            <td colSpan={columns.length} style={{ padding: "9px 18px", borderBottom: `1px solid ${C.borderSoft}`, borderTop: i ? `1px solid ${C.border}` : "none" }}>
              {renderGroup ? renderGroup(k, groups.get(k) || []) : k}
            </td>
          </tr>
        );
        lastKey = k;
      }
    }
    body.push(renderRow(r));
  });

  return (
    <Card pad={false}>
      <div className="flex items-center justify-between flex-wrap gap-3" style={{ padding: "18px 20px", borderBottom: `1px solid ${C.borderSoft}` }}>
        <div className="flex items-center gap-2" style={{ fontSize: 13, color: C.textMute }}>
          Show
          <select value={entries} onChange={(e) => { setEntries(+e.target.value); setPage(1); }}
            style={{ border: `1px solid ${C.border}`, borderRadius: 9, padding: "6px 10px", color: C.text, fontWeight: 600, background: "#fff" }}>
            {[10, 25, 50, 100].map((n) => <option key={n}>{n}</option>)}
          </select>
          entries
        </div>
        <div className="flex items-center gap-2 rounded-xl" style={{ border: `1px solid ${C.border}`, padding: "8px 12px", background: "#fff", minWidth: 240 }}>
          <Search size={15} color={C.textFaint} />
          <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder={placeholder}
            style={{ border: "none", outline: "none", fontSize: 13.5, color: C.text, width: "100%", background: "transparent" }} />
        </div>
      </div>
      {toolbar && <div style={{ padding: "12px 20px", borderBottom: `1px solid ${C.borderSoft}` }}>{toolbar}</div>}
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 720 }}>
          <thead>
            <tr style={{ background: "#F7FAFB" }}>
              {columns.map((c) => (
                <th key={c} style={{ textAlign: "left", padding: "13px 18px", fontSize: 11.5, fontWeight: 700, color: C.textMute, textTransform: "uppercase", letterSpacing: ".04em", whiteSpace: "nowrap" }}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 6 }, (_, r) => (
                <tr key={"sk" + r}>{columns.map((c, ci) => (
                  <td key={ci} style={{ padding: "16px 18px", borderBottom: `1px solid ${C.borderSoft}` }}>
                    <div className="wb-skel" style={{ height: 12, width: `${45 + ((r * 7 + ci * 13) % 45)}%` }} />
                  </td>
                ))}</tr>
              ))
            ) : shown.length === 0 ? (
              <tr><td colSpan={columns.length} style={{ ...td, textAlign: "center", padding: "40px 0", color: C.textFaint }}>{q ? `Nothing matches "${q}".` : emptyText}</td></tr>
            ) : body}
          </tbody>
        </table>
      </div>
      {footer && !loading && filtered.length > 0 && (
        <div style={{ padding: "12px 20px", borderTop: `1px solid ${C.border}`, background: C.paper }}>{footer(filtered)}</div>
      )}
      <div className="flex items-center justify-between flex-wrap gap-3" style={{ padding: "14px 20px", borderTop: `1px solid ${C.borderSoft}`, fontSize: 13, color: C.textMute }}>
        <span>Showing {shown.length ? start + 1 : 0} to {start + shown.length} of {filtered.length} entries</span>
        <div className="flex items-center gap-2">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))}
            style={{ border: `1px solid ${C.border}`, borderRadius: 9, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, color: cur === 1 ? C.textFaint : C.navy, background: "#fff", cursor: "pointer" }}>Previous</button>
          {pageList(cur, pages).map((p, i) => p === "…"
            ? <span key={"gap" + i} style={{ color: C.textFaint, padding: "0 2px" }}>…</span>
            : <button key={p} onClick={() => setPage(p)}
                style={{ border: p === cur ? "none" : `1px solid ${C.border}`, borderRadius: 9, padding: "6px 11px", fontSize: 12.5, fontWeight: 700, cursor: "pointer",
                  color: p === cur ? "#fff" : C.navy, background: p === cur ? C.teal : "#fff" }}>{p}</button>)}
          <button onClick={() => setPage((p) => Math.min(pages, p + 1))}
            style={{ border: `1px solid ${C.border}`, borderRadius: 9, padding: "6px 12px", fontSize: 12.5, fontWeight: 600, color: cur === pages ? C.textFaint : C.navy, background: "#fff", cursor: "pointer" }}>Next</button>
        </div>
      </div>
    </Card>
  );
}

/* Modal shell ----------------------------------------------------- */
// Print the current page (not an invoice): see body.wb-print-page in
// index.css. The class is removed once the print dialog closes.
export function printPage() {
  document.body.classList.add("wb-print-page");
  const done = () => { document.body.classList.remove("wb-print-page"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();
  setTimeout(done, 1000); // browsers that block until the dialog closes / never fire afterprint
}

// Close the top-most open dialog on Escape. Each dialog registers on mount;
// only the latest one reacts, so a nested modal closes before its parent.
const escStack = [];
/* ── Popups sit on top of the whole page ─────────────────────────────
   A popup rendered inside a card with a hover animation (CSS transform)
   gets trapped inside that card: its "full-screen" backdrop covers only
   the card and later cards paint over it. So every popup is drawn into
   document.body instead, above the sidebar and top bar, and the page
   behind it stops scrolling while it's open.                            */
export const Z_POPUP = 1000;      // modals, drawers, invoice, camera
export function Portal({ children }) {
  if (typeof document === "undefined") return children;
  return createPortal(children, document.body);
}
let scrollLocks = 0;
let savedOverflow = "";
export function useBodyScrollLock(enabled = true) {
  React.useEffect(() => {
    if (!enabled || typeof document === "undefined") return;
    if (scrollLocks++ === 0) { savedOverflow = document.body.style.overflow; document.body.style.overflow = "hidden"; }
    return () => { if (--scrollLocks === 0) document.body.style.overflow = savedOverflow; };
  }, [enabled]);
}

export function useEscape(onClose, enabled = true) {
  const ref = React.useRef(onClose);
  ref.current = onClose;
  React.useEffect(() => {
    if (!enabled) return;
    const entry = () => ref.current && ref.current();
    escStack.push(entry);
    const onKey = (e) => {
      if (e.key === "Escape" && escStack[escStack.length - 1] === entry) { e.stopPropagation(); entry(); }
    };
    // Capture phase + stopPropagation so App's focus-mode Escape handler
    // doesn't also fire when all the user meant was "close this dialog".
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const i = escStack.indexOf(entry);
      if (i >= 0) escStack.splice(i, 1);
    };
  }, [enabled]);
}

export function Modal({ title, sub, onClose, children, width = 480 }) {
  useEscape(onClose);
  useBodyScrollLock();
  return (
    <Portal>
      <div className="wb-fade-in flex items-center justify-center" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined}
        style={{ position: "fixed", inset: 0, background: "rgba(15,42,59,.45)", backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", zIndex: Z_POPUP, padding: 16 }} onClick={onClose}>
        <div onClick={(e) => e.stopPropagation()} className="wb-modal-in"
          style={{ background: "#fff", borderRadius: 18, width, maxWidth: "100%", maxHeight: "calc(100dvh - 32px)", display: "flex", flexDirection: "column", overflow: "hidden", boxShadow: "0 30px 80px -20px rgba(15,42,59,.45)", border: `1px solid ${C.border}` }}>
          {/* header stays put; the body scrolls on short screens */}
          <div className="flex items-center justify-between" style={{ padding: "18px 20px", borderBottom: `1px solid ${C.borderSoft}`, gap: 12, flexShrink: 0 }}>
            <div style={{ minWidth: 0 }}>
              <h3 style={{ fontWeight: 700, fontSize: 17, color: C.navy, letterSpacing: "-.01em", lineHeight: 1.2 }}>{title}</h3>
              {sub && <p style={{ fontSize: 12.5, color: C.textMute, marginTop: 3 }}>{sub}</p>}
            </div>
            <button onClick={onClose} aria-label="Close" title="Close" style={{ ...iconBtn(C.bg, C.navy), width: 36, height: 36, flexShrink: 0 }}><X size={18} /></button>
          </div>
          <div style={{ padding: 20, overflowY: "auto", overscrollBehavior: "contain" }}>{children}</div>
        </div>
      </div>
    </Portal>
  );
}
