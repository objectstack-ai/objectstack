// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46272, ADR-0117 D2 and D4, the notes of 2026-12-27] A person names only a
 * company they reach, on a record they create and on a move.
 *
 * The rule is `resolveNameableCompanies` (`@objectstack/core`). This module says
 * whose write it is asked for, and asks it in the authorization middleware, which
 * every write of the engine passes. So a create over the API, a bulk create, a
 * batch, an upsert, a clone, a form, an import row and an MCP tool are one door,
 * and the refusal comes before any hook runs and any uniqueness is judged.
 *
 *  - A CREATE is judged on the company the payload names, as it was sent. A row
 *    that names none is not asked about: the company the platform derives for it
 *    is nobody's choice. Nor is one the app's own `beforeInsert` hook writes.
 *  - An UPDATE that gives a record with no company an owner is not asked about
 *    either (`first-owner-company.ts` in `@objectstack/objectql`): the company the
 *    platform derives then is nobody's choice, as on a create.
 *  - A MOVE ({@link MOVE_OWNING_COMPANY}) is judged on the company the record is
 *    in and on the target. No other update can name a company: the engine's
 *    read-only strip takes the column out.
 *  - An action's own code creates as the system. The person who started it is
 *    judged for a company it names, as they would be over the API.
 *
 * Every other write the system makes names what it likes, such as a seed, or a
 * flow or a hook that runs as the system. A guest names nothing; the engine takes
 * the value out.
 *
 * The depth is the one on the object, or on the master of a detail that follows
 * one (`namingDepthOf`), for a create and for a move alike.
 *
 * Under a delegation (ADR-0090 D10) both have to reach the company: the person,
 * and the agent's ceiling, whose own companies are the person's.
 *
 * ⛔ One refusal for a company out of reach, one the caller cannot read, and an
 * id that names nothing, and it names no company: nobody learns from it which
 * companies there are. A record the caller cannot read answers not found.
 */

import {
  EVERY_COMPANY_NAMEABLE,
  recordNotFoundError,
  recordsNameACompany,
  recordsNameAnOrganization,
  namingDepthOf,
  resolveNameableCompanies,
  type NameableCompanies,
  type NamingDepth,
  type PluginContext,
  type PostCompaniesEngine,
} from '@objectstack/core';
import { SystemFieldName } from '@objectstack/spec/system';
import type { PermissionSet } from '@objectstack/spec/security';
import { onlyOrganizationOf } from './company-depth.js';
import { resolveCeilingDepth, resolveRecordDepth } from './record-depth.js';
import { companyNamingRefusal, type AuthzMiddlewareHost } from './security-plugin-authz-middleware.js';
import { isGuestEnvelope } from './security-plugin.js';

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const ORGANIZATION_FIELD = SystemFieldName.ORGANIZATION_ID;

type Row = Record<string, unknown>;
type NamingHost = Pick<AuthzMiddlewareHost, 'companyDepth' | 'getObjectSecurityMeta' | 'permissionEvaluator' | 'ql' | 'logger' | 'resolveKernelService'>;

/** The one write asked about, by whom, and the sets resolved for it. */
export interface CompanyNamingWrite {
  readonly object: string;
  readonly operation: string;
  readonly context: any;
  readonly permissionSets: PermissionSet[];
  readonly delegatorSets: PermissionSet[] | null;
  readonly delegatorContext: any;
  readonly isPrivate?: boolean;
}

const text = (value: unknown): string | null => (value === undefined || value === null || value === '' ? null : String(value));
const isRow = (row: unknown): row is Row => !!row && typeof row === 'object' && !Array.isArray(row);

/** Does this row, or this change, name a company? An empty value names none. */
function namesCompany(row: unknown): row is Row {
  return isRow(row) && Object.prototype.hasOwnProperty.call(row, COMPANY_FIELD) && text(row[COMPANY_FIELD]) !== null;
}

/** May a value be named? One that is no id at all is nobody's to name; the engine refuses it for whom nothing is limited. */
function admits(nameable: NameableCompanies, value: unknown): boolean {
  return nameable.every || ((typeof value === 'string' || typeof value === 'number') && nameable.names(String(value)));
}

/** Two principals, one act: both have to reach the company. */
function both(one: NameableCompanies, other: NameableCompanies): NameableCompanies {
  if (one.every) return other;
  if (other.every) return one;
  return {
    every: false,
    names: (id) => one.names(id) && other.names(id),
    mayLeave: async (mark) => (await one.mayLeave(mark)) && other.mayLeave(mark),
  };
}

/** The companies the writer may name, by the organization a record is in. The depths are resolved once, the rest once per organization. */
class NameableByOrganization {
  private depths: Promise<Array<{ userId: string | null; depth: NamingDepth }>> | undefined;
  private readonly known = new Map<string | null, Promise<NameableCompanies>>();

  constructor(private readonly host: NamingHost, private readonly write: CompanyNamingWrite) {}

  /** The organization the write names comes first, then the record's own, then the only one there is. */
  async in(record: unknown): Promise<NameableCompanies> {
    const depths = await (this.depths ??= this.readDepths());
    if (depths.every(({ depth }) => depth.scope === 'org')) return EVERY_COMPANY_NAMEABLE;
    const organizationId = text(this.write.context?.tenantId) ?? text(record) ?? await onlyOrganizationOf(this.host.resolveKernelService);
    let nameable = this.known.get(organizationId);
    if (!nameable) {
      nameable = Promise.all(depths.map(({ userId, depth }) =>
        resolveNameableCompanies(this.host.ql as PostCompaniesEngine, { userId, organizationId, depth })))
        .then((each) => each.reduce(both));
      this.known.set(organizationId, nameable);
    }
    return nameable;
  }

  /** The person's write depth, and beside it the ceiling of an agent that acts for them. */
  private async readDepths(): Promise<Array<{ userId: string | null; depth: NamingDepth }>> {
    const { object, context, permissionSets, delegatorSets, delegatorContext, isPrivate } = this.write;
    const evaluator = this.host.permissionEvaluator;
    const postureOf = async (on: string): Promise<{ isPrivate?: boolean }> =>
      ({ isPrivate: on === object ? isPrivate : (await this.host.getObjectSecurityMeta(on)).isPrivate });
    const depthOf = (of: PermissionSet[], depthOn: (on: string, opts: { isPrivate?: boolean }) => Promise<NamingDepth | undefined>): Promise<NamingDepth> =>
      namingDepthOf(this.host.ql as PostCompaniesEngine, object, {
        modifiesAll: async (on) => evaluator.hasSuperuserWriteBypass(on, of, await postureOf(on)),
        depthOn: async (on) => depthOn(on, await postureOf(on)),
      });
    const [person, sets] = delegatorSets ? [delegatorContext, delegatorSets] : [context, permissionSets];
    const userId = text(person?.userId);
    // A set that states no depth brings none here, whatever object it names: an
    // action's code may write an object the person who started it holds no grant on.
    const own = await depthOf(sets, async (on, opts) => (evaluator.getDeclaredScope('write', on, sets, opts) === undefined
      ? undefined
      : resolveRecordDepth(this.host, 'write', on, person, sets, opts)));
    if (!delegatorSets) return [{ userId, depth: own }];
    return [{ userId, depth: own }, {
      userId, depth: await depthOf(permissionSets, (on, opts) => resolveCeilingDepth(this.host, 'write', on, context, permissionSets, opts)),
    }];
  }
}

function carriesCompany(host: NamingHost, object: string): boolean {
  return recordsNameACompany((host.ql as { getSchema?: (name: string) => unknown } | null | undefined)?.getSchema?.(object));
}

/** Entry `i`: may row `i` of a create name the company it names? `null` where no row has to be judged. */
async function judgeCreatedRows(host: NamingHost, write: CompanyNamingWrite, rows: readonly unknown[]): Promise<boolean[] | null> {
  if (isGuestEnvelope(write.context) || !rows.some(namesCompany) || !carriesCompany(host, write.object)) return null;
  const nameable = new NameableByOrganization(host, write);
  const verdicts: boolean[] = [];
  for (const row of rows) verdicts.push(!namesCompany(row) || admits(await nameable.in(row[ORGANIZATION_FIELD]), row[COMPANY_FIELD]));
  return verdicts;
}

/** Refuse a create in which one row names a company the person does not reach. */
export async function assertCreatedInReachedCompanies(
  host: NamingHost, ctx: PluginContext, write: CompanyNamingWrite, data: unknown,
): Promise<void> {
  const verdicts = await judgeCreatedRows(host, write, Array.isArray(data) ? data : [data]);
  if (verdicts?.includes(false)) throw companyNamingRefusal(ctx, write, 'record_company_assign_denied');
}

/** {@link assertCreatedInReachedCompanies} for what an action's own code creates, judged as the person who started it. */
export async function assertActionCreatesInReachedCompanies(
  host: NamingHost & Pick<AuthzMiddlewareHost, 'resolveOperationPrincipals'>,
  ctx: PluginContext, opCtx: { object: string; operation: string; context: any; data: unknown },
): Promise<void> {
  const { object, operation, data } = opCtx;
  const rows = Array.isArray(data) ? data : [data];
  if (text(opCtx.context?.userId) === null || !rows.some(namesCompany) || !carriesCompany(host, object)) return;
  const context = { ...opCtx.context, isSystem: false };
  const principals = await host.resolveOperationPrincipals(operation, object, context);
  const { isPrivate } = await host.getObjectSecurityMeta(object);
  await assertCreatedInReachedCompanies(host, ctx, { object, operation, context, ...principals, isPrivate }, rows);
}

/**
 * Refuse to move a record to a company the person does not reach, or out of one
 * they do not. `addressed` is the record's id; `readAsCaller` reads it as the caller.
 */
export async function assertMovedBetweenReachedCompanies(
  host: NamingHost, ctx: PluginContext, write: CompanyNamingWrite, change: Row, addressed: string | number | bigint | null,
  readAsCaller: () => Promise<unknown>,
): Promise<void> {
  // A move is by id. The engine takes the column out of any other update.
  if (addressed === null || !carriesCompany(host, write.object)) return;
  const id = typeof addressed === 'bigint' ? String(addressed) : addressed;
  const nameable = new NameableByOrganization(host, write);
  if (text(write.context?.tenantId) !== null && (await nameable.in(undefined)).every) return;
  const ql = host.ql as { findOne(object: string, query: Row): Promise<Row | null>; getSchema(name: string): unknown };
  const ofOrganization = recordsNameAnOrganization(ql.getSchema(write.object));
  const transaction = write.context?.transaction;
  const stored = await ql.findOne(write.object, {
    where: { id },
    fields: ['id', COMPANY_FIELD, ...(ofOrganization ? [ORGANIZATION_FIELD] : [])],
    context: { isSystem: true, ...(transaction !== undefined ? { transaction } : {}) },
  });
  if (!stored) return;
  const present = text(stored[COMPANY_FIELD]);
  const target = change[COMPANY_FIELD];
  if (text(target) === present) return;
  const reached = await nameable.in(stored[ORGANIZATION_FIELD]);
  if ((text(target) === null || admits(reached, target)) && (reached.every || await reached.mayLeave(present))) return;
  if (!(await readAsCaller())) throw recordNotFoundError(write.object, id, write.context);
  throw companyNamingRefusal(ctx, write, 'record_company_unreached');
}

/** One refused row of a write preview, as the engine takes it (`registerWriteWallVerdict`). */
export interface CompanyNamingRowRefusal {
  readonly admitted: false;
  readonly field: string;
  readonly code: string;
  readonly message: string;
}

/**
 * The create's verdict on each row of a write PREVIEW (`ObjectQL.validate()`, the
 * import's dry run), which runs no middleware. `null` where it refuses none, and
 * where the middleware would not come to it.
 */
export async function companyNamingVerdict(
  host: NamingHost & Pick<AuthzMiddlewareHost, 'resolveOperationPrincipals'>,
  ctx: PluginContext, object: string, operation: 'insert' | 'update', context: any, rows: readonly Row[],
): Promise<Array<CompanyNamingRowRefusal | null> | null> {
  if (operation !== 'insert' || !context || typeof context !== 'object' || context.isSystem || context.publicFormGrant) return null;
  if (!rows.some(namesCompany)) return null;
  let principals: Awaited<ReturnType<AuthzMiddlewareHost['resolveOperationPrincipals']>>;
  try {
    principals = await host.resolveOperationPrincipals(operation, object, context);
  } catch {
    return null;
  }
  const { isPrivate } = await host.getObjectSecurityMeta(object);
  const write: CompanyNamingWrite = { object, operation, context, ...principals, isPrivate };
  const verdicts = await judgeCreatedRows(host, write, rows);
  if (!verdicts?.includes(false)) return null;
  const refusal = companyNamingRefusal(ctx, write, 'record_company_assign_denied');
  return verdicts.map((admitted) => (admitted ? null : {
    admitted: false, field: refusal.field, code: refusal.code, message: refusal.userMessage ?? refusal.message,
  }));
}
