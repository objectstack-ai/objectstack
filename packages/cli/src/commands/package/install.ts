// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `objectstack package install` — install a package into a RUNNING ObjectStack
 * runtime through its install-local endpoint (ADR-0008 Phase 3).
 *
 * Two sources, by argument shape:
 *
 *   os package install com.acme.crm [--version 1.2.0]
 *     Catalog source: the runtime fetches the manifest snapshot from ITS
 *     configured catalog (`OS_CLOUD_URL` of the runtime, public R2
 *     fast-path first) and installs it.
 *
 *   os package install ./dist/objectstack.json
 *     Air-gapped source: the compiled artifact is read locally and sent
 *     inline — no catalog round-trip, works fully offline.
 *
 * Two install MODES, by `--install-mode` (ADR-0131 D6), either source:
 *
 *   managed (the default) — the package is registered into the live kernel as
 *     code and stays the authority: it upgrades, and nothing it ships is
 *     edited in place.
 *   unmanaged — the package's metadata is copied ONCE into the environment as
 *     a new writable base: the environment's own metadata, followed by no
 *     upgrade, and
 *     refused by a runtime whose tenancy posture walls organizations. Only for
 *     a package whose manifest's `installModes` permits it. The package's
 *     protection locks are not copied, in either spelling; each one dropped
 *     is printed as
 *     `<type>.<name>: <lock> — <reason>`.
 *
 * "Source" and "mode" are two words for two questions on purpose: where the
 * package comes from, and how it is installed.
 *
 * A base's paired customization package — `<base>.custom`, what
 * `os package export` writes for the overrides an administrator authored
 * (ADR-0146 D2 / D3) — is neither: the runtime writes its items into ITS OWN
 * writable pair of that base, as Studio would, so the overrides are served,
 * listed by the base's customization read, and stay editable there. Printed
 * as such; a runtime that answers it as a managed install (one that predates
 * the pair install, and registered it as read-only code) is printed as the
 * failure it is, with the way back.
 *
 * `--dry-run` (epic cloud#3652 Q3, #30884) installs nothing: the runtime
 * answers the package upgrade plan — the version it has installed against
 * this one: objects, fields, type changes, declared (`renamedFrom`) and
 * suspected renames, seed datasets — with the rows each touched column holds
 * and the rows a customer edited that the seed replay would overwrite, and
 * the command prints it. A runtime that predates the dry run ignores the key
 * and installs; the command reads the answer, and says so when that happened.
 *
 * This complements `os package publish` (which uploads to the CLOUD): the
 * pairing is publish-to-cloud / install-into-runtime. The target runtime
 * authenticates the call itself — pass a token it issued (-t/--token, or
 * OS_RUNTIME_TOKEN), or --email/--password (or OS_RUNTIME_EMAIL /
 * OS_RUNTIME_PASSWORD) for an account on the TARGET runtime, not your cloud
 * login.
 *
 * [#30126 row 13, ruling A] The server and the credential are spelled as
 * `os package export` and the other server-talking commands spell them:
 * `-u/--url` and `-t/--token`. `-r/--runtime` is retired with no alias — the
 * startup rule keeps no window for an old spelling — so `os package install
 * -r URL` is refused by the parser as an unknown flag and the fix is `-u URL`.
 *
 * With neither `-u` nor `$OS_RUNTIME_URL`, the server is the self-hosted
 * runtime `os environments use-runtime` remembered, and its API key is the
 * credential when no `-t` / `--email` is given — sent only to that runtime's
 * own url (`utils/runtime-target.ts`). Nothing remembered: `http://localhost:3000`.
 *
 * `os deploy` runs this command in-process for a self-hosted target — the dry
 * run, then the install — so every refusal and answer below is printed once,
 * here, for both; it reads {@link PackageInstall.outcome} and names itself in
 * the retry lines through {@link PackageInstall.retryCommand}.
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { Args, Command, Flags } from '@oclif/core';
import { INSTALL_MODES, customizationBasePackageId, type InstallMode } from '@objectstack/spec/kernel';
import { printHeader, printKV, printSuccess, printWarning, printError, printInfo, printStep, isExitSignal } from '../../utils/format.js';
import { takesActionsOnce, withoutRepeatedActions } from '../../utils/artifact-actions.js';
import { describePackageBody, installSizeNotice } from '../../utils/package-body-size.js';
import { DEFAULT_RUNTIME_INSTALL_URL, runtimeInstallTarget } from '../../utils/runtime-target.js';
import {
  readSchemaUpgradeRefusal,
  renderSchemaUpgradeRefusal,
  renderUpgradePlan,
  type SchemaUpgradeRefusal,
} from '../../utils/upgrade-plan.js';

/** The plan printer moved to `utils/upgrade-plan.ts`, shared with `os deploy`; still exported here. */
export { renderUpgradePlan };

/**
 * What an install answered, for an in-process caller (`os deploy`). Unset
 * until the runtime answered: a 2xx is one of the answered kinds, a refusal
 * the runtime sent (a status and an error envelope) is `refused`, with the
 * envelope verbatim and — for the Q3 stop — its findings and token read.
 */
export type PackageInstallOutcome =
  | {
    kind: 'dry-run'; manifestId: string; version: string; installedVersion: string | null;
    /** The answer's plan reading, verbatim (`data.plan`, `data.environment`). */
    plan: unknown; environment: unknown;
    /** The runtime could not read its record of the installed version: the plan is against none. */
    installedRecordUnreadable: boolean;
  }
  | {
    kind: 'refused'; status: number; code: string | null; message: string; details: unknown;
    /** Set when the refusal is the Q3 stop: what an explicit confirmation must echo. */
    schemaUpgrade?: SchemaUpgradeRefusal;
  }
  | { kind: 'installed'; manifestId: string; version: string; hotLoaded: boolean; runtime: string }
  | { kind: 'other'; manifestId: string };

/**
 * [#28640 ruling ③A] The connector maps the package export withheld whole,
 * as the install-local answer names them (`withheldMaps`, either install
 * mode): one warning, one line per map — `connector 'NAME' PATH`, the
 * answer's own position spelling — and the remedy. The connector is installed
 * and runs, but sends none of those headers or environment variables until
 * each map is supplied again, so an operator who installs an export from the
 * command line is told here; the runtime's `warn` line lands in a log the
 * operator may never read.
 *
 * Printed from the answer only: an answer without the list (nothing was
 * withheld, or a runtime that predates the key) prints nothing, and nothing
 * is guessed from the artifact the command sent.
 */
function printWithheldMaps(withheldMaps: unknown): void {
  const maps: Array<{ type?: unknown; name?: unknown; path?: unknown }> =
    Array.isArray(withheldMaps) ? withheldMaps : [];
  if (maps.length === 0) return;
  console.log('');
  printWarning(
    `${maps.length} connector map(s) arrived empty — the package export withheld each one whole, so the connector `
    + 'sends none of those headers or environment variables:',
  );
  for (const map of maps) console.log(`    ${String(map.type)} '${String(map.name)}' ${String(map.path)}`);
  console.log('  Re-enter each map where the connector is authored.');
}

/**
 * [ADR-0090 D5] The package's `isDefault` permission sets the `everyone`
 * position still waits on, as the managed install-local answer names them
 * (`pendingSuggestions`): one warning, one line per suggestion — the set and
 * the suggesting package — then where it is accepted, each element's own
 * `hint` verbatim. Installing never accepts a suggestion, so until a
 * `manage_metadata` holder does, a member without a grant of the set is
 * refused on what it grants; the operator who installed is told here.
 *
 * Printed from the answer only: an answer without the list (nothing pending,
 * or a runtime that predates the key) prints nothing, and nothing is guessed
 * from the artifact the command sent.
 */
function printPendingSuggestions(pendingSuggestions: unknown): void {
  const pending: Array<{ permissionSet?: unknown; packageId?: unknown; hint?: unknown }> =
    Array.isArray(pendingSuggestions) ? pendingSuggestions : [];
  if (pending.length === 0) return;
  console.log('');
  printWarning(
    `${pending.length} permission set(s) are suggested for every signed-in member (the Everyone position) and NOT `
    + 'accepted: installing never accepts one. Until each is accepted, a member without a grant of the set is refused:',
  );
  for (const entry of pending) {
    const from = typeof entry.packageId === 'string' ? ` (suggested by ${entry.packageId})` : '';
    console.log(`    ${String(entry.permissionSet)}${from}`);
    if (typeof entry.hint === 'string' && entry.hint.trim()) console.log(`      ${entry.hint.trim()}`);
  }
}

/**
 * [#43415] The addresses the installed app opens to callers who are not signed
 * in, as the managed install-local answer names them (`openAddresses`): one
 * notice, one line per address (a public form by its page, not as a call), and
 * `new` on each an upgrade added. `null` is
 * the runtime saying that it could not read them: one warning, because the app
 * may open some.
 *
 * Printed from the answer only: an answer without the key (the app opens none,
 * or a runtime that predates it) prints nothing.
 */
function printOpenAddresses(openAddresses: unknown): void {
  if (openAddresses === null) {
    console.log('');
    printWarning('The app is installed, but which of its addresses anyone can call without signing in could not be read. It may open some.');
    console.log("      The app's marketplace page lists them once they can be read. The server log gives the reason.");
    return;
  }
  const open: Array<{ kind?: unknown; method?: unknown; path?: unknown; new?: unknown }> = Array.isArray(openAddresses) ? openAddresses : [];
  if (open.length === 0) return;
  console.log('');
  printInfo(`This app opens ${open.length} ${open.length === 1 ? 'address' : 'addresses'} that anyone can call without signing in:`);
  for (const address of open) console.log(`    ${address.kind === 'form' ? 'Public form' : String(address.method)} ${String(address.path)}${address.new === true ? '  (new)' : ''}`);
}

/**
 * The install answer's `advisories`, whichever kind of install answered: each
 * unique rule stored rows keep out of force (`unique-rule-not-in-force`,
 * `warning`), and, for a managed install, each stored computed field whose
 * existing rows the install or upgrade filled (`stored-expression-filled`,
 * `info`) or did not finish filling (`stored-expression-fill-incomplete`,
 * `warning`) — the metadata doors' advisory shape. One line per element, its
 * rule and `message` verbatim (the field, the rows written and the rows left),
 * then its `hint`, so an operator who upgrades from the command line reads what
 * the rows hold without opening the raw answer.
 *
 * Printed from the answer only: an answer without the list (no field changed
 * over rows, or a runtime that predates the key) prints nothing, and nothing is
 * guessed from the artifact the command sent. A `warning` element prints as a
 * warning and anything else as information; the install still succeeded.
 */
function printInstallAdvisories(advisories: unknown): void {
  const list: Array<{ rule?: unknown; severity?: unknown; message?: unknown; hint?: unknown }> =
    Array.isArray(advisories) ? advisories : [];
  const printable = list.filter((entry) => entry && typeof entry.message === 'string' && entry.message.trim());
  if (printable.length === 0) return;
  console.log('');
  for (const entry of printable) {
    const rule = typeof entry.rule === 'string' && entry.rule ? `${entry.rule}: ` : '';
    (entry.severity === 'warning' ? printWarning : printInfo)(`${rule}${String(entry.message).trim()}`);
    if (typeof entry.hint === 'string' && entry.hint.trim()) console.log(`      ${entry.hint.trim()}`);
  }
}

export default class PackageInstall extends Command {
  static override description =
    'Install a package into a running ObjectStack runtime (catalog id or local artifact file)';

  static override examples = [
    '$ os package install com.acme.crm',
    '$ os package install com.acme.crm --version 1.2.0 --url http://localhost:3000',
    '$ os package install ./dist/objectstack.json                     # air-gapped, no catalog',
    '$ os package install ./dist/objectstack.json --install-mode unmanaged   # copy into the environment as its own metadata',
    '$ OS_RUNTIME_EMAIL=admin@local.test OS_RUNTIME_PASSWORD=… os package install com.acme.crm',
    '$ os package install ./dist/objectstack.json --url https://app.example.com --token osk_…',
    '$ os package install ./dist/objectstack.json --dry-run            # print the upgrade plan, install nothing',
    '$ os package install ./dist/objectstack.json --confirm-upgrade <finding-set>   # confirm the schema findings the runtime printed',
  ];

  static override args = {
    package: Args.string({
      description: 'Package manifest id (e.g. com.acme.crm) OR a path to a compiled artifact JSON',
      required: true,
    }),
  };

  static override flags = {
    // No oclif `default`: an absent flag must be told apart from a typed one,
    // so the remembered runtime can fill it (`utils/runtime-target.ts`).
    url: Flags.string({
      char: 'u',
      description:
        'Server URL of the runtime to install INTO (default: the runtime `os environments use-runtime` remembered, '
        + `else ${DEFAULT_RUNTIME_INSTALL_URL})`,
      env: 'OS_RUNTIME_URL',
    }),
    token: Flags.string({
      char: 't',
      description:
        'Authentication token issued by the target runtime (an API key); instead of --email/--password. Defaults to '
        + 'the key `os environments use-runtime` remembered, when the URL is that runtime',
      env: 'OS_RUNTIME_TOKEN',
    }),
    version: Flags.string({
      char: 'v',
      description: "Version to install from the catalog (default: 'latest')",
      default: 'latest',
    }),
    email: Flags.string({
      description: 'Runtime account email (better-auth session on the target runtime)',
      env: 'OS_RUNTIME_EMAIL',
    }),
    password: Flags.string({
      description: 'Runtime account password',
      env: 'OS_RUNTIME_PASSWORD',
    }),
    timeout: Flags.integer({
      description: 'HTTP timeout in milliseconds (0 disables)',
      env: 'OS_CLOUD_TIMEOUT_MS',
      default: 120_000,
    }),
    // [ADR-0120 D5e] The installer's answer to the `isolated`-posture question.
    // Deliberately NOT default-on and deliberately not named `--force`: it
    // records an affirmative fact ("these constraints are genuinely
    // platform-wide") into the install manifest, rather than overriding a
    // check. `os doctor` reads that record back on every later run, but only
    // to SUPPRESS re-reporting the constraints this ceremony already answered
    // for (`unconfirmedGlobalUniques` in `@objectstack/types`) — an attested
    // install does not become the recurring nag the gate exists to avoid. It
    // does not display who affirmed it or when.
    // [ADR-0131 D6] How the package is installed — the install-local body's
    // `installMode`, spelled by the manifest key's own enum. Not defaulted
    // here: an absent flag sends no `installMode`, which the runtime reads as
    // `managed`, so a runtime that predates the key receives the body it
    // always did.
    'install-mode': Flags.string({
      description:
        "How to install: 'managed' (default — registered as code, upgradeable) or 'unmanaged' (copied once into the "
        + "environment as its own metadata, no upgrade; the package's `installModes` must permit it, and a runtime "
        + 'that walls organizations refuses it)',
      options: [...INSTALL_MODES],
    }),
    'confirm-global-uniques': Flags.boolean({
      description:
        "Confirm this app's installation-wide (`unique: 'global'`) constraints are genuinely platform-wide when "
        + "installing into an 'isolated'-posture runtime (ADR-0120 D5e). Recorded in the install manifest; asked once.",
      default: false,
    }),
    // [ADR-0126 §6 wall 3] The confirmation of an upgrade's access findings —
    // a switch-off a vendor rename re-enables, a choice whose name the
    // package no longer ships. A TOKEN, not a boolean: the finding set's
    // digest the runtime's refusal printed, so it confirms exactly the
    // findings shown, and a set that changed since is refused again.
    'confirm-access-upgrade': Flags.string({
      description:
        "Confirm the access findings of this upgrade with the finding-set token the runtime's refusal printed "
        + '(ACCESS_UPGRADE_CONFIRMATION_REQUIRED). It confirms exactly those findings; a changed set is refused again.',
    }),
    // [epic cloud#3652 Q3, #30884] The confirmation of an upgrade's schema
    // findings — an undeclared suspected rename, a type change that is not
    // `safe`. A TOKEN, as `--confirm-access-upgrade` is: the finding set's
    // digest the runtime's refusal printed, so it confirms exactly the
    // findings shown, and a set that changed since is refused again.
    'confirm-upgrade': Flags.string({
      description:
        "Confirm the schema findings of this upgrade with the finding-set token the runtime's refusal printed "
        + '(SCHEMA_UPGRADE_CONFIRMATION_REQUIRED): a removed field with an unlinked added one (a suspected rename), '
        + 'a type change that is not safe. It confirms exactly those findings; a changed set is refused again.',
    }),
    // [epic cloud#3652 Q3, #30884] The install-local body's `dryRun`.
    'dry-run': Flags.boolean({
      description:
        'Install nothing: print the upgrade plan of the installed version against this one (objects, fields, type '
        + 'changes, declared and suspected renames, seed datasets), with the rows each touched column holds and the '
        + 'rows a customer edited that the seed replay would overwrite',
      default: false,
    }),
  };

  /** What the runtime answered — read by `os deploy`, which runs this command in-process. */
  outcome: PackageInstallOutcome | undefined;

  /** The command a retry line names (`os deploy` sets its own); defaults to this command with its argument. */
  retryCommand: string | undefined;

  /** Set by an in-process caller that prints its own header. */
  embedded = false;

  async run(): Promise<void> {
    const { args, flags } = await this.parse(PackageInstall);
    const retry = this.retryCommand ?? `os package install ${args.package}`;

    if (!this.embedded) printHeader('Install Package');

    // One credential per call: a token and a password sign-in name two
    // identities, and picking one silently would install as whichever the
    // command happened to prefer.
    if (flags.token && (flags.email || flags.password)) {
      printError(
        'Pass either --token or --email/--password, not both '
        + '(OS_RUNTIME_TOKEN counts as --token; OS_RUNTIME_EMAIL/OS_RUNTIME_PASSWORD count as --email/--password).',
      );
      this.exit(1);
      return;
    }

    try {
      const target = await runtimeInstallTarget({
        url: flags.url,
        token: flags.token,
        useStoredToken: !flags.email && !flags.password,
      });
      const runtime = target.url;
      const token = target.token;
      if (target.rememberedUrl || target.rememberedToken) {
        printStep(`Runtime ${runtime} — remembered by \`os environments use-runtime\``);
      }

      // ---- Resolve the source: inline artifact file vs catalog id ---------
      const looksLikeFile = args.package.endsWith('.json')
        || args.package.startsWith('./')
        || args.package.startsWith('../')
        || args.package.startsWith('/')
        || existsSync(resolvePath(process.cwd(), args.package));

      let body: Record<string, any>;
      let label: string;
      if (looksLikeFile) {
        const artifactPath = resolvePath(process.cwd(), args.package);
        printStep(`Loading artifact from ${artifactPath}...`);
        let raw: string;
        try {
          raw = await readFile(artifactPath, 'utf-8');
        } catch (err: any) {
          printError(`Cannot read artifact: ${err.message}. Run \`objectstack build\` first.`);
          this.exit(1);
          return;
        }
        let artifact: any;
        try {
          artifact = JSON.parse(raw);
        } catch (err: any) {
          printError(`Artifact is not valid JSON: ${err.message}`);
          this.exit(1);
          return;
        }
        // install-local's inline (air-gapped) path expects the manifest
        // object; a compiled artifact nests it under `manifest` alongside
        // the metadata payload — send the whole artifact so objects/views
        // travel with it, but make sure an id is present at the top level.
        const manifest = artifact?.manifest && typeof artifact.manifest === 'object'
          ? { ...artifact, id: artifact.manifest.id ?? artifact.id, version: artifact.manifest.version ?? artifact.version }
          : artifact;
        body = { manifest };
        label = String(manifest.id ?? manifest.name ?? artifactPath);
        printSuccess(`Loaded artifact (${(raw.length / 1024).toFixed(1)} KB) — air-gapped inline install`);
      } else {
        body = { packageId: args.package, versionId: flags.version };
        label = `${args.package}@${flags.version}`;
        printStep(`Catalog install — the runtime resolves '${label}' from its configured catalog`);
      }

      // ---- Authenticate against the TARGET runtime ------------------------
      let cookie: string | undefined;
      if (token) {
        printStep(`Authenticating to ${runtime} with a token`);
      } else if (flags.email && flags.password) {
        printStep(`Signing in to ${runtime} as ${flags.email}...`);
        // `Origin` is required: better-auth's CSRF check 403s origin-less
        // non-browser POSTs to the sign-in route.
        const signIn = await this.request(`${runtime}/api/v1/auth/sign-in/email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: runtime },
          body: JSON.stringify({ email: flags.email, password: flags.password }),
        }, flags.timeout);
        if (!signIn.ok) {
          printError(`Runtime sign-in failed (${signIn.status}): ${signIn.error}`);
          this.exit(1);
          return;
        }
        cookie = signIn.setCookie;
        if (!cookie) {
          printError('Runtime sign-in returned no session cookie.');
          this.exit(1);
          return;
        }
        printSuccess('Signed in');
      }

      // ---- Install ---------------------------------------------------------
      printStep(`Installing ${label} into ${runtime}...`);
      if (flags['confirm-global-uniques']) body.confirmGlobalUniques = true;
      if (flags['confirm-access-upgrade'] !== undefined) body.confirmAccessUpgrade = flags['confirm-access-upgrade'];
      if (flags['confirm-upgrade'] !== undefined) body.confirmSchemaUpgrade = flags['confirm-upgrade'];
      const installMode = flags['install-mode'] as InstallMode | undefined;
      if (installMode !== undefined) body.installMode = installMode;
      if (flags['dry-run']) body.dryRun = true;
      // [#47976] Each bound action once, to a server that says it is 19.1.0 or
      // newer. Any other still gets the file as before.
      const smaller = body.manifest ? withoutRepeatedActions(body.manifest) : undefined;
      const repeats = smaller !== undefined && JSON.stringify(smaller).length < JSON.stringify(body.manifest).length;
      const sendsOnce = repeats && takesActionsOnce(await this.serverVersion(runtime, flags.timeout));
      if (sendsOnce) body.manifest = smaller;
      const sizeNotice = body.manifest ? installSizeNotice(body.manifest) : undefined;
      if (sizeNotice) printWarning(sizeNotice);
      const res = await this.request(`${runtime}/api/v1/marketplace/install-local`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }, flags.timeout);

      if (!res.ok) {
        // The refusal, for an in-process caller, before any of it is printed.
        // A status of 0 is no answer at all (a timeout, a refused connection).
        if (res.status !== 0) {
          const error = res.body?.error;
          this.outcome = {
            kind: 'refused',
            status: res.status,
            code: typeof error?.code === 'string' ? error.code : null,
            message: String(res.error ?? ''),
            details: error?.details ?? null,
            schemaUpgrade: readSchemaUpgradeRefusal(res.body),
          };
        }
        // [ADR-0120 D5e] The `isolated`-posture stop. Rendered as its own case
        // rather than a bare "Install failed (409)": the whole point of the gate
        // is that the installer READS the list and decides per index, so the
        // list has to survive the trip through the CLI intact.
        if (res.body?.error?.code === 'UNIQUE_SCOPE_CONFIRMATION_REQUIRED') {
          printError('Install stopped — installation-wide unique constraints need a decision (ADR-0120 D5e)');
          console.log('');
          for (const line of String(res.body.error.message).split('\n')) {
            console.log(`  ${line}`);
          }
          console.log('');
          console.log('  Confirm them as genuinely platform-wide:');
          console.log(`    ${retry} --confirm-global-uniques`);
          console.log("  …or edit the app's metadata to `unique: 'organization'` and rebuild.");
          this.exit(1);
          return;
        }
        // [ADR-0126 §6 wall 3] The access upgrade stop: every finding, then
        // the exact retry — the decision is the installer's, per finding.
        if (res.body?.error?.code === 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED') {
          const details = res.body.error.details ?? {};
          const findings: Array<{ describe?: string }> = Array.isArray(details.findings) ? details.findings : [];
          printError("Upgrade stopped — it would change what this system's access choices cover");
          console.log('');
          for (const finding of findings) console.log(`  • ${finding.describe ?? JSON.stringify(finding)}`);
          // Beside the findings: what the upgrade does that no token is asked for.
          printInstallAdvisories(details.advisories);
          console.log('');
          console.log('  Review each finding. To upgrade anyway, confirm exactly these findings:');
          console.log(`    ${retry} --confirm-access-upgrade ${details.findingSet}`);
          this.exit(1);
          return;
        }
        // [epic cloud#3652 Q3, #30884] The schema upgrade stop: every finding,
        // then both ways forward — declare the rename in the package, or
        // confirm exactly these findings.
        if (res.body?.error?.code === 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED') {
          const details = res.body.error.details ?? {};
          const refusal = readSchemaUpgradeRefusal(res.body)
            ?? { findings: Array.isArray(details.findings) ? details.findings : [], findingSet: String(details.findingSet) };
          const { headline, lines } = renderSchemaUpgradeRefusal(refusal, retry);
          printError(headline);
          for (const line of lines) console.log(line);
          printInstallAdvisories(details.advisories);
          this.exit(1);
          return;
        }
        if (res.status === 401) {
          printError(
            'The runtime rejected the call as unauthenticated. Pass --token (or OS_RUNTIME_TOKEN) with a ' +
            'token the target runtime issued, or --email/--password (or OS_RUNTIME_EMAIL/OS_RUNTIME_PASSWORD) ' +
            'for an account on the target runtime, or record one with `os environments use-runtime <url> --token <key>`.',
          );
        } else if (res.status === 404) {
          // The door is absent, not refusing: a runtime booted from a composed
          // artifact takes no package installs (ObjectOS Enterprise declines
          // install-local in that mode), and any other host may simply not
          // mount it. Both are named, with what to do — nothing was installed.
          printError(
            `${runtime} does not serve install-local (POST /api/v1/marketplace/install-local answered 404), so `
            + 'nothing was installed. A runtime booted from a composed artifact takes no package installs: rebuild '
            + 'its artifact with this package in it and restart it. Any other runtime must mount '
            + 'MarketplaceInstallLocalPlugin (@objectstack/cloud-connection) to take installs.',
          );
        } else {
          // [#21489] The runtime's refusal is printed with its CODE beside the
          // status, for every refusal alike — the code is the machine-readable
          // half an installer (human or AI) branches on, and the message carries
          // the remedy (e.g. a package whose enabled job has no `body`:
          // `422 VALIDATION_ERROR`, "give the job a `body`, or boot it with
          // `os start --artifact`"). No case per code: a refusal this command
          // has never heard of renders the same way.
          const code = typeof res.body?.error?.code === 'string' ? ` ${res.body.error.code}` : '';
          printError(`Install failed (${res.status}${code}): ${res.error}`);
          if (res.status === 413 && repeats && !sendsOnce) {
            console.log('  A server of 19.1.0 or newer is sent this package without its repeated actions, which is smaller: upgrade the server.');
          }
          // [#47976] The server, or a proxy in front of it, refused the size.
          if (res.status === 413 && body.manifest) {
            console.log(`  The package sent is ${describePackageBody(body.manifest)}.`);
            console.log('  A proxy in front of the server has a limit of its own: raise that one too.');
          }
        }
        this.exit(1);
        return;
      }

      const data = res.body?.data ?? res.body ?? {};

      // [#30884] The dry run's answer: the plan, and nothing installed.
      if (data.dryRun === true) {
        this.outcome = {
          kind: 'dry-run',
          manifestId: String(data.manifestId ?? label),
          version: String(data.version ?? flags.version),
          installedVersion: typeof data.installedVersion === 'string' ? data.installedVersion : null,
          plan: data.plan ?? null,
          environment: data.environment ?? null,
          installedRecordUnreadable: data.installedRecordUnreadable === true,
        };
        console.log('');
        printSuccess('Dry run — nothing was installed or written');
        printKV('  Package',   String(data.manifestId ?? label));
        printKV('  Version',   `${String(data.version ?? flags.version)}${typeof data.installedVersion === 'string' ? ` (installed: ${data.installedVersion})` : ' (not installed)'}`);
        printKV('  Runtime',   runtime);
        console.log('');
        for (const line of renderUpgradePlan(data)) console.log(line);
        printInstallAdvisories(data.advisories);
        console.log('');
        return;
      }
      // Asked for a dry run, answered without it: the runtime predates the
      // key, read no `dryRun`, and INSTALLED. Said out loud, never printed as
      // a plan — the opposite of what was asked happened.
      if (flags['dry-run']) {
        printError(
          `The runtime at ${runtime} does not support a dry run: it ignored \`--dry-run\` and INSTALLED ${label}. `
          + 'Upgrade the runtime to preview an upgrade before it is installed'
          + `${this.retryCommand ? `, then run \`${this.retryCommand}\` again` : ''}.`,
        );
        this.exit(1);
        return;
      }

      // [ADR-0146 D3, #30106] A base's paired customization package answers
      // its own shape too: the writable pair its items were written into,
      // never a kernel registration or a cached manifest — so, as for an
      // unmanaged install, none of the managed lines below is true of it.
      this.outcome = { kind: 'other', manifestId: String(data.manifestId ?? label) };
      const pair = data.customizationPair;
      if (pair && typeof pair === 'object' && typeof pair.packageId === 'string') {
        console.log('');
        printSuccess(
          `Customization package installed into the writable pair of '${String(pair.basePackageId)}' — `
          + 'its overrides are served now, and the pair stays editable on this runtime',
        );
        printKV('  Package',   String(data.manifestId ?? label));
        printKV('  Version',   String(data.version ?? flags.version));
        printKV('  Runtime',   runtime);
        printKV('  Pair',      `${pair.packageId}${pair.created === true ? ' (created by this install)' : ''}`);
        if (typeof data.writtenCount === 'number') printKV('  Items written', String(data.writtenCount));
        if (data.seeded?.mode === 'skipped' && typeof data.seeded.reason === 'string') {
          printKV('  Sample data', `not loaded — ${data.seeded.reason}`);
        }
        printWithheldMaps(data.withheldMaps);
        printInstallAdvisories(data.advisories);
        console.log('');
        return;
      }
      // [#40333, ADR-0146 D3] The organization customization package answers
      // its own shape: the deployment's one such package its items were
      // written into, never a kernel registration. (A runtime before this
      // branch refuses the id outright, so it never answers it as code.)
      const org = data.organizationCustomization;
      if (org && typeof org === 'object' && typeof org.packageId === 'string') {
        console.log('');
        printSuccess(
          'Organization customization installed — its items are now in this runtime\'s '
          + 'own organization customization package, editable here; items it already held are kept',
        );
        printKV('  Package',   `${org.packageId}${org.created === true ? ' (created by this install)' : ''}`);
        printKV('  Version',   String(data.version ?? flags.version));
        printKV('  Runtime',   runtime);
        if (typeof data.writtenCount === 'number') printKV('  Items written', String(data.writtenCount));
        if (data.seeded?.mode === 'skipped' && typeof data.seeded.reason === 'string') {
          printKV('  Sample data', `not loaded — ${data.seeded.reason}`);
        }
        printInstallAdvisories(data.advisories);
        console.log('');
        return;
      }
      // Sent a pair, answered as a managed install: the runtime predates the
      // pair install and registered the pair as CODE — read-only, serving none
      // of its overrides. Said out loud, never printed as a success: that
      // answer is what #30106 measured.
      if (customizationBasePackageId(String(data.manifestId ?? label)) !== null) {
        const pairId = String(data.manifestId ?? label);
        printError(
          `The runtime at ${runtime} installed ${pairId} as code, not into its writable pair: it serves none of the `
          + 'package\'s overrides and leaves the pair read-only. Uninstall it '
          + `(\`DELETE ${runtime}/api/v1/marketplace/install-local/${pairId}\`), upgrade and restart the runtime, `
          + 'then install it again.',
        );
        this.exit(1);
        return;
      }

      // [ADR-0131 D6] An unmanaged install answers its own shape: what was
      // copied and where, never a kernel registration — so none of the
      // managed lines below (hot-load, the cached-manifest directory that
      // "re-registers on every boot") is true of it, and none is printed.
      if (data.installMode === 'unmanaged') {
        console.log('');
        printSuccess('Package copied into the environment (unmanaged) — its items are this environment\'s own metadata, and it follows no upgrade');
        printKV('  Package',   String(data.manifestId ?? label));
        printKV('  Version',   String(data.version ?? flags.version));
        printKV('  Runtime',   runtime);
        if (typeof data.targetPackageId === 'string') printKV('  Base', data.targetPackageId);
        if (typeof data.copiedCount === 'number') printKV('  Items copied', String(data.copiedCount));
        // [ADR-0131 D6, ADR-0010 §3.3] Every lock the package shipped and the
        // copy does not keep, one line each, with the package's reason
        // verbatim (the D6 lock-fork ruling's own spelling, record 6119681934)
        // — so the installer reads why the vendor locked an item before
        // editing it. A runtime that predates the list states none: nothing
        // is printed, and nothing is guessed.
        const strippedLocks: Array<{ type?: unknown; name?: unknown; lock?: unknown; reason?: unknown }> =
          Array.isArray(data.strippedLocks) ? data.strippedLocks : [];
        if (strippedLocks.length > 0) {
          printKV('  Locks removed', `${strippedLocks.length} — the package locked these items; the copy is editable`);
          for (const entry of strippedLocks) {
            const reason = typeof entry.reason === 'string' ? ` — ${entry.reason}` : '';
            console.log(`    ${String(entry.type)}.${String(entry.name)}: ${String(entry.lock)}${reason}`);
          }
        }
        // [#43630] Every change the copy made to an item it did copy — today a
        // form written without a public link another form holds — one line
        // each, `TYPE.NAME: CODE — LINK`. A runtime that states none prints none.
        const notes: Array<{ type?: unknown; name?: unknown; code?: unknown; publicLink?: unknown }> =
          Array.isArray(data.notes) ? data.notes : [];
        if (notes.length > 0) {
          printKV('  Items changed', `${notes.length} — the copy changed these items to stand beside this environment's own`);
          for (const entry of notes) {
            const link = typeof entry.publicLink === 'string' ? ` — ${entry.publicLink}` : '';
            console.log(`    ${String(entry.type)}.${String(entry.name)}: ${String(entry.code)}${link}`);
          }
        }
        const from = data.installedFrom;
        if (from && typeof from.packageId === 'string') {
          printKV('  Installed from', typeof from.version === 'string' ? `${from.packageId}@${from.version}` : from.packageId);
        }
        if (data.seeded?.mode === 'skipped' && typeof data.seeded.reason === 'string') {
          printKV('  Sample data', `not loaded — ${data.seeded.reason}`);
        }
        printWithheldMaps(data.withheldMaps);
        printInstallAdvisories(data.advisories);
        console.log('');
        return;
      }
      // Asked for `unmanaged`, answered without it: the runtime predates the
      // install mode, read no `installMode`, and installed the package
      // MANAGED. Said out loud — the opposite of what was asked happened.
      if (installMode === 'unmanaged') {
        printError(
          `The runtime at ${runtime} does not support unmanaged installs: it ignored \`--install-mode unmanaged\` `
          + `and installed ${label} MANAGED (registered as code, not copied). Upgrade the runtime, then uninstall `
          + 'the package and install it again with `--install-mode unmanaged`.',
        );
        this.exit(1);
        return;
      }
      // [#22729] A `200` is not by itself a hot install. install-local's
      // LENIENT path — a cloud-fetched manifest whose `manifest.register`
      // throws — writes the ledger entry and answers `200` with
      // `hotLoaded: false` and the register error's message as `hotLoadError`
      // (#22695): the package is installed and loads at the runtime's next
      // restart, and the running kernel does not hold it. Only an explicit
      // `false` is read that way; an answer without the key (a host that
      // predates it) prints as it always did. The air-gapped file path never
      // reaches this answer — an inline manifest whose register throws is
      // refused `422 PLUGIN_REGISTER_FAILED` — but the read is the same code.
      //
      // ⛔ No invented reason: a `hotLoaded: false` whose `hotLoadError` is
      // missing, blank or not a string prints no reason line at all.
      const notHotLoaded = data.hotLoaded === false;
      const hotLoadError = typeof data.hotLoadError === 'string' ? data.hotLoadError.trim() : '';
      this.outcome = {
        kind: 'installed',
        manifestId: String(data.manifestId ?? data.packageId ?? label),
        version: String(data.version ?? flags.version),
        hotLoaded: !notHotLoaded,
        runtime,
      };
      console.log('');
      if (notHotLoaded) {
        printWarning(
          "Package installed, but the running kernel could not load it — it loads at the runtime's next restart",
        );
      } else {
        printSuccess('Package installed into the running kernel');
      }
      printKV('  Package',   String(data.manifestId ?? data.packageId ?? label));
      printKV('  Version',   String(data.version ?? flags.version));
      printKV('  Runtime',   runtime);
      if (data.installedAt) printKV('  Installed', String(data.installedAt));
      if (notHotLoaded && hotLoadError) printKV('  Hot-load error', hotLoadError);
      printWithheldMaps(data.withheldMaps);
      printInstallAdvisories(data.advisories);
      printPendingSuggestions(data.pendingSuggestions);
      printOpenAddresses(data.openAddresses);
      console.log('');
      // #6721: the cache directory is quoted from the RESPONSE, never from a
      // literal or a locally-resolved constant. The directory lives on the
      // REMOTE host — everything above this line came back over HTTP from
      // `runtime`, and this command never touches the target's disk — so the
      // only truthful source is the host itself. #6643 documented at length why
      // no consumer-side answer works (a local constant describes the machine
      // typing the command; it is only the *default*, wrong the moment a host
      // configures `storageDir`; a static import of
      // `@objectstack/cloud-connection` would make a pure-HTTP command fail at
      // module load). The fix was upstream, and it landed: the POST response now
      // carries `storageDir: this.storageDir` — the same resolved value
      // (`ledger.dir`) its GET listing sibling already served.
      //
      // ⛔ No fallback. When the field is missing — an older host that predates
      // the producer half — this block prints NOTHING. A `??
      // '.objectstack/installed-packages/'` would re-introduce exactly the
      // defect Prime Directive #12 forbids and #5996 deleted: a consumer
      // inventing a value the producer declined to state. Saying less is
      // correct; guessing is not. An empty or non-string value is the same
      // "host did not state it" case, not a reason to print a blank path.
      const storageDir = typeof data.storageDir === 'string' ? data.storageDir.trim() : '';
      if (storageDir) {
        console.log('  The manifest is cached on the runtime host and re-registers on every');
        console.log('  boot (survives restarts):');
        console.log(`    ${storageDir}`);
      }
    } catch (error) {
      if (isExitSignal(error)) throw error;
      printError((error as Error).message);
      this.exit(1);
    }
  }

  /** What the server at `runtime` says its version is, in its public discovery answer; `undefined` when it cannot be read. */
  private async serverVersion(runtime: string, timeoutMs: number): Promise<unknown> {
    const answer = await this.request(`${runtime}/api/v1/discovery`, { method: 'GET' }, timeoutMs);
    return answer.ok ? (answer.body?.version ?? answer.body?.data?.version) : undefined;
  }

  /** Fetch wrapper: normalised envelope + captured Set-Cookie + timeout. */
  private async request(
    url: string,
    init: RequestInit,
    timeoutMs: number,
  ): Promise<{ ok: boolean; status: number; body: any; setCookie?: string; error?: string }> {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      let parsed: any = null;
      try { parsed = await response.json(); } catch { /* empty/non-json */ }
      // Session cookie: keep only the key=value pairs (drop attributes) so
      // it can be replayed as a request Cookie header.
      const rawSetCookie = response.headers.get('set-cookie') ?? undefined;
      const setCookie = rawSetCookie
        ?.split(/,(?=[^;]+?=)/)
        .map((p) => p.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
      if (!response.ok) {
        const errMsg = parsed?.error?.message ?? parsed?.error ?? response.statusText ?? `HTTP ${response.status}`;
        return { ok: false, status: response.status, body: parsed, setCookie, error: typeof errMsg === 'string' ? errMsg : JSON.stringify(errMsg) };
      }
      return { ok: true, status: response.status, body: parsed, setCookie };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return { ok: false, status: 0, body: null, error: `Request timed out after ${timeoutMs}ms.` };
      }
      return { ok: false, status: 0, body: null, error: err?.message ?? String(err) };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
