# Evaluation on real lecture decks

Measured on 2026-12-14 with the engine in this repository (`node .cache/cli.mjs analyze|fix`, see the README).

**Sample.** All 16 records returned by the Zenodo API for `resource_type=presentation` and the query `(lecture OR course OR class) AND slides` that contain a .pptx file under 30 MB with a CC BY or CC BY-SA license. The decks are not redistributed here; follow the links to the original records. This is not a random sample of course materials and the numbers should not be read as prevalence estimates.

**Columns.** Findings by rule on the original file; "auto" is the number of findings with an automatic fix; the score is the share of checks that pass; "left" is the number of automatic fixes a re-check finds after **Fix all**; "LibreOffice pages" is the page count when the fixed file is converted to PDF (hidden slides are not exported, which is why decks 06 and 15 have fewer pages than slides; the originals export to the same counts).

| # | Record | License | Slides | Findings | Contrast* | Hidden text | No title | Reading order | Alt text | Auto | Score before → after | Left | LibreOffice pages |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 00 | [zenodo.org/records/16880913](https://zenodo.org/records/16880913) | CC-BY-4.0 | 23 | 110 | 12 | 0 | 22 | 4 | 72 | 30 | 74 → 81 | 0 | 23 |
| 01 | [zenodo.org/records/3832154](https://zenodo.org/records/3832154) | CC-BY-4.0 | 79 | 256 | 82 | 2 | 2 | 23 | 125 | 40 | 83 → 87 | 0 | 79 |
| 02 | [zenodo.org/records/14197743](https://zenodo.org/records/14197743) | CC-BY-4.0 | 27 | 62 | 37 | 0 | 0 | 0 | 8 | 37 | 87 → 98 | 0 | 27 |
| 03 | [zenodo.org/records/7402408](https://zenodo.org/records/7402408) | CC-BY-4.0 | 64 | 148 | 83 | 2 | 1 | 29 | 1 | 99 | 86 → 99 | 0 | 64 |
| 04 | [zenodo.org/records/21133319](https://zenodo.org/records/21133319) | CC-BY-4.0 | 54 | 189 | 101 | 0 | 3 | 15 | 59 | 121 | 66 → 89 | 0 | 54 |
| 05 | [zenodo.org/records/14833622](https://zenodo.org/records/14833622) | CC-BY-SA-4.0 | 20 | 31 | 6 | 2 | 8 | 3 | 12 | 10 | 82 → 87 | 0 | 20 |
| 06 | [zenodo.org/records/15552396](https://zenodo.org/records/15552396) | CC-BY-4.0 | 186 | 464 | 118 | 4 | 41 | 78 | 186 | 194 | 87 → 93 | 0 | 179 |
| 07 | [zenodo.org/records/14171122](https://zenodo.org/records/14171122) | CC-BY-SA-4.0 | 72 | 174 | 102 | 13 | 7 | 21 | 12 | 55 | 91 → 97 | 0 | 72 |
| 08 | [zenodo.org/records/14566172](https://zenodo.org/records/14566172) | CC-BY-4.0 | 22 | 28 | 0 | 0 | 1 | 1 | 26 | 1 | 83 → 84 | 0 | 22 |
| 09 | [zenodo.org/records/14358178](https://zenodo.org/records/14358178) | CC-BY-SA-4.0 | 10 | 21 | 1 | 2 | 4 | 7 | 7 | 11 | 85 → 92 | 0 | 10 |
| 10 | [zenodo.org/records/14874527](https://zenodo.org/records/14874527) | CC-BY-4.0 | 49 | 101 | 13 | 3 | 48 | 5 | 32 | 18 | 64 → 69 | 0 | 49 |
| 11 | [zenodo.org/records/15090794](https://zenodo.org/records/15090794) | CC-BY-4.0 | 16 | 109 | 73 | 0 | 16 | 3 | 16 | 5 | 75 → 78 | 0 | 16 |
| 12 | [zenodo.org/records/3531585](https://zenodo.org/records/3531585) | CC-BY-4.0 | 15 | 55 | 53 | 0 | 0 | 0 | 2 | 0 | 99 → 99 | 0 | 15 |
| 13 | [zenodo.org/records/21060880](https://zenodo.org/records/21060880) | CC-BY-4.0 | 27 | 124 | 60 | 0 | 2 | 11 | 51 | 12 | 71 → 76 | 0 | 27 |
| 14 | [zenodo.org/records/7682521](https://zenodo.org/records/7682521) | CC-BY-4.0 | 20 | 53 | 28 | 0 | 4 | 6 | 11 | 34 | 80 → 94 | 0 | 20 |
| 15 | [zenodo.org/records/20644027](https://zenodo.org/records/20644027) | CC-BY-4.0 | 51 | 360 | 123 | 1 | 35 | 37 | 164 | 177 | 54 → 77 | 0 | 50 |
| **Total** | 16 decks | | **735** | **2,285** | 892 | 29 | 194 | 243 | 784 | 844 | median 82.5 → 88.0 | **0** | 16 of 16 open |

\* Contrast includes text over photos and irregular shapes, which is listed for a human check rather than fixed.

**Does the fix change how slides look?** Every exported page of each original and fixed deck was rendered with LibreOffice at 40 dpi and compared with ImageMagick (`compare -metric AE -fuzz 2%`). Across 727 pages, 718 changed by less than 1% of their pixels; the mean per deck was at most 0.16%. The 9 pages above 1% are: 5 slides in deck 10 where white titles on a green background were darkened to pass contrast (an intended, visible change), 2 slides (decks 11 and 15) with recolored light-colored text, 1 table in deck 04 whose new header row takes the table style's header formatting (white on yellow, 1.35:1, which the re-check catches and darkens to pass), and 1 contact slide in deck 15 where a line reflowed after invisible text was removed from it.

**Spot checks against rendered slides** (LibreOffice render compared with the finding):

| Deck · slide | Finding | Rendered slide |
|---|---|---|
| 02 · 2 | Yellow slide number on a white side bar, 1.75:1 | Correct |
| 03 · 14 | "Promoter states" covered by another object | Correct: not visible |
| 06 · 19 | Presenter cue "CAT: point left and right!…" same color as the background | Correct: not visible |
| 15 · 44 | Placeholder gibberish "Sadökadökaöd…" hidden | Correct: not visible |
| 01 · 1 | (earlier engine) title reported as same color as the background | **Wrong.** A white freeform line pattern behind the title was treated as a filled rectangle. Text over freeforms, ellipses and other irregular shapes is now sent to a human check; the finding is gone in the numbers above. |
