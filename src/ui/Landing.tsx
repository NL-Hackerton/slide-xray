import { useRef, useState } from 'preact/hooks';

interface Props {
  busy: string | null;
  error: string | null;
  onFile: (file: File) => void;
  onSample: () => void;
}

export function Landing({ busy, error, onFile, onSample }: Props) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <main id="main" class="landing">
      <section class="hero" aria-labelledby="hero-h">
        <h1 id="hero-h">See your slides the way a screen reader and an AI do — then fix them.</h1>
        <p class="lede">For instructors and TAs making lecture decks accessible (WCAG 2.1 AA) — files never leave your browser.</p>

        <div
          class={`drop${over ? ' is-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            const f = e.dataTransfer?.files[0];
            if (f) onFile(f);
          }}
        >
          <p class="drop-title">Drop a .pptx file here</p>
          <p class="drop-or">or</p>
          <div class="drop-actions">
            <label class="btn file-btn">
              Choose a .pptx file
              <input
                ref={input}
                type="file"
                class="sr-only"
                accept=".pptx,application/vnd.openxmlformats-officedocument.presentationml.presentation"
                disabled={!!busy}
                onChange={(e) => {
                  const f = e.currentTarget.files?.[0];
                  if (f) onFile(f);
                  if (input.current) input.current.value = '';
                }}
              />
            </label>
            <button type="button" class="btn btn-primary" onClick={onSample} disabled={!!busy}>
              Try the sample lecture deck
            </button>
          </div>
          <p class="privacy">
            <span class="privacy-dot" aria-hidden="true" />
            0 network requests with your file. Analysis, fixing, and download all happen in this tab.
          </p>
        </div>

        <div class="status-line" role="status" aria-live="polite">
          {busy && <p class="busy">{busy}</p>}
        </div>
        {error && (
          <p class="error" role="alert">
            {error}
          </p>
        )}
      </section>

      <section class="readers" aria-labelledby="readers-h">
        <h2 id="readers-h" class="sr-only">Three ways a slide is read</h2>
        <ul class="reader-cards">
          <li>
            <h3>Eyes</h3>
            <p>The slide as students see it, with every object outlined.</p>
          </li>
          <li>
            <h3>Screen reader</h3>
            <p>What NVDA, JAWS, or VoiceOver announce, in the order they announce it.</p>
          </li>
          <li>
            <h3>AI tool</h3>
            <p>Every character a summarizer or chatbot receives, including text nobody can see.</p>
          </li>
        </ul>
        <p class="checks">
          Checks contrast, hidden text, alt text, slide titles, reading order, and table headers. Fixes are written back into the .pptx, then the
          fixed file is checked again.
        </p>
      </section>
    </main>
  );
}
