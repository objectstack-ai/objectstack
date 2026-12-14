// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { lazySchema } from '../shared/lazy-schema';
import { enumWithRetiredValues, retiredKey } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';

/**
 * Knowledge Source — the governed metadata type `knowledge_source`
 * (ADR-0161 K4): what the knowledge service indexes, from which object, and
 * through which adapter.
 *
 * One schema for every door (ADR-0005, ADR-0161 K4 point 3): a
 * `*.knowledge-source.ts` file in a package, a save through Studio or MCP,
 * and a registration in code all parse with {@link KnowledgeSourceSchema}.
 *
 * See `content/docs/protocol/knowledge.mdx` for the design.
 */

/** What silently happened to an undeclared key before the shapes below were closed. */
const DROPPED_BEFORE_19 =
  'Before @objectstack/spec 19 the parse dropped a key this shape does not declare, so it changed nothing.';

/** The sentence every tombstone below ends with (`shared/retired-key-migrate-sentence.test.ts` pins its shape). */
const MIGRATE_18 =
  'Run `os migrate meta --from 18` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * What the author of a registration in code does, said in every prescription
 * below that names the command. Every source written against 18 is such a
 * registration: no stack could hold `knowledgeSources` before this type, and
 * `os migrate meta` replays its conversions over a stack's collections, never
 * over a plugin's options or a `registerSource` call. It stands before the
 * `os migrate meta` sentence, which stays the last one of its prescription.
 */
const CODE_DOOR_18 =
  'A source registered in code (`KnowledgeServicePlugin({ sources })`, `registerSource`) is in no stack collection, '
  + 'so `os migrate meta` lists no edit for it: make this edit in the registration itself. ';

/**
 * The prescription for `source.kind: 'file'` and `'http'`, and for the four
 * keys those two arms carried (ADR-0161 K4, point 1): the arms had no reader.
 */
const NON_OBJECT_ARM_RETIRED =
  'The `file` and `http` shapes of `knowledge_source.source` were removed in @objectstack/spec 19.0.0 (ADR-0161 K4) — '
  + 'nothing read `prefix`, `mimeTypes`, `urls` or `userAgent`: such a source was never ingested by the platform, '
  + 'and its hits skipped the permission re-read. A knowledge source indexes the records of one object: write '
  + '`source: { kind: \'object\', object, content }`. A corpus that lives outside the platform has no form in this '
  + 'version; it returns as a designed arm with the adapter that parses it. '
  + 'This edit left `os migrate meta` with no rewrite: the two shapes have no mapping, so the source is rewritten by hand.';

/** Refresh strategies for a knowledge source. */
export const KnowledgeRefreshPolicySchema = lazySchema(() => strictObject(
  { surface: 'this refresh policy', history: DROPPED_BEFORE_19 },
  {
    /**
     * Keep the index in step with record events (insert, update, delete) and
     * guard hard deletes. `false` hands the index to an external indexer:
     * the service neither syncs nor builds the source.
     */
    onRecordChange: z.boolean().default(true).optional()
      .describe('Sync the index from record events (default true); false leaves the index to an external indexer'),
    /**
     * [ADR-0161 K6] Retired: the slot was parsed and reached no engine.
     */
    cron: retiredKey(
      '`knowledge_source.refresh.cron` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6) — '
      + 'it was parsed and reached no engine: nothing ever scheduled a reindex from it. Delete the key. '
      + 'To rebuild on a schedule, call `reindexSource` from a flow or a job; keeping the index correct between '
      + 'events is the service\'s reconcile pass. '
      + CODE_DOOR_18
      + MIGRATE_18,
    ),
  },
));

/** The split strategies of the knowledge service's splitter (ADR-0161 K8, item 10). */
export const KnowledgeSplitStrategySchema = lazySchema(() => z.enum(['whole', 'recursive', 'markdown']));

/**
 * How the knowledge service cuts this source's documents into passages
 * (ADR-0161 K8, item 10). Read by the service's splitter, which hands the
 * passages to an adapter that declares `capabilities.chunks`; an adapter
 * that does not declare it receives whole documents and this key does not
 * apply to it.
 *
 * - `whole` — one passage per document. A document whose token estimate is
 *   over the embedder's input budget is removed from the index and reported,
 *   never truncated.
 * - `recursive` — cut at blank lines, then line breaks, then sentence ends
 *   (`。？！`, and `. ? !` only before whitespace or the end of the text), then
 *   semicolons, then characters, never inside a Markdown table or list item
 *   while it fits; adjacent short pieces are merged up to `minChars`.
 * - `markdown` — one section per heading; each passage carries its heading
 *   path, which counts toward its length and is embedded with it. A section
 *   that fits — its text together with the heading path it is given (the
 *   whole path, or the innermost heading when the whole path is too long),
 *   within the effective `maxChars` — is one passage, whatever `minChars` is;
 *   a section that does not fit is cut as `recursive` cuts. The text before the first heading,
 *   and a heading's text before its first sub-heading, are sections too.
 *
 * The effective `maxChars` is the smaller of this value (or the settings
 * page's `knowledge.chunk_target`, or 800) and what fits in 80% of the
 * embedder's input limit by the shared token estimate.
 */
export const KnowledgeSplitSchema = lazySchema(() => strictObject(
  { surface: 'this split', history: DROPPED_BEFORE_19 },
  {
    /** Which splitter strategy cuts the documents. */
    strategy: KnowledgeSplitStrategySchema.describe('Split strategy: whole, recursive or markdown'),
    /**
     * Longest passage, in characters. Wins over the settings page's
     * `knowledge.chunk_target`; the embedder's input limit can lower it.
     * Not read by `whole`.
     */
    maxChars: z.number().int().positive().optional()
      .describe('Longest passage in characters; wins over the settings default, the embedder limit can lower it'),
    /**
     * Adjacent pieces shorter than this are merged, up to this length
     * (`recursive`, and `markdown` within a section that does not fit; a
     * `markdown` section that fits is one passage whatever this is). A value
     * above the effective `maxChars` reads as `maxChars`. @default 200
     */
    minChars: z.number().int().nonnegative().optional()
      .describe('Adjacent pieces shorter than this are merged up to it (default 200); under markdown, only in a section that does not fit, since a section that fits is one passage; a value above the effective maxChars reads as maxChars'),
  },
));

/**
 * The retrieval modes a knowledge source may declare (ADR-0161, the dated note
 * of 2026-11-30 under K8; ruling 7270218011 on #38692):
 *
 * - `vector`: only the vector leg runs, ranking passages by meaning.
 * - `keyword`: only the keyword leg runs, ranking passages by the words they
 *   hold. The embedder is not called and no query vector is made; passages of
 *   equal keyword score are ranked by passage id, so the answer is
 *   deterministic, and a question with no words to match answers nothing. It
 *   suits exact lookups: a document number, a clause number, a name.
 * - `hybrid`: both legs run, merged by the store's fusion.
 *
 * Which modes a store runs is the store's report (`AdapterCapabilities.retrieval`),
 * never configuration. A source that declares a mode its store does not run is
 * refused by the knowledge service, never silently searched another way.
 */
export const KNOWLEDGE_RETRIEVAL_MODES = ['vector', 'keyword', 'hybrid'] as const;

/** One of {@link KNOWLEDGE_RETRIEVAL_MODES}. */
export const KnowledgeRetrievalModeSchema = lazySchema(() => z.enum(KNOWLEDGE_RETRIEVAL_MODES, {
  error: (issue) => (typeof issue.input === 'string'
    ? `\`knowledge_source.source.retrieval.mode\` is 'vector', 'keyword' or 'hybrid', got '${issue.input}'. `
      + 'Write `mode: \'vector\'` to rank by meaning alone, `mode: \'keyword\'` to rank by the words a passage holds '
      + '(no embedding call), or `mode: \'hybrid\'` for both; leave `mode` out for the store\'s default.'
    : undefined),
}));

/**
 * How a source is searched (ADR-0161, the dated note of 2026-11-30 under K8):
 * which legs the store runs. A declaration of the source, read on every search
 * and never by a build, so it enters neither the index fingerprint nor the
 * recipe hash: changing it rebuilds nothing. `retrieval: {}` declares nothing
 * and reads as the key left out.
 */
export const KnowledgeRetrievalSchema = lazySchema(() => strictObject(
  {
    surface: 'this source\'s `retrieval`',
    history: 'This shape is strict from birth — `retrieval` had no earlier spelling, so an unknown key here was never accepted.',
  },
  {
    /**
     * Which legs run: `vector`, `keyword` or `hybrid`
     * ({@link KNOWLEDGE_RETRIEVAL_MODES}). Omitted: the store's default
     * (`AdapterCapabilities.retrieval.default`; `hybrid` on turso and
     * pgvector), today's behaviour. The knowledge service refuses a source
     * whose store does not list the mode: at save, at registration when its
     * store already resolves, once after boot, and on every search (the source
     * is listed as refused). A store that reports no modes takes only a source
     * that leaves the key out.
     */
    mode: KnowledgeRetrievalModeSchema.optional()
      .describe('Which legs a search runs: vector, keyword or hybrid; omitted means the store\'s default'),
  },
));

/**
 * `source.documentBy` must be one of `source.metadataFields`: a record-level
 * search groups each hit by the value the index stores beside its passage,
 * and the index stores only the listed fields. A cross-key rule, so a
 * refinement: the published JSON Schema cannot state it, and the parse does.
 */
function refuseDocumentByOutsideMetadataFields(
  value: { documentBy?: string; metadataFields?: string[] },
  ctx: z.RefinementCtx,
): void {
  const { documentBy } = value;
  if (documentBy === undefined) return;
  const listed = value.metadataFields ?? [];
  if (listed.includes(documentBy)) return;
  ctx.addIssue({
    code: 'custom',
    path: ['documentBy'],
    message:
      `\`knowledge_source.source.documentBy\` names '${documentBy}', which is not one of \`source.metadataFields\` `
      + `(${listed.length === 0 ? 'the list is empty' : listed.map((f) => `'${f}'`).join(', ')}): a record-level search `
      + 'groups each hit by the value the index stores beside its passage, and the index stores only the listed fields, '
      + `so no hit would carry the parent. Add '${documentBy}' to \`metadataFields\` (the field that links each record `
      + 'to its parent record, a lookup or master_detail), or name a field listed there, or remove `documentBy`.',
  });
}

/**
 * The most units one `boost` entry of `source.affinity` lets a matching hit
 * pass ({@link KnowledgeAffinityEntrySchema}`.places`). It equals the largest
 * `topK` of the `search_knowledge` tool, so one entry lifts a match by at most
 * the longest answer that tool gives (at its default `topK` of 5, twenty
 * places are four answers' worth).
 *
 * The bound is one entry's, not a source's: entries add, so a hit that
 * matches several `boost` entries (two on one field included) passes the sum
 * of their `places`, which may exceed it. To put the caller's own business
 * unit first whatever the number of places, write a `nearest` entry: it takes
 * `caller: 'business_unit'` only, so a match on the caller's user is lifted
 * by `boost` alone.
 */
export const KNOWLEDGE_AFFINITY_MAX_PLACES = 20;

/** The prescription for `mode: 'filter'` (ADR-0161, the dated note of 2026-11-29 under K1). */
const AFFINITY_NO_FILTER =
  '`knowledge_source.source.affinity[].mode` is `boost` or `nearest`: there is no `filter` mode, because an '
  + 'affinity entry only re-orders the hits a caller may already read. Narrowing what a search reads is the search '
  + 'scope (the `scope` of a search), and who may read a record is sharing. Write `mode: \'boost\'` with `places` to '
  + 'lift the matching hits, or `mode: \'nearest\'` to put the caller\'s own business unit first.';

/** The facts about the caller an affinity entry may read: a closed list (ADR-0161, the dated note of 2026-11-29). */
export const KnowledgeAffinityCallerSchema = lazySchema(() => z.enum(['user', 'business_unit'], {
  error: (issue) => (typeof issue.input === 'string'
    ? `\`knowledge_source.source.affinity[].caller\` names '${issue.input}', which is not a fact the platform resolves `
      + 'about the caller. Write `caller: \'user\'` (the caller\'s user id, for a field that points at sys_user) or '
      + '`caller: \'business_unit\'` (the caller\'s primary business unit, then each parent up to the root, for a field '
      + 'that points at sys_business_unit).'
    : undefined),
}));

/** How an affinity entry re-orders: `boost` lifts a match by `places`, `nearest` tiers by the unit chain. */
export const KnowledgeAffinityModeSchema = lazySchema(() => z.enum(['boost', 'nearest'], {
  error: (issue) => (issue.input === 'filter'
    ? AFFINITY_NO_FILTER
    : typeof issue.input === 'string'
      ? `\`knowledge_source.source.affinity[].mode\` is \`boost\` or \`nearest\`, got '${issue.input}'. `
        + 'Write `mode: \'boost\'` with `places`, or `mode: \'nearest\'`.'
      : undefined),
}));

/**
 * `places` is a `boost` entry's and only a `boost` entry's, and `nearest`
 * reads the business-unit chain, so it takes `caller: 'business_unit'`.
 */
function refuseAffinityEntryShape(
  value: { mode?: string; caller?: string; places?: number },
  ctx: z.RefinementCtx,
): void {
  if (value.mode === 'boost' && value.places === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['places'],
      message:
        'A `boost` entry of `knowledge_source.source.affinity` takes `places`: how many hits that match nothing a '
        + `matching hit may pass. Write a whole number from 1 to ${KNOWLEDGE_AFFINITY_MAX_PLACES}, for example \`places: 3\`.`,
    });
  }
  if (value.mode === 'nearest' && value.places !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['places'],
      message:
        'A `nearest` entry of `knowledge_source.source.affinity` takes no `places`: it puts the hits of the caller\'s own '
        + 'business unit first, then those of each parent unit in order, then every other hit. Remove `places`, or write '
        + '`mode: \'boost\'` to lift matching hits by a number of places.',
    });
  }
  if (value.mode === 'nearest' && value.caller !== undefined && value.caller !== 'business_unit') {
    ctx.addIssue({
      code: 'custom',
      path: ['caller'],
      message:
        `A \`nearest\` entry of \`knowledge_source.source.affinity\` reads the caller's business-unit chain, so its \`caller\` is `
        + `'business_unit', not '${value.caller}'. Write \`caller: 'business_unit'\` on a field that points at sys_business_unit, `
        + 'or write `mode: \'boost\'` with `places` to lift the hits that match the caller\'s user.',
    });
  }
}

/**
 * One entry of `source.affinity` (ADR-0161, the dated note of 2026-11-29 under
 * K1): which field of the indexed object is compared with which fact about
 * the caller, and how a match re-orders the hits.
 */
export const KnowledgeAffinityEntrySchema = lazySchema(() => strictObject(
  {
    surface: 'this affinity entry',
    history: 'This shape is strict from birth — `affinity` had no earlier spelling, so an unknown key here was never accepted.',
  },
  {
    /** A member of `source.metadataFields`: the entry reads the value the index stores beside each passage. */
    field: z.string().min(1).describe('A field listed in metadataFields, compared with the caller fact'),
    /**
     * The fact about the caller: `user` (their user id; `field` points at
     * `sys_user`) or `business_unit` (their primary business unit, then each
     * parent up to the root; `field` points at `sys_business_unit`).
     */
    caller: KnowledgeAffinityCallerSchema.describe('The caller fact compared: user or business_unit'),
    /** `boost` (lift a match by `places`) or `nearest` (tier by the unit chain; at most one per source). */
    mode: KnowledgeAffinityModeSchema.describe('boost lifts a match by places; nearest puts the caller\'s own unit first, then its parents'),
    /**
     * A `boost` entry's lift: a matching hit passes at most this many hits of
     * its tier that match nothing. A whole number from 1 to
     * {@link KNOWLEDGE_AFFINITY_MAX_PLACES} (20, the largest `topK` of
     * `search_knowledge`); the bound is this entry's, and a hit matching
     * several `boost` entries passes their sum. Refused on a `nearest` entry.
     */
    places: z.number({ error: () => `\`places\` is a whole number from 1 to ${KNOWLEDGE_AFFINITY_MAX_PLACES}.` })
      .int({ error: () => `\`places\` is a whole number from 1 to ${KNOWLEDGE_AFFINITY_MAX_PLACES}, for example \`places: 3\`.` })
      .min(1, { error: () => `\`places\` is a whole number from 1 to ${KNOWLEDGE_AFFINITY_MAX_PLACES}: a boost of no places lifts nothing. Write at least \`places: 1\`, or remove the entry.` })
      .max(KNOWLEDGE_AFFINITY_MAX_PLACES, {
        error: () => `\`places\` is at most ${KNOWLEDGE_AFFINITY_MAX_PLACES} on one entry, the largest \`topK\` of search_knowledge: `
          + 'at that number one entry lifts a match by the longest answer that tool gives. Write a smaller number; to put the '
          + 'caller\'s own business unit first, write a `nearest` entry instead.',
      })
      .optional()
      .describe(`boost only: how many non-matching hits a match may pass, 1 to ${KNOWLEDGE_AFFINITY_MAX_PLACES}`),
  },
).superRefine(refuseAffinityEntryShape));

/**
 * The cross-key rules of `source.affinity`: each `field` is one of
 * `source.metadataFields` (the entry reads the value the index stores beside
 * each passage, and the index stores only the listed fields), and a source
 * declares at most one `nearest`.
 */
function refuseAffinityOutsideMetadataFields(
  value: { affinity?: Array<{ field?: string; mode?: string }>; metadataFields?: string[] },
  ctx: z.RefinementCtx,
): void {
  const entries = value.affinity;
  if (entries === undefined) return;
  const listed = value.metadataFields ?? [];
  let nearest = -1;
  entries.forEach((entry, i) => {
    if (typeof entry?.field === 'string' && entry.field !== '' && !listed.includes(entry.field)) {
      ctx.addIssue({
        code: 'custom',
        path: ['affinity', i, 'field'],
        message:
          `\`knowledge_source.source.affinity[${i}].field\` names '${entry.field}', which is not one of \`source.metadataFields\` `
          + `(${listed.length === 0 ? 'the list is empty' : listed.map((f) => `'${f}'`).join(', ')}): an affinity entry `
          + 'compares the value the index stores beside each passage, and the index stores only the listed fields, so no '
          + `hit would ever match. Add '${entry.field}' to \`metadataFields\` (adding it rebuilds the index), or name a field listed there.`,
      });
    }
    if (entry?.mode !== 'nearest') return;
    if (nearest === -1) {
      nearest = i;
      return;
    }
    ctx.addIssue({
      code: 'custom',
      path: ['affinity', i, 'mode'],
      message:
        `\`knowledge_source.source.affinity\` declares a second \`nearest\` entry (entries ${nearest} and ${i}): a source `
        + 'orders its hits by at most one business-unit chain. Keep one `nearest` entry, and write the other as '
        + '`mode: \'boost\'` with `places`.',
    });
  });
}

/**
 * The most passages `source.expand.window` brings on each side of a hit's
 * passage ({@link KnowledgeExpandSchema}`.window`). The bound is the refill
 * cap of a search: a search reads at most `topK × 20` passages of a source
 * (the knowledge service's `SEARCH_REFILL_FACTOR`), twenty for each hit it
 * answers, and a hit with its neighbours is at most `1 + 2 × 9 = 19`
 * passages, so what one answered hit brings stays within what the search may
 * read for it.
 */
export const KNOWLEDGE_EXPAND_MAX_WINDOW = 9;

const WINDOW_RULE = `\`window\` is a whole number from 1 to ${KNOWLEDGE_EXPAND_MAX_WINDOW}`;

/**
 * The most records one `multiple` lookup of `source.expand.follow` brings for
 * one hit ({@link KnowledgeExpandSchema}`.follow`): the first ten ids the
 * field holds, in the order it holds them, each brought only when the caller
 * may read it. A hop brings a name, not content, so ten names keep one hit's
 * answer short; a record past the tenth is read with the record tools from
 * the hit's own record.
 */
export const KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS = 10;

/**
 * What a hit of this source brings with it (ADR-0161, the dated note of
 * 2026-11-29 under K1): `window`, its neighbouring passages in the same
 * document; `follow`, for each lookup it names, the record that lookup points
 * at. `expand: {}` declares nothing and reads as the key left out.
 */
export const KnowledgeExpandSchema = lazySchema(() => strictObject(
  {
    surface: 'this source\'s `expand`',
    history: 'This shape is strict from birth — `expand` had no earlier spelling, so an unknown key here was never accepted.',
  },
  {
    /**
     * The passages on each side of the hit's passage, in the same document,
     * that the hit brings with it, counted across headings. A whole number
     * from 1 to {@link KNOWLEDGE_EXPAND_MAX_WINDOW} (9: a hit with its
     * neighbours is at most 19 passages, within the 20 the search's refill cap
     * reads for each answered hit). They are not hits: they are not counted in
     * `topK` and not ordered, and a passage already answered, or already
     * brought by an earlier hit, is left out. Refused on a source whose split
     * is `whole`, where a document is one passage.
     */
    window: z.number({ error: () => `${WINDOW_RULE}.` })
      .int({ error: () => `${WINDOW_RULE}, for example \`window: 1\`.` })
      .min(1, { error: () => `${WINDOW_RULE}: a window of no passages brings nothing. Write at least \`window: 1\`, or remove \`expand\`.` })
      .max(KNOWLEDGE_EXPAND_MAX_WINDOW, {
        error: () => `\`window\` is at most ${KNOWLEDGE_EXPAND_MAX_WINDOW}: a hit with ${KNOWLEDGE_EXPAND_MAX_WINDOW} passages on `
          + `each side is ${2 * KNOWLEDGE_EXPAND_MAX_WINDOW + 1} passages, within the 20 a search may read for each hit it `
          + 'answers. Write a smaller number; to read a whole record, read it with the record tools.',
      })
      .optional()
      .describe(`Passages on each side of a hit, in the same document, that the hit brings with it, 1 to ${KNOWLEDGE_EXPAND_MAX_WINDOW}`),
    /**
     * Lookups to follow one hop: names of `lookup` or `master_detail` fields
     * of the indexed object, each also listed in `source.metadataFields`. For
     * each, a hit brings the record the field points at as `{ field, object,
     * id, title? }`, the title being that object's display field. The id is
     * read from the hit's record as it reads now, and the related record is
     * read as the caller, under every gate a read through the record tools
     * passes; nothing of it is stored in an index. A related record the
     * caller may not read, one that no longer exists and an empty lookup all
     * bring nothing, with no marker and no count. A `multiple` lookup brings
     * the first {@link KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS} records it names
     * (10). One hop only: the related record's own lookups are not followed.
     * Saving a source also refuses a member that is not a `lookup` or
     * `master_detail` field, or whose target the record tools serve to no
     * caller (a system object without `enable.aiReadable`).
     */
    follow: z.array(z.string().min(1, {
      message:
        '`knowledge_source.source.expand.follow` lists field names: an empty string names no field, so no record is '
        + 'followed for that member. Remove the member, or write the name of a lookup field listed in `metadataFields`, '
        + 'for example `follow: [\'account\']`.',
    }))
      .optional()
      .describe(`Lookup or master_detail fields listed in metadataFields: a hit brings the record each points at (object, id, display title), one hop; a multiple lookup brings its first ${KNOWLEDGE_EXPAND_MAX_FOLLOW_RECORDS}`),
  },
));

/**
 * `source.expand.window` on a `whole` split brings nothing: a document is one
 * passage, so it has no neighbours (ADR-0078).
 */
function refuseWindowOnWholeSplit(
  value: { split?: { strategy?: string }; expand?: { window?: number } },
  ctx: z.RefinementCtx,
): void {
  if (value.expand?.window === undefined || value.split?.strategy !== 'whole') return;
  ctx.addIssue({
    code: 'custom',
    path: ['expand', 'window'],
    message:
      '`knowledge_source.source.expand.window` brings the passages beside a hit\'s passage, and this source\'s split is '
      + '`whole`: each document is one passage, so a hit has no neighbours to bring. Choose split strategy '
      + '\'recursive\' or \'markdown\' (changing the split rebuilds the index), or remove `expand.window`.',
  });
}

/**
 * Each member of `source.expand.follow` is one of `source.metadataFields`
 * (the hop reads the id from the hit's record, and source admission holds
 * only the listed fields queryable by the caller), and names a field once.
 */
function refuseFollowOutsideMetadataFields(
  value: { metadataFields?: string[]; expand?: { follow?: string[] } },
  ctx: z.RefinementCtx,
): void {
  const follow = value.expand?.follow;
  if (follow === undefined) return;
  const listed = value.metadataFields ?? [];
  const seen = new Map<string, number>();
  follow.forEach((field, i) => {
    if (typeof field !== 'string' || field === '') return;
    const first = seen.get(field);
    if (first !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['expand', 'follow', i],
        message:
          `\`knowledge_source.source.expand.follow\` names '${field}' twice (members ${first} and ${i}): a hit brings the `
          + 'record a lookup points at once. Remove the second member.',
      });
      return;
    }
    seen.set(field, i);
    if (listed.includes(field)) return;
    ctx.addIssue({
      code: 'custom',
      path: ['expand', 'follow', i],
      message:
        `\`knowledge_source.source.expand.follow[${i}]\` names '${field}', which is not one of \`source.metadataFields\` `
        + `(${listed.length === 0 ? 'the list is empty' : listed.map((f) => `'${f}'`).join(', ')}): a hit follows a lookup `
        + 'of its own record, and a source serves only the fields it lists, so the hop would read a field the source '
        + `does not serve. Add '${field}' to \`metadataFields\` (adding it rebuilds the index), or name a field listed there.`,
    });
  });
}

/** The cross-key rules of the object arm. */
function refineObjectSource(
  value: {
    documentBy?: string;
    metadataFields?: string[];
    affinity?: Array<{ field?: string; mode?: string }>;
    split?: { strategy?: string };
    expand?: { window?: number; follow?: string[] };
  },
  ctx: z.RefinementCtx,
): void {
  refuseDocumentByOutsideMetadataFields(value, ctx);
  refuseAffinityOutsideMetadataFields(value, ctx);
  refuseWindowOnWholeSplit(value, ctx);
  refuseFollowOutsideMetadataFields(value, ctx);
}

/**
 * What a source indexes: the records of one object (ADR-0161 K4, "Referencing
 * objects"). `kind` keeps one arm; the `file` and `http` arms retired with
 * their four keys (K4, point 1).
 */
export const ObjectKnowledgeSourceSchema = lazySchema(() => strictObject(
  {
    surface: 'this knowledge source\'s `source`',
    history: DROPPED_BEFORE_19,
    aliases: { fields: 'content', objectName: 'object', filter: 'where', metadata: 'metadataFields' },
    guidance: {
      prefix: NON_OBJECT_ARM_RETIRED,
      mimeTypes: NON_OBJECT_ARM_RETIRED,
      urls: NON_OBJECT_ARM_RETIRED,
      userAgent: NON_OBJECT_ARM_RETIRED,
    },
  },
  {
    kind: enumWithRetiredValues(['object'], { file: NON_OBJECT_ARM_RETIRED, http: NON_OBJECT_ARM_RETIRED })
      .describe('What the source indexes; `object` is the one kind'),
    /** Short object name (e.g. `task`, `kb_article`). */
    object: z.string().describe('Short object name to index'),
    /**
     * The fields whose text becomes the document body, in order (ADR-0161 K5).
     *
     * Embedding is egress: the text of every field listed here is sent to the
     * embedder and kept in an index outside the row store. So the list is
     * explicit — `'*'` is refused — and a field added to the object later does
     * not leave until an author adds it here. Credential-class and `internal`
     * fields are never indexed, even when named.
     */
    content: z.array(
      // A length and a pattern, not a `.refine()`: the published JSON Schema
      // then refuses the member too, so a document validated against the file
      // is not refused a release later by the parse. The length refuses the
      // empty string, which names no field and indexed nothing.
      z.string().min(1, {
        message:
          '`knowledge_source.source.content` lists field names: an empty string names no field, so nothing is '
          + 'indexed for that member. Remove the member, or write the name of the field whose text should be '
          + 'indexed, for example `content: [\'title\', \'body\']`.',
      }).regex(/^(?!\*$)/, {
        message:
          '`knowledge_source.source.content` lists field names: the `\'*\'` member was removed in @objectstack/spec '
          + '19.0.0 (ADR-0161 K5) — embedding is egress, and `\'*\'` sent every text field of the record to the '
          + 'embedder, including one added to the object later. List the fields whose text should be indexed, '
          + 'for example `content: [\'title\', \'body\']`. '
          + CODE_DOOR_18
          + 'Run `os migrate meta --from 18` to list the mechanical edits for the renamed-key case; `--write` applies the ones it can prove, and reports a wildcard member for you to replace by hand.',
      }),
    ).min(1).describe('Fields whose text is indexed, in order; every name is listed (no wildcard)'),
    /**
     * [ADR-0161 K6] Retired spelling of {@link content}.
     */
    contentFields: retiredKey(
      '`knowledge_source.source.contentFields` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6) — '
      + 'the key is spelled `content` now that a source is a metadata item; use `content`. '
      + 'Rename the key; the value (a list of field names) is unchanged, except that a `\'*\'` member is no longer '
      + 'accepted and is replaced by the field names it stood for. '
      + CODE_DOOR_18
      + MIGRATE_18,
    ),
    /**
     * Extra fields to project into `metadata` for filtering at search
     * time (e.g. `status`, `owner_id`, `tags`).
     */
    metadataFields: z.array(z.string()).default([]).optional(),
    /**
     * The document unit of this source: the field that links each indexed
     * record to the parent record it is a part of (a clause to its policy, an
     * article to its contract). The index is unchanged — still one document
     * per record (ADR-0161 K1) — and the key enters neither the index
     * fingerprint nor the recipe hash, so adding it rebuilds nothing.
     *
     * Read by a record-level search (`granularity: 'record'`) that names no
     * `groupBy`: the hits of this source are grouped by the parent the field
     * holds, one hit per parent (its best passage). The parent reaches the
     * caller as the hit's `metadata[documentBy]` on `IKnowledgeService.search`,
     * and also as `groupValue` on a `search_knowledge` tool hit. A record with
     * no parent is its own hit, as before. Two sources never share a group,
     * whatever their parents. An explicit `groupBy` is answered as before.
     *
     * Must be one of {@link metadataFields}: grouping reads the value the
     * index stores beside each passage. Saving a source also refuses a field
     * that is not a single-valued parent link: a `lookup` or `master_detail`
     * field (never `multiple: true`), not credential-class or `internal`. A
     * source installed with a package meets no save; `os validate` and the
     * publish gate judge it by the same rule
     * (`knowledge-source-document-by-not-parent-link`). A source registered in
     * code is in no stack collection and meets neither, so no rule judges it.
     */
    documentBy: z.string().optional()
      .describe('Field linking each record to its parent document (a lookup or master_detail listed in metadataFields); record-level search answers one hit per parent'),
    /**
     * Optional filter restricting which records are indexed.
     * Uses ObjectQL `where` syntax.
     */
    where: z.record(z.string(), z.unknown()).optional(),
    /**
     * How the knowledge service cuts this object's documents into passages
     * ({@link KnowledgeSplitSchema}). Omitted ⇒ `recursive` with the settings
     * page's `knowledge.chunk_target` (or 800) as `maxChars`.
     */
    split: KnowledgeSplitSchema.optional()
      .describe('How the service cuts this object\'s documents into passages; omitted means recursive'),
    /**
     * [ADR-0161, the dated note of 2026-11-29 under K1] How this source's hits
     * are ordered for the caller: each entry compares a field the source lists
     * in {@link metadataFields} with a fact the platform resolves about the
     * caller (`user`, or the `business_unit` chain), and a match moves the hit
     * up. `nearest` puts the hits of the caller's own unit first, then those of
     * each parent unit in order, then every other hit; `boost` lets a matching
     * hit pass up to `places` hits that match nothing. Several entries add:
     * a hit matching two `boost` entries (on one field or two) passes the sum
     * of their `places`, so {@link KNOWLEDGE_AFFINITY_MAX_PLACES} bounds one
     * entry, not the lift of a source.
     *
     * It re-orders by position and never by score, and only this source's hits
     * among the places they hold: a hit keeps the `score` its store answered,
     * a hit of another source never moves, and no hit is dropped or admitted
     * (narrowing is the search scope; who may read a record is sharing). The
     * fact is never a tool argument or a value a client supplies. A source
     * without the key is answered exactly as before. It enters neither the
     * index fingerprint nor the recipe hash, so adding it rebuilds nothing;
     * listing a new field in `metadataFields` for it does.
     *
     * Each `field` must be one of {@link metadataFields}, and at most one
     * entry is `nearest`. Saving a source also refuses a `field` whose
     * reference target is not the one its `caller` names (`sys_user` for
     * `user`, `sys_business_unit` for `business_unit`).
     */
    affinity: z.array(KnowledgeAffinityEntrySchema).optional()
      .describe('How this source\'s hits are ordered for the caller: boost (by places) or nearest (own business unit first), by position, never by score'),
    /**
     * [ADR-0161, the dated note of 2026-11-30 under K8] How this source is
     * searched: `retrieval.mode` names the legs the store runs
     * ({@link KnowledgeRetrievalSchema}). Beside {@link affinity} and before
     * it: the mode decides which passages the store ranks and their scores,
     * then affinity re-orders them for the caller. Omitted: the store's
     * default, as before this key. It enters neither the index fingerprint
     * nor the recipe hash, so changing it rebuilds nothing.
     */
    retrieval: KnowledgeRetrievalSchema.optional()
      .describe('How this source is searched: mode vector, keyword or hybrid; omitted means the store\'s default, and changing it rebuilds nothing'),
    /**
     * [ADR-0161, the dated note of 2026-11-29 under K1] What a hit of this
     * source brings with it ({@link KnowledgeExpandSchema}). `window`: the
     * passages on each side of the hit's passage, in the same document, which
     * ride beside the hit as its `neighbours` on a `search_knowledge` answer.
     * They are cut again from the record as it reads now, and only when that
     * record's document is the one the index holds; when it is not, or the
     * store does not take the service's passages (`capabilities.chunks`), the
     * hit is answered as before, without neighbours. Under
     * `granularity: 'record'` they are the neighbours of the passage that
     * stands for the record or the group. A source without the key is answered
     * exactly as before. It enters neither the index fingerprint nor the recipe
     * hash, so adding it rebuilds nothing. Refused on a `whole` split.
     * `follow`: lookups of the hit's record, each listed in
     * {@link metadataFields}; a hit brings the record each points at, its
     * object, id and display title, read as the caller, as its `related` on a
     * `search_knowledge` answer. A record the caller may not read, one that
     * no longer exists and an empty lookup bring nothing, alike.
     */
    expand: KnowledgeExpandSchema.optional()
      .describe('What a hit brings with it: window, the passages on each side of its passage; follow, the record each listed lookup points at; adding it rebuilds nothing'),
  },
).superRefine(refineObjectSource));

/**
 * Canonical KnowledgeSource — the one schema of the governed metadata type
 * `knowledge_source` (ADR-0161 K4; ADR-0088's three clauses are answered
 * there).
 *
 * A source is an item with a lifecycle of its own: it ships in a package as a
 * `*.knowledge-source.ts` (or `.yml`) file under the stack's
 * `knowledgeSources` collection, and it is created or changed at run time
 * through Studio and MCP. The knowledge service reads the published items,
 * registers each one, builds and syncs its index, and reloads it when it
 * changes; removing the item drops its index. It takes no environment overlay
 * (ADR-0005).
 *
 * A source is identified by its package and its `name` (ADR-0150, addendum of
 * 2026-11-25): two packages may each ship a source of one name. Where the
 * name crosses the AI face — `search_knowledge`'s `sources` list and its
 * `sourceIds` argument — a package's source is spelled `NAMESPACE-NAME` and an
 * environment source keeps its bare name.
 *
 * Registration in code (`KnowledgeServicePlugin({ sources })`,
 * `IKnowledgeService.registerSource`) stays a door for this same schema and
 * parses with it.
 *
 * Authoring a source is an egress decision: its listed fields are sent to the
 * embedding provider on the first build. Creating or changing one at run time
 * needs the `manage_knowledge_sources` capability beside `manage_metadata`.
 *
 * Every key below has a reader; an undeclared key is refused, never dropped.
 */
export const KnowledgeSourceSchema = lazySchema(() => strictObject(
  {
    surface: 'this knowledge source',
    history: DROPPED_BEFORE_19,
    aliases: { title: 'label', object: 'source', exposed: 'aiExposed' },
  },
  {
    /**
     * The source's machine name. With the package that ships it, it
     * identifies the source; it is also what its index is keyed by.
     */
    name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE })
      .describe('Source machine name (snake_case) — what search_knowledge lists and its sourceIds argument names'),
    /**
     * [ADR-0161 K6] Retired spelling of {@link name}.
     */
    id: retiredKey(
      '`knowledge_source.id` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6) — '
      + 'a knowledge source is a metadata item, and an item is identified by `name`; use `name`. '
      + 'Rename the key; the value is unchanged, so the source\'s index is found again and is not rebuilt, except for a source whose id began with an underscore: `name` refuses the underscore, so '
      + 'that source takes a new name, is built again under it, and its old index is dropped with `dropSource`; '
      + 'the upgrade entry `knowledge-source-registration-governed` says how, and its notices still apply after the conversion. '
      + CODE_DOOR_18
      + MIGRATE_18,
    ),
    /** Human-readable label. */
    label: z.string(),
    /** Optional description. */
    description: z.string().optional(),
    /**
     * [ADR-0161 K4] Adapter id this source binds to (e.g. `'pgvector'`,
     * `'memory'`), as an adapter registered it
     * (`IKnowledgeService.registerAdapter`). Omitted ⇒ the deployment's
     * adapter: the store the runtime mounted beside the knowledge service
     * (`pgvector` on PostgreSQL, `turso` otherwise), else the only adapter
     * registered. With several registered and none the deployment's, an
     * omitted adapter is refused, naming the ones registered.
     */
    adapter: z.string().optional()
      .describe("Adapter id; omitted means the deployment's store (pgvector on PostgreSQL, turso otherwise), else the only adapter registered"),
    /**
     * [ADR-0161 K4, K6] Retired: no adapter reads per-source configuration.
     */
    adapterConfig: retiredKey(
      '`knowledge_source.adapterConfig` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6) — '
      + 'no adapter read it: its one reader was the retired RAGFlow adapter. Delete the key. '
      + 'An adapter takes its settings as options of the plugin that mounts it. '
      + CODE_DOOR_18
      + MIGRATE_18,
    ),
    /** What gets indexed. */
    source: ObjectKnowledgeSourceSchema,
    /**
     * [ADR-0161 K6] Retired: never read.
     */
    embedding: retiredKey(
      '`knowledge_source.embedding` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6) — '
      + 'it was never read: no service and no adapter chose a model from it. Delete the key. '
      + 'The embedder is configured once for the deployment, and every source is embedded by it. '
      + CODE_DOOR_18
      + MIGRATE_18,
    ),
    /**
     * [ADR-0161 K6] Retired: never read.
     */
    vectorStore: retiredKey(
      '`knowledge_source.vectorStore` was removed in @objectstack/spec 19.0.0 (ADR-0161 K6) — '
      + 'it was never read: no service and no adapter chose a store from it. Delete the key. '
      + 'The store is the adapter the deployment installs, named by `adapter`. '
      + CODE_DOOR_18
      + MIGRATE_18,
    ),
    /**
     * Refresh / sync configuration. Omitted ⇒ parses to `{}`.
     */
    refresh: KnowledgeRefreshPolicySchema.default({}).optional()
      .describe('Refresh / sync configuration; omitted parses to `{}`'),
    /** Whether `search_knowledge` may expose this source to AI agents. */
    aiExposed: z.boolean().default(true).optional(),
    ...MetadataProtectionFields,
  },
));

export type KnowledgeRefreshPolicy = z.input<typeof KnowledgeRefreshPolicySchema>;
/** Post-parse shape of {@link KnowledgeRefreshPolicy} — defaults applied (ADR-0122). */
export type KnowledgeRefreshPolicyParsed = z.infer<typeof KnowledgeRefreshPolicySchema>;
export type KnowledgeSplitStrategy = z.input<typeof KnowledgeSplitStrategySchema>;
/** Post-parse shape of {@link KnowledgeSplitStrategy} (ADR-0122). */
export type KnowledgeSplitStrategyParsed = z.infer<typeof KnowledgeSplitStrategySchema>;
export type KnowledgeSplit = z.input<typeof KnowledgeSplitSchema>;
/** Post-parse shape of {@link KnowledgeSplit} (ADR-0122). */
export type KnowledgeSplitParsed = z.infer<typeof KnowledgeSplitSchema>;
export type ObjectKnowledgeSource = z.input<typeof ObjectKnowledgeSourceSchema>;
export type KnowledgeSource = z.input<typeof KnowledgeSourceSchema>;
/** Post-parse shape of {@link KnowledgeSource} — defaults applied (ADR-0122). */
export type KnowledgeSourceParsed = z.infer<typeof KnowledgeSourceSchema>;
export type KnowledgeAffinityCaller = z.input<typeof KnowledgeAffinityCallerSchema>;
export type KnowledgeAffinityCallerParsed = z.infer<typeof KnowledgeAffinityCallerSchema>;
export type KnowledgeAffinityMode = z.input<typeof KnowledgeAffinityModeSchema>;
export type KnowledgeAffinityModeParsed = z.infer<typeof KnowledgeAffinityModeSchema>;
export type KnowledgeAffinityEntry = z.input<typeof KnowledgeAffinityEntrySchema>;
export type KnowledgeAffinityEntryParsed = z.infer<typeof KnowledgeAffinityEntrySchema>;
export type KnowledgeExpand = z.input<typeof KnowledgeExpandSchema>;
/** Post-parse shape of {@link KnowledgeExpand} (ADR-0122). */
export type KnowledgeExpandParsed = z.infer<typeof KnowledgeExpandSchema>;
export type KnowledgeRetrievalMode = z.input<typeof KnowledgeRetrievalModeSchema>;
export type KnowledgeRetrieval = z.input<typeof KnowledgeRetrievalSchema>;
export type KnowledgeRetrievalParsed = z.infer<typeof KnowledgeRetrievalSchema>;
