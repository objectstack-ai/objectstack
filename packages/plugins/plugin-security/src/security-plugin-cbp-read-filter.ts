// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25223 cut 4] The controlled-by-parent read leaf of `SecurityPlugin`, moved
 * out of `security-plugin.ts` whole: the ADR-0055 §2 read derivation, which
 * answers a `controlled_by_parent` object's read with the engine's
 * `ReadableIds` leaf over its master (ADR-0139 D6), and the chain refusal it
 * runs over the registry before it writes that leaf.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `SecurityPlugin` method of the same name as it stood, re-indented one level
 * and otherwise unedited: the same leaf, the same deny sentinel, the same
 * chain guards, failing closed exactly where they did. The one module-level
 * declaration only these bodies read moved with them, also unedited:
 * `CBP_LEAF_READ_VERBS`, with the `ReadableIds` import that
 * `security-plugin.ts` no longer needs. The relation the leaf is derived from
 * stays the class's `resolveCbpRelation` (`security-plugin-cbp-relation.ts`),
 * read through the plugin as before.
 *
 * ## How the moved bodies reach the class
 *
 * The shape cuts 1 to 3 used (`security-plugin-object-inputs.ts`, whose header
 * carries the reasoning). The class keeps every method — the published
 * `dist/*.d.ts` lists each one's name, docblock and position — and each body is
 * one literal of exactly the {@link CbpReadFilterHost} members that method
 * reads, plus a `.call`. A method is handed over as a closure that calls it on
 * the plugin at call time, so a test double or spy set on the plugin is still
 * the one the body reaches, and the leaf reaches its chain refusal through the
 * plugin, as before. Both functions are synchronous.
 *
 * The two fields the bodies read go as GETTERS, by the rule cut 1 set: neither
 * is declared `readonly`. `start()` assigns `ql` and `logger` after
 * construction. Each read happens when the body makes it, as before.
 *
 * ## What stays in `security-plugin.ts`, and how it is read
 *
 * `CBP_MAX_CHAIN_DEPTH` stays there, exported, and is imported here by value:
 * ADR-0055 anchors it by symbol in that file, and the master-write gate's
 * chain walk (`security-plugin-cbp-write-gate.ts`) reads the same bound. It is
 * read only inside a function body, at call time, never while either module
 * evaluates, so the two-way import is safe under ESM, and the published bundle
 * holds one module. `RLS_DENY_FILTER` is imported from `rls-compiler.js`, as
 * `security-plugin.ts` imports it. `CbpRelation` keeps its one declaration in
 * `security-plugin.ts`; this module names it through the class's own signature
 * (below).
 *
 * Nothing re-exports this module, so the published surface does not move.
 *
 * ## Since the move
 *
 * [ADR-0055 §1 and §2 as amended · #30905 ruling A] The leaf of an OPTIONAL
 * master grew its null-master arm here, the one chokepoint every read door
 * composes: `computeControlledByParentFilter` takes the caller's resolved
 * permission sets (for View All on the detail) and the host hands it
 * `permissionEvaluator`. A required master's leaf is unchanged.
 *
 * [#33696 · ruling record 6893666857] The leaf of a REQUIRED master is still
 * written for every caller; the ENGINE drops it when it composes the read for a
 * caller who holds View All on the detail and finds the master's scope
 * unrestricted at every hop (`composeReadableIdsChain` step 5,
 * `@objectstack/objectql`), so that reader runs no parent-chain subquery and
 * also sees the detail rows whose master is missing or empty — as View All on
 * the detail reads an optional master's null-master rows below. The per-hop
 * half is the engine's because only it holds the per-hop answer; ⛔ View All
 * on the detail alone never drops it (it does not open the master arm). Every
 * other reader keeps the chain. Pinned in `security-plugin-cbp-read-filter.test.ts`.
 */

import type { SecurityPlugin } from './security-plugin.js';
import { CBP_MAX_CHAIN_DEPTH } from './security-plugin.js';
import { ReadableIds } from '@objectstack/spec/data';
import type { PermissionSet } from '@objectstack/spec/security';
import { RLS_DENY_FILTER } from './rls-compiler.js';

/**
 * [ADR-0055 §2 as amended · #30905 ruling A] The column an optional master's
 * null-master arm compares the caller against: the registry's injected
 * per-record owner, the column `CbpRelation.ownerColumn` reports present —
 * the one the relation resolver's `OWNER_COLUMN` and the sharing service's
 * `OWNER_FIELD` name.
 */
const CBP_OWNER_COLUMN = 'owner_id';

/**
 * [ADR-0139 D1] The engine verbs whose `where` may carry a `ReadableIds`
 * leaf — the engine's own `READABLE_IDS_READ_VERBS`. The read derivation
 * answers its leaf for these and nothing for a write verb's predicate: a
 * predicate write is narrowed to the rows the read door returns for the
 * caller's own predicate ({@link SecurityPlugin.readableRowsScopeForPredicateWrite},
 * where the leaf composes) and judged per master by the 2.8 gate
 * ({@link SecurityPlugin.assertControlledByParentWrite}, a verdict, never a
 * scope), so no master set is composed into a write's predicate.
 */
const CBP_LEAF_READ_VERBS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/**
 * A `controlled_by_parent` object's resolved master relation, as the class
 * declares it: the `CbpRelation` interface stays in `security-plugin.ts`
 * beside `cbpRelCache`, and the moved bodies name it exactly as they did.
 */
type CbpRelation = NonNullable<ReturnType<SecurityPlugin['resolveCbpRelation']>>;

/**
 * The `SecurityPlugin` members the functions below read — every one of them,
 * and no other; each function's `this` is the `Pick` of the members IT reads.
 * Each is typed AS the class member (an indexed access on the class), so a
 * change to a member's signature on the class is a change here too, and naming
 * a member the class does not have is a compile error. Every field here is a
 * getter on the host; see the module header.
 */
export interface CbpReadFilterHost {
  readonly logger: SecurityPlugin['logger'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  controlledByParentChainRefusal: SecurityPlugin['controlledByParentChainRefusal'];
  detailCompanyPart: SecurityPlugin['detailCompanyPart'];
  resolveCbpRelation: SecurityPlugin['resolveCbpRelation'];
}

/** The body of `SecurityPlugin#computeControlledByParentFilter`; the method's docblock there is its contract. */
export async function computeControlledByParentFilter(
  this: Pick<CbpReadFilterHost, 'controlledByParentChainRefusal' | 'detailCompanyPart' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveCbpRelation'>,
  object: string,
  /** The engine verb the answer is composed onto; a write verb answers `null` (ADR-0139 D1). */
  operation: string,
  context: any,
  /**
   * The permission sets resolved for `context`'s principal — read for View
   * All on the detail by an optional master's null-master arm (ADR-0055 §2 as
   * amended), and by the company part of a detail that declares one.
   */
  permissionSets: PermissionSet[],
): Promise<Record<string, unknown> | null> {
  if (!this.ql || !context?.userId) return null;
  const schema = typeof this.ql.getSchema === 'function' ? this.ql.getSchema(object) : null;
  const sharingModel = schema?.sharingModel ?? schema?.security?.sharingModel;
  if (sharingModel !== 'controlled_by_parent') return null;
  if (!CBP_LEAF_READ_VERBS.has(operation)) return null;

  const rel = this.resolveCbpRelation(object);
  // No resolvable master: the deny sentinel, by reference (ADR-0139 D2 step 2).
  if (!rel) return RLS_DENY_FILTER;

  // [ADR-0055 amendment] Chain guards, over the registry, BEFORE the leaf is
  // written. Both answer with the empty master set — the same shape the
  // #5386 sharing-resolution failure answered with, and the same posture: a
  // chain this derivation cannot resolve denies, because the alternative
  // ("no restriction") is the defect being fixed, and the other alternative
  // (the engine's refusal of the same chain) is a 500 for a declared shape.
  const refusal = this.controlledByParentChainRefusal(object, rel);
  if (refusal?.kind === 'cycle') {
    this.logger.error?.(
      `[security] controlled_by_parent derivation found a CYCLE resolving '${object}' ` +
        `(chain: ${refusal.chain.join(' -> ')}) — denying (fail-closed: a chain the derivation ` +
        `cannot resolve admits no child rather than leaving it unrestricted)`,
    );
    return { [rel.fk]: { $in: [] } };
  }
  if (refusal?.kind === 'depth') {
    this.logger.error?.(
      `[security] controlled_by_parent derivation exceeded the chain depth bound ` +
        `(${CBP_MAX_CHAIN_DEPTH}) resolving '${object}' ` +
        `(chain: ${refusal.chain.join(' -> ')}) — denying (fail-closed: a chain the derivation ` +
        `cannot resolve admits no child rather than leaving it unrestricted)`,
    );
    return { [rel.fk]: { $in: [] } };
  }
  const masterLeaf = { [rel.fk]: { $in: ReadableIds.of(rel.master) } };
  // [#48183] The one place a detail held to its own company narrows its rows:
  // beside the master leaf, never instead of it, and never on a row under no
  // master (the arm below is narrower already). A detail of this detail is
  // read through this answer and declares nothing. `null`: nothing to add, and
  // the leaf stands alone, byte-identical to one without the key.
  const company = await this.detailCompanyPart(object, context, permissionSets);
  const masterArm = company === null ? masterLeaf : { $and: [masterLeaf, company] };
  // A required master: its rows are read through it and nothing else, the
  // leaf byte-identical to before ruling A of #30905.
  if (!rel.optional) return masterArm;
  // [ADR-0055 §2 as amended · #30905 ruling A] An OPTIONAL master: a row whose
  // reference is empty belongs to no master, so the master arm never matches
  // it (`$in` never matches an empty value) and a second arm, OR-ed beside the
  // master arm and confined to such rows, reads it. The `$or` is this one
  // layer's answer, ANDed by every caller with the other layers as before — so
  // it is still under the Layer-0 tenant wall, the detail's own RLS and its
  // sharing layer. Neither arm reaches the other's rows: the master arm
  // matches only a non-empty reference, the null-master arm only an empty one.
  //   - View All on the DETAIL (`viewAllRecords` / `modifyAllRecords`, the
  //     super-user read bypass on this object) reads every such row. It is
  //     confined to them: it does not open the master arm, which stays the
  //     master's own read answer (unchanged).
  //   - Otherwise the row's owner reads it: `owner_id` equal to the caller.
  //     A row with no owner (an ADR-0142 queue row) matches nobody, and an
  //     object that carries no `owner_id` column (`ownership` other than
  //     `'user'`) has no owner arm, so its such rows are View All's alone.
  // `{ fk: null }` is the has-no-value predicate (`$eq: null`), the spelling
  // the sharing service's queue arm and the readable-ids conformance table use.
  const nullMaster = { [rel.fk]: null };
  const nullMasterArm = this.permissionEvaluator.hasSuperuserReadBypass(object, permissionSets)
    ? nullMaster
    : rel.ownerColumn
      ? { $and: [nullMaster, { [CBP_OWNER_COLUMN]: context.userId }] }
      : null;
  return nullMasterArm ? { $or: [masterArm, nullMasterArm] } : masterArm;
}

/** The body of `SecurityPlugin#controlledByParentChainRefusal`; the method's docblock there is its contract. */
export function controlledByParentChainRefusal(
  this: Pick<CbpReadFilterHost, 'ql' | 'resolveCbpRelation'>,
  object: string,
  rel: CbpRelation,
): { kind: 'cycle' | 'depth'; chain: string[] } | null {
  const chain: string[] = [object];
  let master = rel.master;
  for (;;) {
    if (chain.includes(master)) return { kind: 'cycle', chain: [...chain, master] };
    const schema = typeof this.ql?.getSchema === 'function' ? this.ql.getSchema(master) : null;
    const model = schema?.sharingModel ?? schema?.security?.sharingModel;
    if (model !== 'controlled_by_parent') return null;
    if (chain.length >= CBP_MAX_CHAIN_DEPTH) return { kind: 'depth', chain: [...chain, master] };
    chain.push(master);
    const next = this.resolveCbpRelation(master);
    if (!next) return null;
    master = next.master;
  }
}
