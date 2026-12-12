// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// `KnowledgeSourceSchema` — pins for the governed `knowledge_source` type
// (ADR-0161 K4, K5, K6).
//
// One schema serves every door: the stack's `knowledgeSources`, a `/meta` save,
// and a registration in code. So what these pins hold is what each door
// refuses:
//
// - the shape is strict at every level — an unknown key is refused, never
//   dropped;
// - the six renamed or removed keys are tombstones, each refused with its own
//   prescription, and the `file` / `http` kinds are refused with theirs;
// - a prescription that names `os migrate meta` first names the door every
//   source written against 18 came through, a registration in code, which
//   that command does not walk, and says the edit is made there;
// - `content` is a non-empty list of field names, and `'*'` is refused;
// - `name` takes the router-addressable grammar (ADR-0150 D5).
//
// The registry row, the stack collection and the conversions have their own
// tests; the type-level half (a registration writing `id` does not compile)
// is the last case here.

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '../kernel/metadata-plugin.zod';
import { getMetadataTypeSchema } from '../kernel/metadata-type-schemas';
import { ObjectStackDefinitionSchema } from '../stack.zod';
import {
  KNOWLEDGE_AFFINITY_MAX_PLACES,
  KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS,
  KNOWLEDGE_EXPAND_MAX_WINDOW,
  KNOWLEDGE_RETRIEVAL_MODES,
  KnowledgeSourceSchema,
  type KnowledgeSource,
  type KnowledgeSourceParsed,
} from './knowledge-source.zod';

const SOURCE: KnowledgeSource = {
  name: 'kb_articles',
  label: 'KB articles',
  adapter: 'memory',
  source: { kind: 'object', object: 'kb_article', content: ['title', 'body'] },
};

/** The issues of a refused parse, as `[code, path, message]`. */
function issuesOf(input: unknown): Array<[string, string, string]> {
  const r = KnowledgeSourceSchema.safeParse(input);
  expect(r.success, 'the input should be refused').toBe(false);
  if (r.success) return [];
  return r.error.issues.map((i) => [i.code, i.path.join('.'), i.message]);
}

/**
 * The door every source written against 18 came through: a registration in
 * code. No stack could hold `knowledgeSources` before the type, and
 * `os migrate meta` walks a stack's collections, so it lists no edit for one.
 */
const CODE_DOOR = ['`KnowledgeServicePlugin({ sources })`', '`registerSource`', 'in the registration itself'];

/** `message` names the code door and where the edit is made, before the sentence that names the command. */
function expectCodeDoorBeforeCommand(message: string): void {
  const command = message.indexOf('Run `os migrate meta --from 18`');
  expect(command, 'the prescription names the command').toBeGreaterThan(-1);
  for (const named of CODE_DOOR) {
    const at = message.indexOf(named);
    expect(at, `${named} is named`).toBeGreaterThan(-1);
    expect(at, `${named} is named before the command`).toBeLessThan(command);
  }
}

describe('KnowledgeSourceSchema — the one schema of the knowledge_source type', () => {
  it('positive control: a source parses, with its defaults stated', () => {
    const parsed: KnowledgeSourceParsed = KnowledgeSourceSchema.parse(SOURCE);
    expect(parsed).toEqual({
      ...SOURCE,
      source: { ...SOURCE.source, metadataFields: [] },
      refresh: {},
      aiExposed: true,
    });
  });

  it('[ADR-0161 K4 ◆] `adapter` may be omitted — the deployment\'s adapter — and a named one is kept as written', () => {
    const { adapter: _named, ...unnamed } = SOURCE;
    const parsed = KnowledgeSourceSchema.parse(unnamed);
    expect('adapter' in parsed).toBe(false);
    expect(parsed.name).toBe('kb_articles');
    expect(KnowledgeSourceSchema.parse(SOURCE).adapter).toBe('memory');
    // Not every value: a non-string adapter is still refused.
    expect(issuesOf({ ...SOURCE, adapter: 42 }).map(([code, path]) => [code, path])).toEqual([['invalid_type', 'adapter']]);
  });

  it('is the schema the metadata-type registry maps `knowledge_source` to — no second schema', () => {
    expect(getMetadataTypeSchema('knowledge_source')).toBe(KnowledgeSourceSchema);
  });

  it('is registered runtime-creatable, versioned, and with no environment overlay (ADR-0161 K4 clause 2)', () => {
    const row = DEFAULT_METADATA_TYPE_REGISTRY.find((t) => t.type === 'knowledge_source');
    expect(row).toMatchObject({
      type: 'knowledge_source',
      domain: 'ai',
      allowRuntimeCreate: true,
      allowEnvironmentOverlay: false,
      supportsVersioning: true,
      filePatterns: ['**/*.knowledge-source.ts', '**/*.knowledge-source.yml'],
    });
  });

  it('is the stack collection `knowledgeSources`, parsed by the same schema', () => {
    const ok = ObjectStackDefinitionSchema.safeParse({ knowledgeSources: [SOURCE] });
    expect(ok.success, ok.success ? '' : JSON.stringify(ok.error.issues)).toBe(true);

    const refused = ObjectStackDefinitionSchema.safeParse({ knowledgeSources: [{ ...SOURCE, bogus: 1 }] });
    expect(refused.success).toBe(false);
    if (!refused.success) {
      expect(refused.error.issues.map((i) => [i.code, i.path.join('.')])).toContainEqual([
        'unrecognized_keys',
        'knowledgeSources.0',
      ]);
    }
  });
});

describe('KnowledgeSourceSchema — strict: an unknown key is refused, not dropped', () => {
  it.each([
    ['the source', { ...SOURCE, bogus: 1 }, '', 'this knowledge source'],
    ['its `source`', { ...SOURCE, source: { ...SOURCE.source, bogus: 1 } }, 'source', "this knowledge source's `source`"],
    ['its `refresh`', { ...SOURCE, refresh: { bogus: 1 } }, 'refresh', 'this refresh policy'],
    [
      'its `split`',
      { ...SOURCE, source: { ...SOURCE.source, split: { strategy: 'recursive', bogus: 1 } } },
      'source.split',
      'this split',
    ],
  ])('on %s', (_label, input, path, surface) => {
    const issues = issuesOf(input);
    expect(issues).toHaveLength(1);
    const [code, at, message] = issues[0]!;
    expect([code, at]).toEqual(['unrecognized_keys', path]);
    expect(message).toContain(`Unrecognized key(s) on ${surface}: \`bogus\`.`);
  });

  it('names the key the author most likely meant', () => {
    expect(issuesOf({ ...SOURCE, title: 'KB' })[0]![2]).toContain('`title` → `label`');
    expect(issuesOf({ ...SOURCE, source: { ...SOURCE.source, fields: ['title'] } })[0]![2]).toContain(
      '`fields` → `content`',
    );
  });
});

describe('KnowledgeSourceSchema — the renamed and removed keys are tombstones (ADR-0161 K6)', () => {
  const MIGRATE =
    'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the '
    + 'ones it can prove, and you apply the rest by hand.';

  it.each([
    ['id', { ...SOURCE, id: 'kb_articles' }, 'id', 'use `name`'],
    [
      'source.contentFields',
      { ...SOURCE, source: { ...SOURCE.source, contentFields: ['title'] } },
      'source.contentFields',
      'use `content`',
    ],
    [
      'embedding',
      { ...SOURCE, embedding: { provider: 'openai', model: 'text-embedding-3-small' } },
      'embedding',
      'The embedder is configured once for the deployment',
    ],
    [
      'vectorStore',
      { ...SOURCE, vectorStore: { provider: 'pgvector' } },
      'vectorStore',
      'The store is the adapter the deployment installs',
    ],
    [
      'adapterConfig',
      { ...SOURCE, adapterConfig: { datasetId: 'ds_1' } },
      'adapterConfig',
      'An adapter takes its settings as options of the plugin that mounts it',
    ],
    [
      'refresh.cron',
      { ...SOURCE, refresh: { cron: '0 3 * * *' } },
      'refresh.cron',
      'call `reindexSource` from a flow or a job',
    ],
  ])('`%s` is refused at its own path with its prescription, the code door and the migrate sentence', (key, input, path, fix) => {
    const issues = issuesOf(input);
    expect(issues).toHaveLength(1);
    const [code, at, message] = issues[0]!;
    expect([code, at]).toEqual(['invalid_type', path]);
    expect(message).toContain(`\`knowledge_source.${key}\` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6)`);
    expect(message).toContain(fix);
    expectCodeDoorBeforeCommand(message);
    expect(message.endsWith(MIGRATE)).toBe(true);
  });

  it.each(['file', 'http'])('the `%s` kind is refused at `source.kind` with the one-arm prescription', (kind) => {
    const issues = issuesOf({ ...SOURCE, source: { kind } });
    const atKind = issues.filter(([, path]) => path === 'source.kind');
    expect(atKind).toHaveLength(1);
    expect(atKind[0]![0]).toBe('invalid_value');
    expect(atKind[0]![2]).toContain(
      'The `file` and `http` shapes of `knowledge_source.source` were removed in @objectstack/spec 19.0.0 (ADR-0161 K4)',
    );
    expect(atKind[0]![2]).toContain("write `source: { kind: 'object', object, content }`");
  });

  it.each(['prefix', 'mimeTypes', 'urls', 'userAgent'])(
    'the retired arm key `%s` is refused on an object source, with the same prescription',
    (key) => {
      const issues = issuesOf({ ...SOURCE, source: { ...SOURCE.source, [key]: 'x' } });
      expect(issues).toHaveLength(1);
      expect([issues[0]![0], issues[0]![1]]).toEqual(['unrecognized_keys', 'source']);
      expect(issues[0]![2]).toContain(`\`${key}\``);
      expect(issues[0]![2]).toContain('The `file` and `http` shapes of `knowledge_source.source` were removed');
    },
  );
});

describe('KnowledgeSourceSchema — `content` lists fields (ADR-0161 K5)', () => {
  it("refuses `'*'` at the member's own path, with the prescription to list the fields", () => {
    const issues = issuesOf({ ...SOURCE, source: { ...SOURCE.source, content: ['title', '*'] } });
    expect(issues).toHaveLength(1);
    const [code, at, message] = issues[0]!;
    expect([code, at]).toEqual(['invalid_format', 'source.content.1']);
    expect(message).toContain("the `'*'` member was removed in @objectstack/spec 19.0.0 (ADR-0161 K5)");
    expect(message).toContain("List the fields whose text should be indexed, for example `content: ['title', 'body']`.");
    expectCodeDoorBeforeCommand(message);
  });

  it('refuses an empty list and an absent one', () => {
    expect(issuesOf({ ...SOURCE, source: { ...SOURCE.source, content: [] } }).map(([c, p]) => [c, p])).toEqual([
      ['too_small', 'source.content'],
    ]);
    const { content: _content, ...withoutContent } = SOURCE.source;
    expect(issuesOf({ ...SOURCE, source: withoutContent }).map(([c, p]) => [c, p])).toEqual([
      ['invalid_type', 'source.content'],
    ]);
  });

  it('refuses an empty-string member at its own path: it names no field and would index nothing', () => {
    const issues = issuesOf({ ...SOURCE, source: { ...SOURCE.source, content: ['title', ''] } });
    expect(issues).toHaveLength(1);
    const [code, at, message] = issues[0]!;
    expect([code, at]).toEqual(['too_small', 'source.content.1']);
    expect(message).toContain('an empty string names no field');
    // The published JSON Schema refuses it too: the constraint is a length, not a refinement.
    const published = z.toJSONSchema(KnowledgeSourceSchema, { io: 'input', unrepresentable: 'any' }) as unknown as {
      properties: { source: { properties: { content: { items: { minLength?: number } } } } };
    };
    expect(published.properties.source.properties.content.items.minLength).toBe(1);
  });

  it("a field whose name merely contains `*` is not the wildcard — only the bare `'*'` member is refused here", () => {
    // Whether such a field exists is the admission gate's question, at save
    // and at search; the parse refuses the wildcard and nothing else.
    expect(KnowledgeSourceSchema.safeParse({ ...SOURCE, source: { ...SOURCE.source, content: ['a*'] } }).success).toBe(
      true,
    );
  });
});

describe('KnowledgeSourceSchema — `name` takes the router-addressable grammar (ADR-0150 D5)', () => {
  it.each(['_internal', 'Kb', 'kb-articles', '9lives', ''])('refuses %j', (name) => {
    const issues = issuesOf({ ...SOURCE, name });
    expect(issues.map(([, path]) => path)).toEqual(['name']);
  });

  it('a leading underscore is refused with the reason: the prefix is not an author\'s to take', () => {
    expect(issuesOf({ ...SOURCE, name: '_p0123456789abcdef_kb' })[0]![2]).toContain('A leading "_" is reserved');
  });
});

describe('KnowledgeSource — the compiler is the third channel (ADR-0161 K6 item 3)', () => {
  it('a TypeScript registration that still writes `id` or `contentFields` does not compile', () => {
    const viaId: KnowledgeSource = {
      ...SOURCE,
      // @ts-expect-error — `id` is a tombstone: its type is `never`.
      id: 'kb_articles',
    };
    const viaContentFields: KnowledgeSource = {
      ...SOURCE,
      source: {
        ...SOURCE.source,
        // @ts-expect-error — `contentFields` is a tombstone: its type is `never`.
        contentFields: ['title'],
      },
    };
    const viaFileKind: KnowledgeSource = {
      ...SOURCE,
      // @ts-expect-error — `source.kind` has one arm, `object`.
      source: { kind: 'file', object: 'kb_article', content: ['title'] },
    };
    expect([viaId, viaContentFields, viaFileKind]).toHaveLength(3);
  });
});

describe('KnowledgeSourceSchema — `source.documentBy`, the document unit, is one of `metadataFields`', () => {
  const CLAUSES: KnowledgeSource = {
    name: 'policy_clauses',
    label: 'Policy clauses',
    source: { kind: 'object', object: 'policy_clause', content: ['body'], metadataFields: ['policy', 'clause_hash'] },
  };

  it('positive control: a `documentBy` listed in `metadataFields` parses and is kept as written', () => {
    const parsed = KnowledgeSourceSchema.parse({ ...CLAUSES, source: { ...CLAUSES.source, documentBy: 'policy' } });
    expect(parsed.source.documentBy).toBe('policy');
    // Absent stays absent: no default is stated for it.
    expect('documentBy' in KnowledgeSourceSchema.parse(CLAUSES).source).toBe(false);
  });

  it('refuses a `documentBy` that `metadataFields` does not list, naming the field and the fix', () => {
    const issues = issuesOf({ ...CLAUSES, source: { ...CLAUSES.source, documentBy: 'owner' } });
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.documentBy']]);
    const message = issues[0]![2];
    expect(message).toMatch(/^`knowledge_source\.source\.documentBy` names 'owner', which is not one of `source\.metadataFields`/);
    expect(message).toContain("Add 'owner' to `metadataFields`");
  });

  it('refuses a `documentBy` when `metadataFields` is omitted, and says the list is empty', () => {
    const { metadataFields: _listed, ...bare } = CLAUSES.source;
    const issues = issuesOf({ ...CLAUSES, source: { ...bare, documentBy: 'policy' } });
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.documentBy']]);
    expect(issues[0]![2]).toContain('the list is empty');
  });

  it('refuses a value that is not a string by its type', () => {
    expect(
      issuesOf({ ...CLAUSES, source: { ...CLAUSES.source, documentBy: ['policy'] } }).map(([code, path]) => [code, path]),
    ).toEqual([['invalid_type', 'source.documentBy']]);
  });
});

describe('KnowledgeSourceSchema — `source.affinity`, the order for the caller (ADR-0161, the dated note of 2026-11-29)', () => {
  const POLICIES: KnowledgeSource = {
    name: 'policies',
    label: 'Policies',
    source: { kind: 'object', object: 'policy', content: ['body'], metadataFields: ['business_unit', 'owner'] },
  };
  const withAffinity = (affinity: unknown): unknown => ({ ...POLICIES, source: { ...POLICIES.source, affinity } });
  const NEAREST = { field: 'business_unit', caller: 'business_unit', mode: 'nearest' };
  const BOOST = { field: 'owner', caller: 'user', mode: 'boost', places: 3 };

  it('positive control: a nearest and a boost entry parse and are kept as written; absent stays absent', () => {
    const parsed = KnowledgeSourceSchema.parse(withAffinity([NEAREST, BOOST]));
    expect(parsed.source.affinity).toEqual([NEAREST, BOOST]);
    expect('affinity' in KnowledgeSourceSchema.parse(POLICIES).source).toBe(false);
    // Several boosts add: no second-boost rule.
    expect(KnowledgeSourceSchema.safeParse(withAffinity([BOOST, { ...BOOST, places: 1 }])).success).toBe(true);
  });

  it('states the places bound on the key: 20 on one entry, the largest topK of search_knowledge', () => {
    expect(KNOWLEDGE_AFFINITY_MAX_PLACES).toBe(20);
    expect(KnowledgeSourceSchema.safeParse(withAffinity([{ ...BOOST, places: 20 }])).success).toBe(true);
    const issues = issuesOf(withAffinity([{ ...BOOST, places: 21 }]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['too_big', 'source.affinity.0.places']]);
    expect(issues[0]![2]).toMatch(/^`places` is at most 20 on one entry, the largest `topK` of search_knowledge/);
    expect(issues[0]![2]).toContain('write a `nearest` entry instead');
  });

  it('the bound is one entry\'s: two boosts on one field at the bound parse, and their lift adds to 40', () => {
    // The same (field, caller) pair twice is not refused (ADR-0161: "Several entries add"); the
    // jsdoc and the refusal say the bound is one entry's. The order that sums them is pinned in
    // service-knowledge (affinity-pins-38615.test.ts, 'two boosts on one field').
    const twice = [{ ...BOOST, places: KNOWLEDGE_AFFINITY_MAX_PLACES }, { ...BOOST, places: KNOWLEDGE_AFFINITY_MAX_PLACES }];
    expect(KnowledgeSourceSchema.parse(withAffinity(twice)).source.affinity).toEqual(twice);
  });

  it('refuses places that is not a positive whole number', () => {
    for (const places of [0, -1, 1.5, '3']) {
      const issues = issuesOf(withAffinity([{ ...BOOST, places }]));
      expect(issues.map(([, path]) => path), `places: ${String(places)}`).toEqual(['source.affinity.0.places']);
      expect(issues[0]![2]).toContain('`places` is a whole number from 1 to 20');
    }
  });

  it('refuses mode: filter with the sentence that narrowing is the search scope and visibility is sharing', () => {
    const issues = issuesOf(withAffinity([{ ...NEAREST, mode: 'filter' }]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['invalid_value', 'source.affinity.0.mode']]);
    expect(issues[0]![2]).toContain('there is no `filter` mode');
    expect(issues[0]![2]).toContain('Narrowing what a search reads is the search scope');
    expect(issues[0]![2]).toContain('who may read a record is sharing');
    // Any other mode names the two.
    expect(issuesOf(withAffinity([{ ...NEAREST, mode: 'decay' }]))[0]![2]).toMatch(/is `boost` or `nearest`, got 'decay'/);
  });

  it('refuses a caller fact outside the closed list of two', () => {
    const issues = issuesOf(withAffinity([{ ...BOOST, caller: 'organization' }]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['invalid_value', 'source.affinity.0.caller']]);
    expect(issues[0]![2]).toContain("names 'organization', which is not a fact the platform resolves");
  });

  it('refuses places missing on a boost and present on a nearest, each naming the fix', () => {
    const { places: _p, ...bare } = BOOST;
    const missing = issuesOf(withAffinity([bare]));
    expect(missing.map(([code, path]) => [code, path])).toEqual([['custom', 'source.affinity.0.places']]);
    expect(missing[0]![2]).toContain('A `boost` entry of `knowledge_source.source.affinity` takes `places`');
    const extra = issuesOf(withAffinity([{ ...NEAREST, places: 2 }]));
    expect(extra.map(([code, path]) => [code, path])).toEqual([['custom', 'source.affinity.0.places']]);
    expect(extra[0]![2]).toContain('A `nearest` entry of `knowledge_source.source.affinity` takes no `places`');
  });

  it('refuses nearest with a caller other than business_unit', () => {
    const issues = issuesOf(withAffinity([{ ...NEAREST, field: 'owner', caller: 'user' }]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.affinity.0.caller']]);
    expect(issues[0]![2]).toContain("its `caller` is 'business_unit', not 'user'");
  });

  it('refuses a second nearest, naming both entries', () => {
    const issues = issuesOf(withAffinity([NEAREST, BOOST, NEAREST]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.affinity.2.mode']]);
    expect(issues[0]![2]).toContain('declares a second `nearest` entry (entries 0 and 2)');
  });

  it('refuses a field that metadataFields does not list, naming the field and the fix', () => {
    const issues = issuesOf(withAffinity([{ ...NEAREST, field: 'department' }]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.affinity.0.field']]);
    expect(issues[0]![2]).toMatch(/^`knowledge_source\.source\.affinity\[0\]\.field` names 'department', which is not one of `source\.metadataFields`/);
    expect(issues[0]![2]).toContain("Add 'department' to `metadataFields`");
  });

  it('refuses an unknown key on an entry, never drops it', () => {
    const issues = issuesOf(withAffinity([{ ...BOOST, weight: 0.5 }]));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['unrecognized_keys', 'source.affinity.0']]);
  });
});

describe('KnowledgeSourceSchema — `source.retrieval`, how a source is searched (ADR-0161, the dated note of 2026-11-30 under K8)', () => {
  const withRetrieval = (retrieval: unknown): unknown => ({ ...SOURCE, source: { ...SOURCE.source, retrieval } });

  it('positive control: each of the three modes parses and is kept as written; absent stays absent', () => {
    expect(KNOWLEDGE_RETRIEVAL_MODES).toEqual(['vector', 'keyword', 'hybrid']);
    for (const mode of KNOWLEDGE_RETRIEVAL_MODES) {
      const r = KnowledgeSourceSchema.safeParse(withRetrieval({ mode }));
      expect(r.success, mode).toBe(true);
      if (r.success) expect(r.data.source.retrieval).toEqual({ mode });
    }
    expect('retrieval' in KnowledgeSourceSchema.parse(SOURCE).source).toBe(false);
  });

  it('accepts `retrieval: {}`, which declares nothing and adds no default', () => {
    const r = KnowledgeSourceSchema.safeParse(withRetrieval({}));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.source.retrieval).toEqual({});
  });

  it('refuses a mode outside the three, naming the three', () => {
    const issues = issuesOf(withRetrieval({ mode: 'semantic' }));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['invalid_value', 'source.retrieval.mode']]);
    expect(issues[0]![2]).toMatch(/^`knowledge_source.source.retrieval.mode` is 'vector', 'keyword' or 'hybrid', got 'semantic'/);
  });

  it('refuses an unknown key under `retrieval` — `vectorWeight` included, which this version does not carry — never drops it', () => {
    for (const key of ['vectorWeight', 'keywordWeight', 'fusion']) {
      const issues = issuesOf(withRetrieval({ mode: 'hybrid', [key]: 0.5 }));
      expect(issues.map(([code, path]) => [code, path]), key).toEqual([['unrecognized_keys', 'source.retrieval']]);
    }
  });

  it('is published by the type\'s JSON Schema, so a document validated against it is not refused a release later', () => {
    const json = z.toJSONSchema(KnowledgeSourceSchema, { io: 'input', unrepresentable: 'any' }) as unknown as {
      properties: { source: { properties: Record<string, { properties?: Record<string, { enum?: unknown[] }>; additionalProperties?: unknown }> } };
    };
    const retrieval = json.properties.source.properties.retrieval;
    expect(retrieval?.properties?.mode?.enum).toEqual(['vector', 'keyword', 'hybrid']);
    expect(retrieval?.additionalProperties).toBe(false);
  });
});

describe('KnowledgeSourceSchema — `source.expand.window`, the neighbouring passages a hit brings (ADR-0161, the dated note of 2026-11-29)', () => {
  const withExpand = (expand: unknown, split?: unknown): unknown =>
    ({ ...SOURCE, source: { ...SOURCE.source, expand, ...(split === undefined ? {} : { split }) } });

  it('positive control: a window parses under the default, recursive and markdown splits and is kept as written; absent stays absent', () => {
    for (const split of [undefined, { strategy: 'recursive' }, { strategy: 'markdown', maxChars: 600 }]) {
      const r = KnowledgeSourceSchema.safeParse(withExpand({ window: 2 }, split));
      expect(r.success, JSON.stringify(split)).toBe(true);
      if (r.success) expect(r.data.source.expand).toEqual({ window: 2 });
    }
    expect('expand' in KnowledgeSourceSchema.parse(SOURCE).source).toBe(false);
    // `expand: {}` declares nothing and adds no default.
    expect(KnowledgeSourceSchema.parse(withExpand({})).source.expand).toEqual({});
  });

  it('states the bound on the key: 9, so a hit with its neighbours stays within the 20 passages the refill cap reads for it', () => {
    expect(KNOWLEDGE_EXPAND_MAX_WINDOW).toBe(9);
    expect(1 + 2 * KNOWLEDGE_EXPAND_MAX_WINDOW).toBeLessThanOrEqual(20);
    expect(KnowledgeSourceSchema.safeParse(withExpand({ window: 9 })).success).toBe(true);
    const issues = issuesOf(withExpand({ window: 10 }));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['too_big', 'source.expand.window']]);
    expect(issues[0]![2]).toMatch(/^`window` is at most 9/);
  });

  it('refuses a window that is not a positive whole number', () => {
    for (const window of [0, -1, 1.5, '2']) {
      const issues = issuesOf(withExpand({ window }));
      expect(issues.map(([, path]) => path), `window: ${String(window)}`).toEqual(['source.expand.window']);
      expect(issues[0]![2]).toContain('`window` is a whole number from 1 to 9');
    }
  });

  it('refuses a window on a `whole` split, naming the fix; the same window without it parses (control)', () => {
    const issues = issuesOf(withExpand({ window: 1 }, { strategy: 'whole' }));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.expand.window']]);
    expect(issues[0]![2]).toMatch(/^`knowledge_source\.source\.expand\.window` brings the passages beside a hit's passage, and this source's split is `whole`/);
    expect(issues[0]![2]).toContain("Choose split strategy 'recursive' or 'markdown'");
    // A `whole` split with an empty `expand` declares no window: nothing to refuse.
    expect(KnowledgeSourceSchema.safeParse(withExpand({}, { strategy: 'whole' })).success).toBe(true);
  });

  it('refuses an unknown key under `expand` — never drops it', () => {
    for (const key of ['siblingsBy', 'related']) {
      const issues = issuesOf(withExpand({ window: 1, [key]: ['policy'] }));
      expect(issues.map(([code, path]) => [code, path]), key).toEqual([['unrecognized_keys', 'source.expand']]);
    }
  });

  it('is published by the type\'s JSON Schema with its bound', () => {
    const json = z.toJSONSchema(KnowledgeSourceSchema, { io: 'input', unrepresentable: 'any' }) as unknown as {
      properties: { source: { properties: Record<string, { properties?: Record<string, { minimum?: number; maximum?: number }>; additionalProperties?: unknown }> } };
    };
    const expand = json.properties.source.properties.expand;
    expect(expand?.properties?.window).toMatchObject({ minimum: 1, maximum: 9 });
    expect(expand?.additionalProperties).toBe(false);
  });
});

describe('KnowledgeSourceSchema — `source.expand.follow`, the record each listed lookup points at (ADR-0161, the dated note of 2026-11-29)', () => {
  const withFollow = (follow: unknown, metadataFields?: unknown, expandRest: Record<string, unknown> = {}): unknown => ({
    ...SOURCE,
    source: {
      ...SOURCE.source,
      ...(metadataFields === undefined ? {} : { metadataFields }),
      expand: { ...expandRest, follow },
    },
  });

  it('positive control: members listed in `metadataFields` parse and are kept as written, beside `window`', () => {
    const r = KnowledgeSourceSchema.safeParse(withFollow(['account', 'owner_unit'], ['status', 'account', 'owner_unit'], { window: 1 }));
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.source.expand).toEqual({ window: 1, follow: ['account', 'owner_unit'] });
    // An empty list declares nothing, as `expand: {}` does.
    expect(KnowledgeSourceSchema.safeParse(withFollow([])).success).toBe(true);
  });

  it('states the bound a `multiple` lookup brings on the key: 10 records', () => {
    expect(KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS).toBe(10);
    const json = z.toJSONSchema(KnowledgeSourceSchema, { io: 'input', unrepresentable: 'any' }) as unknown as {
      properties: { source: { properties: Record<string, { properties?: Record<string, { description?: string }> }> } };
    };
    expect(json.properties.source.properties.expand?.properties?.follow?.description).toMatch(/first 10$/);
  });

  it('refuses a member not listed in `metadataFields`, naming the list and the fix', () => {
    const issues = issuesOf(withFollow(['account'], ['status']));
    expect(issues.map(([code, path]) => [code, path])).toEqual([['custom', 'source.expand.follow.0']]);
    expect(issues[0]![2]).toMatch(/^`knowledge_source\.source\.expand\.follow\[0\]` names 'account', which is not one of `source\.metadataFields` \('status'\)/);
    expect(issues[0]![2]).toContain("Add 'account' to `metadataFields`");
    // With no list at all.
    expect(issuesOf(withFollow(['account']))[0]![2]).toContain('(the list is empty)');
  });

  it('refuses a member named twice, and an empty member', () => {
    const twice = issuesOf(withFollow(['account', 'account'], ['account']));
    expect(twice.map(([code, path]) => [code, path])).toEqual([['custom', 'source.expand.follow.1']]);
    expect(twice[0]![2]).toMatch(/names 'account' twice \(members 0 and 1\)/);
    const empty = issuesOf(withFollow([''], ['account']));
    expect(empty.map(([code, path]) => [code, path])).toEqual([['too_small', 'source.expand.follow.0']]);
  });

  it('refuses a `follow` that is not a list of names', () => {
    for (const follow of ['account', [1], { account: true }]) {
      const issues = issuesOf(withFollow(follow, ['account']));
      expect(issues.every(([, path]) => path.startsWith('source.expand.follow')), JSON.stringify(follow)).toBe(true);
    }
  });
});
