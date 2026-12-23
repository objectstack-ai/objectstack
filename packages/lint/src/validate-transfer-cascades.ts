// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ruling 7000907189 point 4 · ADR-0049] A `transferBehavior: 'cascade'`
// declaration the Change Owner action can never offer, refused where the
// author is.
//
// The runtime is safe on its own: `transferCascadeRelations`
// (`@objectstack/core`'s `change-record-owner.ts`) re-judges every
// relationship on every call and offers only the ones that can act, and the
// endpoint refuses a whole call on a parent that does not offer Change Owner.
// What the runtime cannot do is tell the author, so three declarations parse
// and then do nothing — a key nothing honours, which ADR-0049 forbids:
//
//  1. {@link TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER} — the reference
//     points at a parent in this stack that does not offer Change Owner
//     (`ownership: 'org' | 'none' | 'business_unit'`, `managedBy`, a pinned or
//     unprovable owner, or `userActions.transfer` off). The cascade runs only
//     inside a Change Owner of the parent, so it never runs. Cross-object, so
//     no field or object parse can judge it. A `sys_` parent is the field
//     parse's (`FieldSchema` refuses `'cascade'` on a reference to one) and is
//     not judged again here.
//  2. {@link TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE} — the field is added
//     to its object through `ObjectExtensionSchema.fields`, and that object
//     cannot take a Change Owner cascade. `ObjectSchema`'s refinement
//     (`refuseIneligibleTransferCascades`) refuses the same declaration on a
//     field the object declares itself, but an extension's field never passes
//     through that parse. `fieldPatches` cannot carry the key at all: a patch
//     sets display properties only, and its schema refuses `transferBehavior`
//     as an unrecognized key, so there is nothing to walk there.
//  3. {@link TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED} — the child's declared
//     API exposure (`enable.apiEnabled` / `enable.apiMethods`) does not serve
//     `update`. The cascade moves the child's rows as updates through the data
//     door, so `transferCascadeRelations` leaves such a child out.
//
// All judgement lives in the SHARED predicates the runtime reads, imported
// from `@objectstack/spec/data`: `resolveUserActionTransfer` /
// `transferIneligibilityReason` (does the parent offer Change Owner — the
// endpoint's `changeOwnerOffReason` asks the same), `transferCascadeIneligibilityReason`
// (can the child take a cascade — the parse refinement and
// `transferCascadeRelations` ask the same) and `apiExposureDenialReason` (the
// exposure filter, whose boolean face `canServeApiOperation` is what
// `transferCascadeRelations` calls). This file is only the walk. If a verdict
// seems wrong, fix the predicate, never this walk.
//
// Objects are judged as the registry SERVES them (`objectsAsServed`: every
// `objectExtensions` field folded in), because `transferCascadeRelations`
// reads the registered, merged definitions. An object the stack does not
// declare (another package's) cannot be judged and is skipped, whichever side
// of the relationship it is on.
//
// Only the fields the runtime reads are judged: a single-value `lookup` or
// `master_detail` field. Any other type, a multi-value reference and a
// reference to a `sys_` object are refused by the field parse with their own
// prescription, so judging them here would report one mistake twice.
//
// ## The runtime publish door (`object` and `object_extension` writes)
//
// There the objects are the registry's SERVED definitions, not authored ones,
// and that differs in two ways:
//
//  - They carry the injected system columns (`owner_id` among them) as declared
//    fields. The predicates answer the same with or without them:
//    `resolveInjectedSystemColumns` reads the object's own keys, and
//    `isOwnerAnchorUnprovable` tells a column identical to the platform's own
//    definition from an author's. Pinned over the object shapes the predicates
//    branch on in `runtime-gate.transfer-cascade-writes.test.ts`, so nothing is
//    stripped back here.
//  - An extension's field is already folded onto its object, so case 2 cannot
//    be told by where the field was written. It is told by the parse instead:
//    `ObjectSchema` refuses a cascade the object declares itself on an object
//    that cannot take one, so on an object write a served one is an extension's
//    ({@link TransferCascadeOptions.servedObjects}). On an extension write the
//    written entry may be what makes the object ineligible, and then the field
//    may be the object's own.
//
// The gate's differential decides whose finding it is. A write that makes a
// stored object's cascade invalid (the parent turns Change Owner off) is
// refused, located at that object's field; a cascade already invalid before the
// write is not charged to it, and the object that declares it is refused on its
// own next save. "Already invalid" holds when the write changes only WHY the
// parent or the child is ineligible, so the gate compares these findings
// without the reason clause ({@link transferCascadeStableMessage}). A finding
// it does charge to a write on another entry is reworded for that write's
// author ({@link transferCascadeSiblingFinding}).
//
// What the gate sees is the objects of the written package and of its declared
// dependencies, platform objects and objects of no package, each SERVED, every
// package's extension fields folded on. So of a package that depends on the
// written one, a cascade on its own object is not judged, and a cascade its
// extension adds to an object the gate sees is: a parent write that would stop
// it is refused. The written body itself carries only its own package's
// extension fields, so an object write that leaves another package's extension
// cascade on it unable to run is not refused.

import {
  apiExposureDenialReason,
  referenceTargetOf,
  resolveUserActionTransfer,
  transferCascadeIneligibilityReason,
  transferIneligibilityReason,
  type EnableLike,
} from '@objectstack/spec/data';

import { collectionEntries } from './collection-entries.js';
import { objectExtensionsByTarget, objectsAsServed, type StoredObjectExtension } from './object-graph.js';

/** Case 1: the referenced parent does not offer Change Owner. */
export const TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER = 'transfer-cascade-parent-without-change-owner';
/** Case 2: an extension's field declares a cascade on an object that cannot take one. */
export const TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE = 'transfer-cascade-extension-child-ineligible';
/** Case 3: the child's declared API exposure does not serve `update`. */
export const TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED = 'transfer-cascade-child-update-unexposed';

export interface TransferCascadeFinding {
  /**
   * Always `error`: each verdict is decidable from the stack's own
   * declarations, and the declaration would ship as a key nothing honours
   * (the `object/managed-api-method-unaffordable` precedent, and the parse's
   * own refusal of the declaring object's half).
   */
  severity: 'error';
  rule:
    | typeof TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER
    | typeof TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE
    | typeof TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED;
  /** e.g. `field "deal_note.account"`. */
  where: string;
  /** e.g. `objects[1].fields.account.transferBehavior`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** One `transferBehavior: 'cascade'` declaration, where it was written. */
interface CascadeSite {
  /** The object whose records the cascade would move (the field's owner as served). */
  child: string;
  field: string;
  def: AnyRec;
  /** Path of the field record itself, without `.transferBehavior`. */
  fieldPath: string;
  /** Set when the field comes from an `objectExtensions` entry. */
  viaExtension: boolean;
}

/** The field records of an authored `fields` value, each with its own path. */
function fieldSites(fields: unknown, base: string): Array<{ name: string; def: AnyRec; path: string }> {
  if (Array.isArray(fields)) {
    return fields.flatMap((def, i) =>
      isRec(def) && typeof def.name === 'string' ? [{ name: def.name, def, path: `${base}[${i}]` }] : []);
  }
  if (!isRec(fields)) return [];
  return Object.entries(fields).flatMap(([name, def]) => (isRec(def) ? [{ name, def, path: `${base}.${name}` }] : []));
}

/** The fields `transferCascadeRelations` reads: a single-value relationship declaring `'cascade'`. */
function declaresCascade(def: AnyRec): boolean {
  return def.transferBehavior === 'cascade'
    && (def.type === 'lookup' || def.type === 'master_detail')
    && def.multiple !== true;
}

/** The parent a reference field points at, or `undefined` (an unreadable carrier included). */
function parentOf(def: AnyRec): string | undefined {
  try {
    return referenceTargetOf(def);
  } catch {
    return undefined;
  }
}

/**
 * Why `parent` does not offer Change Owner, or `undefined` when it does. The
 * verdict is `resolveUserActionTransfer`'s; the clause names the structural
 * reason (`transferIneligibilityReason`, which carries its own arm's
 * prescription) or which switch keeps the action off.
 */
function parentOffReason(def: AnyRec): string | undefined {
  if (resolveUserActionTransfer(def).enabled) return undefined;
  const structural = transferIneligibilityReason(def);
  if (structural !== undefined) return structural;
  const authored = isRec(def.userActions) ? def.userActions.transfer : undefined;
  if (authored !== undefined && authored !== null) {
    return 'its userActions.transfer is off; to offer it, turn userActions.transfer on';
  }
  return 'it is a controlled_by_parent detail, on which Change Owner is off unless it sets ' +
    'userActions.transfer to true';
}

/**
 * The reason clause of a parent or child finding: from the fixed words that
 * introduce it to the fixed sentence that follows it.
 */
const REASON_CLAUSE =
  /((?:does not offer Change Owner|cannot take a Change Owner cascade): )[\s\S]*(\. A cascade (?:runs only inside|moves this object's records by) )/;

/**
 * [#37397] A transfer-cascade sentence with its reason clause taken out: the
 * finding's identity across the runtime gate's passes.
 *
 * The sentence says why the parent or the child is ineligible, so a write that
 * only swaps one reason for another (`userActions.transfer: false` replaced by
 * `ownership: 'none'`) respells a stored conflict it did not cause. The gate
 * compares whole sentences, so it read that conflict as this write's and
 * refused the save. The field, its parent and the case are kept. Any other
 * sentence is returned unchanged.
 */
export function transferCascadeStableMessage(message: string): string {
  return message.replace(REASON_CLAUSE, '$1(reason)$2');
}

/** The start of a parent finding's sentence that says the parent is off, the parent's name captured. */
const PARENT_OFF = / to '([^']*)', but '\1' does not offer Change Owner: /;
/** The start of an extension-child finding's sentence, the child's name captured. */
const EXTENSION_CHILD_OFF = / through an object extension, but '([^']*)' cannot take a Change Owner cascade: /;

/**
 * [#39764] A parent or child finding worded for the author of ANOTHER entry:
 * the write at the publish door that stopped a cascade it does not declare.
 *
 * The rule's sentences address the author of the field. The gate also charges
 * these findings to the write that turned the parent or the child ineligible,
 * and that author read that the parent had always been off, or that an
 * extension declared a field it does not carry. Where the field comes from
 * cannot be told at the door (a served object carries its extensions' fields),
 * so the child's hint names both places.
 *
 * The caller passes only a finding that its differential kept and that is
 * located on another entry. Only message and hint change; any other finding,
 * and a sentence that does not match, is returned as it is.
 */
export function transferCascadeSiblingFinding<F extends { rule: string; message: string; hint: string }>(finding: F): F {
  if (finding.rule === TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER) {
    const parent = PARENT_OFF.exec(finding.message)?.[1];
    if (parent === undefined) return finding;
    return {
      ...finding,
      message: finding.message
        .replace(PARENT_OFF, () => ` to '${parent}', but with this change '${parent}' does not offer Change Owner: `)
        .replace(/so it never runs\.$/, 'so it would never run.'),
      hint:
        `Change the field first: set its transferBehavior to 'none' or remove it, then save this change. If both ` +
        `are in one package, you can draft both and publish them together. To keep the cascade, leave Change ` +
        `Owner on for '${parent}'.`,
    };
  }
  if (finding.rule === TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE) {
    const child = EXTENSION_CHILD_OFF.exec(finding.message)?.[1];
    if (child === undefined) return finding;
    return {
      ...finding,
      message: finding.message.replace(
        EXTENSION_CHILD_OFF,
        () => `, but with this change '${child}' cannot take a Change Owner cascade: `,
      ),
      hint:
        `To keep the cascade, take out of this extension what the reason names. Otherwise change the field first, ` +
        `where it is declared (on '${child}' or in another extension of it): set its transferBehavior to 'none' or ` +
        'remove it, then save this change.',
    };
  }
  return finding;
}

/** Every cascade declaration of the stack: the objects' own fields, then the extensions' fields. */
function cascadeSites(stack: AnyRec): CascadeSite[] {
  const sites: CascadeSite[] = [];
  for (const { rec, path } of collectionEntries(stack.objects, 'objects')) {
    if (typeof rec.name !== 'string') continue;
    for (const f of fieldSites(rec.fields, `${path}.fields`)) {
      if (declaresCascade(f.def)) {
        sites.push({ child: rec.name, field: f.name, def: f.def, fieldPath: f.path, viaExtension: false });
      }
    }
  }
  for (const [target, entries] of objectExtensionsByTarget(stack)) {
    for (const ext of entries) {
      if (ext.stored) continue;
      for (const def of ext.fields) {
        if (typeof def.name !== 'string' || !declaresCascade(def)) continue;
        sites.push({ child: target, field: def.name, def, fieldPath: `${ext.path}.fields.${def.name}`, viaExtension: true });
      }
    }
  }
  return sites;
}

/** What the runtime publish door states beyond the stack (see the module note). */
export interface TransferCascadeOptions {
  /**
   * The stack's objects are the registry's served definitions, every stored
   * extension's fields folded in, so case 2 is asked of a field on the object
   * itself too. Set by the door only.
   */
  servedObjects?: boolean;
  /**
   * On an `object_extension` write: the target's other packages' published
   * extensions, folded among the written entry by priority as the build folds
   * them, so a field that decides eligibility (`owner_id`) is the one served.
   */
  storedObjectExtensions?: readonly StoredObjectExtension[];
}

/**
 * Refuse each `transferBehavior: 'cascade'` declaration in the stack that the
 * Change Owner action can never offer. One finding per case per field: the
 * cases have different fixes, and a field can fail more than one.
 */
export function validateTransferCascades(stack: unknown): TransferCascadeFinding[] {
  return transferCascadeFindings(stack);
}

/**
 * {@link validateTransferCascades} with what the runtime publish door states
 * beyond the stack. The registry entry calls this; it is not on the package's
 * entries, so the published signature is unchanged.
 */
export function transferCascadeFindings(
  stack: unknown,
  options: TransferCascadeOptions = {},
): TransferCascadeFinding[] {
  const out: TransferCascadeFinding[] = [];
  if (!isRec(stack)) return out;

  const served = new Map<string, AnyRec>();
  for (const obj of objectsAsServed(stack, options.storedObjectExtensions).objects) {
    if (typeof obj.name === 'string') served.set(obj.name, obj);
  }

  for (const site of cascadeSites(stack)) {
    const where = `field "${site.child}.${site.field}"`;
    const path = `${site.fieldPath}.transferBehavior`;
    const declared = `Field '${site.field}' on '${site.child}' declares transferBehavior: 'cascade'`;

    const parent = parentOf(site.def);
    const parentDef = parent !== undefined && !parent.startsWith('sys_') ? served.get(parent) : undefined;
    const parentReason = parentDef !== undefined ? parentOffReason(parentDef) : undefined;
    if (parent !== undefined && parentReason !== undefined) {
      out.push({
        severity: 'error',
        rule: TRANSFER_CASCADE_PARENT_WITHOUT_CHANGE_OWNER,
        where,
        path,
        message:
          `${declared} to '${parent}', but '${parent}' does not offer Change Owner: ${parentReason}. ` +
          'A cascade runs only inside a Change Owner of the parent, so it never runs.',
        hint:
          `Set transferBehavior to 'none' or remove it; or, if '${parent}' should offer Change Owner, ` +
          'change it as the reason says.',
      });
    }

    const childDef = served.get(site.child);
    if (childDef === undefined) continue;

    if (site.viaExtension || options.servedObjects === true) {
      const childReason = transferCascadeIneligibilityReason(childDef);
      if (childReason !== undefined) {
        out.push({
          severity: 'error',
          rule: TRANSFER_CASCADE_EXTENSION_CHILD_INELIGIBLE,
          where,
          path,
          message:
            `${declared} through an object extension, but '${site.child}' cannot take a Change Owner ` +
            `cascade: ${childReason}. A cascade moves this object's records by the Change Owner action, so ` +
            'it acts only on an object that offers that action itself.',
          hint: "Set transferBehavior to 'none' or remove it from the extension's field.",
        });
      }
    }

    const denial = apiExposureDenialReason(
      isRec(childDef.enable) ? (childDef.enable as EnableLike) : undefined,
      'update',
    );
    if (denial !== null) {
      const exposure = denial === 'api-disabled'
        ? 'its enable.apiEnabled is false'
        : 'its enable.apiMethods does not include update';
      out.push({
        severity: 'error',
        rule: TRANSFER_CASCADE_CHILD_UPDATE_UNEXPOSED,
        where,
        path,
        message:
          `${declared}, but '${site.child}' does not serve update through the data API: ${exposure}. ` +
          "A cascade moves this object's records as updates through the data API, so Change Owner never " +
          'offers it.',
        hint: denial === 'api-disabled'
          ? `Set transferBehavior to 'none' or remove it; or turn enable.apiEnabled on for '${site.child}'.`
          : `Set transferBehavior to 'none' or remove it; or add 'update' to enable.apiMethods of '${site.child}'.`,
      });
    }
  }
  return out;
}
