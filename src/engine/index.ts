import { applyFixesToPackage } from './fix';
import type { Fix, Issue, Report, ResolvedDeck } from './model';
import { PptxPackage } from './package';
import { resolveDeck } from './resolve';
import { computeVisibility, runRules } from './rules';
import { buildViews } from './views';

export type * from './model';

/** The check an issue fails: all cells of a table share one check; zero-width and hidden text in one object share one. */
function checkId(i: Issue): string {
  if (i.shapeKey && TABLE_CELL_KEY.test(i.shapeKey)) return `table-cells:${i.shapeKey.replace(TABLE_CELL_KEY, '')}`;
  return i.id.startsWith('zero-width:') ? `hidden:${i.shapeKey}` : i.id;
}

const TABLE_CELL_KEY = /:r\d+c\d+$/;

/**
 * Accessibility score: share of checks that pass. Each slide contributes a title check and a
 * reading-order check; each text shape a contrast and a hidden-text check; each image or chart
 * an alt-text check; each table a header check and one check for the text in its cells. Checks
 * that need a human eye (text on pictures) are reported but not counted.
 */
function score(deck: ResolvedDeck, issues: Issue[]): Report['score'] {
  let total = 0;
  for (const slide of deck.slides) {
    if (!slide.hiddenSlide) total += 1; // title
    total += 1; // reading order
    for (const s of slide.shapes) {
      if (s.cellOf) continue; // cells are counted with their table
      if (s.kind === 'text' && s.runs.length) total += 2;
      else if (['picture', 'chart', 'media'].includes(s.kind) && !s.decorative) total += 1;
      else if (s.kind === 'table') total += 2; // header row, and text contrast/visibility of its cells
    }
  }
  const failed = new Set(
    issues
      .filter((i) => !(i.rule === 'contrast' && !i.fix) && i.rule !== 'duplicate-title')
      .map(checkId),
  ).size;
  const passed = Math.max(0, total - failed);
  return { value: total ? Math.round((passed / total) * 100) : 100, passed, total };
}

export async function analyze(bytes: ArrayBuffer | Uint8Array): Promise<Report> {
  const pkg = await PptxPackage.open(bytes);
  const deck = resolveDeck(pkg);
  const vis = computeVisibility(deck);
  const issues = runRules(deck, vis);
  return { deck, issues, views: buildViews(deck, vis), score: score(deck, issues) };
}

/** Apply fixes to the original bytes and return a new .pptx. Unchanged parts keep their bytes. */
export async function applyFixes(bytes: ArrayBuffer | Uint8Array, fixes: Fix[]): Promise<Uint8Array> {
  const pkg = await PptxPackage.open(bytes);
  const deck = resolveDeck(pkg);
  applyFixesToPackage(pkg, deck, fixes);
  return pkg.save();
}

/** All automatic fixes suggested by a report. */
export function autoFixes(report: Report): Fix[] {
  return report.issues.flatMap((i) => (i.fix ? [i.fix] : []));
}


/**
 * Apply every automatic fix, re-check, and repeat while new automatic fixes appear (for example a
 * promoted title that now needs to move first in reading order). `extra` fixes (alt text typed by
 * the user) are applied in the first pass. Stops after `maxPasses`.
 */
export async function fixAll(bytes: ArrayBuffer | Uint8Array, extra: Fix[] = [], maxPasses = 3): Promise<{ bytes: Uint8Array; report: Report; passes: number }> {
  let current = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let report = await analyze(current);
  let passes = 0;
  let pending = [...autoFixes(report), ...extra];
  while (pending.length && passes < maxPasses) {
    current = await applyFixes(current, pending);
    report = await analyze(current);
    passes += 1;
    pending = autoFixes(report);
  }
  return { bytes: current, report, passes };
}