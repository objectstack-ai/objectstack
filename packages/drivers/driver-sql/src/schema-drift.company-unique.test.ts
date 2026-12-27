// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The key of a `unique: 'company'` and what the differ says when a scope
 * changes to or from it (ADR-0120 D1 and D4, the notes of 2026-12-27), without
 * a database. `sql-driver-44085-company-unique.test.ts` holds the same rules
 * against live servers.
 */

import { describe, expect, it } from 'vitest';
import {
  diffManagedIndexes,
  expectedIndexes,
  hashShadowColumnFor,
  hashShadowDigestSql,
  indexSignature,
  isSyncReproducibleIndex,
  legacyUniqueReplacements,
  normalizeDeclaredIndex,
  nullSafeKeyPartSql,
  uniqueIndexesFromFields,
  type DeclaredIndexInput,
  type PhysicalIndex,
} from './schema-drift.js';

const T = 'invoice';
const ORG = 'organization_id';
const CO = 'owning_company_id';
const physicalColumns = new Set(['id', ORG, CO, 'code', 'year']);

const key = (fields: string[], tenant: string | null = ORG, unique: DeclaredIndexInput['unique'] = 'company') => {
  const k = normalizeDeclaredIndex(T, { fields, unique }, tenant)!;
  return indexSignature(k.columns, k.unique, k.nullSafeColumns);
};

describe("the key of a 'company' unique", () => {
  it('is organization, folded company, then the listed columns', () => {
    expect(key(['code'])).toBe(`UNIQUE (${ORG}, COALESCE(${CO}, '__none__'), code)`);
    expect(key(['code', 'year'])).toBe(`UNIQUE (${ORG}, COALESCE(${CO}, '__none__'), code, year)`);
  });

  it('has no organization part without a tenant column', () => {
    expect(key(['code'], null)).toBe(`UNIQUE (COALESCE(${CO}, '__none__'), code)`);
  });

  it('keeps a listed organization or company column in its place and repeats neither', () => {
    expect(key([CO, 'code'])).toBe(`UNIQUE (${ORG}, COALESCE(${CO}, '__none__'), code)`);
    expect(key(['code', CO])).toBe(`UNIQUE (${ORG}, code, COALESCE(${CO}, '__none__'))`);
    expect(key(['code', ORG])).toBe(`UNIQUE (code, ${ORG}, COALESCE(${CO}, '__none__'))`);
  });

  it('is one key and one name for a field and for a declared index', () => {
    const [field] = uniqueIndexesFromFields(T, { code: { unique: 'company' } }, ORG);
    expect(field).toEqual(normalizeDeclaredIndex(T, { fields: ['code'], unique: 'company' }, ORG));
  });

  it('leaves every other scope as it was, a listed company column included', () => {
    expect(key(['code'], ORG, 'organization')).toBe(`UNIQUE (${ORG}, code)`);
    expect(key([CO, 'code'], ORG, 'organization')).toBe(`UNIQUE (${ORG}, ${CO}, code)`);
    expect(key([CO, 'code'], ORG, true)).toBe(`UNIQUE (${CO}, code)`);
    expect(key(['code'], ORG, 'global')).toBe('UNIQUE (code)');
  });

  it('folds each column to its own word, in the expression and in the digest', () => {
    expect(nullSafeKeyPartSql(ORG)).toBe(`COALESCE(${ORG}, '__global__')`);
    expect(nullSafeKeyPartSql(CO)).toBe(`COALESCE(${CO}, '__none__')`);
    expect(hashShadowDigestSql([ORG, CO, 'code'], new Set([ORG, CO]))).toBe(
      `UNHEX(SHA2(CONCAT(COALESCE(\`${ORG}\`, '__global__'), 0x1f, COALESCE(\`${CO}\`, '__none__'), 0x1f, \`code\`), 256))`,
    );
  });
});

describe('the sync recognises the index it builds', () => {
  const folded = (cols: string[], ns: string[]): PhysicalIndex => ({
    name: 'x', columns: cols, unique: true, nullSafeColumns: ns, expressions: ns.map((c) => `COALESCE(${c}, '?')`),
  });
  it('with and without a tenant column, and no other expression index', () => {
    expect(isSyncReproducibleIndex(folded([ORG, CO, 'code'], [CO]), ORG)).toBe(true);
    expect(isSyncReproducibleIndex(folded([CO, 'code'], [CO]), null)).toBe(true);
    expect(isSyncReproducibleIndex(folded(['package_id', 'code'], ['package_id']), ORG)).toBe(false);
    expect(isSyncReproducibleIndex(folded([ORG, 'code'], [ORG]), null)).toBe(false);
  });
});

describe('a scope change', () => {
  const old = (columns: string[], more: Partial<PhysicalIndex> = {}): PhysicalIndex => ({
    name: `uniq_${T}_${columns.join('_')}`, columns, unique: true, ...more,
  });
  /** The verdict without the plain creates: the boot sync builds a missing index before any plan is read. */
  const diff = (
    physical: PhysicalIndex[],
    opts: { unique?: unknown; indexes?: DeclaredIndexInput[]; columns?: Set<string>; certified?: boolean } = {},
  ) => {
    const fields: Record<string, any> = {
      [ORG]: {}, [CO]: {}, year: {}, code: opts.unique === undefined ? {} : { unique: opts.unique },
    };
    const common = {
      table: T, fields, tenantField: ORG, physicalColumns: opts.columns ?? physicalColumns, declaredIndexes: opts.indexes, physical,
    };
    return diffManagedIndexes({
      ...common,
      expected: expectedIndexes(common),
      legacy: legacyUniqueReplacements(common),
      tenantKeyCertified: opts.certified,
    }).filter((e) => e.op.type !== 'create_index');
  };

  it.each([
    ['an installation-wide', old(['code'])],
    ['an organization-wide', old([ORG, 'code'])],
  ])('%s index is replaced, safe, new before old', (_, physical) => {
    const [e, ...rest] = diff([physical], { unique: 'company' });
    expect(rest).toEqual([]);
    expect(e).toMatchObject({
      category: 'safe',
      op: { type: 'replace_unique_index', dropIndexNames: [physical.name], createColumns: [ORG, CO, 'code'], nullSafeColumns: [CO] },
    });
    expect(e!.message).toMatch(/one holder per company/);
  });

  it('an old key a generated column carries is replaced too', () => {
    const name = `uniq_${T}_${ORG}_code`;
    const shadow = hashShadowColumnFor(name);
    const carrier = { name, columns: [shadow], unique: true, shadowKey: [ORG, 'code'].map((column) => ({ column, nullSafe: false })) } as PhysicalIndex;
    expect(diff([carrier], { unique: 'company' }).map((e) => e.op.type)).toEqual(['replace_unique_index']);
    // Its key unread, it is kept: no drop is offered for a rule nobody could read.
    const unread = { name, columns: [shadow], unique: true } as PhysicalIndex;
    expect(diff([unread], { unique: 'company' }).map((e) => e.op.type)).toEqual([]);
  });

  it('the 18.0 organization form is replaced on a certified database and kept on any other', () => {
    const released = old([ORG, 'code'], { nullSafeColumns: [ORG], expressions: [`COALESCE(${ORG}, '__global__')`] });
    expect(diff([released], { unique: 'company', certified: true }).map((e) => e.op.type)).toEqual(['replace_unique_index']);
    expect(diff([released], { unique: 'company' }).map((e) => e.op.type)).not.toContain('drop_index');
    expect(diff([released], { unique: 'company' }).map((e) => e.op.type)).not.toContain('replace_unique_index');
  });

  it('while the table has no company column the old index is the only rule, and is kept', () => {
    const columns = new Set([...physicalColumns].filter((c) => c !== CO));
    const ops = diff([old([ORG, 'code'])], { unique: 'company', columns }).map((e) => e.op.type);
    expect(ops).not.toContain('drop_index');
    expect(ops).not.toContain('replace_unique_index');
  });

  it('an index another declaration still asks for is not retired', () => {
    const e = diff([old([ORG, 'code'])], { unique: 'company', indexes: [{ fields: ['code'], unique: 'organization' }] });
    expect(e).toEqual([]);
  });

  it('an index that lists the company column tightens under its own name, whatever its scope was', () => {
    const [e] = diff([old([ORG, CO, 'code'])], { indexes: [{ fields: [CO, 'code'], unique: 'company' }] });
    expect(e!.op).toMatchObject({ type: 'recreate_index', tightenNullSafeOnly: true, previous: { columns: [ORG, CO, 'code'] } });
  });

  it('the way back of that index is a relaxation that still never runs unattended', () => {
    const folded = old([ORG, CO, 'code'], { nullSafeColumns: [CO], expressions: [`COALESCE(${CO}, '__none__')`] });
    const [e] = diff([folded], { indexes: [{ fields: [CO, 'code'], unique: 'organization' }] });
    expect(e).toMatchObject({ category: 'destructive', op: { type: 'recreate_index', previous: { nullSafeColumns: [CO] } } });
    expect(e!.message).toMatch(/is a relaxation/);
  });

  it('a named index says which way its scope moves', () => {
    const named = (unique: DeclaredIndexInput['unique']) => [{ name: 'uq_code', fields: ['code'], unique }];
    const org: PhysicalIndex = { name: 'uq_code', columns: [ORG, 'code'], unique: true };
    const co: PhysicalIndex = {
      name: 'uq_code', columns: [ORG, CO, 'code'], unique: true, nullSafeColumns: [CO], expressions: [`COALESCE(${CO}, '__none__')`],
    };
    expect(diff([org], { indexes: named('company') })[0]!.message).toMatch(/is a relaxation/);
    expect(diff([co], { indexes: named('organization') })[0]!.message).toMatch(/is a tightening/);
  });

  it('an op between the older scopes carries nothing new', () => {
    const [e] = diff([{ name: 'uq_code', columns: ['code'], unique: true }], {
      indexes: [{ name: 'uq_code', fields: ['code'], unique: 'organization' }],
    });
    expect(e!.op.type).toBe('recreate_index');
    expect(e!.op).not.toHaveProperty('previous');
  });
});
