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
