# Slide X-ray

**See your slides the way a screen reader and an AI do — then fix them.**

Slide X-ray opens a PowerPoint deck (.pptx) in your browser and shows every slide three ways, side by side:

| Eyes | Screen reader | AI tool |
|---|---|---|
| The rendered slide | What a screen reader announces, in the order it reads | Every character an AI tool extracts from the file |

When the three disagree, something is wrong: text nobody can see but a screen reader reads aloud, text that is visible but too faint to read, a title that is read last, a picture announced as "Image 0". Slide X-ray finds these problems, fixes the ones that can be fixed safely, writes a new .pptx, and re-checks the fixed file.

- **Live app:** {LIVE_URL}
- **Demo video (2:30):** {VIDEO_URL}
- **Who it is for:** instructors and teaching assistants making lecture decks meet WCAG 2.1 AA. U.S. public colleges must meet the ADA Title II web rule by April 26, 2027 (entities serving 50,000 people or more) or April 26, 2028 ([ADA.gov](https://www.ada.gov/title-ii-web-rule)).
- **Privacy:** the file never leaves your browser. There is no server; the page's Content Security Policy blocks connections to other origins.

## Try it in 30 seconds

1. Open the live app and click **Try the sample lecture deck** (a fictional BIO 101 lecture with planted problems).
2. Compare the **Eyes**, **Screen reader**, and **AI tool** columns. Hover any item to highlight the same object in the other two.
3. Click **Fix all automatic issues**, type one alt text, and **Download fixed .pptx**. The app re-checks the fixed file.

## What it checks

| Check | WCAG 2.1 | Automatic fix |
|---|---|---|
| Text contrast against the real background (theme, master, layout, and the shapes behind the text) | 1.4.3 | Smallest lightness change that passes, hue kept |
| Invisible text that is still read: same color as the background, transparent, under 2 pt, off the slide, hidden shape, covered by another shape | relates to 1.3.2 | Remove the hidden text |
| Zero-width, bidirectional-control and Unicode tag characters | relates to 1.3.2 | Strip them |
| Slide without a title; title placeholder empty | 2.4.2 | Promote the heading-like text box to the title placeholder, keeping its exact look |
| Title read late / reading order scrambled | 1.3.2 | Reorder objects; overlapping objects keep their stacking so nothing changes visually |
| Picture or chart without alt text, or alt text that is a file name | 1.1.1 | Needs a person: type alt text or mark decorative |
| Table without a header row | 1.3.1 | Turn on the header row |
| Duplicate slide titles | 2.4.6 | Reported |

## How it works

```mermaid
flowchart LR
  A[.pptx bytes] --> B[Package reader<br/>JSZip + DOMParser]
  B --> C[Inheritance resolver<br/>run → list style → placeholder<br/>→ layout → master → theme]
  C --> D[Visibility engine<br/>effective color, size,<br/>background under each run]
  D --> E[Three views<br/>eyes · screen reader · AI]
  D --> F[Rules<br/>contrast · hidden text · titles<br/>order · alt text · tables]
  F --> G[In-place fixer<br/>edits only the XML it must]
  G --> H[New .pptx] --> B
```

- **One visibility model for two problems.** Every text run gets an effective color, size, and background. Low contrast ("visible but unreadable") and hidden text ("invisible but read") are two thresholds on the same measurement (`src/engine/visibility.ts`).
- **Inheritance with evidence.** Colors and sizes are resolved the way PowerPoint does — run properties, the shape's list style, the shape style's font color, the matching layout and master placeholders, master text styles, the presentation default, and the theme color map — and the app shows the chain it followed for each finding (`src/engine/resolve.ts`).
- **Real backgrounds.** The background under a text box is composited from the slide/layout/master background and every filled shape behind it, including gradients (worst stop wins) and translucent fills. Text over pictures or irregular shapes is marked "check by eye" instead of guessed.
- **Safe fixes.** Fixes edit the original XML in place; unchanged parts keep their original bytes. A promoted title gets its current size, color, font, alignment, spacing, and insets written explicitly so it does not restyle. Reordering respects stacking of overlapping objects (Kahn's algorithm with visual order as priority).
- **Re-check, not assume.** The fixed file is parsed again from bytes and must come back clean.

## Results

{MEASURED RESULTS: tests, real decks, pixel diff, comparison}

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm ci
npm run dev        # http://localhost:5173
npm test           # unit tests (Vitest + jsdom)
npm run build      # type check + production build into dist/
npx playwright install chromium && npm run e2e   # end-to-end test of the full flow
```

Command-line runner (same engine):

```bash
npx rolldown scripts/cli.ts -p node -f esm --external jsdom --external jszip --external culori -o .cache/cli.mjs
node .cache/cli.mjs analyze deck.pptx
node .cache/cli.mjs fix deck.pptx deck-fixed.pptx
```

No API keys are needed.

## Limitations

- PowerPoint .pptx only (not .ppt, .key, PDF, or Google Slides links; export Google Slides to .pptx first).
- Text on pictures, SmartArt, and charts is not contrast-checked automatically; it is listed for a human check.
- Table text uses the table style's colors, which are not resolved yet.
- Alt text quality cannot be judged automatically; only missing or file-name alt text is flagged.

## Built with / code we did not write

{FROM research/oss.md with actual versions}

## License

MIT
