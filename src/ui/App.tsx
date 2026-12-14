import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyFixes, type Fix, type Issue } from '../engine';
import { runAnalysis, startWorker, type AnalysisMode } from './analysis';
import { checkFile, fixedFileName, isChosen, mergeFixes } from './fixes';
import { FixSummary, IssueList, countByRule } from './Issues';
import { RULE_LABEL, plural } from './labels';
import { Landing } from './Landing';
import { watchRequests } from './network';
import { loadRenderer, openDeck, type RenderedDeck } from './renderer';
import { SlideCanvas } from './SlideCanvas';
import type { AnalysisSummary } from './summary';
import { AiView, EyesView, ScreenReaderView, type Highlight } from './Views';

const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const SAMPLE = { url: './samples/bio101-week3.pptx', name: 'bio101-week3.pptx' };

let warm: Promise<unknown> | null = null;
/**
 * Load the app's own code that analysis needs (renderer chunk, analysis worker) once.
 * Opening a file waits for this before it starts the request counter, so the counter
 * reflects only requests made while the file is open.
 */
function warmup(): Promise<unknown> {
  warm ??= Promise.all([loadRenderer(), startWorker()]).catch(() => undefined);
  return warm;
}

interface Version {
  bytes: Uint8Array;
  summary: AnalysisSummary;
  deck: RenderedDeck | null;
}

interface Session {
  name: string;
  original: Version;
  fixed: Version | null;
  fixes: Fix[];
  /** "Fix all" was used: after applying `fixes`, keep applying automatic fixes the re-check finds (e.g. a promoted title that must now be read first). */
  followUp: boolean;
  mode: AnalysisMode;
  /** performance.now() when the file was opened; requests after this are counted. */
  since: number;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [slide, setSlide] = useState(0);
  const [active, setActive] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [viewing, setViewing] = useState<'original' | 'fixed'>('original');
  const [requests, setRequests] = useState<string[]>([]);
  const decks = useRef<RenderedDeck[]>([]);

  useEffect(() => {
    // Fetch the renderer and worker once the landing page has painted.
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 200));
    idle(() => void warmup());
  }, []);

  useEffect(() => {
    if (!session) return;
    setRequests([]);
    return watchRequests(session.since, setRequests);
  }, [session?.since]);

  // A highlighted shape belongs to one slide of one version; drop it when either changes.
  useEffect(() => setActive(null), [slide, viewing, session?.fixed?.bytes]);

  // Applying a fix removes the control that was used; send focus to the re-check results.
  useEffect(() => {
    if (!session?.fixed) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || !focused.isConnected) document.getElementById('fix-summary-h')?.focus();
  }, [session?.fixed?.bytes]);

  const disposeDecks = () => {
    for (const d of decks.current) d.dispose();
    decks.current = [];
  };

  const attachDeck = (bytes: Uint8Array, which: 'original' | 'fixed') => {
    openDeck(bytes).then(
      (deck) => {
        decks.current.push(deck);
        setSession((s) => {
          if (!s) return s;
          if (which === 'original' && s.original.bytes === bytes) return { ...s, original: { ...s.original, deck } };
          if (which === 'fixed' && s.fixed?.bytes === bytes) return { ...s, fixed: { ...s.fixed, deck } };
          return s;
        });
      },
      () => setStatus('The slide preview could not be drawn. Screen reader and AI views are still accurate.'),
    );
  };

  async function open(name: string, bytes: Uint8Array) {
    setError(null);
    const problem = checkFile(name, bytes);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(`Analyzing ${name}…`);
    try {
      await warmup();
      const since = performance.now();
      const { summary, mode } = await runAnalysis(bytes);
      disposeDecks();
      setSession({ name, original: { bytes, summary, deck: null }, fixed: null, fixes: [], followUp: false, mode, since });
      setSlide(0);
      setViewing('original');
      setShowAll(false);
      setStatus(`Analysis complete: ${plural(summary.issues.length, 'issue')} on ${plural(summary.slides.length, 'slide')}. Accessibility score ${summary.score.value}.`);
      attachDeck(bytes, 'original');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This file could not be read.');
    } finally {
      setBusy(null);
    }
  }

  async function openFile(file: File) {
    open(file.name, new Uint8Array(await file.arrayBuffer()));
  }

  async function openSample() {
    setError(null);
    setBusy('Loading the sample lecture deck…');
    try {
      const res = await fetch(SAMPLE.url);
      if (!res.ok) throw new Error(`The sample deck could not be loaded (HTTP ${res.status}).`);
      await open(SAMPLE.name, new Uint8Array(await res.arrayBuffer()));
    } catch (err) {
      setBusy(null);
      setError(err instanceof Error ? err.message : 'The sample deck could not be loaded.');
    }
  }

  async function fix(added: Fix[], all = false) {
    if (!session || !added.length) return;
    const fixes = mergeFixes(session.fixes, added);
    const followUp = session.followUp || all;
    setBusy(`Applying ${plural(fixes.length, 'fix', 'fixes')} and re-checking the file…`);
    try {
      let bytes = await applyFixes(session.original.bytes, fixes);
      let { summary } = await runAnalysis(bytes);
      // Follow-up passes operate on the fixed file, whose shape keys they come from.
      for (let pass = 0; followUp && pass < 2; pass++) {
        const pending = summary.issues.flatMap((i) => (i.fix ? [i.fix] : []));
        if (!pending.length) break;
        bytes = await applyFixes(bytes, pending);
        ({ summary } = await runAnalysis(bytes));
      }
      setSession({ ...session, fixes, followUp, fixed: { bytes, summary, deck: null } });
      setViewing('fixed');
      setStatus(`Re-check complete. Accessibility score ${session.original.summary.score.value} → ${summary.score.value}. ${plural(summary.issues.length, 'issue')} remaining.`);
      attachDeck(bytes, 'fixed');
    } catch (err) {
      setStatus(`Fixing failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  }

  function download() {
    if (!session?.fixed) return;
    const url = URL.createObjectURL(new Blob([session.fixed.bytes.slice()], { type: PPTX_MIME }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fixedFileName(session.name);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus(`Downloaded ${a.download}.`);
  }

  function startOver() {
    disposeDecks();
    setSession(null);
    setError(null);
    setStatus('');
    setActive(null);
  }

  const current = session ? (viewing === 'fixed' && session.fixed ? session.fixed : session.original) : null;
  const summary = current?.summary;
  const views = summary?.views[slide];
  const geom = summary?.slides[slide];

  const issuesByKey = useMemo(() => {
    const m = new Map<string, Issue[]>();
    for (const i of summary?.issues ?? []) if (i.shapeKey && i.slide === slide) m.set(i.shapeKey, [...(m.get(i.shapeKey) ?? []), i]);
    return m;
  }, [summary, slide]);

  const shownKeys = useMemo(() => {
    const s = new Set<string>(issuesByKey.keys());
    for (const it of views?.screenReader ?? []) s.add(it.shapeKey);
    for (const seg of views?.ai ?? []) if (seg.shapeKey) s.add(seg.shapeKey);
    return s;
  }, [views, issuesByKey]);

  if (!session || !summary || !views || !geom || !current) {
    return (
      <>
        <TopBar />
        <Landing busy={busy} error={error} onFile={openFile} onSample={openSample} />
        <Footer />
      </>
    );
  }

  const highlight: Highlight = { active, setActive };
  const before = session.original.summary;
  const latest = session.fixed?.summary ?? before;
  const autoLeft = latest.issues.filter((i) => i.fix && !isChosen(i, session.fixes));
  const goto = (i: number) => {
    setSlide(i);
    setShowAll(false);
    document.getElementById('columns')?.scrollIntoView({ block: 'start' });
  };

  return (
    <>
      <TopBar>
        <button type="button" class="btn btn-small" onClick={startOver}>
          Start over
        </button>
      </TopBar>
      <main id="main" class="workspace" data-analysis-mode={session.mode}>
        <section class="summary-bar" aria-labelledby="file-h">
          <div class="summary-main">
            <h1 id="file-h" class="file-name">{session.name}</h1>
            <p class="score" data-testid="score">
              Accessibility score <strong>{before.score.value}</strong>
              {session.fixed && (
                <>
                  {' '}→ <strong>{session.fixed.summary.score.value}</strong> after fixes
                </>
              )}
              <span class="muted">
                {' '}
                · {plural(summary.issues.length, 'issue')} {viewing === 'fixed' && session.fixed ? 'remaining' : 'found'}
              </span>
            </p>
            <ul class="chips" aria-label="Issues by rule">
              {countByRule(summary.issues).map(([rule, n]) => (
                <li key={rule} class="chip">
                  {RULE_LABEL[rule]} <strong>{n}</strong>
                </li>
              ))}
            </ul>
            <p class="net" data-testid="net">
              <span class={`privacy-dot${requests.length ? ' warn' : ''}`} aria-hidden="true" />
              <strong data-testid="net-count">{requests.length}</strong> network {requests.length === 1 ? 'request' : 'requests'} since this file was opened
              <span class="muted"> (live count from the browser's resource timing)</span>
            </p>
          </div>
          <div class="actions">
            <button type="button" class="btn btn-primary" disabled={!!busy || autoLeft.length === 0} onClick={() => fix(autoLeft.map((i) => i.fix!), true)}>
              Fix all automatic issues{autoLeft.length ? ` (${autoLeft.length})` : ''}
            </button>
            <button type="button" class="btn" disabled={!session.fixed || !!busy} onClick={download}>
              Download fixed .pptx
            </button>
            {latest.issues.some((i) => !i.fix) && (
              <p class="action-note">
                {plural(latest.issues.filter((i) => !i.fix).length, 'issue')} need{latest.issues.filter((i) => !i.fix).length === 1 ? 's' : ''} a person (alt text or a manual check). See the issue list.
              </p>
            )}
            {session.fixed && (
              <div class="seg" role="group" aria-label="Deck shown in the views">
                <button type="button" class="btn btn-small" aria-pressed={viewing === 'original'} onClick={() => setViewing('original')}>
                  Original
                </button>
                <button type="button" class="btn btn-small" aria-pressed={viewing === 'fixed'} onClick={() => setViewing('fixed')}>
                  Fixed
                </button>
              </div>
            )}
          </div>
        </section>

        <div class="status-line" role="status" aria-live="polite">
          {busy ? <p class="busy">{busy}</p> : status ? <p class="status-text">{status}</p> : null}
        </div>

        {session.fixed && <FixSummary before={before} after={session.fixed.summary} fixCount={session.fixes.length} onGoto={goto} />}

        <nav class="strip" aria-label="Slides">
          <ol
            onKeyDown={(e) => {
              const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (!step) return;
              e.preventDefault();
              const next = Math.min(summary.slides.length - 1, Math.max(0, slide + step));
              setSlide(next);
              (e.currentTarget.querySelectorAll('button')[next] as HTMLButtonElement | undefined)?.focus();
            }}
          >
            {summary.slides.map((s) => {
              const n = summary.issues.filter((x) => x.slide === s.index).length;
              return (
                <li key={s.index}>
                  <button type="button" class={`thumb${s.index === slide ? ' is-current' : ''}`} aria-current={s.index === slide ? 'true' : undefined} onClick={() => setSlide(s.index)}>
                    <SlideCanvas deck={current.deck} index={s.index} size={summary.size} class="thumb-canvas" />
                    <span class="thumb-label">
                      Slide {s.index + 1}
                      {s.hiddenSlide && <span class="muted"> (hidden)</span>}
                    </span>
                    <span class={`badge${n ? '' : ' badge-ok'}`}>{n ? plural(n, 'issue') : 'No issues'}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        <div id="columns" class="columns">
          <section class="col col-eyes" aria-labelledby="eyes-h">
            <div class="col-head">
              <h2 id="eyes-h">Eyes</h2>
              <p>What a sighted student sees on slide {slide + 1}. Outlined objects have issues.</p>
            </div>
            <EyesView deck={current.deck} slide={geom} size={summary.size} views={views} issuesByKey={issuesByKey} shownKeys={shownKeys} {...highlight} />
          </section>
          <section class="col col-sr" aria-labelledby="sr-h">
            <div class="col-head">
              <h2 id="sr-h">Screen reader</h2>
              <p>What NVDA or VoiceOver announces, in this order.</p>
            </div>
            <ScreenReaderView views={views} {...highlight} />
          </section>
          <section class="col col-ai" aria-labelledby="ai-h">
            <div class="col-head">
              <h2 id="ai-h">AI tool</h2>
              <p>All text a summarizer or chatbot extracts from the file.</p>
            </div>
            <AiView views={views} issuesByKey={issuesByKey} {...highlight} />
          </section>
        </div>

        <IssueList
          summary={summary}
          slide={slide}
          showAll={showAll}
          setShowAll={setShowAll}
          isChosen={(i) => viewing === 'original' && !!session.fixed && isChosen(i, session.fixes)}
          busy={!!busy}
          onFix={fix}
          onGoto={goto}
          highlight={highlight}
        />
      </main>
      <Footer mode={session.mode} />
    </>
  );
}

function TopBar({ children }: { children?: ComponentChildren }) {
  return (
    <header class="topbar">
      <a class="skip" href="#main">
        Skip to content
      </a>
      <span class="brand">
        <span class="brand-mark" aria-hidden="true" />
        Slide X-ray
      </span>
      <span class="topbar-spacer" />
      {children}
    </header>
  );
}

function Footer({ mode }: { mode?: AnalysisMode }) {
  return (
    <footer class="footer">
      <p>
        Slide X-ray runs entirely in your browser; no file is uploaded.
        {mode && (
          <>
            {' '}
            Analysis ran {mode === 'worker' ? 'in a background worker' : 'in this tab (this browser has no XML parser inside workers)'}.
          </>
        )}{' '}
        Slide drawing by pptx-renderer (Apache-2.0).
      </p>
    </footer>
  );
}
