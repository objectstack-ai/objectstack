// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { chmod, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Command, Flags } from '@oclif/core';
import chalk from 'chalk';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { AUDIT_CHECKPOINT_SIGNER_SERVICE } from '@objectstack/spec/contracts';
import type { AuditProofBundle, AuditVerifyReport } from '@objectstack/plugin-audit';
import {
  printHeader,
  printSuccess,
  printWarning,
  printError,
  printInfo,
  printStep,
  createTimer,
  emitJson,
  isExitSignal,
  errorCodeFields,
} from '../../utils/format.js';
import { bootSchemaStack } from '../../utils/schema-migrate.js';
import { printReportedDatabase, reportedDatabase } from '../../utils/declared-default-database.js';
import { buildDataMigrationPlugins } from '../../utils/data-migration-plugins.js';
import { absentTableReads } from '../../utils/absent-table-reads.js';
import { exitOneShotCommand } from '../../utils/one-shot-exit.js';
import { examineArchiveTargets } from '../../utils/ledger-copy-archive.js';
import { oneShotCrypto, type OneShotCrypto } from '../../utils/one-shot-settings.js';
import { hostSeam } from '../../utils/audit-redaction-seal.js';
import { describeUnloadableHostConfig } from '../../utils/schema-migration-plugins.js';
import { EXPECTED_SIGNERS, mayRegisterCheckpointSigner, signerOfRun, type AuditSigner } from '../../utils/checkpoint-signer-known.js';
import { describeInstalledPluginsRead } from '../../utils/installed-plugins-reading.js';
import { describeInstalledPackageNotRead, describeInstalledPackagesRead, skippedSchemaSyncField } from '../../utils/installed-packages-reading.js';

type VerifyOptions = Parameters<typeof import('@objectstack/plugin-audit').verifyAuditLedger>[0];
type Driver = ReturnType<VerifyOptions['engine']['getDriverForObject']>;

/** Human output lists this many rows that are not `unmodified`; `--json` lists every one. */
const ROWS_SHOWN = 100;

/** [#47324] Printed when the boot skipped the schema sync; `--json` carries `schemaSync: 'skipped'`. */
const SKIPPED_SYNC_NOTE =
  'Schema sync was SKIPPED: this database\'s transport (the Turso REMOTE transport) cannot hold schema DDL back. This '
  + 'check writes nothing. A table the database lacks is read as no rows; a missing column can end the check with an error.';

/** ISO-8601: a date, or a date and time with a zone. */
const ISO_8601 = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}))?$/;

/** A signing key fingerprint: lowercase hex SHA-256 of the public key's bytes (Ed25519 raw, ES256 SPKI DER), as the check prints it. */
const FINGERPRINT = /^[0-9a-f]{64}$/;

/**
 * `os audit verify` — the live check of ADR-0154 D9: every chain of every
 * sealed object, recomputed from the hot store and the archive datasource and
 * judged against the signing keys this deployment vouches for only.
 *
 * It boots the stack the way the `os migrate audit-*` commands do — read-only
 * (`deferSchemaDdl`, `readOnlyProbe`), with the declared datasources connected
 * so a declared archive is reached — and opens the checkpoint seeds and the
 * signing keys' private halves through the crypto provider `os serve` seals
 * with (`oneShotCrypto`: the declaring plugin's, or the existing local data
 * key; it never mints one). A signing key is trusted only through its wrapped
 * private half: a key row nobody can open is named, and trusted by nothing.
 * The object set is the one `os serve` registers: the host config's plugins,
 * the plugins `os plugin install` installed, what `serve` mounts around them
 * and the installed packages, each for its declarations (`init()` runs,
 * `start()` does not, except the plugin that declares the crypto provider,
 * which `oneShotCrypto` boots whole), so a sealed object any of them declares
 * is checked. A deployment with no project config is composed the same way. A
 * ledger that stored checkpoints name and this boot does not register (its
 * plugin was removed, its licence lapsed) is named as not checked, and so is a
 * stored checkpoint that names no object: neither run passes.
 *
 * With a host `audit.checkpointSigner` registered, the trusted keys are the
 * ones it vouches for (Ed25519 or ES256, by the key's type) and the local
 * derivation is not asked: a key the local signer used stays trusted after
 * the switch only when the host signer pins it. The run prints which of the two
 * it judged with. When none is registered and a plugin of the host may register
 * one that this boot does not hold (`mayRegisterCheckpointSigner`), the run
 * cannot tell which one the host seals with, and gives no verdict. The operator
 * can state it with `--expect-signer`: `local` (there is none, the local key is
 * used; refused when one is registered) or `registered` (no verdict without
 * one). Without the flag, a verdict under the local key says that the key was
 * assumed.
 *
 * Every row a checkpoint lists reads `unmodified`, `modified`, `missing`,
 * `late`, `redacted` or `expired`; a row of a sealed window no trusted
 * checkpoint holds reads `late` and unsealed. It prints the fingerprints of
 * the keys it trusted, to publish out of band.
 *
 * `--out FILE` also writes the run's proof bundle
 * (`objectstack.audit.proof-bundle.v1`, or `v2` when the run left something
 * unchecked, which the bundle then names): the trusted public keys, the
 * checkpoints and amendments, and each judged row's leaf input — its value
 * columns as salted commitments only, never a value, salt or seed. It still
 * carries personal data: the clear columns (`user_id`, `actor`, `ip_address`,
 * `user_agent`, `tenant_id`) identify people, so a bundle is an export of the
 * ledger, handled as one and narrowed with `--org` / `--from` / `--to` (D9).
 * `--bundle FILE` re-judges such a bundle offline, with no boot and no
 * database, trusting only the keys named by `--trusted-key` fingerprints
 * (learnt out of band, at least one): never a key because the bundle carries
 * it. `--bundle` takes no `--out`, no boot flag, no scope flag and no
 * `--expect-signer` (the bundle keeps the scope and the signer of the run that
 * wrote it); `--trusted-key` is for `--bundle` only.
 *
 * Exit codes (D9): 0 when every chain, link and signature verifies and every
 * row is `unmodified`, `late` (sealed), `redacted` or `expired` — and when
 * nothing is sealed; 1 when any row is `modified`, `missing` or `late`
 * unsealed, or any chain fault was found; 2 when nothing judged failed and a
 * sealed ledger or a stored checkpoint was not checked, and, with no verdict,
 * for a usage error, a stack that would not boot, a signer that cannot be
 * resolved, is not known or is not the one stated, a crypto provider that
 * cannot open what is sealed, or an archive datasource a sealed object declares
 * that this boot did not connect.
 * Nothing is written.
 */
export default class AuditVerify extends Command {
  static override description =
    'Verify the sealed audit ledger (ADR-0154): recompute every checkpoint from the stored rows, hot and archived, ' +
    'check every link and signature against the trusted signing keys, and report each row unmodified, modified, ' +
    'missing, late, redacted or expired. Read-only. Exits 1 when anything does not verify, and 2 when a sealed ledger ' +
    'was not checked.';

  static override examples = [
    '$ os audit verify',
    '$ os audit verify --org org_123 --org org_456',
    '$ os audit verify --from 2026-11-01 --to 2026-11-08 --json',
    '$ os audit verify --expect-signer local',
    '$ os audit verify --out ledger-proof.json',
    '$ os audit verify --bundle ledger-proof.json --trusted-key <fingerprint>',
  ];

  static override flags = {
    // The one-shot family's shared boot flag, declared as `os migrate audit-key-material` declares it.
    'database-url': Flags.string({
      description: 'Database URL to verify (defaults to $OS_DATABASE_URL / the project DB)',
      env: 'OS_DATABASE_URL',
    }),
    org: Flags.string({
      description: "Check only this organization's chains (repeatable); without it, every chain, the deployment chain included",
      multiple: true,
    }),
    from: Flags.string({ description: 'Judge only rows of the windows from this ISO-8601 instant on' }),
    to: Flags.string({ description: 'Judge only rows of the windows before this ISO-8601 instant' }),
    'expect-signer': Flags.string({
      description:
        'State who signs the checkpoints of this deployment: local (its own local key; no plugin registers a signer) or ' +
        'registered (a checkpoint signer that a plugin registers). No verdict is given when this run finds otherwise',
      options: [...EXPECTED_SIGNERS],
    }),
    json: Flags.boolean({ description: 'Print the machine-readable report' }),
    out: Flags.string({
      description:
        'Also write the proof bundle to this file. It is an export of the ledger and carries personal data (its clear columns ' +
        'identify people): handle it as the ledger, and narrow it with --org / --from / --to. Value columns appear only as ' +
        'commitments; no salt or seed',
    }),
    bundle: Flags.string({
      description: 'Verify this proof bundle offline instead of the live ledger: no boot, no database (requires --trusted-key)',
    }),
    'trusted-key': Flags.string({
      description: "A signing key fingerprint --bundle trusts (repeatable); the bundle's own keys are trusted only through these",
      multiple: true,
    }),
  };

  /** `{ schemaSync: 'skipped' }` once a boot that skipped the schema sync is up: every `--json` document after it carries it. */
  private skippedSync: ReturnType<typeof skippedSchemaSyncField> = {};

  /**
   * The process ends when the check does, as the `os migrate audit-*` commands
   * end: the boot connects the declared datasources, and a pool it opened can
   * keep the event loop alive after the kernel reports a clean shutdown.
   */
  async run(): Promise<void> {
    await this.verify();
    await exitOneShotCommand(typeof process.exitCode === 'number' ? process.exitCode : 0);
  }

  private async verify(): Promise<void> {
    const { flags } = await this.parse(AuditVerify);
    const json = flags.json === true;
    const timer = createTimer();

    // `--bundle` is the offline check: exclusive with booting and with `--out`,
    // and the only mode `--trusted-key` belongs to. `--database-url` counts only
    // when given on the command line: `$OS_DATABASE_URL` also fills it.
    const given = (flag: string) => this.argv.some((arg) => arg === `--${flag}` || arg.startsWith(`--${flag}=`));
    if (flags.bundle !== undefined) {
      if (flags.out !== undefined) await this.refuse(json, 'usage', '--bundle verifies a bundle offline; it cannot also write one (--out).');
      if (given('database-url')) await this.refuse(json, 'usage', '--bundle verifies offline and boots nothing: --database-url does not apply.');
      const scoped = (['org', 'from', 'to'] as const).filter((flag) => flags[flag] !== undefined);
      if (scoped.length > 0) {
        await this.refuse(
          json,
          'usage',
          `--bundle judges the scope of the run that wrote it: ${scoped.map((f) => `--${f}`).join(', ')} apply when it is written (--out).`,
        );
      }
      if (flags['expect-signer'] !== undefined) {
        await this.refuse(
          json,
          'usage',
          '--bundle keeps the signer the run that wrote it judged with, and trusts the keys --trusted-key names: --expect-signer applies when it is written (--out).',
        );
      }
      const keys = (flags['trusted-key'] ?? []).map((key) => key.trim().toLowerCase());
      if (keys.length === 0) {
        await this.refuse(
          json,
          'usage',
          '--bundle requires at least one --trusted-key FINGERPRINT, learnt out of band: the keys a bundle carries are never trusted on its word.',
        );
      }
      const bad = keys.find((key) => !FINGERPRINT.test(key));
      if (bad !== undefined) await this.refuse(json, 'usage', `--trusted-key '${bad}' is not a signing key fingerprint (64 hex digits).`);
      await this.verifyBundle(flags.bundle, keys, json, timer);
      return;
    }
    if (flags['trusted-key'] !== undefined) {
      await this.refuse(json, 'usage', '--trusted-key applies to --bundle only: the live check trusts the keys this deployment vouches for.');
    }

    const from = flags.from === undefined ? undefined : instant(flags.from);
    const to = flags.to === undefined ? undefined : instant(flags.to);
    if (from === null) await this.refuse(json, 'usage', `--from '${flags.from}' is not an ISO-8601 date or date-time.`);
    if (to === null) await this.refuse(json, 'usage', `--to '${flags.to}' is not an ISO-8601 date or date-time.`);
    if (from && to && !(from.getTime() < to.getTime())) {
      await this.refuse(json, 'usage', `--from (${from.toISOString()}) must be before --to (${to.toISOString()}).`);
    }
    if (flags.org?.some((org) => org.trim() === '')) await this.refuse(json, 'usage', '--org needs an organization id.');

    if (!json) printHeader('Audit · verify');

    // The provider `os serve` seals with, composed before the boot. It never
    // mints a key: a missing one is refused once something sealed needs opening.
    let crypto: OneShotCrypto;
    try {
      crypto = await oneShotCrypto();
    } catch (error) {
      await this.refuse(json, 'crypto_provider_refused', error instanceof Error ? error.message : String(error));
      return;
    }

    if (!json) printStep('Booting data stack (read-only)…');
    let stack;
    try {
      stack = await bootSchemaStack({
        jsonOutput: json,
        databaseUrl: flags['database-url'],
        // The platform objects register `sys_secret`; plugin-audit registers the
        // ledger, the checkpoints and the signing keys.
        extraPlugins: [...(await buildDataMigrationPlugins({ audit: true })), ...crypto.plugins],
        // The object set `os serve` registers, for its declarations: the host
        // config's plugins (a ledger one of them declares is checked, and the
        // checkpoint signer it registers is asked), the plugins `os plugin
        // install` installed, what `serve` mounts around them (a host plugin
        // may depend on a capability provider), and the installed packages.
        composeHostStack: true,
        composeInstalledPlugins: true,
        composeServedPlatform: true,
        composeInstalledPackages: true,
        // A plugin this boot cannot compose does not end the boot: it is named,
        // a sealed ledger of it is reported as not checked, and without a
        // registered or a stated signer no verdict is given (`signerOfRun`). An
        // installed plugin that was refused mostly does not come this far:
        // `oneShotCrypto` above has refused the run, unless it is ruled out as
        // the crypto provider.
        leaveOutUncomposable: true,
        // Connect the declared datasources as `os serve` does, so a declared
        // archive datasource is registered under its name.
        composeDeclaredDatasources: true,
        // Read-only, the boot `os migrate plan` takes: no DDL, no new file.
        // A remote libSQL connection cannot hold DDL back: there the boot skips
        // the schema sync, and the check says so ([#47324]).
        deferSchemaDdl: true,
        deferredDdlUnsupported: 'skip-schema-sync',
        readOnlyProbe: true,
      });
    } catch (error) {
      await this.refuse(json, 'boot_failed', error instanceof Error ? error.message : String(error), { ...errorCodeFields(error) });
      return;
    }

    this.skippedSync = skippedSchemaSyncField(stack);
    if (!json && stack.schemaSync === 'skipped') printWarning(SKIPPED_SYNC_NOTE);

    try {
      const unloadable = describeUnloadableHostConfig(stack.composition);
      if (unloadable !== null) {
        await this.refuse(json, 'host_config_unloadable', unloadable);
        return;
      }
      const notComposed = stack.composition.notComposed ?? [];
      const guardNote = stack.composition.writeGuardNote ?? null;
      const installedPackages = stack.composition.installedPackages?.reading ?? null;
      const installedPlugins = stack.composition.installedPlugins ?? null;
      if (!json && installedPlugins !== null) printInfo(describeInstalledPluginsRead(installedPlugins));
      const engine = stack.kernel.getService('objectql') as (IObjectQLEngine & VerifyOptions['engine']) | undefined;
      if (typeof engine?.getDriverForObject !== 'function' || typeof engine?.registry?.getAllObjects !== 'function') {
        await this.refuse(json, 'no_engine', 'No ObjectQL engine on this stack: the ledger cannot be read.');
        return;
      }
      const { verifyAuditLedger } = await import('@objectstack/plugin-audit');

      // Reads only: a table the read-only boot measured absent holds nothing and
      // is not read, and nothing is written through this view.
      const reads = absentTableReads(stack, (object) => engine.getObject(object), { whereUnmeasured: true });
      const readView = (driver: Driver): Driver => driver && {
        find: (object: string, query: Record<string, unknown>) => reads.rows(object, () => driver.find(object, query)),
        count: async (object: string, query?: Record<string, unknown>) => (await reads.rows(object, async () => [await driver.count!(object, query)]))[0] ?? 0,
        create: async () => {
          throw new Error('os audit verify writes nothing');
        },
      };
      const view: VerifyOptions['engine'] = {
        registry: engine.registry,
        getDriverForObject: (object) => readView(engine.getDriverForObject(object)),
      };

      const sealed = view.registry.getAllObjects()
        .filter((o) => Boolean((o.lifecycle as { seal?: unknown } | undefined)?.seal))
        .map((o) => o.name);
      const stored = async (object: string): Promise<number> => (await view.getDriverForObject(object)
        ?.find(object, { orderBy: [{ field: 'id', order: 'asc' }], limit: 1 })
        .catch(() => []))?.length ?? 0;
      const checkpointsStored = await stored('sys_audit_checkpoint');

      // Each sealed object's declared archive: read when this boot connected
      // it, read as none when no datasource of that name exists, and the check
      // refused when one exists out of reach (every archived row would read missing).
      const archiveDrivers = new Map<string, Driver>();
      const archives = await examineArchiveTargets({
        engine,
        kernel: stack.kernel,
        reads: { find: (object, query, options) => reads.rows(object, () => engine.find(object, query, options)) },
        tables: sealed,
        run: async (driver, objects) => {
          for (const object of objects) archiveDrivers.set(object, driver as unknown as Driver);
          return { failures: 0 };
        },
      });
      const unreached = archives.filter((a) => a.status === 'not-connected' || a.status === 'unknown');
      if (unreached.length > 0) {
        await this.refuse(
          json,
          'archive_not_connected',
          unreached.map((a) =>
            `Archive datasource '${a.datasource}' (${a.objects.join(', ')}) is not connected on this boot` +
              `${a.connection ? ` (${a.connection.status}${a.connection.reason ? `: ${a.connection.reason}` : ''})` : ''}, ` +
              'so its archived rows cannot be read and every one would read missing. No verdict is given: make it ' +
              'reachable from where this command runs (declared in the stack config with `autoConnect: true`), and re-run.').join('\n'),
        );
        return;
      }
      const noArchive = new Set(archives.filter((a) => a.status === 'none').map((a) => a.datasource));

      // The provider the boot chose, confirmed as `os serve` confirms it. A
      // refusal stops the check only when something sealed needs opening.
      let refusal: string | null = crypto.key?.unavailable ?? null;
      try {
        crypto.provider.confirm();
      } catch (error) {
        refusal = error instanceof Error ? error.message : String(error);
      }
      if (refusal !== null && checkpointsStored > 0) {
        await this.refuse(
          json,
          'crypto_provider_refused',
          `The ledger holds checkpoints, and this run cannot open their seeds or signing keys: ${refusal} ` +
            'Run where the crypto provider `os serve` seals with is available.',
        );
        return;
      }

      // The trust anchor the sealer signs through: a host's `audit.checkpointSigner`, else the local key's.
      const trust = await hostSeam<NonNullable<VerifyOptions['trust']>>(stack.kernel, AUDIT_CHECKPOINT_SIGNER_SERVICE, {
        caller: 'Audit verify',
        consequence: 'no verdict is given; the check does not trust the local key in place of a service the host registered',
      });
      // None registered, and nothing stated: the local key may not be the host's,
      // and a verdict under it would then say nothing.
      const chosen = signerOfRun({
        expected: flags['expect-signer'] as AuditSigner | undefined,
        registered: trust !== undefined,
        signedStored: checkpointsStored > 0 || (await stored('sys_audit_amendment')) > 0,
        mayRegister: mayRegisterCheckpointSigner(stack.composition),
      });
      if ('error' in chosen) {
        await this.refuse(json, chosen.error, chosen.message, { notComposed, mayRegisterSigner: chosen.mayRegister, installedPlugins });
        return;
      }
      const { signer, note: signerNote } = chosen;

      let bundle: AuditProofBundle | undefined;
      const report = await verifyAuditLedger({
        engine: view,
        crypto: crypto.provider,
        ...(trust ? { trust } : {}),
        ...(flags.org ? { orgs: flags.org } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        archive: (datasource, object) => archiveDrivers.get(object) ?? (noArchive.has(datasource) ? 'none' : undefined),
        ...(flags.out !== undefined ? { onProofBundle: (written: AuditProofBundle) => { bundle = written; } } : {}),
      });

      // The bundle is written whatever the verdict: offline, it shows the same.
      const out = flags.out === undefined ? undefined : resolve(flags.out);
      if (out !== undefined) {
        try {
          await writeFile(out, `${JSON.stringify(bundle, null, 2)}\n`, { mode: 0o600 });
          // `mode` applies only when the file is created: an overwritten one is narrowed too.
          await chmod(out, 0o600);
        } catch (error) {
          await this.refuse(json, 'bundle_write_failed', `The proof bundle could not be written to ${out}: ${error instanceof Error ? error.message : String(error)}`);
          return;
        }
      }

      if (json) {
        reads.notice(true);
        await emitJson({ database: reportedDatabase(stack).database, ...this.skippedSync, signer, signerNote, report, notComposed, installedPlugins, installedPackages, guardNote, ...(out !== undefined ? { out } : {}), duration: timer.elapsed() });
        if (!report.ok) this.exit(exitCodeOf(report));
        return;
      }

      printReportedDatabase(stack);
      reads.notice(false);
      printInfo(
        trust
          ? `Signer: the checkpoint signer this host registers (${AUDIT_CHECKPOINT_SIGNER_SERVICE})`
          : `Signer: the local signing key${flags['expect-signer'] === 'local' ? ', as --expect-signer states' : ''}; no plugin this run loaded registers one`,
      );
      if (signerNote !== null) printInfo(signerNote);
      for (const line of notComposed) printWarning(`Not composed for this check. ${line}`);
      if (installedPackages !== null) {
        if (report.unchecked.length > 0) printInfo(describeInstalledPackagesRead(installedPackages));
        for (const pkg of installedPackages.notRead) {
          printWarning(describeInstalledPackageNotRead(pkg, installedPackages.readFrom ?? installedPackages.ledger));
        }
      }
      if (guardNote !== null) printWarning(`While this check loaded the plugins: ${guardNote}`);
      this.render(report);
      if (out !== undefined) {
        printSuccess(`Proof bundle written to ${out}. Check it offline with: os audit verify --bundle ${flags.out} --trusted-key <fingerprint>`);
        printWarning(
          'The bundle carries personal data: its clear columns (user, actor, IP address, user agent, organization) identify ' +
            'people. Keep and pass it on under the rules for the ledger it came from.',
        );
      }
      console.log(chalk.dim(`  ${timer.display()}`));
      console.log('');
      if (!report.ok) this.exit(exitCodeOf(report));
    } catch (error: any) {
      if (isExitSignal(error)) throw error;
      // The check did not finish: no verdict, so neither 0 nor 1.
      if (json) await emitJson({ error: 'verify_failed', message: error.message, ...errorCodeFields(error), ...this.skippedSync }, 0, { compact: true });
      else printError(error.message || String(error));
      this.exit(2);
    } finally {
      await stack.shutdown();
    }
  }

  /**
   * Report a refusal that ends the run with 2: no verdict was given.
   *
   * Declared below `verify()` on purpose: `diff-usage-error-stream.e2e.test.ts`
   * judges by line position, and a print call between `run()` and the first
   * read of the `--json` flag is the shape it refuses, whatever branch guards it.
   */
  private async refuse(json: boolean, error: string, message: string, detail: Record<string, unknown> = {}): Promise<never> {
    if (json) await emitJson({ error, message, ...detail, ...this.skippedSync }, 0, { compact: true });
    else printError(message);
    return this.exit(2);
  }

  /** The offline check of a proof bundle: no boot, no database, trust only through `keys`. */
  private async verifyBundle(path: string, keys: string[], json: boolean, timer: ReturnType<typeof createTimer>): Promise<void> {
    const file = resolve(path);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      const unreadable = !(error instanceof SyntaxError);
      await this.refuse(
        json,
        unreadable ? 'bundle_unreadable' : 'bundle_invalid',
        `${unreadable ? 'The proof bundle could not be read' : 'The proof bundle is not JSON'} (${file}): ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    const { AuditProofBundleError, verifyAuditProofBundle } = await import('@objectstack/plugin-audit');
    let report: AuditVerifyReport;
    try {
      report = await verifyAuditProofBundle(parsed, { trustedKeys: keys });
    } catch (error) {
      if (error instanceof AuditProofBundleError) await this.refuse(json, 'bundle_invalid', `${file}: ${error.message}`);
      await this.refuse(json, 'verify_failed', error instanceof Error ? error.message : String(error));
      return;
    }
    const signer = (parsed as AuditProofBundle).signer ?? null;
    if (json) {
      await emitJson({ bundle: file, signer, report, duration: timer.elapsed() });
      if (!report.ok) this.exit(exitCodeOf(report));
      return;
    }
    printHeader('Audit · verify (offline proof bundle)');
    printInfo(`Bundle: ${chalk.white(file)}, written by the check of ${(parsed as AuditProofBundle).checked_at}`);
    if (signer !== null) {
      printInfo(`Signer that check judged with, as it wrote down: ${signer === 'registered' ? 'the checkpoint signer its host registers' : 'the local signing key'}`);
    }
    this.render(report, true);
    console.log(chalk.dim(`  ${timer.display()}`));
    console.log('');
    if (!report.ok) this.exit(exitCodeOf(report));
  }

  private render(report: AuditVerifyReport, offline = false): void {
    console.log('');
    if (!report.sealed) {
      printSuccess('Nothing is sealed: no object declares lifecycle.seal and no checkpoint is stored, so there is nothing to verify.');
      return;
    }
    const scope = [
      report.scope.orgs ? `organization(s) ${report.scope.orgs.join(', ')}` : 'every chain, the deployment chain included',
      report.scope.from || report.scope.to ? `rows of the windows ${report.scope.from ?? '…'} to ${report.scope.to ?? '…'}` : null,
    ].filter(Boolean).join('; ');
    console.log(`  Sealed object(s): ${report.objects.length > 0 ? report.objects.join(', ') : 'none checked'}`);
    console.log(`  Scope: ${scope}`);
    console.log('');
    console.log(offline ? '  Signing keys trusted (--trusted-key):' : '  Trusted signing keys (publish these fingerprints out of band):');
    if (report.keys.trusted.length === 0) console.log(chalk.dim('    none'));
    for (const key of report.keys.trusted) console.log(`    ${chalk.white(key)}`);
    if (report.keys.untrusted.length > 0) {
      console.log(chalk.red('  Keys records name that no trusted key matches:'));
      for (const key of report.keys.untrusted) console.log(`    ${chalk.red(key)}`);
      if (report.keys.trusted.length === 0 && offline) {
        printWarning('No --trusted-key fingerprint names a key this bundle\'s records were signed with.');
      } else if (report.keys.trusted.length === 0) {
        printWarning(
          'No signing key opened with this run\'s crypto provider. If it is not the provider `os serve` seals with, ' +
            'the faults below say so, not that the ledger was changed.',
        );
      }
    }
    console.log('');
    for (const chain of report.chains) {
      const c = chain.counts;
      const parts = [
        `${c.unmodified} unmodified`,
        c.late ? `${c.late} late${c.unsealed ? ` (${c.unsealed} unsealed)` : ''}` : null,
        c.redacted ? `${c.redacted} redacted` : null,
        c.expired ? `${c.expired} expired` : null,
        c.modified ? chalk.red(`${c.modified} modified`) : null,
        c.missing ? chalk.red(`${c.missing} missing`) : null,
      ].filter(Boolean);
      console.log(`  ${chalk.white(chain.object)} ${chain.chain}: ${chain.checkpoints} checkpoint(s), ${parts.join(', ')}`);
    }
    if (report.rows.length > 0) {
      console.log('');
      console.log('  Rows that are not unmodified:');
      for (const row of report.rows.slice(0, ROWS_SHOWN)) {
        const verdict = row.verdict === 'late' && !row.sealed ? 'late, unsealed' : row.verdict;
        const failing = row.verdict === 'modified' || row.verdict === 'missing' || !row.sealed;
        const where = row.sequence === null ? 'no trusted checkpoint holds it' : `checkpoint ${row.sequence}`;
        console.log(`    ${failing ? chalk.red(verdict) : verdict}  ${row.object} ${row.chain} ${row.row} (${where})`);
      }
      if (report.rows.length > ROWS_SHOWN) {
        console.log(chalk.dim(`    … and ${report.rows.length - ROWS_SHOWN} more; --json lists every row.`));
      }
    }
    if (report.dangling.length > 0) {
      console.log('');
      console.log('  Redaction amendments whose rewrite never landed (the rows hold the sealed value):');
      for (const d of report.dangling) console.log(`    ${d.object} ${d.chain} ${d.row}.${d.column} (amendment ${d.amendment}, checkpoint ${d.sequence})`);
    }
    if (report.faults.length > 0) {
      console.log('');
      console.log(chalk.red('  Chain faults:'));
      for (const f of report.faults) console.log(`    ${chalk.red(f.kind)}  ${f.object} ${f.chain}: ${f.message}`);
    }
    if (report.uncovered && report.uncovered.length > 0) {
      const rows = report.uncovered.reduce((n, u) => n + u.rows, 0);
      console.log('');
      printWarning(
        `Sealing is behind: ${rows} row(s) past their sealing time are in no checkpoint yet, so this check says nothing about them. ` +
          'Each pass of `os serve` works through a backlog, so a later check should count fewer. If it does not, sealing is ' +
          'stopped: its AuditSealer error lines name the cause.',
      );
      for (const u of report.uncovered.slice(0, ROWS_SHOWN)) {
        console.log(`    ${u.object} ${u.chain}: ${u.rows} row(s), the oldest in the hour of ${u.oldest_window}`);
      }
      if (report.uncovered.length > ROWS_SHOWN) {
        console.log(chalk.dim(`    … and ${report.uncovered.length - ROWS_SHOWN} more chain(s); --json lists every one.`));
      }
    }
    for (const stop of report.uncovered_incomplete) {
      console.log('');
      printWarning(
        `The count of ${stop.object} rows waiting to be sealed could not finish: rows ${stop.from === null ? '' : `from ${stop.from} on `}` +
          `are not counted (${stop.message}). The verdict on the sealed rows is complete without it.`,
      );
    }
    if (report.unchecked.length > 0) {
      console.log('');
      printError(
        offline
          ? `NOT checked: ${report.unchecked.join(', ')}. The run that wrote this bundle found signed checkpoints of each and no ` +
              'declaration of the object, so the bundle holds none of its records.'
          : `NOT checked: ${report.unchecked.join(', ')}. The database holds signed checkpoints of each, and nothing this run ` +
              'composed declares the object, so none of its rows was read. Its plugin was removed or disabled, its licence ' +
              'lapsed, its installed plugin or package was not found or did not load, or it is one this run says it did not ' +
              'compose. Run the check where the stack declares the object. If the plugin is gone for good or the object was ' +
              'renamed, every run keeps this answer: a script can read `unchecked` in --json and accept the names it knows.',
      );
    }
    if (report.unnamed_checkpoints > 0) {
      console.log('');
      printError(
        `NOT checked: ${report.unnamed_checkpoints} stored checkpoint(s) that name no object (\`sealed_object\` is empty or not text). ` +
          'The sealer never writes one, so the record was changed in the database, and nothing could be judged against it.',
      );
    }
    console.log('');
    const t = report.totals;
    if (report.ok) {
      printSuccess(
        `The sealed ledger verifies: ${t.unmodified} unmodified, ${t.late} late, ${t.redacted} redacted, ${t.expired} expired, ` +
          'every link and signature under a trusted key.',
      );
    } else if (!judgedFailed(report)) {
      printWarning(
        `Every sealed ledger this run checked verifies: ${t.unmodified} unmodified, ${t.late} late, ${t.redacted} redacted, ${t.expired} expired. ` +
          'It did not check everything the ledger holds, so this is not a pass.',
      );
    } else {
      printError(
        `The sealed ledger does NOT verify: ${t.modified} modified, ${t.missing} missing, ${t.unsealed} late and unsealed, ` +
          `${report.faults.length} chain fault(s).`,
      );
    }
  }
}

/** Whether anything the check judged failed: D9's exit 1. */
function judgedFailed(report: AuditVerifyReport): boolean {
  const { modified, missing, unsealed } = report.totals;
  return report.faults.length > 0 || modified > 0 || missing > 0 || unsealed > 0;
}

/** The exit code of a report that is not `ok`: 1 when something judged failed, 2 when a ledger or a checkpoint was only not checked. */
function exitCodeOf(report: AuditVerifyReport): 1 | 2 {
  return judgedFailed(report) ? 1 : 2;
}

/** An ISO-8601 date or date-time as an instant, or `null` when it is neither. */
function instant(text: string): Date | null {
  if (!ISO_8601.test(text)) return null;
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : new Date(ms);
}
