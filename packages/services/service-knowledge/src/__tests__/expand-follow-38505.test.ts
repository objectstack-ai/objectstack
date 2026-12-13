// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `source.expand.follow` — a hit brings the record each listed lookup points
 * at, one hop (ADR-0161, the dated note of 2026-11-29 under K1, "◆
 * `expand.follow`" and "◆ How an expansion rides").
 *
 * - **The reader** (`KnowledgeService.searchWithRefusals`, then the
 *   `search_knowledge` tool): each answered hit of a declaring source brings
 *   `related` `{ field, object, id, title? }` for each followed field, the
 *   title being the related object's display field; the id is read from the
 *   hit's record as it reads now, and the related record is read as the
 *   caller. A source that declares nothing answers exactly as before.
 * - **Nothing, alike**: a related record the caller may not read, one that no
 *   longer exists and an empty lookup bring nothing, with no marker and no
 *   count — the three answers are pinned equal.
 * - **The `multiple` bound**: a multi-value lookup brings its first
 *   `KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS` ids, in the order it holds them.
 * - **The record tools' gates**: a system object without `enable.aiReadable`,
 *   an object the API does not serve for `get`, a disabled package; a title
 *   the caller may not query is left out, the record still brought.
 * - **The save door** ("Refused when it is written"): a member that is not a
 *   `lookup` / `master_detail` field, whose target cannot be read, or whose
 *   target the record tools serve to no caller is refused at save, 400
 *   `VALIDATION_ERROR`, naming the member and the fix. The reader still
 *   brings nothing through such a member for a source registered in code
 *   through the service, which meets no save: `followedTargetOf` above pins
 *   that a user field and a text field reach nothing.
 */

import { describe, expect, it, vi } from 'vitest';
import type { IDataEngine, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import { KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS, type KnowledgeHit, type KnowledgeSource, type ObjectKnowledgeSource } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { KnowledgeService } from '../knowledge-service.js';
import { createKnowledgeTools } from '../knowledge-tools.js';
import { followedIdsOf, followedTargetOf } from '../knowledge-expand.js';

const ADA: ExecutionContext = { userId: 'u_ada', tenantId: 'org_1', positions: ['member'], permissions: [], isSystem: false };

type Row = Record<string, unknown> & { id: string };

const SCHEMAS: Record<string, unknown> = {
  note: {
    name: 'note',
    nameField: 'subject',
    fields: {
      subject: { type: 'text' },
      body: { type: 'textarea' },
      status: { type: 'text' },
      account: { type: 'lookup', reference: 'account' },
      parent: { type: 'master_detail', reference: 'account' },
      tags: { type: 'lookup', reference: 'tag', multiple: true },
      owner: { type: 'user' },
      vault: { type: 'lookup', reference: 'sys_vault' },
      board: { type: 'lookup', reference: 'sys_board' },
      ledger: { type: 'lookup', reference: 'ledger' },
      archive: { type: 'lookup', reference: 'archive' },
      cipher: { type: 'lookup', reference: 'cipher' },
    },
  },
  account: { name: 'account', nameField: 'name', fields: { name: { type: 'text' } } },
  tag: { name: 'tag', nameField: 'label', fields: { label: { type: 'text' } } },
  sys_vault: { name: 'sys_vault', nameField: 'name', fields: { name: { type: 'text' } } },
  sys_board: { name: 'sys_board', nameField: 'name', enable: { aiReadable: true }, fields: { name: { type: 'text' } } },
  ledger: { name: 'ledger', nameField: 'name', enable: { apiEnabled: false }, fields: { name: { type: 'text' } } },
  // Enabled for the API, but its `apiMethods` list does not grant `get`: only the spec's decision refuses it.
  archive: { name: 'archive', nameField: 'name', enable: { apiMethods: ['list'] }, fields: { name: { type: 'text' } } },
  cipher: { name: 'cipher', nameField: 'code', fields: { code: { type: 'text', maskingRule: { strategy: 'redact' } } } },
};

const TAGS = Array.from({ length: 12 }, (_, i) => `t${String(i + 1).padStart(2, '0')}`);

function tables(): Record<string, Row[]> {
  return {
    note: [
      { id: 'n1', subject: 'Renewal', body: 'renewal terms', account: 'a1', parent: 'a2', tags: [...TAGS], vault: 'v1', board: 'b1', ledger: 'l1', archive: 'r1', cipher: 'c1' },
      { id: 'n2', subject: 'Hidden', body: 'renewal of a hidden account', account: 'a_hidden' },
      { id: 'n3', subject: 'Gone', body: 'renewal of a deleted account', account: 'a_gone' },
      { id: 'n4', subject: 'Empty', body: 'renewal with no account', account: null },
    ],
    account: [
      { id: 'a1', name: 'Acme' },
      { id: 'a2', name: 'Globex' },
      { id: 'a_hidden', name: 'Secret Co' },
    ],
    tag: TAGS.map((id) => ({ id, label: `Tag ${id}` })),
    sys_vault: [{ id: 'v1', name: 'Vault' }],
    sys_board: [{ id: 'b1', name: 'Board' }],
    ledger: [{ id: 'l1', name: 'Ledger' }],
    archive: [{ id: 'r1', name: 'Archive' }],
    cipher: [{ id: 'c1', code: 'XYZ' }],
  };
}

function noteSource(follow?: string[], metadataFields: string[] = ['status', 'account', 'parent', 'tags', 'vault', 'board', 'ledger', 'cipher', 'owner']): KnowledgeSource {
  return {
    name: 'notes',
    label: 'Notes',
    adapter: 'memory',
    source: {
      kind: 'object',
      object: 'note',
      content: ['body'],
      metadataFields,
      ...(follow === undefined ? {} : { expand: { follow } }),
    } as ObjectKnowledgeSource,
  };
}

function hitOf(recordId: string, score: number): KnowledgeHit {
  return {
    chunkId: `notes:${recordId}#0`,
    documentId: `notes:${recordId}`,
    sourceId: 'notes',
    sourceRecordId: recordId,
    score,
    snippet: `passage of ${recordId}`,
  };
}

interface SetupOptions {
  /** The records the store answers, best first (default n1). */
  hits?: string[];
  /** Ids no non-system caller may read (row-level security). */
  hidden?: string[];
  /** The note read throws for a caller. */
  noteReadFails?: boolean;
}

function setup(source: KnowledgeSource, opts: SetupOptions = {}) {
  const data = tables();
  const hidden = new Set(opts.hidden ?? ['a_hidden']);
  const corpus = (opts.hits ?? ['n1']).map((id, i) => hitOf(id, 1 - i / 10));
  const adapter = {
    id: 'memory',
    upsert: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    search: vi.fn(async (_q: string, o: { topK: number }) => corpus.slice(0, o.topK)),
  } as unknown as IKnowledgeAdapter;
  const matches = (row: Row, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (k === '$and') return (v as Record<string, unknown>[]).every((w) => matches(row, w));
      if (v !== null && typeof v === 'object') return (v as { $in: string[] }).$in.includes(row[k] as string);
      return row[k] === v;
    });
  const reads: Array<{ object: string; fields?: string[]; system: boolean; where?: Record<string, unknown> }> = [];
  const find = vi.fn(async (object: string, q: { where?: Record<string, unknown>; fields?: string[]; context?: unknown }, o?: { context?: unknown }) => {
    const context = (o?.context ?? q.context) as ExecutionContext | undefined;
    const system = context?.isSystem === true;
    reads.push({ object, fields: q.fields, system, where: q.where });
    if (opts.noteReadFails && object === 'note' && !system && q.fields?.some((f) => f !== 'id')) throw new Error('store offline');
    const page = (data[object] ?? []).filter((r) => (system || !hidden.has(r.id)) && matches(r, q.where));
    return page.map((r) => (q.fields ? Object.fromEntries(q.fields.filter((f) => f in r).map((f) => [f, r[f]])) : { ...r }));
  });
  const getSchema = (name: string): unknown => SCHEMAS[name];
  const warn = vi.fn();
  const svc = new KnowledgeService({
    dataEngine: { find, getSchema } as unknown as IDataEngine,
    logger: { debug: vi.fn(), warn },
  });
  svc.registerAdapter('memory', adapter);
  svc.registerSource(source);
  const tools = createKnowledgeTools(svc);
  return { svc, adapter, warn, reads, tools, data };
}

/** The `related` of each hit of a `search_knowledge` answer, by record id. */
async function relatedByRecord(tools: ReturnType<typeof createKnowledgeTools>, topK = 5): Promise<Record<string, unknown>> {
  const out = await tools.searchKnowledge({ query: 'renewal', topK }, ADA);
  return Object.fromEntries(out.hits.map((hit) => [hit.record?.id ?? '?', hit.related]));
}

describe('followedTargetOf / followedIdsOf, as pure functions', () => {
  it('a lookup and a master_detail reach their target; a user field, a text field and an undeclared field reach nothing', () => {
    expect(followedTargetOf(SCHEMAS.note, 'account')).toEqual({ object: 'account', multiple: false });
    expect(followedTargetOf(SCHEMAS.note, 'parent')).toEqual({ object: 'account', multiple: false });
    expect(followedTargetOf(SCHEMAS.note, 'tags')).toEqual({ object: 'tag', multiple: true });
    expect(followedTargetOf(SCHEMAS.note, 'owner')).toBeUndefined();
    expect(followedTargetOf(SCHEMAS.note, 'status')).toBeUndefined();
    expect(followedTargetOf(SCHEMAS.note, 'nope')).toBeUndefined();
  });

  it('a single lookup names one id; a multiple one its first ten, in order, each once; anything else names none', () => {
    expect(followedIdsOf('a1', false)).toEqual(['a1']);
    expect(followedIdsOf(7, false)).toEqual(['7']);
    expect(followedIdsOf(['t1', 't2', 't1', 't3'], true)).toEqual(['t1', 't2', 't3']);
    expect(followedIdsOf(TAGS, true)).toEqual(TAGS.slice(0, KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS));
    for (const empty of [null, undefined, '', [], {}]) expect(followedIdsOf(empty, true), JSON.stringify(empty)).toEqual([]);
    // A single lookup holding a list is not a single id.
    expect(followedIdsOf(['a1'], false)).toEqual([]);
  });
});

describe('a hit brings the record each followed lookup points at', () => {
  it('brings { field, object, id, title } per field, in the order the source names them, the title the display field', async () => {
    const { tools } = setup(noteSource(['parent', 'account']));
    const out = await tools.searchKnowledge({ query: 'renewal' }, ADA);
    expect(out.hits).toHaveLength(1);
    expect(out.hits[0]!.related).toEqual([
      { field: 'parent', object: 'account', id: 'a2', title: 'Globex' },
      { field: 'account', object: 'account', id: 'a1', title: 'Acme' },
    ]);
  });

  it('reads the hit\'s record and the related records as the caller, never under the system context', async () => {
    const { tools, reads } = setup(noteSource(['account']));
    await tools.searchKnowledge({ query: 'renewal' }, ADA);
    const followed = reads.filter((r) => r.fields?.includes('account') || r.object === 'account');
    expect(followed.map((r) => [r.object, r.fields, r.system])).toEqual([
      ['note', ['id', 'account'], false],
      ['account', ['id', 'name'], false],
    ]);
  });

  it('a source that declares nothing answers as before: no `related`, no expansions on the report, no related read', async () => {
    const { svc, tools, reads } = setup(noteSource());
    const report = await svc.searchWithRefusals('renewal', { topK: 5, executionContext: ADA });
    expect(Object.keys(report).sort()).toEqual(['hits', 'refused']);
    const out = await tools.searchKnowledge({ query: 'renewal' }, ADA);
    expect('related' in out.hits[0]!).toBe(false);
    expect(reads.some((r) => r.object === 'account')).toBe(false);
    // CONTROL: the declaring source reads it.
    const declaring = setup(noteSource(['account']));
    await declaring.tools.searchKnowledge({ query: 'renewal' }, ADA);
    expect(declaring.reads.some((r) => r.object === 'account')).toBe(true);
  });

  it('rides on the report beside the hit: the hit an adapter answers gains no key, and the tool takes no follow argument', async () => {
    const { svc, tools } = setup(noteSource(['account']));
    const report = await svc.searchWithRefusals('renewal', { topK: 5, executionContext: ADA });
    expect('related' in report.hits[0]!).toBe(false);
    expect(report.expansions?.get(report.hits[0]!)).toEqual({ related: [{ field: 'account', object: 'account', id: 'a1', title: 'Acme' }] });
    await expect(tools.searchKnowledge({ query: 'renewal', follow: ['account'] } as never, ADA)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
    });
  });
});

describe('what brings nothing, alike', () => {
  it('a related record the caller may not read, one that no longer exists and an empty lookup answer the same: no `related`, no marker, no count', async () => {
    const { tools } = setup(noteSource(['account']), { hits: ['n1', 'n2', 'n3', 'n4'] });
    const out = await tools.searchKnowledge({ query: 'renewal', topK: 5 }, ADA);
    const byId = Object.fromEntries(out.hits.map((hit) => [hit.record!.id, hit]));
    // CONTROL: a readable related record is brought.
    expect(byId.n1!.related).toEqual([{ field: 'account', object: 'account', id: 'a1', title: 'Acme' }]);
    const shapes = ['n2', 'n3', 'n4'].map((id) => {
      const { record: _record, documentId: _documentId, snippet: _snippet, score: _score, title: _title, ...rest } = byId[id]!;
      return rest;
    });
    expect(shapes[0]).toEqual(shapes[1]);
    expect(shapes[1]).toEqual(shapes[2]);
    for (const shape of shapes) expect('related' in shape).toBe(false);
    // Nothing anywhere in the answer counts or names what was not brought.
    const text = JSON.stringify(out);
    for (const word of ['a_hidden', 'Secret Co', 'a_gone', 'withheld', 'hidden_count']) expect(text).not.toContain(word);
  });

  it('the hidden record IS there under the system context (control: the caller\'s read is what withholds it)', async () => {
    const { svc } = setup(noteSource(['account']), { hits: ['n2'] });
    const report = await svc.searchWithRefusals('renewal', {
      topK: 5,
      executionContext: { positions: [], permissions: [], isSystem: true },
    });
    expect(report.expansions?.get(report.hits[0]!)?.related).toEqual([
      { field: 'account', object: 'account', id: 'a_hidden', title: 'Secret Co' },
    ]);
  });

  it('a failed read of the hit\'s record brings nothing and says so in the log, not in the answer', async () => {
    const { tools, warn } = setup(noteSource(['account']), { noteReadFails: true });
    const out = await tools.searchKnowledge({ query: 'renewal' }, ADA);
    expect(out.hits).toHaveLength(1);
    expect('related' in out.hits[0]!).toBe(false);
    expect(warn.mock.calls.map((c) => String(c[0])).some((line) => /could not be read to follow their lookups/.test(line))).toBe(true);
  });
});

describe('the `multiple` bound', () => {
  it(`a multi-value lookup brings its first ${KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS} records, in the order it holds them`, async () => {
    const { tools, reads } = setup(noteSource(['tags']));
    const related = (await relatedByRecord(tools)).n1 as Array<{ id: string }>;
    expect(KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS).toBe(10);
    expect(related.map((r) => r.id)).toEqual(TAGS.slice(0, 10));
    expect(related[0]).toEqual({ field: 'tags', object: 'tag', id: 't01', title: 'Tag t01' });
    // The ids past the bound are not even read.
    const tagReads = reads.filter((r) => r.object === 'tag');
    expect(tagReads).toHaveLength(1);
    expect(tagReads[0]!.where).toEqual({ id: { $in: TAGS.slice(0, 10) } });
  });

  it('an unreadable record within the bound is left out, and is not replaced by one past it', async () => {
    const { tools } = setup(noteSource(['tags']), { hidden: ['t02'] });
    const related = (await relatedByRecord(tools)).n1 as Array<{ id: string }>;
    expect(related.map((r) => r.id)).toEqual(TAGS.slice(0, 10).filter((id) => id !== 't02'));
  });
});

describe('the gates a read through the record tools passes', () => {
  it('a system object without `enable.aiReadable` brings nothing; one with it is brought (control)', async () => {
    const { tools } = setup(noteSource(['vault', 'board']));
    expect((await relatedByRecord(tools)).n1).toEqual([{ field: 'board', object: 'sys_board', id: 'b1', title: 'Board' }]);
  });

  it('an object the API does not serve for `get` brings nothing, whether `apiEnabled` is false or `apiMethods` leaves out get', async () => {
    const { tools, reads } = setup(noteSource(['ledger', 'archive', 'account'], ['account', 'ledger', 'archive']));
    expect((await relatedByRecord(tools)).n1).toEqual([{ field: 'account', object: 'account', id: 'a1', title: 'Acme' }]);
    // Refused before any read of the target: the exposure is asked of its definition alone.
    expect(reads.some((r) => r.object === 'ledger' || r.object === 'archive')).toBe(false);
    // The note read named both ids, so the absence of a target read is the gate, not an empty lookup.
    expect(reads.filter((r) => r.object === 'note').map((r) => r.fields)).toContainEqual(['id', 'ledger', 'archive', 'account']);
  });

  it('a display field the caller may not query is left out: the record is still brought, without a title', async () => {
    const { tools, reads } = setup(noteSource(['cipher']));
    expect((await relatedByRecord(tools)).n1).toEqual([{ field: 'cipher', object: 'cipher', id: 'c1' }]);
    expect(reads.find((r) => r.object === 'cipher')?.fields).toEqual(['id']);
  });

  it('one hop: the related record\'s own lookups are not followed', async () => {
    const { tools, reads } = setup(noteSource(['account']));
    await tools.searchKnowledge({ query: 'renewal' }, ADA);
    expect(reads.filter((r) => r.object === 'account').map((r) => r.fields)).toEqual([['id', 'name']]);
  });
});

describe('the save door refuses a follow member the hop could bring nothing through', () => {
  // The definitions the door reads: the shared fixture (its `archive` is an
  // object whose `apiMethods` list does not grant `get`) and a lookup with no
  // `reference`.
  const SAVE_SCHEMAS: Record<string, unknown> = {
    ...SCHEMAS,
    note: {
      ...(SCHEMAS.note as { fields: Record<string, unknown> }),
      fields: {
        ...(SCHEMAS.note as { fields: Record<string, unknown> }).fields,
        dangling: { type: 'lookup' },
        elsewhere: { type: 'lookup', reference: 'crm_lead' },
      },
    },
  };
  function saveSetup() {
    const engine = {
      find: vi.fn(async () => []),
      getSchema: (name: string) => SAVE_SCHEMAS[name],
      registry: { isObjectPackageDisabled: () => false },
    } as unknown as IDataEngine;
    const svc = new KnowledgeService({ dataEngine: engine, logger: { warn: () => undefined, error: () => undefined } });
    svc.registerAdapter('memory', { id: 'memory', upsert: async () => undefined, delete: async () => undefined, search: async () => [] });
    return Object.assign(svc, { find: (engine as unknown as { find: ReturnType<typeof vi.fn> }).find });
  }
  const item = (follow: string[], metadataFields: string[] = follow) => ({
    name: 'notes',
    label: 'Notes',
    adapter: 'memory',
    source: { kind: 'object', object: 'note', content: ['body'], metadataFields, expand: { follow } },
  });
  type Refusal = { admitted: false; status: number; code: string; message: string; field?: string };

  it.each([
    ['a text field', 'status', "a `text` field of object 'note': a hop brings the record a lookup or master_detail field points at", "Name a lookup or master_detail field of 'note'"],
    ['a user field', 'owner', 'a `user` field names a person, and is not followed', "remove 'owner' from `expand.follow`"],
    ['a lookup with no readable target', 'dangling', 'whose target object cannot be read (it declares no `reference`)', "Declare the field's `reference`"],
    ['a lookup to an object the API does not serve (apiEnabled false)', 'ledger', "points at 'ledger', which the API does not serve for `get`", "Serve 'ledger' for `get`"],
    ['a lookup to an object whose apiMethods do not grant get', 'archive', "points at 'archive', which the API does not serve for `get`", "Serve 'archive' for `get`"],
    ['a lookup to a system object without enable.aiReadable', 'vault', "points at 'sys_vault', a system object that does not opt into AI reads", 'Follow a lookup to a business object'],
  ])('refuses %s, 400 VALIDATION_ERROR, naming the member and the fix', async (_what, member, why, fix) => {
    const svc = saveSetup();
    const verdict = (await svc.admitAuthoredSource(item([member]), ADA)) as Refusal;
    expect(verdict).toMatchObject({ admitted: false, status: 400, code: 'VALIDATION_ERROR', field: member });
    // Judged on the definitions alone: the door reads no record.
    expect(svc.find).not.toHaveBeenCalled();
    expect(verdict.message).toContain(`\`source.expand.follow[0]\` names '${member}'`);
    expect(verdict.message).toContain('the member would bring nothing');
    expect(verdict.message).toContain(why);
    expect(verdict.message).toContain(fix);
  });

  it('names the first refused member at its own index', async () => {
    const verdict = (await saveSetup().admitAuthoredSource(item(['account', 'board', 'vault', 'status']), ADA)) as Refusal;
    expect(verdict).toMatchObject({ admitted: false, status: 400, field: 'vault' });
    expect(verdict.message).toContain("`source.expand.follow[2]` names 'vault'");
  });

  it('CONTROL: a lookup, a master_detail, a multiple lookup and a lookup to an AI-readable system object are admitted', async () => {
    expect(await saveSetup().admitAuthoredSource(item(['account', 'parent', 'tags', 'board']), ADA)).toEqual({ admitted: true });
  });

  it('a member metadataFields does not list is left to the parse, which names that fix', async () => {
    expect(await saveSetup().admitAuthoredSource(item(['status'], ['account']), ADA)).toEqual({ admitted: true });
  });

  it('a target whose definition is not in hand is not judged on its gates', async () => {
    expect(await saveSetup().admitAuthoredSource(item(['elsewhere']), ADA)).toEqual({ admitted: true });
  });
});
