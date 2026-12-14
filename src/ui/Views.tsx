import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { AiTextSegment, Issue, SlideViews } from '../engine';
import { roleWord } from '../engine/views';
import { HIDDEN_REASON, KIND_LABEL, plural } from './labels';
import { SlideCanvas } from './SlideCanvas';
import type { RenderedDeck } from './renderer';
import type { SlideGeom } from './summary';

export interface Highlight {
  active: string | null;
  setActive: (key: string | null) => void;
}

/** Mouse and keyboard handlers that share one highlighted shape across the three views. */
function track(key: string | null, h: Highlight) {
  if (!key) return {};
  return {
    onMouseEnter: () => h.setActive(key),
    onMouseLeave: () => h.setActive(null),
    onFocus: () => h.setActive(key),
    onBlur: () => h.setActive(null),
  };
}

const activeClass = (key: string | null, h: Highlight) => (key && key === h.active ? ' is-active' : '');

interface EyesProps extends Highlight {
  deck: RenderedDeck | null;
  slide: SlideGeom;
  size: { w: number; h: number };
  issuesByKey: Map<string, Issue[]>;
  /** Shapes that appear in the screen reader or AI view, or carry an issue. */
  shownKeys: Set<string>;
  /** Screen reader text per shape, used to name the outlines. */
  views: SlideViews;
}

export function EyesView(p: EyesProps) {
  const { w: W, h: H } = p.size;
  const shapes = p.slide.shapes.filter((s) => p.shownKeys.has(s.key));
  const spoken = new Map(p.views.screenReader.map((i) => [i.shapeKey, i.spoken]));
  return (
    <SlideCanvas deck={p.deck} index={p.slide.index} size={p.size} class="eyes-canvas">
      {shapes.map((s) => {
        const x1 = Math.min(Math.max(s.box.x, 0), W);
        const y1 = Math.min(Math.max(s.box.y, 0), H);
        const x2 = Math.min(Math.max(s.box.x + s.box.w, 0), W);
        const y2 = Math.min(Math.max(s.box.y + s.box.h, 0), H);
        const offSlide = x1 !== s.box.x || y1 !== s.box.y || x2 !== s.box.x + s.box.w || y2 !== s.box.y + s.box.h;
        // Keep a sliver visible at the slide edge for objects placed fully outside it.
        const minW = W * 0.02, minH = H * 0.03;
        const left = x2 - x1 < minW ? Math.min(x1, W - minW) : x1;
        const top = y2 - y1 < minH ? Math.min(y1, H - minH) : y1;
        const width = Math.max(x2 - x1, minW), height = Math.max(y2 - y1, minH);
        const issues = p.issuesByKey.get(s.key) ?? [];
        const text = spoken.get(s.key) ?? p.views.ai.find((a) => a.shapeKey === s.key)?.text ?? s.name;
        const short = text.length > 70 ? `${text.slice(0, 70)}…` : text;
        const label = `${KIND_LABEL[s.kind]}: ${short}${offSlide ? ' (outside the slide)' : ''}${issues.length ? `, ${plural(issues.length, 'issue')}` : ''}`;
        return (
          <button
            type="button"
            key={s.key}
            class={`shape-box${issues.length ? ' has-issue' : ''}${offSlide ? ' off-slide' : ''}${activeClass(s.key, p)}`}
            style={{ left: `${(left / W) * 100}%`, top: `${(top / H) * 100}%`, width: `${(width / W) * 100}%`, height: `${(height / H) * 100}%` }}
            aria-label={label}
            title={label}
            data-key={s.key}
            {...track(s.key, p)}
            onClick={() => {
              // Bring this shape's first issue into view in the issue list.
              const card = document.querySelector<HTMLElement>(`[data-shape="${s.key}"]`);
              card?.scrollIntoView({ block: 'center' });
            }}
          >
            {issues.length > 0 && <span class="shape-badge" aria-hidden="true">{issues.length}</span>}
            {offSlide && <span class="shape-off" aria-hidden="true">off slide</span>}
          </button>
        );
      })}
    </SlideCanvas>
  );
}

/** Wrap the parts of `text` that also appear in `hidden` with <mark>. Invisible-character tokens are not spoken, so they are ignored. */
function markHidden(text: string, hidden: string[]) {
  const parts = hidden
    .flatMap((h) => h.replace(/\[U\+[0-9A-F]{4,6}\]/g, '').split('\n'))
    .map((h) => h.trim())
    .filter((h) => h && text.includes(h));
  if (!parts.length) return text;
  const out: Array<string | JSX.Element> = [];
  let rest = text;
  for (const h of parts) {
    const at = rest.indexOf(h);
    if (at < 0) continue;
    if (at > 0) out.push(rest.slice(0, at));
    out.push(<mark class="hidden-mark">{h}</mark>);
    rest = rest.slice(at + h.length);
  }
  if (rest) out.push(rest);
  return out;
}

interface SrProps extends Highlight {
  views: SlideViews;
}

const hasSpeech = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

/**
 * Pick an on-device voice. Some browsers offer cloud voices (localService === false) that send the
 * text to a speech server; slide text must not leave the device, so those are never used.
 */
function useLocalVoice(): SpeechSynthesisVoice | null {
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null);
  useEffect(() => {
    if (!hasSpeech) return;
    const synth = window.speechSynthesis;
    const pick = () => {
      const local = synth.getVoices().filter((v) => v.localService);
      setVoice(local.find((v) => v.lang.startsWith('en') && v.default) ?? local.find((v) => v.lang.startsWith('en')) ?? local[0] ?? null);
    };
    pick();
    synth.addEventListener('voiceschanged', pick);
    return () => synth.removeEventListener('voiceschanged', pick);
  }, []);
  return voice;
}

export function ScreenReaderView({ views, ...h }: SrProps) {
  const [speaking, setSpeaking] = useState(false);
  const voice = useLocalVoice();
  const items = views.screenReader;

  // Stop speech when the slide changes or the view unmounts.
  useEffect(() => {
    return () => {
      if (hasSpeech) window.speechSynthesis.cancel();
      setSpeaking(false);
    };
  }, [views]);

  const listen = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel();
    const u = new SpeechSynthesisUtterance(items.map((it) => (roleWord(it.role) ? `${roleWord(it.role)}: ${it.spoken}` : it.spoken)).join('. '));
    if (!voice) return;
    u.voice = voice;
    u.lang = voice.lang;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  };

  const hiddenByKey = new Map<string, string[]>();
  for (const s of views.ai) {
    if (!s.shapeKey) continue;
    const hidden = s.parts.filter((p) => p.hidden).map((p) => p.text);
    if (hidden.length) hiddenByKey.set(s.shapeKey, [...(hiddenByKey.get(s.shapeKey) ?? []), ...hidden]);
  }

  return (
    <>
      {voice && items.length > 0 && (
        <button type="button" class="btn btn-small listen" aria-pressed={speaking} onClick={listen} title={`Reads the list with the on-device voice "${voice.name}". No text leaves your computer.`}>
          {speaking ? 'Stop' : 'Listen'}
        </button>
      )}
      {items.length === 0 ? (
        <p class="empty">A screen reader announces nothing on this slide.</p>
      ) : (
        <ol class="reader-list" aria-label="Screen reader announcements in order">
          {items.map((item) => {
            const role = roleWord(item.role);
            return (
              <li key={item.shapeKey} tabIndex={0} class={`reader-item${item.containsHidden ? ' contains-hidden' : ''}${activeClass(item.shapeKey, h)}`} data-key={item.shapeKey} {...track(item.shapeKey, h)}>
                {role && <span class="role">{role}: </span>}
                {item.unnamed ? (
                  <>
                    <q>{item.spoken}</q>
                    <span class="tag tag-warn">No alt text, file name is read instead</span>
                  </>
                ) : item.containsHidden ? (
                  <>
                    <span class="spoken">{markHidden(item.spoken, hiddenByKey.get(item.shapeKey) ?? [])}</span>
                    <span class="tag tag-hidden">not visible on the slide</span>
                  </>
                ) : (
                  <span class="spoken">{item.spoken}</span>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

/** Show [U+200B]-style markers produced by the engine as distinct code tokens. */
function codepoints(text: string) {
  const pieces = text.split(/(\[U\+[0-9A-F]{4,6}\])/);
  return pieces.map((p, i) => (i % 2 ? <code class="cp" title="Invisible character">{p}</code> : p));
}

interface AiProps extends Highlight {
  views: SlideViews;
  issuesByKey: Map<string, Issue[]>;
}

export function AiView({ views, issuesByKey, ...h }: AiProps) {
  const reason = (seg: AiTextSegment) => {
    const r = (seg.shapeKey ? issuesByKey.get(seg.shapeKey) : undefined)?.find((i) => i.rule === 'hidden-text')?.hiddenReason;
    return r ? HIDDEN_REASON[r] : null;
  };
  if (views.ai.length === 0) return <p class="empty">No text on this slide.</p>;
  return (
    <ol class="ai-list" aria-label="Text an AI tool extracts, in order">
      {views.ai.map((seg, i) => {
        const partly = !seg.hidden && seg.parts.some((p) => p.hidden);
        const why = seg.hidden || partly ? reason(seg) : null;
        return (
          <li
            key={i}
            tabIndex={seg.shapeKey ? 0 : undefined}
            class={`ai-seg${seg.hidden ? ' is-hidden' : ''}${partly ? ' has-hidden' : ''}${seg.source === 'notes' ? ' is-notes' : ''}${activeClass(seg.shapeKey, h)}`}
            data-key={seg.shapeKey ?? undefined}
            {...track(seg.shapeKey, h)}
          >
            {(seg.hidden || partly) && (
              <span class="tag tag-hidden-strong">
                {seg.hidden ? 'hidden from sighted readers' : 'contains hidden text'}
                {why ? ` (${why})` : ''}
              </span>
            )}
            {seg.source === 'notes' && <span class="tag tag-notes">speaker notes</span>}
            <span class="ai-text">
              {partly
                ? seg.parts.map((p, j) => (p.hidden ? <mark key={j} class="hidden-mark">{codepoints(p.text)}</mark> : <span key={j}>{codepoints(p.text)}</span>))
                : codepoints(seg.text)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
