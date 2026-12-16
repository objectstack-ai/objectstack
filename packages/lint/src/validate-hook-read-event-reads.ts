// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` that reads the record on a READ event.
 *
 * `beforeFind` / `afterFind` fire on a read, which carries no row: the engine
 * dispatches them with the read's request (`{ ast, options }`) as `ctx.input`
 * and no prior row, and the declarative condition gate (`wrapDeclarativeHook`,
 * `@objectstack/objectql`) binds that request as `record` and leaves
 * `previous` unbound. Measured at the gate on both events, through `find` and
 * `findOne`, on a named target and on `object: '*'`:
 *
 *   - `record.status == 'x'`   → rejected, `No such key: status`;
 *   - `previous.status == 'x'` → rejected, `Unknown variable: previous`;
 *   - `status == 'x'`          → rejected, `Unknown variable: status`;
 *   - `has(record.status)`     → `false`, so the hook silently never runs;
 *   - `record.options.limit == 5`, `has(record.options.limit)`,
 *     `record.ast.object == 'x'` → evaluate against the request.
 *
 * Since #4775 (option B) a condition that cannot evaluate fails loud, so a
 * record-field read rejects the read it gates — at run time, while
 * `os validate` and the publish door answered nothing for the `record.` and
 * `previous.` spellings. This pass moves that refusal to authoring: a hook
 * whose events include a read event, and whose condition reads `previous`
 * (any read) or a member of `record` other than the request's own `ast` and
 * `options`, is refused, naming the hook, the read event and each read. The
 * request reads ({@link REQUEST_MEMBERS}) are left to the walk's existing
 * field-existence check, which on a hook whose every event is a read event
 * passes them on any target ({@link readEventRecordSchema}). One rule at every door: the `hook` write at the
 * publish gate runs the hook `condition` walk this sits beside, and
 * `os build` / `os validate` / `os lint` run the same registry entry.
 *
 * A bare name is refused by the record-scoped walk's bare-reference check,
 * whose prescription — the `record.` spelling — is wrong on a read event for
 * any name but a request member; on such a hook the walk words that finding
 * with {@link readEventBareReferenceMessage} instead. On a hook whose every
 * event is a read event the walk's null-guard check does not run
 * ({@link hookRunsOnReadEventsOnly}). So each read earns one finding, and no
 * finding prescribes a read this pass refuses.
 *
 * A source that does not parse is left to the syntax check (one broken
 * expression, one finding).
 */

import { analyzeRelationshipTraversals, collectCelRootIdentifiers } from '@objectstack/formula';

import { recordsOf } from './object-graph.js';
import type { ExprIssue } from './validate-expressions.js';

type AnyRec = Record<string, unknown>;

/** The hook events that fire on a read and carry no row (`HookEvent`, `@objectstack/spec/data`). */
export const READ_HOOK_EVENTS: ReadonlySet<string> = new Set(['beforeFind', 'afterFind']);

/** The members of `record` a read event binds: the request the engine dispatches (`{ ast, options }`). */
const REQUEST_MEMBERS: ReadonlySet<string> = new Set(['ast', 'options']);

/** The string events of a hook's `events`, the read ones first split out. */
function eventsOf(rawEvents: unknown): { readEvents: string[]; writeEvents: string[] } {
  const events = Array.isArray(rawEvents) ? rawEvents.filter((e): e is string => typeof e === 'string') : [];
  return {
    readEvents: events.filter((e) => READ_HOOK_EVENTS.has(e)),
    writeEvents: events.filter((e) => !READ_HOOK_EVENTS.has(e)),
  };
}

/** Does this hook's `events` include a read event? */
export function hookHasReadEvent(rawEvents: unknown): boolean {
  return eventsOf(rawEvents).readEvents.length > 0;
}

/**
 * Does this hook run on read events alone? There this pass refuses every
 * record-field read, so the walk's null-guard check, whose fix keeps the read
 * (`Guard it with '!= null'`), does not run: one finding per read, and none
 * that prescribes a read this pass refuses. A hook that also lists a write
 * event keeps it, since there both fixes can be followed.
 */
export function hookRunsOnReadEventsOnly(rawEvents: unknown): boolean {
  const { readEvents, writeEvents } = eventsOf(rawEvents);
  return readEvents.length > 0 && writeEvents.length === 0;
}

/** The object schema a hook `condition`'s `record` reads are judged against: the shared validator's hint fields. */
export interface RecordReadSchema {
  readonly fields: readonly string[] | undefined;
  readonly fieldTypes: Readonly<Record<string, string>> | undefined;
  readonly multiValueFields: readonly string[] | undefined;
}

/**
 * [#41007] The schema a hook `condition` is judged against, given the hook's
 * `events` (absent off a hook). On a hook whose every event is a read event
 * `record` is the read's request, so `record.ast…` and `record.options…`
 * ({@link REQUEST_MEMBERS}) evaluate on any target: each is added to the
 * declared fields, so the field-existence check passes it as it does on
 * `object: '*'`, and dropped from the typed and list-valued fields, since a
 * column of that name is not what the gate reads there. Every other read is
 * still judged, and refused by {@link hookReadEventConditionIssues}. A hook
 * that also lists a write event keeps the object's schema: on that event
 * `record.options` reads the row, where an undeclared column faults.
 * Otherwise `schema` is returned as it was.
 */
export function readEventRecordSchema(rawEvents: readonly string[] | undefined, schema: RecordReadSchema): RecordReadSchema {
  if (!schema.fields || !hookRunsOnReadEventsOnly(rawEvents)) return schema;
  const notRequest = (name: string) => !REQUEST_MEMBERS.has(name);
  return {
    fields: [...new Set([...schema.fields, ...REQUEST_MEMBERS])],
    fieldTypes: schema.fieldTypes && Object.fromEntries(Object.entries(schema.fieldTypes).filter(([name]) => notRequest(name))),
    multiValueFields: schema.multiValueFields?.filter(notRequest),
  };
}

const ticked = (names: readonly string[], joiner: string): string => names.map((e) => `\`${e}\``).join(joiner);

const WHAT_A_READ_EVENT_BINDS =
  'there `record` is the read\'s request, of which only `record.ast` and `record.options` are readable, and ' +
  '`previous` is unbound';

function remedyFor(readEvents: readonly string[], writeEvents: readonly string[], keepOnWrite: string): string {
  return writeEvents.length > 0
    ? `Move ${ticked(readEvents, ' and ')} into a hook of its own with no record condition, and ${keepOnWrite} on ` +
      `${ticked(writeEvents, ', ')}; or drop the condition and decide inside the hook body.`
    : 'Drop the condition and decide inside the hook body, which reads the request (`ctx.input`) and the ' +
      'reader (`ctx.user`), or move the record test to a hook on a write event.';
}

/**
 * The bare-reference finding's message on a hook whose events include a read
 * event. For a field name the `record.<name>` rewrite the generic message
 * prescribes faults there too, so this one names the read event and the fix
 * that holds on it. For a member of the request ({@link REQUEST_MEMBERS}) the
 * `record.<name>` rewrite is the working fix, and this one prescribes it. It
 * opens as the generic one does, so a reader keyed on that clause still finds
 * it.
 */
export function readEventBareReferenceMessage(name: string, rawEvents: unknown): string {
  const { readEvents, writeEvents } = eventsOf(rawEvents);
  const opening =
    `bare reference \`${name}\` — the hook runs on ${ticked(readEvents, ' and ')}, a read event: a bare name is ` +
    `an unknown variable, so the condition faults with \`Unknown variable: ${name}\``;
  if (REQUEST_MEMBERS.has(name)) {
    return (
      `${opening}. There \`record\` is the read's request, so write \`record.${name}\`, which reads the ` +
      `request's \`${name}\` on ${ticked(readEvents, ' and ')}` +
      (writeEvents.length > 0 ? ` and the row's \`${name}\` field on ${ticked(writeEvents, ', ')}.` : '.')
    );
  }
  return (
    `${opening}, and the \`record.${name}\` spelling faults there too, since a read event carries no row: ` +
    `${WHAT_A_READ_EVENT_BINDS}. ` +
    remedyFor(readEvents, writeEvents, `write \`record.${name}\``)
  );
}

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

/**
 * Each read in `source` a read event does not bind, spelled as written at the
 * root: `record.status`, `previous.status`, `previous`. A read of the request
 * (`record.ast…`, `record.options…`, a bare `record`) is not one.
 */
function unboundRecordReads(source: string): string[] {
  const roots = collectCelRootIdentifiers(source);
  if (!roots.ok) return [];
  const reads: string[] = [];
  if (roots.roots.includes('record')) {
    const analysis = analyzeRelationshipTraversals(source, 'record');
    const members = analysis ? new Set([...analysis.bareFields, ...analysis.traversals.keys()]) : new Set<string>();
    for (const member of members) if (!REQUEST_MEMBERS.has(member)) reads.push(`record.${member}`);
  }
  if (roots.roots.includes('previous')) {
    const analysis = analyzeRelationshipTraversals(source, 'previous');
    const members = analysis ? [...new Set([...analysis.bareFields, ...analysis.traversals.keys()])] : [];
    if (members.length === 0) reads.push('previous');
    for (const member of members) reads.push(`previous.${member}`);
  }
  return reads;
}

/**
 * The findings for every hook in `stack.hooks` whose events include a read
 * event and whose `condition` reads a record field or `previous`. Each is an
 * ERROR.
 */
export function hookReadEventConditionIssues(stack: AnyRec): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const listed = Array.isArray(stack.hooks);
  recordsOf(stack.hooks).forEach((hook, index) => {
    const { readEvents, writeEvents } = eventsOf(hook.events);
    if (readEvents.length === 0) return;
    const source = conditionSource(hook.condition);
    if (source === undefined) return;
    const reads = unboundRecordReads(source);
    if (reads.length === 0) return;

    const targets = targetsOf(hook);
    const hookName = typeof hook.name === 'string' ? hook.name : '?';
    const where = `hook '${hookName}'${targets.length === 1 ? ` (${targets[0]})` : ''} condition`;
    issues.push({
      where,
      source,
      severity: 'error',
      ...(listed ? { path: `hooks[${index}].condition` } : {}),
      message:
        `the condition reads ${ticked(reads, ', ')}, but the hook runs on ${ticked(readEvents, ' and ')}, a read ` +
        `event, which carries no row: ${WHAT_A_READ_EVENT_BINDS}, so such a read faults and rejects the read it ` +
        'gates at run time, and a `has(record.<field>)` test is always false. ' +
        remedyFor(readEvents, writeEvents, 'keep this condition'),
    });
  });
  return issues;
}
