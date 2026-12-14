// Namespace-aware helpers over the platform DOM (DOMParser / XMLSerializer).
// Editing happens in place so unknown elements and extensions survive a save.

export const NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
  a16: 'http://schemas.microsoft.com/office/drawing/2014/main',
  adec: 'http://schemas.microsoft.com/office/drawing/2017/decorative',
} as const;

export const DECORATIVE_EXT_URI = '{C183D7F6-B498-43B3-948B-1728B52AA6E4}';

export function parseXml(text: string): Document {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err) throw new Error(`Invalid XML: ${err.textContent ?? ''}`.trim());
  return doc;
}

const XML_DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

export function serializeXml(doc: Document): string {
  const body = new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>\s*/, '');
  return XML_DECL + body;
}

/** Direct element children with the given namespace and local name. */
export function kids(el: Element | null | undefined, ns: string, local: string): Element[] {
  const out: Element[] = [];
  if (!el) return out;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === local && c.namespaceURI === ns) out.push(c);
  }
  return out;
}

/** First direct element child with the given namespace and local name. */
export function kid(el: Element | null | undefined, ns: string, local: string): Element | null {
  if (!el) return null;
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
    if (c.localName === local && c.namespaceURI === ns) return c;
  }
  return null;
}

/** Follow a path of direct children, each `prefix:local` with prefix in NS. */
export function path(el: Element | null | undefined, ...steps: string[]): Element | null {
  let cur: Element | null = el ?? null;
  for (const step of steps) {
    if (!cur) return null;
    const [prefix, local] = step.split(':') as [keyof typeof NS, string];
    cur = kid(cur, NS[prefix], local);
  }
  return cur;
}

/** All descendants with the given namespace and local name, document order. */
export function desc(el: Element | Document | null | undefined, ns: string, local: string): Element[] {
  if (!el) return [];
  return Array.from(el.getElementsByTagNameNS(ns, local));
}

export function elementChildren(el: Element): Element[] {
  const out: Element[] = [];
  for (let c = el.firstElementChild; c; c = c.nextElementSibling) out.push(c);
  return out;
}

export function attrNum(el: Element | null | undefined, name: string): number | undefined {
  const v = el?.getAttribute(name);
  if (v == null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export function attrBool(el: Element | null | undefined, name: string): boolean | undefined {
  const v = el?.getAttribute(name);
  if (v == null) return undefined;
  return v === '1' || v === 'true' || v === 'on';
}

/** Create an element in the given namespace using the prefix already bound on the document root when possible. */
export function createEl(doc: Document, ns: string, local: string): Element {
  const root = doc.documentElement;
  const prefix = root.lookupPrefix(ns);
  return doc.createElementNS(ns, prefix ? `${prefix}:${local}` : local);
}

/**
 * Insert `child` into `parent` so that it lands before the first existing child whose
 * local name appears after `child`'s local name in `order` (schema sequence order).
 */
export function insertInOrder(parent: Element, child: Element, order: readonly string[]): void {
  const idx = order.indexOf(child.localName);
  for (let c = parent.firstElementChild; c; c = c.nextElementSibling) {
    const ci = order.indexOf(c.localName);
    if (ci > idx) {
      parent.insertBefore(child, c);
      return;
    }
  }
  parent.appendChild(child);
}

/** Resolve a relationship target against the directory of the source part. */
export function resolveTarget(sourcePart: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const base = sourcePart.split('/').slice(0, -1);
  for (const seg of target.split('/')) {
    if (seg === '..') base.pop();
    else if (seg !== '.' && seg !== '') base.push(seg);
  }
  return base.join('/');
}
