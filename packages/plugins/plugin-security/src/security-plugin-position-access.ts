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
 *  - the record depth: `PermissionEvaluator.getDeclaredScope` — widest wins,
 *    `org` on a bypass, and no opinion where no set declares one. That is the
 *    delegated path's reading; a holder's own request is stamped by
 *    `getEffectiveScope`, where silence is `own`, the floor the object's own
 *    default record visibility widens from. So `null` here reads "the
 *    object's default decides", which is what a holder gets;
 *  - the attribution: `PermissionEvaluator.checkObjectPermission` per set, the
 *    per-set verdict `explain` lists as its grant sources.
 *
 * No holder is read or counted, and no grant row: the description is the
 * position's, not a person's.
 *
 * ## Who may ask
 *
 * Only a holder of {@link ACCESS_ADMINISTRATION_CAPABILITY} (`studio.access`,
 * the capability the Setup access pages ask), or a system caller
 * ({@link assertAccessAdministrator}). The answer lists every registered
 * object a position reaches, including objects the caller's own registry read
 * would withhold, so it is an access administrator's read, not a catalog read
 * (ruling on M1, #41282). `setup.access` alone does not admit it.
 */

import { buildEffectiveObjectPermissions, readPositionGrantsInForce } from '@objectstack/core';
import { EVERYONE_POSITION, GUEST_POSITION } from '@objectstack/spec';
import type {
  PositionObjectAccess,
  PositionObjectAccessEntry,
  PositionObjectAccessSet,
  PositionObjectAccessSetVia,
} from '@objectstack/spec/contracts';
import { objectPermissionGrants, type EffectiveObjectPermission, type PermissionSet } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { holdsExternalPosition, humanBaselineFor } from './external-baseline.js';
import { PermissionDeniedError } from './errors.js';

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
 * position, grant nothing. A read that fails throws.
 */
export async function resolvePositionSetsInForce(
  this: Pick<PositionAccessHost, 'bootstrapPermissionSets' | 'dbLoaderForContext' | 'logger' | 'metadata' | 'permissionEvaluator' | 'ql'>,
  positions: readonly string[],
  context?: any,
): Promise<Map<string, PermissionSet[]>> {
  const names = [...new Set(positions.filter((n): n is string => typeof n === 'string' && n !== ''))];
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
 */
export async function resolvePositionPrincipalSets(
  this: Pick<PositionAccessHost, 'baselinePermissionSets' | 'bootstrapPermissionSets' | 'dbLoaderForContext' | 'logger' | 'metadata' | 'permissionEvaluator' | 'ql'>,
  position: string,
  includeEveryone: boolean,
  context?: any,
): Promise<{ includesEveryone: boolean; sets: PositionAccessSetResolved[] }> {
  const widen = includeEveryone && !isAudienceAnchor(position);
  // [Ruling 6355206139] An external member does not hold `everyone`.
  const heldPositions = widen && !holdsExternalPosition([position]) ? [position, EVERYONE_POSITION] : [position];
  const byPosition = await resolvePositionSetsInForce.call(this, heldPositions, context);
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
 * Answers the objects the merged map grants at least one verb on, sorted by
 * name; the `'*'` key is not an object and is never listed.
 */
export async function describeObjectAccessOfSets(
  this: Pick<PositionAccessHost, 'effectiveObjectPermissionsSource' | 'getObjectSecurityMeta' | 'permissionEvaluator'>,
  sets: readonly PermissionSet[],
): Promise<PositionObjectAccessEntry[]> {
  const merged = buildEffectiveObjectPermissions(sets, this.effectiveObjectPermissionsSource());
  const entries: PositionObjectAccessEntry[] = [];
  for (const object of Object.keys(merged).filter((name) => name !== '*').sort()) {
    const permission = merged[object] as EffectiveObjectPermission;
    const grants = (verb: Parameters<typeof objectPermissionGrants>[1]) => objectPermissionGrants(permission, verb);
    const allowRead = grants('allowRead');
    const allowCreate = grants('allowCreate');
    const allowEdit = grants('allowEdit');
    const allowDelete = grants('allowDelete');
    const allowExport = grants('allowExport');
    const allowTransfer = grants('allowTransfer');
    if (!allowRead && !allowCreate && !allowEdit && !allowDelete && !allowExport && !allowTransfer) continue;
    const { isPrivate } = await this.getObjectSecurityMeta(object);
    const evaluator = this.permissionEvaluator;
    const grantedBy = sets
      .filter((set) => ['find', 'insert', 'update', 'delete', 'transfer'].some(
        (op) => evaluator.checkObjectPermission(op, object, [set], { isPrivate }),
      ))
      .map((set) => set.name);
    entries.push({
      object,
      allowRead,
      allowCreate,
      allowEdit,
      allowDelete,
      allowExport,
      allowTransfer,
      readScope: allowRead ? (evaluator.getDeclaredScope('read', object, [...sets], { isPrivate }) ?? null) : null,
      writeScope: allowEdit || allowDelete
        ? (evaluator.getDeclaredScope('write', object, [...sets], { isPrivate }) ?? null)
        : null,
      grantedBy,
    });
  }
  return entries;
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
  const objects = await describeObjectAccessOfSets.call(this, sets.map((s) => s.set));
  return { position: name, includesEveryone, permissionSets, objects };
}
