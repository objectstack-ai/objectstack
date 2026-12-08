// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling 7411414171 (B)] A validation rule a customer's `.custom` package
 * adds to another package's object never replaces or switches off a package
 * rule. The fold (`ObjectRegistrationFacet.foldExtendersOntoDefinition`)
 * reads the package rules' names here, hands them to the by-name merge
 * (`mergeValidationsByName`, which leaves the customer's copy out), and names
 * each stored copy once. Between two code layers the D9.2a replacement is
 * unchanged. The save door (`objectExtensionItemRefusal`) and `os validate`
 * refuse such a rule before it is stored; this is the load path, which never
 * refuses (ruling 6545641964).
 */

import { EXTENSION_FIELD_SUFFIX, isExtensionFieldName } from '@objectstack/spec/data';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import { stableStringify, validationRuleName, type ObjectContributor } from './registry-top-level.js';

/**
 * [ruling 7411414171 (B)] The validation rules the packages ship for an
 * object, by name, each with the package that ships it: the owner's and every
 * extender's, in fold order, except a `.custom` package's (the customer's
 * layer). The first package to name a rule holds it.
 */
export function packageRuleHoldersOf(contributors: readonly ObjectContributor[]): Map<string, string | undefined> {
  const out = new Map<string, string | undefined>();
  for (const contrib of contributors) {
    if (contrib.ownership !== 'own' && contrib.ownership !== 'extend') continue;
    if (typeof contrib.packageId === 'string' && isCustomizationPackage(contrib.packageId)) continue;
    const rules = contrib.definition?.validations;
    if (!Array.isArray(rules)) continue;
    for (const rule of rules) {
      const name = validationRuleName(rule);
      if (name !== undefined && !out.has(name)) out.set(name, contrib.packageId);
    }
  }
  return out;
}

/**
 * [ruling 7411414171 (B); ruling 6545641964] Say, once per stored copy, that a
 * `.custom` package's extension carries a validation rule under a name a
 * package ships. The fold has left the copy out and runs the package's rule;
 * the customer's rule does not run while the object serves normally, so this
 * is an `error` with its consequence and its fix. Reported, never refused: a
 * package upgrade can take a name a stored extension already holds, and
 * refusing it would drop the customer's layer at boot.
 */
export function reportHeldPairRules(
  this: { readonly reportedRuleCopyChanges: Set<string> },
  objectName: string,
  contrib: ObjectContributor,
  packaged: ReadonlyMap<string, string | undefined>,
): void {
  const rules = contrib.definition?.validations;
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    const ruleName = validationRuleName(rule);
    if (ruleName === undefined || !packaged.has(ruleName)) continue;
    const key = `pair-rule|${objectName}|${contrib.packageId}|${ruleName}|${stableStringify(rule)}`;
    if (this.reportedRuleCopyChanges.has(key)) continue;
    this.reportedRuleCopyChanges.add(key);
    const holder = packaged.get(ruleName);
    const rename = isExtensionFieldName(ruleName)
      ? `another name of its own ending in \`${EXTENSION_FIELD_SUFFIX}\``
      : `"${ruleName}${EXTENSION_FIELD_SUFFIX}"`;
    console.error(
      `[Registry] [pair_validation_rule_name_held] Object "${objectName}": the customization package ` +
        `"${contrib.packageId}" adds validation rule "${ruleName}", a name ${holder ? `package "${holder}"` : 'a package'} ` +
        'ships a rule under. A customer rule never replaces or switches off a package rule, so the package\'s rule ' +
        'is enforced and the customization\'s copy does not run, while the object serves normally. To keep the ' +
        `customer's rule, rename it to ${rename} and save the extension again` +
        (isExtensionFieldName(ruleName)
          ? '.'
          : ', or run `os migrate meta --stored --apply`, which renames each such stored rule.'),
    );
  }
}

/**
 * [ruling 7411414171 (B); #39738] One validation rule of a served object, as
 * the fold that serves it decided: the package whose rule it is, and whether
 * it runs. `active`: the rule is in the served `validations` (its own
 * `active: false` aside, which is the rule's switch, not this). `held`: a
 * `.custom` package's copy under a name a package ships ({@link
 * packageRuleHoldersOf}); the fold left it out, so it does not run, and
 * `heldBy` names the package whose rule runs under that name.
 */
export interface ValidationRuleProvenance {
  readonly name: string;
  /** The package that contributes the rule; absent when its contributor names none. */
  readonly packageId?: string;
  readonly state: 'active' | 'held';
  /** `held` only: the package whose rule runs under the name; absent when its contributor names none. */
  readonly heldBy?: string;
}

/**
 * [#39738] What the fold did with each rule name, recorded as it merges:
 * which contributor's rule a name ends on, and which `.custom` copies it left
 * out. Filled by {@link noteFoldedRules} with the same `packaged` set the merge
 * is handed, so the record and the served `validations` are one decision.
 */
export interface FoldedRuleLedger {
  readonly owners: Map<string, string | undefined>;
  readonly held: Map<string, ValidationRuleProvenance>;
  /** Whether any `extend` contributor was folded: without one, every served rule is the owner's. */
  extended: boolean;
}

export function newFoldedRuleLedger(): FoldedRuleLedger {
  return { owners: new Map(), held: new Map(), extended: false };
}

/**
 * [#39738] Record one `extend` contributor's rules as the merge takes them
 * (`mergeValidationsByName`): a rule of a name in `packaged` (handed only for a
 * `.custom` layer, as the merge is) is held; any other ends the name on this
 * contributor, a later layer's rule replacing an earlier one's (D9.2a).
 */
export function noteFoldedRules(
  ledger: FoldedRuleLedger,
  contrib: ObjectContributor,
  packaged: ReadonlyMap<string, string | undefined> | undefined,
): void {
  ledger.extended = true;
  const rules = contrib.definition?.validations;
  if (!Array.isArray(rules)) return;
  for (const rule of rules) {
    const name = validationRuleName(rule);
    if (name === undefined) continue;
    if (packaged?.has(name)) {
      const holder = packaged.get(name);
      ledger.held.set(name, {
        name,
        ...(contrib.packageId === undefined ? {} : { packageId: contrib.packageId }),
        state: 'held',
        ...(holder === undefined ? {} : { heldBy: holder }),
      });
    } else {
      ledger.owners.set(name, contrib.packageId);
    }
  }
}

/**
 * The served objects whose rules more than one package folds, each with its
 * rules' provenance. Keyed on the served body's identity, as the related-list
 * arrangement is (`registry-custom-arrangement.ts`), so a fold of other
 * contributors (a package's own export layer) answers for itself and an entry
 * leaves with the body it describes.
 */
const servedRuleProvenance = new WeakMap<object, readonly ValidationRuleProvenance[]>();

/**
 * [#39738] Record, once per served body, each served rule with the package it
 * ends on (a name no `extend` contributor folded is the owner's, `ownerPackageId`),
 * then each held copy. Nothing is recorded when no `extend` contributor was
 * folded: every served rule is then the owner's, and the read says so by
 * carrying no decoration.
 */
export function rememberValidationRuleProvenance(
  served: unknown,
  ledger: FoldedRuleLedger,
  ownerPackageId: string | undefined,
): void {
  if (!ledger.extended || typeof served !== 'object' || served === null) return;
  const out: ValidationRuleProvenance[] = [];
  const rules = (served as { validations?: unknown }).validations;
  const seen = new Set<string>();
  for (const rule of Array.isArray(rules) ? rules : []) {
    const name = validationRuleName(rule);
    if (name === undefined || seen.has(name)) continue;
    seen.add(name);
    const packageId = ledger.owners.has(name) ? ledger.owners.get(name) : ownerPackageId;
    out.push({ name, ...(packageId === undefined ? {} : { packageId }), state: 'active' });
  }
  out.push(...ledger.held.values());
  if (out.length > 0) servedRuleProvenance.set(served, out);
}

/** [#39738] A served body's rule provenance, or `undefined` when no `extend` contributor folds the object. */
export function validationRuleProvenanceOf(served: unknown): readonly ValidationRuleProvenance[] | undefined {
  return typeof served === 'object' && served !== null ? servedRuleProvenance.get(served) : undefined;
}

/**
 * [#39738] The body of `SchemaRegistry#getValidationRuleProvenance`: the
 * provenance the served fold of `name` recorded ({@link
 * rememberValidationRuleProvenance}), read off the served fold's own body so
 * this answer and the served `validations` cannot disagree. Accepts a short
 * name or an FQN, as `getObject` does.
 */
export function getValidationRuleProvenance(
  this: { resolveObjectKey(name: string): string | undefined; resolveObject(fqn: string): unknown },
  name: string,
): ValidationRuleProvenance[] | undefined {
  const fqn = this.resolveObjectKey(name);
  const provenance = fqn === undefined ? undefined : validationRuleProvenanceOf(this.resolveObject(fqn));
  return provenance === undefined ? undefined : provenance.map((entry) => ({ ...entry }));
}
