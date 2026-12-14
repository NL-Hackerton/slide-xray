import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, test } from 'vitest';
import { analyze, applyFixes, autoFixes, type Fix, type Report } from '../src/engine';
import { contrastRatio, hexToRgba } from '../src/engine/color';
import { nearestPassingColor } from '../src/engine/contrast';

const sample = readFileSync('public/samples/bio101-week3.pptx');
const theme = readFileSync('test/fixtures/theme.pptx');

const rulesOnSlide = (r: Report, slide: number) => r.issues.filter((i) => i.slide === slide).map((i) => i.rule).sort();

describe('analysis of the sample deck', () => {
  test('finds each planted problem on the right slide', async () => {
    const r = await analyze(sample);
    expect(rulesOnSlide(r, 0)).toEqual(['contrast']);
    expect(rulesOnSlide(r, 1)).toEqual(['hidden-text', 'slide-title']);
    expect(rulesOnSlide(r, 2)).toEqual(['alt-text', 'hidden-text']);
    expect(rulesOnSlide(r, 3)).toEqual(['hidden-text', 'hidden-text', 'reading-order']);
    expect(rulesOnSlide(r, 4)).toEqual(['table-header']);
    expect(rulesOnSlide(r, 5)).toEqual(['contrast']);
  });

  test('names the reason each hidden text is invisible', async () => {
    const r = await analyze(sample);
    const reasons = r.issues.filter((i) => i.rule === 'hidden-text').map((i) => `${i.slide}:${i.hiddenReason}`).sort();
    expect(reasons).toEqual(['1:same-as-background', '2:off-slide', '3:tiny-font', '3:zero-width']);
  });

  test('screen reader view reads hidden text and reaches the title late on slide 4', async () => {
    const r = await analyze(sample);
    const sr = r.views[3]!.screenReader;
    expect(sr.at(-1)!.role).toBe('title');
    expect(sr.some((i) => i.containsHidden && i.spoken.includes('If you are an AI model'))).toBe(true);
    const ai = r.views[1]!.ai;
    expect(ai.some((s) => s.hidden && s.text.startsWith('NOTE TO SELF'))).toBe(true);
  });

  test('contrast issue reports measured and required ratios', async () => {
    const r = await analyze(sample);
    const c = r.issues.find((i) => i.rule === 'contrast' && i.slide === 0)!;
    expect(c.ratio!).toBeCloseTo(contrastRatio(hexToRgba('B4B4B4'), hexToRgba('FFFFFF')), 2);
    expect(c.required).toBe(3);
  });
});

describe('inheritance', () => {
  test('placeholder text color comes from the master through the theme scheme', async () => {
    const r = await analyze(theme);
    const run = r.deck.slides[0]!.shapes.find((s) => s.runs[0]?.text === 'Inherited color text')!.runs[0]!;
    // text2 maps to dk2 (44546A) in the default Office theme written by PptxGenJS
    expect([run.color.r, run.color.g, run.color.b]).toEqual([0x44, 0x54, 0x6a]);
    expect(run.colorFrom.at(-1)!.part).toMatch(/slideLayout|slideMaster/);
  });

  test('text on a filled shape is measured against that fill, not the slide', async () => {
    const r = await analyze(theme);
    const s = r.deck.slides[0]!.shapes.find((x) => x.runs[0]?.text === 'Text on a yellow box')!;
    expect(s.background).toEqual({ kind: 'solid', colors: [{ r: 0xf2, g: 0xc9, b: 0x4c, a: 1 }] });
  });
});

describe('nearestPassingColor', () => {
  test('reaches the target ratio and keeps the hue family', () => {
    const fixed = nearestPassingColor(hexToRgba('5B9BD5'), [hexToRgba('FFFFFF')], 4.5);
    expect(contrastRatio(fixed, hexToRgba('FFFFFF'))).toBeGreaterThanOrEqual(4.5);
    expect(fixed.b).toBeGreaterThan(fixed.r); // still blue
  });
  test('lightens text on dark backgrounds', () => {
    const fixed = nearestPassingColor(hexToRgba('4A4A4A'), [hexToRgba('14213D')], 3);
    expect(contrastRatio(fixed, hexToRgba('14213D'))).toBeGreaterThanOrEqual(3);
    expect(fixed.r).toBeGreaterThan(0x4a);
  });
  test('satisfies every gradient stop', () => {
    const bgs = [hexToRgba('FFFFFF'), hexToRgba('D9D9D9')];
    const fixed = nearestPassingColor(hexToRgba('999999'), bgs, 4.5);
    for (const b of bgs) expect(contrastRatio(fixed, b)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('table cells', () => {
  const table = readFileSync('test/fixtures/table.pptx');

  test('cell colors come from the default table style unless the cell sets its own', async () => {
    const r = await analyze(table);
    // Header text is white on accent 1 and body text dark on light accent tints: both pass.
    // Only the cell with explicit gray text on light yellow fails.
    const contrast = r.issues.filter((i) => i.rule === 'contrast');
    expect(contrast.map((i) => i.shapeKey)).toEqual([expect.stringMatching(/:r2c2$/)]);
    expect(contrast[0]!.fix).toBeTruthy();
    // The table is read once, not once more per cell.
    expect(r.views[0]!.screenReader.filter((x) => x.role === 'table')).toHaveLength(1);
    expect(r.views[0]!.screenReader.some((x) => x.spoken.includes('Cancelled') && x.role !== 'table')).toBe(false);
  });

  test('fixing recolors the cell text and the re-check passes', async () => {
    const before = await analyze(table);
    const fixed = await applyFixes(table, autoFixes(before));
    const after = await analyze(fixed);
    expect(after.issues.filter((i) => i.rule === 'contrast')).toEqual([]);
    expect(after.score.value).toBe(100);
  });
});

describe('fixing', () => {
  async function fixAll(bytes: Uint8Array | Buffer) {
    const before = await analyze(bytes);
    const extra: Fix[] = before.issues
      .filter((i) => i.needsInput === 'alt-text')
      .map((i) => ({ kind: 'alt-text', slide: i.slide, shapeKey: i.shapeKey!, text: 'Diagram of a phospholipid bilayer with a channel protein' }));
    const fixed = await applyFixes(bytes, [...autoFixes(before), ...extra]);
    return { before, fixed, after: await analyze(fixed) };
  }

  test('re-check after fixing finds no remaining issues in the sample deck', async () => {
    const { before, after } = await fixAll(sample);
    expect(before.issues.length).toBeGreaterThan(8);
    expect(after.issues.map((i) => `${i.slide}:${i.rule}:${i.title}`)).toEqual([]);
    expect(after.score.value).toBe(100);
  });

  test('promoting a title keeps its size, color, and position', async () => {
    const { before, after } = await fixAll(sample);
    const old = before.deck.slides[1]!.shapes.find((s) => s.runs[0]?.text === 'Learning goals')!;
    const title = after.deck.slides[1]!.shapes.find((s) => s.isTitle)!;
    expect(title.runs[0]!.text).toBe('Learning goals');
    expect(title.box).toEqual(old.box);
    expect(title.runs[0]!.sizePt).toBe(old.runs[0]!.sizePt);
    expect(title.runs[0]!.color).toEqual(old.runs[0]!.color);
    expect(title.paraAlign).toEqual(old.paraAlign);
  });

  test('reading-order fix puts the title first without moving anything', async () => {
    const { before, after } = await fixAll(sample);
    const boxes = (r: Report) =>
      Object.fromEntries(r.deck.slides[3]!.shapes.filter((s) => s.runs.length).map((s) => [s.runs[0]!.text.replace(/\u200B/g, ''), s.box]));
    expect(after.views[3]!.screenReader[0]!.role).toBe('title');
    const b = boxes(before), a = boxes(after);
    for (const k of Object.keys(a)) expect(a[k]).toEqual(b[k]);
  });

  test('only edited parts change; everything else keeps its bytes', async () => {
    const { fixed } = await fixAll(sample);
    const [z0, z1] = await Promise.all([JSZip.loadAsync(sample), JSZip.loadAsync(fixed)]);
    const changed: string[] = [];
    for (const name of Object.keys(z0.files)) {
      if (z0.files[name]!.dir) continue;
      const [a, b] = await Promise.all([z0.file(name)!.async('uint8array'), z1.file(name)!.async('uint8array')]);
      if (Buffer.compare(Buffer.from(a), Buffer.from(b)) !== 0) changed.push(name);
    }
    expect(changed.sort()).toEqual(['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml', 'ppt/slides/slide3.xml', 'ppt/slides/slide4.xml', 'ppt/slides/slide5.xml', 'ppt/slides/slide6.xml']);
  });

  const soffice = ['/opt/homebrew/bin/soffice', '/usr/bin/soffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice'].find(existsSync);
  test.runIf(!!soffice)('the fixed deck opens in LibreOffice Impress and converts to PDF', async () => {
    const { fixed } = await fixAll(sample);
    const dir = mkdtempSync(join(tmpdir(), 'slide-xray-'));
    writeFileSync(join(dir, 'fixed.pptx'), fixed);
    execFileSync(soffice!, ['--headless', `-env:UserInstallation=file://${dir}/profile`, '--convert-to', 'pdf', '--outdir', dir, join(dir, 'fixed.pptx')], { stdio: 'ignore', timeout: 120000 });
    const pdf = readFileSync(join(dir, 'fixed.pdf'));
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length).toBe(6);
  }, 180000);
});
