import JSZip from 'jszip';
import { NS, kids, parseXml, resolveTarget, serializeXml } from './xml';

export interface Relationship {
  id: string;
  type: string;
  /** Absolute part name inside the package (no leading slash), or the raw target when external. */
  target: string;
  external: boolean;
}

const REL_TYPE = {
  slide: '/slide',
  slideLayout: '/slideLayout',
  slideMaster: '/slideMaster',
  theme: '/theme',
  notesSlide: '/notesSlide',
  image: '/image',
} as const;

function relsPathFor(part: string): string {
  const parts = part.split('/');
  const file = parts.pop()!;
  return [...parts, '_rels', `${file}.rels`].join('/');
}

/**
 * An opened .pptx package. XML parts are parsed lazily and cached; edits are made in
 * place on the cached Document and only parts marked dirty are re-serialized on save.
 */
export class PptxPackage {
  private readonly docs = new Map<string, Document>();
  private readonly relsCache = new Map<string, Map<string, Relationship>>();
  private readonly dirty = new Set<string>();

  private constructor(private readonly zip: JSZip) {}

  static async open(bytes: ArrayBuffer | Uint8Array): Promise<PptxPackage> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new Error('This file is not a valid .pptx (it is not a ZIP package). Encrypted or legacy .ppt files are not supported.');
    }
    const pkg = new PptxPackage(zip);
    if (!zip.file('[Content_Types].xml') || !zip.file('ppt/presentation.xml')) {
      throw new Error('This package does not contain a PowerPoint presentation (ppt/presentation.xml is missing).');
    }
    await pkg.preload();
    return pkg;
  }

  /** Parse every XML part we may need up front so later access is synchronous. */
  private async preload(): Promise<void> {
    const names = Object.keys(this.zip.files).filter(
      (n) => !this.zip.files[n]!.dir && (n.endsWith('.xml') || n.endsWith('.rels')),
    );
    await Promise.all(
      names.map(async (n) => {
        const text = await this.zip.file(n)!.async('string');
        try {
          this.docs.set(n, parseXml(text));
        } catch {
          // Leave unparsable parts untouched; they are written back byte-for-byte.
        }
      }),
    );
  }

  has(part: string): boolean {
    return this.zip.file(part) != null;
  }

  xml(part: string): Document | null {
    return this.docs.get(part) ?? null;
  }

  async binary(part: string): Promise<Uint8Array | null> {
    const f = this.zip.file(part);
    return f ? f.async('uint8array') : null;
  }

  rels(part: string): Map<string, Relationship> {
    const cached = this.relsCache.get(part);
    if (cached) return cached;
    const map = new Map<string, Relationship>();
    const doc = this.docs.get(relsPathFor(part));
    if (doc) {
      for (const r of kids(doc.documentElement, NS.rel, 'Relationship')) {
        const external = r.getAttribute('TargetMode') === 'External';
        const raw = r.getAttribute('Target') ?? '';
        map.set(r.getAttribute('Id') ?? '', {
          id: r.getAttribute('Id') ?? '',
          type: r.getAttribute('Type') ?? '',
          target: external ? raw : resolveTarget(part, raw),
          external,
        });
      }
    }
    this.relsCache.set(part, map);
    return map;
  }

  private firstRelOfType(part: string, suffix: string): string | null {
    for (const r of this.rels(part).values()) {
      if (!r.external && r.type.endsWith(suffix)) return r.target;
    }
    return null;
  }

  /** Slide part names in presentation order. */
  slideParts(): string[] {
    const pres = this.docs.get('ppt/presentation.xml');
    if (!pres) return [];
    const rels = this.rels('ppt/presentation.xml');
    const list = pres.getElementsByTagNameNS(NS.p, 'sldId');
    const out: string[] = [];
    for (const s of Array.from(list)) {
      const rid = s.getAttributeNS(NS.r, 'id');
      const rel = rid ? rels.get(rid) : undefined;
      if (rel && rel.type.endsWith(REL_TYPE.slide) && this.docs.has(rel.target)) out.push(rel.target);
    }
    return out;
  }

  layoutOf(slidePart: string): string | null {
    return this.firstRelOfType(slidePart, REL_TYPE.slideLayout);
  }

  masterOf(layoutPart: string): string | null {
    return this.firstRelOfType(layoutPart, REL_TYPE.slideMaster);
  }

  themeOf(masterPart: string): string | null {
    return this.firstRelOfType(masterPart, REL_TYPE.theme);
  }

  notesOf(slidePart: string): string | null {
    return this.firstRelOfType(slidePart, REL_TYPE.notesSlide);
  }

  markDirty(part: string): void {
    if (!this.docs.has(part)) throw new Error(`Cannot mark unknown part dirty: ${part}`);
    this.dirty.add(part);
  }

  dirtyParts(): string[] {
    return [...this.dirty];
  }

  /** Write the package. Unchanged parts keep their original bytes. */
  async save(): Promise<Uint8Array> {
    for (const part of this.dirty) {
      this.zip.file(part, serializeXml(this.docs.get(part)!));
    }
    return this.zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
  }
}
