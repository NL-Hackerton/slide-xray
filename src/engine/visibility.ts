import { composite, contrastRatio, type RGBA } from './color';
import { requiredRatio } from './contrast';
import type { Box, HiddenReason, ResolvedRun, ResolvedShape, ResolvedSlide } from './model';

/** Thresholds shared by the contrast rule and the hidden-text rule (one visibility model). */
export const THRESHOLDS = {
  /** Below this contrast ratio, text is treated as invisible rather than merely low contrast. */
  invisibleRatio: 1.2,
  /** Below this effective size in points, text is treated as invisible. */
  tinyPt: 2,
  /** Fraction of a text box an opaque shape above must cover to hide it. */
  coveredFraction: 0.95,
} as const;

// Zero-width and invisible formatting characters, bidi controls, and Unicode tag characters.
export const INVISIBLE_CHARS = /[\u200B-\u200F\u2060-\u2064\uFEFF\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu;

export type RunVisibility =
  | { kind: 'visible'; ratio: number | null; required: number; backgrounds: RGBA[] | null }
  | { kind: 'hidden'; reason: HiddenReason; ratio: number | null };

export interface ShapeVisibility {
  /** Shape-level reason that hides every run, if any. */
  shapeReason: HiddenReason | null;
  runs: RunVisibility[];
  /** The shape's text contains zero-width or tag characters. */
  invisibleChars: number;
}

function covers(inner: Box, outer: Box): number {
  const w = Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y);
  if (w <= 0 || h <= 0 || inner.w <= 0 || inner.h <= 0) return 0;
  return (w * h) / (inner.w * inner.h);
}

function offSlide(b: Box, size: { w: number; h: number }): boolean {
  return b.x + b.w <= 0 || b.y + b.h <= 0 || b.x >= size.w || b.y >= size.h;
}

/** Text color as it appears over each candidate background (handles translucent text). */
export function effectiveTextColors(run: ResolvedRun, backgrounds: RGBA[]): RGBA[] {
  return backgrounds.map((bg) => (run.color.a >= 0.999 ? { ...run.color, a: 1 } : composite(run.color, bg)));
}

function runVisibility(run: ResolvedRun, shape: ResolvedShape): RunVisibility {
  const required = requiredRatio(run.sizePt, run.bold);
  if (run.color.a <= 0.01) return { kind: 'hidden', reason: 'transparent', ratio: null };
  if (run.sizePt < THRESHOLDS.tinyPt) return { kind: 'hidden', reason: 'tiny-font', ratio: null };
  if (shape.background.kind !== 'solid') return { kind: 'visible', ratio: null, required, backgrounds: null };
  const bgs = shape.background.colors;
  const fg = effectiveTextColors(run, bgs);
  // Worst case over gradient stops: the least readable part decides.
  const ratio = Math.min(...bgs.map((bg, i) => contrastRatio(fg[i]!, bg)));
  // Invisible only if it disappears against every stop.
  const best = Math.max(...bgs.map((bg, i) => contrastRatio(fg[i]!, bg)));
  if (best < THRESHOLDS.invisibleRatio) return { kind: 'hidden', reason: 'same-as-background', ratio };
  return { kind: 'visible', ratio, required, backgrounds: bgs };
}

export function shapeVisibility(shape: ResolvedShape, slide: ResolvedSlide): ShapeVisibility {
  let shapeReason: HiddenReason | null = null;
  if (shape.hidden) shapeReason = 'hidden-shape';
  else if (offSlide(shape.box, slide.size)) shapeReason = 'off-slide';
  else {
    const idx = slide.shapes.indexOf(shape);
    const above = slide.shapes.slice(idx + 1);
    if (above.some((o) => !o.hidden && o.opaqueFill && covers(shape.box, o.box) >= THRESHOLDS.coveredFraction)) {
      shapeReason = 'covered';
    }
  }
  const runs: RunVisibility[] = shape.runs.map((r) =>
    shapeReason ? { kind: 'hidden', reason: shapeReason, ratio: null } : runVisibility(r, shape),
  );
  const invisibleChars = shape.runs.reduce((n, r) => n + (r.text.match(INVISIBLE_CHARS)?.length ?? 0), 0);
  return { shapeReason, runs, invisibleChars };
}

export const HIDDEN_REASON_TEXT: Record<HiddenReason, string> = {
  'same-as-background': 'text color matches the background',
  transparent: 'text is fully transparent',
  'tiny-font': 'text is smaller than 2 pt',
  'off-slide': 'shape is outside the slide',
  'hidden-shape': 'shape is hidden in the selection pane',
  covered: 'shape is covered by another shape',
  'zero-width': 'zero-width or invisible Unicode characters',
};
