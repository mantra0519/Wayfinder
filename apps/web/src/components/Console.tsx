import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";

export type Snap = "peek" | "half" | "full";
export type Panel = "trips" | "preferences";
/** How much of the sheet is on screen, as a share of the window height. The sheet itself is 88%. */
export const SNAP_SHARE: Record<Snap, number> = { peek: 0.17, half: 0.52, full: 0.88 };
const ORDER: Snap[] = ["peek", "half", "full"];

interface Props {
  phone: boolean;
  snap: Snap;
  onSnap: (snap: Snap) => void;
  panel: Panel | null;
  onPanel: (panel: Panel | null) => void;
  onHome: () => void;
  busy: boolean;
  viewKey: string;
  children: ReactNode;
}

/** The control deck: a floating panel on wide screens, a sheet with three stops on phones. */
export function Console({ phone, snap, onSnap, panel, onPanel, onHome, busy, viewKey, children }: Props) {
  const [drag, setDrag] = useState<number | null>(null);
  const from = useRef<{ y: number; share: number; moved: boolean } | null>(null);
  const view = useRef<HTMLDivElement>(null);

  // A new view starts at its top, with focus on its heading, so keyboard and screen reader users follow.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    view.current?.scrollTo(0, 0);
    view.current?.querySelector<HTMLElement>("h1, h2")?.focus({ preventScroll: true });
  }, [viewKey]);

  const share = drag ?? SNAP_SHARE[snap];
  const down = (e: PointerEvent) => {
    if (!phone || (e.target as HTMLElement).closest(".tab, .brand")) return;
    from.current = { y: e.clientY, share: SNAP_SHARE[snap], moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!from.current) return;
    const delta = (from.current.y - e.clientY) / window.innerHeight;
    if (Math.abs(delta) > 0.01) from.current.moved = true;
    if (from.current.moved) setDrag(Math.max(0.1, Math.min(0.88, from.current.share + delta)));
  };
  const swallowClick = useRef(false);
  const up = () => {
    if (from.current?.moved && drag !== null) {
      onSnap(ORDER.reduce((best, s) => (Math.abs(SNAP_SHARE[s] - drag) < Math.abs(SNAP_SHARE[best] - drag) ? s : best)));
      swallowClick.current = true;
      setTimeout(() => (swallowClick.current = false), 0);
    }
    from.current = null;
    setDrag(null);
  };
  const handlers = { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: up };
  const tab = (name: Panel, label: string) => (
    <button type="button" className="tab" aria-pressed={panel === name} onClick={() => onPanel(panel === name ? null : name)}>
      {label}
    </button>
  );

  return (
    <main className={drag === null ? "console" : "console dragging"} style={{ "--sheet": `${((0.88 - share) * 100).toFixed(2)}dvh` } as CSSProperties}>
      <button
        type="button"
        className="grip"
        aria-label={snap === "full" ? "Shrink the panel" : "Expand the panel"}
        {...handlers}
        onClick={() => !swallowClick.current && onSnap(snap === "full" ? "half" : snap === "half" ? "full" : "half")}
      />
      <header className="bar" {...handlers}>
        <button type="button" className="brand" aria-label="Wayfinder, home" title="Home" disabled={busy} onClick={onHome}>
          <svg viewBox="0 0 26 20" aria-hidden="true"><path d="M2 2l6 15 5-11 5 11 6-15" fill="none" stroke="#CDF03C" strokeWidth="3.2" strokeLinejoin="round" strokeLinecap="round" /></svg>
          Wayfinder
        </button>
        <nav aria-label="Panels" className="row" style={{ gap: 2 }}>
          {tab("trips", "Trips")}
          {tab("preferences", "Preferences")}
        </nav>
      </header>
      <div className="view" ref={view} key={viewKey}>
        {panel && <button type="button" className="plain back" onClick={() => onPanel(null)}><span aria-hidden="true">←</span> Back</button>}
        {children}
      </div>
    </main>
  );
}
