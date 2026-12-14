import type { Fix, HiddenReason, Issue, RuleId, Severity, ShapeKind } from '../engine';

export const RULE_LABEL: Record<RuleId, string> = {
  contrast: 'Low contrast',
  'hidden-text': 'Hidden text',
  'alt-text': 'Missing alt text',
  'slide-title': 'Missing slide title',
  'duplicate-title': 'Duplicate title',
  'reading-order': 'Reading order',
  'table-header': 'Table header',
};

export const RULE_ORDER: RuleId[] = ['hidden-text', 'contrast', 'alt-text', 'slide-title', 'reading-order', 'table-header', 'duplicate-title'];

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  serious: 'Serious',
  moderate: 'Moderate',
  minor: 'Minor',
};

export const SEVERITY_RANK: Record<Severity, number> = { critical: 0, serious: 1, moderate: 2, minor: 3 };

export const HIDDEN_REASON: Record<HiddenReason, string> = {
  'same-as-background': 'same color as the background',
  transparent: 'fully transparent text',
  'tiny-font': 'font smaller than 2 pt',
  'off-slide': 'placed outside the slide',
  'hidden-shape': 'shape hidden in the selection pane',
  covered: 'covered by another object',
  'zero-width': 'invisible Unicode characters',
};

export const KIND_LABEL: Record<ShapeKind, string> = {
  text: 'Text box',
  picture: 'Picture',
  table: 'Table',
  chart: 'Chart',
  media: 'Media',
  other: 'Shape',
};

export const FIX_LABEL: Record<Fix['kind'], string> = {
  recolor: 'Darken or lighten the text color',
  'remove-runs': 'Delete the hidden text',
  'remove-shape': 'Delete the hidden text box',
  'strip-invisible-chars': 'Remove the invisible characters',
  'set-title': 'Promote to slide title',
  reorder: 'Put the title first in reading order',
  'table-header': 'Mark the first row as a header row',
  'alt-text': 'Add alt text',
  decorative: 'Mark as decorative',
};

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** Issues that only a person can resolve: no automatic fix is offered. */
export const needsHuman = (i: Issue) => !i.fix;
