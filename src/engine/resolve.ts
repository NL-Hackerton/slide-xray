import {
  BLACK,
  DEFAULT_CLR_MAP,
  WHITE,
  colorChild,
  composite,
  readClrMap,
  readClrMapOverride,
  readScheme,
  resolveColor,
  type ColorContext,
  type RGBA,
} from './color';
import type { Background, Box, ParaSpacing, ResolvedDeck, ResolvedRun, ResolvedShape, ResolvedSlide, ShapeKind, Step } from './model';
import type { PptxPackage } from './package';
import { DECORATIVE_EXT_URI, NS, attrBool, attrNum, desc, elementChildren, kid, kids, parseXml, path } from './xml';

const DEFAULT_SIZE_PT = 18;
const DEFAULT_SLIDE = { w: 12192000, h: 6858000 };

/** Layers of a master/layout/slide that participate in inheritance. */
interface Layer {
  part: string;
  root: Element; // p:sld / p:sldLayout / p:sldMaster
  spTree: Element | null;
}

interface SlideEnv {
  pkg: PptxPackage;
  ctx: ColorContext;
  slide: Layer;
  layout: Layer | null;
  master: Layer | null;
  theme: Document | null;
  themePart: string | null;
  presentation: Document | null;
}

interface TextSource {
  /** a:rPr or a:defRPr; null for a synthesized source that only carries a color. */
  el: Element | null;
  color?: RGBA;
  step: Step;
}

const TITLE_TYPES = new Set(['title', 'ctrTitle']);
const OTHER_STYLE_TYPES = new Set(['dt', 'ftr', 'sldNum', 'hdr']);

function layer(pkg: PptxPackage, part: string | null): Layer | null {
  if (!part) return null;
  const doc = pkg.xml(part);
  if (!doc) return null;
  const root = doc.documentElement;
  return { part, root, spTree: path(root, 'p:cSld', 'p:spTree') };
}

function shortPart(part: string): string {
  return part.replace(/^ppt\//, '');
}

// ---------------------------------------------------------------------------
// Placeholders

interface PhInfo {
  type: string; // normalized: absent type means 'obj'
  idx: string | null;
}

function placeholderOf(shapeEl: Element): PhInfo | null {
  const nv = elementChildren(shapeEl).find((c) => c.localName.startsWith('nv'));
  const ph = kid(kid(nv, NS.p, 'nvPr'), NS.p, 'ph');
  if (!ph) return null;
  return { type: ph.getAttribute('type') ?? 'obj', idx: ph.getAttribute('idx') };
}

function isBodyLike(type: string): boolean {
  return !TITLE_TYPES.has(type) && !OTHER_STYLE_TYPES.has(type);
}

/** Find the placeholder shape in a layout or master that a slide placeholder inherits from. */
function findPlaceholder(l: Layer | null, ph: PhInfo, byIdx: boolean): Element | null {
  if (!l?.spTree) return null;
  const candidates = desc(l.spTree, NS.p, 'sp').map((sp) => ({ sp, info: placeholderOf(sp) })).filter((c) => c.info);
  if (byIdx && ph.idx != null) {
    const m = candidates.find((c) => c.info!.idx === ph.idx);
    if (m) return m.sp;
  }
  const exact = candidates.find((c) => c.info!.type === ph.type);
  if (exact) return exact.sp;
  if (TITLE_TYPES.has(ph.type)) return candidates.find((c) => TITLE_TYPES.has(c.info!.type))?.sp ?? null;
  if (isBodyLike(ph.type)) return candidates.find((c) => c.info!.type === 'body')?.sp ?? null;
  return null;
}

function inheritedPlaceholders(env: SlideEnv, shapeEl: Element, owner: Layer): Array<{ sp: Element; part: string }> {
  const ph = placeholderOf(shapeEl);
  if (!ph) return [];
  const out: Array<{ sp: Element; part: string }> = [];
  if (owner === env.slide && env.layout) {
    const l = findPlaceholder(env.layout, ph, true);
    if (l) out.push({ sp: l, part: env.layout.part });
  }
  if (owner !== env.master && env.master) {
    const m = findPlaceholder(env.master, ph, false);
    if (m) out.push({ sp: m, part: env.master.part });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Geometry

interface Xform {
  // child -> parent mapping for group shapes
  ox: number;
  oy: number;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
}

const IDENTITY: Xform = { ox: 0, oy: 0, sx: 1, sy: 1, cx: 0, cy: 0 };

function readXfrm(xfrm: Element | null): Box | null {
  const off = kid(xfrm, NS.a, 'off');
  const ext = kid(xfrm, NS.a, 'ext');
  if (!off || !ext) return null;
  return { x: attrNum(off, 'x') ?? 0, y: attrNum(off, 'y') ?? 0, w: attrNum(ext, 'cx') ?? 0, h: attrNum(ext, 'cy') ?? 0 };
}

function spPrOf(shapeEl: Element): Element | null {
  return kid(shapeEl, NS.p, 'spPr') ?? kid(shapeEl, NS.p, 'grpSpPr');
}

function ownBox(shapeEl: Element): Box | null {
  if (shapeEl.localName === 'graphicFrame') return readXfrm(kid(shapeEl, NS.p, 'xfrm'));
  return readXfrm(kid(spPrOf(shapeEl), NS.a, 'xfrm'));
}

function applyXform(b: Box, t: Xform): Box {
  return { x: t.ox + (b.x - t.cx) * t.sx, y: t.oy + (b.y - t.cy) * t.sy, w: b.w * t.sx, h: b.h * t.sy };
}

function groupXform(grp: Element, parent: Xform): Xform {
  const xfrm = kid(kid(grp, NS.p, 'grpSpPr'), NS.a, 'xfrm');
  const off = kid(xfrm, NS.a, 'off');
  const ext = kid(xfrm, NS.a, 'ext');
  const chOff = kid(xfrm, NS.a, 'chOff');
  const chExt = kid(xfrm, NS.a, 'chExt');
  if (!off || !ext || !chOff || !chExt) return parent;
  const ecx = attrNum(ext, 'cx') ?? 0, ecy = attrNum(ext, 'cy') ?? 0;
  const ccx = attrNum(chExt, 'cx') || ecx || 1, ccy = attrNum(chExt, 'cy') || ecy || 1;
  const local: Xform = {
    ox: attrNum(off, 'x') ?? 0,
    oy: attrNum(off, 'y') ?? 0,
    sx: ecx / ccx,
    sy: ecy / ccy,
    cx: attrNum(chOff, 'x') ?? 0,
    cy: attrNum(chOff, 'y') ?? 0,
  };
  // compose: parent(local(p))
  return {
    ox: parent.ox + (local.ox - parent.cx) * parent.sx,
    oy: parent.oy + (local.oy - parent.cy) * parent.sy,
    sx: local.sx * parent.sx,
    sy: local.sy * parent.sy,
    cx: local.cx,
    cy: local.cy,
  };
}

function overlapFraction(inner: Box, outer: Box): number {
  const w = Math.min(inner.x + inner.w, outer.x + outer.w) - Math.max(inner.x, outer.x);
  const h = Math.min(inner.y + inner.h, outer.y + outer.h) - Math.max(inner.y, outer.y);
  if (w <= 0 || h <= 0 || inner.w <= 0 || inner.h <= 0) return 0;
  return (w * h) / (inner.w * inner.h);
}

export function boxesOverlap(a: Box, b: Box): boolean {
  return Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x) && Math.min(a.y + a.h, b.y + b.h) > Math.max(a.y, b.y);
}

// ---------------------------------------------------------------------------
// Fills

type Fill =
  | { kind: 'none' }
  | { kind: 'solid'; colors: RGBA[] }
  | { kind: 'image' }
  | { kind: 'unknown' };

function fillFromProps(props: Element | null, ctx: ColorContext): Fill | null {
  if (!props) return null;
  for (const c of elementChildren(props)) {
    if (c.namespaceURI !== NS.a) continue;
    switch (c.localName) {
      case 'noFill':
        return { kind: 'none' };
      case 'solidFill': {
        const col = colorChild(c);
        const v = col ? resolveColor(col, ctx) : null;
        return v ? { kind: 'solid', colors: [v] } : { kind: 'unknown' };
      }
      case 'gradFill': {
        const stops = desc(c, NS.a, 'gs')
          .map((gs) => colorChild(gs))
          .map((col) => (col ? resolveColor(col, ctx) : null))
          .filter((v): v is RGBA => v != null);
        return stops.length ? { kind: 'solid', colors: stops } : { kind: 'unknown' };
      }
      case 'pattFill': {
        const fg = colorChild(kid(c, NS.a, 'fgClr'));
        const bg = colorChild(kid(c, NS.a, 'bgClr'));
        const cols = [fg, bg].map((x) => (x ? resolveColor(x, ctx) : null)).filter((v): v is RGBA => v != null);
        return cols.length ? { kind: 'solid', colors: cols } : { kind: 'unknown' };
      }
      case 'blipFill':
        return { kind: 'image' };
      case 'grpFill':
        return { kind: 'unknown' };
      default:
        break;
    }
  }
  return null;
}

/** Resolve a style-matrix reference (a:fillRef / p:bgRef) into a fill using the theme's format scheme. */
function fillFromStyleRef(ref: Element | null, ctx: ColorContext, theme: Document | null, background: boolean): Fill | null {
  if (!ref) return null;
  const idx = attrNum(ref, 'idx') ?? 0;
  if (idx === 0) return { kind: 'none' };
  const col = colorChild(ref);
  const phClr = col ? resolveColor(col, ctx) ?? undefined : undefined;
  const fmt = theme?.getElementsByTagNameNS(NS.a, 'fmtScheme')[0];
  const list = background ? kid(fmt, NS.a, 'bgFillStyleLst') : kid(fmt, NS.a, 'fillStyleLst');
  const n = background ? idx - 1000 : idx;
  const entry = list ? elementChildren(list)[n - 1] : undefined;
  if (!entry) return phClr ? { kind: 'solid', colors: [phClr] } : { kind: 'unknown' };
  const wrapper = entry.ownerDocument.createElementNS(NS.a, 'a:wrap');
  wrapper.appendChild(entry.cloneNode(true));
  return fillFromProps(wrapper, { ...ctx, phClr });
}

function shapeFill(env: SlideEnv, shapeEl: Element, owner: Layer): Fill {
  if (shapeEl.localName === 'pic') return { kind: 'image' };
  if (shapeEl.localName === 'graphicFrame') return { kind: 'unknown' };
  if (shapeEl.localName !== 'sp') return { kind: 'none' };
  const own = fillFromProps(spPrOf(shapeEl), env.ctx);
  if (own) return own;
  const styleRef = path(shapeEl, 'p:style', 'a:fillRef');
  const fromStyle = fillFromStyleRef(styleRef, env.ctx, env.theme, false);
  if (fromStyle) return fromStyle;
  for (const { sp } of inheritedPlaceholders(env, shapeEl, owner)) {
    const f = fillFromProps(spPrOf(sp), env.ctx);
    if (f) return f;
  }
  return { kind: 'none' };
}

function slideBackground(env: SlideEnv): Fill {
  for (const l of [env.slide, env.layout, env.master]) {
    const bg = path(l?.root, 'p:cSld', 'p:bg');
    if (!bg) continue;
    const bgPr = kid(bg, NS.p, 'bgPr');
    if (bgPr) return fillFromProps(bgPr, env.ctx) ?? { kind: 'unknown' };
    const bgRef = kid(bg, NS.p, 'bgRef');
    if (bgRef) return fillFromStyleRef(bgRef, env.ctx, env.theme, true) ?? { kind: 'unknown' };
  }
  return { kind: 'solid', colors: [WHITE] };
}

// ---------------------------------------------------------------------------
// Text inheritance

function lvlProps(lstStyle: Element | null, lvl: number): Element | null {
  return kid(kid(lstStyle, NS.a, `lvl${lvl}pPr`), NS.a, 'defRPr');
}

function txStyleName(ph: PhInfo | null): 'titleStyle' | 'bodyStyle' | 'otherStyle' {
  if (!ph) return 'otherStyle';
  if (TITLE_TYPES.has(ph.type)) return 'titleStyle';
  if (OTHER_STYLE_TYPES.has(ph.type)) return 'otherStyle';
  return 'bodyStyle';
}

function textSources(env: SlideEnv, shapeEl: Element, owner: Layer, lvl: number, txBody: Element | null, styleFont: RGBA | null): TextSource[] {
  const out: TextSource[] = [];
  const shapeName = cNvPrOf(shapeEl)?.getAttribute('name') ?? 'shape';
  const own = lvlProps(kid(txBody, NS.a, 'lstStyle'), lvl);
  if (own) out.push({ el: own, step: { part: shortPart(owner.part), where: `"${shapeName}" list style, level ${lvl}` } });
  // The shape style's font color ranks below the shape's own list style and above inherited text styles.
  if (styleFont) out.push({ el: null, color: styleFont, step: { part: shortPart(owner.part), where: `"${shapeName}" shape style font color` } });
  const ph = placeholderOf(shapeEl);
  for (const { sp, part } of inheritedPlaceholders(env, shapeEl, owner)) {
    const p = lvlProps(path(sp, 'p:txBody', 'a:lstStyle'), lvl);
    if (p) out.push({ el: p, step: { part: shortPart(part), where: `inherited ${ph?.type ?? ''} placeholder, level ${lvl}` } });
  }
  if (ph && env.master) {
    const style = txStyleName(ph);
    const p = lvlProps(path(env.master.root, 'p:txStyles', `p:${style}`), lvl);
    if (p) out.push({ el: p, step: { part: shortPart(env.master.part), where: `master text style ${style}, level ${lvl}` } });
  } else {
    const def = env.presentation?.getElementsByTagNameNS(NS.p, 'defaultTextStyle')[0] ?? null;
    const p = lvlProps(def, lvl);
    if (p) out.push({ el: p, step: { part: 'presentation.xml', where: `default text style, level ${lvl}` } });
    if (env.master) {
      const o = lvlProps(path(env.master.root, 'p:txStyles', 'p:otherStyle'), lvl);
      if (o) out.push({ el: o, step: { part: shortPart(env.master.part), where: `master text style otherStyle, level ${lvl}` } });
    }
  }
  return out;
}

/** Text color from a run/default properties element: undefined if not specified there. */
function colorFromProps(props: Element, ctx: ColorContext): RGBA | 'none' | undefined {
  for (const c of elementChildren(props)) {
    if (c.namespaceURI !== NS.a) continue;
    if (c.localName === 'noFill') return 'none';
    if (c.localName === 'solidFill') {
      const col = colorChild(c);
      return (col && resolveColor(col, ctx)) || undefined;
    }
    if (c.localName === 'gradFill') {
      const col = colorChild(desc(c, NS.a, 'gs')[0]);
      return (col && resolveColor(col, ctx)) || undefined;
    }
  }
  return undefined;
}

function fontScale(env: SlideEnv, shapeEl: Element, owner: Layer): number {
  const chain = [shapeEl, ...inheritedPlaceholders(env, shapeEl, owner).map((x) => x.sp)];
  for (const sp of chain) {
    const bodyPr = path(sp, 'p:txBody', 'a:bodyPr');
    const norm = kid(bodyPr, NS.a, 'normAutofit');
    if (norm) return (attrNum(norm, 'fontScale') ?? 100000) / 100000;
    if (kid(bodyPr, NS.a, 'noAutofit') || kid(bodyPr, NS.a, 'spAutoFit')) return 1;
  }
  return 1;
}

interface ResolvedText {
  runs: ResolvedRun[];
  /** Effective paragraph alignment per paragraph index (l, ctr, r, just, ...). */
  paraAlign: string[];
  /** Effective line and paragraph spacing elements per paragraph index (absent means PowerPoint defaults). */
  paraSpacing: ParaSpacing[];
}

function resolveRuns(env: SlideEnv, shapeEl: Element, owner: Layer, txBody: Element | null, shapeLabel: string): ResolvedText {
  if (!txBody) return { runs: [], paraAlign: [], paraSpacing: [] };
  const runs: ResolvedRun[] = [];
  const paraAlign: string[] = [];
  const paraSpacing: ParaSpacing[] = [];
  const scale = fontScale(env, shapeEl, owner);
  const styleFont = colorChild(path(shapeEl, 'p:style', 'a:fontRef'));
  const styleFontColor = styleFont ? resolveColor(styleFont, env.ctx) : null;
  const sourcesByLvl = new Map<number, TextSource[]>();
  kids(txBody, NS.a, 'p').forEach((p, para) => {
    const pPr = kid(p, NS.a, 'pPr');
    const lvl = (attrNum(pPr, 'lvl') ?? 0) + 1;
    let sources = sourcesByLvl.get(lvl);
    if (!sources) {
      sources = textSources(env, shapeEl, owner, lvl, txBody, styleFontColor);
      sourcesByLvl.set(lvl, sources);
    }
    // Alignment and spacing live on the paragraph properties that own each a:defRPr.
    const pPrChain = [pPr, ...sources.map((s) => s.el?.parentElement ?? null)].filter((e): e is Element => !!e);
    paraAlign[para] = pPrChain.map((e) => e.getAttribute('algn')).find((a): a is string => !!a) ?? 'l';
    const spacing: ParaSpacing = {};
    for (const tag of ['lnSpc', 'spcBef', 'spcAft'] as const) {
      const found = pPrChain.map((e) => kid(e, NS.a, tag)).find((e): e is Element => !!e);
      if (found) spacing[tag] = found;
    }
    paraSpacing[para] = spacing;
    for (const r of elementChildren(p)) {
      if (r.namespaceURI !== NS.a || (r.localName !== 'r' && r.localName !== 'fld')) continue;
      const text = kid(r, NS.a, 't')?.textContent ?? '';
      if (text === '') continue;
      const rPr = kid(r, NS.a, 'rPr');
      const chain: TextSource[] = [
        ...(rPr ? [{ el: rPr, step: { part: shortPart(owner.part), where: `${shapeLabel} run properties` } }] : []),
        ...sources,
      ];
      let color: RGBA | null = null;
      let colorFrom: Step[] = [];
      const visited: Step[] = [];
      for (const s of chain) {
        visited.push(s.step);
        const c = s.el ? colorFromProps(s.el, env.ctx) : s.color;
        if (c === 'none') color = { ...BLACK, a: 0 };
        else if (c) color = c;
        if (color) {
          colorFrom = [...visited];
          break;
        }
      }
      if (!color) {
        color = env.ctx.scheme.get(env.ctx.clrMap.tx1 ?? 'dk1') ?? BLACK;
        colorFrom = [...visited, { part: env.themePart ? shortPart(env.themePart) : 'theme', where: 'default text color tx1' }];
      }
      let size: number | undefined;
      let sizeFrom: Step[] = [{ part: 'PowerPoint default', where: `${DEFAULT_SIZE_PT} pt` }];
      let bold: boolean | undefined;
      let font: string | undefined;
      const sizeVisited: Step[] = [];
      for (const s of chain) {
        if (!s.el) continue;
        sizeVisited.push(s.step);
        const sz = attrNum(s.el, 'sz');
        if (size == null && sz != null) {
          size = sz / 100;
          sizeFrom = [...sizeVisited];
        }
        bold ??= attrBool(s.el, 'b');
        font ??= kid(s.el, NS.a, 'latin')?.getAttribute('typeface') ?? undefined;
      }
      const base = size ?? DEFAULT_SIZE_PT;
      runs.push({ text, color, colorFrom, sizePt: base * scale, baseSizePt: base, sizeFrom, bold: bold ?? false, font: font ?? '+mn-lt', para, el: r });
    }
  });
  return { runs, paraAlign, paraSpacing };
}

// ---------------------------------------------------------------------------
// Shapes

interface DrawnShape {
  el: Element;
  box: Box | null;
  fill: Fill;
  owner: Layer;
  /** The fill covers (roughly) the whole bounding box. Irregular outlines only partly do. */
  rectLike: boolean;
}

const RECT_LIKE_GEOMETRY = new Set(['rect', 'roundRect', 'snip1Rect', 'snip2SameRect', 'snip2DiagRect', 'snipRoundRect', 'round1Rect', 'round2SameRect', 'round2DiagRect', 'flowChartProcess', 'flowChartAlternateProcess', 'plaque', 'frame']);

function isRectLike(el: Element): boolean {
  if (el.localName !== 'sp') return el.localName === 'pic' || el.localName === 'graphicFrame';
  const spPr = kid(el, NS.p, 'spPr');
  if (kid(spPr, NS.a, 'custGeom')) return false;
  const prst = kid(spPr, NS.a, 'prstGeom')?.getAttribute('prst');
  return !prst || RECT_LIKE_GEOMETRY.has(prst);
}

function shapeBox(env: SlideEnv, el: Element, owner: Layer, t: Xform): Box | null {
  let b = ownBox(el);
  if (!b) {
    for (const { sp } of inheritedPlaceholders(env, el, owner)) {
      b = ownBox(sp);
      if (b) break;
    }
  }
  return b ? applyXform(b, t) : null;
}

/** Walk an spTree depth-first, yielding drawable leaves with their group transform and top-level index. */
function* walk(spTree: Element | null): Generator<{ el: Element; t: Xform; top: number; topEl: Element; hiddenAncestor: boolean }> {
  if (!spTree) return;
  let top = -1;
  function* rec(el: Element, t: Xform, topIdx: number, topEl: Element, hidden: boolean): Generator<{ el: Element; t: Xform; top: number; topEl: Element; hiddenAncestor: boolean }> {
    if (el.namespaceURI !== NS.p) {
      // mc:AlternateContent: take the first choice's or fallback's shapes
      if (el.localName === 'AlternateContent') {
        const branch = elementChildren(el).find((c) => c.localName === 'Fallback') ?? elementChildren(el)[0];
        if (branch) for (const c of elementChildren(branch)) yield* rec(c, t, topIdx, topEl, hidden);
      }
      return;
    }
    if (el.localName === 'grpSp') {
      const nvHidden = attrBool(path(el, 'p:nvGrpSpPr', 'p:cNvPr'), 'hidden') ?? false;
      const gt = groupXform(el, t);
      for (const c of elementChildren(el)) yield* rec(c, gt, topIdx, topEl, hidden || nvHidden);
      return;
    }
    if (['sp', 'pic', 'graphicFrame', 'cxnSp', 'contentPart'].includes(el.localName)) {
      yield { el, t, top: topIdx, topEl, hiddenAncestor: hidden };
    }
  }
  for (const c of elementChildren(spTree)) {
    if (c.localName === 'nvGrpSpPr' || c.localName === 'grpSpPr' || c.localName === 'extLst') continue;
    top += 1;
    yield* rec(c, IDENTITY, top, c, false);
  }
}

function cNvPrOf(el: Element): Element | null {
  const nv = elementChildren(el).find((c) => c.localName.startsWith('nv'));
  return kid(nv, NS.p, 'cNvPr');
}

function isDecorative(cNvPr: Element | null): boolean {
  for (const ext of desc(cNvPr, NS.a, 'ext')) {
    if (ext.getAttribute('uri') === DECORATIVE_EXT_URI) {
      const dec = elementChildren(ext).find((c) => c.localName === 'decorative');
      return dec?.getAttribute('val') !== '0';
    }
  }
  return false;
}

function kindOf(el: Element): ShapeKind {
  switch (el.localName) {
    case 'pic': {
      const nvPr = path(el, 'p:nvPicPr', 'p:nvPr');
      const media = nvPr && elementChildren(nvPr).some((c) => ['videoFile', 'audioFile', 'quickTimeFile'].includes(c.localName));
      return media ? 'media' : 'picture';
    }
    case 'graphicFrame': {
      const uri = path(el, 'a:graphic', 'a:graphicData')?.getAttribute('uri') ?? '';
      if (uri.endsWith('/table')) return 'table';
      if (uri.includes('chart') || uri.includes('diagram')) return 'chart';
      return 'other';
    }
    case 'sp':
      return kid(el, NS.p, 'txBody') ? 'text' : 'other';
    default:
      return 'other';
  }
}

/** Composite fills from bottom to top over the text box, producing the effective background. */
function backgroundUnder(textBox: Box, slideBg: Fill, below: DrawnShape[], ownFill: Fill): Background {
  let colors: RGBA[] | null;
  if (slideBg.kind === 'solid') colors = slideBg.colors.map((c) => composite(c, WHITE));
  else if (slideBg.kind === 'image') colors = null;
  else colors = [WHITE];
  let image = slideBg.kind === 'image';
  const under = below.filter((d) => d.box && d.fill.kind !== 'none' && overlapFraction(textBox, d.box) >= 0.5);
  // A filled freeform or ellipse under the text covers only part of its bounding box, so the
  // color directly behind the glyphs is not known from the file alone.
  if (under.some((d) => !d.rectLike)) return { kind: 'unknown', reason: 'An irregular shape (not a rectangle) sits behind this text, so its exact background varies. Check contrast by eye.' };
  const layers = [...under.map((d) => d.fill), ownFill];
  for (const f of layers) {
    if (f.kind === 'none') continue;
    if (f.kind === 'image') {
      image = true;
      colors = null;
      continue;
    }
    if (f.kind === 'unknown') return { kind: 'unknown', reason: 'A shape behind this text uses a fill that cannot be evaluated.' };
    const opaque = f.colors.every((c) => c.a >= 0.999);
    if (image && !opaque) continue; // translucent color over an image: still image-dependent
    if (opaque) {
      colors = f.colors.map((c) => ({ ...c, a: 1 }));
      image = false;
    } else {
      const base: RGBA[] = colors ?? [WHITE];
      const next: RGBA[] = [];
      for (const top of f.colors) for (const b of base) next.push(composite(top, b));
      colors = next.slice(0, 8);
    }
  }
  if (image || !colors) return { kind: 'image' };
  return { kind: 'solid', colors };
}

function tableInfo(el: Element): { header: boolean; cells: string[][] } {
  const tbl = path(el, 'a:graphic', 'a:graphicData', 'a:tbl');
  const header = attrBool(kid(tbl, NS.a, 'tblPr'), 'firstRow') ?? false;
  const cells = kids(tbl, NS.a, 'tr').map((tr) =>
    kids(tr, NS.a, 'tc').map((tc) => desc(kid(tc, NS.a, 'txBody'), NS.a, 't').map((t) => t.textContent ?? '').join('')),
  );
  return { header, cells };
}

// ---------------------------------------------------------------------------
// Table cells

/**
 * PowerPoint's default table style ("Medium Style 2 - Accent 1"). Files reference built-in styles
 * by GUID and often do not store their definition, so the default one is defined here. Other
 * built-in styles are only used when the file stores them in ppt/tableStyles.xml.
 */
const DEFAULT_TABLE_STYLE_ID = '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}';
const DEFAULT_TABLE_STYLE_XML = `<a:tblStyle xmlns:a="${NS.a}" styleId="${DEFAULT_TABLE_STYLE_ID}" styleName="Medium Style 2 - Accent 1">
<a:wholeTbl><a:tcTxStyle><a:fontRef idx="minor"/><a:schemeClr val="dk1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="20000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:wholeTbl>
<a:band1H><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:band1H>
<a:band1V><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr></a:solidFill></a:fill></a:tcStyle></a:band1V>
<a:lastCol><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:lastCol>
<a:firstCol><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstCol>
<a:lastRow><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:lastRow>
<a:firstRow><a:tcTxStyle b="on"><a:fontRef idx="minor"/><a:schemeClr val="lt1"/></a:tcTxStyle><a:tcStyle><a:fill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:fill></a:tcStyle></a:firstRow>
</a:tblStyle>`;

function tableStyle(env: SlideEnv, tbl: Element | null): { el: Element | null; known: boolean } {
  const tblPr = kid(tbl, NS.a, 'tblPr');
  const styleId = kid(tblPr, NS.a, 'tableStyleId')?.textContent?.trim() ?? null;
  // A table without a style ID is drawn without a table style (the list's "def" only applies to new tables).
  if (!styleId) return { el: null, known: true };
  const list = env.pkg.xml('ppt/tableStyles.xml')?.documentElement ?? null;
  const id = styleId;
  const stored = kids(list, NS.a, 'tblStyle').find((s) => s.getAttribute('styleId') === id);
  if (stored) return { el: stored, known: true };
  if (id === DEFAULT_TABLE_STYLE_ID) return { el: parseXml(DEFAULT_TABLE_STYLE_XML).documentElement, known: true };
  return { el: null, known: false };
}

/** Style regions that apply to a cell, highest priority first. */
function cellRegions(tblPr: Element | null, r: number, c: number, rows: number, cols: number): string[] {
  const on = (name: string) => attrBool(tblPr, name) ?? false;
  const out: string[] = [];
  if (on('firstRow') && r === 0) out.push('firstRow');
  if (on('lastRow') && r === rows - 1) out.push('lastRow');
  if (on('firstCol') && c === 0) out.push('firstCol');
  if (on('lastCol') && c === cols - 1) out.push('lastCol');
  const bodyRow = r - (on('firstRow') ? 1 : 0);
  const bodyCol = c - (on('firstCol') ? 1 : 0);
  if (on('bandRow') && bodyRow >= 0) out.push(bodyRow % 2 === 0 ? 'band1H' : 'band2H');
  if (on('bandCol') && bodyCol >= 0) out.push(bodyCol % 2 === 0 ? 'band1V' : 'band2V');
  out.push('wholeTbl');
  return out;
}

interface TableCellShape {
  r: number;
  c: number;
  box: Box;
  runs: ResolvedRun[];
  background: Background;
}

/**
 * Resolve every table cell into text runs with effective color, size and background, so the same
 * contrast and hidden-text rules apply to tables. Cells of a table whose built-in style is not stored
 * in the file are skipped unless their fill and text colors are all explicit.
 */
function resolveTableCells(env: SlideEnv, frame: Element, box: Box, slideBg: Fill, below: DrawnShape[]): TableCellShape[] {
  const tbl = path(frame, 'a:graphic', 'a:graphicData', 'a:tbl');
  if (!tbl) return [];
  const tblPr = kid(tbl, NS.a, 'tblPr');
  const style = tableStyle(env, tbl);
  const rowsEl = kids(tbl, NS.a, 'tr');
  // PowerPoint lays a table out from its grid and row heights, not from the frame size, so a
  // table can be taller than its frame. Rows with h="0" grow to fit their text; when no heights are
  // stored, spread the frame height evenly.
  const colW = kids(kid(tbl, NS.a, 'tblGrid'), NS.a, 'gridCol').map((g) => attrNum(g, 'w') ?? 0);
  const stored = rowsEl.map((tr) => attrNum(tr, 'h') ?? 0);
  const rowH = stored.some((v) => v > 0) ? stored : rowsEl.map(() => box.h / Math.max(1, rowsEl.length));
  const sx = colW.some((v) => v > 0) ? 1 : 0, sy = 1;
  const out: TableCellShape[] = [];
  let y = box.y;
  rowsEl.forEach((tr, r) => {
    let x = box.x;
    kids(tr, NS.a, 'tc').forEach((tc, c) => {
      const w = (colW[c] ?? 0) * sx, h = (rowH[r] ?? 0) * sy;
      const cellBox = { x, y, w, h };
      x += w;
      if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') return;
      const regions = style.el ? cellRegions(tblPr, r, c, rowsEl.length, colW.length).map((n) => kid(style.el, NS.a, n)).filter((e): e is Element => !!e) : [];
      const ownFill = fillFromProps(kid(tc, NS.a, 'tcPr'), env.ctx);
      let fill: Fill = ownFill ?? { kind: 'none' };
      if (!ownFill) {
        for (const reg of regions) {
          const tcStyle = kid(reg, NS.a, 'tcStyle');
          const f = fillFromProps(kid(tcStyle, NS.a, 'fill'), env.ctx) ?? fillFromStyleRef(kid(tcStyle, NS.a, 'fillRef'), env.ctx, env.theme, false);
          if (f) {
            fill = f;
            break;
          }
        }
      }
      const styleText = regions.map((reg) => kid(reg, NS.a, 'tcTxStyle')).filter((e): e is Element => !!e);
      const styleColor = styleText.map((t) => colorChild(t)).find((e): e is Element => !!e);
      const styleBold = styleText.map((t) => t.getAttribute('b')).find((b): b is string => !!b);
      const runs: ResolvedRun[] = [];
      kids(kid(tc, NS.a, 'txBody'), NS.a, 'p').forEach((p, para) => {
        for (const run of elementChildren(p)) {
          if (run.namespaceURI !== NS.a || (run.localName !== 'r' && run.localName !== 'fld')) continue;
          const text = kid(run, NS.a, 't')?.textContent ?? '';
          if (!text) continue;
          const rPr = kid(run, NS.a, 'rPr');
          const own = rPr ? colorFromProps(rPr, env.ctx) : undefined;
          const fromStyle = styleColor ? resolveColor(styleColor, env.ctx) : null;
          let color: RGBA;
          let colorFrom: Step[];
          if (own === 'none') {
            color = { ...BLACK, a: 0 };
            colorFrom = [{ part: shortPart(env.slide.part), where: 'table cell run properties' }];
          } else if (own) {
            color = own;
            colorFrom = [{ part: shortPart(env.slide.part), where: 'table cell run properties' }];
          } else if (fromStyle) {
            color = fromStyle;
            colorFrom = [{ part: shortPart(env.slide.part), where: 'table cell (no own color)' }, { part: style.el?.ownerDocument === env.pkg.xml('ppt/tableStyles.xml') ? 'tableStyles.xml' : 'PowerPoint default table style', where: 'table style text color' }];
          } else {
            color = env.ctx.scheme.get(env.ctx.clrMap.tx1 ?? 'dk1') ?? BLACK;
            colorFrom = [{ part: env.themePart ? shortPart(env.themePart) : 'theme', where: 'default text color tx1' }];
          }
          const sz = attrNum(rPr, 'sz');
          const size = sz != null ? sz / 100 : DEFAULT_SIZE_PT;
          const b = attrBool(rPr, 'b') ?? (styleBold ? styleBold === 'on' || styleBold === '1' : false);
          runs.push({
            text, color, colorFrom, sizePt: size, baseSizePt: size,
            sizeFrom: [{ part: shortPart(env.slide.part), where: sz != null ? 'table cell run properties' : 'PowerPoint default 18 pt' }],
            bold: b, font: kid(rPr, NS.a, 'latin')?.getAttribute('typeface') ?? '+mn-lt', para, el: run,
          });
        }
      });
      // Unknown built-in style: colors without explicit cell values cannot be resolved; skip those cells.
      const explicit = !!ownFill && runs.every((rn) => !!kid(rn.el, NS.a, 'rPr') && colorFromProps(kid(rn.el, NS.a, 'rPr')!, env.ctx) !== undefined);
      if (!style.known && !explicit) return;
      out.push({ r, c, box: cellBox, runs, background: backgroundUnder(cellBox, slideBg, below, fill) });
    });
    y += (rowH[r] ?? 0) * sy;
  });
  return out;
}

function notesText(pkg: PptxPackage, slidePart: string): string {
  const notesPart = pkg.notesOf(slidePart);
  const doc = notesPart ? pkg.xml(notesPart) : null;
  if (!doc) return '';
  const out: string[] = [];
  for (const sp of desc(doc, NS.p, 'sp')) {
    const ph = placeholderOf(sp);
    if (ph && ph.type !== 'body') continue; // skip slide image, slide number
    const paras = desc(kid(sp, NS.p, 'txBody'), NS.a, 'p').map((p) => desc(p, NS.a, 't').map((t) => t.textContent ?? '').join(''));
    const text = paras.join('\n').trim();
    if (text) out.push(text);
  }
  return out.join('\n');
}

function colorContext(env: Omit<SlideEnv, 'ctx'>): ColorContext {
  const scheme = readScheme(env.theme);
  let clrMap = readClrMap(kid(env.master?.root, NS.p, 'clrMap')) ?? DEFAULT_CLR_MAP;
  const layoutOvr = readClrMapOverride(env.layout?.root);
  if (layoutOvr) clrMap = layoutOvr;
  const slideOvr = readClrMapOverride(env.slide.root);
  if (slideOvr) clrMap = slideOvr;
  return { scheme, clrMap: { ...DEFAULT_CLR_MAP, ...clrMap } };
}

export function resolveSlide(pkg: PptxPackage, part: string, index: number, size: { w: number; h: number }): ResolvedSlide {
  const slide = layer(pkg, part)!;
  const layoutPart = pkg.layoutOf(part);
  const layout = layer(pkg, layoutPart);
  const masterPart = layoutPart ? pkg.masterOf(layoutPart) : null;
  const master = layer(pkg, masterPart);
  const themePart = masterPart ? pkg.themeOf(masterPart) : null;
  const base = { pkg, slide, layout, master, theme: themePart ? pkg.xml(themePart) : null, themePart, presentation: pkg.xml('ppt/presentation.xml') };
  const env: SlideEnv = { ...base, ctx: colorContext(base) };

  const slideBg = slideBackground(env);
  const drawn: DrawnShape[] = [];
  // Master and layout non-placeholder shapes are drawn beneath slide content unless hidden by showMasterSp="0".
  const showMaster = slide.root.getAttribute('showMasterSp') !== '0';
  const showMasterFromLayout = layout?.root.getAttribute('showMasterSp') !== '0';
  if (showMaster) {
    for (const l of [showMasterFromLayout ? master : null, layout]) {
      if (!l) continue;
      for (const w of walk(l.spTree)) {
        if (placeholderOf(w.el)) continue;
        drawn.push({ el: w.el, box: shapeBox(env, w.el, l, w.t), fill: shapeFill(env, w.el, l), owner: l, rectLike: isRectLike(w.el) });
      }
    }
  }
  const masterCount = drawn.length;

  const shapes: ResolvedShape[] = [];
  const items = [...walk(slide.spTree)];
  for (const w of items) {
    drawn.push({ el: w.el, box: shapeBox(env, w.el, slide, w.t), fill: shapeFill(env, w.el, slide), owner: slide, rectLike: isRectLike(w.el) });
  }
  // Shape IDs should be unique per slide but some generators repeat them; keys must stay unique.
  const usedKeys = new Set<string>();
  const uniqueKey = (base: string) => {
    let key = base;
    for (let n = 2; usedKeys.has(key); n++) key = `${base}#${n}`;
    usedKeys.add(key);
    return key;
  };
  items.forEach((w, i) => {
    const el = w.el;
    const d = drawn[masterCount + i]!;
    const cNvPr = cNvPrOf(el);
    const id = cNvPr?.getAttribute('id') ?? String(i);
    const name = cNvPr?.getAttribute('name') ?? '';
    const ph = placeholderOf(el);
    const kind = kindOf(el);
    const box = d.box ?? { x: 0, y: 0, w: 0, h: 0 };
    const label = `"${name || `shape ${id}`}"`;
    const text = kind === 'text' ? resolveRuns(env, el, slide, kid(el, NS.p, 'txBody'), label) : { runs: [], paraAlign: [], paraSpacing: [] };
    const anchor =
      [el, ...inheritedPlaceholders(env, el, slide).map((x) => x.sp)]
        .map((sp) => path(sp, 'p:txBody', 'a:bodyPr')?.getAttribute('anchor'))
        .find((a): a is string => !!a) ?? 't';
    const below = drawn.slice(0, masterCount + i);
    const ownFill = d.fill;
    const background: Background = kind === 'text' ? backgroundUnder(box, slideBg, below, ownFill) : { kind: 'unknown', reason: 'not a text shape' };
    const table = kind === 'table' ? tableInfo(el) : null;
    const shapeKey = uniqueKey(`${index}:${id}`);
    shapes.push({
      key: shapeKey,
      slide: index,
      id,
      name,
      kind,
      box,
      top: w.top,
      hidden: (attrBool(cNvPr, 'hidden') ?? false) || w.hiddenAncestor,
      descr: cNvPr?.getAttribute('descr') ?? '',
      decorative: isDecorative(cNvPr),
      phType: ph?.type ?? null,
      isTitle: ph ? TITLE_TYPES.has(ph.type) : false,
      runs: text.runs,
      paraAlign: text.paraAlign,
      paraSpacing: text.paraSpacing,
      anchor,
      background,
      opaqueFill: d.rectLike && (ownFill.kind === 'image' || (ownFill.kind === 'solid' && ownFill.colors.every((c) => c.a >= 0.999))),
      ...(table ? { tableHeader: table.header, cells: table.cells } : {}),
      el,
      cNvPr,
      topEl: w.topEl,
    });
    if (kind === 'table') {
      const tableKey = shapeKey;
      for (const cell of resolveTableCells(env, el, box, slideBg, below)) {
        const cellId = `${id}:r${cell.r}c${cell.c}`;
        shapes.push({
          key: `${shapeKey}:r${cell.r}c${cell.c}`,
          slide: index,
          id: cellId,
          name: `${name || 'Table'} cell ${cell.r + 1},${cell.c + 1}`,
          kind: 'text',
          box: cell.box,
          top: w.top,
          hidden: (attrBool(cNvPr, 'hidden') ?? false) || w.hiddenAncestor,
          descr: '',
          decorative: false,
          phType: null,
          isTitle: false,
          runs: cell.runs,
          paraAlign: [],
          paraSpacing: [],
          anchor: 't',
          background: cell.background,
          opaqueFill: false,
          cellOf: tableKey,
          el,
          cNvPr: null,
          topEl: w.topEl,
        });
      }
    }
  });

  return {
    index,
    part,
    layoutPart,
    masterPart,
    hiddenSlide: slide.root.getAttribute('show') === '0',
    size,
    shapes,
    notes: notesText(pkg, part),
  };
}

export function resolveDeck(pkg: PptxPackage): ResolvedDeck {
  const pres = pkg.xml('ppt/presentation.xml');
  const sldSz = pres?.getElementsByTagNameNS(NS.p, 'sldSz')[0];
  const size = sldSz ? { w: attrNum(sldSz, 'cx') ?? DEFAULT_SLIDE.w, h: attrNum(sldSz, 'cy') ?? DEFAULT_SLIDE.h } : DEFAULT_SLIDE;
  const slides = pkg.slideParts().map((part, i) => resolveSlide(pkg, part, i, size));
  return { slides, size };
}
