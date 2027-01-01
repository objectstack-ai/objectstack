// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46075, ADR-0106 amendment "an action's handler"] A permission set hides a
 * field, and an action its holders can run names that field.
 *
 * An action is withheld from a caller for what that caller would be served of
 * it: any key of the action that names a field the caller may not read, apart
 * from its labels and messages (a param, a default value, a `visible` or
 * `disabled` condition, a key of `patch`, a notice's condition, `target` and
 * the rest). The handler is the exception: a handler runs as the system, reads
 * every field of the record, and what it returns to the caller is its author's
 * decision. Two things follow that no door says, so the build says them:
 *
 *  - `security-action-handler-reads-hidden-field` (warning): the handler of a
 *    script action names a field that a set hides, and holders of that set can
 *    run the action. The handler reads the field for them. Whether its answer
 *    carries the value is for the author to check.
 *  - `security-action-withheld-by-hidden-field` (note): an action names the
 *    hidden field in a position the caller would be served, so holders of the
 *    set are not shown the action and cannot run it (ruling record 6755714726).
 *    Often intended, and invisible to an author who tests as an administrator.
 *
 * ── What is read ────────────────────────────────────────────────────────────
 *
 * The hiding rows are a set's `fields['<object>.<field>'].readable === false`
 * rows on a field this stack declares, extends or has injected, the rows
 * `security-cross-set-field-reopen` reads. The actions are the ones bound to
 * that object: its own `actions`, and a top-level action whose `objectName`
 * names it (the way a stack adds an action to an object it extends).
 *
 * Whether an action is withheld is asked of the mask itself
 * (`applyObjectSchemaMask`, `@objectstack/metadata-core`), one key of the
 * action at a time, so this rule and the served document cannot disagree. A
 * param that reads another object through `objectOverride` is judged there,
 * against the same set's rows on that object; an object this stack does not
 * define is taken as readable, which can only make the note quieter.
 *
 * A handler "names" a field when the field's name is an identifier token of
 * its source (`body.source`, or the text of a `handler` function not yet
 * lowered by `os build`). The code is not parsed: a name in a comment, in a
 * string, or as a key of another object's record counts. That is the price of
 * a warning that needs no JavaScript parser, and one reason it only warns.
 * Before `os build` the text read is the function's own; after it, it is the
 * bundled code in `body.source`, which can hold more names.
 *
 * ── Who can run it ──────────────────────────────────────────────────────────
 *
 * The invoking sets, as `action-caller-write-ungranted` reads them: with
 * `requiredPermissions` on the action, the sets whose `systemPermissions` name
 * every capability; otherwise the sets that grant read on the action's object.
 * A set that cannot run the action is not reported by either rule. Each set is
 * judged on its own: field grants union across the sets a user holds, so a
 * second set that leaves the field readable re-opens it for that user.
 *
 * An action already withheld from a set is never also warned about for that
 * set: its handler does not run for those holders.
 *
 * ── What the author has checked ─────────────────────────────────────────────
 *
 * The action's `handlerReads` (#47065) names the fields its author checked the
 * answer for, each with the reason. An entry settles the warning for that
 * action and field, whichever set hides the field: what was checked is the
 * answer, which is the same for every caller. An entry that settles nothing is
 * `security-action-handler-reads-unmatched` (warning), so a mark goes when its
 * reason goes; a mark on an action bound to no object is one. That is not said
 * where this run cannot know it: the action's object is not in the stack, the
 * `handler` function is not bundled yet (the bundle can name more fields), or a
 * set of another package of the artifact hides the field, and this run, over
 * one package, did not judge that set.
 */

import { applyObjectSchemaMask } from '@objectstack/metadata-core';

import type { AccessMatrixEntry } from '@objectstack/spec/security';
import { buildAccessMatrix } from './build-access-matrix.js';
import { packagesOf, recordsOf, type ObjectGraph } from './object-graph.js';
import type { SecurityFinding } from './validate-security-posture.js';

export const SECURITY_ACTION_HANDLER_READS_HIDDEN_FIELD = 'security-action-handler-reads-hidden-field';
export const SECURITY_ACTION_HANDLER_READS_UNMATCHED = 'security-action-handler-reads-unmatched';
export const SECURITY_ACTION_WITHHELD_BY_HIDDEN_FIELD = 'security-action-withheld-by-hidden-field';

type AnyRec = Record<string, unknown>;

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function strName(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length > 0) : [];
}

/** One action bound to an object, at the place its author wrote it. */
interface ActionSite {
  action: AnyRec;
  name: string;
  object: string;
  path: string;
}

/** The object an action names itself, under either key. */
function boundObjectOf(action: AnyRec): string | undefined {
  return strName(action.object) ?? strName(action.objectName);
}

/**
 * Every object-bound action of the stack. A top-level action carrying
 * `objectName` is also appended to its object's `actions` by `defineStack`'s
 * merge, so the same action can arrive twice; the top-level entry (the
 * authored location) is walked first and kept.
 */
function collectActionSites(stack: AnyRec): ActionSite[] {
  const sites: ActionSite[] = [];
  const seen = new Set<string>();
  const collect = (actions: unknown, pathPrefix: string, parentObject?: string): void => {
    recordsOf(actions).forEach((action, index) => {
      const object = boundObjectOf(action) ?? parentObject;
      if (!object) return;
      const name = strName(action.name) ?? `#${index}`;
      const key = `${object}\u0000${name}`;
      if (seen.has(key)) return;
      seen.add(key);
      sites.push({ action, name, object, path: `${pathPrefix}[${index}]` });
    });
  };
  collect(stack.actions, 'actions');
  recordsOf(stack.objects).forEach((obj, objIndex) => {
    collect(obj.actions, `objects[${objIndex}].actions`, strName(obj.name));
  });
  return sites;
}

/** The source of a script action's handler, where the stack carries it. */
function handlerSource(action: AnyRec): string | undefined {
  const body = action.body;
  if (isRec(body) && typeof body.source === 'string') return body.source;
  if (typeof action.handler === 'function') return Function.prototype.toString.call(action.handler);
  return undefined;
}

const IDENTIFIER = /[A-Za-z_][A-Za-z0-9_]*/g;

/** The identifier tokens of a handler's source: the mask's own token test, over code. */
function identifiersOf(source: string): ReadonlySet<string> {
  return new Set(source.match(IDENTIFIER) ?? []);
}

/** The fields `handlerReads` marks as checked. An entry with no reason is no mark: the schema refuses it. */
function checkedFieldsOf(action: AnyRec): string[] {
  if (!isRec(action.handlerReads)) return [];
  return Object.entries(action.handlerReads)
    .filter(([, reason]) => typeof reason === 'string' && reason.trim() !== '')
    .map(([field]) => field);
}

/** Each row of `sets` that hides a field: the set's name and the row's `<object>.<field>` key. */
function hidingRows(sets: readonly AnyRec[]): Array<readonly [set: string, key: string]> {
  return sets.flatMap((set) => Object.entries(isRec(set.fields) ? set.fields : {})
    .filter(([, row]) => isRec(row) && row.readable === false)
    .map(([key]) => [strName(set.name) ?? '', key] as const));
}

/**
 * The `<object>.<field>` keys hidden by a set of the artifact's packages that
 * this run did not judge. The run over one package holds that package's sets
 * alone; its siblings' stand under `packages`, beside its own.
 */
function hiddenOutsideRun(stack: AnyRec, permissionSets: readonly AnyRec[]): ReadonlySet<string> {
  const judged = new Set(hidingRows(permissionSets).map((row) => row.join('\u0000')));
  const keys = new Set<string>();
  for (const entry of packagesOf(stack)) {
    if (!isRec(entry.manifest)) continue;
    for (const row of hidingRows(recordsOf(entry.manifest.permissions))) {
      if (!judged.has(row.join('\u0000'))) keys.add(row[1]);
    }
  }
  return keys;
}

/** Report each `handlerReads` entry that settled no warning of this run. */
function pushUnmatchedMarks(
  findings: SecurityFinding[],
  stack: AnyRec,
  permissionSets: readonly AnyRec[],
  sites: readonly ActionSite[],
  settled: ReadonlyMap<ActionSite, ReadonlySet<string>>,
  graph: ObjectGraph,
): void {
  const push = (where: string, path: string, field: string, marked: string, why: string): void => {
    findings.push({
      severity: 'warning',
      rule: SECURITY_ACTION_HANDLER_READS_UNMATCHED,
      where,
      path: `${path}.handlerReads.${field}`,
      message: `${where} marks '${marked}' as checked in handlerReads, and the mark settles no warning: ${why}`,
      hint: `Remove '${field}' from handlerReads, or correct it to the field the handler was checked for`,
    });
  };
  // An action bound to no object is no site: it has no record whose field a set could hide.
  recordsOf(stack.actions).forEach((action, index) => {
    if (boundObjectOf(action)) return;
    for (const field of checkedFieldsOf(action)) {
      push(`action "${strName(action.name) ?? `#${index}`}"`, `actions[${index}]`, field, field, 'the action is bound to no object');
    }
  });
  let hiddenElsewhere: ReadonlySet<string> | undefined;
  for (const site of sites) {
    const left = checkedFieldsOf(site.action).filter((field) => !settled.get(site)?.has(field));
    if (left.length === 0 || !graph.get(site.object)) continue;
    const source = handlerSource(site.action);
    const named = identifiersOf(source ?? '');
    const bundled = isRec(site.action.body) || typeof site.action.handler !== 'function';
    for (const field of left) {
      if (!named.has(field) && !bundled) continue;
      if ((hiddenElsewhere ??= hiddenOutsideRun(stack, permissionSets)).has(`${site.object}.${field}`)) continue;
      const why = source === undefined
        ? 'the action carries no handler code to check'
        : named.has(field)
          ? 'no permission set that can run the action hides the field'
          : 'the handler does not name the field';
      push(`action "${site.name}" on "${site.object}"`, site.path, field, `${site.object}.${field}`, why);
    }
  }
}

/** The hidden fields of one set, by object: field name → the row's key as written. */
function hiddenFieldsOf(set: AnyRec, graph: ObjectGraph): Map<string, Map<string, string>> {
  const byObject = new Map<string, Map<string, string>>();
  const rows = isRec(set.fields) ? set.fields : {};
  for (const [key, row] of Object.entries(rows)) {
    if (!isRec(row) || row.readable !== false) continue;
    const dot = key.indexOf('.');
    if (dot <= 0) continue; // unqualified: `security-fls-unqualified-key`
    const object = key.slice(0, dot);
    const field = key.slice(dot + 1);
    const surface = graph.get(object);
    if (!surface) continue; // not this stack's object, or no readable field map
    if (!surface.names.has(field) && !surface.injected.has(field)) continue; // `security-fls-unknown-field`
    const fields = byObject.get(object) ?? new Map<string, string>();
    fields.set(field, key);
    byObject.set(object, fields);
  }
  return byObject;
}

/** The other objects the action's params read through `objectOverride`. */
function overrideObjectsOf(site: ActionSite): string[] {
  const others = new Set<string>();
  for (const param of recordsOf(site.action.params)) {
    const other = strName(param.objectOverride);
    if (other && other !== site.object) others.add(other);
  }
  return [...others];
}

/**
 * The keys of `site.action` for which the mask withholds it from a caller who
 * reads every field but `deniedField` of `deniedObject`: the action's own
 * object, or one a param reads through `objectOverride`. Asked one key at a
 * time, so the note can say where the field is named.
 */
function withholdingKeys(site: ActionSite, deniedObject: string, deniedField: string, graph: ObjectGraph): string[] {
  if (!graph.get(site.object)) return [];
  // Of the action's own object the probe carries the denied field alone. The mask
  // projects every field it is handed, and an action is judged by what the caller
  // is denied, never by what stays: the others would cost one pass each and
  // change no answer. This runs for every action, hidden field and key of the
  // stack, and once for each item a package publish judges.
  const own = site.object === deniedObject;
  const fields = own ? { [deniedField]: { type: 'text' } } : {};
  const readable: ReadonlySet<string> = new Set();
  const readableOf = (object: string, names: Iterable<string>): Set<string> => {
    const left = new Set(names);
    if (object === deniedObject) left.delete(deniedField);
    return left;
  };

  // A param under `objectOverride` is judged on the object it names. An object
  // this stack does not define is not ours to judge: every field a param names
  // there is taken as readable.
  const paramFields = recordsOf(site.action.params).map((p) => strName(p.field)).filter((f): f is string => !!f);
  const related = new Map<string, ReadonlySet<string>>();
  for (const other of overrideObjectsOf(site)) {
    const known = graph.get(other);
    related.set(other, known ? readableOf(other, [...known.names, ...known.injected.keys()]) : new Set(paramFields));
  }

  // `'0'` stands for the action's name on every other key's probe: no field is named that.
  const withheld = (action: AnyRec): boolean => {
    const probe = { name: site.object, fields, actions: [{ name: '0', ...action }] };
    const served = applyObjectSchemaMask(probe, { kind: 'project', readable, related }).document as AnyRec;
    return recordsOf(served.actions).length === 0;
  };
  // The mask withholds an action for any one of its keys, so an action it serves
  // whole has none to look for, which is what most actions answer.
  if (!withheld(site.action)) return [];
  return Object.entries(site.action).filter(([key, value]) => withheld({ [key]: value })).map(([key]) => key);
}

/** Per permission set: its access-matrix rows by object, the `'*'` row included. */
function indexGrants(stack: AnyRec): Map<string, Map<string, AccessMatrixEntry>> {
  const bySet = new Map<string, Map<string, AccessMatrixEntry>>();
  for (const entry of buildAccessMatrix(stack).entries) {
    let rows = bySet.get(entry.permissionSet);
    if (!rows) bySet.set(entry.permissionSet, (rows = new Map()));
    rows.set(entry.object, entry);
  }
  return bySet;
}

const quoted = (keys: readonly string[]): string => keys.map((key) => `\`${key}\``).join(', ');

/**
 * Push the findings of this module. Called by `validateSecurityPosture` with
 * the stack's permission sets and the field graph of the objects as served.
 */
export function pushActionHiddenFieldFindings(
  findings: SecurityFinding[],
  stack: AnyRec,
  permissionSets: AnyRec[],
  graph: ObjectGraph,
): void {
  const sites = collectActionSites(stack);
  const settled = new Map<ActionSite, Set<string>>();
  if (sites.length > 0 && permissionSets.length > 0) pushSetFindings(findings, stack, permissionSets, graph, sites, settled);
  pushUnmatchedMarks(findings, stack, permissionSets, sites, settled, graph);
}

/** The findings each permission set raises on `sites`; a warning a mark answers goes to `settled` instead. */
function pushSetFindings(
  findings: SecurityFinding[],
  stack: AnyRec,
  permissionSets: AnyRec[],
  graph: ObjectGraph,
  sites: readonly ActionSite[],
  settled: Map<ActionSite, Set<string>>,
): void {
  const grants = indexGrants(stack);

  permissionSets.forEach((set, setIndex) => {
    if (!isRec(set)) return;
    const hidden = hiddenFieldsOf(set, graph);
    if (hidden.size === 0) return;
    const setName = strName(set.name) ?? `(permission set ${setIndex})`;
    const capabilities = new Set(stringList(set.systemPermissions));
    const grantRows = grants.get(setName);

    for (const site of sites) {
      // The rows that can bear on this action: on its own object, and on each
      // object one of its params reads through `objectOverride`.
      const rows: Array<[object: string, field: string, flsKey: string]> = [];
      for (const object of [site.object, ...overrideObjectsOf(site)]) {
        for (const [field, flsKey] of hidden.get(object) ?? []) rows.push([object, field, flsKey]);
      }
      if (rows.length === 0) continue;
      const required = stringList(site.action.requiredPermissions);
      const canRun = required.length > 0
        ? required.every((capability) => capabilities.has(capability))
        : (grantRows?.get(site.object) ?? grantRows?.get('*'))?.read === true;
      if (!canRun) continue; // not offered to this set whatever its fields say

      const withheld: SecurityFinding[] = [];
      for (const [object, field, flsKey] of rows) {
        const keys = withholdingKeys(site, object, field, graph);
        if (keys.length === 0) continue;
        withheld.push({
          severity: 'info',
          rule: SECURITY_ACTION_WITHHELD_BY_HIDDEN_FIELD,
          where: `permission set "${setName}"`,
          path: `permissions[${setIndex}].fields["${flsKey}"]`,
          message:
            `permission set "${setName}" hides '${flsKey}', which action "${site.name}" on "${site.object}" names ` +
            `in ${quoted(keys)}: a holder of "${setName}" is not shown the action and cannot run it`,
          hint:
            `Nothing to change where that is intended. To keep the action for "${setName}", take the field out of ` +
            `${quoted(keys)}; the handler of a script action may still read it, because a handler runs as the system`,
        });
      }
      if (withheld.length > 0) {
        findings.push(...withheld);
        continue; // the handler does not run for these holders
      }

      const source = handlerSource(site.action);
      if (source === undefined) continue;
      const identifiers = identifiersOf(source);
      const checked = new Set(checkedFieldsOf(site.action));
      for (const [object, field, flsKey] of rows) {
        // A handler's `ctx.record` is a record of the action's own object.
        if (object !== site.object || !identifiers.has(field)) continue;
        if (checked.has(field)) {
          settled.set(site, (settled.get(site) ?? new Set()).add(field));
          continue;
        }
        findings.push({
          severity: 'warning',
          rule: SECURITY_ACTION_HANDLER_READS_HIDDEN_FIELD,
          where: `action "${site.name}" on "${site.object}"`,
          path: `${site.path}.${isRec(site.action.body) ? 'body' : 'handler'}`,
          message:
            `action "${site.name}" on "${site.object}" runs its handler as the system, and the handler names ` +
            `'${flsKey}', which permission set "${setName}" hides: the handler reads the field for a holder of ` +
            `"${setName}", who is answered whatever it returns`,
          hint:
            `Take the name out of the handler if it has no need of '${flsKey}', or name a capability "${setName}" ` +
            `does not hold in the action's requiredPermissions. If neither fits, check that the handler returns ` +
            `nothing of the field to a caller who may not read it, then give the reason on the action: ` +
            `handlerReads: { ${field}: '<reason>' }`,
        });
      }
    }
  });
}
