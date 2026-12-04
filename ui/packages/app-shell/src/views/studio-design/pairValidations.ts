// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39471 (ADR-0146 D2, D3, D10) — the Validations tab of an
 * installed object: the package's own rules, read-only, and the customer's
 * rules, written into the object's extension in the base's paired `.custom`
 * package.
 *
 * ## Where a customer's rule lives
 *
 * `ObjectExtensionSchema.validations` is the extension's rule list, and the
 * ObjectQL registry merges it onto the object it extends
 * (`mergeObjectDefinitions`), so a rule saved there runs on every record save
 * of the object. Measured end to end over the real store, protocol and HTTP
 * dispatcher: a rule published in the pair's extension refuses a matching
 * insert (`VALIDATION_FAILED`), stays after the base is registered again (a
 * reinstall) and after a restart reads the stored row back, and the pair's
 * export carries it. Pinned in
 * `packages/runtime/src/domains/meta-object-extension-item.test.ts`.
 *
 * So this module writes nothing of its own. The Data pillar already holds the
 * pair's extension of a base object as one buffer (its `__c` fields, field
 * patches and layout) and saves and publishes it through the ensure door with
 * the top bar's Save. A rule edit is one more key of that buffer.
 *
 * ## Which served rules are the package's
 *
 * The object as served already carries the pair's PUBLISHED rules, merged in by
 * name. A served rule is the customer's when the buffer declares its name, or
 * the published extension did (a rule the buffer has since removed or renamed
 * is still served until the Save publishes). Every other served rule is the
 * package's.
 *
 * ## Why a package rule's name is refused, and a customer rule ends in `__c`
 *
 * A customer rule never replaces or switches off a package rule (ruling
 * objectstack#39661, B): the extension door refuses a rule bearing a package
 * rule's name, and one whose name does not end in `__c`, and the registry
 * leaves such a stored copy out and runs the package's rule. So the panel
 * refuses a name a package rule holds (`ObjectValidationsPanel`'s
 * `packageRules`), and every name it derives for a customer rule carries the
 * suffix ({@link customerRuleSuffix}), so a package's next version can never
 * take it.
 */

import * as React from 'react';
import { EXTENSION_FIELD_SUFFIX } from '@objectstack/spec/data';
import type { ObjectExtensionBody } from './customizeOverride.js';

/**
 * objectstack#39661 — the suffix a derived rule name carries: on an installed
 * object (the panel is given the package's rules) the customer suffix, the
 * spec's one spelling of `__c`; on an object of the customer's own, none.
 */
export function customerRuleSuffix(installed: boolean): string {
  return installed ? EXTENSION_FIELD_SUFFIX : '';
}

/** The `name` of each rule in `list`, in order; a member with no string name is skipped. */
export function ruleNamesOf(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((rule) =>
    rule && typeof rule === 'object' && typeof (rule as { name?: unknown }).name === 'string'
      ? [(rule as { name: string }).name]
      : [],
  );
}

/** The served rules that belong to the package: every one whose name `pairNames` does not hold. */
export function packageRulesOf(served: unknown, pairNames: ReadonlySet<string>): unknown[] {
  if (!Array.isArray(served)) return [];
  return served.filter((rule) => {
    const name = rule && typeof rule === 'object' ? (rule as { name?: unknown }).name : undefined;
    return !(typeof name === 'string' && pairNames.has(name));
  });
}

/** `body` with its rules replaced by `rules`; an empty list takes the key off, so the published rules leave on Save. */
export function extensionWithRules(body: ObjectExtensionBody, rules: unknown): ObjectExtensionBody {
  const out: ObjectExtensionBody = { ...body };
  if (Array.isArray(rules) && rules.length > 0) out.validations = rules;
  else delete out.validations;
  return out;
}

/** The pillar's extension buffer, as far as this module reads it. */
export interface PairRulesBuffer {
  readonly body: ObjectExtensionBody;
  /** The rule names the pair's published extension declares. */
  readonly publishedRules: ReadonlySet<string>;
}

/** What the Validations panel is mounted with for an installed object. */
export interface PairRulesPanel {
  /** The object as shown (its fields, the extension's included), with the customer's rules as its `validations`. */
  readonly draft: Record<string, unknown>;
  /** Writes a `{ validations }` edit into the extension buffer. */
  readonly onPatch: (patch: Record<string, unknown>) => void;
  /** The package's own rules, shown read-only. */
  readonly packageRules: readonly unknown[];
  /** The extension is not writable here (walled). */
  readonly disabled: boolean;
}

/**
 * The Validations panel's inputs for an installed object whose extension
 * buffer is open, or `null` (not an installed object, or its buffer still
 * loading), when the panel keeps its plain mount.
 */
export function usePairRules<T extends PairRulesBuffer>(input: {
  open: T | null;
  writable: boolean;
  /** The object as served: the package's rules plus the pair's published ones. */
  served: Record<string, unknown>;
  /** The object as the pillar shows it, the extension's fields folded in. */
  shown: Record<string, unknown>;
  setBuffer: React.Dispatch<React.SetStateAction<T | null>>;
  setDirty: (dirty: boolean) => void;
}): PairRulesPanel | null {
  const { open, writable, served, shown, setBuffer, setDirty } = input;
  const onPatch = React.useCallback(
    (patch: Record<string, unknown>) => {
      if (!writable || !('validations' in patch)) return;
      setBuffer((prev) => (prev ? { ...prev, body: extensionWithRules(prev.body, patch.validations) } : prev));
      setDirty(true);
    },
    [writable, setBuffer, setDirty],
  );
  const body = open?.body ?? null;
  const publishedRules = open?.publishedRules ?? null;
  const packageRules = React.useMemo(() => {
    if (!body || !publishedRules) return [];
    return packageRulesOf(served.validations, new Set([...ruleNamesOf(body.validations), ...publishedRules]));
  }, [served.validations, body, publishedRules]);
  const draft = React.useMemo(
    () => ({ ...shown, validations: Array.isArray(body?.validations) ? body.validations : [] }),
    [shown, body],
  );
  if (!open) return null;
  return { draft, onPatch, packageRules, disabled: !writable };
}
