// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may save a webhook: a person who can read everything the webhook sends.
 *
 * A webhook sends whole records, and it sends them with nobody's permissions,
 * so the question is asked of the person who saves it, once, at the save. They
 * must read every record of the object in their organization, and every field a
 * delivery carries. A webhook without an object is asked about every object it
 * would send ({@link sentObjectNames}).
 *
 * The answers are the security service's: `canReadEveryRecord` for the records
 * and `getQueryableFields` for the fields. ⛔ No rule of it is repeated here.
 * `getQueryableFields` and not `getReadableFields`, because a field the person
 * sees masked is in the second and not in the first, and a delivery carries the
 * value unmasked.
 *
 * Asked on every insert and update that leaves the row active, of the row as it
 * will be stored, once per matched row. An update is asked again after the write
 * where the row stored is not the row judged ({@link bindWebhookStoredRowCheck}). Not asked:
 *  - a save that leaves the webhook switched off, and a delete;
 *  - a system write (a seed, the boot sweep, a migration) and an in-process
 *    write that names no caller: nobody is saving it;
 *  - a delivery. A webhook already stored keeps sending, and so does one
 *    declared in code, which nobody saves.
 *
 * Fails CLOSED: with no security service, or with one that cannot answer, the
 * save is refused `503`, as the redeliver door refuses (`redeliver-entitlement.ts`).
 */

import { omitInternalFieldsFromWriteResponse, withoutOperationPrivateKeys } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { isPlatformObject, liveObjectSchema, platformRestriction } from './webhook-platform-objects.js';
import { WEBHOOK_OBJECT } from './webhook-secret.js';
import { WEBHOOK_TARGET_FIELD, undeliveredObjectReason } from './webhook-target-gate.js';

/** The part of the security service this gate asks; a service that lacks a member it needs cannot decide. */
export type WebhookSaveSecurity = Partial<Pick<ISecurityService, 'canReadEveryRecord' | 'getQueryableFields'>>;

/** Refusal to save an active webhook: the person may not (403), or it could not be decided (503). */
export class WebhookSavePermissionError extends Error {
  readonly object = WEBHOOK_OBJECT;
  readonly field = WEBHOOK_TARGET_FIELD;

  constructor(
    readonly status: 403 | 503,
    readonly code: 'PERMISSION_DENIED' | 'SERVICE_UNAVAILABLE',
    message: string,
  ) {
    super(message);
    this.name = 'WebhookSavePermissionError';
  }
}

/** `who` can save it. A platform administrator reads all records, but not a field whose permission they lack. */
function mayNot(reason: string, who: string): WebhookSavePermissionError {
  return new WebhookSavePermissionError(
    403,
    'PERMISSION_DENIED',
    `${reason} Ask ${who} to save the webhook. You can still switch it off or delete it.`,
  );
}

function undecided(): WebhookSavePermissionError {
  return new WebhookSavePermissionError(
    503,
    'SERVICE_UNAVAILABLE',
    'The webhook was not saved: whether you can read everything it sends could not be checked. Try again shortly. '
      + 'If it keeps happening, the server needs its security service. You can still save the webhook switched off.',
  );
}

interface GateEngine {
  canRequireTransaction?(objectName: string): boolean;
  getDriverForObject?(objectName: string): { supports?: { lockRows?: boolean } } | undefined;
  registerMiddleware?(fn: (op: any, next: () => Promise<void>) => Promise<void>): void;
  findOne?(objectName: string, query: Record<string, unknown>): Promise<any>;
  update?(objectName: string, data: Record<string, unknown>, options: Record<string, unknown>): Promise<unknown>;
  getSchema?(objectName: string): unknown;
  registry?: { getAllObjects?(): ReadonlyArray<{ name?: unknown }> };
  registerHook(event: string, handler: (ctx: any) => any, options?: Record<string, any>): void;
  unregisterHooksByPackage(packageId: string): number;
}

interface GateLogger {
  info?: (msg: string, meta?: Record<string, any>) => void;
  /** Where the report lands on a logger without `error`. */
  warn: (msg: string, meta?: Record<string, any>) => void;
  error?: (msg: string, error?: Error, meta?: Record<string, any>) => void;
}

/** What the save leaves the person short of, for one object. `null` = nothing. */
type Shortfall = { readonly records: true } | { readonly records: false; readonly fields: number };

/** The objects a webhook without an object sends: every registered app object. */
function sentObjectNames(engine: GateEngine): string[] {
  const objects = engine.registry?.getAllObjects?.();
  if (!Array.isArray(objects)) throw new Error('the registered objects cannot be listed');
  return [...new Set(objects.map((o) => String(o.name ?? '')))]
    .filter((name) => name !== '' && !isPlatformObject(engine, name) && undeliveredObjectReason(name) === undefined);
}

/** The fields a delivery of this object carries: the enqueuer's own projection, over the declared fields. */
function sentFieldNames(engine: GateEngine, objectName: string, schema: unknown): string[] {
  const restriction = platformRestriction(engine, objectName);
  if (restriction.whole) return [];
  const declared = Object.keys((schema as { fields?: Record<string, unknown> } | undefined)?.fields ?? {});
  const body: Record<string, unknown> = Object.fromEntries(declared.map((name) => [name, null]));
  omitInternalFieldsFromWriteResponse(schema, body);
  for (const column of restriction.columns) delete body[column];
  return Object.keys(body);
}

async function shortfallOn(
  engine: GateEngine,
  security: Required<WebhookSaveSecurity>,
  objectName: string,
  caller: ExecutionContext,
): Promise<Shortfall | null> {
  if ((await security.canReadEveryRecord(objectName, caller)) !== true) return { records: true };
  const schema = liveObjectSchema(engine, objectName);
  const whole = await security.getQueryableFields(objectName, caller);
  if (schema === undefined || !Array.isArray(whole)) throw new Error(`the fields of '${objectName}' could not be resolved`);
  const readable = new Set(whole);
  const fields = sentFieldNames(engine, objectName, schema).filter((name) => !readable.has(name)).length;
  return fields > 0 ? { records: false, fields } : null;
}

/** The value a column holds once the write lands: the payload's, else the stored one. */
function willHold(ctx: any, column: string): unknown {
  const sent = ctx.input.data[column];
  return sent === undefined ? ctx.previous?.[column] : sent;
}

/** Whether a stored or sent `active` leaves the webhook sending: anything but an explicit off. */
const isOn = (active: unknown): boolean => active !== false && active !== 0;

/** The object a row sends, read the way the enqueuer indexes the stored column: empty is every object. */
const targetOf = (objectName: unknown): string => (objectName ? String(objectName) : '*');

/**
 * The caller of the write, whole: the operation's own context, which carries the
 * grants and the delegation link that the hook session does not. ⛔ Never
 * composed from the session: it would leave the link out.
 */
function callerOf(ctx: any): ExecutionContext {
  const context = ctx?.input?.options?.context;
  if (!context || typeof context !== 'object') throw new Error('the write does not say who makes it');
  return withoutOperationPrivateKeys(context as Record<string, unknown>);
}

export const WEBHOOK_SAVE_PERMISSION_GATE_PACKAGE = 'plugin-webhooks:save-permission-gate';

/**
 * After every other `beforeInsert` / `beforeUpdate` handler, so the row judged
 * is the row stored, whatever an app's own hook changed on it.
 */
const GATE_PRIORITY = 1_000_000;

/**
 * What the gate asked about: per write, by the `scope` its `before*` and
 * `after*` contexts share, the target of each row whose question the caller
 * passed. ⛔ Not worked out again from `ctx.previous` after the write: that is
 * the row the write replaced ([#47837]), another save's change included, and
 * not the row that was judged.
 */
const passedTargets = new WeakMap<object, Map<string, string>>();

/** Ask whether the caller of the write reads everything `target` sends, and throw the refusal where not. */
async function judge(
  engine: GateEngine,
  getSecurity: () => WebhookSaveSecurity | undefined,
  logger: GateLogger | undefined,
  ctx: any,
  target: string,
): Promise<void> {
  let refusal: WebhookSavePermissionError | undefined;
  try {
    const caller = callerOf(ctx);
    const security = getSecurity();
    if (typeof security?.canReadEveryRecord !== 'function' || typeof security.getQueryableFields !== 'function') {
      throw new Error('no security service that answers canReadEveryRecord and getQueryableFields is registered');
    }
    const asked = security as Required<WebhookSaveSecurity>;
    if (target !== '*') {
      const short = await shortfallOn(engine, asked, target, caller);
      if (short?.records && liveObjectSchema(engine, target) === undefined) {
        refusal = new WebhookSavePermissionError(403, 'PERMISSION_DENIED',
          `There is no object '${target}', so a webhook on it cannot be saved switched on. Check the object's name.`);
      } else if (short?.records) {
        refusal = mayNot(`A webhook on '${target}' sends all records of it, and you cannot read all records of it.`,
          'someone who can read them all, such as a platform administrator,');
      } else if (short) {
        refusal = mayNot(`A webhook on '${target}' sends every field of its records, and you cannot read `
          + `${short.fields} of them in full.`, 'someone who holds the permissions for every field');
      }
    } else {
      let objects = 0;
      for (const name of sentObjectNames(engine)) if (await shortfallOn(engine, asked, name, caller)) objects += 1;
      if (objects > 0) {
        refusal = mayNot('A webhook without an object sends all records of every app object, and you cannot read '
          + `all records and fields of ${objects} of them. You can choose one object that you can read in full.`,
          'someone who can read all of them');
      }
    }
  } catch (err) {
    throw undecidedBecause(err, logger, target);
  }
  if (refusal) throw refusal;
}

/** The `503`, with its cause in the log and not in the answer. */
function undecidedBecause(err: unknown, logger: GateLogger | undefined, target: string | undefined): WebhookSavePermissionError {
  const message =
    '[webhook] a webhook was not saved: whether its author can read everything it sends could not be decided';
  const cause = err instanceof Error ? err : new Error(String(err));
  if (logger?.error) logger.error(message, cause, { target });
  else logger?.warn(message, { target, cause: cause.message });
  return undecided();
}

/**
 * Bind the gate to `sys_webhook` insert and update. `getSecurity` is read at
 * each save, so a security service registered after this plugin is found.
 */
export function bindWebhookSavePermissionGate(
  engine: GateEngine,
  getSecurity: () => WebhookSaveSecurity | undefined,
  logger?: GateLogger,
): void {
  if (typeof engine?.registerHook !== 'function') return;

  const handler = (update: boolean) => async (ctx: any): Promise<void> => {
    if (!ctx?.session || ctx.session.isSystem) return;
    const data = ctx?.input?.data;
    if (!data || typeof data !== 'object') return;
    // An update that found no row stores nothing.
    if (update && !ctx.previous) return;
    if (!isOn(willHold(ctx, 'active'))) return;
    const target = targetOf(willHold(ctx, WEBHOOK_TARGET_FIELD));
    await judge(engine, getSecurity, logger, ctx, target);
    const write = ctx.dispatch?.scope;
    if (!update || !write) return;
    passedTargets.set(write, (passedTargets.get(write) ?? new Map<string, string>()).set(String(ctx.input.id), target));
  };

  for (const event of ['beforeInsert', 'beforeUpdate'] as const) {
    engine.registerHook(event, handler(event === 'beforeUpdate'), {
      object: WEBHOOK_OBJECT,
      packageId: WEBHOOK_SAVE_PERMISSION_GATE_PACKAGE,
      priority: GATE_PRIORITY,
    });
  }

  logger?.info?.('[webhook] save permission gate bound (saving an active webhook asks that the person can read all it sends)');
}

const SYSTEM = { isSystem: true } as const;

/** The engines the stored-row check is bound on: a middleware cannot be taken off an engine. */
const checkedEngines = new WeakSet<object>();

/**
 * Judge the row an update STORED, inside the update's own transaction: the row
 * judged is the row stored.
 *
 * The gate above judges the row read before the write together with the change.
 * After the write no other save can change the row until this one commits, so it
 * is read again here, and the same question is asked wherever it is on and its
 * target is not the one the gate asked about. A refusal takes the update back.
 *
 * How is asked of the store, once the datasources are connected:
 *  - One that locks rows gives the update a unit of its own, a savepoint inside
 *    an open transaction (`requireTransaction: 'savepoint'`), and an update by a
 *    condition then writes only rows this hook follows.
 *  - On any other, an update by a condition cannot be followed row by row, so a
 *    person changes webhooks there by id. By a condition they can still switch
 *    them off. A refused row is switched off as well, for a store that cannot
 *    take the update back, or a caller that keeps its transaction.
 */
export function bindWebhookStoredRowCheck(
  engine: GateEngine,
  getSecurity: () => WebhookSaveSecurity | undefined,
  logger?: GateLogger,
): void {
  if (typeof engine?.registerHook !== 'function' || typeof engine.findOne !== 'function') return;

  const transactional = engine.canRequireTransaction?.(WEBHOOK_OBJECT) === true;
  const ownUnit = transactional && engine.getDriverForObject?.(WEBHOOK_OBJECT)?.supports?.lockRows === true;

  engine.registerHook('afterUpdate', async (ctx: any): Promise<void> => {
    if (!ctx?.session || ctx.session.isSystem) return;
    const id = ctx.input?.id;
    let target: string | undefined;
    try {
      let stored: any;
      try {
        stored = await engine.findOne!(WEBHOOK_OBJECT, { where: { id }, context: SYSTEM });
      } catch (err) {
        throw undecidedBecause(err, logger, undefined);
      }
      if (!stored || !isOn(stored.active)) return;
      target = targetOf(stored[WEBHOOK_TARGET_FIELD]);
      if (passedTargets.get(ctx.dispatch?.scope)?.get(String(id)) === target) return;
      await judge(engine, getSecurity, logger, ctx, target);
    } catch (refusal) {
      if (ownUnit) throw refusal;
      try {
        await engine.update?.(WEBHOOK_OBJECT, { id, active: false }, { context: SYSTEM });
      } catch (err) {
        logger?.warn('[webhook] a webhook whose save was refused could not be switched off; if the row is stored, it sends', {
          id, target, cause: err instanceof Error ? err.message : String(err),
        });
      }
      throw refusal;
    }
  }, {
    object: WEBHOOK_OBJECT,
    packageId: WEBHOOK_SAVE_PERMISSION_GATE_PACKAGE,
    // Before the handlers that act on the stored row.
    priority: 0,
    ...(transactional ? { requireTransaction: ownUnit ? 'savepoint' : true } : {}),
  });

  if (ownUnit) return;
  checkedEngines.add(engine);
  // Registered for no object by name: such a registration says that the object's reads are narrowed.
  // `multi` is read as the engine reads it, and every context that is not a system one counts as a person's.
  engine.registerMiddleware?.(async (op: any, next: () => Promise<void>): Promise<void> => {
    if (op?.object === WEBHOOK_OBJECT && op.operation === 'update' && op.options?.multi
      && op.context && !op.context.isSystem && isOn(op.data?.active) && checkedEngines.has(engine)) {
      throw new WebhookSavePermissionError(403, 'PERMISSION_DENIED',
        'On this database webhooks are changed one at a time, each by its id. By a condition you can only switch them off.');
    }
    await next();
  });
}

/** Remove both, for the plugin's `destroy()`. */
export function unbindWebhookSavePermissionGate(engine: Pick<GateEngine, 'unregisterHooksByPackage'>): void {
  if (engine) checkedEngines.delete(engine);
  if (typeof engine?.unregisterHooksByPackage === 'function') {
    engine.unregisterHooksByPackage(WEBHOOK_SAVE_PERMISSION_GATE_PACKAGE);
  }
}
