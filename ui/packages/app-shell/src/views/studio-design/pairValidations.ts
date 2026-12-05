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
 * A customer rule never replaces or switches off a package rule: the registry
 * leaves a pair rule under a name a package ships out, and serves the
 * package's rule under that name. So the object as served carries every
 * package rule, and beside them the pair's PUBLISHED rules whose names no
 * package holds. A served rule is the pair's only when the published extension
 * declares its name AND the served rule is that published copy, compared as
 * the rules run ({@link sameRule}). Every other served rule is the package's,
 * a draft-only name included: a draft is not served. The served object names
 * no package per rule, so this comparison is the only witness the panel has;
 * a pair copy identical to the package's rule reads as the pair's, and the
 * extension door still refuses its name at Save.
 *
 * A customer rule under a name a package rule holds is held: it does not run
 * while the package's does. The panel lists it beside the package's rule,
 * named as taken (`ObjectValidationsPanel`), until it is renamed or deleted.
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
import { EXTENSION_FIELD_SUFFIX, ValidationRuleSchema } from '@objectstack/spec/data';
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

/** Each rule in `list` by its `name`; a member with no string name is skipped, the first of a name kept. */
export function rulesByName(list: unknown): ReadonlyMap<string, unknown> {
  const out = new Map<string, unknown>();
  if (!Array.isArray(list)) return out;
  for (const rule of list) {
    const name = ruleNameOf(rule);
    if (name !== undefined && !out.has(name)) out.set(name, rule);
  }
  return out;
}

/** `value` with an expression read as its source, `_`-prefixed stamps and unset keys dropped, keys in order. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  const record = value as Record<string, unknown>;
  if (typeof record.dialect === 'string' && typeof record.source === 'string') return record.source;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (key.startsWith('_') || record[key] === undefined) continue;
    out[key] = canonical(record[key]);
  }
  return out;
}

/** A rule as it runs: parsed by the spec (its defaults filled), stamps dropped; as written when it does not parse. */
function runningForm(rule: unknown): string {
  const bare = canonical(rule);
  const parsed = ValidationRuleSchema.safeParse(bare);
  return JSON.stringify(canonical(parsed.success ? parsed.data : bare));
}

/** Whether two rule bodies run the same: a stored body and the body the registry serves for it. */
export function sameRule(a: unknown, b: unknown): boolean {
  return runningForm(a) === runningForm(b);
}

/**
 * The served rules that belong to the package: every one except the pair's
 * own published copies (see "Which served rules are the package's").
 */
export function packageRulesOf(served: unknown, published: ReadonlyMap<string, unknown>): unknown[] {
  if (!Array.isArray(served)) return [];
  return served.filter((rule) => {
    const name = ruleNameOf(rule);
    return !(name !== undefined && published.has(name) && sameRule(rule, published.get(name)));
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
  /** The rules the pair's published extension declares, by name ({@link rulesByName}). */
  readonly publishedRules: ReadonlyMap<string, unknown>;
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
    return packageRulesOf(served.validations, publishedRules);
  }, [served.validations, body, publishedRules]);
  const draft = React.useMemo(
    () => ({ ...shown, validations: Array.isArray(body?.validations) ? body.validations : [] }),
    [shown, body],
  );
  if (!open) return null;
  return { draft, onPatch, packageRules, disabled: !writable };
}
