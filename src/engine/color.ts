import { NS, attrNum, elementChildren, kid } from './xml';

/** sRGB color with channels 0..255 and alpha 0..1. */
export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface ColorContext {
  /** Theme color scheme: dk1, lt1, dk2, lt2, accent1..6, hlink, folHlink. */
  scheme: Map<string, RGBA>;
  /** Color map from the master, possibly overridden by layout/slide: bg1 -> lt1, tx1 -> dk1, ... */
  clrMap: Record<string, string>;
  /** Placeholder color used inside style matrix references (phClr). */
  phClr?: RGBA;
}

export const BLACK: RGBA = { r: 0, g: 0, b: 0, a: 1 };
export const WHITE: RGBA = { r: 255, g: 255, b: 255, a: 1 };

export const DEFAULT_CLR_MAP: Record<string, string> = {
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4',
  accent5: 'accent5', accent6: 'accent6', hlink: 'hlink', folHlink: 'folHlink',
};

const COLOR_TAGS = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr', 'hslClr']);

const PRESET: Record<string, string> = {
  black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF',
  yellow: 'FFFF00', gray: '808080', grey: '808080', silver: 'C0C0C0', orange: 'FFA500',
  purple: '800080', navy: '000080', teal: '008080', maroon: '800000', lime: '00FF00',
  aqua: '00FFFF', cyan: '00FFFF', magenta: 'FF00FF', fuchsia: 'FF00FF', ltGray: 'D3D3D3',
  dkGray: 'A9A9A9', darkGray: 'A9A9A9', lightGray: 'D3D3D3', brown: 'A52A2A', pink: 'FFC0CB',
};

export function hexToRgba(hex: string, a = 1): RGBA {
  const h = hex.replace(/^#/, '').padStart(6, '0').slice(0, 6);
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
    a,
  };
}

export function rgbaToHex(c: RGBA): string {
  const h = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

const toLin = (v: number) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const fromLin = (v: number) => {
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.min(255, Math.max(0, s * 255));
};

function rgbToHsl(c: RGBA): [number, number, number] {
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number, a: number): RGBA {
  const hue = ((h % 360) + 360) % 360 / 360;
  if (s === 0) return { r: l * 255, g: l * 255, b: l * 255, a };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const conv = (t: number) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return { r: conv(hue + 1 / 3) * 255, g: conv(hue) * 255, b: conv(hue - 1 / 3) * 255, a };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Apply DrawingML color transforms (lumMod, tint, alpha, ...) in document order. */
function applyTransforms(base: RGBA, colorEl: Element): RGBA {
  let c = { ...base };
  for (const t of elementChildren(colorEl)) {
    const v = (attrNum(t, 'val') ?? 0) / 100000;
    switch (t.localName) {
      case 'alpha': c.a = clamp01(v); break;
      case 'alphaMod': c.a = clamp01(c.a * v); break;
      case 'alphaOff': c.a = clamp01(c.a + v); break;
      case 'lumMod': case 'lumOff': case 'satMod': case 'satOff': case 'hueMod': case 'hueOff': {
        let [h, s, l] = rgbToHsl(c);
        if (t.localName === 'lumMod') l = clamp01(l * v);
        else if (t.localName === 'lumOff') l = clamp01(l + v);
        else if (t.localName === 'satMod') s = clamp01(s * v);
        else if (t.localName === 'satOff') s = clamp01(s + v);
        else if (t.localName === 'hueMod') h = h * v;
        else h = h + (attrNum(t, 'val') ?? 0) / 60000;
        c = hslToRgb(h, s, l, c.a);
        break;
      }
      case 'tint': // lighter: move toward white in linear RGB
        c = { r: fromLin(1 - (1 - toLin(c.r)) * v), g: fromLin(1 - (1 - toLin(c.g)) * v), b: fromLin(1 - (1 - toLin(c.b)) * v), a: c.a };
        break;
      case 'shade': // darker: scale in linear RGB
        c = { r: fromLin(toLin(c.r) * v), g: fromLin(toLin(c.g) * v), b: fromLin(toLin(c.b) * v), a: c.a };
        break;
      case 'inv': c = { r: 255 - c.r, g: 255 - c.g, b: 255 - c.b, a: c.a }; break;
      case 'gray': {
        const y = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
        c = { r: y, g: y, b: y, a: c.a };
        break;
      }
      case 'comp': {
        const [h, s, l] = rgbToHsl(c);
        c = hslToRgb(h + 180, s, l, c.a);
        break;
      }
      default:
        break;
    }
  }
  return c;
}

/** Find the color child (srgbClr, schemeClr, ...) of a fill element such as a:solidFill or a:gs. */
export function colorChild(el: Element | null | undefined): Element | null {
  if (!el) return null;
  for (const c of elementChildren(el)) {
    if (c.namespaceURI === NS.a && COLOR_TAGS.has(c.localName)) return c;
  }
  return null;
}

export function schemeLookup(ctx: ColorContext, name: string): RGBA | null {
  if (name === 'phClr') return ctx.phClr ?? null;
  const mapped = ctx.clrMap[name] ?? name;
  return ctx.scheme.get(mapped) ?? null;
}

/** Resolve a DrawingML color element to RGBA. Returns null if it refers to an unknown scheme slot. */
export function resolveColor(colorEl: Element, ctx: ColorContext): RGBA | null {
  let base: RGBA | null = null;
  switch (colorEl.localName) {
    case 'srgbClr':
      base = hexToRgba(colorEl.getAttribute('val') ?? '000000');
      break;
    case 'schemeClr':
      base = schemeLookup(ctx, colorEl.getAttribute('val') ?? '');
      break;
    case 'sysClr': {
      const last = colorEl.getAttribute('lastClr');
      const val = colorEl.getAttribute('val');
      base = last ? hexToRgba(last) : val === 'window' ? WHITE : BLACK;
      break;
    }
    case 'prstClr':
      base = hexToRgba(PRESET[colorEl.getAttribute('val') ?? ''] ?? '000000');
      break;
    case 'scrgbClr': {
      const pct = (n: string) => fromLin((attrNum(colorEl, n) ?? 0) / 100000);
      base = { r: pct('r'), g: pct('g'), b: pct('b'), a: 1 };
      break;
    }
    case 'hslClr':
      base = hslToRgb((attrNum(colorEl, 'hue') ?? 0) / 60000, (attrNum(colorEl, 'sat') ?? 0) / 100000, (attrNum(colorEl, 'lum') ?? 0) / 100000, 1);
      break;
    default:
      return null;
  }
  return base ? applyTransforms(base, colorEl) : null;
}

/** Read a theme's color scheme into a map keyed by slot name. */
export function readScheme(theme: Document | null): Map<string, RGBA> {
  const scheme = new Map<string, RGBA>();
  const clr = theme?.getElementsByTagNameNS(NS.a, 'clrScheme')[0];
  if (!clr) return scheme;
  const empty: ColorContext = { scheme: new Map(), clrMap: {} };
  for (const slot of elementChildren(clr)) {
    const c = colorChild(slot);
    const v = c ? resolveColor(c, empty) : null;
    if (v) scheme.set(slot.localName, v);
  }
  return scheme;
}

export function readClrMap(el: Element | null | undefined): Record<string, string> | null {
  if (!el) return null;
  const out: Record<string, string> = {};
  for (const key of Object.keys(DEFAULT_CLR_MAP)) {
    const v = el.getAttribute(key);
    if (v) out[key] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** Slide/layout p:clrMapOvr: either a:masterClrMapping (no change) or a:overrideClrMapping. */
export function readClrMapOverride(owner: Element | null | undefined): Record<string, string> | null {
  const ovr = kid(owner, NS.p, 'clrMapOvr');
  return readClrMap(kid(ovr, NS.a, 'overrideClrMapping'));
}

/** Alpha-composite `top` over an opaque `bottom`. */
export function composite(top: RGBA, bottom: RGBA): RGBA {
  const a = top.a;
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  };
}

/** WCAG 2.x relative luminance. */
export function luminance(c: RGBA): number {
  return 0.2126 * toLin(c.r) + 0.7152 * toLin(c.g) + 0.0722 * toLin(c.b);
}

/** WCAG 2.x contrast ratio between two opaque colors. */
export function contrastRatio(a: RGBA, b: RGBA): number {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
