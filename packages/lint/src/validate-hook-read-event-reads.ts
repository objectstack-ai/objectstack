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
 *   - `record.ast.object == 'x'`, and any other member of the request the
 *     read set → evaluates against the request.
 *
 * Since #4775 (option B) a condition that cannot evaluate fails loud, so a
 * record-field read rejects the read it gates — at run time, while
 * `os validate` and the publish door answered nothing for the `record.` and
 * `previous.` spellings. This pass moves that refusal to authoring: a hook
 * whose events include a read event, and whose condition reads `previous`
 * (any read) or a member of `record` other than the request's own `ast` and
 * `options`, is refused, naming the hook, the read event and each read. On a
 * hook whose every event is a read event the walk's field-existence check
 * passes the request reads ({@link REQUEST_MEMBERS}) on any target
 * ({@link readEventRecordSchema}); whether each needs a guard is judged here,
 * below. One rule at every door: the `hook` write at the publish gate runs the
 * hook `condition` walk this sits beside, and `os build` / `os validate` /
 * `os lint` run the same registry entry.
 *
 * A bare name is refused by the record-scoped walk's bare-reference check,
 * whose prescription — the `record.` spelling — is wrong on a read event for
 * any name but a request member; on such a hook the walk words that finding
 * with {@link readEventBareReferenceMessage} instead. On a hook whose every
 * event is a read event the walk's null-guard check does not run
 * ({@link hookRunsOnReadEventsOnly}). So each read earns one finding, and no
 * finding prescribes a read this pass refuses.
 *
 * [#43494] The request is sparse: a member the read did not set is absent, not
 * null. So a request read is refused too unless a guard proves the member set
 * ({@link optionalRequestReadIssues}). Measured at the gate, on a read
 * that sets no limit:
 *
 *   - `record.ast.limit > 1000`, `record.ast.limit != null` → rejected,
 *     `No such key: limit`;
 *   - `has(record.ast.limit) && record.ast.limit > 1000`, either order →
 *     `false`, the read goes on;
 *   - `has(record.ast.search.query)` with no `search` → rejected, `No such
 *     key: search`: `has` tests the last step only, so each optional step
 *     needs its own;
 *   - `has(record.options.limit)` on a read made with no options (`find('x')`)
 *     → rejected, `No such key: options`: the bag is itself optional.
 *
 * A source that does not parse is left to the syntax check (one broken
 * expression, one finding).
 */

import { analyzeRelationshipTraversals, collectCelRootIdentifiers, parseCelToAst } from '@objectstack/formula';
import { QuerySchema } from '@objectstack/spec/data';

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
 * `record.<name>` rewrite is the working fix, behind a `has(...)` where a read
 * may lack the member ({@link alwaysOnRequest}), and this one prescribes it.
 * It opens as the generic one does, so a reader keyed on that clause still
 * finds it.
 */
export function readEventBareReferenceMessage(name: string, rawEvents: unknown): string {
  const { readEvents, writeEvents } = eventsOf(rawEvents);
  const opening =
    `bare reference \`${name}\` — the hook runs on ${ticked(readEvents, ' and ')}, a read event: a bare name is ` +
    `an unknown variable, so the condition faults with \`Unknown variable: ${name}\``;
  if (REQUEST_MEMBERS.has(name)) {
    const guard = alwaysOnRequest([name]) ? '' : `has(record.${name}) && `;
    return (
      `${opening}. There \`record\` is the read's request, so write \`record.${name}\`, which reads the ` +
      `request's \`${name}\` on ${ticked(readEvents, ' and ')}` +
      (writeEvents.length > 0 ? ` and the row's \`${name}\` field on ${ticked(writeEvents, ', ')}` : '') +
      (guard ? `, and test for it first, since a read may be made without it: \`${guard}…\`` : '') +
      `. An optional member read from it needs its own test: \`${guard}has(record.${name}.<member>) && …\`.`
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

/** Does the object declare the field? `undefined`: the object is unknown. */
export type FieldOracle = (object: string, field: string) => boolean | undefined;

/** The findings on the `condition` of every hook in `stack.hooks` whose events include a read event. Each is an ERROR. */
export function hookReadEventConditionIssues(stack: AnyRec, hasField: FieldOracle): ExprIssue[] {
  return [...unboundRecordReadIssues(stack), ...optionalRequestReadIssues(stack, hasField)];
}

/** Each such `condition` that reads a record field or `previous`. */
function unboundRecordReadIssues(stack: AnyRec): ExprIssue[] {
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

type Node = { op?: unknown; args?: unknown };
type Paths = ReadonlySet<string>;

const NONE: Paths = new Set();
const CEL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** cel-js's comprehension macros: the receiver calls that bind their first argument in the rest. */
const COMPREHENSION_MACROS: ReadonlySet<string> = new Set(['all', 'exists', 'exists_one', 'map', 'filter']);

let requiredQueryMembers: Paths | undefined;

/**
 * Is this request path on every read? `record.ast` is (the engine builds it),
 * and so is each member of it the query schema requires, asked of the schema
 * (`QuerySchema`) rather than listed. `record.options` is not (the engine's
 * `find` takes none), nor is anything in it. Below those nothing is: the
 * engine hands nested maps (`where`, `expand`) on as the caller wrote them.
 */
function alwaysOnRequest(path: readonly string[]): boolean {
  if (path[0] !== 'ast') return false;
  if (path.length === 1) return true;
  requiredQueryMembers ??= new Set(
    Object.entries((QuerySchema as unknown as { shape: Record<string, { safeParse(v: unknown): { success: boolean } }> }).shape)
      .filter(([, member]) => !member.safeParse(undefined).success)
      .map(([name]) => name),
  );
  return path.length === 2 && requiredQueryMembers.has(path[1]!);
}

function isNode(v: unknown): v is Node {
  return !!v && typeof v === 'object' && typeof (v as Node).op === 'string';
}

function idName(node: unknown): string | undefined {
  return isNode(node) && node.op === 'id' && typeof node.args === 'string' ? node.args : undefined;
}

function stringLiteral(node: unknown): string | undefined {
  return isNode(node) && node.op === 'value' && typeof node.args === 'string' ? node.args : undefined;
}

/** Children of a node, whatever its arg shape (strings, member and call names, are not nodes). */
function childNodes(node: Node): Node[] {
  const args = Array.isArray(node.args) ? node.args : [node.args];
  return args.flatMap((a) => (Array.isArray(a) ? a : [a])).filter(isNode);
}

/** The steps after `record` of a `record.ast.limit` / `record.ast['limit']` chain, or `undefined` for any other node. */
function requestPath(node: unknown): string[] | undefined {
  if (idName(node) === 'record') return [];
  if (!isNode(node) || !Array.isArray(node.args) || (node.op !== '.' && node.op !== '[]')) return undefined;
  const step = node.op === '.' ? node.args[1] : stringLiteral(node.args[1]);
  if (typeof step !== 'string' || !CEL_IDENTIFIER.test(step)) return undefined;
  const receiver = requestPath(node.args[0]);
  return receiver && [...receiver, step];
}

const joined = (path: readonly string[]): string => path.join('.');
const union = (a: Paths, b: Paths): Paths => new Set([...a, ...b]);
const intersection = (a: Paths, b: Paths): Paths => new Set([...a].filter((p) => b.has(p)));

/**
 * The path a presence test names: `has(record.ast.limit)`, `'limit' in
 * record.ast`, `record.ast.?limit.hasValue()`. It proves that path alone: it
 * reads the steps before it, which need a proof of their own.
 */
function presenceTested(node: Node): Paths {
  const args = Array.isArray(node.args) ? node.args : [];
  let path: string[] | undefined;
  if (node.op === 'call' && args[0] === 'has' && Array.isArray(args[1])) {
    path = requestPath(args[1][0]);
  } else if (node.op === 'in') {
    const [step, receiver] = [stringLiteral(args[0]), requestPath(args[1])];
    path = step !== undefined && receiver ? [...receiver, step] : undefined;
  } else if (node.op === 'rcall' && args[0] === 'hasValue' && isNode(args[1]) && Array.isArray(args[1].args)) {
    const optional = args[1];
    const [receiver, key] = optional.args as unknown[];
    const step = optional.op === '.?' ? key : optional.op === '[?]' ? stringLiteral(key) : undefined;
    const base = typeof step === 'string' ? requestPath(receiver) : undefined;
    path = base && [...base, step as string];
  }
  return path && path.length > 0 ? new Set([joined(path)]) : NONE;
}

/** The request paths `node` evaluating to `outcome` proves set. */
function provenWhen(node: unknown, outcome: boolean): Paths {
  if (!isNode(node)) return NONE;
  if (node.op === '!_') return provenWhen(node.args, !outcome);
  if (node.op === '&&' || node.op === '||') {
    const [l, r] = (node.args as [unknown, unknown]).map((side) => provenWhen(side, outcome)) as [Paths, Paths];
    return (node.op === '&&') === outcome ? union(l, r) : intersection(l, r);
  }
  return outcome ? presenceTested(node) : NONE;
}

/**
 * Each optional step of the request `source` reads with no guard proving it
 * set, spelled `options`, `options.limit`, in read order. A step after `.?` /
 * `[?]` faults on nothing and is not one; a name `cel.bind` or a macro binds
 * is not followed.
 */
function unguardedRequestReads(source: string): string[] {
  const found = new Set<string>();
  const judge = (path: readonly string[], proven: Paths): void => {
    if (!REQUEST_MEMBERS.has(path[0]!)) return;
    for (let depth = 1; depth <= path.length; depth++) {
      const step = path.slice(0, depth);
      if (!alwaysOnRequest(step) && !proven.has(joined(step))) found.add(joined(step));
    }
  };
  const visit = (node: unknown, proven: Paths): void => {
    if (!isNode(node)) return;
    const path = requestPath(node);
    if (path) {
      if (path.length > 0) judge(path, proven);
      return;
    }
    const args = Array.isArray(node.args) ? node.args : [];
    if (node.op === '&&' || node.op === '||') {
      // An operand that decides the operator does so whatever the other one does, a fault included.
      const [l, r] = args;
      visit(l, union(proven, provenWhen(r, node.op === '&&')));
      visit(r, union(proven, provenWhen(l, node.op === '&&')));
      return;
    }
    if (node.op === '?:') {
      const [test, whenTrue, whenFalse] = args;
      visit(test, proven);
      visit(whenTrue, union(proven, provenWhen(test, true)));
      visit(whenFalse, union(proven, provenWhen(test, false)));
      return;
    }
    if (node.op === 'call' && args[0] === 'has' && Array.isArray(args[1]) && isNode(args[1][0])) {
      // `has(a.b.c)` reads `a.b` and tests `c`.
      const tested = args[1][0];
      visit(Array.isArray(tested.args) ? tested.args[0] : undefined, proven);
      return;
    }
    if (node.op === 'rcall' && Array.isArray(args[2]) && idName(args[2][0]) === 'record') {
      const [name, receiver, list] = args as [unknown, unknown, unknown[]];
      const binds = name === 'bind' && idName(receiver) === 'cel';
      if (binds || COMPREHENSION_MACROS.has(String(name))) {
        // Inside, `record` is the bound value, not the request.
        visit(binds ? list[1] : receiver, proven);
        return;
      }
    }
    for (const child of childNodes(node)) visit(child, proven);
  };
  visit(parseCelToAst(source), NONE);
  return [...found];
}

/**
 * [#43494] Each such `condition` that reads an optional member of the request
 * unguarded, one finding per hook. On a hook that also lists a write event a
 * target without an `ast` / `options` column is refused by the walk's
 * field-existence check, and a guard would not lift that, so the read is left
 * to it.
 */
function optionalRequestReadIssues(stack: AnyRec, hasField: FieldOracle): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const listed = Array.isArray(stack.hooks);
  recordsOf(stack.hooks).forEach((hook, index) => {
    const { readEvents, writeEvents } = eventsOf(hook.events);
    if (readEvents.length === 0) return;
    const source = conditionSource(hook.condition);
    if (source === undefined) return;
    const targets = targetsOf(hook);
    const refusedAsField = (member: string) => writeEvents.length > 0 && targets.some((t) => hasField(t, member) === false);
    const paths = unguardedRequestReads(source).filter((path) => !refusedAsField(path.split('.')[0]!));
    if (paths.length === 0) return;

    const reads = paths.map((path) => `record.${path}`);
    const hookName = typeof hook.name === 'string' ? hook.name : '?';
    issues.push({
      where: `hook '${hookName}'${targets.length === 1 ? ` (${targets[0]})` : ''} condition`,
      source,
      severity: 'error',
      ...(listed ? { path: `hooks[${index}].condition` } : {}),
      message:
        `the condition reads ${ticked(reads, ', ')} without a guard, but the hook runs on ${ticked(readEvents, ' and ')}, ` +
        'a read event, where `record` is the read\'s request: a member the read did not set is absent, not null, so the ' +
        `condition faults with \`No such key: ${paths[0]!.split('.').pop()}\` and rejects the read it gates at run time, ` +
        'and a `!= null` test faults the same way. ' +
        (paths.includes('options') ? '`record.options` itself is absent on a read made with no options. ' : '') +
        `Test for it first: \`${reads.map((read) => `has(${read})`).join(' && ')} && …\`, which skips the hook on a ` +
        'read that did not set it.' +
        (writeEvents.length > 0
          ? ` On ${ticked(writeEvents, ', ')} \`record\` is the row instead: move ${ticked(readEvents, ' and ')} into a hook of its own.`
          : ''),
    });
  });
  return issues;
}
