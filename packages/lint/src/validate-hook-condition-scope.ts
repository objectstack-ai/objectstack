// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33529] A hook `condition` that reads a name the condition gate does not
 * bind on the hook's events.
 *
 * The gate (`wrapDeclarativeHook`, `@objectstack/objectql`) evaluates the
 * condition over exactly two bindings, built by `ruleScope`: `record` (the
 * record as written) and `previous` (its prior state). On an insert event,
 * and on a recycle-bin restore's (#45882),
 * `previous` is bound to `null` (`pickPreviousPayload`). Since #4775 a
 * condition that cannot evaluate ABORTS the operation it gates
 * (`HookConditionError`). Measured at the gate (stub engine, a declared
 * object, a session user present):
 *
 *   - `current_user.id == 'u1'`, `user.id`, `ctx.user.id`, `vars.x` → rejected,
 *     `Unknown variable: <root>`, on every event: the acting user is not
 *     bound there, under any of ADR-0068's spellings;
 *   - `previous.status == 'x'`, `!=`, `in [...]`, `previous['status']` on
 *     `beforeInsert` / `afterInsert` → rejected, `No such key: status`;
 *   - not faulting on an insert: `previous == null || …`, `previous != null
 *     && …` with the guard on EITHER side (cel-js absorbs an error in `&&` /
 *     `||` when the other side decides), the ternary's guarded branch,
 *     `has(previous.status)` (false), `previous.?status`, `previous[?'status']`;
 *   - still faulting on an insert: `previous.status != null && …` — the
 *     guard reads through the null itself.
 *
 * `os validate` and the publish door answered nothing for either, so the
 * author heard it from the first refused write. This pass moves both
 * refusals to authoring, one rule at every door: the `hook` write at the
 * publish gate runs the expression walk this sits beside, and `os build` /
 * `os validate` / `os lint` run the same registry entry.
 *
 * ## What is judged
 *
 *  1. **An unbound root**, on every hook with a condition: a root in
 *     `SCOPE_ROOTS` (the platform's "never faults" baseline, which is what
 *     the shared validator lets pass) other than `record` / `previous`. A
 *     name a comprehension macro or `cel.bind` binds is not a root inside the
 *     part it is bound in. A bare name outside `SCOPE_ROOTS` is the walk's
 *     bare-reference check's, which already refuses it.
 *  2. **An unguarded `previous` read on an insert event**: a hook whose
 *     events include `beforeInsert` / `afterInsert` / `beforeRestore` /
 *     `afterRestore` and no read event (there
 *     the read-event pass, `validate-hook-read-event-reads.ts`, refuses every
 *     `previous` read already), each `previous.<f>` / `previous[<k>]` read
 *     not under a guard that proves `previous` non-null: `previous != null`,
 *     `has(previous.…)`, or `previous == null` on the false side, through
 *     `&&` / `||` (either operand) and `?:` (its branches).
 *
 * A `previous.<f>` read that is a direct operand of an ordering, arithmetic
 * or unary-minus operator is the null guard's when the null guard reports
 * it: its finding names the `previous != null && previous.<f> != null` guard
 * an insert needs, so the read gets one finding. [#41996] When it does not
 * (a `required` or defaulted column, a column the null guard has no index
 * for on `object: '*'` or an object the stack does not declare, a stamped
 * column it leaves out), the read faults on the insert all the same
 * (`No such key`), so this pass judges it: the caller hands over the
 * operands the null guard reported (`nullGuardReported`), and an ordering
 * operand outside that set is refused here.
 *
 * A source that does not parse is left to the syntax check.
 */

import { parseCelToAst, SCOPE_ROOTS } from '@objectstack/formula';

import { recordsOf } from './object-graph.js';
import type { ExprIssue } from './validate-expressions.js';
import { READ_HOOK_EVENTS } from './validate-hook-read-event-reads.js';

type AnyRec = Record<string, unknown>;
type Node = { op: string; args?: unknown };

/** The two names the hook condition gate binds (`ruleScope`, `@objectstack/objectql`). */
const HOOK_CONDITION_BOUND_ROOTS: ReadonlySet<string> = new Set(['record', 'previous']);

/** The baseline roots the shared validator lets pass and the hook condition gate does not bind. */
export const HOOK_CONDITION_UNBOUND_ROOTS: ReadonlySet<string> = new Set(
  SCOPE_ROOTS.filter((root) => !HOOK_CONDITION_BOUND_ROOTS.has(root)),
);

/** ADR-0068 D1's spellings of the acting user (and the `os` namespace that carries `os.user`). */
const USER_ROOTS: ReadonlySet<string> = new Set(['current_user', 'user', 'ctx', 'os']);

/** The hook events on which the gate binds `previous` to `null` (`isInsertEvent`, `@objectstack/objectql`). */
export const INSERT_HOOK_EVENTS: ReadonlySet<string> = new Set(['beforeInsert', 'afterInsert', 'beforeRestore', 'afterRestore']);

/**
 * The operators the null guard judges a `previous.<f>` operand of (ordering,
 * arithmetic, unary minus: `FAULTING_BINARY_OPS` in `validate-null-guards.ts`):
 * its finding names the `previous != null && …` guard an insert needs, so a
 * read there is left to it rather than refused twice.
 */
const NULL_GUARD_OPERATORS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '+', '-', '*', '/', '%', '-_']);

/** cel-js's comprehension macros: the receiver calls that bind their first argument in the rest. */
const COMPREHENSION_MACROS: ReadonlySet<string> = new Set(['all', 'exists', 'exists_one', 'map', 'filter']);

function isNode(v: unknown): v is Node {
  return !!v && typeof v === 'object' && typeof (v as Node).op === 'string';
}

function idName(node: unknown): string | undefined {
  return isNode(node) && node.op === 'id' && typeof node.args === 'string' ? node.args : undefined;
}

function isNullLiteral(node: unknown): boolean {
  return isNode(node) && node.op === 'value' && node.args === null;
}

/** Children of a node, whatever its arg shape (strings — member and call names — are not nodes). */
function childNodes(node: Node): Node[] {
  const args = node.args;
  if (isNode(args)) return [args];
  if (!Array.isArray(args)) return [];
  const out: Node[] = [];
  for (const a of args) {
    if (isNode(a)) out.push(a);
    else if (Array.isArray(a)) for (const b of a) if (isNode(b)) out.push(b);
  }
  return out;
}

function callName(node: Node): string | undefined {
  return node.op === 'call' && Array.isArray(node.args) && typeof node.args[0] === 'string' ? node.args[0] : undefined;
}

function callArgs(node: Node): unknown[] {
  return Array.isArray(node.args) && Array.isArray(node.args[1]) ? (node.args[1] as unknown[]) : [];
}

/**
 * A comprehension macro (`list.exists(x, …)`) or `cel.bind(x, init, …)`: the
 * name it binds, the parts evaluated outside the binding, and the parts the
 * name is bound in. `undefined` for any other node.
 */
function bindingScope(node: Node): { name: string; outside: unknown[]; inside: unknown[] } | undefined {
  if (node.op !== 'rcall' || !Array.isArray(node.args)) return undefined;
  const [name, receiver, list] = node.args as [unknown, unknown, unknown];
  if (typeof name !== 'string' || !Array.isArray(list)) return undefined;
  const bound = idName(list[0]);
  if (!bound) return undefined;
  if (COMPREHENSION_MACROS.has(name) && list.length >= 2) return { name: bound, outside: [receiver], inside: list.slice(1) };
  if (name === 'bind' && idName(receiver) === 'cel' && list.length === 3) {
    return { name: bound, outside: [list[1]], inside: [list[2]] };
  }
  return undefined;
}

/** The unbound roots `ast` reads, in first-read order. */
function unboundRootsOf(ast: Node): string[] {
  const found: string[] = [];
  const visit = (node: unknown, shadowed: ReadonlySet<string>): void => {
    if (!isNode(node)) return;
    const name = idName(node);
    if (name !== undefined) {
      if (HOOK_CONDITION_UNBOUND_ROOTS.has(name) && !shadowed.has(name) && !found.includes(name)) found.push(name);
      return;
    }
    const binding = bindingScope(node);
    if (binding) {
      for (const part of binding.outside) visit(part, shadowed);
      const inner = new Set([...shadowed, binding.name]);
      for (const part of binding.inside) visit(part, inner);
      return;
    }
    for (const child of childNodes(node)) visit(child, shadowed);
  };
  visit(ast, new Set());
  return found;
}

/** Is `node` rooted at the bare `previous` (`previous`, `previous.a.b`, `previous['a']`)? */
function rootedAtPrevious(node: unknown): boolean {
  if (!isNode(node)) return false;
  if (node.op === 'id') return node.args === 'previous';
  if (['.', '.?', '[]', '[?]'].includes(node.op) && Array.isArray(node.args)) return rootedAtPrevious(node.args[0]);
  return false;
}

/** `node` evaluating TRUE proves `previous` non-null. */
function provesWhenTrue(node: unknown): boolean {
  if (!isNode(node)) return false;
  switch (node.op) {
    case '!=': {
      const [l, r] = (node.args as [unknown, unknown]) ?? [];
      return (idName(l) === 'previous' && isNullLiteral(r)) || (idName(r) === 'previous' && isNullLiteral(l));
    }
    case '&&': {
      const [l, r] = node.args as [unknown, unknown];
      return provesWhenTrue(l) || provesWhenTrue(r);
    }
    case '||': {
      const [l, r] = node.args as [unknown, unknown];
      return provesWhenTrue(l) && provesWhenTrue(r);
    }
    case '!_':
      return provesWhenFalse(node.args);
    case 'call':
      // `has(previous.<f>)` is false on a null `previous`, so a true one proves it a row.
      return callName(node) === 'has' && callArgs(node).some((a) => rootedAtPrevious(a) && idName(a) !== 'previous');
    default:
      return false;
  }
}

/** `node` evaluating FALSE proves `previous` non-null. */
function provesWhenFalse(node: unknown): boolean {
  if (!isNode(node)) return false;
  switch (node.op) {
    case '==': {
      const [l, r] = (node.args as [unknown, unknown]) ?? [];
      return (idName(l) === 'previous' && isNullLiteral(r)) || (idName(r) === 'previous' && isNullLiteral(l));
    }
    case '||': {
      const [l, r] = node.args as [unknown, unknown];
      return provesWhenFalse(l) || provesWhenFalse(r);
    }
    case '&&': {
      const [l, r] = node.args as [unknown, unknown];
      return provesWhenFalse(l) && provesWhenFalse(r);
    }
    case '!_':
      return provesWhenTrue(node.args);
    default:
      return false;
  }
}

/** The member a `previous.<f>` / `previous[<k>]` node reads, or `undefined` for any other node. */
function previousMemberRead(node: Node): string | undefined {
  if (!Array.isArray(node.args) || idName(node.args[0]) !== 'previous') return undefined;
  const key = node.args[1];
  if (node.op === '.') return typeof key === 'string' ? `previous.${key}` : undefined;
  if (node.op === '[]') {
    return isNode(key) && key.op === 'value' && typeof key.args === 'string' ? `previous.${key.args}` : 'previous[…]';
  }
  return undefined;
}

/**
 * Each `previous` member read in `ast` that faults when `previous` is null:
 * one not under a guard proving it a row, not inside `has()`, not optional
 * (`.?`, `[?]`), and not where a macro or `cel.bind` rebinds `previous`.
 * `operands` are those that are a direct operand of a {@link NULL_GUARD_OPERATORS}
 * operator (and nowhere else), `reads` every other.
 */
function unguardedPreviousReads(ast: Node, presumedRow: boolean): { reads: string[]; operands: string[] } {
  const found: string[] = [];
  const operands: string[] = [];
  const visit = (node: unknown, guarded: boolean): void => {
    if (!isNode(node)) return;
    switch (node.op) {
      case '&&': {
        const [l, r] = node.args as [unknown, unknown];
        // A false operand decides `&&` whatever the other one does, a fault included.
        const g = guarded || provesWhenTrue(l) || provesWhenTrue(r);
        visit(l, g);
        visit(r, g);
        return;
      }
      case '||': {
        const [l, r] = node.args as [unknown, unknown];
        const g = guarded || provesWhenFalse(l) || provesWhenFalse(r);
        visit(l, g);
        visit(r, g);
        return;
      }
      case '?:': {
        const [c, t, f] = node.args as [unknown, unknown, unknown];
        visit(c, guarded);
        visit(t, guarded || provesWhenTrue(c));
        visit(f, guarded || provesWhenFalse(c));
        return;
      }
      default:
        break;
    }
    if (callName(node) === 'has') return;
    const binding = bindingScope(node);
    if (binding) {
      for (const part of binding.outside) visit(part, guarded);
      // Inside a binding of `previous` the name is the element, not the prior row.
      for (const part of binding.inside) visit(part, guarded || binding.name === 'previous');
      return;
    }
    const read = previousMemberRead(node);
    if (read !== undefined) {
      if (!guarded && !found.includes(read)) found.push(read);
      return;
    }
    if (NULL_GUARD_OPERATORS.has(node.op)) {
      // An operand of these is the null guard's (`validate-null-guards.ts`) when
      // it reports it, one finding per read: set aside here, and judged by the
      // caller against what the null guard reported.
      for (const child of childNodes(node)) {
        const operand = previousMemberRead(child);
        if (operand === undefined) visit(child, guarded);
        else if (!guarded && !operands.includes(operand)) operands.push(operand);
      }
      return;
    }
    for (const child of childNodes(node)) visit(child, guarded);
  };
  visit(ast, presumedRow);
  return { reads: found, operands: operands.filter((o) => !found.includes(o)) };
}

/**
 * [#41996] The `previous` reads in `source` that fault on an insert, where
 * `previous` is null, and that no other pass refuses: every unguarded read,
 * an ordering, arithmetic or unary-minus operand included unless the null
 * guard reported it (`nullGuardReported`, the operands its findings name), in
 * first-read order. `presumedRow`: the predicate runs only where `previous`
 * is already proven a row (a `conditional` branch its `when` gates). Empty
 * for a source that does not parse (the syntax check's).
 */
export function insertFaultingPreviousReads(
  source: string,
  opts: { nullGuardReported?: ReadonlySet<string>; presumedRow?: boolean } = {},
): string[] {
  const ast = parseCelToAst(source) as Node | null;
  if (!isNode(ast)) return [];
  const { reads, operands } = unguardedPreviousReads(ast, opts.presumedRow ?? false);
  const reported = opts.nullGuardReported ?? new Set<string>();
  return [...reads, ...operands.filter((o) => !reported.has(o))];
}

/**
 * [#42000] Does a `conditional` rule's `when` (`whenSource`) prove `previous`
 * a row on its `branch`? `then` runs where it held, `otherwise` where it did not.
 */
export function previousProvenRowOn(whenSource: string | undefined, branch: 'then' | 'otherwise'): boolean {
  if (!whenSource) return false;
  const ast = parseCelToAst(whenSource) as Node | null;
  if (!isNode(ast)) return false;
  return branch === 'then' ? provesWhenTrue(ast) : provesWhenFalse(ast);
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

const ticked = (names: readonly string[], joiner: string): string => names.map((n) => `\`${n}\``).join(joiner);

function unboundRootMessage(roots: readonly string[]): string {
  const userRoots = roots.filter((r) => USER_ROOTS.has(r));
  const remedy = userRoots.length > 0
    ? `The acting user is not bound in a hook condition under any spelling: drop the condition and decide inside ` +
      `the hook body, which reads the user as \`ctx.user\` (\`undefined\` on a system write), or gate on a column ` +
      `the record carries (\`record.owner_id\`).`
    : 'Rewrite the condition over `record` and `previous`, or drop it and decide inside the hook body.';
  return (
    `the condition reads ${ticked(roots, ', ')}, but a hook condition binds only \`record\` (the record as ` +
    `written) and \`previous\` (its prior state): any other root is an unknown variable there, so the ` +
    `condition faults with \`Unknown variable: ${roots[0]}\` and the operation it gates is aborted at run time. ` +
    remedy
  );
}

/**
 * [#47965] A `previous` read that answers `<default>` on an insert, where
 * `previous` is null, and on a row with the field empty. `.orValue()` alone
 * answers for the first only, and the null guard refuses it in an ordering.
 */
export function previousReadWithDefault(read: string): string {
  return `coalesce(${read.replace(/^previous\./, 'previous.?').replace(/^previous\[/, 'previous[?')}.orValue(null), <default>)`;
}

function insertPreviousMessage(reads: readonly string[], insertEvents: readonly string[], otherEvents: readonly string[]): string {
  const first = reads[0]!;
  const inserts = insertEvents.some((e) => e.endsWith('Insert'));
  const restores = insertEvents.some((e) => e.endsWith('Restore'));
  // What the event does with the record, and the sentence's article for it.
  const verb = inserts && restores ? 'insert or restore' : restores ? 'restore' : 'insert';
  const a = verb === 'restore' ? 'a' : 'an';
  const remedy = otherEvents.length > 0
    ? `Guard it so the ${verb} leg never reads it: \`previous != null && ${first} …\` (false on ${a} ${verb}), ` +
      `\`previous == null || …\` (true on ${a} ${verb}), or read it with a default ` +
      `(\`${previousReadWithDefault(first)}\`). ` +
      `\`${first} != null\` is not a guard there: it reads through the null too.`
    : `On ${ticked(insertEvents, ' and ')} alone \`previous\` is always null, so the read can never hold: test ` +
      '`record` alone, or move the transition test to a hook on `beforeUpdate` / `afterUpdate`.';
  return (
    `the condition reads ${ticked(reads, ', ')}, but the hook runs on ${ticked(insertEvents, ' and ')}, ${a} ` +
    `${verb} event, where \`previous\` is null: the read faults with \`No such key\` and aborts the ${verb} at ` +
    `run time. ${remedy}`
  );
}

/**
 * The findings for every hook in `stack.hooks` whose `condition` reads a root
 * the gate does not bind, or reads `previous` unguarded on an insert event.
 * Each is an ERROR; one finding per kind per hook.
 */
export function hookConditionScopeIssues(
  stack: AnyRec,
  // [#41996] The `previous.<f>` operands the null guard reported on the
  // condition of the hook at this position in `recordsOf(stack.hooks)` (any of
  // its targets): an ordering operand among them is its.
  nullGuardReported: (index: number) => ReadonlySet<string> | undefined = () => undefined,
): ExprIssue[] {
  const issues: ExprIssue[] = [];
  const listed = Array.isArray(stack.hooks);
  recordsOf(stack.hooks).forEach((hook, index) => {
    const source = conditionSource(hook.condition);
    if (source === undefined) return;
    const ast = parseCelToAst(source) as Node | null;
    if (!isNode(ast)) return;

    const targets = targetsOf(hook);
    const hookName = typeof hook.name === 'string' ? hook.name : '?';
    const site = {
      where: `hook '${hookName}'${targets.length === 1 ? ` (${targets[0]})` : ''} condition`,
      source,
      severity: 'error' as const,
      ...(listed ? { path: `hooks[${index}].condition` } : {}),
    };

    const roots = unboundRootsOf(ast);
    if (roots.length > 0) issues.push({ ...site, message: unboundRootMessage(roots) });

    const events = Array.isArray(hook.events) ? hook.events.filter((e): e is string => typeof e === 'string') : [];
    const insertEvents = events.filter((e) => INSERT_HOOK_EVENTS.has(e));
    if (insertEvents.length === 0 || events.some((e) => READ_HOOK_EVENTS.has(e))) return;
    const reads = insertFaultingPreviousReads(source, { nullGuardReported: nullGuardReported(index) });
    if (reads.length === 0) return;
    const otherEvents = events.filter((e) => !INSERT_HOOK_EVENTS.has(e));
    issues.push({ ...site, message: insertPreviousMessage(reads, insertEvents, otherEvents) });
  });
  return issues;
}
