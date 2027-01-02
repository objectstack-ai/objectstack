// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A seed row the app needs that links to a row of its sample data (#48059).
 *
 * A dataset with `sample: false` holds rows the app needs on every
 * installation; every other dataset is sample data, which a company purges and
 * an install can leave out. A needed row that names a sample row in a
 * reference field is then a row the load cannot complete: an optional link
 * stays empty, and a row whose link is required (a `master_detail` always is)
 * is refused. And while the sample is there, the purge keeps the sample row
 * such a required link names.
 *
 * Advisory: an optional link works, with and without the sample.
 *
 * ## What is judged
 *
 * The reference fields of an object this stack declares, and the datasets of
 * the object such a field points at, by the load's own match: a value names
 * the record whose `externalId` field holds it, or whose `id` it is. A value
 * that a needed dataset of that object names as well is no finding. Left
 * alone: a target keyed on several fields, a value that is no literal, a
 * pointer column (`referenceVia`), and the datasets' `env` and `locale`.
 */

import { referenceTargetOf } from '@objectstack/spec/data';
import { recordsOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

export const SEED_NEEDED_ROW_NAMES_SAMPLE = 'seed-needed-row-names-sample';

export interface SeedNeededLinkFinding {
  severity: 'warning';
  rule: typeof SEED_NEEDED_ROW_NAMES_SAMPLE;
  where: string;
  path: string;
  message: string;
  hint: string;
}

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const isLiteral = (v: unknown): v is string | number => (typeof v === 'string' && v !== '') || typeof v === 'number';

/** What a reference can name in the datasets of each object, for the needed datasets or the sample ones. */
function namedRows(datasets: readonly AnyRec[], needed: boolean): Map<string, Set<string>> {
  const named = new Map<string, Set<string>>();
  for (const dataset of datasets) {
    if (typeof dataset.object !== 'string' || (dataset.sample === false) !== needed) continue;
    const key = dataset.externalId ?? 'name';
    const fields = ['id', ...(typeof key === 'string' ? [key] : Array.isArray(key) && key.length === 1 ? [String(key[0])] : [])];
    const values = named.get(dataset.object) ?? new Set<string>();
    named.set(dataset.object, values);
    for (const record of recordsOf(dataset.records)) {
      for (const field of fields) if (isLiteral(record[field])) values.add(String(record[field]));
    }
  }
  return named;
}

/** Every reference of a `sample: false` record that only a sample record answers. */
export function validateSeedNeededLinks(stack: AnyRec): SeedNeededLinkFinding[] {
  const findings: SeedNeededLinkFinding[] = [];
  if (!isRec(stack) || !Array.isArray(stack.data)) return findings;
  const datasets = stack.data.filter(isRec);
  if (!datasets.some((dataset) => dataset.sample === false)) return findings;
  const samples = namedRows(datasets, false);
  const needed = namedRows(datasets, true);
  const objects = new Map(recordsOf(stack.objects).map((object) => [object.name, object]));

  stack.data.forEach((dataset: unknown, di: number) => {
    if (!isRec(dataset) || dataset.sample !== false) return;
    const fields = objects.get(dataset.object)?.fields;
    if (!isRec(fields)) return;
    const links = Object.entries(fields).flatMap(([field, def]) => {
      if (!isRec(def)) return [];
      const target = referenceTargetOf(def);
      return target !== undefined && samples.has(target)
        ? [{ field, target, required: def.type === 'master_detail' || def.required === true }]
        : [];
    });
    recordsOf(dataset.records).forEach((record, ri) => {
      for (const { field, target, required } of links) {
        const value = record[field];
        const name = (Array.isArray(value) ? value : [value]).find((one) =>
          isLiteral(one) && samples.get(target)!.has(String(one)) && !needed.get(target)?.has(String(one)));
        if (name === undefined) continue;
        findings.push({
          severity: 'warning',
          rule: SEED_NEEDED_ROW_NAMES_SAMPLE,
          where: `seed "${String(dataset.object)}" · records[${ri}]`,
          path: `data[${di}].records[${ri}].${field}`,
          message:
            `seed record ${ri} of '${String(dataset.object)}' is no sample data (\`sample: false\`), and its '${field}' names ` +
            `${JSON.stringify(name)}, a row of the sample data of '${target}'. Where that row is purged or was never loaded, ` +
            (required ? 'this record is refused, because the link is required.' : 'this record lands without the link.'),
          hint:
            `Move ${JSON.stringify(name)} to a dataset of '${target}' with \`sample: false\`, or take '${field}' out of this record` +
            (required ? '.' : ', or leave it when an empty link is fine.'),
        });
      }
    });
  });
  return findings;
}
