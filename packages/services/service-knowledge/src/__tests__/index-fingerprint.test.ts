// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// The index fingerprint and the recipe hash (ADR-0161 K7, rule 6): computed
// over values, in a fixed order, the same on every machine. The two hex
// digests below are the pin: a change to what either hash covers or how it
// serializes turns this file red, and then bumps INDEX_FINGERPRINT_VERSION or
// RECIPE_HASH_VERSION in the same change — every stored index then reads as
// built under another hash, never as matching one it was not built under.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeSource, KnowledgeSplitStrategy } from '@objectstack/spec/ai';
import {
  ASSEMBLY_RULE_VERSION,
  INDEX_FINGERPRINT_VERSION,
  RECIPE_HASH_VERSION,
  computeIndexFingerprint,
  computeRecipeHash,
} from '../knowledge-index-fingerprint.js';
import * as splitBarrel from '../split/index.js';
import { SPLIT_ALGORITHM_VERSION_BY_STRATEGY, resolveSplit } from '../split/index.js';
import * as packageEntry from '../index.js';

const source = (extra: Record<string, unknown> = {}): KnowledgeSource =>
  ({
    name: 'kb_articles',
    label: 'Articles',
    adapter: 'pgvector',
    source: { kind: 'object', object: 'article', content: ['title', 'body'], metadataFields: ['status'], ...extra },
  }) as KnowledgeSource;

const embedding = { model: 'text-embedding-3-large', dimensions: 3072, maxInputTokens: 8191 };
const splitFor = (strategy: KnowledgeSplitStrategy) =>
  resolveSplit({ split: { strategy, maxChars: 600 }, maxInputTokens: 8191 });
const split = splitFor('markdown');

/**
 * The fingerprint of `source()` under `embedding`, per resolved strategy.
 * `whole`, `recursive` and no split stand as they did under one global split
 * version; `markdown` is at its version 3 (a heading with no body is a
 * passage of its own, a section that fits the bounds is one passage
 * whatever `minChars` is, and a run of `#` closes a heading only after a
 * space or tab, so `## C \#` and `# C#` keep their last `#`),
 * and {@link MARKDOWN_V2} and {@link MARKDOWN_V1} are the values it moved from.
 */
const PINNED = {
  whole: 'fp1:02171c5bcf94ff5d951de321a1a7206b059e684e094d329c9674309d7e472ce3',
  recursive: 'fp1:b332d9c5571459584c100a5c78b1dcbe529b6dc8259c74314929dc03e462e0e9',
  markdown: 'fp1:357c946e27cff709850c0c80a5d6aac8ca8ab59557fb4954c35e082a92ca38e0',
  /** No split: an adapter that does not take chunks. */
  none: 'fp1:095e4f30dfe05572ba8e0a9d4ffdb81f9c22d49e01bb48f1aa42721304646939',
} as const;

/** The `markdown` fingerprint at split version 1: every index built under it is rebuilt once. */
const MARKDOWN_V1 = 'fp1:1455ed0d278a0e58b26ccc2d423298c29d65162125032d76453847fbbc9b58ed';

/** The `markdown` fingerprint at split version 2: every index built under it is rebuilt once. */
const MARKDOWN_V2 = 'fp1:08c130e59628942ccc73bee1ac654a37fb09b6368e3807467998bb2cf0ac9727';

describe('index fingerprint (ADR-0161 K7)', () => {
  it('is pinned for a fixed input', () => {
    expect([INDEX_FINGERPRINT_VERSION, ASSEMBLY_RULE_VERSION]).toEqual(['fp1', 1]);
    expect(SPLIT_ALGORITHM_VERSION_BY_STRATEGY).toEqual({ whole: 1, recursive: 1, markdown: 3 });
    expect(Object.isFrozen(SPLIT_ALGORITHM_VERSION_BY_STRATEGY)).toBe(true);
    expect(computeIndexFingerprint({ source: source(), embedding, split })).toBe(
      computeIndexFingerprint({ source: source(), embedding: { ...embedding }, split: { ...split } }),
    );
    expect(computeIndexFingerprint({ source: source(), embedding, split })).toMatchInlineSnapshot(`"fp1:357c946e27cff709850c0c80a5d6aac8ca8ab59557fb4954c35e082a92ca38e0"`);
  });

  // The one global split version is retired, at once and with no alias: the
  // per-strategy table above is the only split version the fingerprint reads,
  // so neither the split barrel nor the package entry publishes another.
  it('publishes no global split version beside the per-strategy table', () => {
    expect(splitBarrel).not.toHaveProperty('SPLIT_ALGORITHM_VERSION');
    expect(packageEntry).not.toHaveProperty('SPLIT_ALGORITHM_VERSION');
    expect(packageEntry).toHaveProperty('INDEX_FINGERPRINT_VERSION', 'fp1');
  });

  // The values the fingerprint had while one global split version was read:
  // the per-strategy table starts every strategy at that version, so no
  // stored index reads as built under another fingerprint when it lands.
  // `markdown`'s own bumps to 2 and to 3 move its value alone.
  it('is unchanged for every strategy, and for an adapter that does not take chunks, by the per-strategy version', () => {
    expect(computeIndexFingerprint({ source: source(), embedding, split: splitFor('whole') })).toBe(PINNED.whole);
    expect(computeIndexFingerprint({ source: source(), embedding, split: splitFor('recursive') })).toBe(PINNED.recursive);
    expect(computeIndexFingerprint({ source: source(), embedding, split: splitFor('markdown') })).toBe(PINNED.markdown);
    expect(PINNED.markdown).not.toBe(MARKDOWN_V1);
    expect(PINNED.markdown).not.toBe(MARKDOWN_V2);
    expect(computeIndexFingerprint({ source: source(), embedding })).toBe(PINNED.none);
  });

  it('changes with each of its five components', () => {
    const base = computeIndexFingerprint({ source: source(), embedding, split });
    const variants = [
      computeIndexFingerprint({ source: source(), embedding: { ...embedding, model: 'bge-m3' }, split }),
      computeIndexFingerprint({ source: source(), embedding: { ...embedding, variant: 'passage-prefix' }, split }),
      computeIndexFingerprint({ source: source(), embedding: { ...embedding, dimensions: 1024 }, split }),
      computeIndexFingerprint({ source: source(), embedding, split: { ...split, maxChars: 400 } }),
      computeIndexFingerprint({ source: source(), embedding, split: { ...split, strategy: 'recursive' } }),
      computeIndexFingerprint({ source: source(), embedding }),
      computeIndexFingerprint({ source: source({ content: ['body', 'title'] }), embedding, split }),
      computeIndexFingerprint({ source: source({ object: 'faq' }), embedding, split }),
    ];
    for (const v of variants) expect(v).not.toBe(base);
    expect(new Set(variants).size).toBe(variants.length);
  });

  it('does not change with what only the recipe hash reads, nor with the maxInputTokens report itself', () => {
    const base = computeIndexFingerprint({ source: source(), embedding, split });
    expect(computeIndexFingerprint({ source: source({ where: { status: 'published' }, metadataFields: [] }), embedding, split })).toBe(base);
    // The limit reaches the fingerprint through the resolved split only.
    expect(computeIndexFingerprint({ source: source(), embedding: { ...embedding, maxInputTokens: 1 }, split })).toBe(base);
  });
});

// A change to one strategy's passages bumps that strategy's version only, and
// so rebuilds only the sources that resolve to it. The bump is made in a
// fresh copy of the fingerprint module, over a split module whose table has
// `markdown` one version on; the module under test stays as it ships.
describe('split algorithm version per strategy (ADR-0161 K7)', () => {
  afterEach(() => {
    vi.doUnmock('../split/index.js');
    vi.resetModules();
  });

  it('with only the markdown version bumped, a whole and a recursive source keep their fingerprint and a markdown source gets another', async () => {
    vi.resetModules();
    vi.doMock('../split/index.js', async (importOriginal) => {
      const actual = await importOriginal<typeof import('../split/index.js')>();
      const versions = actual.SPLIT_ALGORITHM_VERSION_BY_STRATEGY;
      return {
        ...actual,
        SPLIT_ALGORITHM_VERSION_BY_STRATEGY: Object.freeze({ ...versions, markdown: versions.markdown + 1 }),
      };
    });
    const bumped = await import('../knowledge-index-fingerprint.js');
    const fp = (strategy: KnowledgeSplitStrategy) =>
      bumped.computeIndexFingerprint({ source: source(), embedding, split: splitFor(strategy) });

    expect(fp('whole')).toBe(PINNED.whole);
    expect(fp('recursive')).toBe(PINNED.recursive);
    expect(fp('markdown')).not.toBe(PINNED.markdown);
    expect(fp('markdown')).not.toBe(MARKDOWN_V1);
    expect(fp('markdown')).not.toBe(MARKDOWN_V2);
    expect(fp('markdown')).toMatch(/^fp1:[0-9a-f]{64}$/);
    expect(bumped.computeIndexFingerprint({ source: source(), embedding })).toBe(PINNED.none);
  });
});

describe('recipe hash (ADR-0161 K7)', () => {
  const schema = {
    name: 'article',
    fields: {
      title: { type: 'text' },
      body: { type: 'textarea' },
      status: { type: 'select' },
      api_token: { type: 'password' },
      internal_note: { type: 'text', internal: true },
    },
  };

  it('is pinned for a fixed input', () => {
    expect(RECIPE_HASH_VERSION).toBe('rh1');
    expect(computeRecipeHash({ source: source({ where: { status: 'published' } }), schema })).toMatchInlineSnapshot(`"rh1:5def4262d86bc8f5a6e138e3139f369eb9c239f816ad974331cd195ddccf5326"`);
  });

  it('changes with where, metadataFields, the title field and the fields an index may not carry', () => {
    const base = computeRecipeHash({ source: source(), schema });
    expect(computeRecipeHash({ source: source({ where: { status: 'published' } }), schema })).not.toBe(base);
    expect(computeRecipeHash({ source: source({ metadataFields: [] }), schema })).not.toBe(base);
    expect(computeRecipeHash({ source: source(), schema: { ...schema, nameField: 'status' } })).not.toBe(base);
    const { internal_note: _dropped, ...rest } = schema.fields;
    expect(computeRecipeHash({ source: source(), schema: { ...schema, fields: { ...rest, internal_note: { type: 'text' } } } })).not.toBe(base);
  });

  it('does not change with the content list, which is the fingerprint\'s', () => {
    expect(computeRecipeHash({ source: source({ content: ['body'] }), schema })).toBe(computeRecipeHash({ source: source(), schema }));
  });
});

// `source.retrieval` is read on every search and by no build (ADR-0161, the
// dated note of 2026-11-30 under K8): neither hash moves with it, so changing a
// source's retrieval mode rebuilds nothing.
describe('retrieval mode (ADR-0161, the dated note of 2026-11-30 under K8)', () => {
  it('changes neither the index fingerprint nor the recipe hash', () => {
    const fingerprint = computeIndexFingerprint({ source: source(), embedding, split });
    const recipe = computeRecipeHash({ source: source() });
    for (const retrieval of [{}, { mode: 'vector' }, { mode: 'keyword' }, { mode: 'hybrid' }]) {
      expect(computeIndexFingerprint({ source: source({ retrieval }), embedding, split })).toBe(fingerprint);
      expect(computeRecipeHash({ source: source({ retrieval }) })).toBe(recipe);
    }
  });
});
