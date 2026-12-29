// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44086, ADR-0117] What a form asks about the company of a record it is about
 * to create, or to move: which company the insert would derive, and which ones
 * there are to choose from.
 *
 * ## The default
 *
 * The insert's own derivation (`stampOwningCompanies`), run on a copy that is
 * never stored, so a form and the record it saves cannot disagree. Two things
 * are asked first, as the CALLER, because the answer is handed to them while the
 * insert's never is:
 *
 *  - the master or the source documents the record names. One the caller cannot
 *    read counts as not filled, exactly as one that does not exist, so nobody
 *    learns the company of a record they cannot see (the insert itself is
 *    refused by the reference check). One they can read without its company
 *    gives no answer;
 *  - an owner other than the caller. One whose department the caller cannot read
 *    gives no answer, and the form asks the person to choose.
 *
 * A company the caller cannot read is not named either. Whether they may read
 * the column on the object itself, and create such a record, is the route's to
 * ask (`packages/rest/src/move-company-routes.ts`).
 *
 * A system context and a guest get no answer: neither fills in a form.
 *
 * ## The choice
 *
 * The companies of the organization that the caller can read, each judged by the
 * write's own rule (`stampOwningCompanies` on a row that names it): never the
 * top unit of a group, never a unit of another organization. And of those, the
 * ones the caller may name on the object ([#46272], {@link nameableOwningCompanies}):
 * the rule the authorization step refuses a create and a move by, over the write
 * depth the `security` service answers. A kernel without that service limits
 * nothing, here as on the write.
 */

import {
  EVERY_COMPANY_NAMEABLE,
  namingDepthOf,
  resolveNameableCompanies,
  type NameableCompanies,
  type NamingDepth,
  type PostCompaniesEngine,
} from '@objectstack/core';
import { referenceTargetOf, resolveInjectedSystemColumns } from '@objectstack/spec/data';
import type { ISecurityService, Logger } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import { SECURITY_SERVICE_SOURCE_SLOT, type ObjectQL } from './engine.js';
import { isReadRefusal } from './engine-file-reference-hydration.js';
import { resolveMasterDetailRelation } from './master-detail.js';
import { callerMayNameOwningCompany, stampOwningCompanies, type OwningCompanyHost } from './owning-company-stamp.js';
import { ValidationError } from './validation/record-validator.js';

const COMPANY_FIELD = SystemFieldName.OWNING_COMPANY_ID;
const UNIT_OBJECT = 'sys_business_unit';
const USER_OBJECT = 'sys_user';
const PRIMARY_UNIT_FIELD = 'primary_business_unit_id';

type Row = Record<string, unknown>;

function idOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function hostOf(engine: ObjectQL): OwningCompanyHost {
  return { getObject: (name) => engine.getSchema(name), find: (object, query) => engine.find(object, query as never) };
}

/** The row with this id as the caller reads it, or `undefined`: not there, not theirs to see, or a read refused as a whole. */
async function readAsCaller(
  engine: ObjectQL, object: string, id: string, fields: string[], context: ExecutionContext, logger: Logger,
): Promise<Row | undefined> {
  if (!engine.getSchema(object)) return undefined;
  try {
    const [row] = await engine.find(object, { where: { id }, fields, limit: 1, context });
    return row as Row | undefined;
  } catch (error) {
    if (!isReadRefusal(error)) throw error;
    logger.debug(`the caller's read of '${object}' was refused, so it gives no default company`, {
      object, error: (error as Error)?.message ?? String(error),
    });
    return undefined;
  }
}

/** The lookups the derivation may ask: the declared sources, else the one master. */
function askedLookups(schema: unknown): string[] {
  const declared = (schema as { owningCompany?: { inheritFrom?: unknown } }).owningCompany?.inheritFrom;
  if (Array.isArray(declared)) return declared.filter((field): field is string => typeof field === 'string');
  const master = resolveMasterDetailRelation(schema as never);
  return master ? [master.fk] : [];
}

/** The company an insert of `record` by this caller would be marked with, or `null` where it would have none. */
export async function defaultOwningCompany(
  engine: ObjectQL, object: string, record: Row, context: ExecutionContext, logger: Logger,
): Promise<string | null> {
  const schema = engine.getSchema(object) as { fields?: Record<string, unknown> } | undefined;
  if (!schema || context.isSystem || !callerMayNameOwningCompany(schema, context)) return null;
  const draft: Row = {};
  for (const field of askedLookups(schema)) {
    const id = idOf(record[field]);
    const target = id === undefined ? undefined : referenceTargetOf(schema.fields?.[field]);
    if (id === undefined || !target) continue;
    const marked = resolveInjectedSystemColumns(engine.getSchema(target)).owningCompany;
    const source = await readAsCaller(engine, target, id, ['id', ...(marked ? [COMPANY_FIELD] : [])], context, logger);
    if (!source) continue;
    if (marked && !(COMPANY_FIELD in source)) return null;
    draft[field] = id;
  }
  const owner = idOf(record[SystemFieldName.OWNER_ID]);
  let asker = context;
  if (owner !== undefined && owner !== idOf(context.userId)) {
    const person = await readAsCaller(engine, USER_OBJECT, owner, ['id', PRIMARY_UNIT_FIELD], context, logger);
    if (person && PRIMARY_UNIT_FIELD in person) draft[SystemFieldName.OWNER_ID] = owner;
    // Nobody to answer for: not the caller either, whose company the insert would not take.
    else asker = { ...context, userId: undefined };
  }
  const organizationId = idOf(record[SystemFieldName.ORGANIZATION_ID]);
  await stampOwningCompanies(hostOf(engine), schema, [{ row: draft, organizationId }], asker);
  const company = idOf(draft[COMPANY_FIELD]);
  return company !== undefined && await readAsCaller(engine, UNIT_OBJECT, company, ['id'], context, logger) ? company : null;
}

type WriteDepthSource = Partial<Pick<ISecurityService, 'resolveWriteDepth' | 'resolveWriteScope' | 'hasWriteBypass' | 'canWriteObject'>>;

/**
 * The caller's write depth that counts on `object` (`namingDepthOf`), as the
 * `security` service tells it, or `undefined` where the kernel gives none that
 * answers a depth. The platform's service answers `own` where it cannot read a
 * depth, so the list gets shorter, never longer. One that throws is not caught
 * here. Either way the write judges by its own reading.
 */
async function writeDepthOf(engine: ObjectQL, object: string, context: ExecutionContext): Promise<NamingDepth | undefined> {
  const source = (engine as unknown as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT];
  let registered: WriteDepthSource | undefined;
  try {
    registered = typeof source === 'function' ? await source() : undefined;
  } catch {
    // Not registered: nothing limits a write in this kernel either.
    return undefined;
  }
  const service = registered;
  if (typeof service?.resolveWriteDepth !== 'function' && typeof service?.resolveWriteScope !== 'function') return undefined;
  return namingDepthOf(engine as unknown as PostCompaniesEngine, object, {
    modifiesAll: async (on) => await service.hasWriteBypass?.(on, context as never) === true,
    depthOn: async (on) => {
      const depth: NamingDepth = service.resolveWriteDepth
        ? await service.resolveWriteDepth(on, context as never)
        : { scope: await service.resolveWriteScope!(on, context as never) };
      // The service answers `org` for an object none of the caller's sets names: that is no scope on the master.
      const unstated = on !== object && depth.scope === 'org' && await service.canWriteObject?.(on, 'update', context as never) === false;
      return unstated ? undefined : depth;
    },
  });
}

/**
 * The companies this caller may name on `object`, whether or not they can read
 * them. One who acts for a person has that person's own companies, whatever
 * either's depth. `organizationId`: the record's, where the context names none.
 */
export async function nameableOwningCompanies(
  engine: ObjectQL, object: string, options: { organizationId?: string; context: ExecutionContext },
): Promise<NameableCompanies> {
  const { context } = options;
  const depth = await writeDepthOf(engine, object, context);
  if (!depth) return EVERY_COMPANY_NAMEABLE;
  const userId = idOf(context.onBehalfOf?.userId) ?? idOf(context.userId);
  const organizationId = idOf(context.tenantId) ?? options.organizationId ?? null;
  return resolveNameableCompanies(engine as unknown as PostCompaniesEngine, { userId, organizationId, depth });
}

/** The companies this caller may put a record of `object` in, by name. `organizationId`: the record's, where the context names none. */
export async function owningCompanyTargets(
  engine: ObjectQL, object: string, options: { organizationId?: string; context: ExecutionContext },
): Promise<Array<{ id: string; name: string }>> {
  const { context, organizationId } = options;
  const schema = engine.getSchema(object);
  if (!schema || !callerMayNameOwningCompany(schema, context) || !engine.getSchema(UNIT_OBJECT)) return [];
  const organization = idOf(context.tenantId) ?? organizationId ?? null;
  const units = await engine.find(UNIT_OBJECT, {
    where: { kind: 'company', [SystemFieldName.ORGANIZATION_ID]: organization },
    fields: ['id', 'name'],
    context,
  }) as Row[];
  const refuse = await stampOwningCompanies(
    hostOf(engine), schema, units.map((unit) => ({ row: { [COMPANY_FIELD]: String(unit.id) }, organizationId })), context,
  );
  const allowed = (index: number): boolean => {
    try {
      refuse?.(index, undefined);
      return true;
    } catch (err) {
      if (err instanceof ValidationError) return false;
      throw err;
    }
  };
  const companies = units.filter((_, index) => allowed(index));
  if (companies.length === 0) return [];
  const nameable = await nameableOwningCompanies(engine, (schema as { name?: string }).name ?? object, options);
  return companies
    .filter((unit) => nameable.names(String(unit.id)))
    .map((unit) => ({ id: String(unit.id), name: idOf(unit.name) ?? String(unit.id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
