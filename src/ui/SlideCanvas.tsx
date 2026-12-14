import type { SlideHandle } from '@aiden0z/pptx-renderer';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RenderedDeck } from './renderer';

interface Props {
  deck: RenderedDeck | null;
  index: number;
  /** Slide aspect ratio source (EMU); used before the renderer is ready. */
  size: { w: number; h: number };
  class?: string;
  /** Overlay layer positioned in slide-relative percentages. */
  children?: ComponentChildren;
}

/** One rendered slide, scaled to the width of its container. */
export function SlideCanvas({ deck, index, size, class: cls, children }: Props) {
  const outer = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = outer.current;
    if (!el || !deck) return;
    const update = () => setScale(el.clientWidth / deck.width);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [deck]);

  useEffect(() => {
    const target = host.current;
    if (!deck || !target) return;
    setFailed(false);
    let handle: SlideHandle | null = null;
    try {
      handle = deck.render(index);
      if (handle) target.replaceChildren(handle.element);
    } catch {
      setFailed(true);
    }
    return () => {
      handle?.dispose();
      target.replaceChildren();
    };
  }, [deck, index]);

  return (
    <div ref={outer} class={`canvas ${cls ?? ''}`} style={{ aspectRatio: `${size.w} / ${size.h}` }}>
      <div
        ref={host}
        class="canvas-host"
        aria-hidden="true"
        style={deck ? { width: `${deck.width}px`, height: `${deck.height}px`, transform: `scale(${scale})` } : undefined}
      />
      {!deck && <p class="canvas-note">Rendering slide…</p>}
      {failed && <p class="canvas-note">This slide could not be drawn in the browser. The other two views are unaffected.</p>}
      {children && <div class="canvas-overlay">{children}</div>}
    </div>
  );
}
