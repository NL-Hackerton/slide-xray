import { rgbaToHex } from './color';
import { nearestPassingColor } from './contrast';
import type { Box, Fix, Issue, ResolvedDeck, ResolvedShape, ResolvedSlide } from './model';
import { boxesOverlap } from './resolve';
import { HIDDEN_REASON_TEXT, effectiveTextColors, shapeVisibility, type ShapeVisibility } from './visibility';

const FILE_NAME_ALT = /\.(png|jpe?g|gif|bmp|svg|tiff?|emf|wmf|webp)$/i;
const DEFAULT_NAME_ALT = /^(picture|image|graphic|chart|content placeholder|grafik|bild)\s*\d*$/i;

export interface RuleContext {
  deck: ResolvedDeck;
  vis: Map<string, ShapeVisibility>;
}

function shapeText(s: ResolvedShape): string {
  return s.runs.map((r) => r.text).join('').trim();
}

function label(s: ResolvedShape): string {
  const t = shapeText(s);
  return t ? `"${t.length > 48 ? `${t.slice(0, 45)}...` : t}"` : `"${s.name || `shape ${s.id}`}"`;
}

function onSlideVisible(s: ResolvedShape, ctx: RuleContext): boolean {
  return !ctx.vis.get(s.key)?.shapeReason;
}

// ---------------------------------------------------------------------------

function contrastIssues(slide: ResolvedSlide, ctx: RuleContext): Issue[] {
  const out: Issue[] = [];
  for (const s of slide.shapes) {
    const v = ctx.vis.get(s.key);
    if (!v || s.kind !== 'text') continue;
    const failing: Array<{ index: number; hex: string; ratio: number; required: number }> = [];
    let manual = false;
    s.runs.forEach((run, i) => {
      const rv = v.runs[i]!;
      if (rv.kind !== 'visible') return;
      if (rv.ratio == null || !rv.backgrounds) {
        manual = true;
        return;
      }
      if (rv.ratio >= rv.required) return;
      const fixed = nearestPassingColor(effectiveTextColors(run, rv.backgrounds)[0]!, rv.backgrounds, rv.required);
      failing.push({ index: i, hex: rgbaToHex(fixed), ratio: rv.ratio, required: rv.required });
    });
    if (failing.length) {
      const worst = failing.reduce((a, b) => (b.ratio < a.ratio ? b : a));
      const run = s.runs[worst.index]!;
      out.push({
        id: `contrast:${s.key}`,
        rule: 'contrast',
        severity: worst.ratio < 3 ? 'serious' : 'moderate',
        wcag: 'WCAG 2.1 SC 1.4.3 Contrast (Minimum)',
        slide: slide.index,
        shapeKey: s.key,
        title: `Low contrast text ${label(s)}`,
        detail: `Contrast ${worst.ratio.toFixed(2)}:1, needs ${worst.required}:1 for ${run.sizePt.toFixed(0)} pt${run.bold ? ' bold' : ''} text. Suggested color #${worst.hex} keeps the hue and changes only lightness.`,
        evidence: run.colorFrom,
        ratio: worst.ratio,
        required: worst.required,
        fix: { kind: 'recolor', slide: slide.index, shapeKey: s.key, runs: failing.map((f) => ({ index: f.index, hex: f.hex })) },
      });
    } else if (manual && onSlideVisible(s, ctx) && shapeText(s)) {
      out.push({
        id: `contrast-manual:${s.key}`,
        rule: 'contrast',
        severity: 'minor',
        wcag: 'WCAG 2.1 SC 1.4.3 Contrast (Minimum)',
        slide: slide.index,
        shapeKey: s.key,
        title: `Check contrast by eye: text ${label(s)} sits on ${s.background.kind === 'image' ? 'a picture' : 'an irregular shape or unsupported fill'}`,
        detail: s.background.kind === 'unknown' ? s.background.reason : 'The background behind this text is an image, so its contrast cannot be computed from the file.',
        evidence: [],
      });
    }
  }
  return out;
}

function hiddenIssues(slide: ResolvedSlide, ctx: RuleContext): Issue[] {
  const out: Issue[] = [];
  for (const s of slide.shapes) {
    const v = ctx.vis.get(s.key);
    if (!v || !s.runs.length) continue;
    const hiddenRuns = s.runs.map((_, i) => i).filter((i) => v.runs[i]!.kind === 'hidden');
    const hiddenText = hiddenRuns.map((i) => s.runs[i]!.text).join('').trim();
    if (hiddenRuns.length && hiddenText) {
      const first = v.runs[hiddenRuns[0]!]!;
      const reason = first.kind === 'hidden' ? first.reason : 'same-as-background';
      const allHidden = hiddenRuns.length === s.runs.length;
      // Removing a whole shape also removes its fill, which may be visible (a white box behind a
      // picture, a colored panel). Only shapes nobody can see at all are removed; otherwise only the text.
      const fix: Fix =
        allHidden && !s.cellOf && (reason === 'off-slide' || reason === 'hidden-shape')
          ? { kind: 'remove-shape', slide: slide.index, shapeKey: s.key }
          : { kind: 'remove-runs', slide: slide.index, shapeKey: s.key, runIndexes: hiddenRuns };
      out.push({
        id: `hidden:${s.key}`,
        rule: 'hidden-text',
        severity: 'serious',
        wcag: 'Hidden content (relates to WCAG 2.1 SC 1.3.2 Meaningful Sequence)',
        slide: slide.index,
        shapeKey: s.key,
        title: `Invisible text that screen readers and AI tools still read: "${hiddenText.length > 60 ? `${hiddenText.slice(0, 57)}...` : hiddenText}"`,
        detail: `Sighted readers cannot see it because the ${HIDDEN_REASON_TEXT[reason]}. ${reason === 'hidden-shape' ? 'AI text extractors' : 'Screen readers and AI text extractors'} still read it.`,
        evidence: s.runs[hiddenRuns[0]!]!.colorFrom,
        hiddenReason: reason,
        ...(first.ratio != null ? { ratio: first.ratio } : {}),
        fix,
      });
    }
    if (v.invisibleChars > 0) {
      out.push({
        id: `zero-width:${s.key}`,
        rule: 'hidden-text',
        severity: 'moderate',
        wcag: 'Hidden content (relates to WCAG 2.1 SC 1.3.2 Meaningful Sequence)',
        slide: slide.index,
        shapeKey: s.key,
        title: `${v.invisibleChars} invisible Unicode character${v.invisibleChars > 1 ? 's' : ''} in ${label(s)}`,
        detail: 'Zero-width, bidirectional-control or tag characters are invisible on screen but are passed to AI tools and can break screen reader pronunciation and search.',
        evidence: [],
        hiddenReason: 'zero-width',
        fix: { kind: 'strip-invisible-chars', slide: slide.index, shapeKey: s.key },
      });
    }
  }
  return out;
}

function altIssues(slide: ResolvedSlide, ctx: RuleContext): Issue[] {
  const out: Issue[] = [];
  for (const s of slide.shapes) {
    if (!['picture', 'chart', 'media'].includes(s.kind) || s.decorative || !onSlideVisible(s, ctx)) continue;
    const alt = s.descr.trim();
    const bad = !alt ? 'missing' : FILE_NAME_ALT.test(alt) || DEFAULT_NAME_ALT.test(alt) ? 'meaningless' : null;
    if (!bad) continue;
    out.push({
      id: `alt:${s.key}`,
      rule: 'alt-text',
      severity: 'serious',
      wcag: 'WCAG 2.1 SC 1.1.1 Non-text Content',
      slide: slide.index,
      shapeKey: s.key,
      title: bad === 'missing' ? `${s.kind === 'chart' ? 'Chart' : 'Image'} "${s.name}" has no alt text` : `Alt text "${alt}" is a file name or default name`,
      detail: `A screen reader announces only "${bad === 'missing' ? s.name || 'graphic' : alt}". Describe what the ${s.kind === 'chart' ? 'chart shows' : 'image conveys'}, or mark it decorative if it carries no information.`,
      evidence: [],
      needsInput: 'alt-text',
    });
  }
  return out;
}

/** Minimum width of a text box, relative to the slide, for it to be offered as the slide title. */
const TITLE_MIN_WIDTH = 0.4;

function titleCandidate(slide: ResolvedSlide, ctx: RuleContext): ResolvedShape | null {
  // A heading spans a good part of the slide; narrow labels and word-cloud words do not qualify.
  const candidates = slide.shapes.filter(
    (s) => s.kind === 'text' && !s.phType && !s.cellOf && onSlideVisible(s, ctx) && shapeText(s) && s.box.y < slide.size.h * 0.3 && s.box.w >= slide.size.w * TITLE_MIN_WIDTH,
  );
  if (!candidates.length) return null;
  const size = (s: ResolvedShape) => Math.max(...s.runs.map((r) => r.sizePt));
  return candidates.reduce((a, b) => (size(b) > size(a) || (size(b) === size(a) && b.box.y < a.box.y) ? b : a));
}

function titleIssues(slide: ResolvedSlide, ctx: RuleContext, titles: Map<string, number[]>): Issue[] {
  if (slide.hiddenSlide) return [];
  const title = slide.shapes.find((s) => s.isTitle && shapeText(s) && onSlideVisible(s, ctx));
  if (title) {
    const key = shapeText(title).toLowerCase().replace(/\s+/g, ' ');
    titles.set(key, [...(titles.get(key) ?? []), slide.index]);
    return [];
  }
  const cand = titleCandidate(slide, ctx);
  return [
    {
      id: `title:${slide.index}`,
      rule: 'slide-title',
      severity: 'serious',
      wcag: 'WCAG 2.1 SC 2.4.2 Page Titled',
      slide: slide.index,
      shapeKey: cand?.key ?? null,
      title: cand ? `Slide has no title; ${label(cand)} looks like one` : 'Slide has no title',
      detail: cand
        ? 'Screen reader users navigate by slide titles. The heading-like text box can be promoted to the title placeholder; its look is preserved.'
        : 'Screen reader users navigate by slide titles. Add a title to this slide in PowerPoint.',
      evidence: [],
      ...(cand ? { fix: { kind: 'set-title', slide: slide.index, shapeKey: cand.key } as Fix } : {}),
    },
  ];
}

function duplicateTitleIssues(titles: Map<string, number[]>): Issue[] {
  const out: Issue[] = [];
  for (const [text, slides] of titles) {
    if (slides.length < 2) continue;
    for (const idx of slides.slice(1)) {
      out.push({
        id: `dup-title:${idx}`,
        rule: 'duplicate-title',
        severity: 'minor',
        wcag: 'WCAG 2.1 SC 2.4.6 Headings and Labels',
        slide: idx,
        shapeKey: null,
        title: `Same title as slide ${slides[0]! + 1}: "${text}"`,
        detail: 'Identical titles make slides indistinguishable in a screen reader slide list. Add "(continued)" or a distinguishing word.',
        evidence: [],
      });
    }
  }
  return out;
}

// Reading order ------------------------------------------------------------

interface TopItem {
  top: number;
  /** Bounds of every object in this top-level entry (null when unknown, e.g. unsupported content). */
  box: Box | null;
  /** Bounds of the visible objects only, used for visual reading order. */
  visualBox: Box | null;
  readable: boolean; // contributes something a screen reader announces
  isTitle: boolean;
}

function unionBox(boxes: Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

function topItems(slide: ResolvedSlide, ctx: RuleContext): TopItem[] {
  const byTop = new Map<number, ResolvedShape[]>();
  for (const s of slide.shapes) byTop.set(s.top, [...(byTop.get(s.top) ?? []), s]);
  const count = slide.shapes.length ? Math.max(...slide.shapes.map((s) => s.top)) + 1 : 0;
  const items: TopItem[] = [];
  for (let t = 0; t < count; t++) {
    const members = byTop.get(t) ?? [];
    const visible = members.filter((s) => onSlideVisible(s, ctx));
    const readable = visible.some((s) => (s.kind === 'text' && shapeText(s)) || (['picture', 'chart', 'table', 'media'].includes(s.kind) && !s.decorative));
    items.push({
      top: t,
      // Stacking uses every member, visible or not: hidden objects still have a z-order.
      box: unionBox(members.map((s) => s.box)),
      visualBox: unionBox(visible.map((s) => s.box)),
      readable,
      isTitle: members.some((s) => s.isTitle),
    });
  }
  return items;
}

/** Visual order: title first, then rows top to bottom, left to right within a row. */
function visualRank(items: TopItem[], slideH: number): Map<number, number> {
  const band = slideH * 0.05;
  const visual = items
    .filter((i) => i.readable && i.visualBox)
    .sort((a, b) => {
      if (a.isTitle !== b.isTitle) return a.isTitle ? -1 : 1;
      const dy = a.visualBox!.y - b.visualBox!.y;
      if (Math.abs(dy) > band) return dy;
      return a.visualBox!.x - b.visualBox!.x;
    });
  return new Map(visual.map((i, r) => [i.top, r]));
}

/**
 * Reorder top-level shapes toward visual order without changing how overlapping shapes
 * stack: any pair that overlaps keeps its original relative order (Kahn's algorithm with
 * visual rank as priority).
 */
export function constrainedOrder(items: TopItem[], rank: Map<number, number>): number[] {
  const n = items.length;
  // Priority: readable items use their visual rank; others inherit the rank of the nearest readable item before them.
  const prio: number[] = [];
  let last = -1;
  for (const it of items) {
    const r = rank.get(it.top);
    if (r != null) last = r;
    prio.push(r != null ? r : last + 0.5);
  }
  const preds: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = items[i]!.box, b = items[j]!.box;
      // Unknown bounds count as overlapping everything, so such entries keep their stacking.
      if (!a || !b || boxesOverlap(a, b)) preds[j]!.push(i);
    }
  }
  const indeg = preds.map((p) => p.length);
  const succ: number[][] = Array.from({ length: n }, () => []);
  preds.forEach((ps, j) => ps.forEach((i) => succ[i]!.push(j)));
  const done: number[] = [];
  const ready = new Set(indeg.map((d, i) => (d === 0 ? i : -1)).filter((i) => i >= 0));
  while (ready.size) {
    let best = -1;
    for (const i of ready) if (best < 0 || prio[i]! < prio[best]! || (prio[i] === prio[best] && i < best)) best = i;
    ready.delete(best);
    done.push(best);
    for (const j of succ[best]!) if (--indeg[j]! === 0) ready.add(j);
  }
  return done.map((i) => items[i]!.top);
}

/** Share of item pairs whose relative order differs between two sequences (normalized Kendall tau distance). */
function inversionRatio(a: number[], b: number[]): number {
  const pos = new Map(b.map((t, i) => [t, i]));
  let inv = 0, pairs = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      pairs += 1;
      if (pos.get(a[i]!)! > pos.get(a[j]!)!) inv += 1;
    }
  }
  return pairs ? inv / pairs : 0;
}

/** Minimum share of swapped pairs before a non-title order difference is reported. */
const ORDER_INVERSION_THRESHOLD = 0.34;

function readingOrderIssues(slide: ResolvedSlide, ctx: RuleContext): Issue[] {
  const items = topItems(slide, ctx);
  const rank = visualRank(items, slide.size.h);
  const current = items.filter((i) => rank.has(i.top)).map((i) => i.top);
  const visual = [...rank.entries()].sort((a, b) => a[1] - b[1]).map(([t]) => t);
  if (current.length < 2 || current.every((t, i) => t === visual[i])) return [];
  const titleLate = !!items.find((i) => i.isTitle && rank.has(i.top)) && current[0] !== visual[0];
  // Small local swaps (a footnote read before a caption) are common and harmless; report only
  // a late title or an order that is substantially scrambled.
  if (!titleLate && (current.length < 3 || inversionRatio(current, visual) < ORDER_INVERSION_THRESHOLD)) return [];
  const order = constrainedOrder(items, rank);
  const changed = order.some((t, i) => t !== items[i]!.top);
  return [
    {
      id: `order:${slide.index}`,
      rule: 'reading-order',
      severity: titleLate ? 'serious' : 'moderate',
      wcag: 'WCAG 2.1 SC 1.3.2 Meaningful Sequence',
      slide: slide.index,
      shapeKey: null,
      title: titleLate ? 'Screen readers reach the title only after other content' : 'Screen reader order differs from the visual order',
      detail: changed
        ? 'Reordering the objects puts the title first and follows the slide top-to-bottom, left-to-right. Overlapping objects keep their stacking, so the slide looks the same.'
        : 'The objects overlap in a way that reordering would change how the slide looks. Fix the order in PowerPoint (Arrange > Reading Order).',
      evidence: [],
      ...(changed ? { fix: { kind: 'reorder', slide: slide.index, order } as Fix } : {}),
    },
  ];
}

function tableIssues(slide: ResolvedSlide, ctx: RuleContext): Issue[] {
  return slide.shapes
    .filter((s) => s.kind === 'table' && !s.tableHeader && onSlideVisible(s, ctx))
    .map((s) => ({
      id: `table:${s.key}`,
      rule: 'table-header' as const,
      severity: 'moderate' as const,
      wcag: 'WCAG 2.1 SC 1.3.1 Info and Relationships',
      slide: slide.index,
      shapeKey: s.key,
      title: `Table "${s.name}" has no header row`,
      detail: 'Without a header row a screen reader cannot announce which column a cell belongs to.',
      evidence: [],
      fix: { kind: 'table-header', slide: slide.index, shapeKey: s.key } as Fix,
    }));
}

export function computeVisibility(deck: ResolvedDeck): Map<string, ShapeVisibility> {
  const vis = new Map<string, ShapeVisibility>();
  for (const slide of deck.slides) for (const s of slide.shapes) vis.set(s.key, shapeVisibility(s, slide));
  return vis;
}

export function runRules(deck: ResolvedDeck, vis: Map<string, ShapeVisibility>): Issue[] {
  const ctx: RuleContext = { deck, vis };
  const titles = new Map<string, number[]>();
  const issues: Issue[] = [];
  for (const slide of deck.slides) {
    issues.push(
      ...titleIssues(slide, ctx, titles),
      ...readingOrderIssues(slide, ctx),
      ...hiddenIssues(slide, ctx),
      ...contrastIssues(slide, ctx),
      ...altIssues(slide, ctx),
      ...tableIssues(slide, ctx),
    );
  }
  issues.push(...duplicateTitleIssues(titles));
  return issues;
}
