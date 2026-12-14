import { rgbaToHex } from './color';
import type { Fix, ResolvedDeck, ResolvedShape } from './model';
import type { PptxPackage } from './package';
import { DECORATIVE_EXT_URI, NS, createEl, elementChildren, insertInOrder, kid, path } from './xml';
import { INVISIBLE_CHARS } from './visibility';

// Schema sequence of a:rPr children (CT_TextCharacterProperties).
const RPR_ORDER = [
  'ln', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'effectLst', 'effectDag',
  'highlight', 'uLnTx', 'uLn', 'uFillTx', 'uFill', 'latin', 'ea', 'cs', 'sym', 'hlinkClick', 'hlinkMouseOver', 'rtl', 'extLst',
] as const;
const FILL_TAGS = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill']);
// Schema sequence of a:bodyPr children.
const BODYPR_ORDER = ['prstTxWarp', 'noAutofit', 'normAutofit', 'spAutoFit', 'scene3d', 'sp3d', 'flatTx', 'extLst'] as const;
// Schema sequence of a:pPr children.
const PPR_ORDER = [
  'lnSpc', 'spcBef', 'spcAft', 'buClrTx', 'buClr', 'buSzTx', 'buSzPct', 'buSzPts', 'buFontTx', 'buFont',
  'buNone', 'buAutoNum', 'buChar', 'buBlip', 'tabLst', 'defRPr', 'extLst',
] as const;
// Schema sequence of p:spPr children.
const SPPR_ORDER = ['xfrm', 'custGeom', 'prstGeom', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'ln', 'effectLst', 'effectDag', 'scene3d', 'sp3d', 'extLst'] as const;
// Schema sequence of p:cNvPr children.
const CNVPR_ORDER = ['hlinkClick', 'hlinkHover', 'extLst'] as const;
// Schema sequence of p:nvPr children.
const NVPR_ORDER = ['ph', 'audioCd', 'wavAudioFile', 'audioFile', 'videoFile', 'quickTimeFile', 'custDataLst', 'extLst'] as const;

function runProps(run: Element): Element {
  let rPr = kid(run, NS.a, 'rPr');
  if (!rPr) {
    rPr = createEl(run.ownerDocument, NS.a, 'rPr');
    run.insertBefore(rPr, run.firstElementChild);
  }
  return rPr;
}

function setSolidColor(rPr: Element, hex: string): void {
  for (const c of elementChildren(rPr)) if (c.namespaceURI === NS.a && FILL_TAGS.has(c.localName)) rPr.removeChild(c);
  const doc = rPr.ownerDocument;
  const fill = createEl(doc, NS.a, 'solidFill');
  const clr = createEl(doc, NS.a, 'srgbClr');
  clr.setAttribute('val', hex);
  fill.appendChild(clr);
  insertInOrder(rPr, fill, RPR_ORDER);
}

function removeShape(shape: ResolvedShape): void {
  let el: Element | null = shape.el;
  while (el) {
    const parent: Element | null = el.parentElement;
    el.remove();
    // Drop groups that no longer contain any drawable child.
    if (parent && parent.localName === 'grpSp' && !elementChildren(parent).some((c) => !['nvGrpSpPr', 'grpSpPr', 'extLst'].includes(c.localName))) {
      el = parent;
    } else {
      el = null;
    }
  }
}

/**
 * Remove hidden runs. A paragraph left without text keeps its line (an empty paragraph sized like
 * the removed text) so the visible lines below do not move up.
 */
function removeRuns(shape: ResolvedShape, indexes: number[]): void {
  const doc = shape.el.ownerDocument;
  for (const i of indexes) {
    const run = shape.runs[i];
    const p = run?.el?.parentElement;
    if (!run?.el || !p) continue;
    run.el.remove();
    if (elementChildren(p).some((c) => c.localName === 'r' || c.localName === 'fld')) continue;
    let end = kid(p, NS.a, 'endParaRPr');
    if (!end) {
      end = createEl(doc, NS.a, 'endParaRPr');
      p.appendChild(end);
    }
    end.setAttribute('sz', String(Math.round(run.baseSizePt * 100)));
  }
}

/** Promote a text box to the slide title placeholder, writing its current look explicitly so nothing moves or restyles. */
function promoteToTitle(shape: ResolvedShape, slideShapes: ResolvedShape[]): void {
  for (const s of slideShapes) {
    if (s.isTitle && s !== shape && !s.runs.some((r) => r.text.trim())) removeShape(s);
  }
  const doc = shape.el.ownerDocument;
  for (const run of shape.runs) {
    if (!run.el) continue;
    const rPr = runProps(run.el);
    if (!rPr.hasAttribute('sz')) rPr.setAttribute('sz', String(Math.round(run.baseSizePt * 100)));
    if (!rPr.hasAttribute('b')) rPr.setAttribute('b', run.bold ? '1' : '0');
    if (!elementChildren(rPr).some((c) => FILL_TAGS.has(c.localName))) setSolidColor(rPr, rgbaToHex(run.color));
    if (!kid(rPr, NS.a, 'latin')) {
      const latin = createEl(doc, NS.a, 'latin');
      latin.setAttribute('typeface', run.font);
      insertInOrder(rPr, latin, RPR_ORDER);
    }
  }
  const txBody = kid(shape.el, NS.p, 'txBody');
  // Empty-line height comes from a:endParaRPr; pin it too or the title style's size applies.
  const firstSize = shape.runs[0] ? String(Math.round(shape.runs[0].baseSizePt * 100)) : null;
  for (const end of txBody ? Array.from(txBody.getElementsByTagNameNS(NS.a, 'endParaRPr')) : []) {
    if (!end.hasAttribute('sz') && firstSize) end.setAttribute('sz', firstSize);
  }
  // A placeholder inherits fill and outline from the layout's title; pin "none" when the box has its own nothing.
  const spPr = kid(shape.el, NS.p, 'spPr');
  if (spPr && !path(shape.el, 'p:style')) {
    if (!elementChildren(spPr).some((c) => FILL_TAGS.has(c.localName))) insertInOrder(spPr, createEl(doc, NS.a, 'noFill'), SPPR_ORDER);
    if (!kid(spPr, NS.a, 'ln')) {
      const ln = createEl(doc, NS.a, 'ln');
      ln.appendChild(createEl(doc, NS.a, 'noFill'));
      insertInOrder(spPr, ln, SPPR_ORDER);
    }
  }
  const paras = txBody ? elementChildren(txBody).filter((c) => c.localName === 'p') : [];
  paras.forEach((p, i) => {
    let pPr = kid(p, NS.a, 'pPr');
    if (!pPr) {
      pPr = createEl(doc, NS.a, 'pPr');
      p.insertBefore(pPr, p.firstElementChild);
    }
    if (!pPr.hasAttribute('algn')) pPr.setAttribute('algn', shape.paraAlign[i] ?? 'l');
    // Title styles usually carry their own line spacing; pin the current spacing so the text does not shift.
    for (const tag of ['lnSpc', 'spcBef', 'spcAft'] as const) {
      if (kid(pPr, NS.a, tag)) continue;
      const inherited = shape.paraSpacing[i]?.[tag];
      let el: Element;
      if (inherited) el = doc.importNode(inherited, true) as Element;
      else {
        el = createEl(doc, NS.a, tag);
        const v = createEl(doc, NS.a, tag === 'lnSpc' ? 'spcPct' : 'spcPts');
        v.setAttribute('val', tag === 'lnSpc' ? '100000' : '0');
        el.appendChild(v);
      }
      insertInOrder(pPr, el, PPR_ORDER);
    }
  });
  const bodyPr = kid(txBody, NS.a, 'bodyPr');
  if (bodyPr) {
    if (!bodyPr.hasAttribute('anchor')) bodyPr.setAttribute('anchor', shape.anchor);
    // Text boxes use the default insets; placeholders would inherit the layout's.
    for (const [attr, val] of [['lIns', '91440'], ['tIns', '45720'], ['rIns', '91440'], ['bIns', '45720'], ['wrap', 'square']] as const) {
      if (!bodyPr.hasAttribute(attr)) bodyPr.setAttribute(attr, val);
    }
    if (!elementChildren(bodyPr).some((c) => ['noAutofit', 'normAutofit', 'spAutoFit'].includes(c.localName))) {
      insertInOrder(bodyPr, createEl(doc, NS.a, 'noAutofit'), BODYPR_ORDER);
    }
  }
  const nvSpPr = kid(shape.el, NS.p, 'nvSpPr');
  kid(nvSpPr, NS.p, 'cNvSpPr')?.removeAttribute('txBox');
  let nvPr = kid(nvSpPr, NS.p, 'nvPr');
  if (!nvPr) {
    nvPr = createEl(doc, NS.p, 'nvPr');
    nvSpPr?.appendChild(nvPr);
  }
  const ph = createEl(doc, NS.p, 'ph');
  ph.setAttribute('type', 'title');
  insertInOrder(nvPr, ph, NVPR_ORDER);
}

function drawableChildren(spTree: Element): Element[] {
  return elementChildren(spTree).filter((c) => !['nvGrpSpPr', 'grpSpPr', 'extLst'].includes(c.localName));
}

/** Re-append top-level objects in the given order; objects removed by other fixes are skipped. */
function reorder(spTree: Element, ordered: Element[]): void {
  const ext = kid(spTree, NS.p, 'extLst');
  for (const el of ordered) if (el.parentNode === spTree) spTree.insertBefore(el, ext);
}

function setDecorative(cNvPr: Element): void {
  const doc = cNvPr.ownerDocument;
  let extLst = kid(cNvPr, NS.a, 'extLst');
  if (!extLst) {
    extLst = createEl(doc, NS.a, 'extLst');
    insertInOrder(cNvPr, extLst, CNVPR_ORDER);
  }
  for (const e of elementChildren(extLst)) if (e.getAttribute('uri') === DECORATIVE_EXT_URI) e.remove();
  const ext = createEl(doc, NS.a, 'ext');
  ext.setAttribute('uri', DECORATIVE_EXT_URI);
  const dec = doc.createElementNS(NS.adec, 'adec:decorative');
  dec.setAttribute('val', '1');
  ext.appendChild(dec);
  extLst.appendChild(ext);
}

/** Apply fixes in place on the package documents that `deck` was resolved from. */
export function applyFixesToPackage(pkg: PptxPackage, deck: ResolvedDeck, fixes: Fix[]): void {
  const byKey = new Map<string, ResolvedShape>();
  for (const s of deck.slides.flatMap((sl) => sl.shapes)) byKey.set(s.key, s);
  // Capture reorder targets as elements before any removal shifts child indexes.
  const reorderTargets = new Map<Fix, { spTree: Element; ordered: Element[] }>();
  for (const fix of fixes) {
    if (fix.kind !== 'reorder') continue;
    const part = deck.slides[fix.slide]?.part;
    const spTree = part ? path(pkg.xml(part)!.documentElement, 'p:cSld', 'p:spTree') : null;
    if (!spTree) continue;
    const current = drawableChildren(spTree);
    if (fix.order.length !== current.length) throw new Error('Reading-order fix does not match the slide objects.');
    reorderTargets.set(fix, { spTree, ordered: fix.order.map((i) => current[i]!) });
  }
  // Structural edits last so element references used by run-level edits stay valid.
  const rank = (f: Fix) => (f.kind === 'reorder' ? 3 : f.kind === 'remove-shape' ? 2 : f.kind === 'set-title' ? 1 : 0);
  for (const fix of [...fixes].sort((a, b) => rank(a) - rank(b))) {
    const slide = deck.slides[fix.slide];
    if (!slide) continue;
    const shape = 'shapeKey' in fix ? byKey.get(fix.shapeKey) : undefined;
    if ('shapeKey' in fix && !shape) continue;
    switch (fix.kind) {
      case 'recolor':
        for (const { index, hex } of fix.runs) {
          const run = shape!.runs[index]?.el;
          if (run) setSolidColor(runProps(run), hex);
        }
        break;
      case 'remove-runs':
        removeRuns(shape!, fix.runIndexes);
        break;
      case 'remove-shape':
        removeShape(shape!);
        break;
      case 'strip-invisible-chars':
        for (const t of Array.from(shape!.el.getElementsByTagNameNS(NS.a, 't'))) {
          t.textContent = (t.textContent ?? '').replace(INVISIBLE_CHARS, '');
        }
        break;
      case 'set-title':
        promoteToTitle(shape!, slide.shapes);
        break;
      case 'reorder': {
        const target = reorderTargets.get(fix);
        if (target) reorder(target.spTree, target.ordered);
        break;
      }
      case 'table-header': {
        const tbl = path(shape!.el, 'a:graphic', 'a:graphicData', 'a:tbl');
        if (!tbl) break;
        let tblPr = kid(tbl, NS.a, 'tblPr');
        if (!tblPr) {
          tblPr = createEl(tbl.ownerDocument, NS.a, 'tblPr');
          tbl.insertBefore(tblPr, tbl.firstElementChild);
        }
        tblPr.setAttribute('firstRow', '1');
        break;
      }
      case 'alt-text':
        shape!.cNvPr?.setAttribute('descr', fix.text);
        break;
      case 'decorative':
        if (shape!.cNvPr) setDecorative(shape!.cNvPr);
        break;
    }
    pkg.markDirty(slide.part);
  }
}
