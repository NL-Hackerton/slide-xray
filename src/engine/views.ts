import type { AiTextSegment, ResolvedDeck, ResolvedShape, ScreenReaderItem, SlideViews } from './model';
import { INVISIBLE_CHARS, type ShapeVisibility } from './visibility';

const ROLE_WORD: Record<ScreenReaderItem['role'], string> = {
  title: 'Title',
  text: '',
  image: 'Graphic',
  table: 'Table',
  chart: 'Chart',
  shape: '',
};

function paragraphs(s: ResolvedShape, keep: (i: number) => boolean): string {
  const lines = new Map<number, string>();
  s.runs.forEach((r, i) => {
    if (keep(i)) lines.set(r.para, (lines.get(r.para) ?? '') + r.text.replace(INVISIBLE_CHARS, ''));
  });
  return [...lines.values()].map((l) => l.trim()).filter(Boolean).join(' / ');
}

function screenReaderItem(s: ResolvedShape, v: ShapeVisibility | undefined): ScreenReaderItem | null {
  // Shapes hidden in the selection pane are not exposed to assistive technology.
  if (s.hidden || s.decorative) return null;
  const containsHidden = (v?.runs ?? []).some((r) => r.kind === 'hidden');
  switch (s.kind) {
    case 'text': {
      const text = paragraphs(s, () => true);
      if (!text) return s.descr ? { shapeKey: s.key, role: 'shape', spoken: s.descr, containsHidden: false, unnamed: false } : null;
      return { shapeKey: s.key, role: s.isTitle ? 'title' : 'text', spoken: text, containsHidden, unnamed: false };
    }
    case 'picture':
    case 'media':
    case 'chart': {
      const role = s.kind === 'chart' ? 'chart' : 'image';
      const alt = s.descr.trim();
      return { shapeKey: s.key, role, spoken: alt || s.name || 'graphic', containsHidden: false, unnamed: !alt };
    }
    case 'table': {
      const rows = s.cells ?? [];
      const cols = Math.max(0, ...rows.map((r) => r.length));
      const body = rows.map((r) => r.filter(Boolean).join(', ')).filter(Boolean).join('; ');
      return { shapeKey: s.key, role: 'table', spoken: `${rows.length} rows, ${cols} columns${s.tableHeader ? ', header row' : ''}. ${body}`, containsHidden: false, unnamed: false };
    }
    default:
      // Plain autoshapes without text are announced by their name (e.g. "Rectangle 4").
      if (s.descr) return { shapeKey: s.key, role: 'shape', spoken: s.descr, containsHidden: false, unnamed: false };
      return s.name ? { shapeKey: s.key, role: 'shape', spoken: s.name, containsHidden: false, unnamed: true } : null;
  }
}

export function roleWord(role: ScreenReaderItem['role']): string {
  return ROLE_WORD[role];
}

export function buildViews(deck: ResolvedDeck, vis: Map<string, ShapeVisibility>): SlideViews[] {
  return deck.slides.map((slide) => {
    const screenReader: ScreenReaderItem[] = [];
    const ai: AiTextSegment[] = [];
    for (const s of slide.shapes) {
      const v = vis.get(s.key);
      const item = screenReaderItem(s, v);
      if (item) screenReader.push(item);
      // AI view: every character in the file, grouped into visible and hidden stretches.
      let cur: AiTextSegment | null = null;
      s.runs.forEach((r, i) => {
        const hidden = v?.runs[i]?.kind === 'hidden' || INVISIBLE_CHARS.test(r.text);
        INVISIBLE_CHARS.lastIndex = 0;
        const text = r.text.replace(INVISIBLE_CHARS, (ch) => `[U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`);
        if (cur && cur.hidden === hidden) cur.text += text;
        else {
          cur = { shapeKey: s.key, text, hidden, source: 'slide' };
          ai.push(cur);
        }
      });
      if (s.kind === 'table' && s.cells) ai.push({ shapeKey: s.key, text: s.cells.map((r) => r.join(' | ')).join('\n'), hidden: false, source: 'slide' });
    }
    if (slide.notes) ai.push({ shapeKey: null, text: slide.notes, hidden: false, source: 'notes' });
    return { slide: slide.index, screenReader, ai };
  });
}
