// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `source.affinity` — a knowledge source orders its own hits for the caller
 * (ADR-0161, the dated note of 2026-11-29 under K1), by position and never by
 * score.
 *
 * - **The order** ({@link orderByAffinity}): per source, among the places that
 *   source's units hold; `nearest` tiers by the caller's unit chain; inside a
 *   tier the key is number minus the matched `places`, a tie to the larger
 *   sum, then the earlier number; every hit keeps its adapter's `score`.
 * - **The reader** (`KnowledgeService.search`): the re-order runs before the
 *   cut to `topK`, under chunk and record granularity; a source without the
 *   key answers exactly as before; the caller's facts are resolved once per
 *   search, only when a searched source declares an entry, through the one
 *   resolver, every read as the caller; the system identity has none; a unit
 *   the caller may not read ends the chain; nothing is dropped.
 * - **The save door**: a `field` that does not point at the object its
 *   `caller` names is refused `400 VALIDATION_ERROR`, naming the fix.
 */

import { describe, expect, it, vi } from 'vitest';
import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeAffinityEntry, KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService, recordToDocument } from '../knowledge-service.js';
import { computeIndexFingerprint, computeRecipeHash } from '../knowledge-index-fingerprint.js';
import { orderByAffinity, type AffinityCallerFacts } from '../knowledge-affinity.js';

const ADA: ExecutionContext = { userId: 'u_ada', tenantId: 'org_1', positions: ['member'], permissions: [], isSystem: false };
const SYSTEM: ExecutionContext = { positions: [], permissions: [], isSystem: true };

// ── The order, as a pure function ──────────────────────────────────────────

/** A unit standing as a hit of `sourceId` with `metadata`, named `id` for the assertions. */
const unit = (id: string, metadata: Record<string, unknown> = {}, sourceId = 'S'): KnowledgeHit => ({
  chunkId: `${id}#0`,
  documentId: id,
  sourceId,
  sourceRecordId: id,
  score: 0,
  snippet: id,
  metadata,
});
const ids = (units: readonly KnowledgeHit[]): string[] => units.map((u) => u.documentId);
const order = (units: KnowledgeHit[], entries: Record<string, KnowledgeAffinityEntry[]>, facts: AffinityCallerFacts) =>
  orderByAffinity(units, (u) => u, (sourceId) => entries[sourceId], facts);

const BU_FACTS: AffinityCallerFacts = { user: 'u_ada', businessUnits: ['bu_team', 'bu_dept', 'bu_root'] };
const NEAREST: KnowledgeAffinityEntry = { field: 'bu', caller: 'business_unit', mode: 'nearest' };
const BOOST_OWNER = (places: number): KnowledgeAffinityEntry => ({ field: 'owner', caller: 'user', mode: 'boost', places });

describe('orderByAffinity — by position, per source, never by score', () => {
  it('boost: a match passes at most `places` units that match nothing', () => {
    const list = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => unit(id, { owner: id === 'f' ? 'u_ada' : 'u_lin' }));
    // f is number 6, key 6 - 3 = 3: it passes d and e, and stops behind c (key 3 tie, the larger sum wins).
    expect(ids(order(list, { S: [BOOST_OWNER(3)] }, BU_FACTS).units)).toEqual(['a', 'b', 'f', 'c', 'd', 'e']);
    // places 20 (the bound) on a 6-unit list: first.
    expect(ids(order(list, { S: [BOOST_OWNER(20)] }, BU_FACTS).units)).toEqual(['f', 'a', 'b', 'c', 'd', 'e']);
  });

  it('a tie goes to the larger sum, then to the earlier number', () => {
    const list = [
      unit('a'),
      unit('b'),
      unit('c', { owner: 'u_ada' }), // key 3 - 1 = 2, sum 1
      unit('d', { owner: 'u_ada', bu: 'bu_dept' }), // key 4 - 2 = 2, sum 2
    ];
    const entries = { S: [BOOST_OWNER(1), { field: 'bu', caller: 'business_unit', mode: 'boost', places: 1 } as KnowledgeAffinityEntry] };
    // a (key 1), then c and d both at key 2: d has the larger sum. b is key 2, sum 0: after both.
    expect(ids(order(list, entries, BU_FACTS).units)).toEqual(['a', 'd', 'c', 'b']);
  });

  it('several entries add: a unit matching two boosts sums their places', () => {
    const list = ['a', 'b', 'c', 'd', 'e'].map((id) => unit(id, id === 'e' ? { owner: 'u_ada', bu: 'bu_root' } : {}));
    const entries = { S: [BOOST_OWNER(2), { field: 'bu', caller: 'business_unit', mode: 'boost', places: 2 } as KnowledgeAffinityEntry] };
    expect(ids(order(list, entries, BU_FACTS).units)).toEqual(['e', 'a', 'b', 'c', 'd']);
  });

  it('nearest: own unit first, then each parent in order, then every other unit, no value among them', () => {
    const list = [
      unit('other', { bu: 'bu_sibling' }),
      unit('root', { bu: 'bu_root' }),
      unit('none', {}),
      unit('team', { bu: 'bu_team' }),
      unit('dept', { bu: 'bu_dept' }),
      unit('team2', { bu: 'bu_team' }),
    ];
    expect(ids(order(list, { S: [NEAREST] }, BU_FACTS).units)).toEqual(['team', 'team2', 'dept', 'root', 'other', 'none']);
  });

  it('nearest with a multiple lookup takes its nearest element; boost inside a tier keeps the tier', () => {
    const list = [
      unit('x', { bu: ['bu_sibling', 'bu_root'] }),
      unit('y', { bu: ['bu_dept', 'bu_root'] }),
      unit('z', { bu: 'bu_sibling', owner: 'u_ada' }),
    ];
    // y is in the dept tier (its nearest element), x in the root tier, z in the others' tier: a boost never lifts it out.
    expect(ids(order(list, { S: [NEAREST, BOOST_OWNER(20)] }, BU_FACTS).units)).toEqual(['y', 'x', 'z']);
  });

  it('per source: another source\'s units keep their places, and a number compares as a scope term does', () => {
    const list = [unit('t1', {}, 'T'), unit('s1', { bu: 7 }, 'S'), unit('t2', {}, 'T'), unit('s2', { bu: 'bu_team' }, 'S')];
    const facts: AffinityCallerFacts = { businessUnits: ['bu_team', '7'] };
    const out = order(list, { S: [NEAREST] }, facts);
    // s2 (own unit) takes s1's place; T's units stand where they stood.
    expect(ids(out.units)).toEqual(['t1', 's2', 't2', 's1']);
    expect(out.moved).toBe(2);
  });

  it('an entry that finds no fact matches nothing: no facts, no move; the input is not mutated', () => {
    const list = [unit('a', { bu: 'bu_dept' }), unit('b', { bu: 'bu_team', owner: 'u_ada' })];
    const out = order(list, { S: [NEAREST, BOOST_OWNER(5)] }, { businessUnits: [] });
    expect(ids(out.units)).toEqual(['a', 'b']);
    expect(out.moved).toBe(0);
    expect(ids(list)).toEqual(['a', 'b']);
  });
});

// ── The reader: KnowledgeService.search ────────────────────────────────────

type Row = Record<string, unknown> & { id: string };

/** A policy source over `policy`: content `body`, metadata `bu` and `owner`. */
function policySource(name: string, affinity?: KnowledgeAffinityEntry[]): KnowledgeSource {
  return {
    name,
    label: name,
    adapter: 'memory',
    source: {
      kind: 'object',
      object: 'policy',
      content: ['body'],
      metadataFields: ['bu', 'owner'],
      ...(affinity ? { affinity } : {}),
    } as ObjectKnowledgeSource,
  };
}

/** The org: Ada sits in bu_team, under bu_dept, under bu_root; bu_sibling is bu_dept's sibling. */
const UNITS: Row[] = [
  { id: 'bu_team', name: 'Team', kind: 'team', parent_business_unit_id: 'bu_dept' },
  { id: 'bu_dept', name: 'Dept', kind: 'department', parent_business_unit_id: 'bu_root' },
  { id: 'bu_root', name: 'Group', kind: 'company', parent_business_unit_id: null },
  { id: 'bu_sibling', name: 'Sibling', kind: 'department', parent_business_unit_id: 'bu_root' },
];
const USERS: Row[] = [{ id: 'u_ada', name: 'Ada', primary_business_unit_id: 'bu_team' }];

/** Ten policies, best first by score p1 … p10: the caller's own unit's policies rank 8th and 9th. */
const POLICIES = (): Row[] => [
  { id: 'p1', body: 'one', bu: 'bu_sibling', owner: 'u_lin' },
  { id: 'p2', body: 'two', bu: 'bu_root', owner: 'u_lin' },
  { id: 'p3', body: 'three', bu: 'bu_sibling', owner: 'u_lin' },
  { id: 'p4', body: 'four', bu: 'bu_dept', owner: 'u_lin' },
  { id: 'p5', body: 'five', bu: 'bu_sibling', owner: 'u_lin' },
  { id: 'p6', body: 'six', bu: 'bu_sibling', owner: 'u_lin' },
  { id: 'p7', body: 'seven', bu: null, owner: 'u_ada' },
  { id: 'p8', body: 'eight', bu: 'bu_team', owner: 'u_lin' },
  { id: 'p9', body: 'nine', bu: 'bu_team', owner: 'u_lin' },
  { id: 'p10', body: 'ten', bu: 'bu_sibling', owner: 'u_lin' },
];

function indexHit(source: KnowledgeSource, row: Row, n: number, score: number): KnowledgeHit {
  const doc = recordToDocument(source, source.source as ObjectKnowledgeSource, row);
  return {
    chunkId: `${doc.id}#${n}`,
    documentId: doc.id,
    sourceId: source.name,
    sourceRecordId: row.id,
    score,
    snippet: `${String(row.body)} (${n})`,
    metadata: doc.metadata,
    docHash: doc.docHash,
  };
}

interface EngineOptions {
  /** Ids the caller's reads refuse, with the status of the throw. */
  refuse?: Record<string, number>;
}

/** An engine keyed by object: `policy` rows, and the identity rows the resolver reads. */
function orgEngine(policies: Row[], opts: EngineOptions = {}) {
  const tables: Record<string, Row[]> = { policy: policies, sys_user: USERS, sys_business_unit: UNITS, sys_organization: [{ id: 'org_1', name: 'Org' }] };
  const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === '$and') return (v as Record<string, unknown>[]).every((w) => matches(row, w));
      if (v !== null && typeof v === 'object') return (v as { $in: string[] }).$in.includes(row[k] as string);
      return row[k] === v;
    });
  const identityReads: Array<{ object: string; id: unknown; context: unknown }> = [];
  const find = vi.fn(async (object: string, q: { where?: Record<string, unknown>; fields?: string[]; limit?: number; context?: unknown }) => {
    if (object !== 'policy') {
      const id = q.where?.id;
      identityReads.push({ object, id, context: q.context });
      const status = typeof id === 'string' ? opts.refuse?.[id] : undefined;
      if (status !== undefined) throw Object.assign(new Error(`refused ${String(id)}`), { status });
    }
    const rows = (tables[object] ?? []).filter((r) => matches(r, q.where));
    const page = typeof q.limit === 'number' ? rows.slice(0, q.limit) : rows;
    return page.map((r) => (q.fields ? Object.fromEntries(q.fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }));
  });
  return { engine: { find } as unknown as IDataEngine, identityReads };
}

function searchSetup(sources: KnowledgeSource[], engineOpts: EngineOptions = {}, answerless: readonly string[] = []) {
  const table = POLICIES();
  const corpus = Object.fromEntries(
    sources.map((s) => [s.name, answerless.includes(s.name) ? [] : table.map((r, i) => indexHit(s, r, 0, 1 - i / 20))]),
  );
  const adapter = {
    id: 'memory',
    upsert: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    search: vi.fn(async (_q: string, o: { source: KnowledgeSource; topK: number }) =>
      [...(corpus[o.source.name] ?? [])].sort((a, b) => b.score - a.score).slice(0, o.topK)),
  } as unknown as IKnowledgeAdapter;
  const { engine, identityReads } = orgEngine(table, engineOpts);
  const warn = vi.fn();
  const debug = vi.fn();
  const svc = new KnowledgeService({ dataEngine: engine, logger: { debug, warn } });
  svc.registerAdapter('memory', adapter);
  for (const s of sources) svc.registerSource(s);
  return { svc, identityReads, warn, debug };
}

const records = (hits: KnowledgeHit[]): string[] => hits.map((h) => h.sourceRecordId!);

describe('KnowledgeService.search — a declared affinity re-orders before the cut to topK', () => {
  it('nearest, chunk granularity, topK 5: the caller\'s own unit first, then the parents, units from below topK brought up', async () => {
    const { svc, identityReads } = searchSetup([policySource('policies', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])]);
    const out = await svc.search('q', { topK: 5, executionContext: ADA });
    expect(records(out)).toEqual(['p8', 'p9', 'p4', 'p2', 'p1']);
    // A hit keeps the score its adapter answered: the answer is no longer in descending score.
    expect(out.map((h) => h.score)).toEqual([1 - 7 / 20, 1 - 8 / 20, 1 - 3 / 20, 1 - 1 / 20, 1]);
    // The facts were read once, as the caller: their user row (for the primary unit) and each unit of their
    // chain. No organization row: no entry reads it.
    expect(identityReads.map((r) => `${r.object}:${String(r.id)}`)).toEqual([
      'sys_user:u_ada', 'sys_business_unit:bu_team', 'sys_business_unit:bu_dept', 'sys_business_unit:bu_root',
    ]);
    expect(identityReads.every((r) => r.context === ADA)).toBe(true);
  });

  it('boost by the caller\'s user: a match passes at most `places` hits, and a user-only source reads no row', async () => {
    const { svc, identityReads } = searchSetup([policySource('policies', [{ field: 'owner', caller: 'user', mode: 'boost', places: 3 }])]);
    // p7 is number 7, key 4: it passes p4, p5 and p6, and stops behind p3 (key 3).
    expect(records(await svc.search('q', { topK: 5, executionContext: ADA }))).toEqual(['p1', 'p2', 'p3', 'p7', 'p4']);
    // `user` is the search's own userId: no sys_user, sys_organization or sys_business_unit row is read.
    expect(identityReads).toEqual([]);
  });

  it('no hit of a declaring source in the list: no fact is read', async () => {
    const { svc, identityReads } = searchSetup(
      [policySource('policies'), policySource('ordered', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])],
      {},
      ['ordered'],
    );
    const out = await svc.search('q', { topK: 5, sourceIds: ['policies', 'ordered'], executionContext: ADA });
    expect(records(out)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(identityReads).toEqual([]);
  });

  it('record granularity: each record stands as one unit, re-ordered before the cut', async () => {
    const { svc } = searchSetup([policySource('policies', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])]);
    const out = await svc.search('q', { topK: 3, granularity: 'record', executionContext: ADA });
    expect(records(out)).toEqual(['p8', 'p9', 'p4']);
  });

  it('a source without affinity answers exactly as before, and no identity is read', async () => {
    const plain = searchSetup([policySource('policies')]);
    const out = await plain.svc.search('q', { topK: 5, executionContext: ADA });
    expect(records(out)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(plain.identityReads).toEqual([]);
    // Another source's affinity moves none of this source's hits.
    const mixed = searchSetup([policySource('policies'), policySource('ordered', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])]);
    const both = await mixed.svc.search('q', { topK: 20, sourceIds: ['policies', 'ordered'], executionContext: ADA });
    const plainHits = both.filter((h) => h.sourceId === 'policies');
    expect(records(plainHits)).toEqual(records(await plain.svc.search('q', { topK: 10, executionContext: ADA })));
  });

  it('the system identity has no facts: no re-order and no identity read', async () => {
    const { svc, identityReads } = searchSetup([policySource('policies', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])]);
    expect(records(await svc.search('q', { topK: 5, executionContext: SYSTEM }))).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(identityReads).toEqual([]);
  });

  it('a unit the caller may not read ends the chain below it: its parents are not their units', async () => {
    const { svc } = searchSetup([policySource('policies', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])], { refuse: { bu_dept: 403 } });
    // The chain is bu_team alone: p8 and p9 first, every other hit in the adapter's order after them.
    expect(records(await svc.search('q', { topK: 5, executionContext: ADA }))).toEqual(['p8', 'p9', 'p1', 'p2', 'p3']);
  });

  it('a unit read that fails for another reason leaves the units out, keeps the user boost, and says so once at warn', async () => {
    const { svc, warn } = searchSetup(
      [policySource('policies', [
        { field: 'bu', caller: 'business_unit', mode: 'nearest' },
        { field: 'owner', caller: 'user', mode: 'boost', places: 3 },
      ])],
      { refuse: { u_ada: 500 } },
    );
    // No chain: every hit sits in the last nearest tier, where the user boost still lifts p7 as in the boost-only case.
    expect(records(await svc.search('q', { topK: 5, executionContext: ADA }))).toEqual(['p1', 'p2', 'p3', 'p7', 'p4']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0])).toContain("could not resolve the caller's business units for the affinity of 'policies'");
  });

  it('nothing is dropped: a hit outside the caller\'s units is ordered later, never removed', async () => {
    const { svc } = searchSetup([policySource('policies', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }])]);
    const out = await svc.search('q', { topK: 10, executionContext: ADA });
    expect([...records(out)].sort()).toEqual(POLICIES().map((r) => r.id).sort());
    expect(records(out)).toEqual(['p8', 'p9', 'p4', 'p2', 'p1', 'p3', 'p5', 'p6', 'p7', 'p10']);
  });
});

describe('affinity changes no index: neither the fingerprint nor the recipe hash reads it', () => {
  it('the same hashes with and without the key; the recipe hash still reads metadataFields (control)', () => {
    const plain = policySource('policies');
    const ordered = policySource('policies', [{ field: 'bu', caller: 'business_unit', mode: 'nearest' }]);
    const embedding = { model: 'text-embedding-3-small', dimensions: 1536 };
    const split = { strategy: 'whole' as const, maxChars: 800, minChars: 200 };
    expect(computeIndexFingerprint({ source: ordered, embedding, split })).toBe(computeIndexFingerprint({ source: plain, embedding, split }));
    const schema = { name: 'policy', fields: { body: { type: 'textarea' }, bu: { type: 'lookup', reference: 'sys_business_unit' }, owner: { type: 'user' } } };
    expect(computeRecipeHash({ source: ordered, schema })).toBe(computeRecipeHash({ source: plain, schema }));
    const fewer = { ...plain, source: { ...plain.source, metadataFields: ['bu'] } } as KnowledgeSource;
    expect(computeRecipeHash({ source: fewer, schema })).not.toBe(computeRecipeHash({ source: plain, schema }));
  });
});

// ── The save door ──────────────────────────────────────────────────────────

describe('the save door refuses an affinity field that does not point at its caller\'s object', () => {
  const POLICY = {
    name: 'policy',
    fields: {
      body: { type: 'textarea' },
      title: { type: 'text' },
      owner: { type: 'user' },
      approver: { type: 'lookup', reference: 'sys_user' },
      bu: { type: 'lookup', reference: 'sys_business_unit' },
      bus: { type: 'lookup', reference: 'sys_business_unit', multiple: true },
      project: { type: 'lookup', reference: 'project' },
    },
  };
  function saveSetup() {
    const engine = {
      find: vi.fn(async () => []),
      getSchema: (name: string) => (name === POLICY.name ? POLICY : undefined),
      registry: { isObjectPackageDisabled: () => false },
    } as unknown as IDataEngine;
    const svc = new KnowledgeService({ dataEngine: engine, logger: { warn: () => undefined, error: () => undefined } });
    svc.registerAdapter('memory', { id: 'memory', upsert: async () => undefined, delete: async () => undefined, search: async () => [] });
    return Object.assign(svc, { find: (engine as unknown as { find: ReturnType<typeof vi.fn> }).find });
  }
  const item = (affinity: unknown[], metadataFields = ['owner', 'approver', 'bu', 'bus', 'project', 'title']) => ({
    name: 'policies',
    label: 'Policies',
    adapter: 'memory',
    source: { kind: 'object', object: 'policy', content: ['body'], metadataFields, affinity },
  });
  type Refusal = { admitted: false; status: number; code: string; message: string; field?: string };

  it.each([
    ['business_unit on a lookup to project', { field: 'project', caller: 'business_unit', mode: 'nearest' }, "a field that points at 'project'", "points at 'sys_business_unit'"],
    ['business_unit on a user field', { field: 'owner', caller: 'business_unit', mode: 'boost', places: 2 }, "a field that points at 'sys_user'", "write `caller: 'user'`"],
    ['a nearest on a user field: pointed at a boost, never at nearest with caller user', { field: 'owner', caller: 'business_unit', mode: 'nearest' }, "a field that points at 'sys_user'", "write a `boost` entry with `caller: 'user'` and `places`"],
    ['user on a lookup to sys_business_unit', { field: 'bu', caller: 'user', mode: 'boost', places: 2 }, "a field that points at 'sys_business_unit'", "write `caller: 'business_unit'`"],
    ['user on a text field', { field: 'title', caller: 'user', mode: 'boost', places: 1 }, 'a `text` field that points at no object', "points at 'sys_user'"],
  ])('refuses %s, 400 VALIDATION_ERROR, naming the field and the fix', async (_what, entry, why, fix) => {
    const svc = saveSetup();
    const verdict = (await svc.admitAuthoredSource(item([entry]), ADA)) as Refusal;
    expect(verdict).toMatchObject({ admitted: false, status: 400, code: 'VALIDATION_ERROR', field: entry.field });
    // The door compares the target's name with its caller's object: it reads no record of the target.
    expect(svc.find).not.toHaveBeenCalled();
    expect(verdict.message).toContain(`\`source.affinity[0]\` compares field '${entry.field}' of object 'policy'`);
    expect(verdict.message).toContain(why);
    expect(verdict.message).toContain(fix);
  });

  it('admits a user field, a lookup to sys_user, and a single or multiple lookup to sys_business_unit', async () => {
    const svc = saveSetup();
    const sound = [
      { field: 'owner', caller: 'user', mode: 'boost', places: 3 },
      { field: 'approver', caller: 'user', mode: 'boost', places: 1 },
      { field: 'bu', caller: 'business_unit', mode: 'nearest' },
      { field: 'bus', caller: 'business_unit', mode: 'boost', places: 2 },
    ];
    expect(await svc.admitAuthoredSource(item(sound), ADA)).toEqual({ admitted: true });
  });

  it('a field metadataFields does not list is left to the parse, which names that fix', async () => {
    expect(await saveSetup().admitAuthoredSource(item([{ field: 'project', caller: 'user', mode: 'boost', places: 1 }], ['owner']), ADA))
      .toEqual({ admitted: true });
  });
});
