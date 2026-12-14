# Slide X-ray

**See your slides the way a screen reader and an AI do — then fix them.**

Slide X-ray opens a PowerPoint deck (.pptx) in your browser and shows every slide three ways, side by side:

| Eyes | Screen reader | AI tool |
|---|---|---|
| The rendered slide | What a screen reader announces, in the order it reads | Every character an AI tool extracts from the file |

When the three disagree, something is wrong: text nobody can see but a screen reader reads aloud, text that is visible but too faint to read, a title that is read last, a picture announced as "Image 0". Slide X-ray finds these problems, fixes the ones that can be fixed safely, writes a new .pptx, and re-checks the fixed file.

- **Live app:** https://nl-hackerton.github.io/slide-xray/
- **Demo video (2:03):** https://youtu.be/WsR7dxvN_MY
- **Pitch deck (PDF):** [docs/pitch.pdf](docs/pitch.pdf)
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

**Same file, five tools.** We ran the sample deck (six slides, ten planted problems) through four free checkers and Slide X-ray on 2026-12-14:

| Planted problem | Preflight A11y | Safe to Send | accessibility.build | Accessible Notes | Slide X-ray |
|---|---|---|---|---|---|
| Pale gray subtitle, 2.07:1 | missed | n/a | missed | unclear | found + fixed |
| Dark gray text on navy, 1.80:1 | missed | n/a | missed | unclear | found + fixed |
| White-on-white note with quiz answers | missed | missed | missed | missed | found + removed |
| Old caption parked off the slide | missed | found | missed | missed | found + removed |
| 1-pt instruction aimed at AI summarizers | "text below 9 pt" | missed | missed | unclear | found + removed |
| Zero-width character | missed | missed | missed | missed | found + stripped |
| No slide title | found | n/a | found | found | found + title promoted |
| Title read last | found | n/a | found | found | found + reordered |
| Picture without alt text | found | n/a | found | found | found + asks for text |
| Table without header row | found | n/a | found | missed | found + fixed |
| Writes a fixed file and re-checks it | no | no | no | no | yes |

"unclear": the tool reported a failed "Fonts & Text" check without details. Structure checks are well covered by existing tools; what they miss is anything that needs the effective color, size and background of the text.

Because a deck we built ourselves can favor our own tool, we also ran two of the real decks below through Preflight A11y, Safe to Send and accessibility.build. None of them reported the invisible gibberish on slide 44 of deck 15, and none reported the 1.75:1 yellow-on-white slide numbers in deck 02; two of them state in their results that PowerPoint contrast is not checked.

**Sixteen real lecture decks.** We ran the engine on all 16 CC-licensed lecture decks (.pptx, under 30 MB) returned by a Zenodo search for lecture slides — 735 slides in total. The decks are not redistributed; the records and per-deck numbers are in [docs/evaluation.md](docs/evaluation.md).

- 2,285 findings: 784 images without alt text, 892 contrast findings (including text on photos flagged for a human check), 243 reading-order problems, 194 slides without a title, 29 pieces of hidden text (12 same color as the background, 7 covered by another object, 7 off the slide, 3 with zero-width characters).
- After **Fix all**, re-checking every fixed file found **0 remaining automatic fixes** in all 16 decks; median score went from 82.5 to 88.0. What remains is work only a person can do — mostly alt text.
- All 16 fixed decks open in LibreOffice Impress and export to PDF with the same page count as the originals.
- We compared flagged slides against rendered images. One false positive (a white freeform line pattern treated as a filled rectangle behind a title) led to the rule that text over irregular shapes is sent to a human check instead of guessed.

**Fixes keep the look.** We rendered every exported page of all 16 original and fixed decks with LibreOffice (727 pages) and compared pixels. 718 pages changed by less than 1%; the mean per deck was at most 0.16%. The 9 pages above 1% are explained: 5 white titles on a green background darkened to pass contrast (an intended, visible change), 2 recolored light-colored text, 1 table whose new header row takes the table style's header formatting (as ticking "Header Row" does in PowerPoint; that style's white-on-yellow header is 1.35:1, so the re-check darkens the header text), and 1 line that reflowed after invisible text was removed from it. On the sample deck the largest change is 0.12% of a slide.

**Tests.** `npm test` runs 16 unit tests (inheritance, backgrounds, contrast search, every rule, fixes, re-check, byte-identical untouched parts, and a LibreOffice round trip when `soffice` is installed). `npm run e2e` drives the full flow in Chromium (fails on any console error or CSP violation), runs axe-core WCAG 2.1 AA rules on every screen of the app itself, and repeats the flow with the keyboard alone.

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
- Table cells are checked with the colors of PowerPoint's default table style or of any table style stored in the file. Tables that use another built-in style the file does not store are skipped unless their cells set their own colors.
- Alt text quality cannot be judged automatically; only missing or file-name alt text is flagged.

## Built with / code we did not write

Shipped in the app:

- [@aiden0z/pptx-renderer](https://github.com/aiden0z/pptx-renderer) 1.4.0 (Apache-2.0) — draws the "Eyes" view of each slide. It bundles [Apache ECharts](https://github.com/apache/echarts) 6.1.0 (Apache-2.0) and mtx-decompressor 1.9.0 (MPL-2.0). Our engine does not use the renderer's color logic.
- [JSZip](https://github.com/Stuk/jszip) 3.10.2 (MIT, used under its MIT option) — opens the .pptx package and writes the fixed copy.
- [culori](https://github.com/danburzo/culori) 4.0.2 (MIT) — sRGB/OKLCH conversion and gamut clamping for the color fix.
- [Preact](https://github.com/preactjs/preact) 11.3.0 (MIT) — UI.
- Browser built-ins: DOMParser and XMLSerializer for reading and editing slide XML; Web Speech API for "Listen".

Development only (not shipped): Vite 8.4.3 (MIT), TypeScript 7.0.2 (Apache-2.0), Vitest 5.1.2 (MIT), jsdom 31.3.0 (MIT), Playwright 1.66.0 (Apache-2.0), [PptxGenJS](https://github.com/gitbrent/PptxGenJS) 4.0.1 (MIT, generates the sample deck and test fixtures), LibreOffice (round-trip test).

Referenced for ideas only, no code copied: Microsoft's "Rules for the Accessibility Checker"; Preflight A11y, Safe to Send, Invisible Ink, unmasker and PhantomLint (rule ideas such as the 2 pt floor and the Unicode tag-character range); ally-pptx-accessibility (the idea of a hue-preserving contrast fix).

Written during the event for this project: the package reader and writer, the inheritance resolver, the background and visibility engine, the contrast search, all rules, the three views, the fixer, the re-check loop, the UI, the sample deck and the tests.

AI tools: the code, tests and text were developed with AI coding assistants (Anthropic Claude models in an agentic coding tool). Every number in this README comes from running the code.

## License

MIT
