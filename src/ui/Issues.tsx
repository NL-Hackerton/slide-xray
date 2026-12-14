import { useState } from 'preact/hooks';
import { contrastRatio, hexToRgba } from '../engine/color';
import type { Fix, Issue, RuleId } from '../engine';
import { FIX_LABEL, RULE_LABEL, RULE_ORDER, SEVERITY_LABEL, SEVERITY_RANK, needsHuman, plural } from './labels';
import type { AnalysisSummary, ShapeGeom } from './summary';
import type { Highlight } from './Views';

const fmt = (r: number) => `${r.toFixed(2)}:1`;

function Swatch({ label, text, bg, ratio, pass }: { label: string; text: string; bg: string; ratio: number; pass: boolean }) {
  return (
    <figure class="swatch">
      <div class="swatch-sample" style={{ color: `#${text}`, background: `#${bg}` }} aria-hidden="true">
        Aa Sample
      </div>
      <figcaption>
        <strong>{label}</strong> #{text} on #{bg}
        <br />
        {fmt(ratio)} <span class={pass ? 'ok' : 'bad'}>{pass ? 'passes' : 'fails'}</span>
      </figcaption>
    </figure>
  );
}

function ContrastPreview({ issue, shape }: { issue: Issue; shape: ShapeGeom | undefined }) {
  const fix = issue.fix?.kind === 'recolor' ? issue.fix : null;
  const run = fix?.runs[0];
  const before = run ? shape?.runColors[run.index] : undefined;
  const bg = shape?.background;
  if (!fix || !run || !before || !bg || issue.ratio === undefined) return null;
  const after = contrastRatio(hexToRgba(run.hex), hexToRgba(bg));
  const required = issue.required ?? 4.5;
  return (
    <div class="swatches">
      <Swatch label="Now" text={before} bg={bg} ratio={issue.ratio} pass={issue.ratio >= required} />
      <span class="swatch-arrow" aria-hidden="true">→</span>
      <Swatch label="After fix" text={run.hex} bg={bg} ratio={after} pass={after >= required} />
    </div>
  );
}

function AltTextForm({ issue, onFix, disabled }: { issue: Issue; onFix: (f: Fix[]) => void; disabled: boolean }) {
  const [text, setText] = useState('');
  const key = issue.shapeKey;
  if (!key) return null;
  const id = `alt-${key.replace(':', '-')}`;
  return (
    <form
      class="alt-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim()) onFix([{ kind: 'alt-text', slide: issue.slide, shapeKey: key, text: text.trim() }]);
      }}
    >
      <label for={id}>Describe what the image shows or teaches</label>
      <textarea id={id} rows={2} value={text} onInput={(e) => setText(e.currentTarget.value)} placeholder="For example: Diagram of a phospholipid bilayer with a channel protein" />
      <div class="row">
        <button type="submit" class="btn btn-primary btn-small" disabled={disabled || !text.trim()}>
          Save alt text
        </button>
        <button type="button" class="btn btn-small" disabled={disabled} onClick={() => onFix([{ kind: 'decorative', slide: issue.slide, shapeKey: key }])}>
          Mark decorative
        </button>
      </div>
    </form>
  );
}

interface CardProps {
  issue: Issue;
  shape: ShapeGeom | undefined;
  chosen: boolean;
  busy: boolean;
  showSlide: boolean;
  onFix: (f: Fix[]) => void;
  onGoto: (slide: number) => void;
  highlight: Highlight;
}

function IssueCard({ issue, shape, chosen, busy, showSlide, onFix, onGoto, highlight }: CardProps) {
  const key = issue.shapeKey;
  const hover = key
    ? { onMouseEnter: () => highlight.setActive(key), onMouseLeave: () => highlight.setActive(null) }
    : {};
  const titleId = `issue-${issue.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  return (
    <article
      class={`issue sev-${issue.severity}${key && key === highlight.active ? ' is-active' : ''}`}
      aria-labelledby={titleId}
      data-testid="issue"
      data-rule={issue.rule}
      data-shape={key ?? undefined}
      {...hover}
    >
      <header class="issue-head">
        <span class={`sev sev-${issue.severity}`}>{SEVERITY_LABEL[issue.severity]}</span>
        <span class="rule">{RULE_LABEL[issue.rule]}</span>
        {showSlide && (
          <button type="button" class="link" onClick={() => onGoto(issue.slide)}>
            Slide {issue.slide + 1}
          </button>
        )}
      </header>
      <h3 id={titleId} class="issue-title">{issue.title}</h3>
      <p class="issue-detail">{issue.detail}</p>
      <dl class="issue-meta">
        <div>
          <dt>WCAG</dt>
          <dd>{issue.wcag}</dd>
        </div>
        {issue.ratio !== undefined && (
          <div>
            <dt>Measured</dt>
            <dd>
              {fmt(issue.ratio)}
              {issue.required !== undefined && <> (required {fmt(issue.required)})</>}
            </dd>
          </div>
        )}
      </dl>
      {issue.rule === 'contrast' && <ContrastPreview issue={issue} shape={shape} />}
      {issue.evidence.length > 0 && (
        <details class="evidence">
          <summary>Why we think so</summary>
          <p class="evidence-intro">Where each value that decided this came from, in inheritance order:</p>
          <ol class="chain">
            {issue.evidence.map((s, i) => (
              <li key={i}>
                <code class="part">{s.part}</code>
                <span class="where">{s.where}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
      {chosen ? (
        <p class="done">Fixed in the new version.</p>
      ) : issue.fix ? (
        <div class="row">
          <button type="button" class="btn btn-small" disabled={busy} onClick={() => onFix([issue.fix!])} aria-describedby={titleId}>
            Fix
          </button>
          <span class="fix-desc">{FIX_LABEL[issue.fix.kind]}</span>
        </div>
      ) : issue.needsInput === 'alt-text' ? (
        <AltTextForm issue={issue} onFix={onFix} disabled={busy} />
      ) : (
        <p class="human">Needs a human check; no automatic fix.</p>
      )}
    </article>
  );
}

interface ListProps {
  summary: AnalysisSummary;
  slide: number;
  showAll: boolean;
  setShowAll: (v: boolean) => void;
  isChosen: (i: Issue) => boolean;
  busy: boolean;
  onFix: (f: Fix[]) => void;
  onGoto: (slide: number) => void;
  highlight: Highlight;
}

export function IssueList(p: ListProps) {
  const issues = p.summary.issues
    .filter((i) => p.showAll || i.slide === p.slide)
    .sort((a, b) => (p.showAll ? a.slide - b.slide : 0) || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  const shapeOf = (i: Issue) => p.summary.slides[i.slide]?.shapes.find((s) => s.key === i.shapeKey);
  return (
    <section class="issues" aria-labelledby="issues-h">
      <div class="issues-top">
        <h2 id="issues-h">
          {p.showAll ? 'Issues on all slides' : `Issues on slide ${p.slide + 1}`} <span class="count">({issues.length})</span>
        </h2>
        <div class="seg" role="group" aria-label="Which issues to list">
          <button type="button" class="btn btn-small" aria-pressed={!p.showAll} onClick={() => p.setShowAll(false)}>
            This slide
          </button>
          <button type="button" class="btn btn-small" aria-pressed={p.showAll} onClick={() => p.setShowAll(true)}>
            All slides
          </button>
        </div>
      </div>
      {issues.length === 0 ? (
        <p class="empty">{p.showAll ? 'No issues found in this deck.' : 'No issues on this slide.'}</p>
      ) : (
        <div class="issue-grid">
          {issues.map((i) => (
            <IssueCard
              key={i.id}
              issue={i}
              shape={shapeOf(i)}
              chosen={p.isChosen(i)}
              busy={p.busy}
              showSlide={p.showAll}
              onFix={p.onFix}
              onGoto={p.onGoto}
              highlight={p.highlight}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function countByRule(issues: Issue[]): Array<[RuleId, number]> {
  const counts = new Map<RuleId, number>();
  for (const i of issues) counts.set(i.rule, (counts.get(i.rule) ?? 0) + 1);
  return RULE_ORDER.filter((r) => counts.has(r)).map((r) => [r, counts.get(r)!]);
}

interface SummaryProps {
  before: AnalysisSummary;
  after: AnalysisSummary;
  fixCount: number;
  onGoto: (slide: number) => void;
}

/** Before/after panel shown once fixes have been applied and the fixed file re-checked. */
export function FixSummary({ before, after, fixCount, onGoto }: SummaryProps) {
  const b = new Map(countByRule(before.issues));
  const a = new Map(countByRule(after.issues));
  const rules = RULE_ORDER.filter((r) => b.has(r) || a.has(r));
  const human = after.issues.filter(needsHuman);
  const automatic = after.issues.filter((i) => !needsHuman(i));
  return (
    <section class="fix-summary" aria-labelledby="fix-summary-h">
      <h2 id="fix-summary-h" tabIndex={-1}>
        Re-check of the fixed file
      </h2>
      <p class="big-score">
        Score <strong>{before.score.value}</strong> → <strong>{after.score.value}</strong>
        <span class="muted"> · {plural(fixCount, 'fix', 'fixes')} applied · {plural(before.issues.length - after.issues.length, 'issue')} resolved</span>
      </p>
      <table class="rule-table">
        <caption class="sr-only">Issues per rule before and after fixing</caption>
        <thead>
          <tr>
            <td />
            {rules.map((r) => (
              <th scope="col" key={r}>
                {RULE_LABEL[r]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Before</th>
            {rules.map((r) => (
              <td key={r}>{b.get(r) ?? 0}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">After</th>
            {rules.map((r) => (
              <td key={r}>{a.get(r) ?? 0}</td>
            ))}
          </tr>
          <tr>
            <th scope="row">Resolved</th>
            {rules.map((r) => (
              <td key={r}>{Math.max(0, (b.get(r) ?? 0) - (a.get(r) ?? 0))}</td>
            ))}
          </tr>
        </tbody>
      </table>
      {human.length > 0 ? (
        <div class="human-list">
          <p>
            <strong>{plural(human.length, 'issue')} still need a person:</strong>
          </p>
          <ul>
            {human.map((i) => (
              <li key={i.id}>
                <button type="button" class="link" onClick={() => onGoto(i.slide)}>
                  Slide {i.slide + 1}
                </button>{' '}
                {i.title}
              </li>
            ))}
          </ul>
        </div>
      ) : automatic.length === 0 ? (
        <p class="ok-line">No issues remain. The fixed file is ready to download.</p>
      ) : null}
    </section>
  );
}
