// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { Command, Flags } from '@oclif/core';
import { dirname } from 'node:path';
import chalk from 'chalk';
import { resolveTenancyPosture } from '@objectstack/types';
import { postureEnforcesWall } from '@objectstack/spec/security';
import {
  bootStack,
  runCrudVerification,
  formatReport,
  runRlsProofs,
  formatRlsReport,
  provisionRlsProbePersona,
  provisionRlsPositionPersona,
  declaredPositionNames,
  rlsProbeSecurity,
  runReferenceShapeProofs,
  formatReferenceShapeReport,
  runDeleteBehaviorProofs,
  formatDeleteBehaviorReport,
  runUniqueScopeProofs,
  formatUniqueScopeReport,
  runParentWriteReachProofs,
  formatParentWriteReachReport,
  parentWriteReachSecurity,
  runDashboardWindowProofs,
  formatDashboardWindowReport,
  readSeedOutcome,
  formatSeedReport,
  runFlowProof,
  formatFlowRunReport,
  type VerifyReport,
  type SeedReport,
  type RlsReport,
  type ReferenceShapeReport,
  type DeleteBehaviorReport,
  type UniqueScopeReport,
  type ParentWriteReachReport,
  type DashboardWindowReport,
  type FlowRunReport,
  type RlsProbeDescriptor,
  type RlsPositionPersonaInput,
} from '@objectstack/verify';
import { authoringRulesFor } from '@objectstack/lint';
import { loadConfig, resolveConfigPath } from '../utils/config.js';
import { loadProjectEnvFiles } from '../utils/schema-migrate.js';
import { judgeAuthorTimeRules, VERIFY_RULE_COMMAND } from '../utils/author-time-rules.js';
import { artifactPackages } from '../utils/artifact-packages.js';
import { judgeDeclaredCapabilities } from '../utils/capability-preflight.js';
import {
  printError,
  printStep,
  printSuccess,
  printWarning,
  printAuthoringRuleErrors,
  formatZodErrors,
  JSON_FULL_LIST_REMEDY,
  emitJson,
  isExitSignal,
  errorCodeFields,
  isReportedError,
} from '../utils/format.js';
import { reserveStdoutForJson } from '../utils/json-stdout.js';
import { parseFlowJsonFlag } from '../utils/flow-json-flag.js';

/**
 * Should this `os verify` run boot an org-scoped (multi-tenant) stack?
 *
 * Two independent ways to ask for it, ORed: the explicit `--multi-tenant` flag,
 * or a deployment environment that already asks for an organization wall.
 *
 * [ADR-0105 D1 / #5262] The env half reads the resolved POSTURE — ⛔ never
 * `resolveMultiOrgEnabled()`, which ADR-0105 D1 demoted to a back-compat INPUT
 * of `resolveTenancyPosture()`. On a deployment configured the documented way
 * (`OS_TENANCY_POSTURE=isolated|group`, legacy boolean unset) that boolean reads
 * `false`, so `os verify` booted a single-org stack and SILENTLY skipped every
 * multi-tenant proof. That is the worst place in the codebase for this defect to
 * land: the whole purpose of `verify` is to be the thing that notices, and a
 * verifier that under-verifies reports success it never established. Third
 * recurrence of the shape (cloud#1020, #5233).
 *
 * REQUESTED posture is the right judge here — this resolves a CLI flag before
 * any kernel exists, and the question is literally "what did the operator ask
 * this run to prove". `bootStack({ multiTenant: true })` then REQUESTS the
 * `isolated` posture for the fixture and hard-fails if the enterprise runtime
 * is missing, so an unenforceable request surfaces as an error rather than as a
 * quietly single-org pass.
 *
 * Extracted and exported so the decision is testable on its own, following
 * `describeRegisteredDriver` in `serve.ts` — this package's established shape
 * for a command-level decision worth pinning.
 */
export function resolveVerifyMultiTenant(flags: { 'multi-tenant'?: boolean }): boolean {
  return Boolean(flags['multi-tenant']) || postureEnforcesWall(resolveTenancyPosture());
}

/**
 * One capability finding on `os verify --json`'s `capabilities`: the sentence
 * `os validate` prints for it, and that door's verdict on it. Advisory on this
 * command whatever `validate` says.
 */
export interface VerifyCapabilityAdvisory {
  readonly token: string;
  readonly message: string;
  readonly validate: 'error' | 'warning';
}

/**
 * `objectstack verify` — two stages, in order:
 *
 *   1. the author-time rules — the registry `os validate` runs, over the stack
 *      prepared the way `os validate` prepares it (`utils/author-time-rules.ts`).
 *      A gating finding fails the run with those findings, and stage 2 never
 *      starts (#21323). Then the capability provider check `os validate`
 *      runs, reported as advisories that never change the exit code
 *      (`capabilities` on the `--json` face);
 *   2. boot the app in-process, with the project's `.env*` files loaded as
 *      `os dev` loads them, and exercise it through the real HTTP stack,
 *      asserting runtime behavior the static gates can't see:
 *        - the seed (#32141): the records the app's seed declares land at
 *          boot; each one the boot drops counts as a failure
 *        - data fidelity: author → write → read → assert, per object/field type
 *        - authorization (--rls): "you can't write what you can't read" (#1994 class)
 *        - reference-value shape (--reference-shapes, ADR-0104 D1): every
 *          client-writable reference field refuses a value that is not a
 *          record id, through the REST door and the system door
 *        - delete behaviour (--delete-behaviors): every `deleteBehavior` a
 *          reference field declares is what a by-id delete of the referenced
 *          record does, through the REST door and the system door
 *        - unique scope (--unique-scopes, ADR-0120 D1): every field declared
 *          `unique` refuses a second holder within one organization, through
 *          the REST door and the system door, and — on an org-scoped boot
 *          (--multi-tenant) — admits or refuses one in another organization
 *          as its declared scope says
 *        - parent-derived write reach (--parent-write-reach, ADR-0055 §3):
 *          for every `controlled_by_parent` object, a persona's edit, delete
 *          or create of a detail, written through the engine as the persona,
 *          is admitted exactly when it holds that verb on the detail's object
 *          and can edit the master (read it, for a detail that declares
 *          `writeRequiresMasterRead`, and for the owner's edit of a record
 *          on one that declares `ownerMayEdit`)
 *        - dashboard date windows (--dashboard-windows): every widget a
 *          dashboard's `dateRange` binds counts, under each preset of the
 *          picker, the fixture rows that window selects, asked of the dataset
 *          door as the signed-in principal
 *        - a flow run (--flow NAME): the named flow, run once the way
 *          production starts it (a record-change flow by a real write of the
 *          record --flow-record names), reported node by node with the first
 *          failure and what it wrote; every write outside the ephemeral
 *          stack is refused before its datasource is called, and the four
 *          outbound node types (http, connector_action, notify, script)
 *          are not executed: the run stops there (a plugin's own outbound
 *          node type is not stood in)
 *
 * Exits non-zero on either stage's failures so it drops straight into CI.
 */
export default class Verify extends Command {
  static override description =
    'Run the author-time rules os validate runs, then boot the app in-process and verify it through the real HTTP stack (CRUD round-trip fidelity, plus the cross-owner RLS invariant, the reference-value shape proofs, the declared delete-behaviour proofs, the declared unique-scope proofs, the parent-derived write reach proofs, the dashboard date-window proofs and one flow run on request)';

  static override examples = [
    '<%= config.bin %> verify',
    '<%= config.bin %> verify --app ./objectstack.config.ts --rls',
    '<%= config.bin %> verify --rls --multi-tenant --json',
    '<%= config.bin %> verify --reference-shapes',
    '<%= config.bin %> verify --delete-behaviors',
    '<%= config.bin %> verify --unique-scopes --multi-tenant',
    '<%= config.bin %> verify --parent-write-reach',
    '<%= config.bin %> verify --dashboard-windows',
    `<%= config.bin %> verify --flow notify_on_new_case --flow-record '{"subject":"Printer jam"}'`,
    '<%= config.bin %> verify --flow nightly_cleanup --json',
  ];

  static override flags = {
    app: Flags.string({
      char: 'a',
      description: 'Path to the app config (defaults to ./objectstack.config.{ts,js,mjs})',
    }),
    rls: Flags.boolean({
      description: 'Also run the cross-owner RLS invariant (a fresh member must not write what it cannot read)',
      default: false,
    }),
    'reference-shapes': Flags.boolean({
      description: 'Also prove every client-writable reference field refuses a value that is not a record id (a boolean, a number, an embedded record), through the REST door and the system door (ADR-0104 value shapes)',
      default: false,
    }),
    'delete-behaviors': Flags.boolean({
      description: 'Also prove every deleteBehavior a reference field declares (cascade, set_null, restrict) is what a delete of the referenced record does, through the REST door and the system door',
      default: false,
    }),
    'unique-scopes': Flags.boolean({
      description: "Also prove every field declared unique collides as its scope says (true / 'organization': within one organization only; 'global': across the installation), through the REST door and the system door; the cross-organization half needs --multi-tenant and is reported not run without it (ADR-0120 unique scopes)",
      default: false,
    }),
    'dashboard-windows': Flags.boolean({
      description: "Also prove, for every dashboard that declares a dateRange, that each widget it binds counts, under each date-range preset of the picker, the rows that window selects: fixture rows written on known days, the widget asked through the dataset door with and without the window (date and datetime fields; count, sum and derived measures)",
      default: false,
    }),
    'parent-write-reach': Flags.boolean({
      description: "Also prove, for every controlled_by_parent object, that a persona's edit, delete or create of a detail is admitted exactly when it holds that verb on the detail's object and can edit the master (read it, for a detail that declares writeRequiresMasterRead, and for the owner's edit of a record on one that declares ownerMayEdit), written through the engine as verifier personas and one persona per declared position (ADR-0055 master-detail write reach)",
      default: false,
    }),
    flow: Flags.string({
      description:
        "Also run this flow once on a fresh boot and report each node's status, the first failure with its code and the node named, and what the run wrote. It starts the way production starts it: a record-change flow by a real write of the record --flow-record names, a flow its own trigger starts with no caller (an API-triggered flow with --flow-input as its record and params, a time-relative flow with --flow-record seeded and handed in as its record (no acting organization), a schedule or runAs: 'system' flow with --flow-input as its params), any other flow through the trigger route as the dev admin. A schedule the deployment's scheduled-work switch keeps unarmed is reported as not armed and still run. Every write outside the in-memory database this run boots is refused before its datasource is called. Four outbound node types (http, connector_action, notify, script) are not executed: a run that reaches one stops there and names it. A plugin's own node type that calls out under another name is not stood in, and runs for real",
    }),
    'flow-record': Flags.string({
      description:
        'With --flow on a record-change or time-relative flow: the record\'s fields as a JSON object. A create or write leg inserts it; an update leg seeds it and saves it unchanged; a delete leg seeds it and deletes it; a time-relative flow is handed the seeded row as the swept record',
      dependsOn: ['flow'],
    }),
    'flow-input': Flags.string({
      description: 'With --flow on a flow started directly: its input as a JSON object, handed to the start as its params (and, for an API-triggered flow, as its record, the request body)',
      dependsOn: ['flow'],
    }),
    'multi-tenant': Flags.boolean({
      description: 'Boot org-scoped (register the @objectstack/organizations plugin) so tenant-isolation RLS policies apply (also honors a walled $OS_TENANCY_POSTURE, and the legacy $OS_MULTI_ORG_ENABLED it falls back to)',
      default: false,
    }),
    json: Flags.boolean({ description: 'Emit the structured report as JSON', default: false }),
  };

  /**
   * The catch-all this command did not have (#15547).
   *
   * Every one of its nine `--json` siblings wraps its whole body in one `try`
   * and answers a throw with an envelope; `os verify` wrapped nothing, so a
   * throw walked out of `run()` and oclif rendered it. Measured on the
   * published entry before this landed, against a config module that throws at
   * evaluation:
   *
   *     os verify   --json  →  exit 1, stdout 0 B, stderr `    Error: …`
   *     os validate --json  →  exit 1, stdout `{"valid":false,"error":…}`
   *     os info     --json  →  exit 1, stdout `{"error":…}`
   *
   * That mattered the moment `resolveConfigPath()` started throwing instead of
   * exiting: this face would have been the one command turned INTO a crash
   * dump by a change that fixed the other nine. So the `try` lands with the
   * throw, never after it.
   *
   * The body moves into {@link runVerification} verbatim rather than being
   * re-indented under a `try` here — the guard is the change, and a 120-line
   * whitespace diff would bury it.
   */
  async run(): Promise<void> {
    const { flags } = await this.parse(Verify);

    // [#21324] Under `--json`, stdout is the report's channel and nothing
    // else's: the payload leaves through `emitJson` (the real stdout), and
    // every other byte written to `process.stdout` for the rest of this run is
    // forwarded to stderr. Measured on a clean stack that reaches the runtime
    // stage, 318 lines landed on stdout ahead of the document, from three
    // independent writers — the kernel's `ObjectLogger` (174 lines, 5 of them
    // WARN: `info`/`warn` go to stdout by design, `packages/core/src/logger.ts`),
    // the ObjectQL registry's `console.log` (143 `[Registry] Installed
    // package: …` lines) and `HonoServerPlugin`'s `console.log` on stop. A
    // kernel logger level reaches only the first, and `silent` would throw the
    // degraded-boot WARN lines away with it; the stream reservation reaches all
    // three and destroys nothing — the route `bootSchemaStack` took for the
    // same defect (commit 2b641ddd4, `../utils/json-stdout.ts`).
    //
    // Taken before `loadConfig`, so nothing the run prints can precede it, and
    // never released: `os verify` is one-shot, its last act is the payload and
    // the exit, and a booted stack's late timers must not land under the
    // document. The text face owns stdout and takes no reservation.
    if (flags.json) reserveStdoutForJson();

    try {
      await this.runVerification(flags);
    } catch (error: any) {
      // `this.exit()` THROWS (see `isExitSignal`) — including the exit 0 this
      // command's success path takes — so the signal is re-thrown before
      // anything is described as a failure.
      if (isExitSignal(error)) throw error;
      if (flags.json) {
        await emitJson({ error: error.message, ...errorCodeFields(error) }, 0, { compact: true });
        this.exit(1);
      }
      // [#15547] `resolveConfigPath()` already wrote its refusal and hint lines
      // to stderr before throwing; printing the sentence again here would put a
      // second copy on stdout.
      if (!isReportedError(error)) {
        console.log('');
        printError(error.message || String(error));
      }
      this.exit(1);
    }
  }

  private async runVerification(flags: {
    app?: string;
    rls: boolean;
    'reference-shapes': boolean;
    'delete-behaviors': boolean;
    'unique-scopes': boolean;
    'parent-write-reach': boolean;
    'dashboard-windows': boolean;
    flow?: string;
    'flow-record'?: string;
    'flow-input'?: string;
    'multi-tenant': boolean;
    json: boolean;
  }): Promise<void> {
    // The flow run's JSON arguments, judged before anything loads or boots:
    // a malformed one is the caller's to fix, and no stage should run first.
    const flowRecord = parseFlowJsonFlag('--flow-record', flags['flow-record']);
    const flowInput = parseFlowJsonFlag('--flow-input', flags['flow-input']);

    // [#32141] The project's `.env*` files, loaded before anything reads the
    // environment — the config module, the tenancy posture below, and every
    // service the boot composes (the settings service reads its `OS_*`
    // pins at start). `os dev`, `os serve`, `os start` and `os migrate` all
    // load them first; `os verify` did not, so a value an app pins in its
    // `.env` was missing from verify's boot alone. Measured on the showcase,
    // which pins its home currency there (`OS_LOCALIZATION_CURRENCY=USD`):
    // verify's boot had none, refused all 12 seeded invoices
    // (`ERR_HOME_CURRENCY_UNSET`) and the 7 invoice lines under them — 26
    // seed records dropped where `os dev` drops none.
    //
    // Through `loadProjectEnvFiles`, the load `os serve` and `os migrate`
    // share, never a second dotenv call. Anchored at the app's root, the
    // directory holding its config, as `bootStack` is below (#22301): `--app`
    // run from elsewhere reads the app's files, not the cwd's. In the
    // development mode, because the boot is the development composition (the
    // seeded dev admin, an in-memory database, the harness's own key): the
    // files `os dev` reads. dotenv-flow never overrides a variable this process
    // already has, so an exported value still wins, as it does for `serve`.
    const configPath = resolveConfigPath(flags.app);
    loadProjectEnvFiles(dirname(configPath), { dev: true });
    const { config, absolutePath } = await loadConfig(configPath);

    // Stage 1 — the author-time rules, before anything boots. A failure here
    // exits inside the call; see `runAuthorTimeStage`.
    await this.runAuthorTimeStage(config as Record<string, unknown>, absolutePath, flags.json);
    const capabilities = await this.runCapabilityAdvisories(config as Record<string, unknown>, absolutePath, flags.json);

    const multiTenant = resolveVerifyMultiTenant(flags);

    // [#22301] The app's root — the directory holding its `objectstack.config.ts`,
    // where `os serve` anchors the same app. `bootStack` composes what `serve`
    // composes (the providers `requires` names, the app's own `plugins`), and it
    // anchors every app-relative read at `hostRoot`: a declarative connector's
    // package-relative file ref, a string `plugins` entry, the multi-tenant
    // package. Left to its default (the process cwd), `os verify --app
    // examples/app-showcase/objectstack.config.ts` run from the repository root
    // resolved the showcase's `./src/system/connectors/status-openapi.json`
    // against the root, and the boot refused it (ENOENT).
    const hostRoot = dirname(absolutePath);

    // Data fidelity runs on its own pristine stack.
    let crud: VerifyReport;
    let seed: SeedReport;
    {
      const stack = await bootStack(config, { multiTenant, hostRoot });
      try {
        // [#32141] The boot's seed, judged before anything runs against the
        // rows it landed (waiting first for a seed still writing past the
        // inline budget). Every later phase boots the same config and seeds
        // the same rows, so this one reading stands for all of them.
        seed = await readSeedOutcome(stack);
        const adminToken = await stack.signIn();
        crud = await runCrudVerification(stack, adminToken, config);
      } finally {
        await stack.stop();
      }
    }

    // The RLS proofs run on a SEPARATE, fresh stack. Reusing the fidelity stack
    // would let the RLS phase's admin-creates collide with the rows the fidelity
    // phase already wrote on unique-constrained fields (e.g. a unique `sku` or
    // `account_number`) — a 409 that silently skips the object instead of
    // proving its authorization.
    let rls: RlsReport | undefined;
    if (flags.rls) {
      // [#7685] The by-id-write class is only REACHABLE for a persona holding
      // the object-level grants AND standing outside the record scope. A bare
      // `signUp()` member holds no grants, so `checkObjectPermission` answers
      // 403 before record scope is consulted and every probe was masked — 11 of
      // 13 "consistent" showcase verdicts were that 403, an unfalsifiable green.
      // `rlsProbeSecurity` registers the capability #7665's acceptance
      // criterion 2 names (object read+edit, owner-scoped SELECT only) and
      // carries the app's declared default profile through unchanged.
      const rlsStack = await bootStack(config, { multiTenant, hostRoot, security: rlsProbeSecurity(config) });
      try {
        const adminToken = await rlsStack.signIn();
        let probeToken: string;
        let probe: RlsProbeDescriptor;
        try {
          const persona = await provisionRlsProbePersona(rlsStack, config);
          probeToken = persona.token;
          probe = { label: persona.email, grantedObjects: persona.grantedObjects };
        } catch (e) {
          // Prefer failing to falling back (Route & surface ownership §3): a
          // weaker persona still produces a report, so the degradation is
          // recorded on the report itself AND counted as a hard failure below.
          // Silently probing with an ungranted member is the exact false green
          // this issue exists to remove.
          probeToken = await rlsStack.signUp('verify-member@objectstack.test');
          probe = {
            label: 'verify-member@objectstack.test',
            degraded: `probe persona provisioning failed: ${(e as Error).message}`,
          };
        }
        // [#7978] The base persona holds no positions by construction, so an
        // app policy carrying `positions: [...]` is never applicable to it and
        // the app's OWN narrowing goes unexercised. Mint one persona per
        // DECLARED position — derived from the config, never a list written
        // here — so the position-gated half is probed too. Provisioning lives
        // on this side because it needs the live stack; the runner re-derives
        // the intended reach from the config, so a position missing from this
        // loop reports as `positionCoverage.notRun` instead of quietly
        // shrinking the run.
        const positionPersonas: RlsPositionPersonaInput[] = [];
        const positionFailures: Array<{ position: string; error: string }> = [];
        for (const position of declaredPositionNames(config)) {
          try {
            const persona = await provisionRlsPositionPersona(rlsStack, position);
            positionPersonas.push({ position, token: persona.token, label: persona.email });
          } catch (e) {
            positionFailures.push({ position, error: (e as Error).message });
          }
        }

        rls = await runRlsProofs(rlsStack, adminToken, probeToken, config, {
          probe,
          positionPersonas,
          positionFailures,
        });
      } finally {
        await rlsStack.stop();
      }
    }

    // The reference-value shape proofs run on a fresh stack of their own, for
    // the reason the RLS proofs do: a door that admits a probe lands a row,
    // and the base records the family creates would collide with the other
    // phases' on a unique field.
    let referenceShapes: ReferenceShapeReport | undefined;
    if (flags['reference-shapes']) {
      const shapeStack = await bootStack(config, { multiTenant, hostRoot });
      try {
        const adminToken = await shapeStack.signIn();
        referenceShapes = await runReferenceShapeProofs(shapeStack, adminToken, config);
      } finally {
        await shapeStack.stop();
      }
    }

    // The delete-behaviour proofs run on a fresh stack of their own too: every
    // `restrict` probe leaves its target and holder behind, and the fixtures
    // the family creates would collide with the other phases' on a unique field.
    let deleteBehaviors: DeleteBehaviorReport | undefined;
    if (flags['delete-behaviors']) {
      const deleteStack = await bootStack(config, { multiTenant, hostRoot });
      try {
        const adminToken = await deleteStack.signIn();
        deleteBehaviors = await runDeleteBehaviorProofs(deleteStack, adminToken, config);
      } finally {
        await deleteStack.stop();
      }
    }

    // The unique-scope proofs run on a fresh stack of their own as well: they
    // write duplicates on purpose, and on an org-scoped boot they sign up a
    // second organization, neither of which another phase should meet.
    let uniqueScopes: UniqueScopeReport | undefined;
    if (flags['unique-scopes']) {
      const uniqueStack = await bootStack(config, { multiTenant, hostRoot });
      try {
        const adminToken = await uniqueStack.signIn();
        uniqueScopes = await runUniqueScopeProofs(uniqueStack, adminToken, config);
      } finally {
        await uniqueStack.stop();
      }
    }

    // The parent-derived write reach proofs run on a fresh stack of their own,
    // booted with the verifier personas' permission sets registered: they
    // sign up personas, and they edit, delete and create details on purpose.
    let parentWriteReach: ParentWriteReachReport | undefined;
    if (flags['parent-write-reach']) {
      const parentStack = await bootStack(config, { multiTenant, hostRoot, security: parentWriteReachSecurity(config) });
      try {
        parentWriteReach = await runParentWriteReachProofs(parentStack, config);
      } finally {
        await parentStack.stop();
      }
    }

    // The dashboard date-window proofs run on a fresh stack of their own too:
    // they write fixture rows on known days, which another phase should not
    // count, and which no other phase's rows should land among.
    let dashboardWindows: DashboardWindowReport | undefined;
    if (flags['dashboard-windows']) {
      const windowStack = await bootStack(config, { multiTenant, hostRoot });
      try {
        const adminToken = await windowStack.signIn();
        dashboardWindows = await runDashboardWindowProofs(windowStack, adminToken, config);
      } finally {
        await windowStack.stop();
      }
    }

    // The flow run boots a fresh stack of its own as well: the run writes its
    // triggering record and whatever its nodes write, and the confinement
    // middleware it registers stays on that engine for the stack's life.
    let flowRun: FlowRunReport | undefined;
    if (flags.flow) {
      const flowStack = await bootStack(config, { multiTenant, hostRoot });
      try {
        flowRun = await runFlowProof(flowStack, config, {
          flow: flags.flow,
          ...(flowRecord ? { record: flowRecord } : {}),
          ...(flowInput ? { input: flowInput } : {}),
        });
      } finally {
        await flowStack.stop();
      }
    }

    // Failure contract: a "real" runtime break the app's author must see.
    // A degraded RLS probe counts: the run reported verdicts it could not have
    // established, which is worse than no verifier at all.
    //
    // [#7978] `totals`, not `summary`: a hole a POSITION persona found is
    // exactly as real as one the base persona found — reading `summary` here
    // would run the fan-out and then throw its findings away. A declared
    // position that could not be provisioned counts for the same reason a
    // degraded base persona does: the run covered less than its numbers read.
    const hardFailures =
      // [#32141] Every seed record the boot dropped, every reference field it
      // dropped from a written record, every install that came up empty, and
      // one for a seed this run could not judge (still writing, or settled
      // with no outcome): the run covered less than its numbers read, the
      // reason a degraded RLS probe counts below.
      seed.hardFailures +
      crud.summary.createFailed +
      crud.summary.readFailed +
      crud.summary.fidelityGaps +
      (rls?.totals.holes ?? 0) +
      (rls?.probe.degraded ? 1 : 0) +
      (rls?.positionCoverage.notRun.length ?? 0) +
      // A reference field that ADMITTED a wrong-shaped value, or a door that
      // faulted on one. Inconclusive fields (the probe could not be attributed
      // or written) are reported, not counted, exactly as CRUD's
      // `needs-fixture` is.
      (referenceShapes?.summary.hardFailures ?? 0) +
      // A declared deleteBehavior a delete contradicted, or a door that
      // faulted on one. Inconclusive, excluded and not-derivable fields are
      // reported, not counted.
      (deleteBehaviors?.summary.hardFailures ?? 0) +
      // A second holder a declared unique scope met wrongly, or a door that
      // faulted on one. A leg this boot cannot run is reported on the report's
      // `boot`, not counted.
      (uniqueScopes?.summary.hardFailures ?? 0) +
      // A detail write whose answer disagreed with the conjunction, a door
      // that faulted on one, or a persona that could not be provisioned.
      (parentWriteReach?.summary.hardFailures ?? 0) +
      // A bound widget that went blank or counted other rows than its window
      // selects, or a windowed query the door refused or faulted. Inconclusive,
      // unbound and excluded widgets are reported, not counted.
      (dashboardWindows?.summary.hardFailures ?? 0) +
      // The flow did not run, failed at a node, has a node no executor runs,
      // or had a write outside the ephemeral stack refused. A skipped or
      // paused run, a run stopped at an outbound node, and a schedule left
      // unarmed by the deployment's switch are reported, not counted.
      (flowRun?.summary.hardFailures ?? 0);

    if (flags.json) {
      // `emitJson`, not `this.log`: stdout is reserved (see `run()`), so the
      // report has to leave through the real stream — and awaiting the write
      // drains a report larger than one pipe buffer before `this.exit` below.
      await emitJson({ app: crud.app, config: absolutePath, multiTenant, capabilities, seed, crud, rls, referenceShapes, deleteBehaviors, uniqueScopes, parentWriteReach, dashboardWindows, flowRun, hardFailures });
    } else {
      this.log(formatReport(crud));
      this.log(formatSeedReport(seed));
      if (rls) this.log(formatRlsReport(rls));
      if (referenceShapes) this.log(formatReferenceShapeReport(referenceShapes));
      if (deleteBehaviors) this.log(formatDeleteBehaviorReport(deleteBehaviors));
      if (uniqueScopes) this.log(formatUniqueScopeReport(uniqueScopes));
      if (parentWriteReach) this.log(formatParentWriteReachReport(parentWriteReach));
      if (dashboardWindows) this.log(formatDashboardWindowReport(dashboardWindows));
      if (flowRun) this.log(formatFlowRunReport(flowRun));
      this.log('');
      this.log(
        hardFailures > 0
          ? chalk.red(`✗ verify FAILED — ${hardFailures} runtime failure(s)`)
          : chalk.green('✓ verify passed — no runtime failures'),
      );
    }

    // Force process exit: the in-process stack leaves handles open (http server,
    // sqlite-wasm, better-auth timers) that keep the event loop alive after
    // stop(), so a bare return would hang. exit() also encodes the CI contract.
    this.exit(hardFailures > 0 ? 1 : 0);
  }

  /**
   * Stage 1, second half — the capability provider check `os validate` runs,
   * reported as ADVISORIES.
   *
   * `os verify` used to run none of it, so a stack declaring a capability no
   * provider here enforces passed green: `requires: ['hierarchy-security']`
   * with no enterprise provider (the hierarchy scopes then run owner-only,
   * silently), and every cloud-only token `os validate` refuses. Each finding
   * is the sentence `os validate` prints for it, with `validate` naming that
   * door's verdict (`error`: it refuses the stack; `warning`: it reports it).
   * Advisory here by decision: this stage never changes `verify`'s exit code,
   * for any token. The text face prints them; the `--json` face carries them
   * as `capabilities`.
   */
  private async runCapabilityAdvisories(
    config: Record<string, unknown>,
    absolutePath: string,
    json: boolean,
  ): Promise<VerifyCapabilityAdvisory[]> {
    if (!json) printStep('Checking that every required capability has a provider in this edition...');
    const judged = await judgeDeclaredCapabilities({
      requires: config.requires,
      packages: artifactPackages(config),
      plugins: config.plugins,
      projectDir: dirname(absolutePath),
    });
    const advisories: VerifyCapabilityAdvisory[] = [
      ...judged.errors.map((a) => ({ ...a, validate: 'error' as const })),
      ...judged.warnings.map((a) => ({ ...a, validate: 'warning' as const })),
    ];
    if (!json) {
      for (const a of advisories) {
        printWarning(a.validate === 'error' ? `${a.message} (\`os validate\` refuses this stack.)` : a.message);
      }
      if (advisories.length > 0) this.log('');
    }
    return advisories;
  }

  /**
   * Stage 1 — the author-time rule registry `os validate` runs, over the stack
   * prepared the way `os validate` prepares it (#21323).
   *
   * `os verify` used to start at the boot. A stack `os validate`, `os build`
   * and `os lint` all refuse — a lookup to an object that does not exist, an
   * action `visible` naming a field without `record.`, a list column naming no
   * field — booted, round-tripped its records and printed `✓ verify passed`:
   * none of the three is a runtime FAILURE, each is metadata the runtime
   * silently does nothing with. That made the documented done-bar a false
   * green. So the rules run first, and a gating finding stops the run before
   * the runtime stage starts — "verify is green" now implies the rule stage of
   * `os validate` is green.
   *
   * Exits 1 on a refusal (`this.exit` throws, so the call never returns then).
   * The `--json` face keeps this command's failure envelope — `error`, the
   * sentence — and adds `errors`, carrying the findings in the shape
   * `os validate --json` carries them under the same key: rule findings on a
   * rule refusal (each per-package one with its `package`), Zod issues on a
   * schema refusal. Advisories never fail the stage; the text face counts them
   * and points at `os validate`, which prints them.
   */
  private async runAuthorTimeStage(
    config: Record<string, unknown>,
    absolutePath: string,
    json: boolean,
  ): Promise<void> {
    const ruleCount = authoringRulesFor(VERIFY_RULE_COMMAND).length;
    if (!json) printStep(`Running author-time rules (${ruleCount})...`);
    const { refusal, advisories } = judgeAuthorTimeRules(VERIFY_RULE_COMMAND, config, dirname(absolutePath));

    if (refusal === null) {
      if (!json) {
        printSuccess(`Author-time rules passed (${ruleCount} rules)`);
        if (advisories.length > 0) {
          this.log(chalk.dim(`    ${advisories.length} advisory finding(s) — \`os validate\` prints them`));
        }
        this.log('');
      }
      return;
    }

    const STAGE_2_SKIPPED = 'the runtime stage did not run';
    let sentence: string;
    let errors: unknown[];
    if (refusal.stage === 'schema') {
      errors = refusal.error.issues;
      sentence = `Validation failed (${errors.length} issue${errors.length > 1 ? 's' : ''}) — ${STAGE_2_SKIPPED}`;
    } else {
      errors = refusal.errors;
      const n = `${errors.length} issue${errors.length > 1 ? 's' : ''}`;
      sentence =
        refusal.stage === 'rules'
          ? `Author-time rules failed (${n}) — ${STAGE_2_SKIPPED}`
          : `Author-time rules failed inside the artifact's packages (${n}) — ${STAGE_2_SKIPPED}`;
    }

    if (json) {
      await emitJson({ error: sentence, errors }, 0, { compact: true });
      this.exit(1);
    }
    this.log('');
    printError(sentence);
    if (refusal.stage === 'schema') {
      formatZodErrors(refusal.error);
    } else {
      // `--json` on this same exit publishes every one of them as `errors`, so
      // the pointer resolves to the complete list.
      printAuthoringRuleErrors(refusal.errors, { remedy: JSON_FULL_LIST_REMEDY });
    }
    this.exit(1);
  }
}
