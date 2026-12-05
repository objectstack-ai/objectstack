// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0146 D10 — an extended object's whole arrangement is the paired
 * `.custom` package's, at `os validate` and `os build`.
 *
 * The verdict is `@objectstack/metadata-protocol`'s `judgeExtensionArrangement`,
 * the one the save, restore, publish and install doors ask, so a green
 * validate is an artifact those doors admit: `fieldGroups`, `relatedLists`
 * and `actionLayout` on an `objectExtensions` entry only in a base's paired
 * `.custom` package; any other package places what it brings with `place`,
 * and its actions by their own `locations` and `order`. This module only
 * hands it the artifact's packages, the reading
 * `findExtensionFieldSuffixRefusals` (`./extension-field-suffix.ts`) takes. A
 * stack naming no package id is not judged, as the judge skips a write bound
 * to no package.
 *
 * [ruling 7411414171 (B)] {@link findPairValidationRuleNameRefusals} hands the
 * same packages to the save door's rule-name judge
 * (`judgePairValidationRuleNames`): a validation rule a `.custom` package's
 * extension adds ends in `__c`, and carries no rule name another package of
 * the artifact ships for the object.
 */

import { judgeExtensionArrangement, judgePairValidationRuleNames } from '@objectstack/metadata-protocol';
import { isCustomizationPackage } from '@objectstack/spec/kernel';

import { artifactPackages } from './artifact-packages.js';

/** One refused arrangement key, located. `message` is the doors' sentence, verbatim. */
export interface ExtensionArrangementRefusalRow {
  /** Where the key sits in the parsed stack, e.g. `packages[1].manifest.objectExtensions[0].fieldGroups`. */
  path: string;
  /** The code the active doors refuse the same key with. */
  code: 'VALIDATION_ERROR';
  /** The key as written: `fieldGroups`, `relatedLists` or `actionLayout`. */
  key: string;
  /** The package the extension is declared in. */
  packageId: string;
  message: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every arrangement key of the parsed stack the rule refuses. */
export function findExtensionArrangementRefusals(parsed: Record<string, unknown>): ExtensionArrangementRefusalRow[] {
  const entries = artifactPackages(parsed);
  const subjects = entries.length > 0
    ? entries.map(({ index, id, body }) => ({
      packageId: id, objectExtensions: body.objectExtensions, at: `packages[${index}].manifest.`,
    }))
    : [{
      packageId: isRecord(parsed.manifest) ? (parsed.manifest.id as string | undefined) : undefined,
      objectExtensions: parsed.objectExtensions,
    }];
  return subjects.flatMap((subject) => judgeExtensionArrangement(subject).map((r) => ({
    path: r.path, code: 'VALIDATION_ERROR' as const, key: r.key, packageId: r.packageId, message: r.message,
  })));
}

/** One refused rule name, located. `message` is the save door's sentence, verbatim. */
export interface PairValidationRuleNameRefusalRow {
  /** Where the name sits in the parsed stack, e.g. `packages[1].manifest.objectExtensions[0].validations[0].name`. */
  path: string;
  /** The code the save door refuses the same rule with. */
  code: 'VALIDATION_ERROR';
  /** `held_by_package` or `unsuffixed_in_pair`. */
  rule: string;
  /** The package the extension is declared in. */
  packageId: string;
  message: string;
}

/** The names of the objects a package body declares: an array of `{ name }`, or a record keyed by name. */
function objectNamesOf(objects: unknown): Set<string> {
  const out = new Set<string>();
  if (Array.isArray(objects)) {
    for (const o of objects) if (isRecord(o) && typeof o.name === 'string') out.add(o.name);
  } else if (isRecord(objects)) {
    for (const [key, o] of Object.entries(objects)) out.add(isRecord(o) && typeof o.name === 'string' ? o.name : key);
  }
  return out;
}

/** The rules a package body ships for `object`: its own object's, then its extensions'. */
function ruleNamesFor(body: Record<string, unknown>, object: string): string[] {
  const names: string[] = [];
  const collect = (rules: unknown) => {
    if (!Array.isArray(rules)) return;
    for (const r of rules) if (isRecord(r) && typeof r.name === 'string' && r.name !== '') names.push(r.name);
  };
  const objects = body.objects;
  if (Array.isArray(objects)) {
    for (const o of objects) if (isRecord(o) && o.name === object) collect(o.validations);
  } else if (isRecord(objects)) {
    for (const [key, o] of Object.entries(objects)) {
      if (isRecord(o) && (o.name ?? key) === object) collect(o.validations);
    }
  }
  if (Array.isArray(body.objectExtensions)) {
    for (const e of body.objectExtensions) if (isRecord(e) && e.extend === object) collect(e.validations);
  }
  return names;
}

/**
 * [ruling 7411414171 (B)] Every validation rule name a `.custom` package's
 * object extension adds that the `object_extension` save door refuses: one
 * whose name does not end in `__c`, or that carries the name of a rule another
 * package of this artifact ships for the same object. The verdict is
 * `@objectstack/metadata-protocol`'s `judgePairValidationRuleNames`, the save
 * door's own, so the sentence is the door's. The package rules are the ones
 * the artifact carries: a base the stack only depends on is not read here, and
 * its names are judged at the save door and the fold.
 */
export function findPairValidationRuleNameRefusals(parsed: Record<string, unknown>): PairValidationRuleNameRefusalRow[] {
  const entries = artifactPackages(parsed);
  const subjects = entries.length > 0
    ? entries.map(({ index, id, body }) => ({ id, body, at: `packages[${index}].manifest.` }))
    : [{
      id: isRecord(parsed.manifest) ? (parsed.manifest.id as string | undefined) : undefined,
      body: parsed,
      at: '',
    }];
  return subjects.flatMap(({ id, body, at }) => {
    const own = objectNamesOf(body.objects);
    return judgePairValidationRuleNames({
      packageId: id,
      objectExtensions: body.objectExtensions,
      ownsObject: (object) => own.has(object),
      packageRulesOf: (object) => {
        const held = new Map<string, string>();
        for (const other of entries) {
          if (other.id === id || isCustomizationPackage(other.id)) continue;
          for (const name of ruleNamesFor(other.body, object)) if (!held.has(name)) held.set(name, other.id);
        }
        return held;
      },
      at,
    }).map((r) => ({
      path: r.path, code: 'VALIDATION_ERROR' as const, rule: r.rule, packageId: r.packageId, message: r.message,
    }));
  });
}
