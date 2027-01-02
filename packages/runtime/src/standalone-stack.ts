// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Standalone (runtime-only) stack factory.
 *
 * Builds the minimal plugin list for embedding ObjectStack in another
 * framework: the declared `default` datasource + Metadata + ObjectQL, plus
 * AppPlugin if a compiled artifact is available. No authentication, no Studio
 * data, no control plane — REST routes are served unauthenticated.
 *
 * The `default` datasource is a DECLARATION (ADR-0062 D1, #3826): this stack
 * translates the database URL into a datasource definition and
 * `DefaultDatasourcePlugin` connects it at boot through the same
 * `DatasourceConnectionService` used for declared/runtime datasources.
 *
 * Auto-detects the appropriate driver from the database URL scheme:
 *   - `postgres[ql]://`, `pg://` → SqlDriver (pg)
 *   - `mysql[2]://`             → SqlDriver (mysql2)
 *   - `libsql://`, `http(s)://*.turso.*` → TursoDriver (optional `@objectstack/driver-turso`)
 *   - `file:` / `sqlite://` (alias, #6469) / no scheme → SqlDriver (better-sqlite3);
 *     the bare `:memory:` is SQLite's own in-memory database
 *
 * `memory://` and `mingo://` are RECOGNISED and REFUSED: they name the
 * in-memory (mingo) engine, which is no longer a boot store — it refuses every
 * tenant-scoped read, so a server booted on it answered data requests with 503.
 * The spec's driver table withdrew the engine's spellings from its selection
 * face, and both hosts refuse the two schemes with one sentence naming the
 * SQLite replacements ({@link retiredMemoryEngineMessage}). Recognising
 * `mingo://` here, where it used to fall to the unsupported-scheme refusal, is
 * what makes this host and the CLI answer it alike: the CLI's inference has
 * always classified both schemes as the one engine.
 *
 * `mongodb://` and `mongodb+srv://` are RECOGNISED and REFUSED in the same
 * places: the platform no longer supports MongoDB. The refusal names PostgreSQL
 * and MySQL and the page on moving the data (`retiredMongodbDriverMessage`).
 *
 * Unknown URL schemes throw — we never silently fall back to sqlite, since
 * that historically created bogus directories on disk (e.g. `mongodb:/`)
 * when an unsupported URL was treated as a file path. The SAME refusal now
 * covers an unknown `OS_DATABASE_DRIVER` value (commit cfb549db8): that env var used to be
 * a bare `as` cast, so a typo — or `mysql` before this stack could dispatch it
 * — fell through the driver chain's trailing `else` into SQLite without a word.
 *
 * NOTE: `libsql://` / Turso support comes from `@objectstack/driver-turso`,
 * which lives in THIS repository (`packages/drivers/driver-turso`) since #4645
 * but is an OPTIONAL install: it drags `@libsql/client` plus native bindings,
 * which a default install of a stack that never talks to libSQL should not pay
 * for. So this stack loads it lazily, through the driver-factory seam
 * `DefaultDatasourcePlugin` exposes for exactly this case
 * (`turso-driver-factory.ts`), and fails LOUDLY with the install command when
 * the package is absent — never a silent step-down to SQLite (#3276). This is
 * the same shape and the same ruling the CLI's `os serve`/`os start` path landed
 * under (#5602 / PR #5819); before #5820 the two disagreed, and one
 * `OS_DATABASE_URL=libsql://…` booted under `os start` while `os migrate` — which
 * comes through here — refused it as an unsupported scheme.
 *
 * NOTE: `mysql://` is the same family with none of the optional-package weight
 * (commit cfb549db8). The CLI has classified it as `mysql` since forever
 * (`inferDriverTypeFromUrl`), the SHARED factory has always been able to build
 * it (`kind === 'mysql'` → SqlDriver on `mysql2`), and only this file was
 * missing the arm — so one `OS_DATABASE_URL=mysql://…` booted under `os start`
 * and died under `os migrate` with `Unsupported database URL scheme`, exactly
 * the #5820 split with a different scheme. Nothing lazy is needed here: the
 * definition goes straight to `DefaultDatasourcePlugin` and the shared factory
 * builds it like postgres.
 */

import { resolve as resolvePath } from 'node:path';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { z } from 'zod';
import { stampSearchPinyinEnabled } from '@objectstack/types';
import { resolveArtifactCollections } from './artifact-collections.js';
import {
    DATABASE_DRIVER_SELECTION_ALIASES,
    DATABASE_DRIVER_SELECTION_IDS,
    driverHasLocalDefault,
    CREDENTIAL_URL_QUERY_PARAM_NAMES,
    redactUrlCredentials,
    resolveDatabaseDriverId,
} from '@objectstack/spec/data';
import { PLATFORM_CAPABILITY_PROVIDERS } from '@objectstack/spec/kernel';
import type { StackServerConfig } from '@objectstack/spec/system';
import {
    namesRetiredMongodbDriver,
    retiredMongodbDriverMessage,
    type IDatasourceDriverFactory,
} from '@objectstack/service-datasource';
import { loadArtifactBundle, isHttpUrl } from './load-artifact-bundle.js';
import { makeDirectorySync } from './make-directory.js';
import { loadTursoDriverFactory } from './turso-driver-factory.js';
import { devAutoMigrateConfig } from './dev-auto-migrate.js';
import { OrganizationOwnershipBirthMarkerPlugin } from './organization-ownership-boot-guard.js';
import { FormTypeSwitchBirthMarkerPlugin } from './form-type-switch-boot-guard.js';
import {
    namesRetiredMemoryEngine,
    resolveProjectDatabaseUrl,
    retiredMemoryEngineMessage,
    type ProjectDatabaseUrlSource,
} from './resolve-project-database.js';

/**
 * Resolve the ObjectStack home directory used to store cwd-independent
 * runtime data (default sqlite database, downloaded marketplace apps,
 * installed plugin cache).
 *
 * Resolution order:
 *   1. `OS_HOME` env var (absolute path; `~` expanded)
 *   2. `~/.objectstack` (cross-platform user-home default)
 *
 * The directory is created lazily by callers that actually write to it
 * (e.g. the sqlite driver's `mkdirSync(...)`); this helper does not
 * touch the filesystem.
 */
export function resolveObjectStackHome(): string {
    const raw = process.env.OS_HOME?.trim();
    if (raw && raw.length > 0) {
        if (raw.startsWith('~')) return resolvePath(homedir(), raw.slice(1).replace(/^[/\\]/, ''));
        return resolvePath(raw);
    }
    return resolvePath(homedir(), '.objectstack');
}

/**
 * The driver kinds a standalone boot can dispatch — the ONE list, and the only
 * one (commit cfb549db8), now shared with the CLI rather than merely singular here (commit e2798fab7).
 *
 * Three consumers read it and every one of them used to carry its own answer:
 * the `databaseDriver` config key (a zod enum that rejected loudly), the
 * `OS_DATABASE_DRIVER` env var (a bare `as` cast that validated nothing, so an
 * unknown value fell through the dispatch chain's trailing `else` into SQLite),
 * and the `ResolvedDriverKind` union (a hand-written third copy). Commit cfb549db8 made
 * them one declaration.
 *
 * What commit cfb549db8 could not fix from inside this file is that the CLI had a FOURTH
 * answer. This enum listed canonical spellings only, while
 * `packages/cli/src/utils/storage-driver.ts` accepted `pg`, `mysql2`, `mongo`,
 * `libsql`, `wasm`, `sql`, `mingo`, … — measured on `main`, **10 of 21 spellings
 * disagreed**, so `OS_DATABASE_DRIVER=pg` booted under `os start` and was
 * refused here. The enum's VALUES are therefore no longer written here either:
 * they come from `@objectstack/spec`, the one driver vocabulary both hosts
 * read, and the accepted spellings are that table's aliases via
 * {@link resolveExplicitDriver}. A driver added to the spec table appears on
 * both hosts at once, which is the only shape in which this fork cannot
 * re-open.
 *
 * The values are the table's SELECTION face reduced to canonical ids
 * (`DATABASE_DRIVER_SELECTION_IDS`), not every id it ships a config contract
 * for (`BUILTIN_DRIVER_IDS`). The two differed for the first time when the
 * in-memory engine was withdrawn as a boot store: `memory` keeps its config
 * contract, so a stored `datasource.driver: memory` still parses, but no boot
 * door accepts it. Enumerating the contract face here would have kept offering
 * an id every door of this stack refuses. The TYPE is still the contract
 * union, because the URL detection below classifies the engine's schemes as
 * `memory` before {@link refuseRetiredEngine} refuses them. `mongodb` has
 * left the selection face the same way.
 */
export const StandaloneDatabaseDriverSchema = z.enum(DATABASE_DRIVER_SELECTION_IDS);

/**
 * The `databaseDriver` CONFIG key's schema — an alias-accepting front door onto
 * {@link StandaloneDatabaseDriverSchema} (commit e2798fab7).
 *
 * `databaseDriver` and `OS_DATABASE_DRIVER` are two spellings of one decision,
 * so accepting `pg` from the environment and refusing it from a programmatic
 * config would just relocate the fork this card closes to inside a single host.
 * Both doors now resolve through the spec table's selection face and both
 * produce a CANONICAL id, so everything downstream still branches on one value
 * per driver.
 */
const DatabaseDriverSelectionSchema = z.string().transform((raw, ctx) => {
    const id = resolveDatabaseDriverId(raw);
    if (!id) {
        ctx.addIssue({ code: 'custom', message: unsupportedDriverMessage(raw, 'databaseDriver') });
        return z.NEVER;
    }
    return id;
});

/**
 * The refusal for a driver selection no builtin claims — one sentence, both
 * doors, enumerating the spellings that actually work rather than a list
 * maintained beside them.
 */
function unsupportedDriverMessage(raw: string, source: 'OS_DATABASE_DRIVER' | 'databaseDriver'): string {
    // A spelling of the retired in-memory engine is not a typo, and "Supported
    // drivers: …" would not tell the operator what replaced it — so it gets the
    // retirement's own sentence, the same one every other memory door gives.
    if (namesRetiredMemoryEngine(raw)) {
        return `[StandaloneStack] ${retiredMemoryEngineMessage(`${source} "${raw}"`)}`;
    }
    if (namesRetiredMongodbDriver(raw)) {
        return `[StandaloneStack] ${retiredMongodbDriverMessage(`${source} "${raw}"`)}`;
    }
    return (
        `[StandaloneStack] Unsupported ${source} value: "${raw}". ` +
        `Supported drivers: ${DATABASE_DRIVER_SELECTION_ALIASES.join(', ')}. ` +
        `Booting on the SQLite default instead would silently ignore the driver you asked for ` +
        `and write into a local database. Fix the value, or unset it ` +
        `to let the OS_DATABASE_URL scheme select the driver.`
    );
}

export const StandaloneStackConfigSchema = z.object({
    databaseUrl: z.string().optional(),
    /**
     * The project's declared default datasource that the URL named here
     * (`databaseUrl`, or `OS_DATABASE_URL`) was already resolved from. For a
     * host that resolved it and hands the URL on: `os start` and `os dev`
     * resolve the project's database once and pass their `serve` child only a
     * URL, which on its own cannot be told from one an operator typed.
     *
     * The boot then reads that datasource's credential slot
     * (`OS_DATASOURCE_<NAME>_PASSWORD`) as it does when it resolves the
     * declaration itself. Pass the resolution's own `credentialDatasource`,
     * never an authored name; a URL that carries a password is opened as it
     * is. Ignored when this boot resolves the declaration itself.
     */
    databaseUrlDatasource: z.string().optional(),
    /**
     * `true` when the URL named here (`databaseUrl`, or `OS_DATABASE_URL`) is
     * one the host resolved from the project itself, its declared default
     * datasource or its default database file, and only hands on. `os start`
     * and `os dev` set it for their `serve` child.
     *
     * Without it the URL is an operator's choice, which wins over the default
     * datasource the project declares: every object a `{ default: true }`
     * `datasourceMapping` rule covers is kept in the named database. Ignored
     * when this boot resolves the project's database itself.
     *
     * It decides who answers for a PostgreSQL connection too: an operator's
     * URL reads the `PG*` variables of the process, the project's does not.
     */
    databaseUrlFromProject: z.boolean().optional(),
    /**
     * The project's declared default datasource that the URL named here was
     * resolved from, also when the declaration brings its own credential and
     * `databaseUrlDatasource` is therefore absent. Same hosts, same reason. A
     * PostgreSQL connection then reads nothing of the process environment.
     * Ignored when this boot resolves the declaration itself.
     */
    databaseUrlDeclared: z.string().optional(),
    /**
     * libSQL/Turso JWT, read ONLY by the `turso` kind — every other kind carries
     * its credentials inside the URL. Falls back to `OS_DATABASE_AUTH_TOKEN`,
     * then to the vendor's own `TURSO_AUTH_TOKEN` (the same pair `os serve`
     * reads, and the same pair `--database-auth-token` forwards into).
     */
    databaseAuthToken: z.string().optional(),
    databaseDriver: DatabaseDriverSelectionSchema.optional(),
    environmentId: z.string().optional(),
    artifactPath: z.string().optional(),
    /**
     * Project root directory. When set (typically by the CLI after locating
     * `objectstack.config.ts`), the default sqlite database is placed under
     * `<projectRoot>/.objectstack/data/objectstack.db` — the UNIFIED default
     * every command resolves since #6469 (legacy `dev.db` / `standalone.db`
     * are still compat-read, see `resolve-project-database.ts`) — instead of
     * the global `~/.objectstack/data/objectstack.db`, and the metadata
     * FileSystemRepository roots at `<projectRoot>/.objectstack/metadata`.
     * This keeps per-project data scoped to the project folder so different
     * examples / apps don't share a single database by accident.
     *
     * Both halves matter: until #4065 only the database honoured it while the
     * metadata repository still used `process.cwd()`, so a boot whose
     * projectRoot pointed elsewhere silently wrote `.objectstack/metadata/`
     * into the current directory.
     *
     * Explicit `databaseUrl` / `OS_DATABASE_URL` / `OS_HOME` still take
     * precedence over this default.
     */
    projectRoot: z.string().optional(),
    /**
     * Dev gate for the sqlite driver factory's native-better-sqlite3 → wasm
     * step-down (#2229). When omitted, defaults to
     * `process.env.NODE_ENV === 'development'`. In production a native load
     * failure is NOT silently swapped for wasm (fail-closed).
     *
     * An EXPLICIT `true` also arms the dev schema self-heal on the `default`
     * datasource (`autoMigrate: 'safe'` for the SQL kinds, #21733 — decided in
     * `dev-auto-migrate.ts`). The `NODE_ENV` default does not: the serving
     * boots (`os dev` / `os serve` / `os start`) always pass this key, and the
     * one-shot command boot (`bootSchemaStack`) never does, so a one-shot
     * command cannot apply drift its operator never confirmed, whatever
     * `NODE_ENV` says.
     */
    dev: z.boolean().optional(),
    /**
     * Suppress the artifact's inline boot seed (#3917). Set by every one-shot
     * CLI boot (`bootSchemaStack`, #21391), apply and delete modes included,
     * so the boot cannot write demo rows into the operator's live database.
     * The seed's upserts rewrite every seeded row on each boot, and no command
     * the operator ran asked for that. Seeding stays with the serving boots.
     */
    skipSeedData: z.boolean().optional(),
    /**
     * What this boot does when the default sqlite database file does not
     * exist yet (#6743). `'empty-in-memory'` opens an ephemeral database
     * instead of creating the file, and suppresses the host's `mkdir` of the
     * state directory with it — so a read-only boot on a never-started
     * project leaves the filesystem exactly as it found it. Defaults to
     * `'create'`.
     *
     * ⚠️ READ-ONLY BOOTS ONLY. This is NOT implied by `skipSeedData` /
     * `deferSchemaDdl`, and deliberately so: `os migrate apply` boots deferred
     * too and then FLUSHES the deferred DDL once the operator confirms, so it
     * needs a real file. `os migrate plan` never writes and is the caller this
     * exists for.
     */
    sqliteAbsentFile: z.enum(['create', 'empty-in-memory']).optional(),
    /**
     * [#9380] Does this boot arm the `kernel:ready` platform-table repair
     * migrations (#8629's `sys_setting` row-identity index, #8686's seed/API
     * tenancy backfill)?
     *
     * Defaults to `true`, and that default is the fix: a standalone kernel
     * OWNS its local platform tables, which is what the gate in
     * `assembleMetadataProtocol` always meant to say. It used to deduce that
     * from `environmentId === undefined`, and `createStandaloneStack` below
     * stamps `'env_local'` on every boot — so the block never ran and #8686's
     * "covers every existing deployment" half covered no self-hosted install
     * at all.
     *
     * Set `false` for a boot that must not repair anything behind the
     * operator's back. `bootSchemaStack` (the CLI's ONE one-shot boot funnel)
     * passes `false` for every command it boots: those are mostly
     * dry-run-by-default report commands, and a repair that fires under them
     * destroys the very evidence they were run to collect
     * (`packages/cli/src/commands/migrate/duplicates.integration.test.ts`
     * pins byte-identical-after-run). The serving boots — `os dev`,
     * `os serve`, `os start` — take the default and repair, which is the one
     * boot an operator starts in order to RUN the install.
     */
    runPlatformMigrations: z.boolean().optional(),
    /**
     * [#21391] Does this boot ARM the ADR-0057 lifecycle sweep (rotation,
     * retention reaping, archiving, and the #4551 reference audit that rides
     * the same clock)?
     *
     * Defaults to `true`: a serving boot owns its data's lifecycle, and the
     * sweep is how a declared retention is enforced at all.
     *
     * Set `false` for a boot that exits before the sweep's first run is due.
     * `bootSchemaStack` (the CLI's one-shot boot funnel) passes `false` for
     * every `os migrate *` / `os meta *` / `os secret *` / `os storage *`
     * command. Before this key, the guarantee that such a boot never swept was
     * a timing fact: the first sweep waits `DEFAULT_LIFECYCLE_INITIAL_DELAY_MS`
     * on an unref'd timer, so the one-shot was expected to exit first. With
     * `false` the sweep is never armed (`ObjectQLPlugin`'s `lifecycle.enabled`),
     * which makes it a structural fact. `enabled` is the service's master
     * switch, so an explicit `sweep()` on such a boot is inert too: it returns
     * an empty report and reads nothing.
     */
    armLifecycleSweep: z.boolean().optional(),
    /**
     * [#22371] Does this boot read `sys_metadata` back into the registry
     * (`ObjectQLPlugin`'s `hydrateMetadataFromDb`)?
     *
     * Defaults to `true`, the answer every serving boot needs (see the note at
     * the `ObjectQLPlugin` construction below: an object authored at runtime
     * must survive a restart).
     *
     * Set `false` for a boot that must see the deployment's PACKAGES and
     * nothing the environment stored over them. One caller does today:
     * `os migrate security-catalog-overlays`, the offline step that lists and
     * deletes the environment-wide rows the cold boot's catalog check refuses
     * (ADR-0048 N.3). That check judges what hydration wrote, so a boot of such
     * a deployment that hydrates is refused before the step can run; one that
     * hydrates nothing meets an empty environment half and comes up, and the
     * step reads the rows itself (maintainer ruling letter B on #22371, record
     * 6074838935: "without a server, without hydration, and without the boot
     * the refusal stops").
     *
     * ⛔ Only `false` changes anything: the option's own caution is about
     * turning hydration ON, and this function keeps it on unless told.
     */
    hydrateMetadataFromDb: z.boolean().optional(),
    /**
     * [#23816] Boot with schema sync SKIPPED: the `ObjectQLPlugin` option the
     * `OS_SKIP_SCHEMA_SYNC=1` posture names, passed explicitly. The engine then
     * runs no CREATE TABLE / ALTER TABLE and tells each driver its objects
     * DDL-free (`registerObjectMetadata`), which is all the coercion registries
     * and drift detection need.
     *
     * Unset, the plugin keeps reading `OS_SKIP_SCHEMA_SYNC` exactly as before,
     * so every serving boot is unchanged. `bootSchemaStack` sets it for one
     * case only: a command that asked for deferred DDL against a datasource
     * whose transport cannot defer it (the Turso REMOTE transport), and that
     * declared that a boot with no schema sync serves it as well
     * (`os migrate organization-ownership`).
     */
    skipSchemaSync: z.boolean().optional(),
});

export type StandaloneStackConfig = z.input<typeof StandaloneStackConfigSchema>;

export interface StandaloneStackResult {
    plugins: any[];
    /**
     * The environment-scoping decision for a standalone host, and the ONLY
     * `api` keys this builder decides (`mergeBootConfig` in packages/cli
     * merges the rest per key, so an author's other `api` declarations
     * survive).
     *
     * `projectResolution` is `'auto'` — a member of the declared enum
     * (`RestApiConfigSchema`, `packages/spec/src/api/rest-server.zod.ts`) —
     * and NOT the `'none'` this shipped until #11999. `'none'` was never a
     * declared value; it read as "no scoping at all" and got `'auto'`'s
     * behaviour by fallthrough, because every reader that acts on this key
     * is gated on `enableProjectScoping` first:
     *
     *   - `RestServer.registerRoutes` takes the `else` arm and never looks;
     *   - `mountAndRecordDirectRoutes` mounts `[versionedBase]` and never looks;
     *   - `DispatcherPlugin`'s two `enableProjectScoping && … === 'required'`
     *     guards short-circuit.
     *
     * So with `enableProjectScoping: false` the strategy really is moot for
     * ROUTING — which is why this migrates to a declared value rather than
     * teaching the enum a fourth member. But it is not moot for the
     * ADVERTISEMENT: `RestServer`'s discovery handler copies this value into
     * `discovery.scoping.resolution` unconditionally, and `DiscoverySchema`
     * declares that field as the same three-member enum. Shipping `'none'`
     * therefore published a discovery payload that the platform's own schema
     * rejects, on every `os serve` boot. `'auto'` is what the routing already
     * did and what the advertisement is allowed to say.
     */
    api: { enableProjectScoping: false; projectResolution: 'auto' };
    /**
     * Top-level metadata copied from the loaded artifact bundle (when an
     * artifact was successfully loaded). These are surfaced so callers
     * that wrap this result as a `defineStack()`-shaped config (e.g. the
     * CLI's `serve` command without a host `objectstack.config.ts`) can
     * still drive tier resolution, capability detection and driver
     * auto-registration off the artifact's declarations.
     */
    requires?: string[];
    objects?: any[];
    manifest?: any;
    /**
     * The stack's `i18n` config as compiled into the artifact. Surfaced so a
     * caller wrapping this result as a `defineStack()`-shaped config (the CLI
     * artifact-serve path) drives the SAME locale-gated decisions the
     * config-load path drives — notably the pinyin-search default
     * (`stampSearchPinyinEnabled`, #3955). The boot itself already stamps the
     * decision; this keeps the surfaced config shape complete for consumers
     * that re-derive it.
     */
    i18n?: any;
    /**
     * App-declared RBAC metadata, surfaced so the CLI (`serve`/`dev`/`start`)
     * can wire it without a host `objectstack.config.ts`. The `serve` command
     * reads `permissions[]` to honour an app-declared default profile
     * (ADR-0056 D7 — `appDefaultPermissionSetName` → SecurityPlugin
     * `fallbackPermissionSet`). Without these the artifact-serve path silently
     * fell back to the built-in `member_default` (owner-only), so an
     * `isDefault` profile declared purely in app metadata was ignored under
     * `objectstack dev`.
     *
     * These are NOT organization roles: the `sys_member.role` vocabulary is
     * closed (ADR-0108). A declared position is distributed through
     * `sys_user_position` or an invitation's placement (ADR-0105 D8).
     */
    permissions?: any[];
    positions?: any[];
    /**
     * [ADR-0161 K8 item 12] The artifact's `knowledge_source` items. Surfaced,
     * with every other collection a `PLATFORM_CAPABILITY_PROVIDERS` row names
     * as its `mountedBy` (see {@link stackItemMountCollections}), so a caller
     * wrapping this result as a `defineStack()`-shaped config (the CLI
     * artifact-serve path) mounts the capability those items mount
     * (`stackItemCapabilities`, `@objectstack/core`), exactly as the
     * config-load path does. Without it a stack served from its artifact alone
     * held inert sources unless it also listed `requires: ['knowledge']`.
     */
    knowledgeSources?: any[];
}

/**
 * [ADR-0161 K8 item 12] The stack collections whose items mount a capability:
 * every `mountedBy.collection` of `PLATFORM_CAPABILITY_PROVIDERS`
 * (`@objectstack/spec`), read off the table so a later row is surfaced by
 * {@link createStandaloneStack} with no edit here. Today `knowledgeSources`.
 */
function stackItemMountCollections(): string[] {
    const collections: string[] = [];
    for (const row of Object.values(PLATFORM_CAPABILITY_PROVIDERS)) {
        const collection = row.mountedBy?.collection;
        if (collection !== undefined && !collections.includes(collection)) collections.push(collection);
    }
    return collections;
}

type ResolvedDriverKind = z.infer<typeof StandaloneDatabaseDriverSchema>;

/**
 * The `<scheme>://` a database URL opens with, or `undefined` when it has none.
 *
 * Every refusal in this host that is about a URL names THIS, never the URL.
 * The URL is where the postgres / mysql / mongodb credentials ride
 * (`user:password@host`, `?authToken=…`), and these refusals are printed to
 * the console and the boot log on the way out, which a deployment may ship to
 * a log aggregator. A scheme is letters, digits and `+ - .` up to the first
 * `://`, so it cannot hold a userinfo, a host, a path or a query: naming it
 * cannot echo a credential, whatever the rest of the URL carries.
 */
function urlSchemeOf(dbUrl: string): string | undefined {
    return /^[a-z][a-z0-9+.-]*:\/\//i.exec(dbUrl)?.[0];
}

/**
 * The scheme a database URL opens with — its `<scheme>://` ({@link urlSchemeOf})
 * or an OPAQUE scheme, two or more characters and a `:` with no `//`
 * (`jdbc:`, `redis:`) — or `undefined` when it has neither and so is a path.
 *
 * A single letter and a `:` is a Windows drive (`C:\data\app.db`,
 * `C:/data/app.db`), never a scheme. An opaque scheme ends at its FIRST `:`, so
 * like a `<scheme>://` it cannot hold a userinfo, a host or a path, and a
 * refusal may name it. ONE answer for the two places this host asks whether a
 * value is a path: the URL classification ({@link detectDriverFromUrl}) and the
 * SQLite filename rule an explicit selection meets instead
 * ({@link sqliteFilenameFromUrl}). The CLI host draws the same line
 * (`inferDriverTypeFromUrl` in `utils/storage-driver.ts`), and
 * `driver-vocabulary-parity.test.ts` holds the hosts equal.
 */
function schemeOf(dbUrl: string): string | undefined {
    return urlSchemeOf(dbUrl) ?? /^[a-z][a-z0-9+.-]+:/i.exec(dbUrl)?.[0];
}

function detectDriverFromUrl(dbUrl: string): ResolvedDriverKind {
    // The in-memory (mingo) engine's two schemes — character-for-character the
    // CLI's `inferDriverTypeFromUrl` regex, for the reason the mysql and turso
    // arms below give. Classified here and REFUSED by the caller
    // ({@link refuseRetiredEngine}), which knows where the URL came from
    // and so can name the cause; `mingo://` used to fall to the unsupported-
    // scheme refusal below while the CLI classified it as this engine.
    if (/^(memory|mingo):\/\//i.test(dbUrl)) return 'memory';
    if (/^(postgres(ql)?|pg):\/\//i.test(dbUrl)) return 'postgres';
    // MySQL / MariaDB (commit cfb549db8). Character-for-character the regex the CLI uses
    // (`utils/storage-driver.ts` `inferDriverTypeFromUrl`), for the same reason
    // the turso arm below copies its spellings: the two functions answer the
    // same question about the same `OS_DATABASE_URL`, so any divergence IS the
    // bug — `os start` booting a URL `os migrate` refuses. Unlike turso this
    // needs no optional package: the shared factory's `mysql` arm builds a
    // SqlDriver on `mysql2`, which `@objectstack/driver-sql` already ships.
    if (/^mysql2?:\/\//i.test(dbUrl)) return 'mysql';
    // Classified here and refused by the caller, like the in-memory engine.
    if (/^mongodb(\+srv)?:\/\//i.test(dbUrl)) return 'mongodb';
    // libSQL / Turso (#5820). The same two spellings the CLI classifies as
    // `turso` (`utils/storage-driver.ts` `inferDriverTypeFromUrl`, #5602) — kept
    // identical on purpose: this function and that one answer the same question
    // for the same `OS_DATABASE_URL`, and until #5820 they disagreed, so
    // `os start` booted a libSQL URL that `os migrate` refused. The driver is
    // built from the OPTIONAL `@objectstack/driver-turso` package; when it is
    // missing the boot fails loudly with the install command instead of
    // stepping down to SQLite (#3276).
    if (/^libsql:\/\//i.test(dbUrl)) return 'turso';
    if (/^https?:\/\//i.test(dbUrl) && /\.turso\./i.test(dbUrl)) return 'turso';
    if (/^wasm-sqlite:\/\//i.test(dbUrl)) return 'sqlite-wasm';
    // A `*.wasm.db` file name selects the WASM engine only for a FILE: a
    // `file:` URL or a value with no scheme (both returns below). Tested ahead
    // of the scheme checks, it rescued a scheme nothing recognises
    // (`redis://h/x.wasm.db`) into a SQLite file at a path made of the URL.
    const wasmFile = /\.wasm\.db$/i.test(dbUrl);
    if (/^file:/i.test(dbUrl)) return wasmFile ? 'sqlite-wasm' : 'sqlite';
    // What is left with a scheme is refused, by the header's rule:
    //  - an unrecognised `<scheme>://` (`redis://…`);
    //  - an OPAQUE scheme, two or more characters and a `:` with no `//`
    //    (`jdbc:postgresql://…`, `redis:h`). These used to read as a bare path
    //    and open a SQLite file at a path made of the URL
    //    (`./jdbc:postgresql:/127.0.0.1:5999/db`), the bogus directory the
    //    rule exists to prevent.
    // A single letter and a `:` is a Windows drive (`C:\data\app.db`,
    // `C:/data/app.db`), not a scheme, and stays a path. The CLI host draws the
    // same line (`inferDriverTypeFromUrl` in `utils/storage-driver.ts`), and
    // `driver-vocabulary-parity.test.ts` holds the two equal.
    const scheme = schemeOf(dbUrl);
    // Bare path without a scheme — treat as a sqlite file path.
    if (!scheme) return wasmFile ? 'sqlite-wasm' : 'sqlite';
    // Names the scheme, never the URL ({@link urlSchemeOf}). An opaque scheme
    // ends at its FIRST `:`, so it cannot hold a userinfo, a host or a path
    // either.
    throw new Error(
        `[StandaloneStack] Unsupported database URL scheme "${scheme}". ` +
        `Supported schemes: postgres://, pg://, mysql://, mysql2://, ` +
        `libsql:// (optional @objectstack/driver-turso), file: ` +
        `(sqlite:// is accepted as an alias of file:; :memory: is SQLite's in-memory database)`
    );
}

/**
 * The explicit driver selection for this boot, or `undefined` when none was made.
 *
 * Two sources, ONE vocabulary (commit cfb549db8). `cfg.databaseDriver` has always been
 * parsed by {@link StandaloneDatabaseDriverSchema}; `OS_DATABASE_DRIVER` was
 * `process.env.OS_DATABASE_DRIVER?.trim() as ResolvedDriverKind` — an assertion,
 * which checks nothing at runtime. An unknown value therefore reached the
 * dispatch chain in `createStandaloneStack`, matched no arm, and landed in the
 * trailing `else`: SQLite, silently. `OS_DATABASE_DRIVER=mysql` (a value the
 * CLI advertises and `content/docs/deployment/environment-variables.mdx` lists)
 * with no URL set therefore created a local `standalone.db` while the operator
 * believed they were talking to MySQL — the #3276 class exactly, and with a URL
 * set it surfaced as the doubly-misleading "sqlite driver was selected but the
 * URL does not look like a file path" for an operator who never selected sqlite.
 *
 * So the env value is parsed by the same schema and an unrecognised one is
 * refused LOUDLY, naming the legal values. The value is lower-cased first, for
 * the same reason the regexes above are copied verbatim from the CLI: the CLI's
 * reader of this very variable does `(explicitDriver ?? '').toLowerCase().trim()`,
 * and a case-sensitive reader here would re-open the divergence this issue is
 * about, one notch narrower. The accepted VOCABULARY is unchanged either way —
 * it is the enum, and nothing else.
 */
function resolveExplicitDriver(
    cfg: z.output<typeof StandaloneStackConfigSchema>,
): ResolvedDriverKind | undefined {
    if (cfg.databaseDriver) return cfg.databaseDriver;
    const raw = process.env.OS_DATABASE_DRIVER?.trim();
    if (!raw) return undefined;
    // Commit e2798fab7: the ACCEPTED SPELLINGS are the spec table's selection aliases, not
    // this file's canonical list. Lower-casing stays for the reason commit cfb549db8 gave —
    // the CLI's reader of this same variable lower-cases — and is now redundant
    // with `resolveDatabaseDriverId`'s own normalization rather than the only
    // normalization there is.
    const id = resolveDatabaseDriverId(raw);
    if (id) return id;
    throw new Error(unsupportedDriverMessage(raw, 'OS_DATABASE_DRIVER'));
}

/**
 * Refuse a driver whose database lives somewhere this process cannot guess when
 * nothing named where that is (fork 2 of commit e2798fab7).
 *
 * The URL ladder always produces SOMETHING — its last rung is the unified
 * default file — so before this check a `postgres`/`mysql`/`turso`
 * selection with no URL anywhere was handed `file:<state dir>/data/objectstack.db`
 * and failed inside the driver, two layers from the cause, with a message about
 * a file for an operator who asked for a server. (The CLI's mirror of this bug
 * guessed differently — `url: undefined` into `pg` — which is why the ruling makes both
 * sides refuse instead of making the two guesses agree.)
 *
 * Only the FALLBACK rungs are refused. A URL that came from `--database`,
 * `OS_DATABASE_URL`/`DATABASE_URL`/`TURSO_DATABASE_URL`, or the project's own
 * declared default datasource is a statement about where the database is, and a
 * `file:` DSN handed to postgres by an operator who typed it is their business,
 * not a guess of ours.
 */
function assertUrlNamedForRemoteDriver(
    driver: ResolvedDriverKind,
    source: ProjectDatabaseUrlSource,
): void {
    if (driverHasLocalDefault(driver)) return;
    if (source !== 'unified-default' && source !== 'legacy-file') return;
    throw new Error(
        `[StandaloneStack] The \`${driver}\` driver was selected but no database URL was given, ` +
        `and ${driver} has no local default to fall back on — its database lives on a server or ` +
        `endpoint this process cannot guess. Set OS_DATABASE_URL (or --database) to it. ` +
        `Falling back to the local SQLite file instead would connect you to a database you never ` +
        `named, and every write would land in the wrong place.`
    );
}

/** Every kind a boot can actually open — the resolution's answer once the retired engines are refused. */
type BootDriverKind = Exclude<ResolvedDriverKind, 'memory' | 'mongodb'>;

/**
 * Refuse the in-memory (mingo) engine and MongoDB wherever the URL ladder
 * produced them — the standalone half of the two retirements' URL door.
 *
 * Three places can hand this stack a `memory://` / `mingo://` / `mongodb://` /
 * `mongodb+srv://` URL, and the
 * refusal names the one that did: `databaseUrl` / `--database` (`explicit`),
 * `OS_DATABASE_URL` / `DATABASE_URL` (`env`), or the project's declared
 * default datasource (`config-datasource`, whose retired `driver` the spec's
 * contract face still parses). The explicit DRIVER spellings never reach here:
 * the shared resolver and {@link unsupportedDriverMessage} refuse them first,
 * with the same sentence.
 *
 * Returning the narrowed kind is what lets the dispatch below drop both arms
 * and keep its `never` exhaustiveness check honest: past this line no
 * resolution can name either engine.
 */
function refuseRetiredEngine(
    driver: ResolvedDriverKind,
    url: string,
    resolution: { source: ProjectDatabaseUrlSource; datasourceName?: string },
): BootDriverKind {
    if (driver !== 'memory' && driver !== 'mongodb') return driver;
    // The URL's scheme, never the URL ({@link urlSchemeOf}): `memory://` and
    // `mingo://` accept anything after the `//`, a `user:password@` included,
    // and a MongoDB URL usually carries one. `driver` is either kind only when
    // {@link detectDriverFromUrl} matched its scheme, so there is always one to
    // name.
    const scheme = urlSchemeOf(url) ?? '';
    const selection = resolution.source === 'config-datasource'
        ? `The project's default datasource "${resolution.datasourceName ?? 'default'}" (driver: ${driver}, URL scheme "${scheme}")`
        : resolution.source === 'env'
            ? `An OS_DATABASE_URL with the "${scheme}" scheme`
            : `A database URL with the "${scheme}" scheme`;
    const message = driver === 'mongodb' ? retiredMongodbDriverMessage(selection) : retiredMemoryEngineMessage(selection);
    throw new Error(`[StandaloneStack] ${message}`);
}

/**
 * URL→filename for the two sqlite kinds: the ONE rule both hosts turn a SQLite
 * database URL into a file with. Throws on a URL that isn't a path.
 *
 * Takes the URL as {@link resolveStandaloneDatabase} has it. The explicit and
 * `OS_DATABASE_URL` rungs have applied `normalizeDatabaseUrl` (`sqlite:` /
 * `sqlite://` are `file:` there); a declared datasource's `url` and
 * `TURSO_DATABASE_URL` arrive as written, so on those two rungs a `sqlite:`
 * alias is a scheme here and is refused.
 *
 * An explicit `sqlite` / `sqlite-wasm` selection skips
 * {@link detectDriverFromUrl}, so this rule is the only check its URL meets, and
 * on BOTH kinds it refuses every value that is not a file path:
 *  - a `<scheme>://` left after the strip below: a server URL
 *    (`postgres://user:password@…`) or a scheme nothing recognises
 *    (`redis://h/x.db`);
 *  - an OPAQUE scheme ({@link schemeOf}: two or more characters and a `:` with
 *    no `//`, as in `jdbc:postgresql://…` or `redis:h`), judged on the value as
 *    given. A value whose `file:` (or, on the WASM kind, `wasm-sqlite:`) prefix
 *    the strip removed is a file, colons and all: `file:backup:2026.db` names
 *    `backup:2026.db`, while `backup:2026.db` is the scheme `backup:`.
 * Both used to pass through as a file name, and the boot made directories out of
 * the URL: `./jdbc:postgresql:/127.0.0.1:5999/`, and on the WASM kind, which
 * refused nothing, `./postgres:/USER:SECRET@127.0.0.1:5999/`, the credentials
 * in a directory name. The refusal comes before any directory is made, and it
 * names the selected kind and the scheme, never the URL.
 *
 * An empty name is `:memory:` on the WASM kind; on the `sqlite` kind a `file:`
 * that names no file is refused.
 *
 * `file:` and `file://` are stripped case-insensitively on BOTH kinds, as
 * {@link detectDriverFromUrl} classifies them (`/^file:/i`): a prefix the
 * classifier accepts and this strip kept became part of the filename, so
 * `FILE:./app.db` opened `./FILE:./app.db` and the boot's directory creation
 * made a `FILE:.` directory — the "bogus directory from a URL" this module's
 * header rules out.
 *
 * Exported because the CLI host (`resolveStorageDefinition` in
 * `@objectstack/cli`'s `utils/storage-driver.ts`) calls it rather than keeping
 * a second copy; its copy stripped only `/^file:/`, so `file://NAME` opened
 * `//NAME` at the filesystem root there while this host opened `NAME`.
 */
export function sqliteFilenameFromUrl(dbUrl: string, kind: 'sqlite' | 'sqlite-wasm'): string {
    const filename = kind === 'sqlite-wasm'
        ? dbUrl.replace(/^wasm-sqlite:(\/\/)?/i, '').replace(/^file:(\/\/)?/i, '')
        : dbUrl.replace(/^file:(\/\/)?/i, '');
    if (!filename && kind === 'sqlite-wasm') return ':memory:';
    // A prefix the strip removed made the value a file, so only a value left as
    // given is asked for an opaque scheme (`file:` is one itself).
    const scheme = filename === dbUrl ? schemeOf(dbUrl) : urlSchemeOf(filename);
    if (!filename || scheme) {
        // Names the scheme, never the URL ({@link schemeOf}). This is the
        // refusal an explicit selection meets over a server URL
        // (`OS_DATABASE_DRIVER=sqlite` beside a `postgres://user:password@…`),
        // so the URL it would otherwise echo is exactly the credentialed kind.
        const why = scheme ? `its scheme is "${scheme}"` : 'it names no file after "file:"';
        // The remedy names what the reader can change, and assumes no door:
        // the kind may have come from OS_DATABASE_DRIVER (which
        // `--database-driver` sets), the `databaseDriver` option, or the URL
        // itself (`file:` alone). Over a scheme, keep the kind with a file
        // path, or hand the URL a driver it matches. Over a `file:` that names
        // no file, only the file helps: a `file:` URL selects the `sqlite`
        // kind on its own, so no driver change gets past this rule.
        const remedy = scheme
            ? `Use file:/path/to/db.sqlite to keep the ${kind} driver, or use a driver that matches the URL: ` +
              `unset the driver selection (OS_DATABASE_DRIVER, --database-driver or the databaseDriver option) ` +
              `so the URL selects it, or set the selection to the URL's driver.`
            : 'Name the file after "file:", as in file:/path/to/db.sqlite.';
        throw new Error(
            `[StandaloneStack] ${kind} driver was selected but the URL does not look like a file path (${why}). ` +
            remedy
        );
    }
    return filename;
}

/**
 * The directory of a file-backed SQLite `default` that this host could not
 * make (#23737). Module-private on purpose: no package entry exports it.
 *
 * `code` is the operating system's (`ENOENT`, `EACCES`, `ENOTDIR`, `EEXIST`,
 * …) and `cause` the error itself. The message names the database file and
 * the directory, never the URL: refusals in this file name the scheme, never
 * the URL, and for the two SQLite schemes the path is all an operator needs.
 */
class SqliteDatabaseDirectoryError extends Error {
    readonly code: string | undefined;
    readonly filename: string;
    readonly directory: string;
    /** The error the operating system answered. */
    readonly cause: unknown;

    constructor(filename: string, directory: string, cause: unknown) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        super(
            `[StandaloneStack] SQLite database file '${filename}' cannot be created: ` +
            `its directory '${directory}' could not be made: ${reason}`,
        );
        this.name = 'SqliteDatabaseDirectoryError';
        const code = (cause as { code?: unknown } | null | undefined)?.code;
        this.code = typeof code === 'string' ? code : undefined;
        this.filename = filename;
        this.directory = directory;
        this.cause = cause;
    }
}

/**
 * The host's filesystem prep for a file-backed SQLite `default` — ADR-0062's
 * #3826 resolution keeps this `mkdir` a host concern — bounded (#23737).
 *
 * ## Why not `mkdirSync(dir, { recursive: true })`
 *
 * Node's recursive mkdir (v22.22.0, measured; sync and async alike) never
 * returns when a level answers `ENOENT` although its parent exists. For
 * `OS_DATABASE_URL=file:/proc/os-23737/ctl.db` it loops
 * `mkdir("/proc/os-23737") = ENOENT`, `mkdir("/proc") = EEXIST`, retry —
 * about 2,000 failing calls a second. The synchronous form held the event loop,
 * so `os start` printed "Starting server..." and hung: no plugin start timeout
 * could fire, and the SQL driver's own bounded refusal (#23696) was never
 * reached.
 *
 * The walk is this package's {@link makeDirectorySync}: find the nearest level
 * that exists, then create the missing ones top-down with a NON-recursive
 * `mkdir`. `EEXIST` on a created level is a concurrent creator winning the
 * race, accepted only when a directory stands there; any other answer is the
 * refusal, at once. A file holding the nearest existing name answers too:
 * `ENOTDIR` from the first missing level under it, or `EEXIST` from asking
 * for the directory itself. So does a dangling symlink in the path: `EEXIST`
 * at the link (#24090). Accepting any `EEXIST` let it through to the driver,
 * and the boot then failed in a plugin's start with an error that named
 * neither the file nor the directory.
 */
function makeSqliteDatabaseDirectory(filename: string): void {
    const directory = resolvePath(filename, '..');
    try {
        makeDirectorySync(directory);
    } catch (e) {
        throw new SqliteDatabaseDirectoryError(filename, directory, e);
    }
}

/** Which database a standalone boot would talk to, and how. */
export interface ResolvedStandaloneDatabase {
    url: string;
    /**
     * The engine this boot opens. Never `memory` or `mongodb`: both are
     * refused by every door of this resolution (see the module header).
     */
    driver: BootDriverKind;
    /**
     * The sqlite file this boot would open, or `null` for every non-sqlite
     * target and for `:memory:`. Callers that must inspect the file BEFORE a
     * boot — `os migrate`'s occupancy probe (#3917) — need the path without
     * the side effects of building the stack.
     */
    sqliteFile: string | null;
    /** Which priority tier resolved the URL (#6469 — shared resolution). */
    source: ProjectDatabaseUrlSource;
    /** Declared datasource name, when `source` is `config-datasource`. */
    datasourceName?: string;
    /**
     * The code-declared datasource whose env-credential slot this boot may read
     * for the primary (`ResolvedProjectDatabaseUrl.credentialDatasource`): the
     * resolution's own answer, or the one a host that already made it handed on
     * (`databaseUrlDatasource`). Absent for an operator's URL.
     */
    credentialDatasource?: string;
    /**
     * The datasource the project declares that the URL is: this resolution's
     * own answer, or one a host handed on (`databaseUrlDatasource`,
     * `databaseUrlDeclared`). Absent for an operator's URL.
     */
    declared?: string;
    /**
     * One loud line about a legacy-file compat-read (#6469) — surfaced by
     * `createStandaloneStack` at boot; a caller resolving without booting
     * (the occupancy probe) deliberately does not print it, so one command
     * run prints it once.
     */
    notice?: string;
}

/**
 * The artifact path this boot would read — `cfg.artifactPath` →
 * `OS_ARTIFACT_PATH` → `<cwd>/dist/objectstack.json`, relative paths anchored
 * on the cwd. ONE computation for `createStandaloneStack` (which loads the
 * bundle from it) and `resolveStandaloneDatabase` (which consults it for the
 * config-declared datasource tier, #6469) — two copies here would let the URL
 * resolver read a different config than the boot loads.
 */
function resolveArtifactPathInput(cfg: z.output<typeof StandaloneStackConfigSchema>): string {
    const cwd = process.cwd();
    const input = cfg.artifactPath
        ?? process.env.OS_ARTIFACT_PATH
        ?? resolvePath(cwd, 'dist/objectstack.json');
    return isHttpUrl(input)
        ? input
        : (input.startsWith('/') ? input : resolvePath(cwd, input));
}

/**
 * Where the artifact path came from, in the words an operator reads: the
 * config key, the env var, or the conventional default that nothing named.
 * The default is the one that bites — a leftover `dist/objectstack.json` from
 * an old `objectstack dev --compile` is picked up by every standalone-stack
 * command (`os serve`, `os migrate plan`, …) without the operator having
 * pointed at it, so its boot line and its refusal both have to say so.
 * Mirrors the `??` chain of {@link resolveArtifactPathInput} exactly.
 */
function artifactPathSource(cfg: z.output<typeof StandaloneStackConfigSchema>): { label: string; isDefault: boolean } {
    if (cfg.artifactPath !== undefined) return { label: '`artifactPath`', isDefault: false };
    if (process.env.OS_ARTIFACT_PATH !== undefined) return { label: 'OS_ARTIFACT_PATH', isDefault: false };
    return {
        label: 'the default <cwd>/dist/objectstack.json — neither `artifactPath` nor OS_ARTIFACT_PATH named one',
        isDefault: true,
    };
}

/**
 * Build the artifact's `AppPlugin`, and when it refuses the bundle, say WHICH
 * file was refused. `AppPlugin` sees only the parsed bundle, so its refusal
 * names the bundle's keys and nothing else — read in a host's CI, that looks
 * like the host's own config being refused, when the real cause can be a stale
 * local artifact the default path picked up. The original error stays as
 * `cause`, and its `code` (when it carries one) is kept on the wrapper.
 */
function constructArtifactAppPlugin<T>(build: () => T, artifactPath: string, source: string): T {
    try {
        return build();
    } catch (err) {
        const original = err instanceof Error ? err.message : String(err);
        const wrapped: Error & { cause?: unknown; code?: unknown } = new Error(
            `[StandaloneStack] the compiled artifact at '${artifactPath}' (${source}) was refused: ${original} `
            + `— recompile it ('os compile') or remove it if it is a leftover build output.`,
        );
        // Assigned, not the `{ cause }` constructor option: this package's lib target predates it.
        wrapped.cause = err;
        const code = (err as { code?: unknown } | null)?.code;
        if (code !== undefined) wrapped.code = code;
        throw wrapped;
    }
}

/**
 * Resolve the database target WITHOUT building anything.
 *
 * Since #6469 the URL comes from the ONE shared resolution
 * ({@link resolveProjectDatabaseUrl}) that `os dev` / `os start` also use:
 * explicit config → `OS_DATABASE_URL`/`DATABASE_URL` → `TURSO_DATABASE_URL` →
 * the config-declared default datasource (read from the compiled artifact) →
 * the unified default file
 * (`<state dir>/data/objectstack.db`, with a compat-read of the legacy
 * `dev.db`/`standalone.db`). State-dir precedence is unchanged: `OS_HOME` →
 * project root → user home. No longer purely env-derived: the legacy probe and
 * the artifact consult read the filesystem (they create nothing).
 *
 * The `TURSO_DATABASE_URL` source only started meaning something in #5820: the
 * URL was read here and then rejected by `detectDriverFromUrl` as an unsupported
 * scheme, so a host that set it got a hard failure rather than a libSQL
 * connection. Reading a source you cannot dispatch is worse than not reading it.
 *
 * Throws on a selection this stack cannot dispatch — an unknown URL scheme
 * (`detectDriverFromUrl`) or, since commit cfb549db8, an unknown `OS_DATABASE_DRIVER` value
 * ({@link resolveExplicitDriver}) — and on every door to the retired in-memory
 * engine: its driver spellings (the shared resolver, ahead of every rung) and
 * its `memory://` / `mingo://` schemes, typed or declared
 * ({@link refuseRetiredEngine}) — and to MongoDB, by its own spellings. All of these refusals happen HERE rather
 * than at boot so `os migrate`'s pre-boot probe reads the same verdict the boot
 * would.
 */
export function resolveStandaloneDatabase(config?: StandaloneStackConfig): ResolvedStandaloneDatabase {
    const cfg = StandaloneStackConfigSchema.parse(config ?? {});
    const resolution = resolveProjectDatabaseUrl({
        explicitUrl: cfg.databaseUrl,
        explicitDriver: cfg.databaseDriver,
        projectRoot: cfg.projectRoot,
        artifactPath: resolveArtifactPathInput(cfg),
    });
    const url = resolution.url;
    const explicitDriver = resolveExplicitDriver(cfg);
    const driver = refuseRetiredEngine(explicitDriver || detectDriverFromUrl(url), url, resolution);
    // Fork 2 (commit e2798fab7) — refuse before deriving a sqlite filename from a URL the
    // selected driver was never going to open.
    assertUrlNamedForRemoteDriver(driver, resolution.source);
    const isSqlite = driver === 'sqlite' || driver === 'sqlite-wasm';
    const filename = isSqlite ? sqliteFilenameFromUrl(url, driver) : null;
    const named = resolution.source === 'explicit' || resolution.source === 'env';
    const handedOn = named
        ? cfg.databaseUrlDatasource?.trim()
        : undefined;
    const credentialDatasource = resolution.credentialDatasource
        ?? (handedOn && !isSqlite && redactUrlCredentials(url, CREDENTIAL_URL_QUERY_PARAM_NAMES) === url ? handedOn : undefined);
    const declared = named
        ? cfg.databaseUrlDeclared?.trim() || handedOn
        : resolution.datasourceName;
    return {
        url,
        driver,
        sqliteFile: filename && filename !== ':memory:' && !filename.startsWith(':') ? filename : null,
        source: resolution.source,
        ...(resolution.datasourceName ? { datasourceName: resolution.datasourceName } : {}),
        ...(credentialDatasource ? { credentialDatasource } : {}),
        ...(declared ? { declared } : {}),
        ...(resolution.notice ? { notice: resolution.notice } : {}),
    };
}

/**
 * The libSQL/Turso auth token for this boot, or `undefined` when none was given.
 *
 * Read ONLY by the `turso` kind: every other kind carries its credentials inside
 * the URL. Precedence mirrors `os serve` exactly (`commands/serve.ts`) so the
 * same environment produces the same credential on both paths — explicit config,
 * then `OS_DATABASE_AUTH_TOKEN` (which is where `--database-auth-token` lands),
 * then the vendor's own `TURSO_AUTH_TOKEN` (a documented third-party exception
 * to the `OS_` prefix rule, AGENTS.md Prime Directive #9).
 *
 * Empty/blank values are treated as absent — `authToken: ''` is not a credential,
 * and passing one to the driver would fail differently than not passing it.
 *
 * Exported (module-level, not from the package barrel) so this precedence has a
 * pin of its own: the boot itself cannot expose it, because a libSQL boot in a
 * workspace without the optional driver package fails before any definition is
 * observable.
 */
export function resolveDatabaseAuthToken(cfg: StandaloneStackConfig = {}): string | undefined {
    const token = cfg.databaseAuthToken?.trim()
        || process.env.OS_DATABASE_AUTH_TOKEN?.trim()
        || process.env.TURSO_AUTH_TOKEN?.trim();
    return token ? token : undefined;
}

export async function createStandaloneStack(config?: StandaloneStackConfig): Promise<StandaloneStackResult> {
    return (await assembleStandaloneStack(config)).stack;
}

/**
 * {@link createStandaloneStack}, plus the `server` block of the artifact it
 * loaded (`undefined` when there is no artifact or it declares none).
 *
 * The block is handed back BESIDE the stack, never on it, because only one
 * kind of boot may apply it: the artifact-only one (`createDefaultHostConfig`),
 * where the artifact is the whole deployment. A config boot spreads this
 * stack over its own authored config, and its compiled artifact can be older
 * than that config. `server` on the result would let such an artifact replace
 * the trusted proxies and the inbound budget the config states, or bring back
 * ones it dropped.
 *
 * ⛔ Module-level, not on the package barrel: `default-host.ts` is the caller.
 */
export async function assembleStandaloneStack(
    config?: StandaloneStackConfig,
): Promise<{ stack: StandaloneStackResult; artifactServer?: StackServerConfig }> {
    const cfg = StandaloneStackConfigSchema.parse(config ?? {});

    const { ObjectQLPlugin } = await import('@objectstack/objectql');
    const { MetadataPlugin } = await import('@objectstack/metadata');
    const { DefaultDatasourcePlugin } = await import('./default-datasource-plugin.js');
    const { AppPlugin } = await import('./app-plugin.js');

    const environmentId = cfg.environmentId ?? process.env.OS_ENVIRONMENT_ID ?? 'env_local';
    const artifactPath = resolveArtifactPathInput(cfg);
    const artifactPathOrigin = artifactPathSource(cfg);

    // `databaseAuthToken` / `OS_DATABASE_AUTH_TOKEN` / `TURSO_AUTH_TOKEN` are
    // consumed by the `turso` kind below (#5820). They used to be declared here
    // and read by nobody — the same "reads it in, cannot dispatch it out" split
    // `TURSO_DATABASE_URL` had.
    const { url: dbUrl, driver: dbDriver, notice: dbNotice, source: dbSource, credentialDatasource, declared } = resolveStandaloneDatabase(cfg);
    // [#46604] An operator's URL wins over the project's declared default.
    const operatorNamed = (dbSource === 'explicit' || dbSource === 'env') && cfg.databaseUrlFromProject !== true;
    if (dbNotice) {
        // Legacy-file compat-read (#6469): loud, once per boot, on stderr so a
        // `--json` command's reserved stdout stays a single parseable document.
        console.warn(`[StandaloneStack] ⚠ ${dbNotice}`);
    }

    // Translate the database URL into the `default` datasource DEFINITION
    // (ADR-0062 D1, #3826). The stack no longer builds a driver: the definition
    // is handed to `DefaultDatasourcePlugin`, which connects it at boot through
    // the SAME `DatasourceConnectionService` path (shared factory, shared
    // failure verdict incl. `OS_ALLOW_DRIVER_CONNECT_FAILURE`, retained status
    // for Setup → Datasources) as every declared/runtime datasource — every
    // kind including the CI-safe `sqlite-wasm` default, which the factory now
    // builds too. This stack still owns what's standalone-specific: URL→config
    // translation and filesystem prep (`mkdir`).
    //
    // #2229: `dev` arms the factory's native-better-sqlite3 → wasm step-down.
    // Falls back to NODE_ENV when the caller did not pass it.
    const factoryDev = cfg.dev ?? process.env.NODE_ENV === 'development';
    let driverId: string;
    let driverConfig: Record<string, unknown>;
    /**
     * Host-injected driver factory — set ONLY for `turso`, whose driver the
     * shared open-core factory cannot build (the package is an optional
     * install). `DefaultDatasourcePlugin` documents this seam for exactly that
     * case; everything else about the connect stays shared.
     */
    let hostFactory: IDatasourceDriverFactory | undefined;
    // No `memory` or `mongodb` arm: neither is a boot store, and
    // `resolveStandaloneDatabase` refuses every door to them, so `dbDriver` cannot
    // name one here (its type says so, which keeps the `never` check below honest).
    if (dbDriver === 'postgres') {
        // Factory applies the pg pool default ({ min: 0, max: 5 }) internally.
        driverId = 'postgres';
        driverConfig = { url: dbUrl };
    } else if (dbDriver === 'mysql') {
        // MySQL / MariaDB (commit cfb549db8). Nothing special: the shared factory's `mysql`
        // arm builds a SqlDriver on the `mysql2` client from exactly this
        // config (`MysqlConfigSchema.url` — "passed to mysql2 as-is"), and the
        // CLI's own `mysql` branch produces the same `{ driverId: 'mysql',
        // config: { url } }`. The only thing that was missing was this arm, and
        // the detection arm above it.
        driverId = 'mysql';
        driverConfig = { url: dbUrl };
    } else if (dbDriver === 'turso') {
        // libSQL / Turso (#5820). Unlike every other kind, the driver comes from
        // an OPTIONAL package, so the stack loads it here and hands the result
        // to the plugin as its host factory. The load runs BEFORE the plugin is
        // constructed, so a missing package produces one clear message with the
        // install command instead of a connect error later in boot — and never
        // a step-down to SQLite, which would open an empty local database while
        // the operator's libSQL data stays untouched (#3276).
        //
        // No `autoMigrate` for this kind: `TursoDriverConfig` declares no such
        // key, so the shared self-heal decision below answers `{}` for it —
        // handing the driver a config it silently ignores would be the kind of
        // "declared ≠ enforced" both hosts avoid.
        driverId = 'turso';
        const authToken = resolveDatabaseAuthToken(cfg);
        driverConfig = { url: dbUrl, ...(authToken ? { authToken } : {}) };
        hostFactory = await loadTursoDriverFactory();
    } else if (dbDriver === 'sqlite-wasm') {
        driverId = 'sqlite-wasm';
        const filename = sqliteFilenameFromUrl(dbUrl, 'sqlite-wasm');
        if (filename !== ':memory:') {
            makeSqliteDatabaseDirectory(filename);
        }
        driverConfig = { filename };
    } else if (dbDriver === 'sqlite') {
        // sqlite (better-sqlite3)
        driverId = 'sqlite';
        const filename = sqliteFilenameFromUrl(dbUrl, 'sqlite');
        // The host's filesystem prep. Skipped for a read-only boot whose target
        // does not exist (#6743): creating `<state dir>/data/` is the other half
        // of the write side effect `os migrate plan` was leaving behind, and a
        // `mkdir -p` here would recreate the very directory the driver is about
        // to decline to put a file in. When the file DOES exist the directory
        // does too, so this costs the mode nothing. Bounded, and refused at once
        // when the directory cannot be made (#23737, see the helper).
        if (!(cfg.sqliteAbsentFile === 'empty-in-memory' && !existsSync(filename))) {
            makeSqliteDatabaseDirectory(filename);
        }
        driverConfig = { filename };
    } else {
        // Unreachable by construction — and making it unreachable is half the
        // fix (commit cfb549db8). This used to be a bare `else` meaning "sqlite", so every
        // kind without an arm above became SQLite in silence: an unvalidated
        // `OS_DATABASE_DRIVER` value landed here, and so would the NEXT kind
        // added to the enum without a dispatch arm. `dbDriver` is now narrowed
        // to `never` here, so that omission is a compile error instead of a
        // wrong database.
        const unreachable: never = dbDriver;
        throw new Error(
            `[StandaloneStack] No dispatch arm for database driver kind: ${String(unreachable)}. ` +
            `Every kind in StandaloneDatabaseDriverSchema needs one — falling through to SQLite ` +
            `would hand the caller a database engine they never selected.`
        );
    }
    // #21733 — the dev schema self-heal (#2186), read from its ONE home, the
    // same answer the CLI's config-load fallback reads (`resolveStorageDefinition`).
    // Before this line the definition never carried it, so a plain `os dev` on
    // a non-host config left safe drift in place on every restart while the
    // drift line said it was "auto-applied at boot".
    //
    // Keyed on an EXPLICIT `dev: true`, never on `factoryDev`'s NODE_ENV
    // default: `bootSchemaStack` passes no `dev`, and a non-deferred one-shot
    // boot (the data commands' `--apply`) runs schema
    // sync — under `NODE_ENV=development` it would apply safe drift its
    // operator never confirmed. The step-down keeps the default; the self-heal
    // is a serving host's declaration.
    const devSelfHeal = devAutoMigrateConfig(dbDriver, cfg.dev === true);
    const defaultDatasourcePlugin = new DefaultDatasourcePlugin(
        { driver: driverId, config: { ...driverConfig, ...devSelfHeal } },
        {
            dev: factoryDev,
            ...(cfg.sqliteAbsentFile ? { sqliteAbsentFile: cfg.sqliteAbsentFile } : {}),
            ...(hostFactory ? { factory: hostFactory } : {}),
            // The declared datasource's name, never its secret: the plugin's
            // connect reads the slot. A `turso` token given by config or
            // environment (`resolveDatabaseAuthToken`) is already in the
            // definition and keeps precedence.
            ...(credentialDatasource && driverConfig.authToken === undefined ? { credentialDatasource } : {}),
            ...(operatorNamed ? { operatorNamedUrl: dbUrl } : {}),
            // [#46604]'s question answers this one too: whatever no operator named
            // is the project's, also when its declaration has no usable name.
            ...(declared || !operatorNamed ? { declared: declared ?? '' } : {}),
        },
    );

    const artifactBundle = await loadArtifactBundle(artifactPath, {
        tag: '[StandaloneStack]',
        unwrapEnvelope: true,
    });
    if (artifactBundle && artifactPathOrigin.isDefault) {
        // The fallback was taken AND found a file: name it once, on stderr (a
        // `--json` command's stdout stays one parseable document). An absent
        // default is already reported by the loader as "not compiled yet".
        console.warn(`[StandaloneStack] booting the compiled artifact at '${artifactPath}' (${artifactPathOrigin.label})`);
    }

    // Locale-gated pinyin search (#2486 / #3955): the compiled artifact carries
    // the stack's `i18n` config, and it is the ONLY config this boot ever sees —
    // `os migrate plan`/`apply` and embedders never load `objectstack.config.ts`.
    // Resolve the same locale-derived decision the CLI serve boot resolves and
    // stamp it into `OS_SEARCH_PINYIN_ENABLED` BEFORE any plugin constructs a
    // SchemaRegistry, so this boot provisions the same `__search` companion
    // columns as the dev runtime. Without the stamp, `os migrate` diffed a
    // dev-created database against a schema view missing every companion column
    // and flagged the live columns as destructive orphans (#3955). No artifact →
    // no locales → the env-first resolver decides, same as before.
    stampSearchPinyinEnabled(artifactBundle?.i18n);

    const plugins: any[] = [
        // This position buys NOTHING, and reading it as an ordering guarantee is
        // how #4085 happened. The kernel resolves both init and start order from
        // the plugin dependency graph, and `DefaultDatasourcePlugin` declares a
        // hard dependency on ObjectQL — which HOISTS ObjectQLPlugin ahead of it
        // (measured on a serve boot: `com.objectstack.engine.objectql` inits
        // 6 slots BEFORE `com.objectstack.runtime.default-datasource`), the exact
        // opposite of what this slot looks like it is asking for.
        //
        // What actually makes the driver exist before boot schema-sync is the
        // PHASE split, not this list: the datasource plugin connects in `init()`
        // (Phase 1 completes before ANY `start()` runs) and depends on ObjectQL
        // so ITS init registers the engine first. That contract, and the earlier
        // no-tables boot that taught it to us, are documented on the plugin
        // itself — see the "Ordering — phase, not list position" note in
        // `default-datasource-plugin.ts`. Order requirements belong THERE, next
        // to the code the kernel enforces them from; a comment on an array index
        // cannot enforce anything. (The AppPlugin end of this contract is now
        // declared too — `optionalDependencies` + `requiresServices`, enforced
        // by the kernel per ADR-0116 / #4131.)
        defaultDatasourcePlugin,
        new MetadataPlugin({
            // Source-file scanner OFF — declarative metadata is loaded
            // from the compiled artifact, not from yaml/json files on
            // disk. Scanning would also recursively watch the project
            // root (incl. node_modules), which is expensive and prone
            // to EMFILE.
            watch: false,
            // Artifact-file HMR ON in non-production so edits to
            // `*.view.ts` / `*.flow.ts` (which the CLI dev-mode watcher
            // recompiles into `dist/objectstack.json`) are picked up by
            // the running server WITHOUT requiring a manual restart.
            // Uses polling under the hood (see plugin.ts) to avoid
            // `fs.watch` EMFILE on macOS / busy dev hosts.
            artifactWatch: process.env.NODE_ENV !== 'production',
            environmentId,
            artifactSource: { mode: 'local-file', path: artifactPath },
            // `projectRoot` has to reach the metadata repository too. It already
            // redirects the default sqlite database; without this line the
            // FileSystemRepository still rooted at `process.cwd()`, so one
            // "project root" meant two different directories and a boot pointed
            // at some other project wrote `.objectstack/metadata/` into whatever
            // directory the process happened to be standing in (#4065). Omitted
            // when unset so the plugin keeps its own cwd default.
            ...(cfg.projectRoot ? { rootDir: cfg.projectRoot } : {}),
        }),
        // [#9380] `runPlatformMigrations` is declared here, not deduced from
        // `environmentId`: this stack stamps `'env_local'` above, and the
        // assembly's old `environmentId === undefined` gate read that as "a
        // per-project cloud kernel" and disarmed the three boot repairs on
        // every self-hosted install. A standalone kernel owns its local
        // platform tables — say so — and let a read-only one-shot boot turn
        // it off explicitly.
        //
        // [#20071] `hydrateMetadataFromDb` is declared here for the same
        // reason. `ObjectQLPlugin.start()` reads `sys_metadata` back into the
        // registry only when `environmentId === undefined` or this option is
        // set, and read the `'env_local'` stamp above as "a per-project kernel
        // whose metadata comes from an artifact or a control-plane proxy". So
        // every self-hosted restart dropped the objects authored at runtime
        // (Studio, `PUT /api/v1/meta/*`, `publish-drafts`) from the registry
        // while their rows stayed in the database, and the data API answered
        // `404 OBJECT_NOT_FOUND` for them.
        //
        // The option's own caution — set it ONLY when the kernel's registry is
        // per-instance isolated AND `sys_metadata` lives on the kernel's own
        // local driver — holds here, clause by clause:
        //
        //   - per-instance registry: this function constructs a fresh
        //     `ObjectQLPlugin` with no shared `ql`, so its `init()` builds a new
        //     `ObjectQL`, and each `ObjectQL` owns its `SchemaRegistry`;
        //   - the kernel's own driver: `sys_metadata` declares no datasource,
        //     so it routes to the one `default` datasource this function
        //     composes (`defaultDatasourcePlugin` above), and every
        //     `databaseDriver` kind dispatched above is a direct driver, never
        //     a control-plane proxy.
        //
        // Both facts are properties of THIS function, not of its caller, so no
        // caller can make either clause false — which is why turning it ON is
        // not a caller's choice. The one-shot `os migrate *` / `os meta *`
        // funnel (`bootSchemaStack`) wants it too: those commands diff and scan
        // the object set the serving boot registers, and the hydration read
        // writes nothing (a boot that defers DDL still defers the tables of
        // what it hydrated).
        //
        // [#22371] A caller may turn it OFF (`hydrateMetadataFromDb: false`),
        // which no clause above forbids: the one that does is the offline step
        // that clears what the cold boot's catalog check refuses, and needs a
        // boot that check does not stop. See the config key.
        new ObjectQLPlugin({
            environmentId,
            runPlatformMigrations: cfg.runPlatformMigrations ?? true,
            hydrateMetadataFromDb: cfg.hydrateMetadataFromDb !== false,
            // [#23816] Only a `true` is passed through, so a serving boot keeps
            // the plugin's own `OS_SKIP_SCHEMA_SYNC` reading.
            ...(cfg.skipSchemaSync === true ? { skipSchemaSync: true } : {}),
            // [#21391] Only a `false` is passed through, so a serving boot
            // hands the plugin exactly the options it always did.
            ...(cfg.armLifecycleSweep === false ? { lifecycle: { enabled: false } } : {}),
        }),
        // [ADR-0131 D10; ruling record 6269955919, ① A] A store this boot
        // creates from empty is born in the current ownership shape: its
        // birth marker is written here too, so a fresh install whose first
        // boot is a CLI one (`os migrate apply`, `os seed`) is not refused
        // by its first `os serve`. It never refuses — the served boot's guard
        // judges (⛔ the guard itself stays out of this list).
        new OrganizationOwnershipBirthMarkerPlugin(),
        // [ADR-0159 D7; ruling record 7308112533] The same for the protocol-19
        // switch: a store this boot creates from empty holds no stored form,
        // so its switch record is written here as a birth marker and the
        // first `os serve` does not refuse a fresh install. It never refuses
        // (⛔ the guard itself stays out of this list: `os migrate protocol`'s
        // own boot shares it).
        new FormTypeSwitchBirthMarkerPlugin(),
    ];
    if (artifactBundle) {
        plugins.push(constructArtifactAppPlugin(() => new AppPlugin(artifactBundle, undefined, {
            skipSeedData: cfg.skipSeedData ?? false,
            // [#12892 step 2] The MetadataPlugin composed above reads this SAME
            // artifact through the artifact door (`artifactSource.path` is
            // `artifactPath`), which strict-parses, forward-converts and
            // ADR-0010-stamps every item — so it, not AppPlugin's ADR-0057
            // block, registers `positions` / `permissions` / `capabilities` /
            // `sharingRules` on this boot. One route, one owner (maintainer
            // ruling 2026-08-29 on #12892). The option is a DECLARATION that
            // the door runs here, which is why it is set in this function and
            // nowhere else: the two lines that make it true are 20 lines apart.
            securityMetadataRegistrar: 'artifact-door',
        }), artifactPath, artifactPathOrigin.label));
    }

    // Surface artifact-declared metadata so a caller using this result
    // directly as a `defineStack()`-shaped config (no host
    // `objectstack.config.ts`) can still drive CLI tier resolution
    // and driver auto-registration. We copy *references* — no clone — so
    // the caller can `{ ...originalConfig, ...standaloneStack }` without
    // double-merging large object arrays.
    //
    // [ADR-0130 D4 / option B, #15005] Read through the RESOLVED stack, never
    // `artifactBundle` directly: on a multi-package artifact that carries these
    // collections under `packages[]` the top level is ABSENT, and every key
    // below would be silently omitted from the result — taking the CLI's tier
    // resolution, its engine/driver auto-registration gates and the ADR-0056 D7
    // default permission set with it, with nothing thrown. Identical reference
    // (so identical output) for every artifact without `packages[]`.
    //
    // ⚠️ This is one of the TWO boundaries feeding the D7 permission surface.
    // The other is the from-source config path (`appSecurityPluginOptions` in
    // `@objectstack/cli` / `@objectstack/plugin-security`, cards #15006 / #15007)
    // — fixing one side leaves the other empty.
    const artifactStack: any = artifactBundle ? resolveArtifactCollections(artifactBundle) : artifactBundle;
    const requires: string[] | undefined =
        Array.isArray(artifactStack?.requires)
            ? (artifactStack.requires.filter((c: unknown) => typeof c === 'string') as string[])
            : undefined;
    const objects: any[] | undefined =
        Array.isArray(artifactStack?.objects) ? artifactStack.objects : undefined;
    const manifest: any | undefined = artifactBundle?.manifest;
    // ADR-0056 D7 — surface app-declared RBAC so the CLI's artifact-serve
    // path honours an `isDefault` profile (appDefaultPermissionSetName) and
    // registers application org names, exactly like the config-load path.
    const permissions: any[] | undefined =
        Array.isArray(artifactStack?.permissions) ? artifactStack.permissions : undefined;
    const positions: any[] | undefined =
        Array.isArray(artifactStack?.positions) ? artifactStack.positions : undefined;
    const i18n: any | undefined =
        artifactBundle?.i18n && typeof artifactBundle.i18n === 'object' ? artifactBundle.i18n : undefined;
    // [ADR-0161 K8 item 12] The collections whose items mount a capability
    // (`knowledgeSources` today), off the same resolved stack, so the CLI's
    // `stackItemCapabilities(config)` reads them on this path as it does on
    // the config-load path.
    const itemCollections: Record<string, any[]> = {};
    for (const collection of stackItemMountCollections()) {
        const items = artifactStack?.[collection];
        if (Array.isArray(items)) itemCollections[collection] = items;
    }

    const stack: StandaloneStackResult = {
        plugins,
        // #11999 — `'auto'`, not the undeclared `'none'` this used to ship.
        // See StandaloneStackResult.api for why the two are the same for
        // routing here and NOT the same for the discovery advertisement.
        api: {
            enableProjectScoping: false,
            projectResolution: 'auto',
        },
        ...(requires ? { requires } : {}),
        ...(objects ? { objects } : {}),
        ...(manifest ? { manifest } : {}),
        ...(permissions ? { permissions } : {}),
        ...(positions ? { positions } : {}),
        ...(i18n ? { i18n } : {}),
        ...itemCollections,
    };
    // Stack-level, like `manifest` and `i18n` above: a `packages[]` body never
    // carries `server`, so it is read off the bundle itself.
    const artifactServer: unknown = artifactBundle?.server;
    return {
        stack,
        ...(artifactServer && typeof artifactServer === 'object'
            ? { artifactServer: artifactServer as StackServerConfig }
            : {}),
    };
}
