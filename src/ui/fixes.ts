import type { Fix, Issue } from '../engine';

/**
 * Identity of a fix inside the chosen list. Alt text and decorative fixes target the same
 * decision for one shape, so a later choice replaces the earlier one.
 */
export function fixKey(f: Fix): string {
  if (f.kind === 'alt-text' || f.kind === 'decorative') return `alt:${f.shapeKey}`;
  return JSON.stringify(f);
}

export function mergeFixes(current: Fix[], added: Fix[]): Fix[] {
  const byKey = new Map(current.map((f) => [fixKey(f), f]));
  for (const f of added) byKey.set(fixKey(f), f);
  return [...byKey.values()];
}

/** True when the chosen fixes already address this issue (used when viewing the original deck). */
export function isChosen(issue: Issue, chosen: Fix[]): boolean {
  const keys = new Set(chosen.map(fixKey));
  if (issue.fix) return keys.has(fixKey(issue.fix));
  if (issue.needsInput === 'alt-text' && issue.shapeKey) return keys.has(`alt:${issue.shapeKey}`);
  return false;
}

/** Returns a user-facing error for files that are not an unencrypted .pptx, or null. */
export function checkFile(name: string, bytes: Uint8Array): string | null {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  // OLE compound file: legacy binary .ppt, or an encrypted OOXML file wrapped in one.
  const isCompound = bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
  if (isCompound && ext !== 'ppt') {
    return 'This presentation is password-protected. Remove the password in PowerPoint (File > Info > Protect Presentation), save, and try again.';
  }
  if (isCompound || ext === 'ppt') {
    return 'This is a legacy .ppt file. Open it in PowerPoint and use File > Save As > PowerPoint Presentation (.pptx), then try again.';
  }
  if (!isZip) return `"${name}" is not a PowerPoint .pptx file.`;
  return null;
}

export function fixedFileName(name: string): string {
  return `${name.replace(/\.pptx$/i, '')}-accessible.pptx`;
}
