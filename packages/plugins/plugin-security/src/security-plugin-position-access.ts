// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41279, #41282 ruling ①] What a position grants, per object — the ONE
 * computation behind the position page's 能做什么 tab
 * (`ISecurityService.describePositionObjectAccess`) and the access overview's
 * 谁能用 column, so a chip on the overview and the tab it opens cannot
 * disagree. The contract is the spec member's docblock.
 *
 * ## Nothing here is a rule
 *
 * Every reading is one the enforcement path already owns, asked here with a
 * principal that holds the position and nothing else:
 *
 *  - the sets: the position's definition in force (`readPositionGrantsInForce`,
 *    `@objectstack/core`), resolved by the evaluator at the holder the position's
 *    package resolved them to — the exact steps `describePositionGrants` takes,
 *    so its list and these sets are the same list. With `includeEveryone`, the
 *    `everyone` anchor's sets the same way, and the human baseline a member is
 *    handed (`humanBaselineFor`, the helper the request path and the explainer
 *    read);
 *  - the verbs: the effective object-permission map
 *    (`buildEffectiveObjectPermissions`, the map `/auth/me/permissions` serves
 *    and `current_user.can()` reads), over the plugin's own schema source, read
 *    through the spec's `objectPermissionGrants`;
 *  - the record depth: the widest scope the sets bring post by post
 *    (`recordDepthOver`, the rule a holder's request is stamped by), with the
 *    `everyone` anchor's sets and the member baseline posts of their own, whose
 *    write grant counts beside the position's write depth, and
 *    no opinion where no set declares one. A holder's own request reads
 *    silence as `own`, the floor the object's own default record visibility
 *    widens from. So `null` here reads "the
 *    object's default decides", which is what a holder gets;
 *  - the attribution: `PermissionEvaluator.checkObjectPermission` per set, the
 *    per-set verdict `explain` lists as its grant sources;
 *  - the field reads (#41447): the three states `explain`'s field layer
 *    reports — hidden, served masked, readable — from the compositions it
 *    reads them from, with no caller context: the binary mask
 *    (`PermissionEvaluator.getFieldPermissions` with
 *    `foldFieldRequiredPermissions`), the read path's masking rules
 *    (`computeReadPartialMaskRules`) and the same-record computed-field fold
 *    (`foldComputedFieldReads`); see {@link fieldReadsOf};
 *  - the capabilities (#41447): `PermissionEvaluator.getSystemPermissions`,
 *    the union a holder's `requiredPermissions` gates are judged against.
 *
 * No holder is read or counted, and no grant row: the description is the
 * position's, not a person's.
 *
 * ## One object (`describeObjectAccess`)
 *
 * "Who may delete accounts" asked of the same computation, turned around: each
 * catalog set ALONE and each position's own sets, through
 * {@link objectAccessEntryOf} for the one object asked, so a set's row reads
 * what that set grants and a position's row is its 能做什么 row for that object.
 * The counts are the permission-set list's and the overview's, behind the same
 * row reads. Neither counts the member baseline, which is applied at set
 * resolution rather than by a position or a grant row: a baseline set's row
 * says `baseline` instead, and the `everyone` row carries it.
 *
 * ## Who may ask
 *
 * Every read here admits only a holder of {@link ACCESS_ADMINISTRATION_CAPABILITY}
 * (`studio.access`, the capability the Setup access pages ask), or a system
 * caller ({@link assertAccessAdministrator}). The answer lists every object a
 * position reaches, registered or not, including objects the caller's own
 * registry read would withhold, so it is an access administrator's read, not a catalog read
 * (ruling on M1, #41282). `setup.access` alone does not admit it.
 *
 * ## The overview (`describeAccessOverview`)
 *
 * Per position, the same two steps — {@link resolvePositionPrincipalSets} then
 * {@link describeObjectAccessOfSets} — so an object's chip is exactly an
 * `allowRead` row of that position's 能做什么 tab. The first step's store reads
 * are made once for all the positions ({@link resolvePositionSetsInForce}),
 * never once per position. Each step is its own `Server-Timing` member
 * ({@link ACCESS_OVERVIEW_TIMING}). The counts are the only
 * reads of people, each behind the read of the rows it counts:
 *
 *  - holders: `countPositionHolders`, as `describePositionGrants` counts them;
 *  - exceptions: per user with a grant row in the organization, the resolver's
 *    own `directPermissions` (`resolveUserAuthzGrants`, the `direct` channel
 *    `describeEffectiveAccess` reports), resolved at the addresses the
 *    resolution granted them at, through the same object computation.
 */

import {
  buildEffectiveObjectPermissions,
  countPositionHolders,
  describePermissionSetReach,
  permissionSetAddressKey,
  permissionSetSwitchedOff,
  readDisabledCatalogNames,
  readPositionGrantsInForce,
  securityCatalogReaderOf,
  type PermissionSetExceptionHolder,
  type SecurityCatalogEntry,
} from '@objectstack/core';
import { measureServerTiming } from '@objectstack/observability';
import { BUILTIN_IDENTITY_PLATFORM_ADMIN, EVERYONE_POSITION, GUEST_POSITION } from '@objectstack/spec';
import type {
  AccessOverview,
  AccessOverviewObject,
  AccessOverviewPosition,
  ObjectAccess,
  ObjectAccessPermissionSet,
  ObjectAccessPosition,
  ObjectAccessVerbs,
  PositionCapabilityAccess,
  PositionObjectAccess,
  PositionObjectAccessEntry,
  PositionObjectAccessField,
  PositionObjectAccessSet,
  PositionObjectAccessSetVia,
} from '@objectstack/spec/contracts';
import { objectPermissionGrants, type EffectiveObjectPermission, type PermissionSet } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { holdsExternalPosition, humanBaselineFor } from './external-baseline.js';
import { depthByPost, recordDepthOver, type HeldPost, type PermissionSetHolding } from './record-depth.js';
import { PermissionDeniedError } from './errors.js';
import { EXTERNAL_DEFAULT_PERMISSION_SET } from './objects/default-permission-sets.js';
import {
  computePartialMaskRules,
  computeQueryGuardFieldPerms,
  computeReadPartialMaskRules,
  foldFieldRequiredPermissions,
} from './security-plugin-object-inputs.js';
import { catalogLabelOf, labelTranslation } from './security-catalog-labels.js';
import { computedFieldsNotServedWhole, foldComputedFieldReads } from './field-masker.js';

/**
 * The `SecurityPlugin` members this module reads — every one of them, and no
 * other. Each is typed AS the class member.
 */
export interface PositionAccessHost {
  readonly baselinePermissionSets: SecurityPlugin['baselinePermissionSets'];
  readonly bootstrapPermissionSets: SecurityPlugin['bootstrapPermissionSets'];
  readonly logger: SecurityPlugin['logger'];
  readonly metadata: SecurityPlugin['metadata'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  readonly resolveKernelService: SecurityPlugin['resolveKernelService'];
  readonly tenancyPosture: SecurityPlugin['tenancyPosture'];
  canReadObject: SecurityPlugin['canReadObject'];
  dbLoaderForContext: SecurityPlugin['dbLoaderForContext'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  effectiveObjectPermissionsSource: SecurityPlugin['effectiveObjectPermissionsSource'];
}

/** One resolved set and the first way it reached the described principal. */
export interface PositionAccessSetResolved {
  set: PermissionSet;
  via: PositionObjectAccessSetVia;
}

/**
 * The sets each of `positions` grants a holder of it ALONE, in force, resolved
 * as `describePositionGrants` resolves them: per position, in resolution
 * order, each name once. A switched-off position, and a name that names no
 * position, grant nothing; a name with a NUL character is never one, and is not
 * asked of the database (PostgreSQL refuses to compare it, #46607). A read that fails throws.
 *
 * The activation ledger is read once for all of `positions`, so a caller that
 * describes several passes them together: the answer for one position does not
 * depend on which others are asked.
 */
export async function resolvePositionSetsInForce(
  this: Pick<PositionAccessHost, 'bootstrapPermissionSets' | 'dbLoaderForContext' | 'logger' | 'metadata' | 'permissionEvaluator' | 'ql'>,
  positions: readonly string[],
  context?: any,
): Promise<Map<string, PermissionSet[]>> {
  const names = [...new Set(positions.filter((n): n is string => typeof n === 'string' && n !== '' && !n.includes('\u0000')))];
  const { inForce, addresses, disabledPositions } = await readPositionGrantsInForce(this.ql, names);
  const out = new Map<string, PermissionSet[]>();
  for (const position of names) {
    const sets: PermissionSet[] = [];
    if (!disabledPositions.has(position)) {
      const resolved = await this.permissionEvaluator.resolvePermissionSets(
        inForce.get(position) ?? [],
        this.metadata,
        this.bootstrapPermissionSets,
        undefined,
        { catalogLoader: this.dbLoaderForContext(context), logger: this.logger, addresses: addresses.get(position) },
      );
      for (const set of resolved) {
        const name = (set as any)?.name;
        if (typeof name !== 'string' || sets.some((s) => s.name === name)) continue;
        sets.push(set);
      }
    }
    out.set(position, sets);
  }
  return out;
}

/** The post each origin of a set is, for the record depth: `position`'s own, the anchor's, and the baseline applied by name. */
const postOf = (via: PositionObjectAccessSetVia, position: string): HeldPost =>
  ({ position: via === 'position' ? position : via === 'everyone' ? EVERYONE_POSITION : null, unit: null });

/** `sets` as one post brings them. */
const heldThroughOnePost = (sets: readonly PermissionSet[]): PermissionSetHolding[] =>
  sets.map((set) => ({ set, posts: [{ position: null, unit: null }] }));

/** Whether `position` is an audience anchor, which no toggle widens. */
function isAudienceAnchor(position: string): boolean {
  return position === EVERYONE_POSITION || position === GUEST_POSITION;
}

/**
 * The sets a holder of `position` alone is granted, each once with its first
 * origin: the position's own, then — with `includeEveryone`, for a position
 * that is not itself an audience anchor — the `everyone` anchor's (held by
 * every member but an external one) and the human baseline.
 *
 * `everyone` itself always carries the member baseline: it is what every
 * member is given, so its description is the baseline beside its bindings,
 * as Setup's everyone page lists the platform baseline sets among its own.
 *
 * `inForce` is {@link resolvePositionSetsInForce}'s answer for a list of
 * positions that holds this one, for a caller describing several; omitted, the
 * position is resolved here.
 */
export async function resolvePositionPrincipalSets(
  this: Pick<PositionAccessHost, 'baselinePermissionSets' | 'bootstrapPermissionSets' | 'dbLoaderForContext' | 'logger' | 'metadata' | 'permissionEvaluator' | 'ql'>,
  position: string,
  includeEveryone: boolean,
  context?: any,
  inForce?: ReadonlyMap<string, PermissionSet[]>,
): Promise<{ includesEveryone: boolean; sets: PositionAccessSetResolved[] }> {
  const widen = includeEveryone && !isAudienceAnchor(position);
  // [Ruling 6355206139] An external member does not hold `everyone`.
  const heldPositions = widen && !holdsExternalPosition([position]) ? [position, EVERYONE_POSITION] : [position];
  // A map that lacks a held position was not resolved for it: read, never taken as "grants nothing".
  const byPosition = inForce && heldPositions.every((held) => inForce.has(held))
    ? inForce
    : await resolvePositionSetsInForce.call(this, heldPositions, context);
  const out: PositionAccessSetResolved[] = [];
  const add = (set: PermissionSet, via: PositionObjectAccessSetVia) => {
    if (!out.some((s) => s.set.name === set.name)) out.push({ set, via });
  };
  for (const set of byPosition.get(position) ?? []) add(set, 'position');
  if (widen || position === EVERYONE_POSITION) {
    if (widen) for (const set of byPosition.get(EVERYONE_POSITION) ?? []) add(set, 'everyone');
    const baseline = humanBaselineFor(heldPositions, this.baselinePermissionSets);
    if (baseline.length > 0) {
      // The request path resolves the baseline by name, with no address (D3 with no caller).
      const resolved = await this.permissionEvaluator.resolvePermissionSets(
        baseline,
        this.metadata,
        this.bootstrapPermissionSets,
        undefined,
        { catalogLoader: this.dbLoaderForContext(context), logger: this.logger },
      );
      for (const set of resolved) add(set, 'baseline');
    }
  }
  return { includesEveryone: widen, sets: out };
}

/**
 * Per object, what `sets` grant together — the computation both readers share.
 * `holdings` says which posts bring them, for the record depth; omitted, one
 * post brings them all. Answers the objects the merged map grants at least one verb on, sorted by
 * name; the `'*'` key is not an object and is never listed.
 */
export async function describeObjectAccessOfSets(
  this: Pick<PositionAccessHost, 'effectiveObjectPermissionsSource' | 'getObjectSecurityMeta' | 'permissionEvaluator'>,
  sets: readonly PermissionSet[],
  holdings: readonly PermissionSetHolding[] = heldThroughOnePost(sets),
): Promise<PositionObjectAccessEntry[]> {
  const merged = buildEffectiveObjectPermissions(sets, this.effectiveObjectPermissionsSource());
  const entries: PositionObjectAccessEntry[] = [];
  for (const object of Object.keys(merged).filter((name) => name !== '*').sort()) {
    const entry = await objectAccessEntryOf.call(this, object, merged[object] as EffectiveObjectPermission, sets, holdings, true);
    if (entry) entries.push(entry);
  }
  return entries;
}

/**
 * One object's row of {@link describeObjectAccessOfSets}: the verbs `permission`
 * (the merged map's entry for `object`) grants, the declared record depth and
 * the per-set attribution, and — with `withFields` — the field reads.
 * `undefined` when it grants no verb. The one body both the per-object reader
 * ({@link describeObjectAccess}) and the per-position reader run.
 */
async function objectAccessEntryOf(
  this: Pick<PositionAccessHost, 'getObjectSecurityMeta' | 'permissionEvaluator'>,
  object: string,
  permission: EffectiveObjectPermission | undefined,
  sets: readonly PermissionSet[],
  holdings: readonly PermissionSetHolding[],
  withFields: boolean,
): Promise<PositionObjectAccessEntry | undefined> {
  if (!permission) return undefined;
  const grants = (verb: Parameters<typeof objectPermissionGrants>[1]) => objectPermissionGrants(permission, verb);
  const allowRead = grants('allowRead');
  const allowCreate = grants('allowCreate');
  const allowEdit = grants('allowEdit');
  const allowDelete = grants('allowDelete');
  const allowDeleteOwn = grants('allowDeleteOwn');
  const allowExport = grants('allowExport');
  const allowTransfer = grants('allowTransfer');
  if (!allowRead && !allowCreate && !allowEdit && !allowDelete && !allowExport && !allowTransfer) return undefined;
  const meta = await this.getObjectSecurityMeta(object);
  const { isPrivate } = meta;
  const evaluator = this.permissionEvaluator;
  const grantedBy = sets
    .filter((set) => ['find', 'insert', 'update', 'delete', 'transfer'].some(
      (op) => evaluator.checkObjectPermission(op, object, [set], { isPrivate }),
    ))
    .map((set) => set.name);
  const declaredDepth = (opClass: 'read' | 'write') => {
    if (evaluator.getDeclaredScope(opClass, object, [...sets], { isPrivate }) === undefined) return null;
    const { scope } = recordDepthOver(evaluator, opClass, object, holdings, { isPrivate });
    // The page is about the position, not about one organization's companies: it names the depth as declared.
    const company = scope !== 'org' && depthByPost(evaluator, opClass, object, holdings, { isPrivate }).some((post) => post.company);
    return company ? 'company' : scope;
  };
  return {
    object,
    allowRead,
    allowCreate,
    allowEdit,
    allowDelete,
    allowDeleteOwn,
    allowExport,
    allowTransfer,
    readScope: allowRead ? declaredDepth('read') : null,
    writeScope: allowEdit || allowDelete ? declaredDepth('write') : null,
    grantedBy,
    fields: withFields ? fieldReadsOf.call(this, object, sets, meta) : [],
  };
}

/**
 * [#41447] One object's field reads for `sets`, as `explain`'s field layer
 * (`fls`) reports them for a principal holding exactly these sets, from the
 * same compositions, never a second derivation:
 *
 *  - the binary mask: the evaluator's field merge (`getFieldPermissions`,
 *    row-blind: no row is held, so a row-conditioned entry reads as its lock)
 *    with the per-field capability requirements folded in
 *    (`foldFieldRequiredPermissions`) — explain's `getFieldMask`;
 *  - the masking rules the read path serves (`computeReadPartialMaskRules`,
 *    over the raw evaluator map, so a rule never softens an explicit deny) —
 *    explain's `getPartialMaskRules`;
 *  - the computed fields withheld for reading a hidden or masked field on the
 *    same record (`foldComputedFieldReads`) — explain's
 *    `getComputedFieldsWithheld` without its reference hops, which read the
 *    caller's grants on other objects: a position has no caller, so a
 *    computed field withheld only through a reference is not reported here;
 *  - the write side: explain's edit channel, the mask's `editable` and the
 *    computed fields not served whole (`computedFieldsNotServedWhole` over
 *    `computeQueryGuardFieldPerms`), again without reference hops.
 *
 * A field is listed when any of these names it; sorted by field name. A field
 * none names is absent: it follows the object grant.
 */
function fieldReadsOf(
  this: Pick<PositionAccessHost, 'permissionEvaluator'>,
  object: string,
  sets: readonly PermissionSet[],
  meta: Awaited<ReturnType<PositionAccessHost['getObjectSecurityMeta']>>,
): PositionObjectAccessField[] {
  const held = [...sets];
  const required = meta.fieldRequiredPermissions ?? {};
  // The plugin's own methods are these bodies over its evaluator; the host
  // below is that wiring, with the position's evaluator.
  const evaluator = this.permissionEvaluator;
  const host = {
    permissionEvaluator: evaluator,
    computePartialMaskRules: (...a: Parameters<typeof computePartialMaskRules>) =>
      computePartialMaskRules.call({ permissionEvaluator: evaluator }, ...a),
    foldFieldRequiredPermissions: (...a: Parameters<typeof foldFieldRequiredPermissions>) =>
      foldFieldRequiredPermissions.call({ permissionEvaluator: evaluator }, ...a),
  };
  const basePerms = evaluator.getFieldPermissions(object, held);
  const mask = host.foldFieldRequiredPermissions(basePerms, required, held);
  const secMeta = { ...meta, fieldRequiredPermissions: required, fieldMaskingRules: meta.fieldMaskingRules ?? {} };
  const partialRules = computeReadPartialMaskRules.call(host, secMeta, held, null, basePerms, null);
  const { withheld } = foldComputedFieldReads(mask, meta.computedFieldInputs, Object.keys(partialRules), []);
  const notWhole = computedFieldsNotServedWhole(
    meta.computedFieldInputs,
    computeQueryGuardFieldPerms.call(host, object, secMeta, held, null, []),
  );
  const names = new Set([...Object.keys(mask), ...Object.keys(partialRules), ...withheld]);
  return [...names].sort().map((field) => ({
    field,
    read: withheld.has(field)
      ? 'hidden'
      : field in partialRules
        ? 'masked'
        : mask[field]?.readable === false ? 'hidden' : 'readable',
    editable: mask[field]?.editable !== false && !notWhole.has(field),
  }));
}

/**
 * [#41447] The capabilities `sets` grant together — the evaluator's union
 * (`getSystemPermissions`), in the order the sets first name them — each with
 * the sets that carry it, asked of the evaluator one set at a time.
 */
export function describeCapabilitiesOfSets(
  this: Pick<PositionAccessHost, 'permissionEvaluator'>,
  sets: readonly PermissionSet[],
): PositionCapabilityAccess[] {
  const evaluator = this.permissionEvaluator;
  return [...evaluator.getSystemPermissions([...sets])].map((name) => ({
    name,
    grantedBy: sets.filter((set) => evaluator.getSystemPermissions([set]).has(name)).map((set) => set.name),
  }));
}

/**
 * The capability that admits a caller to the access administrator's reads in
 * this module: the one the Setup access pages ask (`requiredPermissions`).
 */
export const ACCESS_ADMINISTRATION_CAPABILITY = 'studio.access';

/**
 * Refuse, with a {@link PermissionDeniedError} (`403 PERMISSION_DENIED`), a
 * caller who is neither a system caller nor a holder of
 * {@link ACCESS_ADMINISTRATION_CAPABILITY}. Asked before anything is read, so
 * a refused caller learns nothing about which positions or objects exist.
 */
export function assertAccessAdministrator(context: any, action: string): void {
  if (context?.isSystem === true) return;
  if (typeof context?.userId !== 'string' || context.userId === '') {
    throw new PermissionDeniedError(
      `[Security] Access denied: ${action} requires an authenticated caller holding \`${ACCESS_ADMINISTRATION_CAPABILITY}\`.`,
    );
  }
  const capabilities = context.systemPermissions;
  if (!Array.isArray(capabilities) || !capabilities.includes(ACCESS_ADMINISTRATION_CAPABILITY)) {
    throw new PermissionDeniedError(
      `[Security] Access denied: ${action} requires the \`${ACCESS_ADMINISTRATION_CAPABILITY}\` capability, `
        + 'the one the Setup access pages ask; `setup.access` alone does not admit it.',
      { userId: context.userId },
    );
  }
}

/** The body of `SecurityPlugin#describePositionObjectAccess`; the spec member's docblock is its contract. */
export async function describePositionObjectAccess(
  this: PositionAccessHost,
  position: string,
  options?: { includeEveryone?: boolean },
  context?: any,
): Promise<PositionObjectAccess> {
  assertAccessAdministrator(context, 'describing what a position grants');
  const name = typeof position === 'string' ? position : '';
  const { includesEveryone, sets } = name === ''
    ? { includesEveryone: false, sets: [] as PositionAccessSetResolved[] }
    : await resolvePositionPrincipalSets.call(this, name, options?.includeEveryone === true, context);
  const permissionSets: PositionObjectAccessSet[] = sets.map(({ set, via }) => ({ name: set.name, via }));
  const objects = await describeObjectAccessOfSets.call(this, sets.map((s) => s.set), sets.map(({ set, via }) => ({ set, posts: [postOf(via, name)] })));
  const capabilities = describeCapabilitiesOfSets.call(this, sets.map((s) => s.set));
  return { position: name, includesEveryone, permissionSets, objects, capabilities };
}

/** The `platform_admin` built-in identity: may always access everything, said once, not per object. */
const PLATFORM_ADMIN_POSITION = BUILTIN_IDENTITY_PLATFORM_ADMIN;

/**
 * Rows read per table for the exception count. A read that comes back at this
 * size is truncated, and a truncated read is not a count.
 */
export const ACCESS_OVERVIEW_GRANT_ROW_LIMIT = 5000;

/**
 * [#42697] The `Server-Timing` member each step of the overview records, when
 * the request's timing is collected (`OS_SERVER_TIMING`, or an admin's
 * `X-OS-Debug-Timing`), so a slow reading names the step that held it.
 */
export const ACCESS_OVERVIEW_TIMING = {
  catalog: { name: 'access-catalog', desc: 'Access overview: position catalog' },
  holders: { name: 'access-holders', desc: 'Access overview: position holders' },
  sets: { name: 'access-sets', desc: 'Access overview: sets each position grants' },
  objects: { name: 'access-objects', desc: 'Access overview: objects each position reads' },
  exceptions: { name: 'access-exceptions', desc: 'Access overview: personal exceptions' },
} as const;

/**
 * Per object, how many people read it through their personal exceptions while
 * holding none of the positions `chips` lists for it. `undefined` when the
 * answer is not a count (see {@link AccessOverviewObject.exceptionHolderCount}).
 *
 * The people are `describePermissionSetReach`'s `exceptionPeople` — the same
 * read, and the same one predicate (`isSystemPermissionSetGrant`), that the
 * permission-set list's `directHolderCount` counts: a person reached only by a
 * grant the platform maintains is in neither count; a person with a grant an
 * administrator gave by hand is in both. No per-person resolution: people who
 * hold the same exceptions share one set resolution and one object answer.
 */
async function countExceptionHolders(
  this: PositionAccessHost,
  tenantId: string,
  chips: ReadonlyMap<string, ReadonlySet<string>>,
  context?: any,
): Promise<Map<string, number> | undefined> {
  const { exceptionPeople } = await describePermissionSetReach(this.ql, tenantId, {
    limit: ACCESS_OVERVIEW_GRANT_ROW_LIMIT,
    exceptionPeople: true,
  });
  if (!exceptionPeople) return undefined;
  // One answer per distinct combination of exceptions.
  const byCombination = new Map<string, { sets: PermissionSetExceptionHolder['sets']; people: string[][] }>();
  for (const person of exceptionPeople.values()) {
    if (person.sets.length === 0) continue;
    const key = person.sets.map((a) => permissionSetAddressKey(a.packageId, a.name)).sort().join('\u0001');
    const entry = byCombination.get(key) ?? { sets: person.sets, people: [] };
    entry.people.push(person.positions);
    byCombination.set(key, entry);
  }
  const counts = new Map<string, number>();
  for (const { sets: addresses, people } of byCombination.values()) {
    const sets = await this.permissionEvaluator.resolvePermissionSets(
      [...new Set(addresses.map((a) => a.name))],
      this.metadata,
      this.bootstrapPermissionSets,
      undefined,
      { catalogLoader: this.dbLoaderForContext(context), logger: this.logger, addresses },
    );
    for (const entry of await describeObjectAccessOfSets.call(this, sets)) {
      if (!entry.allowRead) continue;
      const listed = chips.get(entry.object);
      const count = people.filter((held) => !(listed && held.some((position) => listed.has(position)))).length;
      if (count > 0) counts.set(entry.object, (counts.get(entry.object) ?? 0) + count);
    }
  }
  return counts;
}

/** The body of `SecurityPlugin#describeAccessOverview`; the spec member's docblock is its contract. */
export async function describeAccessOverview(
  this: PositionAccessHost,
  context?: any,
): Promise<AccessOverview> {
  assertAccessAdministrator(context, 'reading the access overview');
  const tenantId = typeof context?.tenantId === 'string' && context.tenantId !== '' ? context.tenantId : undefined;
  const catalog = securityCatalogReaderOf(this.ql);
  // No reader bound to this engine means the position catalog cannot be read:
  // that is a read failure, never an overview with no positions.
  if (!catalog) throw new Error('[Security] The access overview cannot read the position catalog: no security catalog reader is bound to this engine.');
  const timed = <T>(step: keyof typeof ACCESS_OVERVIEW_TIMING, read: () => Promise<T>): Promise<T> =>
    measureServerTiming(ACCESS_OVERVIEW_TIMING[step].name, read, ACCESS_OVERVIEW_TIMING[step].desc);
  const positionNames = [...new Set(
    (await timed('catalog', () => catalog.list('position')))
      .map((entry) => entry.name)
      .filter((name) => typeof name === 'string' && name !== '' && name !== GUEST_POSITION && name !== PLATFORM_ADMIN_POSITION),
  )].sort();

  const holders = tenantId && await this.canReadObject('sys_user_position', context, { byGrant: true })
    ? await timed('holders', () => countPositionHolders(this.ql, tenantId, positionNames))
    : new Map<string, number>();
  const positions: AccessOverviewPosition[] = positionNames.map((position) => ({
    position,
    holderCount: holders.get(position) ?? null,
  }));

  // Each position's chips: the `allowRead` rows of its own 能做什么 answer
  // (`describePositionObjectAccess` without `includeEveryone`: the same sets,
  // so `everyone`'s carry the member baseline).
  const setsByPosition = await timed('sets', async () => {
    const inForce = await resolvePositionSetsInForce.call(this, positionNames, context);
    const out = new Map<string, PermissionSet[]>();
    for (const position of positionNames) {
      const { sets } = await resolvePositionPrincipalSets.call(this, position, false, context, inForce);
      out.set(position, sets.map((s) => s.set));
    }
    return out;
  });
  const chips = new Map<string, Set<string>>();
  await timed('objects', async () => {
    for (const [position, sets] of setsByPosition) {
      for (const entry of await describeObjectAccessOfSets.call(this, sets)) {
        if (!entry.allowRead) continue;
        if (!chips.has(entry.object)) chips.set(entry.object, new Set());
        chips.get(entry.object)!.add(position);
      }
    }
  });

  const exceptions = tenantId && await this.canReadObject('sys_user_permission_set', context, { byGrant: true })
    ? await timed('exceptions', () => countExceptionHolders.call(this, tenantId, chips, context))
    : undefined;

  const source = this.effectiveObjectPermissionsSource();
  // A registry read that throws propagates: an overview listing only the
  // granted objects would read as "the rest are not there".
  const registered = (source?.allSchemas?.() ?? []) as Array<{ name?: unknown }>;
  const disabled = (name: string) => source?.isObjectPackageDisabled?.(name) === true;
  const objectNames = new Set<string>();
  for (const schema of registered) {
    if (typeof schema?.name === 'string' && schema.name !== '' && !disabled(schema.name)) objectNames.add(schema.name);
  }
  for (const name of chips.keys()) objectNames.add(name);
  for (const name of exceptions?.keys() ?? []) objectNames.add(name);

  const objects: AccessOverviewObject[] = [...objectNames].sort().map((object) => ({
    object,
    positions: positionNames.filter((position) => chips.get(object)?.has(position) === true),
    exceptionHolderCount: exceptions ? (exceptions.get(object) ?? 0) : null,
  }));
  return { organizationId: tenantId ?? null, positions, objects };
}

/** The verbs and depths of an entry, without its object, attribution and fields. */
function verbsOf(entry: PositionObjectAccessEntry): ObjectAccessVerbs {
  return {
    allowRead: entry.allowRead,
    allowCreate: entry.allowCreate,
    allowEdit: entry.allowEdit,
    allowDelete: entry.allowDelete,
    allowDeleteOwn: entry.allowDeleteOwn,
    allowExport: entry.allowExport,
    allowTransfer: entry.allowTransfer,
    readScope: entry.readScope,
    writeScope: entry.writeScope,
  };
}

/**
 * The body of `SecurityPlugin#describeObjectAccess`; the spec member's docblock is its contract.
 *
 * Per row, the same two steps as the position page: the sets (one catalog set
 * alone, or a position's own sets in force by {@link resolvePositionPrincipalSets}),
 * then {@link objectAccessEntryOf} over the merged map
 * (`buildEffectiveObjectPermissions`, the plugin's schema source) for the one
 * object. A set's positions and people are `describePermissionSetReach`'s, the
 * read `describePermissionSetUsage` serves; a position's holders are
 * `countPositionHolders`', as the overview counts them. Each count behind the
 * read of the rows it counts. A row's label is the one Setup's lists show the
 * caller, in `context.locale` ({@link catalogLabelOf}).
 */
export async function describeObjectAccess(
  this: PositionAccessHost,
  object: string,
  context?: any,
): Promise<ObjectAccess> {
  assertAccessAdministrator(context, 'describing who may act on an object');
  const name = typeof object === 'string' ? object.trim() : '';
  if (name === '') throw new TypeError('[Security] describeObjectAccess needs an object name.');
  const tenantId = typeof context?.tenantId === 'string' && context.tenantId !== '' ? context.tenantId : undefined;
  const catalog = securityCatalogReaderOf(this.ql);
  // No reader bound to this engine means the catalog cannot be read: a read
  // failure, never an answer that nobody may act on the object.
  if (!catalog) throw new Error('[Security] Who may act on an object cannot be read: no security catalog reader is bound to this engine.');

  const source = this.effectiveObjectPermissionsSource();
  const disabledPackage = source?.isObjectPackageDisabled?.(name) === true;
  const registered = !disabledPackage
    && ((source?.allSchemas?.() ?? []) as Array<{ name?: unknown }>).some((schema) => schema?.name === name);
  const entryFor = async (sets: readonly PermissionSet[]) => {
    const merged = buildEffectiveObjectPermissions(sets, source);
    return objectAccessEntryOf.call(this, name, merged[name] as EffectiveObjectPermission | undefined, sets, heldThroughOnePost(sets), false);
  };

  const labels = labelTranslation(this.resolveKernelService?.('i18n'), typeof context?.locale === 'string' ? context.locale : undefined);

  // The sets: every catalog holder of a set, each alone; a switched-off one grants nothing.
  const setEntries = (await catalog.list('permission'))
    .filter((entry) => typeof entry?.name === 'string' && entry.name !== '');
  const disabled = await readDisabledCatalogNames(this.ql, [], [...new Set(setEntries.map((entry) => entry.name))]);
  const maySetCount = tenantId !== undefined
    && await this.canReadObject('sys_user_position', context, { byGrant: true })
    && await this.canReadObject('sys_user_permission_set', context, { byGrant: true });
  const reach = await describePermissionSetReach(this.ql, maySetCount ? tenantId : undefined);
  const permissionSets: ObjectAccessPermissionSet[] = [];
  for (const entry of setEntries) {
    const packageId = entry.packageId ?? null;
    if (permissionSetSwitchedOff(disabled, packageId, entry.name)) continue;
    const set = { ...(entry.definition as unknown as PermissionSet), name: entry.name } as PermissionSet;
    const access = await entryFor([set]);
    if (!access) continue;
    permissionSets.push({
      permissionSet: entry.name,
      label: catalogLabelOf(labels, 'permission', { name: entry.name, label: entry.definition.label, packageId }),
      packageId,
      ...verbsOf(access),
      // The baseline is applied at set resolution, never by a position or a
      // grant row, so the reach below does not count it: the row says so.
      baseline: entry.name === EXTERNAL_DEFAULT_PERMISSION_SET
        ? 'external'
        : this.baselinePermissionSets.includes(entry.name) ? 'member' : null,
      positions: [...(reach.positionsBySet.get(entry.name) ?? [])],
      holderCount: reach.holders ? reach.holders.get(entry.name) ?? 0 : null,
      directHolderCount: reach.directHolders ? reach.directHolders.get(entry.name) ?? 0 : null,
    });
  }

  // The positions, as the overview lists them.
  const positionEntries = new Map<string, SecurityCatalogEntry>();
  for (const entry of await catalog.list('position')) {
    const position = entry.name;
    if (typeof position !== 'string' || position === '' || position === GUEST_POSITION || position === PLATFORM_ADMIN_POSITION) continue;
    if (!positionEntries.has(position)) positionEntries.set(position, entry);
  }
  const positionNames = [...positionEntries.keys()].sort();
  const holders = tenantId && await this.canReadObject('sys_user_position', context, { byGrant: true })
    ? await countPositionHolders(this.ql, tenantId, positionNames)
    : undefined;
  const inForce = await resolvePositionSetsInForce.call(this, positionNames, context);
  const positions: ObjectAccessPosition[] = [];
  for (const position of positionNames) {
    const { sets } = await resolvePositionPrincipalSets.call(this, position, false, context, inForce);
    const access = await entryFor(sets.map((s) => s.set));
    if (!access) continue;
    const entry = positionEntries.get(position);
    positions.push({
      position,
      label: catalogLabelOf(labels, 'position', { name: position, label: entry?.definition.label, packageId: entry?.packageId }),
      holderCount: holders ? holders.get(position) ?? null : null,
      ...verbsOf(access),
      grantedBy: access.grantedBy,
    });
  }

  return { object: name, registered, organizationId: tenantId ?? null, permissionSets, positions };
}
