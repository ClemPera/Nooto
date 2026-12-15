import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";

type Metrics = {
  left: number;
  width: number;
  clientWidth: number;
  scrollWidth: number;
  scrollLeft: number;
};

const MIN_THUMB_WIDTH = 32;

function thumbWidthFor(trackWidth: number, clientWidth: number, scrollWidth: number): number {
  if (scrollWidth <= 0) return trackWidth;
  return Math.min(trackWidth, Math.max(MIN_THUMB_WIDTH, (clientWidth / scrollWidth) * trackWidth));
}

function metricsEqual(a: Metrics, b: Metrics): boolean {
  return (
    a.left === b.left &&
    a.width === b.width &&
    a.clientWidth === b.clientWidth &&
    a.scrollWidth === b.scrollWidth &&
    a.scrollLeft === b.scrollLeft
  );
}

function findActiveTableWrapper(editor: Editor): HTMLElement | null {
  const { $from, $to } = editor.state.selection;
  for (const $pos of [$from, $to]) {
    for (let depth = $pos.depth; depth > 0; depth--) {
      if ($pos.node(depth).type.name !== "table") continue;
      const dom = editor.view.nodeDOM($pos.before(depth));
      if (!(dom instanceof HTMLElement)) return null;
      if (dom.classList.contains("tableWrapper")) return dom;
      return dom.closest<HTMLElement>(".tableWrapper");
    }
  }
  return null;
}

export default function TableScrollbar({ editor }: { editor: Editor | null }) {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const wrapperRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<number | null>(null);
  const endDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => endDragRef.current?.(), []);

  useEffect(() => {
    if (!editor) {
      setMetrics(null);
      return;
    }

    let frame = 0;
    let currentWrapper: HTMLElement | null = null;
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => schedule()) : null;

    function reflectScroll(wrapper: HTMLElement) {
      const scrollLeft = wrapper.scrollLeft;
      setMetrics((prev) => (prev && prev.scrollLeft !== scrollLeft ? { ...prev, scrollLeft } : prev));
    }

    function handleWrapperScroll() {
      if (currentWrapper) reflectScroll(currentWrapper);
    }

    function applyMetrics(next: Metrics | null) {
      setMetrics((prev) => {
        if (!prev && !next) return prev;
        if (prev && next && metricsEqual(prev, next)) return prev;
        return next;
      });
    }

    function sync() {
      frame = 0;
      if (!editor || editor.isDestroyed) return;
      const nextWrapper = findActiveTableWrapper(editor);
      if (nextWrapper !== currentWrapper) {
        currentWrapper?.removeEventListener("scroll", handleWrapperScroll);
        resizeObserver?.disconnect();
        currentWrapper = nextWrapper;
        wrapperRef.current = nextWrapper;
        if (nextWrapper) {
          nextWrapper.addEventListener("scroll", handleWrapperScroll, { passive: true });
          resizeObserver?.observe(nextWrapper);
        }
      }
      if (!nextWrapper || !nextWrapper.isConnected) {
        applyMetrics(null);
        return;
      }
      const rect = nextWrapper.getBoundingClientRect();
      const clientWidth = nextWrapper.clientWidth;
      const scrollWidth = nextWrapper.scrollWidth;
      if (rect.width <= 0 || clientWidth <= 0 || scrollWidth <= clientWidth) {
        applyMetrics(null);
        return;
      }
      applyMetrics({
        left: rect.left,
        width: rect.width,
        clientWidth,
        scrollWidth,
        scrollLeft: nextWrapper.scrollLeft,
      });
    }

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(sync);
    }

    const handleEditorChange = () => schedule();
    editor.on("selectionUpdate", handleEditorChange);
    editor.on("update", handleEditorChange);
    window.addEventListener("resize", handleEditorChange);
    schedule();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      editor.off("selectionUpdate", handleEditorChange);
      editor.off("update", handleEditorChange);
      window.removeEventListener("resize", handleEditorChange);
      currentWrapper?.removeEventListener("scroll", handleWrapperScroll);
      resizeObserver?.disconnect();
      wrapperRef.current = null;
    };
  }, [editor]);

  const updateScrollLeft = (wrapper: HTMLElement) => {
    const scrollLeft = wrapper.scrollLeft;
    setMetrics((prev) => (prev && prev.scrollLeft !== scrollLeft ? { ...prev, scrollLeft } : prev));
  };

  const handleThumbPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !metrics) return;
    event.preventDefault();
    event.stopPropagation();
    const wrapper = wrapperRef.current;
    const track = trackRef.current;
    if (!wrapper || !track) return;
    const draggedWrapper = wrapper;
    endDragRef.current?.();

    const trackWidth = track.getBoundingClientRect().width;
    const clientWidth = draggedWrapper.clientWidth;
    const scrollWidth = draggedWrapper.scrollWidth;
    const maxScroll = scrollWidth - clientWidth;
    if (maxScroll <= 0 || trackWidth <= 0) return;
    const thumbWidth = thumbWidthFor(trackWidth, clientWidth, scrollWidth);
    const travel = trackWidth - thumbWidth;
    const startX = event.clientX;
    const startScrollLeft = draggedWrapper.scrollLeft;
    const pointerId = event.pointerId;
    dragRef.current = pointerId;

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
      dragRef.current = null;
      endDragRef.current = null;
    };
    function handlePointerMove(moveEvent: PointerEvent) {
      if (moveEvent.pointerId !== pointerId || dragRef.current === null) return;
      moveEvent.preventDefault();
      if (travel <= 0) return;
      const delta = moveEvent.clientX - startX;
      const next = Math.min(maxScroll, Math.max(0, startScrollLeft + (delta / travel) * maxScroll));
      draggedWrapper.scrollLeft = next;
      updateScrollLeft(draggedWrapper);
    }
    function handlePointerUp(stopEvent: PointerEvent) {
      if (stopEvent.pointerId !== pointerId) return;
      cleanup();
    }

    endDragRef.current = cleanup;
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
  };

  const handleTrackPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const wrapper = wrapperRef.current;
    const track = trackRef.current;
    if (!wrapper || !track) return;
    const rect = track.getBoundingClientRect();
    const clientWidth = wrapper.clientWidth;
    const scrollWidth = wrapper.scrollWidth;
    const maxScroll = scrollWidth - clientWidth;
    if (maxScroll <= 0 || rect.width <= 0) return;
    const thumbWidth = thumbWidthFor(rect.width, clientWidth, scrollWidth);
    const travel = rect.width - thumbWidth;
    if (travel <= 0) return;
    const offset = Math.min(travel, Math.max(0, event.clientX - rect.left - thumbWidth / 2));
    wrapper.scrollLeft = (offset / travel) * maxScroll;
    updateScrollLeft(wrapper);
  };

  if (!metrics) return null;

  const maxScroll = Math.max(0, metrics.scrollWidth - metrics.clientWidth);
  const thumbWidth = thumbWidthFor(metrics.width, metrics.clientWidth, metrics.scrollWidth);
  const travel = Math.max(0, metrics.width - thumbWidth);
  const thumbOffset =
    maxScroll > 0 ? Math.min(1, Math.max(0, metrics.scrollLeft / maxScroll)) * travel : 0;

  return (
    <div
      ref={trackRef}
      className="note-table-scrollbar"
      style={{ left: metrics.left, width: metrics.width }}
      role="scrollbar"
      aria-label="Table horizontal scroll"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(maxScroll)}
      aria-valuenow={Math.round(metrics.scrollLeft)}
      onPointerDown={handleTrackPointerDown}
      onMouseDown={(event) => event.preventDefault()}
    >
      <div
        className="note-table-scrollbar-thumb"
        style={{ width: thumbWidth, transform: `translateX(${thumbOffset}px)` }}
        onPointerDown={handleThumbPointerDown}
      />
    </div>
  );
}
