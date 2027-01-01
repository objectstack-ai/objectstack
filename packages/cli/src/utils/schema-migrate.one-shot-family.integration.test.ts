// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 50 — spawns the real producer once per single-cause fixture: one served boot writes the template database, then its cases boot in process, each over its own copy (every bootSchemaStack caller's modes on a present file, on an absent file, in a development key home and without build output, plus the lifecycle and key-home controls), each a distinct (command, mode, state); 36.6 s, one local run on a shared container, x 1.25, no CI reading of the cases without build output yet

/**
 * [#21391] Every command that boots through `bootSchemaStack` keeps the two
 * promises a one-shot boot makes, pinned across the whole family.
 *
 *  1. **A no-write mode leaves the database byte-identical**: the schema and
 *     every row, read on a connection of our own. A dry run, a scan or a
 *     report never reaches schema sync, never runs the seed loader, and never
 *     brings a missing SQLite file into existence.
 *  2. **A write mode runs no seed write**: `--apply`, `--delete`, `--run`,
 *     `--yes` write what the command was asked to write, and the artifact's
 *     inline seed loader does not ride along. The operator never saw a seed
 *     write in the preview.
 *  3. [#21471] **No mode creates key material**: in a development posture
 *     with an empty key home, every mode of every command leaves the key home
 *     empty. The settings service's default provider mints a key file there
 *     (the control below boots exactly that composition and watches it
 *     appear), so a command that composes the settings service hands it the
 *     one-shot provider from `./one-shot-settings.ts` instead. A minted key
 *     opens nothing stored, and the next process on that host adopts it.
 *
 * ## Why one table, derived from source
 *
 * The defect was not in one command. Seven of the family booted the plain
 * stack in their no-write mode, one call site at a time, each one reasonable
 * on its own. So the family here is not a list someone remembered: it is every
 * module under `src/` that value-imports `bootSchemaStack`, read off the
 * source. A new caller fails the first case below, by file name, until its
 * modes are declared in {@link CALLERS} and so run through the other two.
 *
 * ## The fixture
 *
 * A database a SERVED boot left behind: the artifact's inline seed written,
 * then an operator's edit to the seeded row (`status: 'won'`). A seed replay
 * puts the edit back to the seed's value and bumps `updated_at`. The commands
 * then run against an artifact one step AHEAD of that database (one new
 * field, one new object), so a boot that schema-syncs leaves a different
 * schema behind. The same detection the card measured on `examples/app-crm`.
 *
 * SQLite only. The read-only boot is one code path for every dialect, and the
 * live PostgreSQL leg of its two original members is
 * `../commands/migrate/preview-read-only.integration.test.ts`.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqlDriver } from '@objectstack/driver-sql';
import { generateEd25519KeyPair, signPayload } from '@objectstack/core';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { isExitSignal } from './format.js';
import { MANIFEST_FILENAME, computeIntegrity, createTarGz, type ArchiveFile } from './osplugin.js';
import { bootSchemaStack } from './schema-migrate.js';
import { buildDataMigrationPlugins } from './data-migration-plugins.js';
// [#10126] Pay the first transform of the dist-resolved workspace deps the
// family reaches through dynamic `import()`s at MODULE LOAD, not inside a
// clocked case (`scripts/check-test-source-alias.mjs`).
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/service-automation';
import '@objectstack/platform-objects/system';
import '@objectstack/spec/automation';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/cloud-connection';
import AuditVerify from '../commands/audit/verify.js';
import DbOrphans from '../commands/db/orphans.js';
import MigrateAccountIssuer from '../commands/migrate/account-issuer.js';
import MigrateActivityChangedFields from '../commands/migrate/activity-changed-fields.js';
import MigrateCommentParentPair from '../commands/migrate/comment-parent-pair.js';
import MigrateCommentParticipants from '../commands/migrate/comment-participants.js';
import MigrateApply from '../commands/migrate/apply.js';
import MigrateAuditKeyMaterial from '../commands/migrate/audit-key-material.js';
import MigrateAuditSideCopies from '../commands/migrate/audit-side-copies.js';
import MigrateAuditMailBodies from '../commands/migrate/audit-mail-bodies.js';
import MigrateAuditMetadataBodies from '../commands/migrate/audit-metadata-bodies.js';
import MigrateBlankMultiValues from '../commands/migrate/blank-multi-values.js';
import MigrateBlankSingleValues from '../commands/migrate/blank-single-values.js';
import MigrateOptionCodes from '../commands/migrate/option-codes.js';
import MigrateProtocol from '../commands/migrate/protocol.js';
import MigrateTextScalars from '../commands/migrate/text-scalars.js';
import MigrateCommentReactions from '../commands/migrate/comment-reactions.js';
import MigrateDuplicates from '../commands/migrate/duplicates.js';
import MigrateFilesToReferences from '../commands/migrate/files-to-references.js';
import MigrateListPreferences from '../commands/migrate/list-preferences.js';
import MigrateMeta from '../commands/migrate/meta.js';
import MigrateMultiValueColumns from '../commands/migrate/multi-value-columns.js';
import MigrateOrganizationOwnership from '../commands/migrate/organization-ownership.js';
import MigrateOwningCompanies from '../commands/migrate/owning-companies.js';
import MigratePackagelessOverlays from '../commands/migrate/packageless-overlays.js';
import MigratePlan from '../commands/migrate/plan.js';
import MigrateRecomputeBaseQuantities from '../commands/migrate/recompute-base-quantities.js';
import MigrateRecomputeHomeAmounts from '../commands/migrate/recompute-home-amounts.js';
import MigrateRecordDepth from '../commands/migrate/record-depth.js';
import MigrateRecordCurrencyCodes from '../commands/migrate/record-currency-codes.js';
import MigrateRecordedBy from '../commands/migrate/recorded-by.js';
import MigrateResume from '../commands/migrate/resume.js';
import MigrateSecurityCatalogOverlays from '../commands/migrate/security-catalog-overlays.js';
import MigrateStoredExpressions from '../commands/migrate/stored-expressions.js';
import MigrateStoredForms from '../commands/migrate/stored-forms.js';
import MigrateStoredReferences from '../commands/migrate/stored-references/index.js';
import MigrateStoredReferencesBind from '../commands/migrate/stored-references/bind.js';
import MigrateSummaryNulls from '../commands/migrate/summary-nulls.js';
import MigrateUnitCodes from '../commands/migrate/unit-codes.js';
import MigrateUnmappedColumns from '../commands/migrate/unmapped-columns.js';
import MigrateValueShapes from '../commands/migrate/value-shapes.js';
import PluginInstall from '../commands/plugin/install.js';
import PluginTrustAdd from '../commands/plugin/trust/add.js';
import PluginTrustList from '../commands/plugin/trust/list.js';
import PluginTrustRevoke from '../commands/plugin/trust/revoke.js';
import SecretOrphans from '../commands/secret/orphans.js';
import SecretRewrap from '../commands/secret/rewrap.js';
import StorageOrphans from '../commands/storage/orphans.js';
import UserSetPassword from '../commands/user/set-password.js';

// [#10126] Pay the first transform of these dist-resolved workspace deps at
// MODULE LOAD: the commands reach them through dynamic `import()`s inside
// `run()`, which vitest clocks (`scripts/check-test-source-alias.mjs`).
import '@objectstack/runtime';
import '@objectstack/objectql';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { SettingsServicePlugin } from '@objectstack/service-settings';
import '@objectstack/service-storage';
import '@objectstack/plugin-audit';
import { withDefaultOrganization } from './default-organization-plugin.testkit.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(HERE, '..');
const CLI_ROOT = resolve(HERE, '..', '..');

/** A boot plus a command run — oclif builds its command table on the first run in a process. */
const CASE_TIMEOUT_MS = 120_000;

/** Elevated so the fixture's writes bypass RLS on system objects. */
const SYSTEM = { context: { isSystem: true } };

/** A sealed object, holding one blank: what makes the `blank-*` commands boot the host as well. */
const SEALED_OBJECT = {
  name: 'osf_sealed',
  systemFields: false,
  fields: {
    id: { type: 'text' }, created_at: { type: 'datetime' }, tenant_id: { type: 'text' },
    channel: { type: 'select', options: [{ value: 'mail', label: 'Mail' }] },
  },
  lifecycle: { class: 'audit', retention: { maxAge: '30d' }, seal: { valueFields: ['channel'] } },
};

/** The app as the served boot ran it: one object and the inline seed it upserts on every start. */
const SERVED_ARTIFACT = {
  manifest: { id: 'com.example.one-shot-family', name: 'One Shot Family', version: '0.0.0', type: 'app' },
  objects: [{ name: 'osf_lead', fields: { name: { type: 'text' }, status: { type: 'text' } } }, SEALED_OBJECT],
  data: [{ object: 'osf_lead', externalId: 'name', mode: 'upsert', records: [{ name: 'Acme', status: 'open' }] }],
};

/**
 * The same app one release later: a new field on the seeded object and a new
 * object. A boot that schema-syncs adds the column and creates the table.
 */
const NEXT_ARTIFACT = {
  ...SERVED_ARTIFACT,
  objects: [
    { name: 'osf_lead', fields: { name: { type: 'text' }, status: { type: 'text' }, phone: { type: 'text' } } },
    { name: 'osf_note', fields: { body: { type: 'text' } } },
    SEALED_OBJECT,
  ],
};

/** Env that would point a command's boot somewhere other than the fixture. */
const OVERRIDING_ENV = ['OS_DATABASE_URL', 'DATABASE_URL', 'TURSO_DATABASE_URL', 'OS_DATABASE_DRIVER', 'OS_HOME'] as const;

// ── The family, declared ─────────────────────────────────────────────────────

/** One command, run through oclif exactly as the binary runs it. */
type Invoke = (argv: string[]) => Promise<unknown>;

interface Mode {
  /** How the case is named in the report. */
  label: string;
  /**
   * The argv after the command id. `@DB@` is the case's database URL, `@DIR@`
   * the case's directory, `@FIXTURE@` the directory holding the plugin
   * commands' inputs ({@link writePluginFixture}).
   */
  argv: string[];
  /**
   * Runs of the same command that must precede this mode on the same case, as
   * an operator's would (each a mode pinned as no-write itself), before any
   * state is read.
   */
  after?: string[][];
}

interface Caller {
  run: Invoke;
  /** Every mode of this command that writes nothing. `[]` only when the command has none. */
  noWrite: Mode[];
  /** Every mode that writes. `[]` when the command is report-only. */
  write: Mode[];
  /** Why `noWrite` or `write` is empty, when it is. */
  note?: string;
}

const invoke = (command: { run: (argv: string[], opts: { root: string }) => Promise<unknown> }): Invoke =>
  (argv) => command.run(argv, { root: CLI_ROOT });

/**
 * Every `bootSchemaStack` caller, keyed by its path under `src/`, and the
 * modes it has. The first case below holds this table equal to the source.
 */
const CALLERS: Record<string, Caller> = {
  'commands/audit/verify.ts': {
    run: invoke(AuditVerify),
    noWrite: [{ label: 'audit verify', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'report-only: it has no writing mode',
  },
  'commands/db/orphans.ts': {
    run: invoke(DbOrphans),
    noWrite: [{ label: 'db orphans', argv: ['--database-url', '@DB@', '--json'] }],
    // The fixture holds no orphan, so the run deletes nothing and writes no
    // export: the plain boot a delete takes is what this case is about.
    write: [{ label: 'db orphans --delete', argv: ['--delete', '--export', '@DIR@/orphans-export.json', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/account-issuer.ts': {
    run: invoke(MigrateAccountIssuer),
    noWrite: [{ label: 'migrate account-issuer', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'a pre-flight report: it has no writing mode',
  },
  'commands/migrate/activity-changed-fields.ts': {
    run: invoke(MigrateActivityChangedFields),
    noWrite: [{ label: 'migrate activity-changed-fields', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate activity-changed-fields --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/blank-multi-values.ts': {
    run: invoke(MigrateBlankMultiValues),
    noWrite: [{ label: 'migrate blank-multi-values', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate blank-multi-values --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/blank-single-values.ts': {
    run: invoke(MigrateBlankSingleValues),
    noWrite: [{ label: 'migrate blank-single-values', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate blank-single-values --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/option-codes.ts': {
    run: invoke(MigrateOptionCodes),
    noWrite: [{ label: 'migrate option-codes', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate option-codes --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/text-scalars.ts': {
    run: invoke(MigrateTextScalars),
    noWrite: [{ label: 'migrate text-scalars', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate text-scalars --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/comment-parent-pair.ts': {
    run: invoke(MigrateCommentParentPair),
    noWrite: [{ label: 'migrate comment-parent-pair', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate comment-parent-pair --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/comment-participants.ts': {
    run: invoke(MigrateCommentParticipants),
    noWrite: [{ label: 'migrate comment-participants', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate comment-participants --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/apply.ts': {
    run: invoke(MigrateApply),
    noWrite: [],
    write: [{ label: 'migrate apply --yes', argv: ['--yes', '--database-url', '@DB@', '--json'] }],
    note: 'the apply step itself: its preview is `os migrate plan`',
  },
  'commands/migrate/audit-key-material.ts': {
    run: invoke(MigrateAuditKeyMaterial),
    noWrite: [{ label: 'migrate audit-key-material', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate audit-key-material --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/audit-side-copies.ts': {
    run: invoke(MigrateAuditSideCopies),
    noWrite: [{ label: 'migrate audit-side-copies', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate audit-side-copies --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/audit-mail-bodies.ts': {
    run: invoke(MigrateAuditMailBodies),
    noWrite: [{ label: 'migrate audit-mail-bodies', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate audit-mail-bodies --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/audit-metadata-bodies.ts': {
    run: invoke(MigrateAuditMetadataBodies),
    noWrite: [{ label: 'migrate audit-metadata-bodies', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate audit-metadata-bodies --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/comment-reactions.ts': {
    run: invoke(MigrateCommentReactions),
    noWrite: [{ label: 'migrate comment-reactions', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate comment-reactions --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/duplicates.ts': {
    run: invoke(MigrateDuplicates),
    // Always JSON: the command declares no `--json` flag.
    noWrite: [{ label: 'migrate duplicates', argv: ['--database-url', '@DB@'] }],
    write: [],
    note: 'a pre-flight report: it has no writing mode',
  },
  'commands/migrate/files-to-references.ts': {
    run: invoke(MigrateFilesToReferences),
    noWrite: [{ label: 'migrate files-to-references', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate files-to-references --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/list-preferences.ts': {
    run: invoke(MigrateListPreferences),
    noWrite: [{ label: 'migrate list-preferences', argv: ['--database-url', '@DB@', '--json'] }],
    // The fixture holds no `ui.list.*` row, so the run deletes nothing and writes
    // no export: the plain boot a delete takes is what this case is about.
    write: [{ label: 'migrate list-preferences --apply', argv: ['--apply', '--export', '@DIR@/list-preferences-export.json', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/meta.ts': {
    run: invoke(MigrateMeta),
    // Without `--stored` the command converts source files and boots nothing.
    noWrite: [{ label: 'migrate meta --stored', argv: ['--stored', '--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate meta --stored --apply', argv: ['--stored', '--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/multi-value-columns.ts': {
    run: invoke(MigrateMultiValueColumns),
    noWrite: [{ label: 'migrate multi-value-columns', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate multi-value-columns --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/organization-ownership.ts': {
    run: invoke(MigrateOrganizationOwnership),
    // The plan FILE is the one thing it writes, into the case directory, never the database.
    noWrite: [{
      label: 'migrate organization-ownership',
      argv: ['--out', '@DIR@/organization-ownership-plan.json', '--database-url', '@DB@', '--json'],
    }],
    // `--apply` writes the ceremony's fates and its report file; never a seed.
    // It executes only a plan the operator reviewed, so the plan run (the
    // no-write mode above) writes that file first.
    write: [{
      label: 'migrate organization-ownership --apply',
      after: [['--out', '@DIR@/organization-ownership-reviewed-plan.json', '--database-url', '@DB@', '--json']],
      argv: [
        '--apply', '--backup-taken', '--plan-file', '@DIR@/organization-ownership-reviewed-plan.json',
        '--out', '@DIR@/organization-ownership-apply.json', '--database-url', '@DB@', '--json',
      ],
    }],
  },
  'commands/migrate/owning-companies.ts': {
    run: invoke(MigrateOwningCompanies),
    // `--dev` resolves the auth secret, so the business units are composed and
    // the run reaches its walk instead of its refusal.
    noWrite: [{ label: 'migrate owning-companies', argv: ['--dev', '--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate owning-companies --apply', argv: ['--dev', '--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/packageless-overlays.ts': {
    run: invoke(MigratePackagelessOverlays),
    // The fixture stores no package-less overlay row, so the run lists
    // nothing and `--apply` moves nothing — the boot is what these cases are about.
    noWrite: [{ label: 'migrate packageless-overlays', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'migrate packageless-overlays --apply',
      argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/migrate/plan.ts': {
    run: invoke(MigratePlan),
    noWrite: [{ label: 'migrate plan', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'the preview of `os migrate apply`: it has no writing mode',
  },
  'commands/migrate/record-depth.ts': {
    run: invoke(MigrateRecordDepth),
    // `--dev` resolves the auth secret, so the security plugin is composed and
    // the run reaches its list instead of its refusal.
    noWrite: [{ label: 'migrate record-depth', argv: ['--dev', '--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'a pre-upgrade report: it has no writing mode',
  },
  'commands/migrate/recorded-by.ts': {
    run: invoke(MigrateRecordedBy),
    noWrite: [{ label: 'migrate recorded-by', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate recorded-by --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/recompute-base-quantities.ts': {
    run: invoke(MigrateRecomputeBaseQuantities),
    // As its home-amount sibling below: the fixture's app declares no base
    // quantity, so the run refuses `osf_lead` after the boot and writes nothing.
    noWrite: [{ label: 'migrate recompute-base-quantities', argv: ['--object', 'osf_lead', '--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'migrate recompute-base-quantities --apply',
      argv: ['--apply', '--yes', '--object', 'osf_lead', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/migrate/recompute-home-amounts.ts': {
    run: invoke(MigrateRecomputeHomeAmounts),
    // The fixture's app declares no home amount, so the recompute refuses
    // `osf_lead` (INVALID_FIELD) after the boot and writes nothing. The boot
    // is what these cases are about.
    noWrite: [{ label: 'migrate recompute-home-amounts', argv: ['--object', 'osf_lead', '--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'migrate recompute-home-amounts --apply',
      argv: ['--apply', '--yes', '--object', 'osf_lead', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/migrate/record-currency-codes.ts': {
    run: invoke(MigrateRecordCurrencyCodes),
    // The fixture's app declares no record-mode amount, so the backfill
    // refuses `status` (INVALID_FIELD) after the boot and writes nothing.
    // The boot is what these cases are about.
    noWrite: [{
      label: 'migrate record-currency-codes',
      argv: ['--object', 'osf_lead', '--field', 'status', '--code', 'USD', '--database-url', '@DB@', '--json'],
    }],
    write: [{
      label: 'migrate record-currency-codes --apply',
      argv: ['--apply', '--yes', '--object', 'osf_lead', '--field', 'status', '--code', 'USD', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/migrate/resume.ts': {
    run: invoke(MigrateResume),
    noWrite: [{ label: 'migrate resume', argv: ['--database-url', '@DB@', '--json'] }],
    // No run to resume: the boot happens and the command then reports the id
    // unknown. The boot is what this case is about.
    write: [{ label: 'migrate resume --run', argv: ['--run', 'run_absent_21391', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/security-catalog-overlays.ts': {
    run: invoke(MigrateSecurityCatalogOverlays),
    // The fixture's app declares no catalog name, so the run lists nothing and
    // `--apply` deletes nothing — the boot is what these cases are about.
    noWrite: [{ label: 'migrate security-catalog-overlays', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'migrate security-catalog-overlays --apply',
      argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/migrate/stored-expressions.ts': {
    run: invoke(MigrateStoredExpressions),
    // The fixture's app declares no stored computed field, so the walk finds
    // nothing and `--apply` writes nothing — the boot is what these cases are about.
    noWrite: [{ label: 'migrate stored-expressions', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate stored-expressions --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/protocol.ts': {
    run: invoke(MigrateProtocol),
    noWrite: [{ label: 'migrate protocol --to 19', argv: ['--to', '19', '--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate protocol --to 19 --apply --yes', argv: ['--to', '19', '--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/stored-forms.ts': {
    run: invoke(MigrateStoredForms),
    noWrite: [{ label: 'migrate stored-forms', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'report-only: it has no writing mode',
  },
  'commands/migrate/stored-references/index.ts': {
    run: invoke(MigrateStoredReferences),
    noWrite: [{ label: 'migrate stored-references', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'the ADR-0150 D10 report: read-only; its writing mode is `stored-references bind`, its own module',
  },
  'commands/migrate/stored-references/bind.ts': {
    run: invoke(MigrateStoredReferencesBind),
    noWrite: [],
    // The fixture stores no sharing rule, so the bind is refused for want of
    // the row and writes nothing — the plain boot (audit plugin composed) is
    // what these cases are about.
    write: [{
      label: 'migrate stored-references bind --yes',
      argv: ['--table', 'sys_sharing_rule', '--id', 'r1', '--package', 'com.example.crm', '--yes', '--database-url', '@DB@', '--json'],
    }],
    note: 'the reviewed bind of one row: every mode writes; `os migrate stored-references` is its preview',
  },
  'commands/migrate/summary-nulls.ts': {
    run: invoke(MigrateSummaryNulls),
    noWrite: [{ label: 'migrate summary-nulls', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate summary-nulls --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/migrate/unit-codes.ts': {
    run: invoke(MigrateUnitCodes),
    // The fixture's app declares no unit code field, so the backfill refuses
    // `status` (INVALID_FIELD) after the boot and writes nothing. The boot is
    // what these cases are about.
    noWrite: [{ label: 'migrate unit-codes', argv: ['--object', 'osf_lead', '--field', 'status', '--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'migrate unit-codes --apply',
      argv: ['--apply', '--yes', '--object', 'osf_lead', '--field', 'status', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/migrate/unmapped-columns.ts': {
    run: invoke(MigrateUnmappedColumns),
    // `osf_lead` is declared by both releases; the next one adds a column,
    // which is pending work and not an unmapped one, so the run reads nothing.
    noWrite: [{ label: 'migrate unmapped-columns', argv: ['--object', 'osf_lead', '--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'a read-only report: it has no writing mode, and dropping the columns is `os migrate apply --allow-destructive`',
  },
  'commands/migrate/value-shapes.ts': {
    run: invoke(MigrateValueShapes),
    noWrite: [{ label: 'migrate value-shapes', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{ label: 'migrate value-shapes --apply', argv: ['--apply', '--yes', '--database-url', '@DB@', '--json'] }],
  },
  'commands/plugin/trust/add.ts': {
    run: invoke(PluginTrustAdd),
    noWrite: [],
    write: [{ label: 'plugin trust add', argv: ['@FIXTURE@/publisher.pub.pem', '--key-id', 'osf-publisher', '--database-url', '@DB@'] }],
    note: 'every run of it is the write: it has no preview mode',
  },
  'commands/plugin/trust/list.ts': {
    run: invoke(PluginTrustList),
    noWrite: [{ label: 'plugin trust list', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'a read-only report: it has no writing mode',
  },
  'commands/plugin/trust/revoke.ts': {
    run: invoke(PluginTrustRevoke),
    noWrite: [],
    // No such key id: the boot happens and the command then refuses the id
    // as unknown. The boot is what this case is about.
    write: [{ label: 'plugin trust revoke', argv: ['osf-absent-key', '--database-url', '@DB@'] }],
    note: 'every run of it is the write: it has no preview mode',
  },
  'commands/secret/orphans.ts': {
    run: invoke(SecretOrphans),
    noWrite: [{ label: 'secret orphans', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'secret orphans --delete',
      argv: ['--delete', '--export', '@DIR@/secret-export.json', '--no-declared-datasources', '--yes', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/secret/rewrap.ts': {
    run: invoke(SecretRewrap),
    noWrite: [{ label: 'secret rewrap', argv: ['--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'secret rewrap --apply',
      argv: ['--apply', '--no-declared-datasources', '--yes', '--database-url', '@DB@', '--json'],
    }],
  },
  'commands/storage/orphans.ts': {
    run: invoke(StorageOrphans),
    noWrite: [{ label: 'storage orphans', argv: ['--database-url', '@DB@', '--json'] }],
    write: [],
    note: 'report-only: it has no writing mode',
  },
  'commands/user/set-password.ts': {
    run: invoke(UserSetPassword),
    noWrite: [],
    // No account holds this address: the boot happens and the command then
    // refuses the address, before it asks for a password. The boot is what
    // this case is about.
    write: [{ label: 'user set-password', argv: ['osf-absent@example.com', '--database-url', '@DB@'] }],
    note: 'every run of it is the write: it has no preview mode',
  },
  // [#27123] The trusted-key read `os plugin install` and `os serve`'s
  // boot-time loader share: a utility, so its boot runs through the command
  // that reaches it from oclif. (`os serve` reaches it too, before its own
  // kernel bootstraps; a served boot is not a one-shot.)
  'utils/plugin-trust-read.ts': {
    run: invoke(PluginInstall),
    // The fixture artifact is signed under a key id the database does not
    // trust, so the run reads the trusted-key store and refuses by name. The
    // boot is what this case is about.
    noWrite: [{
      label: 'plugin install (key not trusted)',
      argv: ['@FIXTURE@/com.example.osf-plugin-1.0.0.osplugin', '--database-url', '@DB@', '--json'],
    }],
    write: [],
    note: 'it writes no database row in any mode: it only reads the trusted-key store, and an install lands under OS_HOME',
  },
  // [#45206] The boot `blank-single-values` and `blank-multi-values` add for a
  // sealed object that holds a blank: a utility, run through the first of them.
  'utils/sealed-row-rewrite.ts': {
    run: invoke(MigrateBlankSingleValues),
    noWrite: [{ label: 'migrate blank-single-values (sealed object)', argv: ['--object', 'osf_sealed', '--database-url', '@DB@', '--json'] }],
    write: [{
      label: 'migrate blank-single-values --apply (sealed object)',
      argv: ['--object', 'osf_sealed', '--apply', '--yes', '--sealer-stopped', '--database-url', '@DB@', '--json'],
    }],
  },
};

// ── The family, read off the source ──────────────────────────────────────────

/** Every non-test TypeScript module under `src/`, as a path relative to it. */
function sourceModules(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...sourceModules(abs));
    else if (/\.ts$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      out.push(relative(SRC, abs).split('\\').join('/'));
    }
  }
  return out;
}

/** A VALUE import of `bootSchemaStack` from the funnel's module. `import type` boots nothing. */
const VALUE_IMPORT = /import\s+(?!type\b)\{([^}]*)\}\s*from\s*['"][^'"]*schema-migrate\.js['"]/g;

function callsTheFunnel(source: string): boolean {
  for (const m of source.matchAll(VALUE_IMPORT)) {
    const names = m[1].split(',').map((s) => s.trim());
    if (names.some((n) => n === 'bootSchemaStack' || n.startsWith('bootSchemaStack '))) return true;
  }
  return false;
}

// ── Running the real command ─────────────────────────────────────────────────

interface RunResult {
  payload: any;
  exitCode: number;
}

/**
 * Run one command and capture its JSON document. `process.exitCode` is
 * process-global and `emitJson` sets it, so it is saved and restored. The
 * stdout spy is installed before the boot, because a `--json` boot reserves
 * stdout and keeps whatever `process.stdout.write` is at that moment.
 * A command that ends in `process.exit()` is trapped too.
 */
async function runJson(command: Invoke, argv: string[]): Promise<RunResult> {
  const savedExit = process.exitCode;
  const swallow = ((_chunk: unknown, ...rest: unknown[]) => {
    const cb = rest.find((a) => typeof a === 'function') as (() => void) | undefined;
    if (cb) cb();
    return true;
  }) as typeof process.stdout.write;
  const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(swallow);
  vi.spyOn(process.stderr, 'write').mockImplementation(swallow);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let processExit: number | undefined;
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    processExit = code ?? 0;
    throw new Error(`__PROCESS_EXIT__:${processExit}`);
  }) as never);
  let thrownExit: number | undefined;
  try {
    try {
      await command(argv);
    } catch (error) {
      const trapped = error instanceof Error && error.message.startsWith('__PROCESS_EXIT__');
      if (!trapped && !isExitSignal(error)) throw error;
      if (!trapped) thrownExit = (error as { oclif?: { exit?: number } }).oclif?.exit;
    }
    const out = stdout.mock.calls.map((c) => String(c[0])).join('').trim();
    let payload: any;
    try {
      payload = JSON.parse(out);
    } catch {
      payload = { unparsed: out.slice(-400) };
    }
    return { payload, exitCode: processExit ?? thrownExit ?? (process.exitCode as number | undefined) ?? 0 };
  } finally {
    process.exitCode = savedExit;
    vi.restoreAllMocks();
  }
}

// ── The fixture database ─────────────────────────────────────────────────────

let dir: string;
let templateDb: string;
const savedEnv: Record<string, string | undefined> = {};
const savedCwd = process.cwd();

function probe(dbFile: string): SqlDriver {
  return new SqlDriver({ client: 'better-sqlite3', connection: { filename: dbFile }, useNullAsDefault: true });
}

/**
 * The SERVING boot, `os dev` / `os serve`: the standalone stack plus the
 * platform plugins the family's commands read, started, so the seed loader
 * runs. Not `bootSchemaStack`, which is what is under test.
 */
async function bootServedStack(dbFile: string): Promise<void> {
  const { createStandaloneStack, Runtime } = await import('@objectstack/runtime');
  const { SettingsServicePlugin } = await import('@objectstack/service-settings');
  const stack = await createStandaloneStack({ projectRoot: dir, databaseUrl: `file:${dbFile}` });
  const runtime = new Runtime({ cluster: false });
  const kernel = runtime.getKernel();
  // A real served boot composes authentication, whose Default Organization
  // stamps the seed rows (ADR-0131 D9); the fresh tenant column is NOT NULL (D1).
  for (const plugin of withDefaultOrganization(stack.plugins)) await kernel.use(plugin as any);
  for (const plugin of await buildDataMigrationPlugins({ storage: true, automation: true, audit: true })) {
    await kernel.use(plugin as any);
  }
  await kernel.use(new SettingsServicePlugin({ registerRoutes: false }) as any);
  await runtime.start();
  try {
    const ql = kernel.getService('objectql') as IObjectQLEngine;
    const [acme] = await ql.find('osf_lead', { where: { name: 'Acme' } }, SYSTEM);
    expect(acme?.status, 'the served boot did not write the artifact seed: nothing to protect').toBe('open');
    // The operator's edit a seed replay would put back.
    await ql.update('osf_lead', { id: acme.id, status: 'won' }, SYSTEM);
    // Below the write door, which stores a blank as null.
    await (ql as any).getDriverForObject('osf_sealed').knex('osf_sealed').insert({ id: 's1', created_at: new Date().toISOString(), tenant_id: 'org_a', channel: '' });
  } finally {
    await kernel.shutdown();
  }
}

/** The schema plus every row of every table, ordered, as plain JSON. */
async function readState(dbFile: string): Promise<unknown> {
  const driver = probe(dbFile);
  const k = (driver as any).knex;
  try {
    const schema = await k.raw('SELECT type, name, sql FROM sqlite_master ORDER BY type, name');
    const rows: Record<string, unknown> = {};
    for (const entry of schema as Array<{ type: string; name: string }>) {
      if (entry.type !== 'table' || entry.name.startsWith('sqlite_')) continue;
      rows[entry.name] = await k.raw(`SELECT * FROM "${entry.name}" ORDER BY rowid`);
    }
    return { schema, rows };
  } finally {
    await driver.disconnect();
  }
}

/** The tables of a SQLite file, which is not created by asking. */
async function tablesIn(file: string): Promise<string[]> {
  if (!existsSync(file)) return [];
  const { schema } = await readState(file) as { schema: Array<{ type: string; name: string }> };
  return schema.filter((entry) => entry.type === 'table' && !entry.name.startsWith('sqlite_')).map((entry) => entry.name);
}

/**
 * The seeded row, projected onto the columns the served boot created. A write
 * mode is ALLOWED to schema-sync (it adds `phone`), so `SELECT *` would differ
 * for a reason that is not this pin's.
 */
async function readSeededRows(dbFile: string): Promise<unknown> {
  const driver = probe(dbFile);
  try {
    return await (driver as any).knex('osf_lead').select('id', 'name', 'status', 'updated_at', 'organization_id').orderBy('id');
  } finally {
    await driver.disconnect();
  }
}

let caseSeq = 0;

/** A fresh copy of the served database, and the argv with its placeholders filled. */
function prepareCase(argv: string[], opts: { absent?: boolean } = {}): { dbFile: string; argv: string[]; fill: (argv: string[]) => string[] } {
  caseSeq += 1;
  const caseDir = join(dir, 'cases', String(caseSeq));
  mkdirSync(caseDir, { recursive: true });
  const dbFile = join(caseDir, 'app.db');
  if (!opts.absent) copyFileSync(templateDb, dbFile);
  const fill = (raw: string[]): string[] =>
    raw.map((a) => a.replace('@DB@', `file:${dbFile}`).replace('@DIR@', caseDir).replace('@FIXTURE@', join(dir, 'fixture')));
  return { dbFile, argv: fill(argv), fill };
}

/** The runs a mode declares must precede it ({@link Mode.after}), on the same case. */
async function runBefore(run: Invoke, c: { fill: (argv: string[]) => string[] }, after: string[][] | undefined): Promise<void> {
  for (const argv of after ?? []) {
    const result = await runJson(run, c.fill(argv));
    expect(result.payload?.error, `a preceding run failed: ${JSON.stringify(result.payload).slice(0, 400)}`).toBeUndefined();
  }
}

/**
 * The `os plugin` commands' inputs, under `<dir>/fixture`: a publisher's
 * public key, and an artifact signed under its key id (`osf-publisher`) that
 * no case's database trusts.
 */
function writePluginFixture(): void {
  const fixture = join(dir, 'fixture');
  mkdirSync(fixture, { recursive: true });
  const publisher = generateEd25519KeyPair();
  writeFileSync(join(fixture, 'publisher.pub.pem'), publisher.publicKeyPem);
  const files: ArchiveFile[] = [{ path: 'dist/index.mjs', data: new TextEncoder().encode('export default {};\n') }];
  const manifest = {
    id: 'com.example.osf-plugin',
    version: '1.0.0',
    name: 'One-shot fixture',
    type: 'plugin',
    runtime: 'node',
    packaging: 'bundled',
    integrity: computeIntegrity(files),
  };
  files.push({ path: MANIFEST_FILENAME, data: new TextEncoder().encode(JSON.stringify(manifest)) });
  const artifact = new Uint8Array(createTarGz(files));
  const artifactPath = join(fixture, 'com.example.osf-plugin-1.0.0.osplugin');
  writeFileSync(artifactPath, artifact);
  writeFileSync(`${artifactPath}.sig`, signPayload(artifact, publisher.privateKeyPem, 'osf-publisher'));
}

beforeAll(async () => {
  for (const key of [...OVERRIDING_ENV, 'OS_ARTIFACT_PATH', 'NODE_ENV', 'OS_LIFECYCLE_DISABLED', 'OS_SECRET_KEY'] as const) {
    savedEnv[key] = process.env[key];
  }
  for (const key of OVERRIDING_ENV) delete process.env[key];
  delete process.env.OS_LIFECYCLE_DISABLED;
  process.env.NODE_ENV = 'production';
  // The key this production-posture file needs — the served boot and every
  // command that composes `SettingsServicePlugin` (`secret orphans`, `secret
  // rewrap`, which also resolves a provider of its own from it, and the
  // storage arm of `files-to-references` / `storage orphans`) construct a
  // `LocalCryptoProvider`, which refuses to start in production without one.
  // Declared here rather than inherited from a persisted
  // `$HOME/.objectstack/dev-crypto-key` (#16491): one fresh value for the
  // whole file, so every boot in it decrypts what the others wrote, and never
  // written to disk.
  process.env.OS_SECRET_KEY = randomBytes(32).toString('hex');

  dir = mkdtempSync(join(tmpdir(), 'os-21391-'));
  mkdirSync(join(dir, 'dist'), { recursive: true });
  mkdirSync(join(dir, 'data'), { recursive: true });
  // The standalone stack reads `OS_ARTIFACT_PATH`, else `<cwd>/dist/objectstack.json`.
  process.env.OS_ARTIFACT_PATH = join(dir, 'dist', 'objectstack.json');
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(SERVED_ARTIFACT));
  templateDb = join(dir, 'data', 'served.db');
  await bootServedStack(templateDb);
  // The commands run against the next release of the app.
  writeFileSync(process.env.OS_ARTIFACT_PATH, JSON.stringify(NEXT_ARTIFACT));
  writePluginFixture();
}, 180_000);

afterAll(() => {
  process.chdir(savedCwd);
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
});

// The commands take `process.cwd()` as the project root, as a real invocation
// from the project directory does.
beforeEach(() => { process.chdir(dir); });
afterEach(() => { process.chdir(savedCwd); });

// ── The cases ────────────────────────────────────────────────────────────────

describe('[#21391] the bootSchemaStack family is the table above', () => {
  it('every module that value-imports bootSchemaStack is declared, and nothing else is', () => {
    const found = sourceModules(SRC)
      .filter((rel) => rel !== 'utils/schema-migrate.ts')
      .filter((rel) => callsTheFunnel(readFileSync(join(SRC, rel), 'utf8')))
      .sort();
    // Non-vacuity: the detector finds the family's oldest member.
    expect(found).toContain('commands/migrate/plan.ts');
    expect(found, 'a bootSchemaStack caller is missing from CALLERS, or a declared one no longer boots')
      .toEqual(Object.keys(CALLERS).sort());
  });

  it('every caller declares at least one mode, and an empty side says why', () => {
    for (const [file, caller] of Object.entries(CALLERS)) {
      expect(caller.noWrite.length + caller.write.length, file).toBeGreaterThan(0);
      if (caller.noWrite.length === 0 || caller.write.length === 0) expect(caller.note, file).toBeTruthy();
    }
  });
});

describe('[#27123] the plugin install case reaches its boot, not an earlier refusal', () => {
  it('the fixture artifact passes every check before the store read, and the store read refuses its key', async () => {
    const caller = CALLERS['utils/plugin-trust-read.ts'];
    const c = prepareCase(caller.noWrite[0].argv);
    const result = await runJson(caller.run, c.argv);
    // A missing or malformed signature would refuse before the boot and
    // leave the no-write cases above holding vacuously. (The signature is
    // verified before the archive is read, so the archive no longer can.)
    expect(result.payload, JSON.stringify(result.payload).slice(0, 400)).toMatchObject({ error: 'signature_key_untrusted' });
    expect(result.exitCode).toBe(1);
  }, CASE_TIMEOUT_MS);
});

describe('[#45206] the sealed object case reaches its boot', () => {
  it('the fixture row is a blank in a sealed object, which the run decides on that boot', async () => {
    const caller = CALLERS['utils/sealed-row-rewrite.ts'];
    const result = await runJson(caller.run, prepareCase(caller.noWrite[0].argv).argv);
    expect(result.payload.report, JSON.stringify(result.payload).slice(0, 400)).toMatchObject({ blankValues: 1, sealed: { refused: [] } });
  }, CASE_TIMEOUT_MS);
});

const NO_WRITE = Object.entries(CALLERS).flatMap(([file, c]) => c.noWrite.map((m) => ({ file, run: c.run, ...m })));
const WRITE = Object.entries(CALLERS).flatMap(([file, c]) => c.write.map((m) => ({ file, run: c.run, ...m })));

describe('[#21391] a no-write mode leaves the database byte-identical, boot included', () => {
  it.each(NO_WRITE)('$label', async ({ run, argv }) => {
    const c = prepareCase(argv);
    const before = await readState(c.dbFile);
    const result = await runJson(run, c.argv);

    // The run reached its report or its refusal, never a failed boot.
    expect(result.payload?.error, JSON.stringify(result.payload).slice(0, 400)).not.toBe('boot_failed');
    expect(await readState(c.dbFile)).toEqual(before);
  }, CASE_TIMEOUT_MS);
});

describe('[#21391] a no-write mode does not bring a missing SQLite file into existence', () => {
  it.each(NO_WRITE)('$label', async ({ run, argv }) => {
    const c = prepareCase(argv, { absent: true });
    const result = await runJson(run, c.argv);

    for (const path of [c.dbFile, `${c.dbFile}-wal`, `${c.dbFile}-shm`, `${c.dbFile}-journal`]) {
      expect(existsSync(path), `${path} was created by a no-write mode`).toBe(false);
    }
    // Nothing to read there: whether the mode reports or refuses, `--json`
    // still answers with one JSON document (the declared narrowing's face).
    expect(result.payload?.unparsed, 'no JSON document on stdout').toBeUndefined();
  }, CASE_TIMEOUT_MS);
});

describe('[#21391] a write mode runs no seed write', () => {
  it.each(WRITE)('$label', async ({ run, argv, after }) => {
    const c = prepareCase(argv);
    await runBefore(run, c, after);
    const before = await readSeededRows(c.dbFile);
    expect(before).toEqual([expect.objectContaining({ name: 'Acme', status: 'won' })]);

    const result = await runJson(run, c.argv);
    // A mode that declares its preceding runs reached its own write, never a
    // refusal for want of them (the pin below would hold vacuously otherwise).
    if (after) expect(result.payload?.error, JSON.stringify(result.payload).slice(0, 400)).toBeUndefined();

    // A seed replay puts `won` back to `open` and bumps `updated_at`.
    expect(await readSeededRows(c.dbFile)).toEqual(before);
  }, CASE_TIMEOUT_MS);
});

describe('[#47322] without build output, no mode answers over a database that nobody named', () => {
  /** Modes that a project with neither build output nor config does not refuse, or not by this name. */
  const OTHERWISE: Record<string, string> = {
    'migrate plan': 'its report is what an empty database lacks',
    'migrate apply --yes': 'it creates what an empty database lacks',
    'plugin trust add': 'the first command of a new deployment of plugins alone',
    'plugin install (key not trusted)': 'refused all the same: an environment with no database trusts no key',
    'migrate organization-ownership --apply': 'refused before it boots: there is no plan file',
  };
  const REASON = 'fx47322 needs its environment';
  let project: string;
  let artifactPath: string | undefined;

  beforeEach(() => {
    artifactPath = process.env.OS_ARTIFACT_PATH;
    delete process.env.OS_ARTIFACT_PATH;
    project = mkdtempSync(join(tmpdir(), 'os-47322-'));
    process.chdir(project);
    project = process.cwd();
  });
  afterEach(() => {
    process.env.OS_ARTIFACT_PATH = artifactPath;
    process.chdir(savedCwd);
    rmSync(project, { recursive: true, force: true });
  });

  /** The mode as declared, naming no database. */
  const unnamed = (argv: string[]): string[] => argv
    .filter((arg, i) => arg !== '--database-url' && argv[i - 1] !== '--database-url')
    .map((arg) => arg.replace('@DIR@', project).replace('@FIXTURE@', join(dir, 'fixture')));

  it('every row of the table of exceptions is a mode', () => {
    const labels = [...NO_WRITE, ...WRITE].map((mode) => mode.label);
    expect(Object.keys(OTHERWISE).filter((label) => !labels.includes(label))).toEqual([]);
  });

  it.each([...NO_WRITE, ...WRITE])('$label', async ({ run, argv, label }) => {
    // No config either: the local file that would be opened is refused, and not created.
    if (!(label in OTHERWISE)) {
      const { payload, exitCode } = await runJson(run, unnamed(argv));
      expect(exitCode, JSON.stringify(payload).slice(0, 400)).toBe(label === 'audit verify' ? 2 : 1);
      if (payload.unparsed === undefined) {
        expect(payload).toMatchObject({
          error: 'no_build_output',
          artifact: join(project, 'dist', 'objectstack.json'),
          database: join(project, '.objectstack', 'data', 'objectstack.db'),
        });
      }
      expect(readdirSync(project)).toEqual([]);
    }

    // A config that does not load: the database it declares is not known.
    writeFileSync(join(project, 'objectstack.config.ts'), `throw new Error('${REASON}');\n`);
    const { payload, exitCode } = await runJson(run, unnamed(argv));
    expect(exitCode, JSON.stringify(payload).slice(0, 400)).toBeGreaterThan(0);
    if (payload.error === 'host_config_unloadable') expect(JSON.stringify(payload)).toContain(REASON);
    expect(readdirSync(project)).toEqual(['objectstack.config.ts']);
  }, CASE_TIMEOUT_MS);

  // [#47541] The other ways a config does not load, the other files a boot can
  // create, and the control: a config that loads still gets its database.
  it.each([
    ['a plugin entry that cannot be loaded', "export default { plugins: ['@objectstack-fixture/fx47541-absent'] };", []],
    ['metadata with no app id', "export default { objects: [{ name: 'fx47541_a', fields: { title: { type: 'text' } } }] };", []],
    ['a named database file that is not there', `throw new Error('${REASON}');`, ['--database-url', 'file:./named.db']],
  ])('migrate apply creates nothing over %s', async (_name, config, more) => {
    writeFileSync(join(project, 'objectstack.config.ts'), `${config}\n`);
    const { payload, exitCode } = await runJson(invoke(MigrateApply), ['--yes', '--json', ...more]);
    expect(exitCode).toBe(1);
    expect(payload).toMatchObject({
      message: 'refused_unloadable_host_config', created: [], applied: [], composition: { hostConfigLoaded: false },
    });
    expect(readdirSync(project)).toEqual(['objectstack.config.ts']);
  }, CASE_TIMEOUT_MS);

  it('migrate apply --json without --yes creates nothing, and lists what it would create', async () => {
    writeFileSync(join(project, 'objectstack.config.ts'),
      "export default { name: 'fx47541', objects: [{ name: 'fx47541_a', fields: { title: { type: 'text' } } }] };\n");
    const { payload, exitCode } = await runJson(invoke(MigrateApply), ['--json']);
    expect(exitCode).toBe(1);
    expect(payload).toMatchObject({
      message: 'confirmation_required', applied: [], database: join(project, '.objectstack', 'data', 'objectstack.db'),
    });
    expect(payload.pending.map((p: { table: string }) => p.table)).toContain('fx47541_a');
    expect(readdirSync(project)).toEqual(['objectstack.config.ts']);
  }, CASE_TIMEOUT_MS);

  it.each([
    ['a config that loads', ''],
    // Asked first, then read by the boot: what is applied never goes to the in-memory stand-in.
    ['a config that loads only the second time', 'if ((globalThis.fx47541 = (globalThis.fx47541 ?? 0) + 1) === 1) throw new Error("not yet");\n'],
  ])('migrate apply still creates the database of %s', async (_name, before) => {
    writeFileSync(join(project, 'objectstack.config.ts'),
      before + "export default { name: 'fx47541', objects: [{ name: 'fx47541_a', fields: { title: { type: 'text' } } }] };\n");
    const { payload, exitCode } = await runJson(invoke(MigrateApply), ['--yes', '--json']);
    expect(exitCode, JSON.stringify(payload).slice(0, 400)).toBe(0);
    expect(existsSync(join(project, '.objectstack', 'data', 'objectstack.db'))).toBe(true);
    expect(JSON.stringify(payload.created)).toContain('fx47541_a');
  }, CASE_TIMEOUT_MS);
  // [#47541] The local file is no database of a project whose config declares its own for every object.
  const DECLARED = { name: 'home47541', driver: 'sqlite', config: { filename: './home.db' } };
  const declareHome = (rules: object[] = []): void => writeFileSync(join(project, 'objectstack.config.ts'), `export default ${JSON.stringify({
    manifest: { id: 'com.example.fx47541', name: 'fx47541', namespace: 'fx47541', version: '0.0.0', type: 'app' },
    datasources: [DECLARED], datasourceMapping: [...rules, { default: true, datasource: DECLARED.name }],
    objects: ['fx47541_a', 'fx47541_b'].map((name) => ({ name, sharingModel: 'private', fields: { title: { type: 'text' } } })),
  })};\n`);
  const localFile = (): string => join(project, '.objectstack', 'data', 'objectstack.db');

  it.each(WRITE)('$label leaves no local file beside the declared database', async ({ run, argv, label }) => {
    declareHome();
    const { payload } = await runJson(run, unnamed(argv));
    expect(payload?.error, JSON.stringify(payload).slice(0, 400)).not.toBe('boot_failed');
    // `apply` creates every table the deployment has, and the package registry's is in the local file.
    if (label === 'migrate apply --yes') expect(await tablesIn(localFile())).toEqual(['sys_packages']);
    else expect(readdirSync(project).filter((name) => !name.startsWith('home.db'))).toEqual(['objectstack.config.ts']);
  }, CASE_TIMEOUT_MS);

  it('a writing command does create the local file where a rule keeps an object in it', async () => {
    declareHome([{ objectPattern: 'fx47541_b', datasource: 'default', priority: 1 }]);
    const { exitCode, payload } = await runJson(invoke(MigrateSummaryNulls), ['--apply', '--yes', '--json']);
    expect(exitCode, JSON.stringify(payload).slice(0, 400)).toBe(0);
    expect(await tablesIn(localFile())).toContain('fx47541_b');
    expect(await tablesIn(join(project, 'home.db'))).toContain('fx47541_a');
  }, CASE_TIMEOUT_MS);
});

describe('[#21391] a one-shot boot arms no lifecycle sweep', () => {
  /** The sweep's two timers, as `LifecycleService` holds them. Private, read on purpose: they ARE the arming. */
  const armed = (kernel: any): boolean => {
    const lifecycle = kernel.getService('lifecycle') as { initialTimer?: unknown; timer?: unknown };
    return lifecycle.initialTimer !== undefined || lifecycle.timer !== undefined;
  };

  it.each([
    ['the read-only boot', { deferSchemaDdl: true, readOnlyProbe: true }],
    ['the plain boot a write mode takes', {}],
  ] as Array<[string, Record<string, boolean>]>)('%s', async (_name, options) => {
    const c = prepareCase([]);
    const stack = await bootSchemaStack({ jsonOutput: false, databaseUrl: `file:${c.dbFile}`, projectRoot: dir, ...options });
    try {
      expect(armed(stack.kernel)).toBe(false);
    } finally {
      await stack.shutdown();
    }
  }, CASE_TIMEOUT_MS);

  it('the control: a served boot of the same stack arms it', async () => {
    const c = prepareCase([]);
    const { createStandaloneStack, Runtime } = await import('@objectstack/runtime');
    const stack = await createStandaloneStack({ projectRoot: dir, databaseUrl: `file:${c.dbFile}`, skipSeedData: true });
    const runtime = new Runtime({ cluster: false });
    const kernel = runtime.getKernel();
    // A real served boot composes authentication, whose Default Organization
  // stamps the seed rows (ADR-0131 D9); the fresh tenant column is NOT NULL (D1).
  for (const plugin of withDefaultOrganization(stack.plugins)) await kernel.use(plugin as any);
    await runtime.start();
    try {
      expect(armed(kernel)).toBe(true);
    } finally {
      await kernel.shutdown();
    }
  }, CASE_TIMEOUT_MS);
});

describe('[#21471] no mode creates key material in an empty key home, in a development posture', () => {
  /** Everything that decides the crypto posture and where the key home is. */
  const KEY_ENV = [
    'NODE_ENV', 'OS_SECRET_KEY', 'OS_DEV_CRYPTO_KEY', 'OBJECTSTACK_DEV_CRYPTO_KEY',
    'OS_HOME', 'OBJECTSTACK_HOME', 'OS_CRYPTO_AUTOKEY',
  ] as const;
  const fileEnv: Record<string, string | undefined> = {};
  let home: string;

  beforeEach(() => {
    for (const k of KEY_ENV) fileEnv[k] = process.env[k];
    for (const k of KEY_ENV) delete process.env[k];
    // Neither `test` (no disk, ephemeral key) nor `production` (refuses
    // without a key): the posture in which the default provider MINTS.
    process.env.NODE_ENV = 'development';
    home = mkdtempSync(join(dir, 'key-home-'));
    process.env.OS_HOME = home;
  });

  afterEach(() => {
    for (const k of KEY_ENV) {
      if (fileEnv[k] === undefined) delete process.env[k];
      else process.env[k] = fileEnv[k];
    }
  });

  it('the control: the settings service composed with its default provider mints a key file there', async () => {
    const c = prepareCase([]);
    const stack = await bootSchemaStack({
      jsonOutput: false,
      databaseUrl: `file:${c.dbFile}`,
      projectRoot: dir,
      // The report's own boot, with the composition `os secret orphans` used to pass.
      deferSchemaDdl: true,
      readOnlyProbe: true,
      extraPlugins: [new PlatformObjectsPlugin(), new SettingsServicePlugin({ registerRoutes: false })],
    });
    await stack.shutdown();
    expect(readdirSync(home)).toEqual(['dev-crypto-key']);
  }, CASE_TIMEOUT_MS);

  it.each([...NO_WRITE, ...WRITE])('$label', async ({ run, argv, ...mode }) => {
    const c = prepareCase(argv);
    await runBefore(run, c, 'after' in mode ? mode.after : undefined);
    const result = await runJson(run, c.argv);

    // The run reached its report or its refusal, never a failed boot: a boot
    // that never bound the settings service would leave the home empty too.
    expect(result.payload?.error, JSON.stringify(result.payload).slice(0, 400)).not.toBe('boot_failed');
    expect(readdirSync(home), 'key material was created in the key home').toEqual([]);
  }, CASE_TIMEOUT_MS);
});
