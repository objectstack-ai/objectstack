// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` that reads the record on a READ event.
 *
 * `beforeFind` / `afterFind` fire on a read, which carries no record: the
 * engine dispatches them with the read's request as `ctx.input` and no prior
 * row, so the declarative condition gate (`wrapDeclarativeHook`,
 * `@objectstack/objectql`) evaluates it with no row under `record` and no
 * `previous` bound. Measured at the gate on both events:
 *
 *   - `record.status == 'x'`   → rejected, `No such key: status`;
 *   - `previous.status == 'x'` → rejected, `Unknown variable: previous`;
 *   - `status == 'x'`          → rejected, `Unknown variable: status`;
 *   - `has(record.status)`     → `false`, so the hook silently never runs.
 *
 * Since #4775 (option B) a condition that cannot evaluate fails loud, so each
 * read rejects the read it gates — at run time, while `os validate` and the
 * publish door answered nothing for the `record.` and `previous.` spellings.
 * This pass moves that refusal to authoring: a hook whose events include a
 * read event, and whose condition reads `record`, `previous` or a bare name
 * the hook's object declares as a field, is refused, naming the hook, the read
 * event and each read. One rule at every door: the `hook` write at the publish
 * gate runs the hook `condition` walk this sits beside, and `os build` /
 * `os validate` / `os lint` run the same registry entry.
 *
 * A bare name is already refused by the record-scoped walk, whose
 * prescription is the `record.` spelling — which this pass refuses on a read
 * event; so the read-event finding names it too, and says what is readable
 * there, in the same round.
 *
 * A source that does not parse is left to the syntax check (one broken
 * expression, one finding).
 */

import { analyzeRelationshipTraversals, collectCelRootIdentifiers } from '@objectstack/formula';

import { recordsOf } from './object-graph.js';
import type { ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

/** The hook events that fire on a read and carry no record (`HookEvent`, `@objectstack/spec/data`). */
export const READ_HOOK_EVENTS: ReadonlySet<string> = new Set(['beforeFind', 'afterFind']);

/** The record-scoped roots a hook condition binds on a write event and not on a read one. */
const RECORD_SCOPED_ROOTS = ['record', 'previous'] as const;

function conditionSource(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw.trim() ? raw : undefined;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const { dialect, source } = raw as { dialect?: unknown; source?: unknown };
    if ((dialect === undefined || dialect === 'cel') && typeof source === 'string' && source.trim()) return source;
  }
  return undefined;
}

function targetsOf(hook: AnyRec): string[] {
  if (typeof hook.object === 'string') return hook.object === '*' ? [] : [hook.object];
  if (Array.isArray(hook.object)) return hook.object.filter((o): o is string => typeof o === 'string' && o !== '*');
  return [];
}

/** Each record-scoped read in `source`, spelled as written at the root: `record.status`, `previous`, `status`. */
function recordScopedReads(source: string, declaredFields: ReadonlySet<string>): string[] {
  const roots = collectCelRootIdentifiers(source);
  if (!roots.ok) return [];
  const reads: string[] = [];
  for (const root of RECORD_SCOPED_ROOTS) {
    if (!roots.roots.includes(root)) continue;
    const analysis = analyzeRelationshipTraversals(source, root);
    const members = analysis ? [...new Set([...analysis.bareFields, ...analysis.traversals.keys()])] : [];
    if (members.length === 0) reads.push(root);
    for (const member of members) reads.push(`${root}.${member}`);
  }
  for (const root of roots.roots) {
    if (declaredFields.has(root)) reads.push(root);
  }
  return reads;
}

/**
 * The findings for every hook in `stack.hooks` whose events include a read
 * event and whose `condition` reads the record. Each is an ERROR.
 *
 * `fieldIndex` is the walk's object → declared field names index; it decides
 * which bare names are field reads.
 */
export function hookReadEventConditionIssues(stack: AnyRec, fieldIndex: ReadonlyMap<string, readonly string[]>): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const listed = Array.isArray(stack.hooks);
  recordsOf(stack.hooks).forEach((hook, index) => {
    const events = Array.isArray(hook.events) ? hook.events.filter((e): e is string => typeof e === 'string') : [];
    const readEvents = events.filter((e) => READ_HOOK_EVENTS.has(e));
    if (readEvents.length === 0) return;
    const source = conditionSource(hook.condition);
    if (source === undefined) return;
    const targets = targetsOf(hook);
    const declaredFields = new Set(targets.flatMap((t) => fieldIndex.get(t) ?? []));
    const reads = recordScopedReads(source, declaredFields);
    if (reads.length === 0) return;

    const hookName = typeof hook.name === 'string' ? hook.name : '?';
    const where = `hook '${hookName}'${targets.length === 1 ? ` (${targets[0]})` : ''} condition`;
    const eventList = readEvents.map((e) => `\`${e}\``).join(' and ');
    const readList = reads.map((r) => `\`${r}\``).join(', ');
    const writeEvents = events.filter((e) => !READ_HOOK_EVENTS.has(e));
    const remedy = writeEvents.length > 0
      ? `Move ${eventList} into a hook of its own with no record condition, and keep this condition on ` +
        `${writeEvents.map((e) => `\`${e}\``).join(', ')}; or drop the condition and decide inside the hook body.`
      : 'Drop the condition and decide inside the hook body, which reads the request (`ctx.input`) and the ' +
        'reader (`ctx.user`), or move the record test to a hook on a write event.';
    issues.push({
      where,
      source,
      severity: 'error',
      ...(listed ? { path: `hooks[${index}].condition` } : {}),
      message:
        `the condition reads ${readList}, but the hook runs on ${eventList}, a read event, which carries no record: ` +
        'a read event binds no row as `record` and no `previous`, so a condition there can read no record field — ' +
        'such a read rejects the read it gates at run time, and a `has()` test of it is always false. ' +
        remedy,
    });
  });
  return issues;
}
