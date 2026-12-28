// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Private-hierarchy tenant-scoping gate (defense-in-depth).
 *
 * WHY. The {@link HierarchyScopeResolver} is what turns a hierarchy
 * `readScope` (`unit` / `unit_and_below` / `own_and_reports`) into real
 * record visibility: it widens a private object's owner-match from `[me]` to a
 * set of hierarchy-relative owners. Cross-TENANT isolation for that widened set
 * is normally provided by two independent layers — the resolver now builds the
 * owner set tenant-correctly (see resolver.ts), AND the platform's Layer-0
 * org-isolation filter drops any record whose `organization_id` is not the
 * caller's. Layer 0 is INERT for an object that has **no `organization_id`
 * column** (there is nothing to filter on). So a *private, hierarchy-scoped*
 * object that is **not tenant-scoped** relies entirely on the owner set being
 * tenant-correct — a single defense, not two. This gate fails such an object
 * CLOSED at author/boot time: a private object granted a hierarchy scope MUST
 * carry an `organization_id` column, or it is a misconfiguration.
 *
 * This is a pure `(stack) => Finding[]` validator (same normalized-stack input
 * contract as the `validateSecurityPosture` lint — works pre- or
 * post-zod-parse). It is wired at boot (`hierarchy-wiring.ts`) as
 * a belt-and-braces assertion and is exported for CI/lint use.
 */

import { platformProvisionsStorage, unprovisionedInjectedColumns } from '@objectstack/metadata-core';
import { splitSharingModel } from '@objectstack/spec/data';
import { isPlatformObjectSchema } from '../sharing-service.js';

export const SECURITY_PRIVATE_HIERARCHY_NOT_TENANT_SCOPED =
  'security-private-hierarchy-not-tenant-scoped';

export interface TenantScopeFinding {
  severity: 'error';
  rule: typeof SECURITY_PRIVATE_HIERARCHY_NOT_TENANT_SCOPED;
  /** Human-readable location, e.g. `object "deal"`. */
  where: string;
  /** Config path, e.g. `permissions[2].objects.deal.readScope`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

/** The hierarchy scopes that the hierarchy resolver widens. */
const HIERARCHY_SCOPES = new Set(['unit', 'unit_and_below', 'own_and_reports']);
const ORG_FIELD = 'organization_id';

/** Coerce a collection (array or name-keyed map) to an array of records. */
function asArray(v: unknown): AnyRec[] {
  if (Array.isArray(v)) return v as AnyRec[];
  if (v && typeof v === 'object') {
    return Object.entries(v as AnyRec).map(([name, def]) => ({ name, ...(def as AnyRec) }));
  }
  return [];
}

function sharingModelOf(obj: AnyRec): unknown {
  return obj.sharingModel ?? (obj.security as AnyRec | undefined)?.sharingModel;
}

/**
 * Is the object PRIVATE? Mirrors the runtime's fail-closed OWD default
 * (ADR-0090 D1): an unset `sharingModel` resolves to `private`, and any
 * non-canonical value also fails closed to `private`. So "private" = unset OR
 * any value whose bucket is `private`, one that "own company" reads included
 * (`splitSharingModel`, `@objectstack/spec/data`).
 */
function isPrivate(obj: AnyRec): boolean {
  const m = sharingModelOf(obj);
  if (m == null) return true; // D1: unset → private
  return splitSharingModel(m).bucket === 'private';
}

/** Does the object declare an `organization_id` field (any field form)? */
function declaresOrgColumn(obj: AnyRec): boolean {
  const fields = obj.fields;
  if (Array.isArray(fields)) {
    return fields.some((f) => f && typeof f === 'object' && (f as AnyRec).name === ORG_FIELD);
  }
  if (fields && typeof fields === 'object') {
    return Object.prototype.hasOwnProperty.call(fields, ORG_FIELD);
  }
  return false;
}

/**
 * Does the object live OUTSIDE the engine's own DDL — an external/datasource-
 * mapped table the engine did not create and does not inject system columns
 * into? Only these can genuinely lack `organization_id` while their metadata
 * stays silent about it.
 */
function isEngineUnmanaged(obj: AnyRec): boolean {
  if (!platformProvisionsStorage(obj)) return true;
  const ds = obj.datasource;
  return typeof ds === 'string' && ds !== '' && ds !== 'default';
}

/**
 * Is the object tenant-scoped — i.e. does its physical table carry
 * `organization_id`?
 *
 * ⛔ Declared fields are NOT the physical schema. The engine INJECTS
 * `organization_id` (with the other system columns) into every object it
 * registers, and app authors therefore never declare it, so reading only
 * `obj.fields` would report a healthy table as org-less.
 *
 * So the predicate is: an ENGINE-MANAGED object has the column by construction
 * (injection); only an external/datasource-mapped table — whose schema the
 * engine does not control — must DECLARE it to count as scoped.
 *
 * The registry adds its definition to an external object too, where no column
 * stands behind it: that one is not the author's declaration.
 */
function hasOrgColumn(obj: AnyRec): boolean {
  if (declaresOrgColumn(obj)) return !unprovisionedInjectedColumns(obj).includes(ORG_FIELD);
  return !isEngineUnmanaged(obj);
}

/**
 * Does a set's `'*'` entry reach the object? Mirrors the permission evaluator
 * (ADR-0066 D2): an object with `access.default: 'private'` takes a set's own
 * entry for it and no plain wildcard.
 */
function takesWildcard(obj: AnyRec): boolean {
  return (obj.access as AnyRec | undefined)?.default !== 'private';
}

/** The hierarchy scope (read or write) a permission entry grants for an object, if any. */
function hierarchyScopeOf(perm: AnyRec): { kind: 'readScope' | 'writeScope'; scope: string } | undefined {
  const rs = perm.readScope;
  if (typeof rs === 'string' && HIERARCHY_SCOPES.has(rs)) return { kind: 'readScope', scope: rs };
  const ws = perm.writeScope;
  if (typeof ws === 'string' && HIERARCHY_SCOPES.has(ws)) return { kind: 'writeScope', scope: ws };
  return undefined;
}

/**
 * Validate that every private object granted a hierarchy scope is tenant-scoped
 * (has an `organization_id` column). Returns fail-closed `error` findings; an
 * empty array means the stack is clean.
 *
 * A finding is raised at most once per (object, permission-set entry) that pairs
 * a hierarchy scope with a private, org-less object.
 */
export function validatePrivateHierarchyTenantScoping(stack: AnyRec): TenantScopeFinding[] {
  const findings: TenantScopeFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;

  const objects = asArray(stack.objects);
  const permissionSets = asArray(stack.permissions);

  // Objects that are private AND not tenant-scoped — the at-risk set. System
  // objects are excluded: the platform's own `sys_*` tables are isolated by
  // dedicated mechanisms (RLS / bypass lists), not app-authored OWD + scope.
  const atRisk = new Map<string, AnyRec>();
  for (const obj of objects) {
    if (!obj || typeof obj !== 'object' || isPlatformObjectSchema(obj)) continue;
    if (!isPrivate(obj)) continue;
    if (hasOrgColumn(obj)) continue;
    const name = typeof obj.name === 'string' ? obj.name : '';
    if (name) atRisk.set(name, obj);
  }
  if (atRisk.size === 0) return findings;

  for (let i = 0; i < permissionSets.length; i++) {
    const ps = permissionSets[i];
    if (!ps || typeof ps !== 'object') continue;
    const psName = typeof ps.name === 'string' ? ps.name : `(permission set ${i})`;
    const objectsMap = (ps.objects && typeof ps.objects === 'object' ? ps.objects : {}) as AnyRec;
    for (const [objName, obj] of atRisk) {
      // A set's own entry for the object decides, else its wildcard.
      const key = objectsMap[objName] ? objName : '*';
      if (key === '*' && !takesWildcard(obj)) continue;
      const hit = hierarchyScopeOf((objectsMap[key] ?? {}) as AnyRec);
      if (!hit) continue;
      findings.push({
        severity: 'error',
        rule: SECURITY_PRIVATE_HIERARCHY_NOT_TENANT_SCOPED,
        where: `object "${objName}"`,
        path: `permissions[${i}].objects.${key}.${hit.kind}`,
        message:
          `permission set "${psName}" grants ${hit.kind} '${hit.scope}' on private object "${objName}", ` +
          `but "${objName}" has no '${ORG_FIELD}' column. A hierarchy scope widens the owner-match to ` +
          `hierarchy-relative owners; with no '${ORG_FIELD}' the platform's Layer-0 tenant-isolation ` +
          `filter is inert, so cross-tenant records owned by a same-name owner id could leak. This ` +
          `object must be tenant-scoped or it must not be granted a hierarchy scope (fail-closed).`,
        hint:
          `Add an '${ORG_FIELD}' lookup field to "${objName}" (tenant scope, auto-stamped in ` +
          `multi-tenant), or replace the hierarchy ${hit.kind} with 'own' / 'org', or make the object ` +
          `non-private.`,
      });
    }
  }

  return findings;
}
