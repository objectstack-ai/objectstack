// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42818 — what a refused Save's publish said of the body it
 * judged, kept for the rules it names.
 *
 * A Save writes the item's draft and publishes it at once; refused, the draft
 * it wrote is taken back and the edits stay on the page, unsaved
 * (objectstack#36511). So no pending draft is left whose read could carry the
 * verdict, and a rule only the server refuses kept its "Valid CEL" and was sent
 * again by the next Save. The refusal itself carries the same findings: this
 * module turns them into the served verdict the editors already read
 * (`draftVerdict.ts`), so the rule shows the server's message and holds the
 * next Save.
 *
 * ⛔ No publish rule is restated here (objectstack#26858). The findings are the
 * server's, whole; this module only says which of them still describe what is
 * on the page.
 */

import { valueAtPath, type ServerDiagnosticEntry, type ServerDiagnostics } from '../metadata-admin/draftVerdict.js';
import { expressionSource } from '../metadata-admin/inspectors/expression-envelope.js';
import { publishIssuePath, type PublishFailure } from './metadataError.js';

type Body = Record<string, unknown>;

/** A refused publish's findings and the body they judged. */
export interface RefusedSave {
  /** The findings at item-relative paths, as a draft read's `_diagnostics` spell them. */
  verdict: ServerDiagnostics;
  /** The body the Save sent. */
  sent: Body;
  /** For `DraftVerdictBodyContext`: the text each finding judged, at its path. */
  judged: Body;
}

function isBody(value: unknown): value is Body {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The expression text at each finding's path, in a body of nothing else. An
 * expression stored as an envelope reads as its source, the text its editor
 * shows and compares.
 */
function judgedTexts(sent: Body, errors: readonly ServerDiagnosticEntry[]): Body {
  const judged: Body = {};
  for (const { path } of errors) {
    const text = expressionSource(valueAtPath(sent, path));
    if (text === '') continue;
    const keys = path.split('.');
    const last = keys.pop()!;
    let at = judged;
    for (const key of keys) {
      if (!isBody(at[key])) at[key] = {};
      at = at[key] as Body;
    }
    at[last] = text;
  }
  return judged;
}

/**
 * The findings of a refused publish on the body its Save sent, or `null` when
 * the failure carries none (a conflict, a failed request): it judged nothing.
 */
export function refusedSaveOf(failure: PublishFailure, sent: Body): RefusedSave | null {
  const errors = (failure.issues ?? []).map((issue): ServerDiagnosticEntry => ({
    path: publishIssuePath(issue.path, failure.name).join('.'),
    // The producer's own sentence, already in the request's language, when it sent one.
    message: issue.userMessage?.trim() ? issue.userMessage : issue.message,
    ...(issue.code ? { code: issue.code } : {}),
  }));
  if (errors.length === 0) return null;
  return { verdict: { valid: false, errors }, sent, judged: judgedTexts(sent, errors) };
}

/** The lists whose entries are rules an author writes: an object's (or its extension's) and a permission set's. */
const RULE_LISTS: ReadonlySet<string> = new Set(['validations', 'rowLevelSecurity']);

/** Keys that word, order or switch a rule, and change nothing of what it asks. */
const WORDING_KEYS = ['name', 'label', 'description', 'message', 'priority', 'active', 'enabled'];

/** A record policy's two clauses are judged each on its own. */
const SIBLING_CLAUSE: Readonly<Record<string, string>> = { using: 'check', check: 'using' };

/** An entry's keys and values, in one order, less `without`. */
function readingOf(entry: Body, without: ReadonlySet<string>): string {
  return JSON.stringify(
    Object.entries(entry)
      .filter(([key, value]) => value !== undefined && !without.has(key))
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/**
 * Whether the finding at `path` still describes `draft`: the rule it names
 * reads as the server judged it. Rewording the rule, or editing anything
 * beside it, changes nothing; editing its text, or what the text is judged
 * against (the policy's object or operation, the object's fields), makes it
 * the server's to judge again.
 */
function stands(path: string, sent: Body, draft: Body): boolean {
  const [list, index, slot] = path.split('.');
  if (!RULE_LISTS.has(list ?? '') || index === undefined) return false;
  const was = valueAtPath(sent, `${list}.${index}`);
  const now = valueAtPath(draft, `${list}.${index}`);
  if (!isBody(was) || !isBody(now)) return false;
  const without = new Set(slot === undefined ? [] : [...WORDING_KEYS, SIBLING_CLAUSE[slot] ?? '']);
  if (slot !== undefined) without.delete(slot);
  if (readingOf(was, without) !== readingOf(now, without)) return false;
  return list !== 'validations' || JSON.stringify(sent.fields) === JSON.stringify(draft.fields);
}

/** The part of `refused` that still describes the rules of `draft`, or `null`. */
export function standingRefusal(refused: RefusedSave | null, draft: Body): RefusedSave | null {
  if (!refused) return null;
  const errors = (refused.verdict.errors ?? []).filter((e) => stands(e.path, refused.sent, draft));
  return errors.length > 0 ? { ...refused, verdict: { valid: false, errors } } : null;
}

/** The names of the validation rules a standing refusal is about, with its findings on each. */
export function refusedRules(standing: RefusedSave | null, draft: Body): Map<string, number> {
  const rules = new Map<string, number>();
  for (const { path } of standing?.verdict.errors ?? []) {
    const [list, index] = path.split('.');
    const rule = list === 'validations' ? valueAtPath(draft, `${list}.${index}`) : undefined;
    if (!isBody(rule)) continue;
    const name = String(rule.name ?? '');
    rules.set(name, (rules.get(name) ?? 0) + 1);
  }
  return rules;
}
