// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] `SecurityPlugin#describeCompanyCoverage`: which companies the
 * posts of the caller's organization cover, for the screens that assign a post
 * and show a person's access. The contract is the spec's
 * `ISecurityService.describeCompanyCoverage` docblock.
 *
 * Which companies a post covers is `resolveCompanyCoverages`
 * (`@objectstack/core`) and nothing here. This module decides who is told:
 *
 *  - a unit, to a caller whose OWN read of `sys_business_unit` returns it. So a
 *    delegated administrator is told about the units they administer, and an
 *    external member about none;
 *  - a person, to a caller explain's gate admits ({@link describableAmong}), and
 *    to the person;
 *  - a company's name, as a unit. A covered company the caller may not read is
 *    listed without its name, because leaving it out would say the post covers less.
 */
import { resolveCompanyCoverages, type CompanyCoverage } from '@objectstack/core';
import type { CompanyCoverageAnswer, PostCompanyCoverage } from '@objectstack/spec/contracts';
import type { CompanyCoverageRequest } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { isPermissionDeniedError } from './errors.js';
import { describableAmong } from './security-plugin-explain-access.js';

const SYSTEM_CTX = { isSystem: true } as const;
const UNIT_OBJECT = 'sys_business_unit';
/** The most ids one read names. */
const IN_CHUNK = 500;

/** The `SecurityPlugin` members {@link describeCompanyCoverage} reads, each typed AS the class member. */
export interface CompanyCoverageHost {
  readonly delegatedAdminGate: SecurityPlugin['delegatedAdminGate'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
}

/** The names of the units among `ids` that the caller's own read returns, by id. A refused read returns none; any other fault throws. */
async function readableUnitNames(ql: any, ids: readonly string[], organizationId: string, callerContext: any): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (typeof ql?.getSchema === 'function' && !ql.getSchema(UNIT_OBJECT)) return names;
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    try {
      const rows = await ql.find(UNIT_OBJECT, {
        where: { id: { $in: ids.slice(i, i + IN_CHUNK) }, organization_id: organizationId },
        fields: ['id', 'name'],
        context: callerContext,
      });
      for (const row of Array.isArray(rows) ? rows : []) names.set(String(row.id), String(row.name ?? ''));
    } catch (error) {
      if (!isPermissionDeniedError(error)) throw error;
      return names;
    }
  }
  return names;
}

/** Those of `userIds` that name a user. A failed read throws: it is not "no such user". */
async function existingUsers(ql: any, userIds: ReadonlySet<string>): Promise<Set<string>> {
  if (userIds.size === 0) return new Set();
  const rows = await ql.find('sys_user', { where: { id: { $in: [...userIds] } }, fields: ['id'], context: SYSTEM_CTX });
  return new Set((Array.isArray(rows) ? rows : []).map((row: any) => String(row.id)));
}

/** The body of `SecurityPlugin#describeCompanyCoverage`; the spec member's docblock is its contract. */
export async function describeCompanyCoverage(
  this: CompanyCoverageHost,
  request: CompanyCoverageRequest,
  callerContext?: any,
): Promise<CompanyCoverageAnswer> {
  const unitIds = request.unitIds ?? [];
  const userIds = request.userIds ?? [];
  const organizationId = typeof callerContext?.tenantId === 'string' && callerContext.tenantId !== '' ? callerContext.tenantId : null;
  if (organizationId === null) {
    return {
      organizationId,
      units: unitIds.map((unitId) => ({ unitId, coverage: null })),
      users: userIds.map((userId) => ({ userId, coverage: null })),
      companies: [],
    };
  }

  const others = [...new Set(userIds)].filter((id) => id !== callerContext.userId);
  const [names, told] = await Promise.all([
    readableUnitNames(this.ql, [...new Set(unitIds)], organizationId, callerContext),
    // Whether a person exists is asked only of those the gate admits, so nobody else learns it.
    others.length > 0
      ? describableAmong.call(this, others, callerContext).then((admitted) => existingUsers(this.ql, admitted))
      : new Set<string>(),
  ]);
  const mayRead = (userId: string) => userId === callerContext.userId || told.has(userId);
  const coverage = await resolveCompanyCoverages(this.ql, {
    organizationId,
    unitIds: names.keys(),
    userIds: userIds.filter(mayRead),
  });

  const companyIds = new Set<string>();
  const said = ({ companies }: CompanyCoverage): PostCompanyCoverage => {
    for (const id of companies) companyIds.add(id);
    return { companyIds: [...companies] };
  };
  const units = unitIds.map((unitId) => ({ unitId, coverage: names.has(unitId) ? said(coverage.ofUnit(unitId)) : null }));
  const users = userIds.map((userId) => ({ userId, coverage: mayRead(userId) ? said(coverage.ofUser(userId)) : null }));

  const unnamed = [...companyIds].filter((id) => !names.has(id));
  for (const [id, name] of await readableUnitNames(this.ql, unnamed, organizationId, callerContext)) names.set(id, name);
  const companies = [...companyIds]
    .map((id) => ({ id, name: names.get(id) || null }))
    .sort((a, b) => (a.name ?? '\uffff').localeCompare(b.name ?? '\uffff') || (a.id < b.id ? -1 : 1));
  return { organizationId, units, users, companies };
}
