// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43572 — the near-miss warning of `component-type-unknown`
 * (`@objectstack/lint`) must never take one real block for a slip of another.
 *
 * Each name without a namespace that this repository registers is judged by the
 * rule itself against ALL the others, so the verdict covers the names the
 * shipped manifest lacks (`object-view`) too. The generated list lives in this
 * tree, which is why the check does: `packages/lint` judges the manifest's.
 */

import { describe, it, expect } from 'vitest';
import { validateComponentTypes } from '@objectstack/lint';
import { KNOWN_SCHEMA_TYPES } from '../../../../../cli/src/utils/known-schema-types';

const REGISTERED = KNOWN_SCHEMA_TYPES.filter((name) => !name.includes(':'));

/** The warnings on a page that holds one block of `type`, when exactly `known` is known. */
const warnings = (type: string, known: readonly string[]) =>
  validateComponentTypes(
    { pages: [{ name: 'page', regions: [{ name: 'main', components: [{ type }] }] }] },
    { components: Object.fromEntries(known.map((name) => [name, {}])) },
  ).filter((finding) => finding.severity === 'warning');

describe('the near-miss warning over every registered name (objectstack#43572)', () => {
  it('the list was read, and a slip of a listed name does warn', () => {
    expect(REGISTERED).toEqual(expect.arrayContaining(['object-view', 'object-metric', 'mark', 'card']));
    expect(warnings('object-metirc', REGISTERED).map((f) => f.userTextParams?.suggestion)).toEqual(['object-metric']);
  });

  it('no registered name reads as a slip of another one', () => {
    const pairs = REGISTERED.flatMap((type) =>
      warnings(type, REGISTERED.filter((name) => name !== type)).map((f) => `${type} ~ ${f.userTextParams?.suggestion}`),
    );
    expect(pairs).toEqual([]);
  });

  it('nor does any registered name, a namespaced one included, when all are known', () => {
    expect(KNOWN_SCHEMA_TYPES.flatMap((type) => warnings(type, REGISTERED))).toEqual([]);
  });
});
