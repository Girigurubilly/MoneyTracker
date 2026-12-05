import { useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

/** Long-press to arm, then drag onto another [data-drag-id] to reorder.
 *  A short tap still clicks. Scrolling before the hold cancels it. */
export function useHoldDrag(opts: {
  armed: boolean;
  onArm: () => void;
  onMove: (fromId: string, overId: string) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const suppress = useRef(false);

  function bind(id: string) {
    return {
      onPointerDown(e: ReactPointerEvent) {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const el = e.currentTarget as HTMLElement;
        const startX = e.clientX;
        const startY = e.clientY;
        const pid = e.pointerId;
        let live = true;
        let dragging = false;
        const wasArmed = optsRef.current.armed;
        const arm = () => {
          if (!live || dragging) return;
          dragging = true;
          if (!wasArmed) suppress.current = true;
          try {
            navigator.vibrate?.(12);
          } catch {
            /* ignore */
          }
          optsRef.current.onArm();
        };
        const timer = window.setTimeout(arm, wasArmed ? 160 : 420);
        const move = (ev: PointerEvent) => {
          if (!live || ev.pointerId !== pid) return;
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (!dragging) {
            if (dist > 14) {
              live = false;
              window.clearTimeout(timer);
              end();
            }
            return;
          }
          if (dist > 8) suppress.current = true;
          ev.preventDefault();
          el.setAttribute("data-dragging", "1");
          el.style.pointerEvents = "none";
          const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-drag-id]")?.getAttribute("data-drag-id");
          el.style.pointerEvents = "";
          if (over && over !== id) optsRef.current.onMove(id, over);
        };
        const touchMove = (ev: TouchEvent) => {
          if (dragging) ev.preventDefault();
        };
        const up = (ev: PointerEvent) => {
          if (ev.pointerId !== pid) return;
          live = false;
          window.clearTimeout(timer);
          end();
        };
        const end = () => {
          el.style.pointerEvents = "";
          el.removeAttribute("data-dragging");
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          window.removeEventListener("touchmove", touchMove);
        };
        window.addEventListener("pointermove", move, { passive: false });
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
        window.addEventListener("touchmove", touchMove, { passive: false });
      },
      onContextMenu(e: ReactMouseEvent) {
        e.preventDefault();
      },
    };
  }

  function consumeClick() {
    if (!suppress.current) return false;
    suppress.current = false;
    return true;
  }

  return { bind, consumeClick };
}

export function moveId(ids: string[], fromId: string, overId: string): string[] {
  const from = ids.indexOf(fromId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = ids.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
