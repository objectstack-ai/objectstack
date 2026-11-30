// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shape of a search narrowed by a `metadata` scope term, without a
 * database: the passage table carries a GIN index on `metadata`
 * (`jsonb_path_ops`), the term is written as containment over bound `jsonb`
 * values that index serves, ANDed with the exact match it always had, in every
 * place the search's WHERE is read (the vector leg, the keyword leg's
 * candidates and its passage count), and a table made before the index gets it
 * at its first such search — or, when it cannot be made, is searched by a scan
 * with one warning. The results a stored value of each kind gets are
 * pinned on a live PostgreSQL (`scope-containment-38747.live-postgres.test.ts`).
 */

import { describe, expect, it } from 'vitest';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import type { AdapterScopeTerm } from '@objectstack/spec/contracts';
import { PgvectorKnowledgeAdapter, type PgClientLike, type PgPoolLike } from '../index.js';
import { metadataIndexDdl, metadataIndexName, metadataScopeForms, vectorTableDdl } from '../sql.js';
import { FakeEmbedder } from './live-pg.testkit.js';

const source = { name: 'scoped', label: 'scoped', adapter: 'pgvector', source: { kind: 'object', object: 'a', content: ['b'] } } as KnowledgeSource;

const INDEX_DDL =
  'CREATE INDEX IF NOT EXISTS "knowledge_vec_d384_metadata" ON "os_knowledge"."knowledge_vec_d384" USING gin (metadata jsonb_path_ops)';

/** Today's exact match of a `metadata` term, as the search wrote it before the containment form. */
const exactMatch = (field: number, ids: number) =>
  `EXISTS (SELECT 1 FROM jsonb_array_elements(CASE jsonb_typeof((metadata -> $${field}::text)) WHEN 'array' THEN (metadata -> $${field}::text) ` +
  `ELSE jsonb_build_array((metadata -> $${field}::text)) END) AS e(v) ` +
  `WHERE jsonb_typeof(e.v) IN ('string', 'number') AND e.v #>> '{}' = ANY($${ids}::text[]))`;

interface Store {
  pool: PgPoolLike;
  /** Every statement sent, in order, each followed by its values when it has any. */
  statements: string[];
  /** The ranking statements, with their values. */
  ranked: Array<{ text: string; values: unknown[] }>;
}

/**
 * A store with one active generation of 384-wide passages, whose metadata index
 * is `present` or not; creating it fails when `createFails` says so. The
 * ranking finds nothing.
 */
function store(opts: { present?: boolean; createFails?: boolean } = {}): Store {
  const statements: string[] = [];
  const ranked: Store['ranked'] = [];
  let present = opts.present ?? true;
  const answer = async <R>(text: string, values?: unknown[]): Promise<{ rows: R[] }> => {
    // A statement with its values, so a lookup by name shows which name.
    statements.push(values !== undefined && values.length > 0 ? `${text} ${JSON.stringify(values)}` : text);
    if (text.includes('FROM pg_extension')) return { rows: [{ schema: 'public', version: '0.8.0' }] as R[] };
    if (text.includes('to_regclass')) {
      const name = String(values?.[0] ?? '');
      return { rows: [{ present: name.endsWith('_metadata"') && !present ? null : 'x' }] as R[] };
    }
    if (text.startsWith('CREATE INDEX') && text.includes('_metadata"')) {
      if (opts.createFails) throw new Error('permission denied for schema os_knowledge');
      present = true;
      return { rows: [] as R[] };
    }
    if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) {
      return { rows: [{ generation: 1, fingerprint: 'fp', recipe_hash: 'rh', dim: 384, state: 'active' }] as R[] };
    }
    if (text.includes('AS distance')) ranked.push({ text, values: values ?? [] });
    return { rows: [] as R[] };
  };
  const client = (): PgClientLike => ({ query: answer, release: () => undefined });
  return { pool: { query: answer, connect: async () => client() }, statements, ranked };
}

async function search(s: Store, scope: AdapterScopeTerm[], query = 'granite quarry') {
  const adapter = new PgvectorKnowledgeAdapter({ pool: s.pool, embedder: new FakeEmbedder() });
  await adapter.search(query, { source, topK: 5, scope });
  return adapter;
}

describe('knowledge-pgvector metadata index', () => {
  it('is a GIN index on metadata with jsonb_path_ops, made with the passage table', () => {
    expect(metadataIndexName(384)).toBe('knowledge_vec_d384_metadata');
    expect(metadataIndexDdl('os_knowledge', 384)).toBe(INDEX_DDL);
    expect(vectorTableDdl('os_knowledge', 384, 'public.vector')).toContain(INDEX_DDL);
  });
});

describe('knowledge-pgvector metadata scope forms', () => {
  it('holds a string id as a scalar and as a one-element list', () => {
    expect(metadataScopeForms('owning_unit', ['u7', 'B-2'])).toEqual([
      '{"owning_unit":"u7"}',
      '{"owning_unit":["u7"]}',
      '{"owning_unit":"B-2"}',
      '{"owning_unit":["B-2"]}',
    ]);
  });

  it('adds the two number forms for an id a stored number prints as', () => {
    expect(metadataScopeForms('policy', ['7'])).toEqual(['{"policy":"7"}', '{"policy":["7"]}', '{"policy":7}', '{"policy":[7]}']);
    for (const id of ['0', '-3', '1.50', '0.001', '12345678901234567890123']) {
      expect(metadataScopeForms('f', [id])).toEqual([`{"f":"${id}"}`, `{"f":["${id}"]}`, `{"f":${id}}`, `{"f":[${id}]}`]);
    }
  });

  it('gives no number form for text no stored number prints as', () => {
    // A leading zero, an exponent, a plus sign, a bare point, white space: PostgreSQL
    // prints a numeric as none of these, so no stored number matches them as text.
    for (const id of ['01', '1e2', '+1', '1.', '.5', ' 1', '-', 'NaN', 'Infinity']) {
      expect(metadataScopeForms('f', [id])).toEqual([`{"f":${JSON.stringify(id)}}`, `{"f":[${JSON.stringify(id)}]}`]);
    }
  });

  it('writes every form as JSON text, the field and the id escaped', () => {
    const forms = metadataScopeForms('a "quoted" \\ field', ['he said "hi"', 'back\\slash', '单位/7']);
    for (const form of forms) expect(() => JSON.parse(form)).not.toThrow();
    expect(JSON.parse(forms[0])).toEqual({ 'a "quoted" \\ field': 'he said "hi"' });
    expect(JSON.parse(forms[5])).toEqual({ 'a "quoted" \\ field': ['单位/7'] });
  });

  it('writes a lone surrogate as U+FFFD, as the driver sends the exact match its text', () => {
    const forms = metadataScopeForms('f\uD800', ['a\uDC00b']);
    expect(JSON.parse(forms[0])).toEqual({ 'f�': 'a�b' });
    expect(forms[0]).not.toMatch(/\\u[dD][89abAB]/);
  });
});

describe('knowledge-pgvector search with a metadata scope term', () => {
  it('binds the containment forms as jsonb[] and keeps the exact match, in all three reads of the WHERE', async () => {
    const s = store();
    await search(s, [{ kind: 'metadata', field: 'owning_unit', ids: ['u7', '7'] }]);
    expect(s.ranked).toHaveLength(1);
    const { text, values } = s.ranked[0];
    // $3 ids, $4 field, $5 forms.
    expect(values[2]).toEqual(['u7', '7']);
    expect(values[3]).toBe('owning_unit');
    expect(values[4]).toEqual(metadataScopeForms('owning_unit', ['u7', '7']));
    const term = `((metadata @> ANY($5::jsonb[]) AND ${exactMatch(4, 3)}))`;
    // The vector leg, the keyword leg's candidates, and its passage count.
    expect(text.split(term)).toHaveLength(4);
    expect(text).toMatch(/vec AS \([\s\S]*?WHERE [\s\S]*?metadata @> ANY\(\$5::jsonb\[\]\)[\s\S]*?\) ranked/);
    expect(text).toMatch(/cand AS \([\s\S]*?metadata @> ANY\(\$5::jsonb\[\]\)/);
    expect(text).toMatch(/stats AS \(SELECT \(SELECT count\(\*\) FROM [^)]*WHERE [\s\S]*?metadata @> ANY\(\$5::jsonb\[\]\)/);
  });

  it('writes each metadata term with its own forms, a union beside a record term', async () => {
    const s = store();
    await search(s, [
      { kind: 'record', ids: ['r1'] },
      { kind: 'metadata', field: 'policy', ids: ['p1'] },
      { kind: 'metadata', field: 'unit', ids: ['u1'] },
    ]);
    const { text, values } = s.ranked[0];
    expect(text).toContain(
      `(source_record_id = ANY($3::text[]) OR (metadata @> ANY($6::jsonb[]) AND ${exactMatch(5, 4)}) OR ` +
        `(metadata @> ANY($9::jsonb[]) AND ${exactMatch(8, 7)}))`,
    );
    expect(values[5]).toEqual(metadataScopeForms('policy', ['p1']));
    expect(values[8]).toEqual(metadataScopeForms('unit', ['u1']));
  });

  it('writes no containment for a record term alone, and looks for no metadata index', async () => {
    const s = store();
    await search(s, [{ kind: 'record', ids: ['r1'] }]);
    expect(s.ranked[0].text).not.toContain('jsonb[]');
    expect(s.statements.some((t) => t.includes('to_regclass') && t.includes('_metadata'))).toBe(false);
  });
});

describe('knowledge-pgvector metadata index on a table made before it', () => {
  const lookups = (s: Store) => s.statements.filter((t) => t.includes('to_regclass') && t.includes('_metadata')).length;
  const creates = (s: Store) => s.statements.filter((t) => t === INDEX_DDL);

  it('is made at the first search with a metadata term, once, before the ranking', async () => {
    const s = store({ present: false });
    const adapter = await search(s, [{ kind: 'metadata', field: 'unit', ids: ['u1'] }]);
    expect(creates(s)).toHaveLength(1);
    expect(s.statements.indexOf(INDEX_DDL)).toBeLessThan(s.statements.findIndex((t) => t.includes('AS distance')));
    const before = s.statements.length;
    await adapter.search('granite', { source, topK: 5, scope: [{ kind: 'metadata', field: 'unit', ids: ['u2'] }] });
    expect(creates(s)).toHaveLength(1);
    expect(s.statements.slice(before).some((t) => t.includes('_metadata'))).toBe(false);
  });

  it('is looked up, never created, when the table has it', async () => {
    const s = store({ present: true });
    const before = lookups(s);
    await search(s, [{ kind: 'metadata', field: 'unit', ids: ['u1'] }]);
    expect(lookups(s)).toBeGreaterThan(before);
    expect(creates(s)).toHaveLength(0);
  });

  it('when it cannot be made, the search still ranks, warns once with the statement to run, and never tries again', async () => {
    const s = store({ present: false, createFails: true });
    const warnings: string[] = [];
    const adapter = new PgvectorKnowledgeAdapter({ pool: s.pool, embedder: new FakeEmbedder(), logger: { warn: (m) => warnings.push(m) } });
    const scope: AdapterScopeTerm[] = [{ kind: 'metadata', field: 'unit', ids: ['u1'] }];
    await expect(adapter.search('granite', { source, topK: 5, scope })).resolves.toEqual([]);
    await expect(adapter.search('quarry', { source, topK: 5, scope })).resolves.toEqual([]);
    // Both searches ranked, with the same statement as an indexed table gets.
    expect(s.ranked).toHaveLength(2);
    for (const { text } of s.ranked) expect(text).toContain(`(metadata @> ANY($5::jsonb[]) AND ${exactMatch(4, 3)})`);
    // One attempt, one warning naming the statement; the second search neither looks nor tries.
    expect(creates(s)).toHaveLength(1);
    expect(lookups(s)).toBe(2);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain(`${INDEX_DDL};`);
  });
});
