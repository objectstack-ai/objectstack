// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os validate`'s half of the override write gate (ADR-0146 D2, ruling A on
 * #28390; card #28410).
 *
 * ## One judge, not a second rule
 *
 * The verdict is `@objectstack/metadata-protocol`'s `judgeOverrideWrite`, the
 * SAME function the publish doors (`saveMetaItem`, `publishMetaItem`,
 * `publishPackageDrafts`) and the marketplace managed install ask. ⛔ Not an
 * `@objectstack/lint` rule and not a re-spelling of it here: a twin agrees
 * with the doors only until one of the two is edited. What this module owns
 * is the WALK — which items an artifact carries, under which package, and
 * which packages of the artifact's closure ship the same name — and nothing
 * about the verdict.
 *
 * ## The walk
 *
 * Each package of the artifact (`packages[]`, ADR-0130 D4), or the stack
 * itself when it carries none, is judged against its dependency closure:
 * the manifest's `dependencies`, followed transitively through the packages
 * this same artifact carries.
 *
 *   - A same-named item is found only where both packages are in this
 *     artifact: a base the artifact does not carry is not visible here, and
 *     the publish door judges that write against the installed base.
 *   - A DECLARED item (`overrides: { package, basedOn }`) is judged whole —
 *     the pair predicate, the closure, the type — wherever its base lives.
 *     When the base is in the closure but not in this artifact, whether it
 *     ships the name is the one fact this door cannot read, so it is assumed
 *     and the publish door answers it.
 *
 * Items are named the way the registry names them (`overrideWriteItemsOf`,
 * the walk the marketplace install door asks too): an `action` by
 * `<objectName>:<name>`, a `views:` container by the views it expands into.
 *
 * [ADR-0159 D4, D7-b; #37112] A package ships a `form` in either type: as a
 * `forms:` item, or as an old shape its `views:` carry, read through the
 * projection (`shippedFormNames`, `@objectstack/lint`, over
 * `projectViewForms`). The publish door counts the base's `view` artifacts
 * the same way (`overrideWriteVerdict`), so an override of a form a base still
 * ships as a view is admitted here as it is there, and one of a form the base
 * ships in neither type is refused here as it is there. That refusal keeps the
 * door's `message` verbatim and adds D7-b's remedy (`formOverrideBaseRemedy`)
 * under the lint rule id that explains it (`form-override-base-ships-no-form`):
 * the gate's generic exit keeps the override as the pair's own `form` item,
 * which is what D7-b exists to prevent for a record form's override.
 */

import {
  FORM_OVERRIDE_BASE_RULE_GRADE,
  FORM_OVERRIDE_BASE_SHIPS_NO_FORM,
  formOverrideBaseRemedy,
  shippedFormNames,
} from '@objectstack/lint';
import { judgeOverrideWrite, overrideWriteItemsOf, type OverrideWriteItem } from '@objectstack/metadata-protocol';
import { OverrideDeclarationSchema } from '@objectstack/spec/kernel';
import type { InstalledManifestLookup } from '@objectstack/metadata-core';

import { artifactPackages } from './artifact-packages.js';
import { explainPointer } from './format.js';

/** One refusal, located. `message` is the publish door's, verbatim. */
export interface OverrideDeclarationRefusalRow {
  /** Where the item sits in the parsed stack, e.g. `packages[1].manifest.views[0]`. */
  path: string;
  /** The code the publish door refuses the same write with. */
  code: 'NOT_OVERRIDABLE';
  /** Which of the gate's refusals this is (`judgeOverrideWrite`'s `rule`). */
  rule: string;
  /** The package the item is written into. */
  packageId: string;
  message: string;
  /**
   * [ADR-0159 D7-b] Set on a `form` override whose base ships no form of its
   * name: the lint rule whose explanation covers it, and the way out it
   * prints in place of the gate's generic exit (remove the item, or correct
   * the name).
   */
  lintRule?: typeof FORM_OVERRIDE_BASE_SHIPS_NO_FORM;
  remedy?: string;
}

interface WalkedPackage {
  id: string;
  /** The package's manifest as the artifact carries it. */
  manifest: Record<string, unknown> | undefined;
  dependencies: string[];
  items: OverrideWriteItem[];
  /** The form names it ships in either type: `forms:` items and the projection of its `views:`. */
  shippedForms: Set<string>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

const dependencyIds = (manifest: Record<string, unknown> | undefined): string[] => {
  const declared = manifest?.dependencies;
  if (Array.isArray(declared)) return declared.filter((d): d is string => typeof d === 'string');
  return isRecord(declared) ? Object.keys(declared) : [];
};

/** The artifact's packages: `packages[]`, or the stack itself as one package. */
function packagesOf(parsed: Record<string, unknown>): WalkedPackage[] {
  const entries = artifactPackages(parsed);
  if (entries.length > 0) {
    return entries.map(({ index, id, body }) => ({
      id,
      manifest: body,
      dependencies: dependencyIds(body),
      items: overrideWriteItemsOf(body, `packages[${index}].manifest.`),
      shippedForms: shippedFormNames(body),
    }));
  }
  const manifest = isRecord(parsed.manifest) ? parsed.manifest : undefined;
  const id = typeof manifest?.id === 'string' && manifest.id !== '' ? manifest.id : undefined;
  if (id === undefined) return [];
  return [{
    id,
    manifest,
    dependencies: dependencyIds(manifest),
    items: overrideWriteItemsOf(parsed, ''),
    shippedForms: shippedFormNames(parsed),
  }];
}

/** `id`'s dependency closure, followed through the packages this artifact carries. */
function closureOf(id: string, byId: ReadonlyMap<string, WalkedPackage>): string[] {
  const seen = new Set<string>();
  const queue = [...(byId.get(id)?.dependencies ?? [])];
  while (queue.length > 0) {
    const next = queue.shift()!;
    if (next === id || seen.has(next)) continue;
    seen.add(next);
    queue.push(...(byId.get(next)?.dependencies ?? []));
  }
  return [...seen];
}

/**
 * Every item of the parsed stack the publish door would refuse under the
 * override write gate — an undeclared same name inside the closure, or an
 * `overrides` declaration the gate does not admit.
 */
export function findOverrideDeclarationRefusals(parsed: Record<string, unknown>): OverrideDeclarationRefusalRow[] {
  const packages = packagesOf(parsed);
  const byId = new Map(packages.map((p) => [p.id, p]));
  const shipped = new Map(packages.map((p) => [p.id, new Set([
    ...p.items.map((i) => `${i.type}\u0000${i.identity}`),
    ...[...p.shippedForms].map((name) => `form\u0000${name}`),
  ])]));
  // The manifests this artifact carries, as the pair lookup reads installed
  // ones: who may declare an override of a base is its App's pair.
  const installed: InstalledManifestLookup = (packageId) => byId.get(packageId)?.manifest;
  const rows: OverrideDeclarationRefusalRow[] = [];
  for (const pkg of packages) {
    const dependencies = closureOf(pkg.id, byId);
    for (const walked of pkg.items) {
      const key = `${walked.type}\u0000${walked.identity}`;
      const shippers = dependencies.filter((d) => shipped.get(d)?.has(key));
      // A malformed `overrides` is no declaration (the schema step reports
      // it), so it names no base here either, as the gate reads it.
      const declared = isRecord(walked.item) ? OverrideDeclarationSchema.safeParse(walked.item.overrides) : undefined;
      const base = declared?.success ? declared.data.package : undefined;
      // A declared base the closure names but this artifact does not carry:
      // whether it ships the name is read at the publish door.
      if (base !== undefined && dependencies.includes(base) && !byId.has(base) && !shippers.includes(base)) {
        shippers.push(base);
      }
      // [#30065] The base's own item of this identity, when this artifact
      // carries the base: what a declared action override is judged against.
      const baseItemOf = (baseId: string): unknown =>
        byId.get(baseId)?.items.find((i) => `${i.type}\u0000${i.identity}` === key)?.item;
      // [#30623] The base's items of this type, when this artifact carries
      // the base: what the ships-no-such-item refusal names an action's
      // object from.
      const baseItemsOf = (baseId: string): unknown[] =>
        (byId.get(baseId)?.items ?? []).filter((i) => i.type === walked.type).map((i) => i.item);
      const verdict = judgeOverrideWrite(
        { type: walked.type, name: walked.name, packageId: pkg.id, item: walked.item },
        { dependencies, shippers, baseItemOf, baseItemsOf, installed },
      );
      if (verdict.verdict !== 'refuse') continue;
      const row: OverrideDeclarationRefusalRow = {
        path: walked.path, code: 'NOT_OVERRIDABLE', rule: verdict.rule, packageId: pkg.id, message: verdict.message,
      };
      if (walked.type === 'form' && verdict.rule === FORM_OVERRIDE_BASE_RULE_GRADE && base !== undefined) {
        row.lintRule = FORM_OVERRIDE_BASE_SHIPS_NO_FORM;
        row.remedy = formOverrideBaseRemedy(walked.name, base);
      }
      rows.push(row);
    }
  }
  return rows;
}

/**
 * `os validate`'s text line for one refusal: the door's sentence, or — for a
 * `form` override whose base ships no form (ADR-0159 D7-b) — D7-b's remedy and
 * the rule line that points at its explanation, in place of the gate's generic
 * exit, which would keep the override as the pair's own `form` item.
 */
export function overrideRefusalLine(row: OverrideDeclarationRefusalRow): string {
  if (row.remedy === undefined || row.lintRule === undefined) return `${row.path} [${row.code}] ${row.message}`;
  return `${row.path} [${row.code}] ${row.remedy}\n      rule: ${row.lintRule}${explainPointer(row.lintRule)}`;
}
