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
 *
 * objectstack#43487 — a flow's start condition and its connections' conditions
 * are kept the same way. A refusal of any other part of a flow is not.
 *
 * objectstack#44267 — an object opened with a refused draft pending has its
 * verdict served with the draft, some rules spelled by name. It is read into
 * the same shape here ({@link standingDraftVerdict}), so its rules' inputs find
 * their findings by position whichever way the server spelled them.
 */

import { valueAtPath, type ServerDiagnosticEntry, type ServerDiagnostics } from '../metadata-admin/draftVerdict.js';
import { expressionSource } from '../metadata-admin/inspectors/expression-envelope.js';
import type { PublishFailure } from './metadataError.js';
import { publishIssuePath, RULE_LISTS } from './publishIssuePath.js';

type Body = Record<string, unknown>;

/** A refused publish's findings and the body they judged. */
export interface RefusedSave {
  /** The findings at item-relative paths, as a draft read's `_diagnostics` spell them. */
  verdict: ServerDiagnostics;
  /** The body the Save sent. */
  sent: Body;
}

/** The part of a refusal that still describes the page, at the paths its rules have there now. */
export interface StandingRefusal {
  verdict: ServerDiagnostics;
  /** For `DraftVerdictBodyContext`: the text each finding judged, at its path. */
  judged: Body;
}

function isBody(value: unknown): value is Body {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The expression text at each finding's path, in a body of nothing else. An
 * expression stored as an envelope reads as its source, the text its editor
 * shows and compares; a value that is no expression (a JSON schema) is kept.
 */
function judgedTexts(body: Body, errors: readonly ServerDiagnosticEntry[]): Body {
  const judged: Body = {};
  for (const { path } of errors) {
    const value = valueAtPath(body, path);
    const judgedValue = expressionSource(value) || value;
    if (judgedValue === undefined || judgedValue === '') continue;
    const keys = path.split('.');
    const last = keys.pop()!;
    let at = judged;
    for (const key of keys) {
      if (!isBody(at[key])) at[key] = {};
      at = at[key] as Body;
    }
    at[last] = judgedValue;
  }
  return judged;
}

/**
 * The findings of a refused publish on the body its Save sent, or `null` when
 * the failure carries none (a conflict, a failed request): it judged nothing.
 */
export function refusedSaveOf(failure: PublishFailure, sent: Body): RefusedSave | null {
  const errors = (failure.issues ?? []).map((issue): ServerDiagnosticEntry => ({
    path: publishIssuePath(issue.path, failure.name, sent).join('.'),
    // The producer's own sentence, already in the request's language, when it sent one.
    message: issue.userMessage?.trim() ? issue.userMessage : issue.message,
    ...(issue.code ? { code: issue.code } : {}),
  }));
  if (errors.length === 0) return null;
  return { verdict: { valid: false, errors }, sent };
}

/**
 * Keys that word or order a rule. ⛔ Not its `name` and not its switch: the
 * repair a refusal asks for can be a new name, and some publish rules skip a
 * rule switched off, so changing either is the server's to judge again.
 */
const WORDING_KEYS = ['label', 'description', 'message', 'priority'];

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

/** Where the entry `was`, at `index` of its list, sits in `now`: by its `key` (a rule's name), so one added or removed before it moves nothing; one without by its place. */
function indexNow(was: Body, index: number, now: unknown, key: 'name' | 'id' = 'name'): number {
  if (!Array.isArray(now)) return -1;
  const same = now.flatMap((entry, at) => (isBody(entry) && entry[key] === was[key] ? [at] : []));
  return same.includes(index) ? index : same.length === 1 ? same[0]! : -1;
}

/** Keys that word or place a flow, a step or a connection. */
const FLOW_WORDING_KEYS = ['label', 'description', 'successMessage', 'errorMessage', 'position'];

/**
 * What a flow's conditions are judged against: the start step (its trigger and
 * object), the names the variables and the other steps bind, and the flow's
 * own keys. Its connections are left out: no condition is judged against one.
 */
function flowScopeReading(flow: Body): string {
  const wording = new Set(FLOW_WORDING_KEYS);
  const steps = Array.isArray(flow.nodes) ? flow.nodes : [];
  return readingOf(
    { ...flow, nodes: steps.map((step) => (isBody(step) ? readingOf(step, wording) : step)) },
    new Set([...FLOW_WORDING_KEYS, 'edges']),
  );
}

/**
 * {@link pathNow} for a flow: the start step's condition, or a connection's.
 * `null` at any other place, so a refusal there keeps no verdict and holds
 * nothing.
 */
function flowPathNow(path: string, sent: Body, draft: Body): string | null {
  const [list, index, ...slots] = path.split('.');
  const was = valueAtPath(sent, `${list}.${index}`);
  if (!isBody(was)) return null;
  const slot = slots.join('.');
  if (list === 'nodes' ? was.type !== 'start' || slot !== 'config.condition' : slot !== 'condition') return null;
  if (flowScopeReading(sent) !== flowScopeReading(draft)) return null;
  // The steps read alike, in order: the start step is where it was.
  if (list === 'nodes') return path;
  const at = indexNow(was, Number(index), draft.edges, 'id');
  const now = valueAtPath(draft, `edges.${at}`);
  const wording = new Set(FLOW_WORDING_KEYS);
  if (!isBody(now) || readingOf(was, wording) !== readingOf(now, wording)) return null;
  return `edges.${at}.${slot}`;
}

/**
 * The path the finding at `path` has in `draft`, or `null` when it no longer
 * describes it. It does while the rule it names reads as the server judged it.
 * Rewording the rule, or editing anything beside it, changes nothing; editing
 * its text, its name, its switch, or what the text is judged against (the
 * policy's object or operation, the object's fields), makes it the server's to
 * judge again. Asking again is cheap; a hold that outlives its cause is not.
 */
function pathNow(path: string, sent: Body, draft: Body): string | null {
  const [list, index, ...slots] = path.split('.');
  if (list === 'nodes' || list === 'edges') return flowPathNow(path, sent, draft);
  if (list === undefined || index === undefined || !RULE_LISTS.has(list)) return null;
  const was = valueAtPath(sent, `${list}.${index}`);
  if (!isBody(was)) return null;
  const at = indexNow(was, Number(index), draft[list]);
  const now = valueAtPath(draft, `${list}.${at}`);
  if (!isBody(now)) return null;
  const slot = slots[0];
  const without = new Set(slot === undefined ? [] : [...WORDING_KEYS, SIBLING_CLAUSE[slot] ?? '']);
  if (slot !== undefined) without.delete(slot);
  if (readingOf(was, without) !== readingOf(now, without)) return null;
  if (list === 'validations' && JSON.stringify(sent.fields) !== JSON.stringify(draft.fields)) return null;
  return [list, String(at), ...slots].join('.');
}

/** The part of `refused` that still describes the rules of `draft`, or `null`. */
export function standingRefusal(refused: RefusedSave | null, draft: Body): StandingRefusal | null {
  if (!refused) return null;
  const errors = (refused.verdict.errors ?? []).flatMap((error) => {
    const path = pathNow(error.path, refused.sent, draft);
    return path === null ? [] : [{ ...error, path }];
  });
  return errors.length > 0 ? { verdict: { valid: false, errors }, judged: judgedTexts(draft, errors) } : null;
}

/**
 * What the served verdict on an opened object still says of the validation
 * rules of `draft`, every rule at its position. A path is read against
 * `judged`, the served body the verdict was computed on; a name no rule bears,
 * or more than one, places nothing.
 *
 * `loaded` is the editable copy as it was opened. A rule switched on or off
 * since, or an edit of the object's fields, makes the findings the server's to
 * judge again, as after a refused Save: some publish rules skip a rule switched
 * off, and a field's options are what a compared label is judged against. An
 * edit of the text itself is each input's own to see (`serverHoldAt`).
 */
export function standingDraftVerdict(
  served: ServerDiagnostics | undefined,
  judged: unknown,
  loaded: Body | null,
  draft: Body,
): StandingRefusal | null {
  if (!served?.errors?.length || !isBody(judged) || loaded === null) return null;
  if (JSON.stringify(loaded.fields) !== JSON.stringify(draft.fields)) return null;
  const switchedOff = (body: Body, index: string) => {
    const rule = valueAtPath(body, `validations.${index}`);
    return isBody(rule) && rule.active === false;
  };
  const errors = served.errors.flatMap((error) => {
    const path = publishIssuePath(error.path, '', judged);
    const [list, index] = path;
    if (list !== 'validations' || index === undefined || !/^\d+$/.test(index)) return [];
    return switchedOff(loaded, index) === switchedOff(draft, index) ? [{ ...error, path: path.join('.') }] : [];
  });
  return errors.length > 0 ? { verdict: { valid: false, errors }, judged: judgedTexts(judged, errors) } : null;
}

/** The names of the validation rules a standing refusal is about, with its findings on each. */
export function refusedRules(standing: StandingRefusal | null, draft: Body): Map<string, number> {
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
