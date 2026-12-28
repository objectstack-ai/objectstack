// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44848] When the field-write check's preview verdict is asked, how often,
 * and what one refused row answers. That it agrees with the write is held by
 * `packages/rest/src/import-dryrun-field-write-parity.test.ts`, on the real
 * engine and import route.
 */

import { describe, it, expect, vi } from 'vitest';
import { fieldWriteVerdict } from './security-plugin-field-write-verdict.js';

const PERSON = { userId: 'usr_1', positions: [], permissions: [] };
const CLOSED = ['unit_cost', 'margin'];
const SCHEMA = { name: 'line', fields: { item: { label: 'Item' }, unit_cost: { label: 'Unit Cost' }, margin: { label: 'Margin' } } };

function ask(context: unknown, rows: Record<string, unknown>[], over: Record<string, unknown> = {}) {
  const computeForbiddenFieldWrites = vi.fn(async (_object: string, data: any) => {
    const named = new Set([data].flat().flatMap((row) => Object.keys(row)));
    return CLOSED.filter((field) => named.has(field));
  });
  const host = {
    computeForbiddenFieldWrites,
    computeQueryGuardFieldPerms: () => ({}),
    extractSingleId: () => null,
    getCallerPreImage: async () => null,
    resolveCallerPosture: async () => ({ unresolved: false }),
    resolveHopWithheldFields: async () => ({}),
    resolveOperationPrincipals: async () => ({ permissionSets: [], delegatorSets: null }),
    ...over,
  };
  const ctx = { getService: () => undefined, logger: {} };
  const verdict = fieldWriteVerdict.call(host as never, ctx as never, { getSchema: () => SCHEMA }, 'line', 'insert', context, rows);
  return { verdict, computeForbiddenFieldWrites };
}

describe('fieldWriteVerdict (#44848)', () => {
  it('names every closed field of a row in one refusal, and leaves the other rows alone', async () => {
    const { verdict } = ask(PERSON, [{ item: 'a' }, { item: 'b', unit_cost: 1, margin: 2 }]);
    const [first, second] = (await verdict)!;

    expect(first).toBeNull();
    expect(second).toMatchObject({ admitted: false, field: 'unit_cost', code: 'PERMISSION_DENIED' });
    expect(second!.message).toContain('Unit Cost');
    expect(second!.message).toContain('Margin');
    expect(second!.message).not.toMatch(/\[Security\]|unit_cost/);
  });

  it('asks a file that names no closed field once, however many rows it has', async () => {
    const { verdict, computeForbiddenFieldWrites } = ask(PERSON, [{ item: 'a' }, { item: 'b' }, { item: 'c' }]);

    expect(await verdict).toBeNull();
    expect(computeForbiddenFieldWrites).toHaveBeenCalledTimes(1);
  });

  // The write does not reach step 2.5 for any of these.
  it.each([
    ['a system context', { ...PERSON, isSystem: true }, {}],
    ['a public form\'s grant', { publicFormGrant: { object: 'line' } }, {}],
    ['no context', undefined, {}],
    ['a caller the middleware refuses first', PERSON, { resolveOperationPrincipals: async () => { throw new Error('refused'); } }],
    ['an object whose posture does not resolve', PERSON, { resolveCallerPosture: async () => ({ unresolved: true }) }],
  ])('is not asked for %s', async (_label, context, over) => {
    const { verdict, computeForbiddenFieldWrites } = ask(context, [{ unit_cost: 1 }], over);

    expect(await verdict).toBeNull();
    expect(computeForbiddenFieldWrites).not.toHaveBeenCalled();
  });
});
