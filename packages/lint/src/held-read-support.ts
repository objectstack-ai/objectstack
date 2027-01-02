// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48213] The bodies that hold records (`lockRows: true` on a read), and
 * whether the database they read from can hold them.
 *
 * Not every database can. The engine refuses such a read where it would not
 * hold (`501 NOT_IMPLEMENTED`, `LockRowsRefusedError` in
 * `@objectstack/objectql`), so the body works where it was written and fails
 * where it is deployed. This module says so before the first run.
 *
 * ## Who asks
 *
 *  - The save and publish door, and the install door. They hold the engine, so
 *    they judge each read by the database of its object
 *    ({@link heldReadSupportIn}) and warn of those that will be refused
 *    ({@link heldReadFindings}).
 *  - `os validate`, `os build` and `os lint` do not know where the app will run.
 *    They say once which bodies depend on it ({@link validateHeldReads}).
 *
 * Nothing is refused over this.
 *
 * ## What is read
 *
 * The code of action, hook and job bodies, as the capability rule reads it: a
 * `find` / `findOne` on `ctx.api.object('NAME')`, or on the parameter of a
 * `ctx.api.transaction` callback, with `lockRows` spelled in its own arguments.
 * A read whose object is no literal, or whose options are built elsewhere, is
 * not found: a missed warning, never a false one. Code a plugin registers is
 * not metadata, and a flow's script step has no `ctx.api`.
 *
 * In a body that calls `ctx.api.transaction`, every held read counts as made
 * inside it.
 */

import { platformProvisionsStorage } from '@objectstack/spec/data';

import { recordsOf } from './object-graph.js';
import { subjectCollection } from './subject-reads.js';
import {
  ASKS_TO_HOLD,
  closeParen,
  maskBodySource,
  memberLeafSites,
  memberReceivers,
  objectLeafSites,
} from './validate-action-body-capabilities.js';
import { collectActionBodies } from './validate-action-body-writes.js';

/** A body holds records, and the database here refuses to. */
export const HELD_READ_UNSUPPORTED = 'held-read-unsupported';
/** Bodies hold records, and where the app will run is not known. */
export const HELD_READ_NEEDS_DATABASE = 'held-read-needs-database';

/**
 * What holds the records of one object: `locks`, the database's own record
 * locks (or a whole transaction that no one else writes in); `short`, only an
 * open short transaction (ADR-0119 D4); `none`, nothing.
 */
export type HeldReadSupport = 'locks' | 'short' | 'none';

type AnyRec = Record<string, unknown>;
type HoldingBodyKind = 'action' | 'hook' | 'job';

/** One body with a held read. */
export interface HoldingBody {
  kind: HoldingBodyKind;
  name: string;
  /** Config path of the source, e.g. `hooks[0].body.source`. */
  path: string;
  /** The objects whose records it holds, each once. */
  objects: string[];
  /** It calls `ctx.api.transaction`. */
  opensTransaction: boolean;
  /** A hook that runs before the record of its save is written. */
  beforeSave: boolean;
}

export interface HeldReadFinding {
  severity: 'warning' | 'info';
  rule: string;
  where: string;
  path: string;
  message: string;
  hint: string;
}

const BEFORE_SAVE: ReadonlySet<unknown> = new Set(['beforeInsert', 'beforeUpdate', 'beforeDelete', 'beforeRestore']);

/** The callback's first parameter, at the start of the arguments of `ctx.api.transaction(`. */
const CALLBACK_PARAMETER = /^\(\s*(?:async\b\s*)?(?:function\b\s*[\w$]*\s*)?\(?\s*([A-Za-z_$][\w$]*)\s*[,)=]/;

/** The objects whose records a body holds, and whether it opens a transaction. */
function heldReadsOf(source: string): Pick<HoldingBody, 'objects' | 'opensTransaction'> {
  const nothing = { objects: [], opensTransaction: false };
  if (!/\blockRows\b/.test(source)) return nothing;
  const masked = maskBodySource(source);
  if (!ASKS_TO_HOLD.test(masked)) return nothing;
  const api = memberReceivers(masked, 'api');
  const transactions = memberLeafSites(masked, api, ['transaction']);
  const callbacks = transactions
    .map(({ open }) => CALLBACK_PARAMETER.exec(masked.slice(open))?.[1])
    .filter((name): name is string => name !== undefined && name !== 'async' && name !== 'function')
    .map((name) => String.raw`(?<![\w$.])${name.replace(/\$/g, '\\$')}(?![\w$])`);
  const objects = new Set<string>();
  for (const call of objectLeafSites(masked, [...new Set([...api, ...callbacks])], ['find', 'findOne']).calls) {
    const end = closeParen(masked, call.open);
    if (end < 0 || call.object === undefined || !ASKS_TO_HOLD.test(masked.slice(call.open, end))) continue;
    const named = /^\(\s*(['"`])([A-Za-z_]\w*)\1\s*\)$/.exec(source.slice(call.object, closeParen(masked, call.object)));
    if (named) objects.add(named[2]);
  }
  return { objects: [...objects], opensTransaction: transactions.length > 0 };
}

/** Every action, hook and job body of the stack that holds records. */
export function holdingBodies(stack: unknown): HoldingBody[] {
  if (!stack || typeof stack !== 'object') return [];
  const found: HoldingBody[] = [];
  const add = (kind: HoldingBodyKind, name: string, path: string, source: string, beforeSave = false): void => {
    const held = heldReadsOf(source);
    if (held.objects.length > 0) found.push({ kind, name, path, beforeSave, ...held });
  };
  for (const { name, path, source } of collectActionBodies(stack as AnyRec)) add('action', name, path, source);
  for (const [kind, collection] of [['hook', 'hooks'], ['job', 'jobs']] as const) {
    recordsOf(subjectCollection(stack as AnyRec, collection)).forEach((item, index) => {
      const body = item.body as AnyRec | null | undefined;
      if (body?.language !== 'js' || typeof body.source !== 'string') return;
      const name = typeof item.name === 'string' && item.name ? item.name : `#${index}`;
      const beforeSave = kind === 'hook' && Array.isArray(item.events) && item.events.some((event) => BEFORE_SAVE.has(event));
      add(kind, name, `${collection}[${index}].body.source`, body.source, beforeSave);
    });
  }
  return found;
}

/** The engine members {@link heldReadSupportIn} reads; `IDataEngine`'s and `IObjectQLEngine`'s. */
interface HoldingEngine {
  getDriverForObject?(object: string): unknown;
  canRequireTransaction?(object: string): boolean;
  getSchema?(object: string): unknown;
}

/**
 * What holds the records of an object on `engine`, read as the engine's own
 * gate reads it. `undefined`, which judges nothing: no driver answers, or the
 * object is not registered yet and `objects` declares it on a datasource of its
 * own.
 */
export function heldReadSupportIn(
  engine: unknown,
  objects: readonly unknown[] = [],
): (object: string) => HeldReadSupport | undefined {
  const host = (engine ?? {}) as HoldingEngine;
  return (object) => {
    try {
      const schema = host.getSchema?.(object) as AnyRec | undefined;
      if (schema === undefined) {
        const declared = (objects as readonly (AnyRec | null)[]).find((o) => o?.name === object)?.datasource;
        if (declared !== undefined && declared !== 'default') return undefined;
      }
      const driver = host.getDriverForObject?.(object) as { supports?: AnyRec } | undefined;
      if (!driver) return undefined;
      // No transaction reaches a federated object, or one off the default datasource, so nothing holds there.
      const covered = platformProvisionsStorage(schema) && host.canRequireTransaction?.(object) !== false;
      if (driver.supports?.lockRows === true) return covered ? 'locks' : 'none';
      return driver.supports?.lockRowsInShortTransaction === true ? 'short' : 'none';
    } catch {
      return undefined;
    }
  };
}

/** `"a"`, `"a" and "b"`, `"a", "b" and "c"`. */
function listed(names: readonly string[]): string {
  const quoted = names.map((name) => `"${name}"`);
  return quoted.length < 2 ? quoted.join('') : `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
}

const IN_ONE_STEP = 'To change a record on a condition no hold is needed: an update with the condition in `where` does it in one step.';

/** One warning for each body whose held read the database will refuse. */
export function heldReadFindings(
  bodies: readonly HoldingBody[],
  supportOf: (object: string) => HeldReadSupport | undefined,
): HeldReadFinding[] {
  const findings: HeldReadFinding[] = [];
  for (const body of bodies) {
    const warn = (message: string, hint: string): void => {
      findings.push({
        severity: 'warning',
        rule: HELD_READ_UNSUPPORTED,
        where: `${body.kind} "${body.name}" › body`,
        path: body.path,
        message,
        hint,
      });
    };
    const none = body.objects.filter((object) => supportOf(object) === 'none');
    if (none.length > 0) {
      warn(
        `body holds records of ${listed(none)} with lockRows, and the database they are stored in cannot hold records `
        + `here, so the read is refused (501 NOT_IMPLEMENTED) every time the ${body.kind} reaches it.`,
        `Keep ${none.length === 1 ? 'the object' : 'these objects'} on the default datasource of a database that can hold `
        + `records, or read without lockRows. ${IN_ONE_STEP}`,
      );
      continue;
    }
    const short = body.objects.filter((object) => supportOf(object) === 'short');
    if (short.length === 0) continue;
    if (body.beforeSave) {
      warn(
        `body holds records of ${listed(short)} with lockRows before its own record is written. On this database a save `
        + 'of one record opens no transaction that could hold them, and one the hook opens itself ends too early, so the '
        + 'read is refused (501 NOT_IMPLEMENTED), and the save with it.',
        "Move the read and the save into one ctx.api.transaction of an action, or save through an atomic batch: this hook "
        + `works in both. ${IN_ONE_STEP}`,
      );
    } else if (!body.opensTransaction) {
      warn(
        `body holds records of ${listed(short)} with lockRows outside ctx.api.transaction. This database holds records `
        + (body.kind === 'hook'
          ? 'only inside one, and a save of one record opens none, so the read is refused there (501 NOT_IMPLEMENTED).'
          : `only inside one, so the read is refused (501 NOT_IMPLEMENTED) every time the ${body.kind} reaches it.`),
        "Put the read and the writes that depend on it into one ctx.api.transaction callback, and add 'api.transaction' "
        + "to the body's capabilities.",
      );
    }
  }
  return findings;
}

/**
 * The one note of a stack whose bodies hold records: whether they can is the
 * database's to say, and it is not known here. Pure `(stack) => Finding[]`
 * (ADR-0019).
 */
export function validateHeldReads(stack: unknown): HeldReadFinding[] {
  const bodies = holdingBodies(stack);
  if (bodies.length === 0) return [];
  return [{
    severity: 'info',
    rule: HELD_READ_NEEDS_DATABASE,
    where: bodies.map(({ kind, name }) => `${kind} "${name}"`).join(', '),
    path: bodies[0].path,
    message:
      `${bodies.length === 1 ? 'This body holds' : `These ${bodies.length} bodies hold`} records with lockRows, which not every `
      + 'database can do. Where the app runs on one that cannot, the read is refused (501 NOT_IMPLEMENTED).',
    hint:
      'PostgreSQL, MySQL and SQLite hold records. Turso\'s remote transport '
      + 'holds them only inside ctx.api.transaction. Publishing or installing the app says which bodies its database refuses.',
  }];
}
