// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write rules of department membership (`sys_business_unit_member`).
 *
 * A person's primary department is the source of `sys_user.primary_business_unit_id`
 * (`primary-bu-projection.ts`) and says which department, and so which company,
 * the person belongs to. Nothing on the write side kept it single: the column
 * defaulted to `true`, so the second department of a person was stored as a
 * second primary one and the projection took either.
 *
 * ## The rules
 *
 *  1. **At most one primary department per person in an organization.**
 *     - A new membership becomes the primary one when the person has none yet,
 *       whether the flag was left out or sent as `false`: a create form sends an
 *       untouched checkbox as `false`, so the two cannot be told apart there.
 *       When the person has one, neither touches it.
 *     - For that question a primary membership that has ENDED is not one the
 *       person has: the new membership takes the flag, and the ended one's is
 *       switched off by the same write. One that has not begun keeps it, since
 *       somebody scheduled it. A new membership that has itself ended takes the
 *       flag from none. The end is read as every reader of the dates reads it
 *       ({@link hasEnded}), at the moment of the create; no other write asks.
 *     - Naming a membership primary MOVES the flag: the person's other primary
 *       memberships of that organization are switched off by the same write.
 *     - One statement (a batch insert, a predicate update) that names two
 *       memberships of one person primary is refused: neither is more right.
 *       A row named primary keeps the flag over the statement's unnamed ones.
 *     - None is allowed: taking the flag off, or deleting the primary
 *       membership, chooses no other one for the person.
 *  2. **Nobody is placed in a unit that is switched off.** Judged when the
 *     membership is created or its unit or person changes; a membership the
 *     unit already had when it was switched off can still be edited or removed.
 *  3. **A membership does not end before it starts.** Judged when a write
 *     changes either end.
 *
 * Every refusal is one `VALIDATION_FAILED` naming the field (`400` with
 * `fields[]` at every HTTP door).
 *
 * ## Which writes
 *
 * Hooks on the table, so every writer meets them once the plugin's
 * `kernel:ready` handler has run, system contexts (an HR sync, a seed, an
 * accepted invitation) included. The move runs in the after phase, on the row
 * as stored (`storedHookRow`), so an app hook that shapes the answer of the
 * write does not change it. The middleware below opens a transaction around
 * every create and every update that names a flag or a person, so the new
 * primary and the old one change together or not at all. When the caller
 * already has one, the move joins it and shares its fate. Two cases have no
 * transaction at all: the table is not on the default datasource (the engine's
 * transaction covers that one only), or the default datasource's driver
 * declares none. In those two the new membership and the switched-off one are
 * two writes: a failure between them leaves two primary memberships and an
 * error, and the next write that names one of them settles it.
 *
 * Inside a transaction the engine refuses a hook's write to an object on
 * another datasource, a system ledger excepted (it is written outside the
 * transaction). So a code-registered hook on this object that writes one makes
 * the create of a membership fail, whether or not it names a flag.
 *
 * ## Whose read judges the unit
 *
 * The door reads in the caller's scope first ({@link unitTheWriterReads},
 * inside the write's transaction), and rule 2 judges the units that read
 * returns. For a system write that is every unit when its context names no
 * organization, or where no wall stands between organizations; behind a wall,
 * the units of the organization its context names.
 *
 * Limits: any other unit is left to the engine's own reference check
 * (`engine-referential-integrity.ts`, `reference_not_found`), where that check
 * applies: it judges the unit a payload names, for a person's write and a
 * flow's, and not for other system writes. So a unit that an app's own
 * before-insert hook fills in, and that the writer cannot read, is not judged.
 * A membership handed to another person is answered by {@link unknownUnit},
 * for every writer.
 *
 * ## The organization of a membership
 *
 * The column is stamped below the hooks, so a new row's organization is read
 * from the payload, else the session, else the unit as read above. Only stored
 * memberships of the SAME organization are compared, and only those are ever
 * switched off.
 *
 * Out of scope: rows stored before the rules. `backfillPrimaryBu` counts the
 * people with several primary memberships at boot. Nor is a lock taken: two
 * writes at the same moment can both store a primary membership for one person.
 * They may each name one, or be two creates that name none, for a person who has
 * no primary membership or whose primary one has ended.
 */

import { isGrantExpired, storedHookRow } from '@objectstack/core';
import { utcInstantMs } from '@objectstack/spec/data';
import { renderValidationMessage } from '@objectstack/spec/system';
import { resolveThrownHttpError, validationFailure } from '@objectstack/types';

export const BU_MEMBER_WRITE_RULES_PACKAGE = 'plugin-sharing:bu-member-write-rules';

const MEMBER_OBJECT = 'sys_business_unit_member';
const BUSINESS_UNIT_OBJECT = 'sys_business_unit';

/** Key in the write's shared `dispatch.scope`: the primary memberships this statement writes. */
const SCOPE_KEY = '__buMemberPrimaryClaims';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

type Row = Record<string, unknown>;

interface WriteRulesEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => any | Promise<any>,
    options?: { object?: string | string[]; priority?: number; packageId?: string },
  ): void;
  unregisterHooksByPackage?(packageId: string): number;
  find(object: string, query?: any): Promise<any[]>;
  update(object: string, data: any, options?: any): Promise<any>;
  registerMiddleware?(fn: (opCtx: any, next: () => Promise<void>) => Promise<void>, options?: { object?: string }): void;
  transaction?<T>(callback: (trxCtx: any) => Promise<T>): Promise<T>;
  resolveEffectiveDatasource?(object: string): string | undefined;
  getDefaultDriverName?(): string | undefined;
}

/**
 * One primary membership of this statement. `data` is the payload of a new row,
 * `named` = the caller asked for it, `ended` = a new row that has ended already.
 */
interface PrimaryClaim {
  organizationId: string | null;
  rowKey: string;
  named: boolean;
  ended?: boolean;
  data?: Row;
}

function isRecord(v: unknown): v is Row {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const has = (row: Row, key: string): boolean => Object.prototype.hasOwnProperty.call(row, key);

function idOf(v: unknown): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  return typeof v === 'string' && v.trim() !== '' ? v : null;
}

/** A stored or written flag; SQL drivers hand back `1` / `0`. */
const isTrue = (v: unknown): boolean => v === true || v === 1 || v === '1' || v === 'true';
const isFalse = (v: unknown): boolean => v === false || v === 0 || v === '0' || v === 'false';

/**
 * The instant a date of a membership is stored as, in epoch ms: `null` for no
 * date, `NaN` for one that cannot be read. A payload may write a date and time
 * without a zone; the column stores it as UTC, so it is read as UTC here, never
 * in the server process's own zone.
 */
function storedInstant(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  return utcInstantMs(v) ?? new Date(v as string | number | Date).getTime();
}

/**
 * The membership has ended at `nowMs`. `isUnitMembershipActive`, which every
 * reader of the dates asks, does not tell that from one that has not begun, so
 * this asks core's reading of a past end, made of the same parts: a membership
 * has ended AT its end, one with no end never has, and an end that cannot be
 * read is past. The end goes there as a `Date`: core reads a number below 1e12
 * as seconds, which would put an end before September 2001 far in the future.
 */
function hasEnded(row: Row, nowMs: number): boolean {
  const end = storedInstant(row.effective_to);
  return isGrantExpired({ valid_until: end === null ? null : new Date(end) }, nowMs);
}

function refuse(field: string, message: string): Error {
  return validationFailure(message, [{ field, code: 'invalid_value', message }]);
}

/** The system context inside the write's own transaction, when the hook was handed one. */
function systemContext(ctx: any): Row {
  return {
    ...SYSTEM_CTX,
    // The move is part of what this person did, so its history names them.
    ...(typeof ctx?.session?.userId === 'string' ? { userId: ctx.session.userId } : {}),
    ...(ctx?.transaction != null ? { transaction: ctx.transaction } : {}),
  };
}

/** The primary memberships this statement writes, per person, from its shared dispatch scope. */
function claimsOf(ctx: any): Map<string, PrimaryClaim[]> {
  const scope = ctx?.dispatch?.scope;
  if (!isRecord(scope)) return new Map();
  if (!(scope[SCOPE_KEY] instanceof Map)) scope[SCOPE_KEY] = new Map();
  return scope[SCOPE_KEY] as Map<string, PrimaryClaim[]>;
}

/**
 * Record that this statement writes `claim` as `userId`'s primary membership.
 * Returns `false` when an unnamed one is not needed: the statement already
 * writes a primary membership for the person, and not one that has ended while
 * this one has not.
 */
function claimPrimary(ctx: any, userId: string, claim: PrimaryClaim): boolean {
  const claims = claimsOf(ctx);
  const own = claims.get(userId) ?? [];
  const other = own.find((c) => c.rowKey !== claim.rowKey && c.organizationId === claim.organizationId);
  if (other) {
    if (!claim.named && (other.named || !other.ended || claim.ended)) return false;
    if (claim.named && other.named) {
      throw refuse(
        'is_primary',
        'This change would give one person two primary business units. A person has at most one in an organization: ' +
          'turn on Primary Assignment for a single business unit of each person.',
      );
    }
    // The earlier row only took the flag because nothing better had claimed it yet.
    if (other.data) other.data.is_primary = false;
    own.splice(own.indexOf(other), 1);
  }
  own.push(claim);
  claims.set(userId, own);
  return true;
}

/**
 * The person's stored primary memberships in one organization, read as the
 * system: the flag of the row being written has to be true of the store.
 *
 * The organization is compared here, not in the query: the column is injected,
 * so a lean composition registers the object without it and a filter on it
 * would be refused there, and an unstamped membership is compared with the
 * unstamped ones. The set is one person's primary memberships, a handful.
 */
async function primaryMembershipsIn(
  engine: WriteRulesEngine,
  ctx: any,
  userId: string,
  organizationId: string | null,
): Promise<Row[]> {
  const rows = await engine.find(MEMBER_OBJECT, {
    where: { user_id: userId, is_primary: true },
    context: systemContext(ctx),
  });
  return (Array.isArray(rows) ? rows : []).filter((r) => isRecord(r) && idOf(r.organization_id) === organizationId);
}

/**
 * The unit as the writer reads it: through the hook's `api`, which carries the
 * write's own execution context, a system one included. `null` = that read
 * returns no such unit, a refusal of the read included. A read that failed
 * throws, so it refuses the write instead of passing for an answer.
 */
async function unitTheWriterReads(ctx: any, unitId: string): Promise<Row | null> {
  try {
    const row = await ctx.api.object(BUSINESS_UNIT_OBJECT).findOne({ where: { id: unitId } });
    return isRecord(row) ? row : null;
  } catch (err) {
    if (resolveThrownHttpError(err).status < 500) return null;
    throw err;
  }
}

/** A write that would place somebody in a unit that is switched off. `unit` is {@link unitTheWriterReads}'s answer. */
async function assertUnitActive(engine: WriteRulesEngine, ctx: any, unit: Row | null, unitId: string): Promise<void> {
  if (!unit) return; // the reference check's to refuse
  if (isFalse(unit.active)) {
    const name = typeof unit.name === 'string' && unit.name !== '' ? `Business unit '${unit.name}'` : 'This business unit';
    throw refuse(
      'business_unit_id',
      `${name} is switched off, so nobody can be added to it. ` +
        'Choose an active business unit, or switch this one on first.',
    );
  }
  if (isTrue(unit.active)) return;
  // The writer's read served no switch: the stored one decides.
  const [stored] = await engine.find(BUSINESS_UNIT_OBJECT, { where: { id: unitId }, limit: 1, context: systemContext(ctx) });
  if (isFalse(stored?.active)) {
    throw refuse('business_unit_id', 'Nobody can be added to this business unit. Choose another one.');
  }
}

/**
 * The answer for a unit the write does not name anew, when a membership is
 * handed to another person: the reference check judges only what a payload
 * adds, so a unit the writer's read does not return is answered here, with that
 * check's code, for a system writer too. The words are the standard message,
 * or English where the payload does not name the unit.
 */
function unknownUnit(ctx: any, data: Row, unitId: string): Error {
  const label = 'Business Unit';
  const named = has(data, 'business_unit_id');
  const message = named
    ? renderValidationMessage(
      {
        messageKey: 'reference_not_found',
        label,
        field: 'business_unit_id',
        params: { target: BUSINESS_UNIT_OBJECT, value: unitId },
      },
      { locale: ctx?.session?.locale },
    )
    : `${label}: the business unit of this membership was not found`;
  return validationFailure(message, [{
    field: 'business_unit_id',
    code: 'reference_not_found',
    message,
    label,
    constraint: { target: BUSINESS_UNIT_OBJECT },
    ...(named ? { value: unitId } : {}),
  }]);
}

function assertPeriod(row: Row): void {
  const time = (v: unknown): number => storedInstant(v) ?? NaN;
  // An end that is no date compares false here; the field's own validation refuses it.
  if (time(row.effective_to) < time(row.effective_from)) {
    throw refuse('effective_to', 'Effective To is before Effective From. A membership cannot end before it starts.');
  }
}

/** The write names a flag for `row` that makes it the person's primary membership. */
const namesPrimary = (data: Row): boolean => has(data, 'is_primary') && isTrue(data.is_primary);

async function beforeInsert(engine: WriteRulesEngine, ctx: any): Promise<void> {
  const data = ctx?.input?.data;
  if (!isRecord(data)) return;
  assertPeriod(data);

  const unitId = idOf(data.business_unit_id);
  const unit = unitId === null ? null : await unitTheWriterReads(ctx, unitId);
  if (unitId !== null) await assertUnitActive(engine, ctx, unit, unitId);

  const userId = idOf(data.user_id);
  if (userId === null) return;
  const unnamed = data.is_primary === undefined || data.is_primary === null || isFalse(data.is_primary);
  if (!unnamed && !isTrue(data.is_primary)) return; // no boolean: the field's own validation refuses it
  const organizationId =
    idOf(data.organization_id) ?? idOf(ctx?.session?.organizationId) ?? idOf(unit?.organization_id);
  const nowMs = Date.now();
  const ended = hasEnded(data, nowMs);
  const claim: PrimaryClaim = { organizationId, rowKey: `new:${ctx?.dispatch?.index ?? 0}`, named: !unnamed, ended, data };
  if (!unnamed) {
    claimPrimary(ctx, userId, claim);
    return;
  }
  const taken = await primaryMembershipsIn(engine, ctx, userId, organizationId);
  // An ended one gives the flag up, to a membership that has not ended itself.
  const kept = ended ? taken.length > 0 : taken.some((r) => !hasEnded(r, nowMs));
  data.is_primary = !kept && claimPrimary(ctx, userId, claim);
}

async function beforeUpdate(engine: WriteRulesEngine, ctx: any): Promise<void> {
  const data = ctx?.input?.data;
  if (!isRecord(data)) return;
  const previous = isRecord(ctx?.previous) ? ctx.previous : {};
  const row = { ...previous, ...data };
  const changed = (key: string): boolean => has(data, key) && idOf(data[key]) !== idOf(previous[key]);

  if (['effective_from', 'effective_to'].some((key) => has(data, key) && storedInstant(data[key]) !== storedInstant(previous[key]))) {
    assertPeriod(row);
  }

  const unitId = idOf(row.business_unit_id);
  if (unitId !== null && (changed('business_unit_id') || changed('user_id'))) {
    const unit = await unitTheWriterReads(ctx, unitId);
    if (!unit && !changed('business_unit_id')) throw unknownUnit(ctx, data, unitId);
    await assertUnitActive(engine, ctx, unit, unitId);
  }

  const userId = idOf(row.user_id);
  if (userId === null || !isTrue(row.is_primary) || !(namesPrimary(data) || changed('user_id'))) return;
  claimPrimary(ctx, userId, {
    organizationId: idOf(row.organization_id),
    rowKey: idOf(ctx?.input?.id) ?? idOf(previous.id) ?? '',
    named: true,
  });
}

/** Switch off the person's other primary memberships, once the new one is stored. */
async function movePrimary(engine: WriteRulesEngine, ctx: any, row: Row): Promise<void> {
  const userId = idOf(row.user_id);
  const rowId = idOf(row.id);
  if (userId === null || rowId === null || !isTrue(row.is_primary)) return;
  const organizationId = idOf(row.organization_id);
  for (const other of await primaryMembershipsIn(engine, ctx, userId, organizationId)) {
    if (idOf(other.id) === rowId) continue;
    await engine.update(MEMBER_OBJECT, { id: other.id, is_primary: false }, { context: systemContext(ctx) });
  }
}

/** Engines whose member writes already run in a unit: a middleware has no unregister, and a rebind must not stack one. */
const unitOpened = new WeakSet<object>();

/**
 * One transaction around a write that can move the flag, so the move and the
 * write are one: every create (one that names no flag takes it from an ended
 * membership, which only the hook finds out), and an update that names a flag
 * or a person.
 */
function openUnitAroundMoves(engine: WriteRulesEngine): void {
  if (typeof engine.registerMiddleware !== 'function' || typeof engine.transaction !== 'function') return;
  if (unitOpened.has(engine)) return;
  unitOpened.add(engine);
  engine.registerMiddleware(
    async (opCtx, next) => {
      const rows: unknown[] = Array.isArray(opCtx?.data) ? opCtx.data : [opCtx?.data];
      const moves = opCtx?.operation === 'insert'
        || (opCtx?.operation === 'update' && rows.some((r) => isRecord(r) && (namesPrimary(r) || has(r, 'user_id'))));
      const bound = engine.resolveEffectiveDatasource?.(MEMBER_OBJECT);
      const onDefault = bound === undefined || bound === engine.getDefaultDriverName?.();
      if (!moves || !onDefault || opCtx.context?.transaction != null) return next();
      await engine.transaction!(() => next());
    },
    { object: MEMBER_OBJECT },
  );
}

/** Bind the department membership rules (idempotent: a rebind replaces the hooks). */
export function bindBusinessUnitMemberWriteRules(engine: WriteRulesEngine): void {
  if (typeof engine.registerHook !== 'function') return;
  engine.unregisterHooksByPackage?.(BU_MEMBER_WRITE_RULES_PACKAGE);
  // Below the projection's 150: the move is done before the projection reads.
  const opts = { object: MEMBER_OBJECT, packageId: BU_MEMBER_WRITE_RULES_PACKAGE, priority: 100 };
  engine.registerHook('beforeInsert', (ctx: any) => beforeInsert(engine, ctx), opts);
  engine.registerHook('beforeUpdate', (ctx: any) => beforeUpdate(engine, ctx), opts);
  engine.registerHook('afterInsert', async (ctx: any) => {
    const { result } = storedHookRow(ctx);
    if (isRecord(result)) await movePrimary(engine, ctx, result);
  }, opts);
  engine.registerHook('afterUpdate', async (ctx: any) => {
    const stored = storedHookRow(ctx);
    const previous = isRecord(stored.previous) ? stored.previous : {};
    const data = isRecord(ctx?.input?.data) ? ctx.input.data : {};
    const row: Row = { id: ctx?.input?.id, ...previous, ...(isRecord(stored.result) ? stored.result : data) };
    // What the payload named, or what the write changed: an app hook may have shaped the payload too.
    const named = namesPrimary(data) || has(data, 'user_id');
    const changed = isRecord(stored.previous) && (!isTrue(previous.is_primary) || idOf(row.user_id) !== idOf(previous.user_id));
    if (named || changed) await movePrimary(engine, ctx, row);
  }, opts);
  openUnitAroundMoves(engine);
}
