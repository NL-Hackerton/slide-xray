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

/** Show an invisible character as a visible code point token, e.g. [U+200B]. */
function codepoint(ch: string): string {
  return `[U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`;
}

export function roleWord(role: ScreenReaderItem['role']): string {
  return ROLE_WORD[role];
}

export function buildViews(deck: ResolvedDeck, vis: Map<string, ShapeVisibility>): SlideViews[] {
  return deck.slides.map((slide) => {
    const screenReader: ScreenReaderItem[] = [];
    const ai: AiTextSegment[] = [];
    for (const s of slide.shapes) {
      // Table cells are read as part of their table.
      if (s.cellOf) continue;
      const v = vis.get(s.key);
      const item = screenReaderItem(s, v);
      if (item) screenReader.push(item);
      // AI view: every character in the file, one segment per shape, with hidden stretches marked.
      const parts: Array<{ text: string; hidden: boolean }> = [];
      const push = (text: string, hidden: boolean) => {
        if (!text) return;
        const last = parts.at(-1);
        if (last && last.hidden === hidden) last.text += text;
        else parts.push({ text, hidden });
      };
      s.runs.forEach((r, i) => {
        if (i > 0 && r.para !== s.runs[i - 1]!.para) push('\n', parts.at(-1)?.hidden ?? false);
        if (v?.runs[i]?.kind === 'hidden') {
          push(r.text.replace(INVISIBLE_CHARS, codepoint), true);
          return;
        }
        let at = 0;
        for (const m of r.text.matchAll(INVISIBLE_CHARS)) {
          push(r.text.slice(at, m.index), false);
          push(codepoint(m[0]), true);
          at = m.index + m[0].length;
        }
        push(r.text.slice(at), false);
      });
      if (parts.length) {
        ai.push({ shapeKey: s.key, text: parts.map((p) => p.text).join(''), hidden: parts.every((p) => p.hidden), parts, source: 'slide' });
      }
      if (s.kind === 'table' && s.cells) {
        const text = s.cells.map((r) => r.join(' | ')).join('\n');
        ai.push({ shapeKey: s.key, text, hidden: false, parts: [{ text, hidden: false }], source: 'slide' });
      }
    }
    if (slide.notes) ai.push({ shapeKey: null, text: slide.notes, hidden: false, parts: [{ text: slide.notes, hidden: false }], source: 'notes' });
    return { slide: slide.index, screenReader, ai };
  });
}
