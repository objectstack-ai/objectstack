// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os deploy` — put the app in this directory on your ObjectOS Cloud
 * environment, with no flags: build it, publish it as a dev version, install
 * that version into your organization's environment, and wait until the
 * environment serves it.
 *
 * ## Why one command whose defaults are the whole loop
 *
 * The same loop through `os package publish` is five things to remember — run
 * `os build` first, bump `manifest.version` every time (or the control plane
 * answers "version already exists"), know the environment id, pass
 * `--install`, and then guess when the environment has actually switched.
 * Every one of those is a default here; flags exist only for the uncommon
 * case (`--env` for an account that reaches several environments,
 * `--no-wait` to return as soon as the install is recorded).
 *
 * `os package publish` keeps its meaning: publish a RELEASE — the version the
 * manifest says — with `--install` optional. This command never publishes a
 * release version: what it mints is `<manifest.version>-dev.<YYYYMMDDHHMMSS>`
 * (`utils/dev-version.ts`).
 *
 * ## The order, and why every refusal comes before the first write
 *
 *   1. credential (`resolveCloudCredential`, shared with `os package publish`);
 *   2. environment (`resolveInstallTarget`, shared with `os package publish
 *      --install`) — none or several ⇒ refuse, naming `--env`;
 *   3. build (`compileForDeploy`) — a failed build prints its reasons and exits;
 *   4. version — a `manifest.version` that is not semver is refused;
 *   5. publish + install — `os package publish` itself, run in this process
 *      with the version and environment decided above, so the manifest id,
 *      namespace and `objectstack.manifest.json` rules stay in ONE place;
 *   6. wait (`waitUntilServed`, polling `data.served` — objectstack-ai/cloud#3651)
 *      — each poll first sends one request to the environment itself, because
 *      its builds are request-driven; live ⇒ 0; the environment's build failed
 *      ⇒ its reason and 1; timeout ⇒ what it waited for and 1.
 *
 * Steps 1–4 write nothing anywhere, so a refusal there leaves no package row,
 * no version and no installation behind.
 *
 * ⛔ No deploy on save, and no `os dev` watcher calls this: on ObjectOS Cloud
 * an organization's one environment is its production (cloud ADR-0024), so a
 * deploy is always a person's deliberate act — `os dev` offers it on a key.
 *
 * ⛔ Not the retired `os publish` id (see `package/publish.ts`'s header), on
 * purpose: that id is documented as removed and must stay unresolvable.
 *
 * ## A self-hosted runtime target
 *
 * When `os environments use-runtime` made a self-hosted runtime (the Docker
 * image, Community or Enterprise) the active deploy target, the same command
 * with no flags deploys THERE instead (`--env` still names a cloud environment
 * and deploys to it). There is no catalog and no version to mint: the build is
 * sent inline to the runtime's install-local door — `os package install` itself,
 * run in this process with the remembered url and key, so its refusals and
 * answers stay in ONE place:
 *
 *   1. build (`compileForDeploy`), as above;
 *   2. the dry run — the runtime's package upgrade plan of the installed
 *      version against this build, printed; nothing is installed. A runtime
 *      that refuses it, or does not serve install-local, stops the deploy here
 *      with its sentence and exit 1;
 *   3. the install, with `--confirm-global-uniques`, `--confirm-access-upgrade`
 *      and `--confirm-upgrade` passed through; the door's refusals
 *      (installation-wide uniques, an access upgrade or a schema upgrade to
 *      confirm, …) stop the deploy with exit 1, and their retry names
 *      `os deploy`, so every confirmation the install prints is one this
 *      command declares;
 *   4. the answer — install-local registers the package in the live kernel
 *      before it answers, so the answer IS "live": `hotLoaded` ⇒ 0; a package
 *      the running kernel could not load ⇒ 1, naming the restart it waits for.
 *
 * Whether an upgrade is refused for a rename or a type change (epic
 * cloud#3652 Q3) is install-local's verdict, not this command's: a refusal it
 * answers is printed and stops the deploy like any other.
 *
 * ## Showing the plan before the install (epic cloud#3652 Q3)
 *
 * The plan is printed by the shared printer (`utils/upgrade-plan.ts`), the one
 * `os package install --dry-run` prints with. A plan with only additions and
 * declared renames installs with no question asked, so the `d` key in
 * `os dev` stays one key press. Around it, on a self-hosted runtime target:
 *
 *   - `--dry-run` stops after the plan: build, dry run, plan printed, and
 *     nothing installed. It also says whether the install would stop for a
 *     confirmation, read with the framework's own verdict function off the
 *     plan the runtime answered; the token comes only from the install's
 *     refusal.
 *   - On a terminal (stdin and stdout both a TTY, so also under the `d` key,
 *     which hands the terminal to this command while it runs), the Q3
 *     refusal is followed by a question: yes sends the same install again
 *     with the finding-set token the refusal carried; anything else deploys
 *     nothing and exits 1. Never asked off a terminal or under `--json`.
 *   - `--json` prints ONE document on stdout — the plan, the result and, when
 *     the runtime refused, the refusal beside it — and every human line goes
 *     to stderr. A refusal or a failure exits non-zero.
 *
 * ⛔ No `--rename` flag (epic ruling D3): a rename is declared in the package,
 * on the new field's `renamedFrom`, and the refusal says so.
 *
 * ## The ObjectOS Cloud target and the same stop (#30887)
 *
 * The control plane judges the install inside the version POST, with the
 * platform's own verdict, before any write (`utils/publish-confirm-upgrade.ts`
 * says what its door serves). So on this target:
 *
 *   - where the control plane offers a dry run of the install (cloud#5409,
 *     confirmed by a capability read that cannot write — `utils/publish-dry-run.ts`),
 *     the plan prints first, grouped by change, and the renames the package
 *     declared print under the install result; where it does not, nothing is
 *     previewed and the install's own refusal is the stop;
 *   - a plan with no finding installs with no question, as above;
 *   - the Q3 refusal stops the deploy with its findings and both ways forward
 *     (`renamedFrom` on the new field, or `os deploy --env <refused env>
 *     --confirm-upgrade <token>`: the environment pinned, the token never
 *     printed — `CLOUD_RETRY_FLAGS`), exit 1; the control plane stored no version, so nothing was published;
 *   - on a terminal the refusal is followed by the same question as on a
 *     self-hosted runtime: yes sends the same version again with the token;
 *   - `--confirm-upgrade` sends the token on the first POST;
 *   - `--json` prints the one document: `plan` and `environment` are the dry
 *     run's, and `null` where the control plane offers none.
 *
 * The control plane stops an upgrade that would change what an access choice
 * made in the environment covers in the same way, before the schema one
 * (`utils/publish-access-upgrade.ts`): `--confirm-access-upgrade` sends its
 * token, the retry carries every token still needed, and on a terminal the same
 * question confirms it. A dry run finds both kinds at once, so one question and
 * one command cover both; without one they are met, and asked, one after the
 * other.
 *
 * `--dry-run` builds, reads the dry run and stops, exit 0, writing nothing:
 * the package is addressed by its manifest id, so not even its row is
 * upserted. Where the control plane offers no dry run it exits 1 having sent
 * only the capability read — a flag that previews nothing must never let a
 * deploy through. The self-hosted confirmation `--confirm-global-uniques` is
 * refused there too.
 */

import { readFile } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { Command, Flags } from '@oclif/core';
import { emitJson, printError, printHeader, printStep, printSuccess, printWarning, isExitSignal } from '../utils/format.js';
import { reserveStdoutForJson } from '../utils/json-stdout.js';
import { canAskOnTerminal, askYesNo } from '../utils/terminal-confirm.js';
import { previewSchemaUpgradeStop } from '../utils/upgrade-plan.js';
import { DEFAULT_CLOUD_URL, resolveCloudCredential } from '../utils/cloud-config.js';
import { describeEnvironment, resolveInstallTarget } from '../utils/install-target.js';
import { compileForDeploy } from '../utils/deploy-build.js';
import { devVersion } from '../utils/dev-version.js';
import { fetchEnvironmentOrigin, waitUntilServed, wakeEnvironment, type ServedVersionVerdict } from '../utils/served-version.js';
import { activeRuntimeTarget } from '../utils/runtime-target.js';
import type { RuntimeTarget } from '../utils/cloud-config.js';
import PackagePublish, { type PublishOutcome } from './package/publish.js';
import { retryCommandOf, type PublishRefusal, type RetryFlagSpec } from '../utils/publish-confirm-upgrade.js';
import { previewStops, type PublishPreview } from '../utils/publish-dry-run.js';
import {
  confirmCommand,
  confirmationFlags,
  confirmationsFor,
  hasStop,
  type AccessUpgradeFinding,
  type UpgradeConfirmations,
  type UpgradeStops,
} from '../utils/publish-access-upgrade.js';
import PackageInstall, { type PackageInstallOutcome } from './package/install.js';

/** The artifact the build writes and the publish reads — `os build`'s default output. */
export const DEPLOY_ARTIFACT = 'dist/objectstack.json';

/** How often the wait asks the control plane. */
export const DEPLOY_POLL_INTERVAL_MS = 3_000;

/** The install confirmations this command passes through to a self-hosted runtime's install. */
const CONFIRMATION_FLAGS = ['confirm-global-uniques', 'confirm-access-upgrade', 'confirm-upgrade'] as const;

/**
 * The flags only a self-hosted runtime target reads; the ObjectOS Cloud target
 * refuses each by name. The other confirmations and `--json` serve both targets.
 */
const RUNTIME_ONLY_FLAGS = ['confirm-global-uniques'] as const;

/**
 * The typed flags the ObjectOS Cloud stop's retry line keeps (an allowlist:
 * `--token` is never printed). `--env` is not kept as typed: the retry
 * always names the environment the refusal came from, because the confirming
 * token is the findings' digest and names no environment, so a retry that
 * fell back to the active environment could confirm the same findings into
 * one whose refusal was never shown.
 */
const CLOUD_RETRY_FLAGS: ReadonlySet<string> = new Set(['server', 'wait', 'wait-timeout', 'json']);

/**
 * `os deploy --json`'s one document, on either target.
 *
 * `plan` and `environment` are the dry-run reading, verbatim — the self-hosted
 * runtime's, or the control plane's where it offers one (`null` where it
 * does not, its refusal carrying the verdict's findings and not the plan); `refusal` is the door's error envelope,
 * verbatim, when it refused; `wouldStop` is the Q3 findings the install asks
 * to confirm — on a runtime the dry run's preview of them, on ObjectOS Cloud
 * the ones its refusal listed (`null`: none read); `accessWouldStop` is the
 * same for the access findings, on ObjectOS Cloud only; `confirm` is the
 * command that confirms exactly the refused findings, of either kind.
 */
export interface DeployDocument {
  target: 'runtime' | 'cloud';
  url: string | null;
  result: 'planned' | 'installed' | 'refused' | 'failed';
  package: { manifestId: string; version: string; installedVersion: string | null } | null;
  plan: unknown;
  environment: unknown;
  wouldStop: Array<{ kind?: string; describe?: string }> | null;
  accessWouldStop: AccessUpgradeFinding[] | null;
  /** The permission widening the control plane's dry run read (kind → names), which the install refuses until accepted; `null`: none read or none asked for. */
  permissions: Record<string, string[]> | null;
  refusal: { status: number; code: string | null; message: string; details: unknown } | null;
  confirm: string | null;
  error: string | null;
}

/** The given confirmations as `os package install` argv: a switch as itself, a token after its flag. */
function confirmationArgv(flags: { [K in (typeof CONFIRMATION_FLAGS)[number]]?: string | boolean }): string[] {
  return CONFIRMATION_FLAGS.flatMap((flag) => {
    const value = flags[flag];
    if (value === undefined || value === false) return [];
    return value === true ? [`--${flag}`] : [`--${flag}`, value];
  });
}

export default class Deploy extends Command {
  static override description =
    'Deploy this app to your ObjectOS Cloud environment (build it, publish a dev version, install it, and wait until '
    + 'it is live), or to the self-hosted runtime `os environments use-runtime` made the active target';

  static override examples = [
    '$ os deploy',
    '$ os deploy --env env_abc123    # your account reaches several environments',
    '$ os deploy --no-wait           # return once the install is recorded',
    '$ os deploy --confirm-global-uniques                 # self-hosted: confirm installation-wide uniques',
    '$ os deploy --confirm-access-upgrade <finding-set>   # confirm the access findings the refusal printed',
    '$ os deploy --confirm-upgrade <finding-set>          # confirm the schema findings the refusal printed',
    '$ os deploy --dry-run                                # print the upgrade plan, install nothing',
    '$ os deploy --json                                   # the plan, the result and any refusal as one JSON document',
  ];

  static override flags = {
    env: Flags.string({
      description:
        'Environment id to deploy into. Defaults to the environment `os environments switch` recorded '
        + "for this control plane, then to your organization's only environment",
      env: 'OS_ENVIRONMENT_ID',
    }),
    wait: Flags.boolean({
      description: 'Wait until the environment serves the new version (default: on). Disable with --no-wait.',
      default: true,
      allowNo: true,
    }),
    // 600 s, not less: a failed build is reported only after three failed
    // rounds in a row (or a build that outruns its own timeout), so a broken
    // build can read `pending` for minutes before it reads `failed`.
    'wait-timeout': Flags.integer({
      description: 'Seconds to wait for the environment to serve the new version',
      default: 600,
      min: 1,
    }),
    server: Flags.string({
      char: 's',
      description: 'ObjectOS Cloud control-plane URL (override for self-hosted control planes)',
      env: 'OS_CLOUD_URL',
      default: DEFAULT_CLOUD_URL,
    }),
    token: Flags.string({
      char: 't',
      description: 'API key for ObjectOS Cloud (bearer token; defaults to OS_CLOUD_API_KEY / OS_TOKEN, then `os cloud login`)',
      env: 'OS_CLOUD_API_KEY',
    }),
    // The installation-wide uniques' confirmation, passed through like the
    // two upgrade confirmations below: the embedded install's
    // UNIQUE_SCOPE_CONFIRMATION_REQUIRED stop prints
    // `os deploy --confirm-global-uniques` as its retry.
    'confirm-global-uniques': Flags.boolean({
      description:
        "Self-hosted runtime target: confirm this app's installation-wide (`unique: 'global'`) constraints are "
        + "genuinely platform-wide when the runtime's refusal asks (as `os package install --confirm-global-uniques`)",
    }),
    'confirm-access-upgrade': Flags.string({
      description:
        'Confirm the access findings of this upgrade (an access choice made in the target system that the new version '
        + "would change) with the finding-set token the refusal printed: the self-hosted runtime's (as `os package "
        + "install --confirm-access-upgrade`) or the ObjectOS Cloud control plane's (as `os package publish --install "
        + '--confirm-access-upgrade`)',
    }),
    // [epic cloud#3652 Q3, #30884] The schema findings' confirmation, passed
    // through to the install as `--confirm-access-upgrade` is: the embedded
    // install's refusal prints `os deploy --confirm-upgrade <token>` as its
    // retry, so this command must take it.
    'confirm-upgrade': Flags.string({
      description:
        'Confirm the schema findings of this upgrade (a suspected rename, a type change that is not safe) with the '
        + "finding-set token the refusal printed: the self-hosted runtime's (as `os package install --confirm-upgrade`) "
        + "or the ObjectOS Cloud control plane's (as `os package publish --install --confirm-upgrade`)",
    }),
    // [epic cloud#3652 Q3, #30887] The plan without the install.
    'dry-run': Flags.boolean({
      description:
        'Build, print the upgrade plan of the installed version against this build, say whether the install would '
        + 'stop for a confirmation, and install nothing. On ObjectOS Cloud it needs a control plane that offers a dry '
        + 'run (and a package it already knows), and exits non-zero without one',
      default: false,
    }),
    json: Flags.boolean({
      description:
        'Print one JSON document on stdout (the result, any refusal and the plan, where a dry run read one); '
        + 'progress goes to stderr, and a refusal or a failure exits non-zero',
      default: false,
    }),
  };

  async run(): Promise<void> {
    const { flags } = await this.parse(Deploy);
    // `--json`: stdout carries the one document; every human line goes to
    // stderr. Released when the command ends, so an in-process caller (a
    // test) gets its stdout back.
    const releaseStdout = flags.json ? reserveStdoutForJson() : undefined;
    printHeader('Deploy');
    // `runtime` until the target is known, as before the cloud target took
    // `--json`: a failure reading the runtime target is a runtime failure.
    let targetKind: DeployDocument['target'] = 'runtime';

    try {
      // 0. Target: the self-hosted runtime when it is the active one and no
      // cloud environment was named.
      const runtime = flags.env ? undefined : await activeRuntimeTarget();
      if (runtime) {
        await this.deployToRuntime(runtime, confirmationArgv(flags), { dryRun: flags['dry-run'], json: flags.json });
        return;
      }
      targetKind = 'cloud';
      for (const flag of RUNTIME_ONLY_FLAGS) {
        if (flags[flag] === undefined || flags[flag] === false) continue;
        const message = `\`--${flag}\` confirms a self-hosted runtime's refusal; the deploy target is ObjectOS Cloud. `
          + 'Drop the flag, or record the runtime with `os environments use-runtime <url> --token <key>`.';
        printError(message);
        if (flags.json) {
          await emitJson(deployDocument({ target: 'cloud', result: 'failed', error: message }));
        }
        this.exit(1);
        return;
      }

      await this.deployToCloud(flags);
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      if (flags.json) await emitJson(deployDocument({ target: targetKind, result: 'failed', error: (error as Error).message }));
      this.exit(1);
    } finally {
      releaseStdout?.();
    }
  }

  /**
   * The ObjectOS Cloud half: credential → environment → build → version →
   * publish + install (the hosted Q3 stop, the header's "The ObjectOS Cloud
   * target and the same stop") → wait.
   */
  private async deployToCloud(flags: {
    env?: string; wait: boolean; 'wait-timeout': number; server: string; token?: string;
    'confirm-upgrade'?: string; 'confirm-access-upgrade'?: string; json: boolean; 'dry-run': boolean;
  }): Promise<void> {
    const doc: DeployDocument = deployDocument({ target: 'cloud' });
    const finish = async (code: number, update: Partial<DeployDocument>): Promise<void> => {
      Object.assign(doc, update);
      if (flags.json) await emitJson(doc);
      if (code !== 0) this.exit(code);
    };

    // 1. Credential.
    const { token, baseUrl } = await resolveCloudCredential({ token: flags.token, server: flags.server });
    doc.url = baseUrl;
    if (!token) {
      const message = 'Not logged in to ObjectOS Cloud. Run `os cloud login` first, then `os deploy` again.';
      printError(message);
      await finish(1, { error: message });
      return;
    }

    // 2. Environment — before the build, so a deploy that has nowhere to go
    // says so in a second rather than after a compile.
    const target = await resolveInstallTarget({
      subject: '`os deploy`',
      explicit: flags.env,
      baseUrl,
      token,
      timeoutMs: 30_000,
    });
    if (target.kind === 'refused') {
      printError(target.message);
      await finish(1, { error: target.message });
      return;
    }
    const where = describeEnvironment({ id: target.environmentId, displayName: target.displayName });
    printStep(
      target.source === 'only'
        ? `Deploying to ${where}, your organization's only environment`
        : `Deploying to ${where}`,
    );

    // 3. Build.
    const artifactPath = resolvePath(process.cwd(), DEPLOY_ARTIFACT);
    printStep('Building...');
    if (compileForDeploy(artifactPath, ...(flags.json ? [{ stdoutToStderr: true }] : [])) !== 0) {
      const message = 'The build failed — fix the errors above, then run `os deploy` again. Nothing was published.';
      printError(message);
      await finish(1, { error: message });
      return;
    }

    // 4. Version.
    let artifact: any;
    try {
      artifact = JSON.parse(await readFile(artifactPath, 'utf-8'));
    } catch (err: any) {
      const message = `The build reported success but ${DEPLOY_ARTIFACT} cannot be read: ${err.message}`;
      printError(message);
      await finish(1, { error: message });
      return;
    }
    const versioned = devVersion(artifact?.manifest?.version, new Date());
    if (!versioned.ok) {
      const message = `${versioned.reason}. Fix \`manifest.version\` in objectstack.config.ts, then run \`os deploy\` again.`;
      printError(message);
      await finish(1, { error: message });
      return;
    }

    // The retry a refusal prints and `--json` reports as `confirm`: this run's
    // own target, pinned to the environment the refusal came from.
    const retry = retryCommandOf(
      'os deploy',
      this.argv,
      Deploy.flags as Record<string, RetryFlagSpec>,
      CLOUD_RETRY_FLAGS,
      ['--env', target.environmentId],
    );

    // 5. Publish + install, through `os package publish` itself. Its refusal
    // ends with its own exit; that exit is caught here so this command
    // decides what follows (the question, the document) and exits once.
    let preview: PublishPreview | undefined;
    const publish = async (
      confirmations: UpgradeConfirmations,
      options: { dryRun?: boolean; skipPreview?: boolean } = {},
    ): Promise<{ outcome?: PublishOutcome; refusal?: PublishRefusal; stopped: boolean }> => {
      const command = new PackagePublish(
        [
          artifactPath,
          '--version', versioned.version,
          '--install',
          '--env', target.environmentId,
          '--server', baseUrl,
          ...(flags.token ? ['--token', flags.token] : []),
          ...confirmationFlags(confirmations),
          ...(options.dryRun ? ['--dry-run'] : []),
        ],
        this.config,
      );
      command.retryCommand = retry;
      command.skipPreview = options.skipPreview === true;
      // The confirmed re-send reads no plan again: hand it the first one, so
      // the declared renames still print under its install result.
      if (command.skipPreview && preview) command.preview = preview;
      try {
        await command.run();
        return { outcome: command.outcome, refusal: command.refusal, stopped: false };
      } catch (error) {
        if (!isExitSignal(error)) throw error;
        return { outcome: command.outcome, refusal: command.refusal, stopped: true };
      } finally {
        // The plan the control plane's dry run answered (none where it offers
        // no dry run, and none on the confirmed re-send, which skips it).
        if (command.preview) preview = command.preview;
      }
    };
    const planOf = (): Partial<DeployDocument> => (preview
      ? { plan: preview.plan, environment: preview.environment, permissions: preview.widenedPermissions }
      : {});

    // The tokens sent so far: the typed ones, then each one confirmed below.
    let sent: UpgradeConfirmations = { access: flags['confirm-access-upgrade'], schema: flags['confirm-upgrade'] };
    const stopsOf = (refusal: PublishRefusal | undefined): UpgradeStops => ({ access: refusal?.accessUpgrade, schema: refusal?.schemaUpgrade });
    const refusalOf = (refusal: PublishRefusal | undefined): Partial<DeployDocument> => {
      if (!refusal) return { result: 'failed' };
      const stops = stopsOf(refusal);
      const details = (refusal.details ?? {}) as { manifest_id?: unknown; version?: unknown; previous_version?: unknown };
      return {
        result: 'refused',
        refusal: { status: refusal.status, code: refusal.code, message: refusal.message, details: refusal.details },
        confirm: hasStop(stops) ? confirmCommand(retry, stops, sent) : null,
        wouldStop: stops.schema?.findings ?? null,
        accessWouldStop: stops.access?.findings ?? null,
        package: typeof details.manifest_id === 'string'
          ? {
            manifestId: details.manifest_id,
            version: typeof details.version === 'string' ? details.version : versioned.version,
            installedVersion: typeof details.previous_version === 'string' ? details.previous_version : null,
          }
          : null,
      };
    };

    // `--dry-run`: the control plane's plan for this build, and nothing written.
    if (flags['dry-run']) {
      const dry = await publish(sent, { dryRun: true });
      if (dry.stopped || !preview) {
        await finish(1, { ...refusalOf(dry.refusal), ...planOf(), error: `${baseUrl} did not answer the dry run with a plan (see above). Nothing was published.` });
        return;
      }
      const stops = previewStops(preview);
      const accessUnread = preview.unavailable.includes('access');
      await finish(0, {
        result: 'planned',
        ...planOf(),
        package: { manifestId: preview.manifestId ?? String(artifact?.manifest?.id ?? ''), version: versioned.version, installedVersion: preview.previousVersion },
        wouldStop: stops.schema?.findings ?? [],
        accessWouldStop: stops.access?.findings ?? (accessUnread ? null : []),
        confirm: hasStop(stops) ? confirmCommand(retry, stops, sent) : null,
      });
      if (!flags.json) printSuccess(`Dry run: nothing was published or installed into ${where}.${hasStop(stops) || accessUnread || preview.widenedPermissions ? '' : ' Run `os deploy` without --dry-run to deploy it.'}`);
      return;
    }

    let run = await publish(sent);
    // An upgrade stop, on a terminal: ask, and on yes send the same version
    // again with the refusal's own token(s). The refused POST stored no
    // version, so the same version string publishes. The control plane answers
    // its access and schema stops one after the other, so the confirmed re-send
    // can meet the other one; a stop already confirmed is never asked again.
    const asked = new Set<string>();
    while (run.stopped && !flags.json && canAskOnTerminal()) {
      const stops = stopsOf(run.refusal);
      const tokens = [stops.access?.findingSet, stops.schema?.findingSet].filter((token) => token !== undefined);
      if (tokens.every((token) => asked.has(token))) break;
      console.log('');
      if (!(await askYesNo('  Deploy anyway, accepting each finding as listed? [y/N] '))) {
        printError(`Nothing was deployed to ${where}.`);
        this.exit(1);
        return;
      }
      for (const token of tokens) asked.add(token);
      sent = confirmationsFor(stops, sent);
      printStep(`Publishing ${versioned.version} into ${where} again, confirming those findings...`);
      run = await publish(sent, { skipPreview: true });
    }
    if (run.stopped) {
      await finish(1, { ...refusalOf(run.refusal), ...planOf(), error: `${baseUrl} did not publish and install ${versioned.version} (see above).` });
      return;
    }
    const outcome = run.outcome;
    if (!outcome?.installedInto) {
      const message = `${baseUrl} published ${versioned.version} but did not report installing it into ${where}. `
        + 'Check the environment in the ObjectOS Cloud console.';
      printError(message);
      await finish(1, { result: 'failed', error: message });
      return;
    }
    doc.package = { manifestId: outcome.manifestId, version: outcome.version, installedVersion: preview?.previousVersion ?? null };
    Object.assign(doc, planOf());

    // 6. Wait.
    if (!flags.wait) {
      console.log('');
      printSuccess(`Installed ${outcome.manifestId} ${outcome.version} into ${where} (not waiting).`);
      console.log('  The environment rebuilds in the background and serves the previous build until then.');
      await finish(0, { result: 'installed' });
      return;
    }
    console.log('');
    printStep(`Waiting until ${where} serves ${outcome.manifestId} ${outcome.version}...`);
    const served = {
      baseUrl: outcome.baseUrl,
      token: outcome.token,
      environmentId: target.environmentId,
      manifestId: outcome.manifestId,
      version: outcome.version,
      versionId: outcome.versionId,
    };
    // The environment rebuilds only when it gets a request, so the wait sends
    // it one per poll. Without its URL the rebuild waits for real traffic.
    const origin = await fetchEnvironmentOrigin(served);
    if (!origin) {
      printWarning(
        `${baseUrl} did not report ${where}'s URL, so this cannot nudge its rebuild: `
        + 'it starts when the environment next gets a request (open the app).',
      );
    }
    const verdict = await waitUntilServed(served, {
      timeoutMs: flags['wait-timeout'] * 1000,
      intervalMs: DEPLOY_POLL_INTERVAL_MS,
      wake: origin ? () => wakeEnvironment(origin) : undefined,
      onPending: (observed) => printStep(`  still waiting — ${observed}`),
    });
    const code = reportVerdict(verdict, { where, manifestId: outcome.manifestId, version: outcome.version, baseUrl });
    await finish(code, code === 0
      ? { result: 'installed' }
      : { result: 'failed', error: `Installed into ${where}, but not live: ${verdict.kind} (see above).` });
  }

  /**
   * The self-hosted half (the header's "A self-hosted runtime target"):
   * build → dry run (plan printed) → install → the `hotLoaded` answer, with
   * `--dry-run`, the terminal confirmation and `--json` from the header's
   * "Showing the plan before the install".
   */
  private async deployToRuntime(
    runtime: RuntimeTarget,
    confirmations: string[],
    mode: { dryRun: boolean; json: boolean },
  ): Promise<void> {
    const doc: DeployDocument = deployDocument({ target: 'runtime', url: runtime.url });
    // Every way out: the document under `--json`, then the exit code.
    const finish = async (code: number, update: Partial<DeployDocument>): Promise<void> => {
      Object.assign(doc, update);
      if (mode.json) await emitJson(doc);
      if (code !== 0) this.exit(code);
    };

    printStep(`Deploying to the self-hosted runtime ${runtime.url} (os environments use-runtime)`);

    printStep('Building...');
    const artifactPath = resolvePath(process.cwd(), DEPLOY_ARTIFACT);
    if (compileForDeploy(artifactPath, ...(mode.json ? [{ stdoutToStderr: true }] : [])) !== 0) {
      const message = 'The build failed — fix the errors above, then run `os deploy` again. Nothing was installed.';
      printError(message);
      await finish(1, { result: 'failed', error: message });
      return;
    }

    // The embedded install prints its own answers and refusals, and ends a
    // refused call with its own exit; that exit is caught here so this command
    // decides what follows (the question, the document) and exits once.
    const install = async (extra: string[]): Promise<{ outcome: PackageInstallOutcome | undefined; stopped: boolean }> => {
      const command = new PackageInstall(
        [artifactPath, '--url', runtime.url, '--token', runtime.token, ...extra],
        this.config,
      );
      command.retryCommand = 'os deploy';
      command.embedded = true;
      try {
        await command.run();
        return { outcome: command.outcome, stopped: false };
      } catch (error) {
        if (!isExitSignal(error)) throw error;
        return { outcome: command.outcome, stopped: true };
      }
    };
    const refusalOf = (outcome: PackageInstallOutcome | undefined): Partial<DeployDocument> =>
      outcome?.kind === 'refused'
        ? {
          result: 'refused',
          refusal: { status: outcome.status, code: outcome.code, message: outcome.message, details: outcome.details },
          confirm: outcome.schemaUpgrade ? `os deploy --confirm-upgrade ${outcome.schemaUpgrade.findingSet}` : null,
        }
        : { result: 'failed' };

    console.log('');
    printStep(`Asking ${runtime.url} for the upgrade plan (dry run — nothing is installed)...`);
    const dry = await install(['--dry-run']);
    const plan = dry.outcome;
    if (dry.stopped || plan?.kind !== 'dry-run') {
      // A refusal is printed by the install above; anything else is said here.
      const message = dry.stopped
        ? `${runtime.url} did not answer the dry run with a plan (see above), so nothing more was sent.`
        : `${runtime.url} did not answer the dry run with a plan, so nothing more was sent. Upgrade the runtime, then run \`os deploy\` again.`;
      if (!dry.stopped) printError(message);
      await finish(1, { ...refusalOf(plan), error: message });
      return;
    }
    const wouldStop = previewSchemaUpgradeStop(plan.manifestId, plan) ?? null;
    Object.assign(doc, {
      package: { manifestId: plan.manifestId, version: plan.version, installedVersion: plan.installedVersion },
      plan: plan.plan,
      environment: plan.environment,
      wouldStop,
    });

    if (mode.dryRun) {
      if (wouldStop && wouldStop.length > 0) {
        printWarning(`Deploying this build would stop for your confirmation — ${wouldStop.length} finding(s):`);
        for (const finding of wouldStop) console.log(`    • ${finding.describe ?? JSON.stringify(finding)}`);
        console.log("  If a field was renamed, declare its old key in the new field's `renamedFrom` and rebuild; or run "
          + '`os deploy` and confirm the findings it lists.');
      } else if (wouldStop) {
        console.log('  Nothing in this plan asks for a confirmation: `os deploy` installs it as it is.');
      }
      printSuccess(`Dry run: nothing was installed into ${runtime.url}. Run \`os deploy\` without --dry-run to install it.`);
      await finish(0, { result: 'planned' });
      return;
    }

    printStep(`Installing ${plan.manifestId} ${plan.version} into ${runtime.url}...`);
    let run = await install(confirmations);
    // The Q3 stop, on a terminal: ask, and on yes send the same install with
    // the refusal's own token — the one that confirms exactly what it listed.
    if (run.stopped && run.outcome?.kind === 'refused' && run.outcome.schemaUpgrade && !mode.json && canAskOnTerminal()) {
      const token = run.outcome.schemaUpgrade.findingSet;
      console.log('');
      if (!(await askYesNo('  Deploy anyway, accepting each finding as listed? [y/N] '))) {
        printError(`Nothing was deployed to ${runtime.url}.`);
        this.exit(1);
        return;
      }
      printStep(`Installing ${plan.manifestId} ${plan.version} into ${runtime.url}, confirming those findings...`);
      run = await install([...withoutFlag(confirmations, 'confirm-upgrade'), '--confirm-upgrade', token]);
    }
    const outcome = run.outcome;
    if (run.stopped || outcome?.kind !== 'installed') {
      const message = `${runtime.url} did not answer the install as a managed package install, so this cannot say ${plan.manifestId} is live (see above).`;
      if (!run.stopped) printError(message);
      await finish(1, { ...refusalOf(outcome), error: run.stopped ? `${runtime.url} did not install ${plan.manifestId} (see above).` : message });
      return;
    }
    if (!outcome.hotLoaded) {
      const message = `${runtime.url} recorded ${outcome.manifestId} ${outcome.version}, but its running kernel could not load it, so `
        + 'it is not live: it loads when the runtime restarts. Fix the cause above, then run `os deploy` again.';
      printError(message);
      await finish(1, { result: 'failed', error: message });
      return;
    }
    printSuccess(`Live: ${runtime.url} now serves ${outcome.manifestId} ${outcome.version}.`);
    await finish(0, { result: 'installed' });
  }
}

/** A {@link DeployDocument} with every key present: what is not known is `null`. */
function deployDocument(fields: Partial<DeployDocument> & Pick<DeployDocument, 'target'>): DeployDocument {
  return {
    url: null,
    result: 'failed',
    package: null,
    plan: null,
    environment: null,
    wouldStop: null,
    accessWouldStop: null,
    permissions: null,
    refusal: null,
    confirm: null,
    error: null,
    ...fields,
  };
}

/** `argv` without `--flag` and the value after it. */
function withoutFlag(argv: string[], flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === `--${flag}`) { i++; continue; }
    out.push(argv[i]);
  }
  return out;
}

/** Print the wait's verdict; return the exit code it means. */
export function reportVerdict(
  verdict: ServedVersionVerdict,
  ctx: { where: string; manifestId: string; version: string; baseUrl: string },
): number {
  const what = `${ctx.manifestId} ${ctx.version}`;
  console.log('');
  switch (verdict.kind) {
    case 'served':
      printSuccess(`Live: ${ctx.where} now serves ${what}.`);
      if (verdict.incomplete) {
        printWarning(
          "Some functionality is incomplete: the environment's plan withholds a capability this app requires.",
        );
      }
      return 0;
    case 'failed':
      printError(`${ctx.where} could not build ${what}: ${verdict.reason}`);
      console.log('  It keeps serving the previous build. Fix the cause, then run `os deploy` again.');
      return 1;
    case 'timeout':
      printError(
        `Timed out after ${Math.round(verdict.waitedMs / 1000)}s waiting for ${ctx.where} to serve ${what} `
        + `(last report: ${verdict.lastObserved}). The install is recorded and the environment keeps serving the `
        + 'previous build meanwhile. A failing build is reported only after three failed rounds in a row, so it can '
        + 'read as still building for minutes; wait longer with --wait-timeout <seconds>, or open the environment '
        + 'in the ObjectOS Cloud console to see its build.',
      );
      return 1;
    case 'superseded':
      printError(
        `${ctx.where} no longer points at ${what}: another install replaced it (now version id `
        + `${verdict.desiredVersionId}), so whether ${ctx.version} went live no longer matters. Run \`os deploy\` again `
        + 'to put this build back.',
      );
      return 1;
    case 'unreadable':
      printError(
        `Installed ${what} into ${ctx.where}, but its installation could not be read back `
        + `(${verdict.status || 'no response'}: ${verdict.error}), so whether it is live is unknown.`,
      );
      return 1;
    case 'unsupported':
      printWarning(
        `Installed ${what} into ${ctx.where}, but ${ctx.baseUrl} does not report which version an environment `
        + 'serves yet, so this cannot confirm it is live. The environment rebuilds in the background and serves '
        + 'the previous build until then.',
      );
      return 0;
  }
}
