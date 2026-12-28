// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D9, note of 2026-12-27] How many companies an organization may
 * have: a write of a business unit that would add one more than that is refused.
 *
 * ## What is counted
 *
 * A unit of kind `company` that is its own company by `judgeOwningCompanies`
 * (`@objectstack/core`), the rule every record's company mark is judged by. So
 * the top unit of a group is not counted, a lone company at the top is, and so
 * is a company below another one. An inactive company counts like an active one,
 * so switching one back on changes nothing. Each organization is counted on its
 * own, and units with no organization are counted together.
 *
 * ## Which writes are refused
 *
 * The one that makes the count GROW to more than is allowed. The tree is counted
 * as it is and as it would be after the write. An organization that already has
 * more keeps them all: renaming, deactivating, deleting and moving one are
 * refused only where the move itself adds a company.
 *
 * Only a write that can add one is counted at all: a new unit of kind
 * `company`, and a change of a unit's kind to `company`, of its parent or of its
 * organization. Any other write reads nothing here. Deleting a unit, or giving a
 * company another kind, never adds one: at most the unit at the top of its tree
 * is counted in its place. A business unit is never put in the recycle bin, so
 * there is no way back to count. A unit that changes organization is judged in
 * the one it enters and in the one it leaves.
 *
 * A unit is counted in the organization it is stored in, whether the write names
 * one or not.
 *
 * ## How many are allowed
 *
 * The kernel service `multi-company-gate` answers (`IMultiCompanyGate`,
 * `@objectstack/spec/contracts`). With none registered it is one. It is asked
 * only once a write would add a company beyond the first, and at every such
 * write: no answer is kept. An answer that cannot be had adds no company, and
 * neither does one that says the licence has ended.
 *
 * ## Rows written together
 *
 * Each row of one insert or one update by condition is counted against the tree
 * as the rows before it leave it (the write's shared `dispatch.scope`). An
 * order that passes through one company too many is refused at that row, although a
 * later row would have taken the count back: write the parent before the
 * company below it.
 *
 * ## Two writes at the same moment
 *
 * Bound with `requireTransaction`, the guard runs in the transaction of the
 * write and first locks the organization's row, where the driver has row locks.
 * A second write that could add a company waits there until the first has
 * committed. The engine reads at READ COMMITTED, so it then counts the company
 * the first one added. SQLite has one writer.
 *
 * Each write counts by itself, and the log says so once, where nothing can be
 * held: a write of a unit that has no transaction, a driver with no row locks, a
 * unit stored with no organization, seed data written while the server starts, a
 * deployment with no organization records, an organization that is not found, and
 * one on another datasource than its units. A write has no transaction where the
 * driver has none, and where the units are not on the default datasource, the
 * only one the engine opens a transaction on.
 *
 * ## When it is bound
 *
 * Twice. In the plugin's `init`, because seed data is written while the plugins
 * start; and again when the kernel is ready, in a transaction, because only then
 * is it known whether the database has any.
 */

import {
  OWNING_COMPANY_UNIT_FIELDS,
  judgeOwningCompanies,
  type OwningCompanyReader,
  type OwningCompanyUnit,
} from '@objectstack/core';
import type { IMultiCompanyGate } from '@objectstack/spec/contracts';
import { renderOperationMessage, type ValidationMessageTranslator } from '@objectstack/spec/system';
import { validationFailure } from '@objectstack/types';

export const COMPANY_LIMIT_GUARD_PACKAGE = 'plugin-sharing:company-limit-guard';
export const COMPANY_LIMIT_REACHED = 'COMPANY_LIMIT_REACHED';

const UNIT_OBJECT = 'sys_business_unit';
const ORGANIZATION_OBJECT = 'sys_organization';
const PARENT_FIELD = 'parent_business_unit_id';
const ORGANIZATION_FIELD = 'organization_id';
const COMPANY = 'company';
/** The columns a change of which can add a company. */
const JUDGED_FIELDS = ['kind', PARENT_FIELD, ORGANIZATION_FIELD] as const;
/** The most ids one read names. */
const IN_CHUNK = 500;
/** After every hook that may still put a kind or a parent on the unit. */
const HOOK_PRIORITY = 900;
/** Key in the write's shared `dispatch.scope`: {@link WriteState}. */
const SCOPE_KEY = '__companyLimitGuard';

type Row = Record<string, unknown>;

/** The engine as far as the guard uses it. */
export interface CompanyLimitEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => Promise<void>,
    options?: {
      object?: string;
      priority?: number;
      packageId?: string;
      requireTransaction?: boolean;
      accessReads?: () => readonly unknown[];
    },
  ): void;
  unregisterHooksByPackage(packageId: string): number;
  find(object: string, query?: any, options?: { lockRows?: boolean }): Promise<any[]>;
  getSchema?(object: string): unknown;
  getDriverForObject?(object: string): unknown;
  systemWriteOrganization?(): Promise<{ kind: string; organizationId?: string }>;
}

export interface CompanyLimitGuardOptions {
  /** The registered gate, looked up at every question: `undefined` where none is, a throw where one is and cannot be had. */
  readonly gate: () => Promise<IMultiCompanyGate | undefined>;
  /** Run the guard in the transaction of the write. Only where `canRequireTransaction` answers `true`. */
  readonly requireTransaction?: boolean;
  /** Bound for the writes made while the server starts, before it is known whether the database has transactions. */
  readonly starting?: boolean;
  readonly translator?: () => ValidationMessageTranslator | undefined;
  readonly logger?: Partial<Record<'warn' | 'info' | 'debug', (message: string, meta?: Record<string, unknown>) => void>>;
}

/** How many companies are allowed, or that nobody could say. */
type Allowed = { readonly most: number; readonly ended?: boolean } | 'unconfirmed';

/** What a refusal says beside its sentence. */
export type CompanyLimitRefusal =
  | { readonly reason: 'company_limit' | 'license_ended'; readonly allowed: number; readonly current: number }
  | { readonly reason: 'license_unconfirmed'; readonly current: number };

function isRecord(value: unknown): value is Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The id a reference column holds, or `null` for an empty one. Blank is a value, as it is to the engine. */
function idOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The stored units of one organization, each read once in one write. */
class StoredUnits {
  private readonly byId = new Map<string, OwningCompanyUnit>();
  private all: Promise<OwningCompanyUnit[]> | undefined;

  constructor(private readonly read: (where: Row) => Promise<Row[]>, private readonly organizationId: string | null) {}

  /** The organization is named in the read itself: the driver's own scope stands down on a deployment without a wall. */
  private async find(where: Row): Promise<OwningCompanyUnit[]> {
    const rows = await this.read({ ...where, [ORGANIZATION_FIELD]: this.organizationId });
    const units = rows.map((row) => ({ ...row, id: String(row.id) }) as OwningCompanyUnit);
    for (const unit of units) this.byId.set(unit.id, unit);
    return units;
  }

  companies(): Promise<OwningCompanyUnit[]> {
    return (this.all ??= this.find({ kind: COMPANY }));
  }

  async units(ids: ReadonlyArray<string>): Promise<OwningCompanyUnit[]> {
    const missing = ids.filter((id) => !this.byId.has(id));
    for (let i = 0; i < missing.length; i += IN_CHUNK) await this.find({ id: { $in: missing.slice(i, i + IN_CHUNK) } });
    return ids.flatMap((id) => this.byId.get(id) ?? []);
  }
}

/** What the rows of one write share: the units it has judged so far, and what was read for them. */
interface WriteState {
  /** `organization_id` is `undefined` on a new unit that names none, until a row is counted: see {@link bindCompanyLimitGuard}. */
  readonly written: Map<string, OwningCompanyUnit>;
  readonly stored: Map<string | null, StoredUnits>;
  /** The organization of a new unit that names none, one for the whole write. */
  landing?: Promise<string | null>;
}

function stateOf(ctx: any): WriteState {
  const scope = ctx?.dispatch?.scope;
  const fresh = (): WriteState => ({ written: new Map(), stored: new Map() });
  if (!isRecord(scope)) return fresh();
  return (scope[SCOPE_KEY] ??= fresh()) as WriteState;
}

/** The units of one organization with the written ones laid over the stored ones. */
function treeOf(stored: StoredUnits, organizationId: string | null, written: ReadonlyMap<string, OwningCompanyUnit>): OwningCompanyReader {
  const here = (unit: OwningCompanyUnit): boolean => idOf(unit.organization_id) === organizationId;
  return {
    companies: async () => [
      ...(await stored.companies()).filter((unit) => !written.has(unit.id)),
      ...[...written.values()].filter((unit) => unit.kind === COMPANY && here(unit)),
    ],
    units: async (ids) => [
      ...(await stored.units(ids.filter((id) => !written.has(id)))),
      ...ids.flatMap((id) => { const unit = written.get(id); return unit && here(unit) ? [unit] : []; }),
    ],
  };
}

/** How many companies `tree` has. */
async function countCompanies(tree: OwningCompanyReader): Promise<number> {
  const companies = (await tree.companies()).map((unit) => unit.id);
  return [...(await judgeOwningCompanies(companies, tree)).values()].filter(Boolean).length;
}

async function askGate(options: CompanyLimitGuardOptions, organizationId: string | null): Promise<Allowed> {
  try {
    const gate = await options.gate();
    if (gate === undefined) return { most: 1 };
    const answer = await gate.companiesAllowed({ organizationId });
    const allowed: unknown = answer?.allowed;
    const known = allowed === 'unlimited' || (typeof allowed === 'number' && Number.isSafeInteger(allowed));
    if (known && answer.licenseEnded === true) return { most: 1, ended: true };
    if (allowed === 'unlimited') return { most: Number.POSITIVE_INFINITY };
    if (typeof allowed === 'number' && known) return { most: Math.max(1, allowed) };
    return unconfirmed(options, allowed === 'unconfirmed' ? undefined : new Error('the answer names no whole number'));
  } catch (error) {
    return unconfirmed(options, error);
  }
}

function unconfirmed(options: CompanyLimitGuardOptions, cause: unknown): Allowed {
  options.logger?.warn?.('[sharing] how many companies the organization may have could not be confirmed, so none is added', {
    ...(cause !== undefined ? { error: cause instanceof Error ? cause.message : String(cause) } : {}),
  });
  return 'unconfirmed';
}

function limitRefusal(options: CompanyLimitGuardOptions, ctx: any, allowed: Allowed, current: number): Error {
  const locale = idOf(ctx?.session?.locale) ?? undefined;
  let translate: ValidationMessageTranslator | undefined;
  try {
    translate = options.translator?.();
  } catch {
    translate = undefined; // i18n is optional: the built-in catalog still speaks the caller's language
  }
  const message = renderOperationMessage(
    allowed === 'unconfirmed' ? { messageKey: 'company_limit_unconfirmed' }
      : allowed.ended ? { messageKey: 'company_limit_ended' }
        : allowed.most === 1 ? { messageKey: 'company_limit_one' }
          : { messageKey: 'company_limit_number', params: { allowed: allowed.most } },
    { locale, translate },
  );
  const refusal: CompanyLimitRefusal = allowed === 'unconfirmed'
    ? { reason: 'license_unconfirmed', current }
    : { reason: allowed.ended ? 'license_ended' : 'company_limit', allowed: allowed.most, current };
  return Object.assign(new Error(message), {
    code: COMPANY_LIMIT_REACHED,
    status: 403,
    userMessage: message,
    developerMessage:
      `The write would add a company to an organization that has ${current}; `
      + (allowed === 'unconfirmed' ? 'how many it may have could not be confirmed.' : `it may have ${allowed.most}${allowed.ended ? ', since its licence ended' : ''}.`),
    refusal,
  });
}

/** Bind the guard on `sys_business_unit`. A second call replaces the first binding. */
export function bindCompanyLimitGuard(engine: CompanyLimitEngine, options: CompanyLimitGuardOptions): void {
  engine.unregisterHooksByPackage(COMPANY_LIMIT_GUARD_PACKAGE);

  const contextFor = (ctx: any, organizationId: string | null): Row => ({
    isSystem: true, positions: [], permissions: [],
    ...(organizationId !== null ? { tenantId: organizationId } : {}),
    ...(ctx?.transaction != null ? { transaction: ctx.transaction } : {}),
  });

  const unheld = new Set<string>();
  /** Say once per binding that companies were counted with nothing holding their organization, and why. */
  const countedWithoutHold = (level: 'warn' | 'info' | 'debug', reason: string, organizationId: string | null): void => {
    if (unheld.has(reason)) return;
    unheld.add(reason);
    options.logger?.[level]?.(
      `[company-limit] The companies of an organization were counted without a lock: ${reason}. `
      + 'Two writes at the same moment may each add one.',
      { organizationId },
    );
  };

  /** Hold the organization's row until the write commits: see "Two writes at the same moment". */
  const holdOrganization = async (ctx: any, organizationId: string | null): Promise<void> => {
    if (organizationId === null) return countedWithoutHold('debug', 'the unit is stored with no organization', organizationId);
    if (options.requireTransaction !== true) {
      return options.starting === true
        ? countedWithoutHold('debug', 'the server is starting', organizationId)
        : countedWithoutHold('info', 'a write of a business unit has no transaction here', organizationId);
    }
    if (!engine.getSchema?.(ORGANIZATION_OBJECT)) {
      return countedWithoutHold('debug', 'this deployment has no organization records', organizationId);
    }
    const driver = engine.getDriverForObject?.(ORGANIZATION_OBJECT) as { supports?: { lockRows?: boolean } } | undefined;
    if (driver !== engine.getDriverForObject?.(UNIT_OBJECT)) {
      return countedWithoutHold('warn', 'the organization is on another datasource than its business units', organizationId);
    }
    if (driver?.supports?.lockRows !== true) return countedWithoutHold('info', 'the database has no row locks', organizationId);
    const held = await engine.find(
      ORGANIZATION_OBJECT,
      { where: { id: organizationId }, fields: ['id'], context: contextFor(ctx, organizationId) },
      { lockRows: true },
    );
    if (!Array.isArray(held) || held.length === 0) {
      countedWithoutHold('warn', 'the organization the unit names was not found', organizationId);
    }
  };

  /**
   * The organization a new unit that names none is stored in: the engine's own
   * decision, which it makes after the hooks. Where that is none, the engine
   * refuses the write itself or stores the unit with no organization.
   */
  const landingOf = async (ctx: any): Promise<string | null> => {
    const active = idOf(ctx?.session?.organizationId);
    if (active !== null) return active;
    const derived = await engine.systemWriteOrganization?.();
    return derived?.kind === 'derived' ? idOf(derived.organizationId) : null;
  };

  /** Put the units of this write that name no organization where they land. */
  const landAll = async (ctx: any, state: WriteState, unit: OwningCompanyUnit): Promise<void> => {
    for (const each of [...state.written.values(), unit]) {
      if (each.organization_id === undefined) each.organization_id = await (state.landing ??= landingOf(ctx));
    }
  };

  /** ⛔ A system write never judges a unit outside the organization its context names. */
  const refuseElsewhere = (ctx: any, organizationId: string | null): void => {
    const active = idOf(ctx?.session?.organizationId);
    if (ctx?.session?.isSystem !== true || active === null || organizationId === null || organizationId === active) return;
    const message =
      `This write runs for organization '${active}' and changes a business unit of organization '${organizationId}'. `
      + 'How many companies that one has is not read from here, so the change is not saved. Write it in the '
      + "unit's own organization.";
    throw validationFailure(message, [{ field: ORGANIZATION_FIELD, code: 'invalid_value', message }]);
  };

  const guard = (insert: boolean) => async (ctx: any): Promise<void> => {
    const data = ctx?.input?.data;
    if (!isRecord(data)) return;
    if (!insert && !JUDGED_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(data, field))) return;

    const read = (organizationId: string | null) => async (where: Row): Promise<Row[]> => {
      const rows = await engine.find(UNIT_OBJECT, {
        where, fields: [...OWNING_COMPANY_UNIT_FIELDS], context: contextFor(ctx, organizationId),
      });
      return Array.isArray(rows) ? rows : [];
    };

    let before: Row = {};
    if (!insert) {
      const id = idOf(ctx?.input?.id) ?? idOf(ctx?.previous?.id);
      const active = idOf(ctx?.session?.organizationId);
      before = isRecord(ctx?.previous) ? ctx.previous : (id !== null ? (await read(active)({ id }))[0] : undefined) ?? {};
      if (idOf(before.id) === null) return; // no such unit: there is nothing to write
    }
    const state = stateOf(ctx);
    const after = { ...before, ...data };
    // A new unit without an id yet is nobody's parent: any name will do that no other row has.
    const id = insert ? idOf(data.id) ?? `\u0000new:${state.written.size}` : idOf(before.id)!;
    const named = idOf(after[ORGANIZATION_FIELD]);
    const unit: OwningCompanyUnit = {
      id,
      kind: after.kind,
      [PARENT_FIELD]: idOf(after[PARENT_FIELD]),
      [ORGANIZATION_FIELD]: insert && named === null ? undefined : named,
    };

    const changes = (field: string): boolean => idOf(after[field]) !== idOf(before[field]);
    const mayAdd = insert
      ? after.kind === COMPANY
      : (changes('kind') && after.kind === COMPANY) || changes(PARENT_FIELD) || changes(ORGANIZATION_FIELD);
    if (!mayAdd) {
      state.written.set(id, unit); // a later row may sit below it
      return;
    }

    await landAll(ctx, state, unit);
    // A unit that changes organization can add a company to the one it leaves too: a group whose only company it takes
    // out of the tree is a company itself again. One order for both, so that two such writes never hold one each.
    const organizations = [idOf(unit.organization_id)];
    if (!insert && changes(ORGANIZATION_FIELD)) organizations.push(idOf(before[ORGANIZATION_FIELD]));
    for (const organizationId of organizations) refuseElsewhere(ctx, organizationId);
    organizations.sort((a, b) => ((a ?? '') < (b ?? '') ? -1 : 1));
    for (const organizationId of organizations) {
      if (state.stored.has(organizationId)) continue;
      await holdOrganization(ctx, organizationId);
      state.stored.set(organizationId, new StoredUnits(read(organizationId), organizationId));
    }
    const next = new Map(state.written).set(id, unit);
    for (const organizationId of organizations) {
      const stored = state.stored.get(organizationId)!;
      const tree = treeOf(stored, organizationId, next);
      if ((await tree.companies()).length < 2) continue;
      const count = await countCompanies(tree);
      const current = count > 1 ? await countCompanies(treeOf(stored, organizationId, state.written)) : count;
      if (count <= current) continue;
      const allowed = await askGate(options, organizationId);
      if (allowed === 'unconfirmed' || count > allowed.most) throw limitRefusal(options, ctx, allowed, current);
    }
    state.written.set(id, unit);
  };

  const hook = {
    object: UNIT_OBJECT,
    packageId: COMPANY_LIMIT_GUARD_PACKAGE,
    priority: HOOK_PRIORITY,
    accessReads: () => [], // it changes nobody's access
    ...(options.requireTransaction === true ? { requireTransaction: true } : {}),
  };
  engine.registerHook('beforeInsert', guard(true), hook);
  engine.registerHook('beforeUpdate', guard(false), hook);
}
