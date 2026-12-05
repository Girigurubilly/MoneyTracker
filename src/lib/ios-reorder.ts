import { useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

/** iOS list edit: long-press enters edit, the grip lifts the row, drop commits once. */
export function useIosReorder(opts: {
  onArm: () => void;
  onDrop: (fromId: string, overId: string | null, group: string | null) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const suppress = useRef(false);
  const stopRef = useRef<(() => void) | null>(null);

  function bind(id: string, armed: boolean) {
    return {
      onPointerDown(e: ReactPointerEvent) {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const row = e.currentTarget as HTMLElement;
        const fromHandle = Boolean((e.target as HTMLElement).closest("[data-reorder-handle]"));
        if (armed && !fromHandle) return;
        stopRef.current?.();
        const pid = e.pointerId;
        const startX = e.clientX;
        const startY = e.clientY;
        let live = true;
        let dragging = false;
        let moved = false;
        let ghost: HTMLElement | null = null;
        let lastY = startY;
        let raf = 0;
        let originTop = 0;
        let originLeft = 0;

        const clearMarks = () => {
          document.querySelectorAll("[data-drop-target],[data-drop-section]").forEach((node) => {
            node.removeAttribute("data-drop-target");
            node.removeAttribute("data-drop-section");
          });
        };

        const hitTest = (x: number, y: number) => {
          if (ghost) ghost.style.visibility = "hidden";
          const hit = document.elementFromPoint(x, y);
          if (ghost) ghost.style.visibility = "";
          clearMarks();
          const section = hit?.closest("[data-drop-group]");
          const group = section?.getAttribute("data-drop-group") ?? null;
          if (hit?.closest("[data-drop-end]")) {
            if (section) section.setAttribute("data-drop-section", "1");
            return { overId: null as string | null, group };
          }
          const overEl = hit?.closest("[data-drag-id]");
          const overId = overEl?.getAttribute("data-drag-id") ?? null;
          if (overEl && overId && overId !== id) overEl.setAttribute("data-drop-target", "1");
          else if (section && overId !== id) section.setAttribute("data-drop-section", "1");
          return { overId, group };
        };

        const lift = () => {
          if (!live || dragging) return;
          dragging = true;
          suppress.current = true;
          optsRef.current.onArm();
          const rect = row.getBoundingClientRect();
          originTop = rect.top;
          originLeft = rect.left;
          ghost = row.cloneNode(true) as HTMLElement;
          ghost.removeAttribute("data-drag-id");
          ghost.style.position = "fixed";
          ghost.style.left = `${rect.left}px`;
          ghost.style.top = `${rect.top}px`;
          ghost.style.width = `${rect.width}px`;
          ghost.style.height = `${rect.height}px`;
          ghost.style.margin = "0";
          ghost.style.zIndex = "80";
          ghost.style.pointerEvents = "none";
          ghost.style.opacity = "1";
          ghost.style.transform = "scale(1.025)";
          ghost.style.boxShadow = "0 16px 40px rgba(15,23,42,0.24)";
          ghost.style.transition = "none";
          document.body.appendChild(ghost);
          row.style.opacity = "0.28";
          try {
            navigator.vibrate?.(10);
          } catch {
            /* iOS ignores this */
          }
          const tick = () => {
            if (!dragging) return;
            if (lastY < 88) window.scrollBy(0, -14);
            else if (lastY > window.innerHeight - 88) window.scrollBy(0, 14);
            raf = window.requestAnimationFrame(tick);
          };
          raf = window.requestAnimationFrame(tick);
        };

        const timer = window.setTimeout(lift, fromHandle ? 0 : 420);

        const finish = (commit: { x: number; y: number } | null) => {
          if (!live && !dragging) return;
          live = false;
          window.clearTimeout(timer);
          window.cancelAnimationFrame(raf);
          const wasDragging = dragging;
          const didMove = moved;
          dragging = false;
          clearMarks();
          row.style.opacity = "";
          ghost?.remove();
          ghost = null;
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
          window.removeEventListener("touchmove", touchMove);
          if (stopRef.current === finishWrap) stopRef.current = null;
          if (commit && wasDragging && didMove) {
            const spot = hitTest(commit.x, commit.y);
            clearMarks();
            optsRef.current.onDrop(id, spot.overId, spot.group);
          }
        };
        const finishWrap = () => finish(null);

        const move = (ev: PointerEvent) => {
          if (!live || ev.pointerId !== pid) return;
          const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);
          if (!dragging) {
            if (dist > 12) {
              live = false;
              window.clearTimeout(timer);
              finish(null);
            }
            return;
          }
          if (dist > 8) moved = true;
          lastY = ev.clientY;
          ev.preventDefault();
          if (ghost) {
            ghost.style.top = `${originTop + (ev.clientY - startY)}px`;
            ghost.style.left = `${originLeft + (ev.clientX - startX)}px`;
          }
          hitTest(ev.clientX, ev.clientY);
        };
        const touchMove = (ev: TouchEvent) => {
          if (dragging) ev.preventDefault();
        };
        const up = (ev: PointerEvent) => {
          if (ev.pointerId !== pid) return;
          finish(dragging ? { x: ev.clientX, y: ev.clientY } : null);
        };
        stopRef.current = finishWrap;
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
