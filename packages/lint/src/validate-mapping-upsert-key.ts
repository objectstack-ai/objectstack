// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45166] An import mapping's `upsertKey` that no row can be matched by: the
 * author-time half of the import door's refusal (`unmatchableKeyRefusal` and
 * `multiValueMatchKeyRefusal`, both asked by `prepareImportRequest`).
 *
 * Judged on a mapping that writes in `update` or `upsert`, the modes that read
 * the key. One finding for each name, the first that applies:
 *
 *   1. it names no field of the `targetObject`;
 *   2. it names a field that holds a list or a structured value, or a part of
 *      one (`mailing_address.street`), which has no one value to compare;
 *   3. no `fieldMapping` entry writes it, so it is blank on every row: a
 *      mapping writes its targets and nothing else.
 *
 * ## Severity: `error`
 *
 * The door refuses each import by such a key before any row. Only a request
 * that sends its own `matchFields` gets past it, and then the declared key is
 * read by nobody.
 *
 * ## Skips
 *
 * - A mapping that names a source (`connectorSource`, `datasourceSource`): a
 *   pull's key is judged with the rest of it (`validateSourcedMappings`).
 * - Rules 1 and 2 where this stack does not define the `targetObject`, or it
 *   has no readable field map, as `validateMappingTargetFields` skips both.
 *   Objects are read as served, `objectExtensions` merged in.
 */

import {
  importMappingEntryTargets,
  indexImportMappingTargets,
  isMultiValueField,
  judgeImportMappingTarget,
  STRUCTURED_JSON_TYPES,
  type ImportMappingTargetIndex,
} from '@objectstack/spec/data';

import { objectsAsServed, packagesOf, recordsOf, suggestName } from './object-graph.js';

/** An `upsertKey` name no row of the import can be matched by. */
export const MAPPING_UPSERT_KEY_UNMATCHABLE = 'mapping-upsert-key-unmatchable';

export interface MappingUpsertKeyFinding {
  severity: 'error';
  rule: string;
  /** Human-readable location, e.g. `mapping "contact_import" · object "crm_contact"`. */
  where: string;
  /** Config path, e.g. `mappings[0].upsertKey[1]`. */
  path: string;
  message: string;
  hint: string;
}

type AnyRec = Record<string, unknown>;

const strName = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** Report every `upsertKey` name of an import mapping that no row can be matched by. */
export function validateMappingUpsertKeys(stack: AnyRec): MappingUpsertKeyFinding[] {
  const findings: MappingUpsertKeyFinding[] = [];
  if (!stack || typeof stack !== 'object') return findings;
  const mappings = recordsOf(stack.mappings);
  if (mappings.length === 0) return findings;

  packagesOf(stack);
  const objects = new Map<string, AnyRec>();
  for (const obj of objectsAsServed(stack).objects) {
    const name = strName(obj.name);
    if (name) objects.set(name, obj);
  }

  mappings.forEach((mapping, mi) => {
    if (mapping.mode !== 'update' && mapping.mode !== 'upsert') return;
    if (mapping.connectorSource !== undefined || mapping.datasourceSource !== undefined) return;
    const objectName = strName(mapping.targetObject);
    if (!objectName || !Array.isArray(mapping.upsertKey) || !Array.isArray(mapping.fieldMapping)) return;
    const index = indexImportMappingTargets(objects.get(objectName));
    const written = new Set(mapping.fieldMapping.flatMap((entry) => importMappingEntryTargets(entry).map(({ target }) => target)));

    mapping.upsertKey.forEach((key: unknown, ki: number) => {
      const name = strName(key);
      if (!name) return; // the schema's subject
      const verdict = (index && unmatchable(index, name, objectName))
        ?? (written.has(name) ? undefined : {
          message: `upsertKey names "${name}", but no fieldMapping entry writes it, so it is blank on every row and the ` +
            'import endpoint refuses this mapping (INVALID_REQUEST).',
          hint: `Map a column to "${name}", or match on a field the mapping writes.`,
        });
      if (!verdict) return;
      findings.push({
        severity: 'error',
        rule: MAPPING_UPSERT_KEY_UNMATCHABLE,
        where: `mapping "${strName(mapping.name) ?? `#${mi}`}" · object "${objectName}"`,
        path: `mappings[${mi}].upsertKey[${ki}]`,
        ...verdict,
      });
    });
  });
  return findings;
}

/** Why the object has no field a record can be matched on by this name, or `undefined`. */
function unmatchable(
  index: ImportMappingTargetIndex,
  name: string,
  objectName: string,
): { message: string; hint: string } | undefined {
  const refused = 'the import endpoint refuses this mapping (INVALID_REQUEST)';
  const verdict = judgeImportMappingTarget(index, name);
  if (verdict.kind === 'unknown') {
    return {
      message: `upsertKey "${name}" names no field of "${objectName}", so ${refused}.` + suggestName(name, index.names),
      hint: `Match on a field "${objectName}" declares and the mapping writes.`,
    };
  }
  const field = verdict.kind === 'part' ? verdict.field : name;
  const def = index.fields.get(field) as { type?: string; multiple?: boolean } | undefined;
  const many = typeof def?.type === 'string'
    && (STRUCTURED_JSON_TYPES.has(def.type) || isMultiValueField({ type: def.type, multiple: def.multiple === true }));
  if (verdict.kind !== 'part' && !many) return undefined;
  return {
    message: `upsertKey "${name}" ${verdict.kind === 'part' ? `is a part of the structured value "${field}"` : 'holds a list or a structured value'}, ` +
      `so no record can be matched by it and ${refused}.`,
    hint: 'Match on single-value fields (a code, a name, an email).',
  };
}
