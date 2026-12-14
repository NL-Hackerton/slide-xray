import type { RGBA } from './color';

/** Rectangle in EMU (English Metric Units, 914400 per inch). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One step of an inheritance chain, shown to the user as evidence. */
export interface Step {
  part: string;
  where: string;
}

/** Effective background under a piece of text. */
export type Background =
  | { kind: 'solid'; colors: RGBA[] } // one color, or several gradient stops (worst case is used)
  | { kind: 'image' }
  | { kind: 'unknown'; reason: string };

export interface ResolvedRun {
  text: string;
  /** Effective text color after inheritance; alpha 0 means fully transparent. */
  color: RGBA;
  colorFrom: Step[];
  /** Effective size in points after autofit scaling. */
  sizePt: number;
  /** Size in points before autofit scaling (what the file stores). */
  baseSizePt: number;
  sizeFrom: Step[];
  bold: boolean;
  /** Latin typeface, possibly a theme reference such as +mn-lt. */
  font: string;
  /** Paragraph index within the shape, for grouping runs back into lines. */
  para: number;
  /** The a:r or a:fld element (null for synthesized text such as table placeholders). */
  el: Element | null;
}

export type ShapeKind = 'text' | 'picture' | 'table' | 'chart' | 'media' | 'other';

export type ParaSpacing = Partial<Record<'lnSpc' | 'spcBef' | 'spcAft', Element>>;

export interface ResolvedShape {
  /** Stable key `${slide}:${id}` shared by the three views. */
  key: string;
  slide: number;
  id: string;
  name: string;
  kind: ShapeKind;
  box: Box;
  /** Index of the top-level spTree child that contains this shape (groups share it). */
  top: number;
  /** cNvPr@hidden. */
  hidden: boolean;
  descr: string;
  decorative: boolean;
  phType: string | null;
  isTitle: boolean;
  runs: ResolvedRun[];
  /** Effective paragraph alignment per paragraph index. */
  paraAlign: string[];
  /** Effective line/paragraph spacing elements per paragraph index (absent keys mean PowerPoint defaults). */
  paraSpacing: ParaSpacing[];
  /** Effective vertical anchor of the text body (t, ctr, b). */
  anchor: string;
  background: Background;
  /** Opaque fill of this shape itself (used for occlusion tests of shapes below). */
  opaqueFill: boolean;
  /** For tables: whether the first row is marked as a header row. */
  tableHeader?: boolean;
  /** For tables: cell text in row-major order. */
  cells?: string[][];
  /** For a table cell: key of the table it belongs to (cells are checked like text but are not separate objects). */
  cellOf?: string;
  /** p:sp / p:pic / p:graphicFrame element. */
  el: Element;
  /** p:cNvPr element. */
  cNvPr: Element | null;
  /** Top-level spTree child element that contains this shape. */
  topEl: Element;
}

export interface ResolvedSlide {
  index: number;
  part: string;
  layoutPart: string | null;
  masterPart: string | null;
  /** p:sld@show="0": the slide is hidden in slide show. */
  hiddenSlide: boolean;
  size: { w: number; h: number };
  shapes: ResolvedShape[];
  notes: string;
  /** Text of shapes drawn from the layout and master (logos, footers) for the AI view. */
}

export interface ResolvedDeck {
  slides: ResolvedSlide[];
  size: { w: number; h: number };
}

export type Severity = 'critical' | 'serious' | 'moderate' | 'minor';

export type RuleId =
  | 'contrast'
  | 'hidden-text'
  | 'alt-text'
  | 'slide-title'
  | 'duplicate-title'
  | 'reading-order'
  | 'table-header';

export type HiddenReason =
  | 'same-as-background'
  | 'transparent'
  | 'tiny-font'
  | 'off-slide'
  | 'hidden-shape'
  | 'covered'
  | 'zero-width';

export type Fix =
  | { kind: 'recolor'; slide: number; shapeKey: string; runs: Array<{ index: number; hex: string }> }
  | { kind: 'remove-runs'; slide: number; shapeKey: string; runIndexes: number[] }
  | { kind: 'remove-shape'; slide: number; shapeKey: string }
  | { kind: 'strip-invisible-chars'; slide: number; shapeKey: string }
  | { kind: 'set-title'; slide: number; shapeKey: string }
  | { kind: 'reorder'; slide: number; order: number[] }
  | { kind: 'table-header'; slide: number; shapeKey: string }
  | { kind: 'alt-text'; slide: number; shapeKey: string; text: string }
  | { kind: 'decorative'; slide: number; shapeKey: string };

export interface Issue {
  id: string;
  rule: RuleId;
  severity: Severity;
  wcag: string;
  slide: number;
  shapeKey: string | null;
  title: string;
  detail: string;
  /** Inheritance evidence for the values the decision used. */
  evidence: Step[];
  hiddenReason?: HiddenReason;
  /** Measured contrast ratio and the required one, when relevant. */
  ratio?: number;
  required?: number;
  /** Suggested automatic fix; absent when the user must decide (alt text). */
  fix?: Fix;
  /** Fixes that need user input instead of an automatic suggestion. */
  needsInput?: 'alt-text';
}

export interface ScreenReaderItem {
  shapeKey: string;
  role: 'title' | 'text' | 'image' | 'table' | 'chart' | 'shape';
  /** What is announced. */
  spoken: string;
  /** True when the announced text includes runs that sighted readers cannot see. */
  containsHidden: boolean;
  /** True when the shape has no usable name (e.g. "Picture 3"). */
  unnamed: boolean;
}

export interface AiTextSegment {
  shapeKey: string | null;
  /** Full extracted text of the shape; paragraphs separated by newlines, invisible characters as [U+XXXX]. */
  text: string;
  /** True when every part is hidden from sighted readers. */
  hidden: boolean;
  /** The same text split into stretches that sighted readers can and cannot see. */
  parts: Array<{ text: string; hidden: boolean }>;
  source: 'slide' | 'notes';
}

export interface SlideViews {
  slide: number;
  screenReader: ScreenReaderItem[];
  ai: AiTextSegment[];
}

export interface Report {
  deck: ResolvedDeck;
  issues: Issue[];
  views: SlideViews[];
  score: { value: number; passed: number; total: number };
}
