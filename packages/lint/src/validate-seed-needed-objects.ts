// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A package marks as needed only data of its own objects (#48059).
 *
 * A dataset with `sample: false` holds rows that come with the app on every
 * installation. It may name an object the same package defines, and no other:
 * not a platform object, not one of a package it depends on, and not one it
 * only extends. Rows for such an object stay sample data, without the key.
 *
 * GATING: `os validate`, `os lint` and `os build` refuse it, and so does the
 * install (`@objectstack/cloud-connection`), which asks {@link foreignNeededSeeds}
 * about each package body it is handed.
 */

import { recordsOf } from './object-graph.js';

type AnyRec = Record<string, unknown>;

export const SEED_NEEDED_OBJECT_NOT_OWN = 'seed-needed-object-not-own';

export interface SeedNeededObjectFinding {
  severity: 'error';
  rule: typeof SEED_NEEDED_OBJECT_NOT_OWN;
  where: string;
  path: string;
  message: string;
  hint: string;
}

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);

/** The `sample: false` datasets of `body`, one package's body or a whole stack, that name an object it does not define. */
export function foreignNeededSeeds(body: AnyRec): SeedNeededObjectFinding[] {
  if (!isRec(body) || !Array.isArray(body.data)) return [];
  const own = new Set(recordsOf(body.objects).map((object) => object.name));
  return body.data.flatMap((dataset: unknown, di: number): SeedNeededObjectFinding[] => {
    if (!isRec(dataset) || dataset.sample !== false || own.has(dataset.object)) return [];
    const object = String(dataset.object);
    return [{
      severity: 'error',
      rule: SEED_NEEDED_OBJECT_NOT_OWN,
      where: `seed "${object}"`,
      path: `data[${di}].sample`,
      message: `the dataset of '${object}' says \`sample: false\`, and this package does not define '${object}'. `
        + 'A package marks as needed only data of its own objects',
      hint: 'Leave the key `sample` away: the rows then load as sample data.',
    }];
  });
}

/** {@link foreignNeededSeeds} of a stack. A package body of a composed stack is judged by its own run. */
export function validateSeedNeededObjects(stack: AnyRec): SeedNeededObjectFinding[] {
  return foreignNeededSeeds(stack);
}
