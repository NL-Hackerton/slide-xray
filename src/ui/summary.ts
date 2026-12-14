import { rgbaToHex } from '../engine/color';
import type { Box, Issue, Report, ShapeKind, SlideViews } from '../engine';

/** Geometry and the colors the UI needs for one shape; no DOM references, so it can cross postMessage. */
export interface ShapeGeom {
  key: string;
  name: string;
  kind: ShapeKind;
  box: Box;
  isTitle: boolean;
  /** Effective color of each text run (6-digit hex), indexed like the engine's runs. */
  runColors: string[];
  /** First solid background color under the text (6-digit hex), when known. */
  background: string | null;
}

export interface SlideGeom {
  index: number;
  /** Package part name, e.g. ppt/slides/slide1.xml. */
  part: string;
  hiddenSlide: boolean;
  shapes: ShapeGeom[];
}

/** Serializable subset of an engine Report. */
export interface AnalysisSummary {
  size: { w: number; h: number };
  slides: SlideGeom[];
  issues: Issue[];
  views: SlideViews[];
  score: Report['score'];
}

export function summarize(report: Report): AnalysisSummary {
  return {
    size: { ...report.deck.size },
    slides: report.deck.slides.map((s) => ({
      index: s.index,
      part: s.part,
      hiddenSlide: s.hiddenSlide,
      shapes: s.shapes.map((sh) => ({
        key: sh.key,
        name: sh.name,
        kind: sh.kind,
        box: { ...sh.box },
        isTitle: sh.isTitle,
        runColors: sh.runs.map((r) => rgbaToHex(r.color)),
        background: sh.background.kind === 'solid' && sh.background.colors[0] ? rgbaToHex(sh.background.colors[0]) : null,
      })),
    })),
    // Issues and views are plain data already (Step, Fix, segments are strings and numbers).
    issues: report.issues,
    views: report.views,
    score: { ...report.score },
  };
}
