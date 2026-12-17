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
 * ## Which served rules are the package's, and which customer rules do not run
 *
 * A customer rule never replaces or switches off a package rule: the registry
 * leaves a pair rule under a name a package ships out, and serves the
 * package's rule under that name. Which package each served rule comes from,
 * and which of the pair's rules it holds, are the registry fold's own
 * decisions, and the served object read reports them
 * (`_validationRuleProvenance`, objectstack#39738): each served rule with its
 * package, and each held pair copy with the package whose rule runs instead.
 * The panel reads that ({@link pairRuleProvenance}) and never compares rule
 * bodies: a served rule is the pair's only when the server names the pair as
 * its package, so a pair copy identical to a package rule, or an extender's
 * rule, can no longer read as the customer's.
 *
 * A customer rule the server reports as held does not run while the package's
 * does. The panel lists it beside the package's rule and says so, naming that
 * package (`ObjectValidationsPanel`), until it is renamed or deleted. A rule
 * of the pair's draft that is not published yet is not served, so the server
 * says nothing of it; the panel only refuses a package rule's name for it, as
 * the extension door does at Save.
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
import { EXTENSION_FIELD_SUFFIX } from '@objectstack/spec/browser-safe';
import type { MetadataReadDecoration } from '@objectstack/spec/kernel';
import type { ObjectExtensionBody } from './customizeOverride.js';

/**
 * objectstack#39661 — the suffix a derived rule name carries: on an installed
 * object (the panel is given the package's rules) the customer suffix, the
 * spec's one spelling of `__c`; on an object of the customer's own, none.
 */
export function customerRuleSuffix(installed: boolean): string {
  return installed ? EXTENSION_FIELD_SUFFIX : '';
}

function ruleNameOf(rule: unknown): string | undefined {
  const name = rule && typeof rule === 'object' ? (rule as { name?: unknown }).name : undefined;
  return typeof name === 'string' ? name : undefined;
}

/** objectstack#39738 — the served object read's rule provenance key (a read decoration, never saved). */
export const VALIDATION_RULE_PROVENANCE_DECORATION = '_validationRuleProvenance' satisfies MetadataReadDecoration;

/** objectstack#39738 — what the server reports of the pair's rules on one object. */
export interface PairRuleProvenance {
  /** The served rules whose package is the pair: the customer's, running. */
  readonly pairOwned: ReadonlySet<string>;
  /** The pair's rules the fold holds, each with the package whose rule runs under its name (`undefined`: unnamed). */
  readonly held: ReadonlyMap<string, string | undefined>;
}

/** No provenance served: every served rule is the package's, and nothing of the pair's is held. */
export const NO_PAIR_RULE_PROVENANCE: PairRuleProvenance = { pairOwned: new Set(), held: new Map() };

/**
 * The pair's part of a served object's `_validationRuleProvenance`: the
 * served rules the server names the pair's, and the pair's copies it holds.
 * An object the decoration is absent from is one no package extends, so every
 * served rule is the package's ({@link NO_PAIR_RULE_PROVENANCE}); so is any
 * read with no pair named.
 */
export function pairRuleProvenance(served: unknown, pairId: string | null | undefined): PairRuleProvenance {
  const entries = served && typeof served === 'object' ? (served as Record<string, unknown>)[VALIDATION_RULE_PROVENANCE_DECORATION] : undefined;
  if (!pairId || !Array.isArray(entries)) return NO_PAIR_RULE_PROVENANCE;
  const pairOwned = new Set<string>();
  const held = new Map<string, string | undefined>();
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, packageId, state, heldBy } = entry as Record<string, unknown>;
    if (typeof name !== 'string' || packageId !== pairId) continue;
    if (state === 'active') pairOwned.add(name);
    else if (state === 'held') held.set(name, typeof heldBy === 'string' ? heldBy : undefined);
  }
  return { pairOwned, held };
}

/** The served rules that belong to the package: every one the server does not name the pair's. */
export function packageRulesOf(served: unknown, provenance: PairRuleProvenance): unknown[] {
  if (!Array.isArray(served)) return [];
  return served.filter((rule) => {
    const name = ruleNameOf(rule);
    return name === undefined || !provenance.pairOwned.has(name);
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
  /** What the served object read reports of the pair's rules ({@link pairRuleProvenance}). */
  readonly ruleProvenance: PairRuleProvenance;
}

/** What the Validations panel is mounted with for an installed object. */
export interface PairRulesPanel {
  /** The object as shown (its fields, the extension's included), with the customer's rules as its `validations`. */
  readonly draft: Record<string, unknown>;
  /** Writes a `{ validations }` edit into the extension buffer. */
  readonly onPatch: (patch: Record<string, unknown>) => void;
  /** The package's own rules, shown read-only. */
  readonly packageRules: readonly unknown[];
  /** The customer's rules the server holds, each with the package whose rule runs instead. */
  readonly heldRules: ReadonlyMap<string, string | undefined>;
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
  /** The object as served: the package's rules plus the pair's published ones (its bodies; ownership is `open.ruleProvenance`). */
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
  const ruleProvenance = open?.ruleProvenance ?? null;
  const packageRules = React.useMemo(() => {
    if (!body || !ruleProvenance) return [];
    return packageRulesOf(served.validations, ruleProvenance);
  }, [served.validations, body, ruleProvenance]);
  const draft = React.useMemo(
    () => ({ ...shown, validations: Array.isArray(body?.validations) ? body.validations : [] }),
    [shown, body],
  );
  if (!open) return null;
  return { draft, onPatch, packageRules, heldRules: open.ruleProvenance.held, disabled: !writable };
}
