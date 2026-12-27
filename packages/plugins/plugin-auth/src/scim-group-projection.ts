// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The SCIM group → permission-set projection: what an identity provider's
 * group membership grants on this deployment (ADR-0134 D4's group seam,
 * filled for ordinary permission sets only).
 *
 * ## The vendor seam
 *
 * `@better-auth/scim` (1.7.12) calls `scim({ projection })` on every user
 * mutation and every group membership change, inside the SCIM transaction:
 *
 * - `roles.map` turns one (connection, group) into opaque role slugs. Here a
 *   slug is the NAME of the permission set a `sys_idp_group_mapping` row gives,
 *   for each admitted row whose source is that connection and whose group key
 *   matches the group: its `group_external_id` against the group's `externalId`
 *   when the row names one, else its `group_display_name` against the group's
 *   `displayName`. An unmapped group maps to nothing and grants nothing. The
 *   vendor stores the slug in `sys_scim_projection_grant.role`, which people
 *   read, so it names the set the way `sys_user_permission_set` does (ADR-0131
 *   D4) and still says what was granted once the mapping is gone (#43518).
 * - `roles.exists` confirms a slug is still the set of a mapping row of that
 *   connection that names an organization and whose set is still inside the
 *   organization boundary. A set whose definition grew an administrator bit
 *   after the mapping was saved is not granted (said once, at `warn`): an
 *   identity provider's group never confers administrator standing.
 * - `reconcileUser` receives the user's COMPLETE desired grant set and makes
 *   `sys_user_permission_set` agree with it, idempotently. A slug names a set
 *   and not a mapping, so each grant is taken back to its mapping rows by the
 *   group that made it ({@link grantMappingIds}). It asks the same question as
 *   `exists` again before every insert, so the boundary does not depend on the
 *   vendor having called `exists` on that path, and it never writes a grant
 *   without an organization.
 *
 * ## Which grants are the projection's
 *
 * A grant the projection writes carries `reason` = {@link scimGroupProjectionReason}
 * for its provisioning domain, the same way the organization-admin reconcile
 * marks its own (`auto-org-admin-grant.ts`). Reconcile removes only rows that
 * carry that exact marker, so a grant an administrator made by hand is never
 * touched, even when it names the same set. A desired set the user already
 * holds in that organization through any other row is not written again (the
 * grant table is unique on user, set and organization).
 *
 * ## Why the engine and not `context.database`
 *
 * The vendor's transaction adapter cannot address `sys_user_permission_set`
 * (BetterAuthError "Model not found in schema", which turned every SCIM write
 * into a 500 when tried). The ObjectQL engine can, and its writes join the SCIM
 * request's engine transaction (`objectql-adapter.ts`, `scimRequestScope`), so
 * a refused grant rolls the whole SCIM mutation back. Writes run as the system
 * with the SCIM connection as actor (`authSystemWriteContext()`, so the audit
 * row says `svc:scim:CONNECTION_ID`), and an engine refusal is rethrown as the
 * vendor's `APIError` with its own status (`withValidationErrorMapping`): the
 * vendor passes an `APIError` through to the identity provider and turns any
 * other throw into a SCIM 500, which an IdP retries forever.
 *
 * ## One model, two sources
 *
 * An SSO provider's group claim reads the same `sys_idp_group_mapping` rows
 * (`source_kind: 'sso'`, `source_id` = the provider id) through the same
 * matcher, the same admission ({@link createMappingAdmission}) and the same
 * reconcile ({@link reconcileMappedGrants}), with a marker of its own; see
 * `sso-group-projection.ts`. Each source removes only the grants carrying its
 * own marker, so neither ever takes away a grant the other made.
 */

import type { IDataEngine } from '@objectstack/core';
import type { SCIMProjection, SCIMProjectedUserState } from '@better-auth/scim';
import { withSystemContext, withValidationErrorMapping } from './objectql-adapter.js';

/** The mapping object the projection reads (platform-objects/identity). */
export const IDP_GROUP_MAPPING_OBJECT = 'sys_idp_group_mapping';

/** The grant table the projection writes (plugin-security). */
const GRANT_OBJECT = 'sys_user_permission_set';

/** The groups SCIM connections push (`@better-auth/scim` `scimGroup`). */
const SCIM_GROUP_OBJECT = 'sys_scim_group';

/** The vendor's record of what it projected (`@better-auth/scim` `scimProjectionGrant`). */
const PROJECTION_GRANT_OBJECT = 'sys_scim_projection_grant';

/** The `source_kind` of a mapping row pushed by a SCIM connection. */
export const SCIM_MAPPING_SOURCE_KIND = 'scim';

/** The `source_kind` of a mapping row whose group arrives as an SSO provider's sign-in claim. */
export const SSO_MAPPING_SOURCE_KIND = 'sso';

/** What sends a mapped group: a SCIM connection, or an SSO provider at sign-in. */
export type IdpGroupMappingSourceKind = typeof SCIM_MAPPING_SOURCE_KIND | typeof SSO_MAPPING_SOURCE_KIND;

/** The machine prefix of every grant the projection writes. */
export const SCIM_GROUP_PROJECTION_REASON_PREFIX = 'scim-group-projection';

/** The `reason` a projected grant carries: the marker plus the provisioning domain it was projected for. */
export function scimGroupProjectionReason(provisioningDomainId: string): string {
  return `${SCIM_GROUP_PROJECTION_REASON_PREFIX}: provisioning domain '${provisioningDomainId}'`;
}

/** The machine prefix of every grant an SSO provider's group claim projects. */
export const SSO_GROUP_PROJECTION_REASON_PREFIX = 'sso-group-projection';

/** The `reason` an SSO-projected grant carries: the marker plus the provider whose sign-in projected it. */
export function ssoGroupProjectionReason(providerId: string): string {
  return `${SSO_GROUP_PROJECTION_REASON_PREFIX}: provider '${providerId}'`;
}

/** The security service member that judges a set against the organization boundary. */
export interface OrganizationBoundaryJudge {
  organizationBoundaryFailure(setName: string): Promise<string | null>;
}

export interface ScimGroupProjectionDeps {
  getEngine: () => IDataEngine | null | undefined;
  /** Resolved per call: the security plugin starts after this one. */
  boundary: () => Promise<OrganizationBoundaryJudge | undefined>;
  warn: (message: string) => void;
}

export interface MappingRow {
  id?: unknown;
  source_id?: unknown;
  group_external_id?: unknown;
  group_display_name?: unknown;
  permission_set?: unknown;
  organization_id?: unknown;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

function registered(engine: IDataEngine, object: string): boolean {
  const getSchema = (engine as unknown as { getSchema?: (name: string) => unknown }).getSchema;
  return typeof getSchema !== 'function' || Boolean(getSchema.call(engine, object));
}

function rowsOf(result: unknown): Record<string, unknown>[] {
  return Array.isArray(result) ? (result as Record<string, unknown>[]) : [];
}

/** The mapping rows of one source: a SCIM connection, or an SSO provider. */
export async function sourceMappings(
  engine: IDataEngine,
  kind: IdpGroupMappingSourceKind,
  sourceId: string,
): Promise<MappingRow[]> {
  if (!registered(engine, IDP_GROUP_MAPPING_OBJECT)) return [];
  return rowsOf(
    await withSystemContext(engine).find(IDP_GROUP_MAPPING_OBJECT, {
      where: { source_kind: kind, source_id: sourceId },
    }),
  );
}

/** The mapping rows of one SCIM connection. */
const connectionMappings = (engine: IDataEngine, connectionId: string) =>
  sourceMappings(engine, SCIM_MAPPING_SOURCE_KIND, connectionId);

/** Does mapping `row` name `group`? By external id when the row names one, else by display name. */
export function mappingMatchesGroup(row: MappingRow, group: { externalId?: string; displayName: string }): boolean {
  const externalId = text(row.group_external_id);
  if (externalId) return externalId === (group.externalId ?? '');
  const displayName = text(row.group_display_name);
  return displayName !== '' && displayName === group.displayName;
}

/** How a refusal names a mapping's source, per kind. */
const SOURCE_WORDS: Record<IdpGroupMappingSourceKind, { label: string; source: string; owner: string }> = {
  scim: { label: 'SCIM', source: 'connection', owner: 'the connection\'s credential belongs to an organization' },
  sso: { label: 'SSO', source: 'provider', owner: 'the provider belongs to an organization' },
};

/** The admission both sources ask before a mapping may grant: see {@link createMappingAdmission}. */
export type MappingAdmission = (row: MappingRow) => Promise<boolean>;

/**
 * May mapping `row` grant now? Only a row that names an organization and a set
 * still inside the organization boundary, judged by the `security` service's
 * own predicate; with no such service, nothing is shown inside the boundary and
 * nothing is granted (fail closed). A refusal grants nothing and is warned once
 * per mapping.
 */
export function createMappingAdmission(
  deps: Pick<ScimGroupProjectionDeps, 'boundary' | 'warn'>,
  kind: IdpGroupMappingSourceKind,
): MappingAdmission {
  const warned = new Set<string>();
  const words = SOURCE_WORDS[kind];
  return async (row) => {
    const mappingId = text(row.id);
    let refusal: string | null;
    if (!text(row.organization_id)) {
      refusal = 'it names no organization, so its grant would belong to no organization. Delete the mapping and '
        + `save it again once ${words.owner}`;
    } else {
      const judge = await deps.boundary();
      const failure = judge
        ? await judge.organizationBoundaryFailure(text(row.permission_set))
        : 'the security service is not composed, so no set can be shown to be inside the organization boundary';
      refusal = failure === null
        ? null
        : `${failure}. An identity provider group never grants administrator standing. Delete the mapping, or map an ordinary permission set`;
    }
    if (refusal === null) return true;
    if (!warned.has(mappingId)) {
      warned.add(mappingId);
      deps.warn(`[auth] ${words.label} group mapping ${mappingId} (${words.source} '${text(row.source_id)}') grants nothing: ${refusal}.`);
    }
    return false;
  };
}

/** Build the `projection` member of `scim({ … })`. */
export function createScimGroupProjection(deps: ScimGroupProjectionDeps): SCIMProjection {
  const engineOrThrow = (): IDataEngine => {
    const engine = deps.getEngine();
    if (!engine) throw new Error('[auth] SCIM group projection: no data engine to read mappings or write grants through');
    return engine;
  };

  /**
   * Asked by `roles.exists` AND again by `reconcileUser` before every insert,
   * so the boundary holds on any vendor path, whether or not it consulted
   * `exists` first.
   */
  const admits = createMappingAdmission(deps, SCIM_MAPPING_SOURCE_KIND);

  return {
    roles: {
      async map(input) {
        const rows = await connectionMappings(engineOrThrow(), input.connectionId);
        const sets = new Set<string>();
        for (const row of rows) {
          // Two rows of one connection may name one set. Admission is asked per
          // row here, because `exists` is asked per set and cannot tell them apart.
          if (mappingMatchesGroup(row, input.source) && (await admits(row))) sets.add(text(row.permission_set));
        }
        return [...sets];
      },
      async exists(input) {
        const rows = await connectionMappings(engineOrThrow(), input.connectionId);
        for (const row of rows) {
          if (text(row.permission_set) === input.role && (await admits(row))) return true;
        }
        return false;
      },
    },
    reconcileUser: (state) => reconcileProjectedGrants(engineOrThrow(), state, admits),
  };
}

/**
 * The mapping rows behind the vendor's desired grants. A grant carries the group
 * that made it and the set's name, so its mappings are the rows of THAT group's
 * connection that match the group and name the set. The connection is read from
 * the group row and never guessed from the user's sources: one provisioning
 * domain can hold several connections, and another connection's mapping may name
 * the same group and set for a different organization. A group that is not stored
 * grants nothing.
 */
async function grantMappingIds(engine: IDataEngine, grants: SCIMProjectedUserState['grants']): Promise<string[]> {
  if (grants.length === 0) return [];
  const groups = rowsOf(
    await withSystemContext(engine).find(SCIM_GROUP_OBJECT, {
      where: { id: { $in: [...new Set(grants.map((grant) => grant.source.id))] } },
      fields: ['id', 'connection_id'],
    }),
  );
  const connectionOf = new Map(groups.map((group) => [text(group.id), text(group.connection_id)]));
  const rowsByConnection = new Map<string, MappingRow[]>();
  const ids = new Set<string>();
  for (const grant of grants) {
    const connectionId = connectionOf.get(grant.source.id);
    if (!connectionId) continue;
    let rows = rowsByConnection.get(connectionId);
    if (!rows) {
      rows = await connectionMappings(engine, connectionId);
      rowsByConnection.set(connectionId, rows);
    }
    for (const row of rows) {
      if (text(row.permission_set) === grant.role && mappingMatchesGroup(row, grant.source)) ids.add(text(row.id));
    }
  }
  return [...ids];
}

/**
 * Name the set in every projection record still holding its mapping's id, which
 * is what `role` held before #43518. Run at boot; a record already naming its
 * set is not read again. It changes no grant: the vendor compares records by
 * their `grant_key`, so the next push of the group replaces the record once. A
 * record whose mapping is gone keeps the id, because nothing stored says which
 * set it stood for. Returns how many mappings had records to rewrite.
 */
export async function nameProjectedPermissionSets(engine: IDataEngine): Promise<number> {
  if (!registered(engine, IDP_GROUP_MAPPING_OBJECT) || !registered(engine, PROJECTION_GRANT_OBJECT)) return 0;
  const system: IDataEngine = withSystemContext(engine);
  const mappings = rowsOf(
    await system.find(IDP_GROUP_MAPPING_OBJECT, {
      where: { source_kind: SCIM_MAPPING_SOURCE_KIND },
      fields: ['id', 'permission_set'],
    }),
  );
  const setOf = new Map(mappings.map((mapping) => [text(mapping.id), text(mapping.permission_set)]));
  if (setOf.size === 0) return 0;
  // One read for every mapping: `role` carries no index.
  const stale = rowsOf(await system.find(PROJECTION_GRANT_OBJECT, { where: { role: { $in: [...setOf.keys()] } }, fields: ['role'] }));
  let named = 0;
  for (const mappingId of new Set(stale.map((record) => text(record.role)))) {
    const set = setOf.get(mappingId);
    if (!set) continue;
    await system.update(PROJECTION_GRANT_OBJECT, { role: set }, { where: { role: mappingId }, multi: true, context: { isSystem: true } });
    named += 1;
  }
  return named;
}

/**
 * Make the user's projected grants for this provisioning domain equal the
 * vendor's desired set: {@link reconcileMappedGrants} with this domain's marker.
 */
export async function reconcileProjectedGrants(
  engine: IDataEngine,
  state: SCIMProjectedUserState,
  admits: MappingAdmission,
): Promise<void> {
  await reconcileMappedGrants(
    engine,
    {
      userId: state.userId,
      reason: scimGroupProjectionReason(state.provisioningDomainId),
      mappingIds: await grantMappingIds(engine, state.grants),
    },
    admits,
  );
}

/** One user's desired mapped grants from one source, and the marker that source's grants carry. */
export interface MappedGrantState {
  userId: string;
  /** The `reason` every grant this source writes carries; only rows carrying it are ever removed. */
  reason: string;
  /** The `sys_idp_group_mapping` ids the user's current groups match. */
  mappingIds: readonly string[];
}

/**
 * Make the user's grants carrying `state.reason` equal the sets the matched
 * mappings name. Reads first, then inserts, then deletes. A mapping `admits`
 * refuses (no organization, or a set outside the organization boundary) is not
 * desired, so its grant is not written, and one this source made earlier is
 * removed. Inside a SCIM request every write joins its transaction.
 */
export async function reconcileMappedGrants(
  engine: IDataEngine,
  state: MappedGrantState,
  admits: MappingAdmission,
): Promise<void> {
  const reason = state.reason;
  const mappingIds = [...new Set(state.mappingIds)];
  const grantTable = registered(engine, GRANT_OBJECT);
  if (!grantTable) {
    if (mappingIds.length === 0) return; // nothing desired, nothing of ours can exist
    throw new Error(`[auth] IdP group projection: ${GRANT_OBJECT} is not registered, so mapped permission sets cannot be granted`);
  }
  const reader = withSystemContext(engine);
  const writer = withValidationErrorMapping(withSystemContext(engine) as unknown as Record<string, any>) as unknown as IDataEngine;

  const key = (set: string, org: string) => `${set}\u0000${org}`;
  const desired = new Map<string, { set: string; org: string }>();
  if (mappingIds.length > 0) {
    const mappings = rowsOf(await reader.find(IDP_GROUP_MAPPING_OBJECT, { where: { id: { $in: mappingIds } } }));
    for (const row of mappings as MappingRow[]) {
      const set = text(row.permission_set);
      const org = text(row.organization_id);
      if (!set || !(await admits(row))) continue;
      desired.set(key(set, org), { set, org });
    }
  }

  const held = rowsOf(
    await reader.find(GRANT_OBJECT, {
      where: { user_id: state.userId },
      fields: ['id', 'permission_set', 'organization_id', 'reason'],
    }),
  );
  const heldKeys = new Set(held.map((row) => key(text(row.permission_set), text(row.organization_id))));

  for (const [k, { set, org }] of desired) {
    if (heldKeys.has(k)) continue;
    // The grant's organization rides on the row AND as the write's tenant, so the
    // engine owns it in that organization exactly as a session write would.
    await writer.insert(
      GRANT_OBJECT,
      { user_id: state.userId, permission_set: set, organization_id: org, reason },
      { context: { isSystem: true, tenantId: org } },
    );
  }
  for (const row of held) {
    if (text(row.reason) !== reason) continue;
    if (desired.has(key(text(row.permission_set), text(row.organization_id)))) continue;
    await writer.delete(GRANT_OBJECT, { where: { id: text(row.id) } });
  }
}
