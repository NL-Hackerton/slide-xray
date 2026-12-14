// Command-line runner for the Slide X-ray engine (Node 20+). Used for batch measurements and CI checks.
//   node scripts/build-cli.mjs && node .cache/cli.mjs analyze deck.pptx [--json]
//   node .cache/cli.mjs fix deck.pptx fixed.pptx
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { JSDOM } from 'jsdom';
import { analyze, autoFixes, fixAll } from '../src/engine/index';

// The engine uses the platform XML DOM; in Node it comes from jsdom.
const { window } = new JSDOM('');
Object.assign(globalThis, { DOMParser: window.DOMParser, XMLSerializer: window.XMLSerializer });

const [cmd, input, output] = process.argv.slice(2);
const json = process.argv.includes('--json');

if (cmd === 'analyze' && input) {
  const report = await analyze(readFileSync(input));
  const byRule: Record<string, number> = {};
  for (const i of report.issues) byRule[i.rule] = (byRule[i.rule] ?? 0) + 1;
  const summary = {
    file: basename(input),
    slides: report.deck.slides.length,
    score: report.score,
    issues: report.issues.length,
    autoFixable: report.issues.filter((i) => i.fix).length,
    byRule,
    hidden: report.issues.filter((i) => i.rule === 'hidden-text').map((i) => ({ slide: i.slide + 1, reason: i.hiddenReason })),
  };
  if (json) console.log(JSON.stringify(summary));
  else {
    console.log(`${summary.file}: ${summary.slides} slides, score ${summary.score.value} (${summary.score.passed}/${summary.score.total})`);
    for (const i of report.issues) console.log(`  slide ${i.slide + 1}  ${i.severity.padEnd(8)} ${i.rule.padEnd(15)} ${i.title}`);
  }
} else if (cmd === 'fix' && input && output) {
  const bytes = readFileSync(input);
  const before = await analyze(bytes);
  const { bytes: fixed, report: after, passes } = await fixAll(bytes);
  writeFileSync(output, fixed);
  console.log(`score ${before.score.value} -> ${after.score.value}; issues ${before.issues.length} -> ${after.issues.length}; passes ${passes}; automatic fixes left ${autoFixes(after).length}`);
} else {
  console.error('usage: cli analyze <deck.pptx> [--json] | cli fix <in.pptx> <out.pptx>');
  process.exit(2);
}
