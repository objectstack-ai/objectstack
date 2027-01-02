// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A version's release notes at the two author doors: `os package publish`
 * (the text of `--note`, or of the file `releaseNotesPath` names) and
 * `os validate` (the file, when the key is declared). One judgement for both,
 * and the reader is the Console's own, `readReleaseNotes` (#47808).
 */

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { readReleaseNotes } from '@objectstack/spec/marketplace';

/** One finding about a release note, in the shape the `--json` rows take. */
export interface ReleaseNotesDiagnostic {
  code: string;
  severity: 'error' | 'warning';
  /** `releaseNotesPath` and the file it names, or `--note`. */
  path: string;
  /** 1-based line in the text, when the finding is about the text. */
  line?: number;
  message: string;
}

/**
 * Load `objectstack.manifest.json` from `cwd` if it exists. Returns the
 * parsed JSON plus the directory it was loaded from (used to resolve
 * relative `readmePath` / `releaseNotesPath` / per-locale README paths).
 * Returns `null` when no manifest is present — publishing remains
 * pure-flag-driven for users without one.
 */
export async function tryLoadTemplateManifest(
  cwd: string,
): Promise<{ data: Record<string, any>; baseDir: string } | null> {
  const path = resolve(cwd, 'objectstack.manifest.json');
  let raw: string;
  try {
    raw = await readFile(path, 'utf-8');
  } catch {
    return null;
  }
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object') {
      return { data, baseDir: dirname(path) };
    }
  } catch {
    // Malformed — surface as null; flags-only mode still works.
  }
  return null;
}

/** What is wrong with the text of a release note. Empty for a text without markers. */
export function checkReleaseNotes(text: string, path: string): ReleaseNotesDiagnostic[] {
  return readReleaseNotes(text).problems.map((problem) => ({ ...problem, path }));
}

/** The text a manifest's `releaseNotesPath` names, and what is wrong with it. An absent key answers neither. */
export async function readDeclaredReleaseNotes(
  manifest: Record<string, unknown>,
  baseDir: string,
): Promise<{ text?: string; diagnostics: ReleaseNotesDiagnostic[] }> {
  const declared = manifest.releaseNotesPath;
  if (declared === undefined) return { diagnostics: [] };
  if (typeof declared !== 'string' || !declared.trim()) {
    return {
      diagnostics: [{
        code: 'invalid-path', severity: 'error', path: 'releaseNotesPath',
        message: '`releaseNotesPath` in objectstack.manifest.json must be the path of a Markdown file.',
      }],
    };
  }
  const path = `releaseNotesPath (${declared})`;
  let text: string;
  try {
    text = await readFile(resolve(baseDir, declared), 'utf-8');
  } catch (err) {
    return {
      diagnostics: [{ code: 'unreadable-file', severity: 'error', path, message: `Cannot read the file: ${(err as Error).message}` }],
    };
  }
  if (!text.trim()) {
    return {
      diagnostics: [{ code: 'empty-file', severity: 'error', path, message: 'The file is empty. Write the release notes, or delete the key.' }],
    };
  }
  return { text, diagnostics: checkReleaseNotes(text, path) };
}

/** One printed line for a finding. */
export function formatReleaseNotesDiagnostic(d: ReleaseNotesDiagnostic): string {
  return `${d.path}${d.line === undefined ? '' : `, line ${d.line}`}: ${d.message}`;
}
