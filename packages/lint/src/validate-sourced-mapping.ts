// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D1–D4, #32062] A mapping that names a source (`connectorSource` or
 * `datasourceSource`), judged when it is saved as `defineStack` judges it when
 * it is built.
 *
 * Before this rule every metadata door answered 200 to a pull no run could
 * honour (a target that is not `managedBy: 'synced'`, a source object with no
 * key), and the author met the refusal at the job's first run.
 *
 * The verdicts and their sentences are `sourcedMappingFindings`'
 * (`@objectstack/spec/data`), the function `defineStack` calls, so the build
 * and the door cannot disagree. ⛔ No rule is written here. What this module
 * decides is what each door answers:
 *
 * - `sourced-mapping-refused` (`error`): no run could be honoured. Refused by
 *   the CLI commands and by the door.
 * - `sourced-mapping-not-exact` (`warning`, door only): the key or an integer
 *   watermark is not declared exact. The run judges each value, so a mapping
 *   that copies correctly today stays editable. The CLI commands refuse it as
 *   `sourced-mapping-refused`.
 * - `sourced-mapping-run-refused` (`warning`, door only): every run is refused
 *   as things stand, for a reason the door cannot settle or the build accepts.
 *   An object the snapshot does not hold is one: it may be published later,
 *   and under a package closure it may exist outside it. The build refuses
 *   that name itself, holding every object of the stack.
 * - `sourced-mapping-deletions-unmarked` (`warning`, door only): every run
 *   writes its rows and marks no deletion, though the delete policy asks for it.
 * - `sourced-mapping-override-not-pulled` (`warning`, door only): the item
 *   declares `overrides`, and the pull of a packaged job reads the packaged
 *   mapping, never the customization.
 *
 * At the door a `fieldMapping` target that names no field is an error too, by
 * `validateMappingTargetFields`, the rule the CLI commands already run. Only
 * for a mapping with a source: a plain import mapping is refused by the import
 * endpoint, and its saves are not judged here.
 *
 * A connector that is not registered is not said at this door: no per-write
 * snapshot carries `connectors`. Saving the job that pulls says it.
 */

import { sourcedMappingFindings } from '@objectstack/spec/data';

import { collectionEntries } from './collection-entries.js';
import { closureDependencyRemedy, objectsAsServed, packagesOf, recordsOf } from './object-graph.js';
import { topLevelObjectsAsServed, withFieldsExtensionsAdd } from './top-level-context.js';
import { validateMappingTargetFields } from './validate-mapping-target-fields.js';

/** A mapping with a source that no pull could honour. */
export const SOURCED_MAPPING_REFUSED = 'sourced-mapping-refused';
/** A mapping with a source whose key or integer watermark is not declared exact, saved all the same. */
export const SOURCED_MAPPING_NOT_EXACT = 'sourced-mapping-not-exact';
/** A mapping with a source whose every run is refused as things stand. */
export const SOURCED_MAPPING_RUN_REFUSED = 'sourced-mapping-run-refused';
/** A mapping with a source whose pulls mark no deletion, though its delete policy asks for it. */
export const SOURCED_MAPPING_DELETIONS_UNMARKED = 'sourced-mapping-deletions-unmarked';
/** A customization of a packaged mapping, which a packaged job's pull does not read. */
export const SOURCED_MAPPING_OVERRIDE_NOT_PULLED = 'sourced-mapping-override-not-pulled';

export interface SourcedMappingFindingReport {
  severity: 'error' | 'warning';
  rule: string;
  /** Human-readable location, e.g. `mapping "order_pull"`. */
  where: string;
  /** Config path, e.g. `mappings[0].datasourceSource.object`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** `['fieldMapping', '2', 'transform']` → `.fieldMapping[2].transform`. */
const spell = (path: readonly string[]): string => path.map((p) => (/^\d+$/.test(p) ? `[${p}]` : `.${p}`)).join('');

/**
 * Report what is wrong with every mapping of `stack` that names a source.
 * Reads `stack.mappings`, `stack.objects` and the objects of
 * `stack.packages[]`, with the fields every `objectExtensions` entry adds; safe
 * on any shape.
 *
 * @param options.atDoor `true` at the runtime gate, where `stack.objects` is
 *   what the host serves and the written mapping is the only one.
 * @param options.packageScope The package closure the gate narrowed
 *   `stack.objects` to, when one was in force: the remedy for an object
 *   outside it is a declared dependency.
 */
export function validateSourcedMapping(
  stack: AnyRec,
  options: {
    atDoor?: boolean;
    packageScope?: { readonly packageId: string; readonly dependencies: readonly string[] };
  } = {},
): SourcedMappingFindingReport[] {
  const out: SourcedMappingFindingReport[] = [];
  if (!isRec(stack)) return out;
  const mappings = collectionEntries(stack.mappings, 'mappings')
    .filter(({ rec }) => rec.connectorSource !== undefined || rec.datasourceSource !== undefined);
  if (mappings.length === 0) return out;
  const atDoor = options.atDoor === true;

  const objects = new Map<string, AnyRec>();
  for (const o of objectsAsServed(stack).objects) if (str(o.name)) objects.set(str(o.name), o);
  // An object only the top level declares, as served; then what a package ships.
  for (const o of topLevelObjectsAsServed(stack)) if (str(o.name) && !objects.has(str(o.name))) objects.set(str(o.name), o);
  for (const { manifest } of packagesOf(stack)) {
    if (!isRec(manifest)) continue;
    for (const o of recordsOf(manifest.objects)) if (str(o.name) && !objects.has(str(o.name))) objects.set(str(o.name), o);
  }
  // [#45531] And the fields an extension adds to it, from any package or the top level.
  for (const o of withFieldsExtensionsAdd(stack, [...objects.values()])) objects.set(str(o.name), o);

  for (const { rec, path } of mappings) {
    const where = `mapping "${str(rec.name) || path}"`;
    for (const finding of sourcedMappingFindings(rec, (name) => objects.get(name))) {
      const at = `${path}${spell(finding.path)}`;
      if (finding.kind === 'refused' || (finding.kind === 'inexact' && !atDoor)) {
        out.push({
          severity: 'error',
          rule: SOURCED_MAPPING_REFUSED,
          where,
          path: at,
          message: finding.message,
          hint: 'Correct the mapping as the message says; every pull of it would be refused, or would copy the wrong rows',
        });
        continue;
      }
      // The build refuses an unresolved name itself, and accepts what is only a notice.
      if (!atDoor) continue;
      if (finding.kind === 'inexact') {
        out.push({
          severity: 'warning',
          rule: SOURCED_MAPPING_NOT_EXACT,
          where,
          path: at,
          message: `${finding.message} The build refuses this declaration; a save does not, because a run copies the rows ` +
            'while every such value reads back exactly, and stops at the first that does not.',
          hint: 'Correct the field of the source object as the message says, or key the source on a string column',
        });
        continue;
      }
      if (finding.kind === 'notice') {
        out.push({
          severity: 'warning',
          rule: SOURCED_MAPPING_RUN_REFUSED,
          where,
          path: at,
          message: finding.message,
          hint: 'Correct it before a job pulls this mapping',
        });
        continue;
      }
      if (finding.kind === 'unmarked') {
        out.push({
          severity: 'warning',
          rule: SOURCED_MAPPING_DELETIONS_UNMARKED,
          where,
          path: at,
          message: finding.message,
          hint: 'Choose one before you rely on the copy to show what the source deleted',
        });
        continue;
      }
      // No universe at all (a failed registry read) resolves no name, and says nothing about one.
      if (objects.size === 0) continue;
      const missing = finding.path[0] === 'targetObject'
        ? str(rec.targetObject)
        : str(isRec(rec.datasourceSource) ? rec.datasourceSource.object : undefined);
      out.push({
        severity: 'warning',
        rule: SOURCED_MAPPING_RUN_REFUSED,
        where,
        path: at,
        message: finding.message + (options.packageScope
          ? ` It is not an object of package "${options.packageScope.packageId}", nor of a package it depends on, so ` +
            'this mapping was not judged against it.'
          : ' Every run is refused until that object exists.'),
        hint: options.packageScope
          ? closureDependencyRemedy(missing, options.packageScope.packageId, 'publish the object, or correct the name')
          : 'Publish the object, or correct the name',
      });
    }

    if (atDoor && isRec(rec.overrides)) {
      out.push({
        severity: 'warning',
        rule: SOURCED_MAPPING_OVERRIDE_NOT_PULLED,
        where,
        path: `${path}.overrides`,
        message:
          `This customizes the mapping of package "${str(rec.overrides.package)}", and a job that belongs to a ` +
          'package pulls through the packaged mapping, not through this customization: what such a job copies does ' +
          'not change.',
        hint: 'To pull differently, save a mapping under a name of its own and a job that pulls it',
      });
    }
  }

  if (atDoor) out.push(...validateMappingTargetFields({ ...stack, mappings: mappings.map(({ rec }) => rec) }));
  return out;
}
