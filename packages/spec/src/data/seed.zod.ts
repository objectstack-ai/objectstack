// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * Seed Import Strategy
 * Defines how the engine handles existing records when a seed is applied.
 */
import { lazySchema } from '../shared/lazy-schema';
import { enumWithRetiredValues } from '../shared/retired-key';
import { strictObject } from '../shared/strict-object';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { LocaleSchema } from '../system/translation.zod';
import { formatSuggestion } from '../shared/suggestions.zod';
import { suggestRename } from '../shared/rename-guess';
import { resolveInjectedSystemColumns, type InjectedSystemColumnName } from './injected-system-columns';
import { ColumnApplyOnSchema } from './column-apply-on.zod';
import { dependentRequired } from '../shared/refinement-projection';
import { FILE_REFERENCE_TYPES } from './field-value.zod';
import {
  SeedFileContentSchema,
  SeedFilePathSchema,
  SeedFileReferenceSchema,
  isSeedFileReference,
} from './seed-file.zod';
/**
 * The fix both retired modes share: a seed row's identity is declared, never
 * guessed by the loader (#34613, ruling 6942780880).
 */
const SEED_MODE_RETIRED_FIX =
  'Declare the rows\' identity instead: keep the default `mode: \'ignore\'` (or `\'upsert\'`) and set '
  + '`externalId` to the field that names a row, to a list of fields when no single field does (a junction '
  + 'table\'s `[\'team\', \'project\']`), or to `\'id\'` when the '
  + 'records carry their own ids.';

/**
 * The parse refusals an author meets for the two unkeyed modes (ADR-0049
 * enforce-or-remove; `enumWithRetiredValues`, `../shared/retired-key.ts`).
 * A seed is replayed — every single-tenant boot, every package install or
 * upgrade, every publish — and neither mode matched a row, so each replay
 * inserted every record again: the table grew by the dataset on every restart,
 * and a person reference the first load had to leave NULL stayed NULL on the
 * first row while a later copy got it (#34613, measured 1 → 2 → 3 rows over
 * three boots). `replace` promised a table "the caller cleared" and no load
 * path ever cleared one. No D2 conversion: which field names a row is the
 * author's to say. The D3 semantic entry `seed-mode-insert-replace-retired`
 * carries that judgement.
 */
const SEED_MODE_INSERT_RETIRED =
  "`seed.mode: 'insert'` was removed in @objectstack/spec 19.0.0 (ADR-0049 enforce-or-remove) — a seed is "
  + 'replayed on every boot, package install and publish, and `insert` matched no existing row, so every replay '
  + 'inserted each record again. ' + SEED_MODE_RETIRED_FIX;
const SEED_MODE_REPLACE_RETIRED =
  "`seed.mode: 'replace'` was removed in @objectstack/spec 19.0.0 (ADR-0049 enforce-or-remove) — it inserted "
  + 'every record and left clearing the table to the caller, and no load ever clears one, so every replay '
  + 'inserted each record again. ' + SEED_MODE_RETIRED_FIX;

/** The live seed modes, in the order the reference documents them. */
const SEED_MODE_VALUES = [
  'update',    // Only update found records, ignore new
  'upsert',    // Create new or update existing: every replay writes the declared columns back
  'ignore',    // Create-only (the default): insert missing rows, leave existing rows alone
] as const;

/** What an author meant who wrote another word for {@link SeedSchema.shape.sample}. */
const SEED_SAMPLE_GUIDANCE =
  'Seed rows are sample data unless the dataset says otherwise. For rows the app needs on every installation, '
  + 'declare `sample: false`. For sample data, omit the key.';

const SEED_MODE_RETIRED = { insert: SEED_MODE_INSERT_RETIRED, replace: SEED_MODE_REPLACE_RETIRED };

/**
 * [#34613] The retired `SeedMode` values, for the doors that hold a STORED
 * seed (a compiled artifact, an installed package body, a stored seed item):
 * such a door hands a dataset declaring one to the seed load, which refuses
 * that dataset alone with `SeedMode`'s own prescription, instead of failing
 * every other dataset and definition with it. Membership only: the
 * prescription is always read from `SeedMode`, never restated.
 */
export const RETIRED_SEED_MODE_VALUES: readonly string[] = Object.freeze(Object.keys(SEED_MODE_RETIRED));

export const SeedMode = enumWithRetiredValues(SEED_MODE_VALUES, SEED_MODE_RETIRED);

/**
 * Seed Column — the write policy a seed dataset declares for one of its
 * columns, under {@link SeedSchema.shape.columns}.
 */
export const SeedColumnSchema = lazySchema(() => strictObject({
  surface: 'this seed column',
  history: 'Declared closed from its first day: an unrecognized key is refused, never dropped.',
}, {
  /**
   * When a load writes this column (#25761, ruled on hotclm#41: "job-written
   * columns are written on first seed only — via the platform").
   *
   * `create` takes the column out of every write to a row the load MATCHED by
   * the dataset's `externalId`: an `upsert` replay over an existing row, and
   * every row of an `update` dataset. The column is not compared for the
   * replay's no-op check, not written, and — a reference column — not
   * resolved and not deferred to pass 2, so nothing the load does afterwards
   * writes it back. A row the load creates gets it like any other column.
   * `ignore` never updates a matched row, so the policy changes nothing on
   * that mode.
   *
   * A column of the dataset's `externalId` is the key the row was matched by:
   * it stays in the matched row's update whatever it declares, as an import's
   * match key does.
   *
   * Same values, same default and same meaning as the import door's
   * `FieldMappingEntry.applyOn` ({@link ColumnApplyOnSchema}).
   */
  applyOn: ColumnApplyOnSchema.default('always')
    .describe(
      'When a seed load writes this column. `always` (default) writes it on every row the load ' +
      'creates or updates. `create` writes it only when the load creates the row: an `upsert` ' +
      'replay that matches an existing row leaves the row\'s value as it is, and an `update` ' +
      'dataset never writes it, so replaying the seed refreshes the `always` columns without ' +
      'reverting state the app wrote since the first load. A column of the dataset\'s ' +
      '`externalId` is still matched on and stays in the matched row\'s update. The same values ' +
      'and meaning as an import mapping entry\'s `applyOn`.',
    ),
}));
/** Author-time shape of {@link SeedColumnSchema}. */
export type SeedColumn = z.input<typeof SeedColumnSchema>;
/** Post-parse shape of {@link SeedColumn} — defaults applied, transforms run (ADR-0122). */
export type SeedColumnParsed = z.infer<typeof SeedColumnSchema>;

/**
 * One value of a seed record. The target object's field decides what it may
 * be, so this schema takes anything — except a value that CLAIMS to be a seed
 * file reference (an object carrying `$file`, {@link isSeedFileReference}),
 * alone or as an element of a `multiple: true` file field's array, which must
 * be a well-formed one (#25779): a misspelt key or a path that climbs out of
 * the package is refused here, by name, instead of reaching a file field as an
 * object the field cannot store.
 */
const SeedRecordValueSchema = z.unknown().superRefine((value, ctx) => {
  const elements = Array.isArray(value) ? value : [value];
  elements.forEach((element, index) => {
    if (!isSeedFileReference(element)) return;
    const parsed = SeedFileReferenceSchema.safeParse(element);
    if (parsed.success) return;
    for (const issue of parsed.error.issues) {
      ctx.addIssue({
        code: 'custom',
        message: issue.message,
        path: Array.isArray(value) ? [index, ...issue.path] : [...issue.path],
      });
    }
  });
});

/**
 * Seed Schema (Seed Data / Fixtures)
 *
 * Standardized format for transporting initialization data. Used for:
 * 1. System Bootstrapping (Admin accounts, Standard Roles)
 * 2. Reference Data (Countries, Currencies)
 * 3. Demo / sample data (incl. AI-authored, applied on publish)
 *
 * This is the shape of the runtime-draftable `seed` metadata type: an author
 * (or the AI metadata assistant) stages a `seed` draft against this schema and
 * its rows load when the draft is published. Named `Seed` (not `Dataset`) so
 * the `dataset` name stays reserved for the ADR-0021 analytics semantic layer.
 */
export const SeedSchema = lazySchema(() => strictObject({
  surface: 'this seed',
  history:
    'Until this shape was closed, these were dropped silently — the seed still applied, on the defaults '
    + '(`mode: upsert`, `externalId: name`) rather than what was written.',
  aliases: {
    objectname: 'object',
    target: 'object',
    data: 'records',
    rows: 'records',
    values: 'records',
    key: 'externalId',
    externalkey: 'externalId',
    naturalkey: 'externalId',
    strategy: 'mode',
    conflict: 'mode',
    environment: 'env',
    environments: 'env',
    locales: 'locale',
    language: 'locale',
    languages: 'locale',
  },
  guidance: {
    essential: SEED_SAMPLE_GUIDANCE,
    required: SEED_SAMPLE_GUIDANCE,
    demo: SEED_SAMPLE_GUIDANCE,
    isSample: SEED_SAMPLE_GUIDANCE,
    needed: SEED_SAMPLE_GUIDANCE,
    applyOn:
      '`applyOn` is a per-column policy, not a dataset key — declare it under `columns`, keyed by the '
      + "field it governs: `columns: { status: { applyOn: 'create' } }`.",
  },
}, {
  /**
   * Target Object
   * The machine name of the object to populate.
   */
  object: z.string().regex(/^[a-z_][a-z0-9_]*$/).describe('Target Object Name'),

  /**
   * Idempotency Key (The "Upsert" Key)
   * The field (or fields) used to check if a record already exists.
   * Best Practice: Use a natural key like 'code', 'slug', 'username' or 'external_id'.
   * Standard: 'id' is rarely used for portable seed data — prefer natural keys.
   *
   * A single field name matches on that one column. A **composite** natural key
   * — a list of field names — is required for objects with no single-field
   * natural key, most commonly a **join / junction table** keyed by both of its
   * foreign keys (e.g. `externalId: ['team', 'project']`). Without it such a
   * dataset has no key to match a replay on (the unkeyed `insert` mode, which
   * re-inserted every row on each replay boot and duplicated the table —
   * framework#3434 — is retired, #34613). The reference fields
   * are matched by their RESOLVED ids, so a composite of foreign keys dedupes
   * correctly across restarts.
   */
  externalId: z
    .union([z.string(), z.array(z.string()).min(1)])
    .default('name')
    .describe('Field (or composite list of fields) matched for the uniqueness check'),

  /**
   * Import Strategy — what a load does with a record whose `externalId`
   * matches a row that already exists.
   *
   * The default, `ignore`, makes a seed create-only: a load inserts the
   * records whose row is missing and leaves every existing row exactly as it
   * is. A seed is replayed — on every single-tenant boot, on every package
   * install or upgrade, on every publish of a `seed` item — and once a seeded
   * row reaches a customer the row is the customer's: a replay must not write
   * the shipped value back over their edit, silently, on the next restart
   * (ruling 6631016988 on objectstack#30081, which measured exactly that on a
   * production boot and on both upgrade paths while the default was `upsert`).
   *
   * A row a person deleted is not brought back by every replay. The loads that
   * seed an organization — AppPlugin's (`@objectstack/runtime`) single-tenant
   * boot seed and dev hot reload, the per-organization replay (the
   * `seed-replayer` service, AppPlugin's or the marketplace's fallback one),
   * and the package install or upgrade (`os package install`, the marketplace
   * install) with its restart heal, into the installing person's organization
   * or the sole organization — record, per organization, where the
   * composition registers `sys_seed_landed_key`
   * (`@objectstack/platform-objects`), the key of every keyed row an `ignore`
   * or `upsert` dataset landed, and do not insert again a recorded row that is
   * now gone. A key never recorded still lands, so a row an upgrade adds to
   * the seed is inserted, unless the organization purged the sample data of
   * the installed package the seed came with. A seed publish keeps no record,
   * nor does a load with no `config.organizationId` and no sole organization,
   * so the row comes back on those. The deliberate re-seed —
   * `seed-replayer(organizationId, { reseed: true })`, or the installed
   * package's sample-data reseed — inserts every missing row whatever the
   * record says.
   *
   * An author who wants a replay to refresh the rows — reference data the
   * package keeps current — declares `mode: 'upsert'`, and can still exempt
   * the columns the customer or a job owns after the first load with
   * `columns: { FIELD: { applyOn: 'create' } }` ({@link SeedColumnSchema}).
   *
   * A package built before this default moved carries a written
   * `mode: 'upsert'` in its compiled artifact (`os build` stores the parsed
   * seed), and the loader cannot tell that value from an authored one, so such
   * a package keeps replaying with upsert until it is rebuilt — and, where it
   * was installed with `os package install`, until the rebuilt artifact is
   * re-installed, because the install ledger keeps the body as installed and
   * its sample-data reseed replays that body.
   */
  mode: SeedMode.default('ignore')
    .describe(
      'What a load does with a record whose `externalId` matches an existing row. `ignore` (default) ' +
      'is create-only: a missing row is inserted and an existing row is left as it is, so a replay ' +
      '(every boot, a package install or upgrade, a publish) never writes a seeded value back over a ' +
      'later edit. `upsert` also writes every declared column back onto the matched row on each replay; ' +
      'declare it for reference data the package keeps current. `update` writes matched rows only. Every mode ' +
      'matches on `externalId`, so a replay finds the row an earlier load wrote instead of inserting it again. On the loads that seed an organization ' +
      '(the boot seed, a seed-replayer replay, the dev hot reload, a package install or upgrade), an `ignore` or ' +
      '`upsert` row that landed once and was later deleted is not inserted again; a publish, or a load that ' +
      'names no organization and finds no sole one, keeps no such record, and seed-replayer called with ' +
      '{ reseed: true } or the sample-data reseed inserts every missing row.',
    ),

  /**
   * Column Policies
   *
   * Per-column write policy, keyed by the field a record writes; a column the
   * map does not name keeps every default. Today one policy,
   * {@link SeedColumnSchema.shape.applyOn}.
   *
   * A seed is replayed — every dev-server boot, every package re-publish — and
   * an `upsert` replay re-asserts every column a record declares on the row it
   * matched. That is right for master data and wrong for a column the app owns
   * after the first write: a status a scheduled job advances, a flag a job sets
   * once its notice is sent. Declared `applyOn: 'create'`, such a column is
   * written when the seed creates the row and left as the row holds it on every
   * replay after.
   *
   * Each key must name a column the target object has — a declared field or a
   * system column the platform injects on it. `defineSeed` refuses one that
   * does not when it runs, and the loader logs an error naming the column
   * whenever it loads a dataset whose map names one (a stored seed never
   * passes through `defineSeed`).
   */
  columns: z.record(z.string(), SeedColumnSchema).optional()
    .describe(
      'Per-column write policy, keyed by field name: `{ status: { applyOn: \'create\' } }` writes ' +
      '`status` only when the seed creates the row. Omitted, every column is written on create and update.',
    ),

  /**
   * Environment Scope
   * - 'all': Always load
   * - 'dev': Only for development/demo
   * - 'test': Only for CI/CD tests
   */
  env: z.array(z.enum(['prod', 'dev', 'test'])).default(['prod', 'dev', 'test']).describe('Applicable environments'),

  /**
   * Locale Scope
   *
   * Which locales this dataset applies to, as BCP-47 tags (`['zh-CN']`,
   * `['en', 'en-GB']`). The loader drops a dataset whose scope does not include
   * the locale it is loading for, so an app that ships one demo dataset per
   * language market declares both and lets the runtime pick — rather than
   * selecting between them while the config is assembled, which bakes the
   * choice into `dist` and leaves the other market's rows resident in the
   * database.
   *
   * **Omitted means every locale.** Unlike {@link SeedSchema.shape.env}, whose
   * environments are a closed set of three and can therefore be spelled out as
   * a default, locales are open-ended BCP-47 tags with no enumerable universe —
   * so absence, not a default array, is what carries "unrestricted". An empty
   * array is rejected rather than read as "no locale": a dataset that applies
   * nowhere is an authoring mistake, and the same reasoning already governs a
   * composite `externalId`.
   *
   * Tags are matched case-insensitively (`zh-cn` and `zh-CN` are the same tag
   * per BCP-47) and otherwise exactly: `['zh']` does not match a runtime locale
   * of `zh-CN`. Declare every tag the dataset is for.
   *
   * The platform translates nothing. This is the axis that SELECTS between
   * record sets the app authored itself.
   *
   * **Which loads filter on it.** The loader evaluates this axis against
   * `SeedLoaderConfig.locale`; a load request that carries none loads a
   * `locale`-scoped dataset for **every** locale, and the loader warns naming
   * each dataset it let through.
   *
   * - **Boot.** The boot seed and the dev hot-reload seeder filter on the
   *   app's declared `i18n.defaultLocale` (AppPlugin).
   * - **Install, reseed, heal and per-organization replay.** The marketplace
   *   install, the sample-data reseed, the restart heal and the
   *   per-organization replay filter on the locale resolved for that load by
   *   `resolveSeedLocaleForLoad` (`@objectstack/runtime`), first answer wins:
   *   the `localization.locale` setting for the organization the rows land in
   *   (a load that names no organization, such as a single-tenant install or
   *   reseed or the restart heal, still reads it: the environment override
   *   answers first, then the `global` setting, then, where no wall stands and
   *   the deployment holds exactly one organization, that organization's own
   *   setting), counted only when somebody set it (a
   *   value whose `source` is `'default'` is the platform's placeholder, not a
   *   choice); then the `sys_user.locale`
   *   of the user who installs, reseeds or founds the organization, when one
   *   started the load; then the app's declared `i18n.defaultLocale`, when the
   *   caller names one. No answer is a load with no locale, as above. A
   *   setting or user read that fails seeds nothing rather than another
   *   language.
   * - **Package apply and draft publish** pass no locale: they stay
   *   locale-neutral, because a package is assembled once for every market.
   *   That is the bound ruled on #17011 (2026-09-10), narrowed to these two
   *   paths when the maintainer ruled that the install paths pick by locale
   *   (2026-11-05).
   *
   * A locale no dataset of an object names gets none of that object's
   * locale-scoped rows — unless one of them is marked
   * {@link SeedSchema.shape.fallback}.
   */
  locale: z.array(LocaleSchema).min(1).optional()
    .describe('Applicable locales (BCP-47 tags); omitted applies to every locale. The boot seed filters on the app\'s i18n.defaultLocale; the marketplace install, sample-data reseed, restart heal and per-organization replay filter on the locale resolved for the load (the localization.locale setting when set, then the locale of the installing, reseeding or founding user, then the app\'s i18n.defaultLocale where the load names one); package apply and draft publish do not filter by locale — they load every dataset and warn. A locale no dataset of the object names gets none of its locale-scoped rows, unless one is marked `fallback: true`'),

  /**
   * Fallback Locale Set
   *
   * Marks this locale-scoped dataset as its object's fallback: it loads for the
   * locales it lists, like any other, AND for a locale that no other dataset of
   * the same object lists. An app that splits a seed by language — a `zh-CN`
   * set and an `en` set of the standard price book — marks one of them, and an
   * organization whose language is neither (`ja-JP`, `es-ES`) receives that
   * set instead of no price book at all.
   *
   * ```ts
   * defineSeed(PriceBook, { locale: ['zh-CN'], records: [{ name: '标准价格表' }] }),
   * defineSeed(PriceBook, { locale: ['en', 'en-US'], fallback: true, records: [{ name: 'Standard' }] }),
   * ```
   *
   * - **Requires `locale`.** A dataset with no `locale` already loads for every
   *   locale, so `fallback: true` on it could only mean something it does not
   *   do; the schema refuses the pair rather than read the marker as redundant.
   *   The fallback set lists the locales it is written in, the way every
   *   locale-scoped set does.
   * - **"Matches" means a locale-scoped dataset of the same object lists the
   *   resolved locale.** A dataset with no `locale` is locale-neutral: it loads
   *   beside whichever set is chosen and does not stop the fallback from
   *   filling in. Matching is the `locale` rule's own: case-insensitive, and
   *   otherwise exact.
   * - **Judged after `env`.** A dataset `env` scoped out of the load neither
   *   matches nor falls back.
   * - **At most one per object in a load.** Two different datasets of one
   *   object both marked `fallback: true` leave the loader no single choice,
   *   so only the fallback choice is refused: no marked set is used as the
   *   fallback for a locale no set lists, and the load reports the object at
   *   `warn`. Every marked set still loads for the locales it lists, exactly as
   *   an unmarked set would, and every other object still seeds. Identical
   *   copies of one dataset (a package's list merged twice) count once; two
   *   versions of one package whose marked set changed are two datasets (an
   *   upgrade keeps the earlier version's on the replay list until restart).
   * - **A load with no locale** (package apply, draft publish, or a load no rung
   *   resolved a locale for) loads every dataset, the fallback set included,
   *   and warns, as for any locale-scoped dataset.
   *
   * The one value is `true`; omitted, the dataset loads only for the locales it
   * lists, as before this key existed.
   */
  fallback: z.literal(true).optional()
    .describe(
      'Marks this locale-scoped dataset as its object\'s fallback: it also loads for a resolved locale that no ' +
      'other locale-scoped dataset of the same object lists. Requires `locale`: a dataset with no locale already ' +
      'loads everywhere, and the pair is refused. At most one dataset per object in a load may be marked; with ' +
      'two different marked datasets of one object, none is used as the fallback and the load reports the object, ' +
      'while each still loads for the locales it lists, as an unmarked dataset would (identical copies count once). ' +
      'A load with no locale loads it like every other dataset. Omitted, the dataset loads only for the locales it ' +
      'lists.',
    ),

  /**
   * Rows The App Needs
   *
   * `sample: false` says that these rows are not sample data: the app needs
   * them on every installation (#48059). A settings record, or the default
   * plan a hook reads, is one. Omitted, the dataset is sample data, as every
   * dataset was before this key existed.
   *
   * ```ts
   * defineSeed(ErpSettings, { sample: false, records: [{ name: 'default', daily_limit: 5 }] }),
   * ```
   *
   * What it changes, for an app installed from the marketplace or with
   * `os package install`:
   *
   * - **Purge sample data** leaves the rows. Their count is no part of the
   *   sample-data count, and an app with such datasets only has no sample data.
   * - **An upgrade after a purge** loads them. A row that the purge of an
   *   earlier version deleted, before the app declared the key, comes back
   *   with the values of the seed.
   * - **An install without sample data** (an unmanaged copy that did not ask
   *   for it, an install that found rows of an earlier one and holds its sample
   *   data, an app restored into an empty database) loads them.
   *
   * An app the server starts itself loads them too with `OS_SKIP_SEED_DATA=1`.
   *
   * A package marks as needed only data of its own objects: `os build` and the
   * install refuse the key on a dataset whose object the package does not
   * define. The marketplace's install preview names what comes in any case.
   *
   * Everything else is the dataset's other keys', `env`, `locale` and `mode`
   * included: a row a person deleted stays deleted on the next load.
   *
   * A needed row should not name a row of a sample dataset: after a purge the
   * load leaves an optional link empty and refuses a row whose link is
   * required. `os validate` warns about it.
   *
   * A server that does not know the key refuses it (this shape is closed): it
   * installs the package and loads none of its datasets, or does not start on
   * an artifact that has it. Declare `engines.platform` with the first version
   * that has the key. Servers enforce that range from 19.2.0 on: for an older
   * one, name the release the app needs in its release notes.
   *
   * The one value is `false`.
   */
  sample: z.literal(false, { error: () => SEED_SAMPLE_GUIDANCE }).optional()
    .describe(
      '`sample: false`: these rows are not sample data, the app needs them on every installation. Purging an ' +
      'installed app\'s sample data leaves them, an upgrade after a purge loads them, and an install without sample ' +
      'data and a start with `OS_SKIP_SEED_DATA=1` load them. Omitted, the dataset is sample data. Only for an object ' +
      'the package itself defines. An earlier server refuses the key: declare `engines.platform`, which servers ' +
      'enforce from 19.2.0 on, and name the needed release in the release notes for an older one.',
    ),

  /**
   * Load-Order Dependencies
   *
   * The objects this dataset must be loaded after, by object name — for a
   * dependency no field expresses: most often a lifecycle hook on this object
   * (`beforeInsert`) that reads another seeded object while the row is
   * written, e.g. a rating scored from seeded bands:
   * `defineSeed(CustomerRating, { dependsOn: ['crm_rating_band'], records })`.
   *
   * A load orders its datasets by the dependency graph of their objects:
   * a `lookup` / `master_detail` / `user` field already makes its object load
   * after the one it points at, and the order the datasets are written in
   * only breaks ties between objects ready at the same moment. Each name here
   * adds one more edge to that same graph, so this dataset's object lands
   * after the named object's rows. A dataset that declares none keeps the
   * order the fields alone give.
   *
   * Every name must be an object another dataset of the same load seeds. The
   * loader refuses the whole load, writing no row, when a name is this
   * dataset's own object, when no dataset of the load seeds it (a misspelling,
   * or a dataset that `env` / `locale` scoped out of this load), or when the
   * edge closes a cycle with the other edges (lookup fields included). A cycle
   * made of lookup fields alone is still loaded in several passes, as before.
   * `defineSeed` refuses a dataset that names its own object when it runs.
   */
  dependsOn: z.array(z.string().regex(/^[a-z_][a-z0-9_]*$/)).optional()
    .describe(
      'Objects (by name) this dataset loads after, for an order no lookup field gives — e.g. a beforeInsert ' +
      'hook that reads another seeded object. Each name adds an edge to the load\'s dependency graph. The load ' +
      'is refused, writing nothing, when a name is the dataset\'s own object, is not seeded by another dataset of ' +
      'the same load, or closes a cycle with the other edges. Omitted, the order comes from lookup fields alone.',
    ),

  /**
   * The Payload
   * Array of raw JSON objects matching the Object Schema.
   *
   * A file-class field (`file`, `image`, `avatar`, `video`, `audio`) takes a
   * file the package ships as `seedFile('fixtures/nda-v1.pdf')` — see
   * {@link SeedSchema.shape.files}.
   */
  records: z.array(z.record(z.string(), SeedRecordValueSchema)).describe('Data records'),

  /**
   * Bundled Files
   *
   * The bytes of every file the records name with `seedFile(path)` (a
   * `{ $file: path }` value), keyed by that path (#25779).
   *
   * `os build` / `os compile` writes this map: it reads each referenced path
   * relative to the package root (the directory holding
   * `objectstack.config.ts`) and bundles the bytes into the compiled
   * artifact, so the seed carries its files to every boot that reads the
   * artifact — `os dev`, `os serve`, a published package. An author writes the
   * references, not this map.
   *
   * The loader checks each entry's `size` and `sha256` against its `data`,
   * stores the bytes as a `sys_file`, writes the new id into the field and
   * has the written record own the file. A reference with no entry here, or
   * an entry whose bytes do not match, refuses its row by name.
   */
  files: z.record(SeedFilePathSchema, SeedFileContentSchema).optional()
    .describe(
      'Bytes of the package files the records name with `seedFile(path)`, keyed by path. Written by ' +
      '`os build`, which reads each path relative to the package root; the loader stores each one as a ' +
      'file the written record owns.',
    ),

  // ADR-0010 — runtime protection envelope (internal — set by the loader).
  // `seed` is a registered metadata type, so `MetadataPlugin`'s artifact loader
  // stamps `_packageId` / `_provenance` on it like every sibling, and
  // `getMetaItemLayered` → `saveMetaItem` round-trips a body carrying them.
  // Undeclared, those were stripped on every parse — the same inverse drift
  // that made `permission` 422 on the ADR-0094 overlay path when it went strict
  // (#4001 findings log, entry 2). Declared here so closing the shape cannot
  // repeat it.
  ...MetadataProtectionFields,
}).refine(dependentRequired({ fallback: ['locale'] }), {
  // [Seed.fallback] Declared through the closed projection list, so the
  // published JSON Schema carries the rule as `dependentRequired` instead of
  // accepting what this parse refuses. A dataset with no `locale` already loads
  // for every locale, so the marker could only promise a behaviour the loader
  // does not have: refused, with the fix, rather than read as redundant — a
  // marker that is silently a no-op is the declared-not-enforced shape ADR-0049
  // forbids.
  path: ['fallback'],
  message:
    '`fallback: true` needs `locale`. A dataset with no locale already loads for every locale, so it cannot ' +
    'also be the set that loads only when no other set matches. List the locales this dataset is written in ' +
    '(`locale: [\'en\']`) and keep `fallback: true`, or drop `fallback`.',
}));

/** Parsed/output type — all defaults are applied (env, mode, externalId always present) */
export type Seed = z.input<typeof SeedSchema>;
/** Post-parse shape of {@link Seed} — defaults applied, transforms run (ADR-0122). */
export type SeedParsed = z.infer<typeof SeedSchema>;

export type SeedImportMode = z.input<typeof SeedMode>;

/**
 * Per-field value type for a seed record.
 *
 * Reference fields (`lookup` / `master_detail`) are resolved during seeding by
 * matching the value against the target record's externalId — so the value MUST
 * be the plain natural-key string (e.g. `account: 'Acme Corp'`), or `null`.
 * Passing a wrapper object like `account: { externalId: 'Acme Corp' }` does NOT
 * resolve: the loader skips non-string reference values, the raw object reaches
 * the SQL driver, and on update it crashes with "SQLite3 can only bind numbers,
 * strings, bigints, buffers, and null" (silently masked on an always-empty
 * `:memory:` DB, fatal-looking on a persistent one). Constrain those fields to
 * `string | null` at compile time; every other field stays `unknown`.
 *
 * A `multiple: true` lookup is the one exception: it stores an ARRAY of ids, so
 * it is seeded from an ARRAY of natural keys — one per element (framework#3911).
 * A lone string stays legal there because the loader accepts it as one-element
 * shorthand for the array shape the field stores. `master_detail` is inherently
 * single-valued and so is never widened.
 */
type SeedFieldValue<TFieldDef> =
  TFieldDef extends { type: 'lookup' | 'master_detail' }
    ? TFieldDef extends { multiple: true }
      ? string | string[] | null
      : string | null
    : unknown;

/**
 * Shape of a single seed record, derived from the object's field definitions.
 *
 * Its keys are the object's declared `fields`, each typed by
 * {@link SeedFieldValue}, plus the system columns the platform injects without
 * the author declaring them ({@link InjectedSystemColumnName}: `created_at`,
 * `owner_id` and the rest), typed `unknown`. The injected half is the union
 * over EVERY object, because a type cannot evaluate an object's opt-outs
 * (`systemFields`, `ownership`, `managedBy`); {@link defineSeed} narrows it to
 * this object's own plan when it runs. A field the object declares under one of
 * those names keeps its declared value type.
 */
type SeedRecord<TFields> = {
  [K in keyof TFields]?: SeedFieldValue<TFields[K]>;
} & {
  [K in Exclude<InjectedSystemColumnName, keyof TFields>]?: unknown;
};

/**
 * Shape of a seed's {@link SeedSchema.shape.columns} map for one object: the
 * same key set as {@link SeedRecord} (the object's declared `fields` plus the
 * injectable system columns), each taking a {@link SeedColumn}.
 */
type SeedColumns<TFields> = {
  [K in keyof TFields | InjectedSystemColumnName]?: SeedColumn;
};

/**
 * The call-time half of {@link defineSeed}'s key check: every key of every
 * record, and every key of the `columns` map, must name a column the target
 * object has, which is a field it
 * declares or a system column the platform injects on THIS object. The injected
 * set is {@link resolveInjectedSystemColumns}, the per-object answer the
 * registry's own injection consumes, so a seed may write `created_at` (the
 * seed loader keeps an authored one on insert) on an object that carries the
 * audit columns, and is refused it on one built with `systemFields: false`.
 *
 * It judges what the type cannot see: a record that does not reach the call as
 * a fresh object literal (a variable, a `.map()` result, a spread of
 * `Record<string, unknown>[]`, which also silences TypeScript's check on every
 * inline record beside it), and an object whose `fields` type is a
 * string-keyed record (`ServiceObject`, an `ObjectSchema.parse()` result).
 *
 * All findings are collected and refused together, one line per key, in the
 * shape `ObjectSchema.create()` refuses an unknown object key: the object and
 * the key named, a near-miss suggested, the fix stated.
 *
 * No opinion without a field map: a caller outside the type that passes no
 * `fields` object is not judged here.
 */
function assertSeedKeysDeclared(
  objectDef: { name: string; fields: unknown },
  records: ReadonlyArray<Record<string, unknown>>,
  columns: Readonly<Record<string, unknown>> | undefined,
): void {
  const { fields } = objectDef;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return;
  const known = [...Object.keys(fields), ...resolveInjectedSystemColumns(objectDef).names];
  const knownSet = new Set(known);
  const lines: string[] = [];
  const unknownKeys = new Set<string>();
  const surfaces = new Set<'records' | 'columns'>();
  const judge = (key: string, where: string, surface: 'records' | 'columns'): void => {
    if (knownSet.has(key)) return;
    unknownKeys.add(key);
    surfaces.add(surface);
    // The package's one rename rule (`shared/rename-guess.ts`), so a short
    // key is not offered an unrelated field: `nmae` is one swap from `name` and
    // is still offered it, `amt` is two unrelated edits from `name` and is not.
    const guess = suggestRename(key, known);
    const suggestion = formatSuggestion(guess === undefined ? [] : [guess]);
    lines.push(
      `  • ${where}: \`${key}\` is not a field of \`${objectDef.name}\`.`
      + (suggestion ? ` ${suggestion}` : ''),
    );
  };
  records.forEach((record, index) => {
    for (const key of Object.keys(record)) judge(key, `records[${index}]`, 'records');
  });
  // [#25761] A policy on a column the object does not have governs nothing:
  // the column it was meant for (a misspelt `status`) stays `always`.
  for (const key of Object.keys(columns ?? {})) judge(key, 'columns', 'columns');
  if (lines.length === 0) return;
  throw new Error(
    `defineSeed('${objectDef.name}'): unknown field(s) in ${[...surfaces].join(' and ')} — ${[...unknownKeys].join(', ')}.\n`
    + `A seed record key, and a \`columns\` key, must name a field \`${objectDef.name}\` declares or a system `
    + 'column the platform injects on it (`created_at`, `owner_id` and the rest, unless the object opts out of them).\n\n'
    + `${lines.join('\n')}\n\n`
    + `Fix the key's spelling, declare the field on \`${objectDef.name}\`, or remove the key.`,
  );
}

/**
 * The call-time check that a seed file reference ({@link isSeedFileReference})
 * is written only into a file-class field (#25779): a `seedFile(...)` value on
 * a `text` field would reach the engine as an object it cannot store. Every
 * finding is refused together, one line per field and record. A field the
 * object does not declare is {@link assertSeedKeysDeclared}'s finding, and a
 * caller passing no field map is not judged.
 */
function assertSeedFilesOnFileFields(
  objectDef: { name: string; fields: unknown },
  records: ReadonlyArray<Record<string, unknown>>,
): void {
  const { fields } = objectDef;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return;
  const lines: string[] = [];
  records.forEach((record, index) => {
    for (const [key, value] of Object.entries(record)) {
      const elements = Array.isArray(value) ? value : [value];
      if (!elements.some(isSeedFileReference)) continue;
      const def = (fields as Record<string, unknown>)[key];
      if (!def || typeof def !== 'object') continue;
      const type = (def as { type?: unknown }).type;
      if (typeof type === 'string' && FILE_REFERENCE_TYPES.has(type)) continue;
      lines.push(
        `  • records[${index}]: \`${key}\` is a \`${String(type)}\` field, and \`seedFile(...)\` writes only a file field.`,
      );
    }
  });
  if (lines.length === 0) return;
  throw new Error(
    `defineSeed('${objectDef.name}'): seedFile(...) written into a field that does not store a file.\n`
    + 'A seed file reference stores a file the package ships, so it goes only into a field of type '
    + `${[...FILE_REFERENCE_TYPES].map((t) => `\`${t}\``).join(', ')}.\n\n`
    + `${lines.join('\n')}\n\n`
    + 'Write the value the field stores instead, or move the reference to the file field it was meant for.',
  );
}

/**
 * Type-safe factory for creating seed definitions. Every record key is checked
 * against the object definition passed in, twice:
 *
 * - **At compile time**, for a record written as an object literal directly in
 *   `records`: its keys must be the object's declared `fields` or a system
 *   column the platform can inject (`created_at`, `owner_id`, … — see
 *   {@link SeedRecord}), and a reference field (lookup/master_detail) takes the
 *   natural-key string the loader resolves (see {@link SeedFieldValue}). This
 *   is TypeScript's excess-property check, so it sees only fresh literals on an
 *   object whose field keys are literal (`ObjectSchema.create()`): a record
 *   from a variable, a `.map()` or a spread, and an object typed `ServiceObject`,
 *   are not checked here.
 * - **When it runs** (module load: `os validate`, `os build`, boot), for every
 *   record whatever its shape: each key must be a field the object declares or
 *   a system column the platform injects on THIS object
 *   ({@link resolveInjectedSystemColumns}). A key that is neither is refused,
 *   naming the object, the record and the key, with a near-miss suggestion.
 *
 * The keys of {@link SeedSchema.shape.columns} are held to the same set, both
 * times ({@link SeedColumns}).
 *
 * A `dependsOn` that names the dataset's own object is refused when it runs
 * ({@link SeedSchema.shape.dependsOn}).
 *
 * A `seedFile(path)` value is refused when it runs on a field that is not a
 * file field (`file`, `image`, `avatar`, `video`, `audio`) — see
 * {@link SeedSchema.shape.files} for how the bytes reach the loader.
 *
 * @example
 * ```ts
 * export const leadSeed = defineSeed(Lead, {
 *   externalId: 'email',
 *   columns: { lead_source: { applyOn: 'create' } }, // ✅ written when the row is created, kept on replay
 *   records: [
 *     { first_name: 'Alice', lead_source: 'web' },   // ✅ type-checked
 *     { source: 'web' },                              // ❌ compile error (unknown field), and refused when it runs
 *     { first_name: 'Bob', created_at: cel`daysAgo(3)` }, // ✅ an injected system column
 *     { first_name: 'Bob', account: 'Acme Corp' },   // ✅ reference by natural key
 *     { first_name: 'Bob', account: { externalId: 'Acme Corp' } }, // ❌ object not allowed
 *     { first_name: 'Eve', resume: seedFile('fixtures/eve-resume.pdf') }, // ✅ a file the package ships
 *   ],
 * });
 * ```
 */
export function defineSeed<
  const TObj extends { name: string; fields: Record<string, unknown> }
>(
  objectDef: TObj,
  config: Omit<Seed, 'object' | 'records' | 'columns'> & {
    records: Array<SeedRecord<TObj['fields']>>;
    columns?: SeedColumns<TObj['fields']>;
  }
): Seed {
  const seed = SeedSchema.parse({ ...config, object: objectDef.name });
  assertSeedKeysDeclared(objectDef, seed.records, seed.columns);
  assertSeedFilesOnFileFields(objectDef, seed.records);
  assertSeedNotDependingOnItself(objectDef, seed.dependsOn);
  return seed;
}

/**
 * The call-time half of the load's `dependsOn` refusals: the one a dataset
 * can be judged on alone. A dataset that names its own object asks to load
 * after itself, which no order satisfies. The other two refusals (a name no
 * dataset of the load seeds, an edge that closes a cycle) need the whole load,
 * so only the seed loader can make them.
 */
function assertSeedNotDependingOnItself(
  objectDef: { name: string },
  dependsOn: readonly string[] | undefined,
): void {
  if (!dependsOn?.includes(objectDef.name)) return;
  throw new Error(
    `defineSeed('${objectDef.name}'): dependsOn names the dataset's own object '${objectDef.name}'. ` +
      'A dataset cannot load after itself: list the other seeded objects its hooks read, or drop the entry.',
  );
}
