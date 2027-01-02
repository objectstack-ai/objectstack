// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { Plugin, PluginContext, PublicOriginService } from '@objectstack/core';
import { publicOriginService, resolveEnvPublicOrigin, runBesideBoot } from '@objectstack/core';
import type {
  IHttpServer,
  II18nService,
  IJobService,
  IObjectQLEngine,
} from '@objectstack/spec/contracts';
import { OWNERSHIP_QUEUE_SERVICE, WORK_CALENDAR_SERVICE } from '@objectstack/spec/contracts';
import type { IWorkCalendarService } from '@objectstack/spec/contracts';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { SysApprovalAction } from './sys-approval-action.object.js';
import { SysApprovalApprover } from './sys-approval-approver.object.js';
import { SysApprovalToken } from './sys-approval-token.object.js';
import { SysApprovalDelegation } from './sys-approval-delegation.object.js';
import { SysApprovalRequestDetailPage } from './sys-approval-request.page.js';
import { APPROVALS_INBOX_PATH, renderConfirmPage, renderResultPage } from './action-link-pages.js';
import {
  ApprovalService,
  actionRedemptionPage,
  confirmPageApproverNameOf,
  positionStepSourceOf,
  requestVisibilitySourceOf,
  slotLabelSourceOf,
  ESCALATION_JOB_NAME,
  ESCALATION_SCAN_INTERVAL_MS,
  type ApprovalEngine,
  type ApprovalMessagingSurface,
  type ApproverQueueSource,
  type ObjectReadAdmission,
} from './approval-service.js';
import {
  bindApprovalLockHook,
  bindDetailRowLockHook,
  bindDelegationWriteGuard,
  bindRecordDeleteCancelHook,
  unbindAllHooks,
} from './lifecycle-hooks.js';
import { bindCompanyStructureHook } from './approval-service/approver-reresolution.js';
import { bindRecordLockProducer, unbindRecordLockProducer } from './record-lock-producer.js';
import { bindRestoreJudge, unbindRestoreJudge } from './restore-judge-producer.js';
import { bindSnapshotRedactionMiddleware } from './payload-redaction-middleware.js';
import { bindSnapshotPredicateGuard } from './payload-predicate-guard.js';
import { bindRequestChildReadGates, bindRequestReadGate } from './request-read-gate.js';
import { bindReaderLocaleLabelsMiddleware } from './reader-locale-labels-middleware.js';
import { bindActionLocaleMiddleware } from './action-locale-middleware.js';
import {
  bindApprovalActivityFeed,
  bindApprovalActivityLocale,
  bindApprovalActivityReadGate,
} from './approval-activity-feed.js';
import type { FieldVisibilitySource } from './payload-redaction.js';
import { registerApprovalNode, type ApprovalAutomationSurface } from './approval-node.js';
import { backfillActionSlots } from './action-slot-backfill.js';
import { backfillApprovalDisplayLabels } from './display-label-backfill.js';
import { backfillProcessPackages, logProcessPackageBackfill, type FlowHolderSource } from './stored-process-package-backfill.js';
import { APPROVAL_EMAIL_TEMPLATES } from './approval-email-templates.js';
import { registerApprovalNotificationTopics } from './approval-notification-topics.js';
import { consolePageLink, PUBLIC_BASE_URL_OPTION_DEPRECATED, registerPublicBaseUrlOption } from './public-base-url.js';

/**
 * [#40628] The resolver's answer when no address is configured at all — taken
 * from the resolver itself with an empty environment, never restated — as
 * against an address that is set but unusable, which it answers naming the
 * variable.
 */
const NOTHING_CONFIGURED = resolveEnvPublicOrigin({}).problem;

export interface ApprovalsPluginOptions {
  /** Disable runtime registration (schemas still register). */
  disableService?: boolean;
  /**
   * Interval between SLA escalation scans (ADR-0042). Defaults to
   * {@link ESCALATION_SCAN_INTERVAL_MS} (5 min). Only takes effect when a
   * `job` service is installed; without one, SLA stays display-only.
   */
  escalationScanIntervalMs?: number;
  /**
   * @deprecated Set `OS_BASE_URL` to the deployment's address instead. A host
   * that builds several kernels in one process, each on its own address,
   * passes that address to plugin-auth's `baseUrl`. The option still works,
   * with a warning at start, and is removed in the next major version.
   *
   * Absolute origin for the approval e-mail's link to the request, and for
   * the inbox link on ADR-0043's action pages — e.g.
   * `https://app.example.com`.
   *
   * It is registered as the DEPLOYMENT's public origin (`publicOriginService`,
   * `@objectstack/core`; ADR-0043, URL clause as amended 2026-12-11), the one
   * address every link that leaves the Console is built under: the Slack DM's
   * link reads the same resolver at send time, so it names this origin too.
   * A deployment has one such origin: another registrant naming a different
   * one fails the boot, and says which two settings disagree.
   *
   * Unset, the links resolve from the deployment's configured address:
   * `OS_BASE_URL`, unless one of its older names (`OS_AUTH_URL`,
   * `BETTER_AUTH_URL`) is set, which is read first. A value
   * that is set but unusable is warned once at start, naming the variable;
   * with none of them set the links are relative and the plugin warns once,
   * at the first approval e-mail that carries a relative link
   * (`public-base-url.ts`, `ApprovalNotifier`).
   */
  publicBaseUrl?: string;
  /**
   * Disable the record-lock hook. Schema + service stay intact; only the
   * engine-level lock wiring is suppressed. Useful when a caller wants the
   * manual API only (e.g. tests).
   */
  disableAutoHooks?: boolean;
  /**
   * [#8652] Objects on which a user who can READ the target business record may
   * also see that record's approval requests and full action history —
   * **read-only**. No approval action is delivered through this tier: approve,
   * reject, reassign, recall and comment keep authorizing exactly as they do
   * now, on the pending-approver slate, the submitter, or admin override.
   *
   * ```ts
   * new ApprovalsServicePlugin({ recordReaderVisibleObjects: ['exam_sheet'] })
   * ```
   *
   * **Two sources, either one suffices.** This option is the HOST's half, for a
   * host that builds the plugin itself. The other half is the object's own
   * metadata — `enable: { approvalsVisibleToReaders: true }` — which a
   * config-driven app (whose host builds this plugin with no options) can
   * write. The service reads that declaration from the object's live
   * registered definition on every read, so an object registered after boot
   * takes effect and a removed flag stops widening, with no restart.
   *
   * **Default OFF.** Omitted (or empty), with no object declaring the flag,
   * leaves visibility precisely as it is today — submitter ∪ current approver ∪
   * historical actor, plus the admin override — so an existing deployment's
   * confidentiality posture is unchanged on upgrade. Opting in is per object
   * and deliberate: enabling it for a ledger object does not enable it anywhere
   * else.
   *
   * **What an enabled object exposes**, so the opt-in is informed — on the
   * approvals door and, for a deployment that grants read on
   * `sys_approval_request`, on the generic data door alike (one rule serves
   * both, `request-read-gate.ts`): the request
   * row (including its `payload` snapshot of the record at submission time) and
   * the full action history — actor, decision, timestamp, the action's COMMENT
   * text, and any decision attachments. Enable it on objects whose approval
   * commentary the record's readers are meant to see.
   *
   * Anchored on the existing record-read permission: the platform asks the
   * engine to read the record as the caller, so object CRUD and RLS decide.
   * There is no new permission, role or grant type, and no host-side hook.
   */
  recordReaderVisibleObjects?: string[];
}

/**
 * ApprovalsServicePlugin — registers sys_approval_{request,action}, the
 * `approvals` service, the `approval` flow node executor (ADR-0019), and the
 * record-lock hook.
 *
 * ADR-0019: approval is no longer a standalone process engine. A flow's
 * Approval node opens a request and suspends the run; a decision via the
 * service resumes it down the matching branch.
 */
export class ApprovalsServicePlugin implements Plugin {
  name = 'com.objectstack.service.approvals';
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.engine.objectql'];

  private readonly options: ApprovalsPluginOptions;
  private service?: ApprovalService;
  /** [#34862] A Console page's link under the approval links' base and the Console's mount. */
  private consoleLink?: (pagePath: string) => string;
  /** Set when the `publicBaseUrl` option is registered and found unusable: what `start()` warns of. */
  private publicBaseUrlOptionProblem?: string;
  private engine?: IObjectQLEngine;
  private escalationJobScheduled = false;
  /**
   * Captured where the job is scheduled, not resolved at teardown: `destroy()`
   * — the hook the kernel actually calls — takes NO `PluginContext`
   * (`Plugin.destroy?(): Promise<void> | void`, core `types.ts`). Holding the
   * very service the schedule was placed with also means the cancel cannot miss
   * it because the registry has already been torn down around us.
   */
  private jobService?: IJobService;

  constructor(options: ApprovalsPluginOptions = {}) {
    this.options = options;
  }

  /**
   * Register the `publicBaseUrl` option with the public-origin resolver of
   * the kernel `ctx` belongs to, and answer that resolver.
   *
   * Keyed on `ctx`, never on this instance: the resolver is asked of the
   * kernel on every call and nothing about it is kept here, so a plugin
   * instance composed into a second kernel registers there too. An instance
   * that remembered its first kernel's resolver would build its own links
   * under it while the second kernel's Slack channel read a resolver nothing
   * was registered with, and the e-mail and the DM would part ways again.
   *
   * `init()` calls it; `start()` calls it again, which is a no-op on a
   * resolver that already holds this origin and is what registers the option
   * for a composition that started this plugin without its `init()` (a
   * harness that builds the service alone) — there it is subject to the
   * resolver's own rule for a registration that arrives after a read.
   */
  private registerPublicBaseUrl(ctx: PluginContext): PublicOriginService {
    const origins = publicOriginService(ctx);
    this.publicBaseUrlOptionProblem = this.options.publicBaseUrl?.trim()
      ? registerPublicBaseUrlOption(origins, this.options.publicBaseUrl)
      : undefined;
    return origins;
  }

  async init(ctx: PluginContext): Promise<void> {
    // [ADR-0043, URL clause as amended 2026-12-11] This plugin's
    // `publicBaseUrl` option is ONE registrant of the deployment's public
    // origin, never a second source of it. Registered HERE, in `init()`:
    // every `init()` runs before any `start()`, so the origin is in place
    // before any plugin builds a link — this one's own e-mail links (from
    // `start()` on) and the messaging service's Slack DM alike. Another
    // registrant naming a different origin is refused by the resolver, and
    // the refusal fails this boot rather than leaving two addresses in use.
    if (!this.options.disableService && this.options.publicBaseUrl?.trim()) this.registerPublicBaseUrl(ctx);
    ctx.getService<{ register(m: any): void }>('manifest').register({
      id: 'com.objectstack.service.approvals',
      name: 'Approvals Service',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      defaultDatasource: 'cloud',
      namespace: 'sys',
      objects: [SysApprovalRequest, SysApprovalAction, SysApprovalApprover, SysApprovalToken, SysApprovalDelegation],
      // The request's record-detail page (a full page, default for every
      // sys_approval_request record): the decision panel, the request's
      // fields, and its timeline. This plugin owns the object, so it ships its
      // page too — the shape plugin-auth ships sys_user's. The page and its
      // body are documented on `SysApprovalRequestDetailPage`.
      pages: [SysApprovalRequestDetailPage],
      // ADR-0029 D7 — contribute the Approvals entries into the Setup app's
      // `group_routing_approvals` slot, named directly (epic #39050 ruling D1,
      // #39058): the retired `group_approvals` id only reaches it through the
      // anchor's `renamedFrom`, which warns. This plugin owns these objects
      // (K2.b), so it ships their menu too; when the plugin isn't installed the
      // slot holds only `@objectstack/plugin-sharing`'s routing entries, which
      // sort after these (priority 200).
      //
      // #7234 — order inside the slot is ARRAY ORDER: `applyNavContributions`
      // does `group.children.push(...c.items)` per contribution (sorted by
      // `priority`), so the array below IS the rendered order: Requests,
      // Approval History, Delegations, as the epic's table lists them. Do not
      // reorder without meaning to.
      //
      // No Approvals Inbox entry (ruling D2, #39058): `approvals:inbox` is the
      // caller-scoped inbox, the page the personal app's 「待我审批」 opens
      // (`@objectstack/platform-objects` `account.app.ts`), not an
      // administration page, so Setup does not list it. The three object
      // entries are the administrator's view of the engine's own tables,
      // behind the group's `manage_platform_settings` gate; a request opened
      // from Approval Requests is its record page, whose decision panel
      // (`SysApprovalRequestDetailPage`) is the surface a decision is taken on.
      //
      // `nav_approval_requests` names `all_requests` explicitly: an entry that
      // names no view opens the object's first declared list view, so an
      // administrator's page would otherwise depend on `listViews` order (it
      // opened the caller-scoped `my_pending` until that view moved off first
      // place). `nav_approval_delegations` names `active` for the same reason:
      // `sys_approval_delegation` declares the caller-scoped `mine` view the
      // Account entry below opens. `sys_approval_action` declares no
      // caller-scoped view.
      //
      // The second contribution is the member's personal entry (ruling
      // 7406107455, letter A): every member reads, creates and edits their own
      // out-of-office delegations (`member_default`'s
      // `sys_approval_delegation_self` row policy, no delete bit), so the
      // Account app's Inbox group carries an Out of Office entry on the `mine`
      // view. It is a different page from Setup's: Setup opens every row
      // (`active`) behind `manage_platform_settings`, Account opens the
      // caller's own rows (`mine`), so no page is reachable from two menus.
      // Gated on the object like the Setup entries, so a deployment without
      // this plugin's objects shows no dead entry. Targeted by NAME: the
      // Account app declares `grp_account_inbox`, and a contribution appends
      // after the group's own entries.
      navigationContributions: [
        {
          app: 'setup',
          group: 'group_routing_approvals',
          priority: 100,
          items: [
            { id: 'nav_approval_requests', type: 'object', label: 'Approval Requests', keywords: ['Requests'], objectName: 'sys_approval_request', viewName: 'all_requests', icon: 'inbox', requiresObject: 'sys_approval_request' },
            { id: 'nav_approval_actions', type: 'object', label: 'Approval History', objectName: 'sys_approval_action', icon: 'history', requiresObject: 'sys_approval_action' },
            { id: 'nav_approval_delegations', type: 'object', label: 'Approval Delegations', keywords: ['Delegations (OOO)'], objectName: 'sys_approval_delegation', viewName: 'active', icon: 'user-clock', requiresObject: 'sys_approval_delegation' },
          ],
        },
        {
          app: 'account',
          group: 'grp_account_inbox',
          priority: 200,
          items: [
            { id: 'nav_account_approval_delegations', type: 'object', label: 'Out of Office', objectName: 'sys_approval_delegation', viewName: 'mine', icon: 'user-clock', requiresObject: 'sys_approval_delegation' },
          ],
        },
      ],
    });
    // ADR-0029 D8 — contribute this plugin's object translations to the i18n
    // service on kernel:ready (the i18n plugin may register after this one).
    if (typeof (ctx as any).hook === 'function') {
      (ctx as any).hook('kernel:ready', async () => {
        try {
          const i18n = ctx.getService<II18nService>('i18n');
          if (i18n && typeof i18n.loadTranslations === 'function') {
            const { ApprovalsTranslations } = await import('./translations/index.js');
            for (const [locale, data] of Object.entries(ApprovalsTranslations)) {
              i18n.loadTranslations(locale, data as Record<string, unknown>);
            }
          }
        } catch { /* i18n optional */ }
      });
    }
    ctx.logger.info('ApprovalsServicePlugin: schemas registered');
  }

  async start(ctx: PluginContext): Promise<void> {
    if (this.options.disableService) return;
    // This plugin needs the engine SEEN WHOLE, not the data plane: it binds
    // `registerHook` / `unregisterHooksByPackage` below. That is `objectql`,
    // whose ledger entry (`CoreServiceContracts`) records it as "the SAME
    // instance as `data`, seen whole" — so the alias fallback resolves the same
    // object and is typed as the same contract.
    let engine: IObjectQLEngine | null = null;
    try { engine = ctx.getService<IObjectQLEngine>('objectql'); }
    catch { try { engine = ctx.getService<IObjectQLEngine>('data'); } catch { /* ignore */ } }
    if (!engine) {
      ctx.logger.warn('ApprovalsServicePlugin: no ObjectQL engine — service NOT registered');
      return;
    }
    this.engine = engine;

    // The deployment's `i18n` service, read LAZILY at question time: it is
    // contributed by another plugin (ADR-0029 D8) and may start after this
    // one, so a reading taken here would pin its absence for the life of the
    // process. `getService` THROWS on an empty slot. The one read both i18n
    // consumers below ask, so they cannot disagree about which service exists.
    const i18nService = (): II18nService | undefined => {
      try {
        const i18n = ctx.getService<II18nService>('i18n');
        return typeof i18n?.t === 'function' ? i18n : undefined;
      } catch {
        return undefined;
      }
    };

    // [#30509] The origin approval links are built under: the deployment's
    // public origin — what was registered with the resolver (this plugin's own
    // option, in `init()` above), else the deployment's configured address —
    // never a guessed one. Read here, in `start()`, once every `init()` has
    // run; the resolver refuses a registration that would change an answer it
    // has handed out, so what is read now stays the deployment's origin.
    const publicBase = this.registerPublicBaseUrl(ctx).resolve();
    const publicBaseUrl = publicBase.origin ?? '';
    if (this.options.publicBaseUrl?.trim()) ctx.logger.warn(PUBLIC_BASE_URL_OPTION_DEPRECATED);
    if (this.publicBaseUrlOptionProblem) {
      ctx.logger.warn(
        `ApprovalsServicePlugin: ${this.publicBaseUrlOptionProblem}. Approval links are built under ${publicBase.origin ? `${publicBase.origin} (from ${publicBase.source})` : 'no origin'} instead.`,
      );
    }
    // [#40628] An address that is set but unusable is a misconfiguration, said
    // at boot. With nothing configured at all, the warning waits for the first
    // approval e-mail (`ApprovalNotifier`): a stack that opens no approval
    // request (every new project's dev boot and test run) sends none, and a
    // boot warning there names a problem the deployment does not have.
    if (!publicBase.origin && publicBase.problem !== NOTHING_CONFIGURED) {
      ctx.logger.warn(
        `ApprovalsServicePlugin: no public base URL (${publicBase.problem}) — approval e-mails link to the request with a relative URL, which a mail client cannot open. Set OS_BASE_URL to this deployment's address, and remove OS_AUTH_URL and BETTER_AUTH_URL, older names of the same setting that are read first.`,
      );
    }

    // [#34862] The Console's mount, for the links that open a Console page:
    // the auth service's Console page composer (`getConsoleUrl`, which reads
    // `uiBasePath`), the one composer of Console page links in mail. Read at
    // link time: the auth service is another plugin's and may start later.
    // `getService` THROWS on an empty slot; no auth service, no mount.
    const getConsoleUrl = (path: string): string | undefined => {
      let auth: { getConsoleUrl?: (path: string) => string } | undefined;
      try {
        auth = ctx.getService<{ getConsoleUrl?: (path: string) => string }>('auth');
      } catch {
        return undefined;
      }
      return typeof auth?.getConsoleUrl === 'function' ? auth.getConsoleUrl(path) : undefined;
    };
    this.consoleLink = (pagePath) => consolePageLink(publicBaseUrl, getConsoleUrl, pagePath);

    this.service = new ApprovalService({
      engine: engine as ApprovalEngine,
      logger: ctx.logger,
      publicBaseUrl,
      getConsoleUrl,
      // [#8652] Read-only record-reader visibility. Default OFF — an absent
      // option reaches the service as an empty set. This is the host's half
      // only: an object's own `enable.approvalsVisibleToReaders` is read by
      // the service per call, from the live registry (#22560), never folded
      // into this set here, where the registry is still filling.
      recordReaderVisibleObjects: this.options.recordReaderVisibleObjects,
      // Read LAZILY (not captured at start) because the tenancy service resolves
      // its posture during its own start, which may not have run yet; an
      // unresolvable posture reads as "unknown".
      tenancyPosture: () => {
        try {
          const tenancy = ctx.getService<{ posture?: string }>('tenancy');
          const posture = tenancy?.posture;
          return typeof posture === 'string' && posture ? posture : undefined;
        } catch {
          return undefined;
        }
      },
      // [#11993] Deployment override lookup for user-facing refusal copy.
      // Resolved LAZILY for the reason the two providers above are: the i18n
      // service is contributed by another plugin (ADR-0029 D8) and may start
      // after this one. Without it the service still renders the built-in
      // catalog in the caller's locale; with it, a deployment's own
      // `translation` for `errors.approval_recall_not_submitter` wins — the
      // override address the catalog documents, made real for this emitter.
      messageTranslator: () => {
        const i18n = i18nService();
        if (!i18n) return undefined;
        return (key: string, locale: string, params?: Record<string, unknown>) =>
          i18n.t(key, locale, params);
      },
      // [#24863] The same service, for the approvals door's flow, step and
      // object labels in the reader's locale (`reader-locale-labels.ts`).
      // Without one, the door serves the labels as stored.
      i18nServiceSource: i18nService,
      // [#35418] A position's declared label, for the timeline note that names
      // an unheld position when the reader's pack holds no translation of it.
      // Resolved LAZILY for the reason the providers above are; absent, the
      // note names the position by its name.
      // [#43337] Read as `GET /meta/position/NAME` serves it, from the
      // `protocol` service: an installed package's position is there, and a
      // disabled one's is not. The metadata service holds what the booted
      // artifact shipped, and answers only where there is no `protocol`. A
      // read that refuses or fails leaves the name standing (its caller's
      // `catch`, `notePositionLabels`).
      positionLabelSource: async (positionName) => {
        const slot = <T>(name: string): T | undefined => {
          try { return ctx.getService<T>(name); } catch { return undefined; }
        };
        const protocol = slot<{ getMetaItem?(ref: { type: string; name: string }): Promise<{ item?: unknown } | undefined> }>('protocol');
        const metadata = slot<{ get?(type: string, name: string): Promise<unknown> }>('metadata');
        const item = typeof protocol?.getMetaItem === 'function'
          ? (await protocol.getMetaItem({ type: 'position', name: positionName }))?.item
          : await metadata?.get?.('position', positionName);
        const label = (item as { label?: unknown } | undefined)?.label;
        return typeof label === 'string' && label.trim() ? label : undefined;
      },
      // [ADR-0142 D6] The queue service a `queue` approver expands through.
      // Resolved LAZILY for the reason the providers above are: plugin-sharing
      // registers it and may start after this one. Absent, a queue approver
      // expands to nobody and the warning says why.
      ownershipQueues: () => {
        try {
          return ctx.getService<ApproverQueueSource>(OWNERSHIP_QUEUE_SERVICE);
        } catch {
          return undefined;
        }
      },
      // [ADR-0157 D5] The working-calendar service a `clock: 'working_time'`
      // escalation counts through. Resolved LAZILY for the reason the
      // providers above are: objectql registers it and may start after this
      // one. Absent, a working-time deadline is refused, never wall-clock.
      workCalendar: () => {
        try {
          return ctx.getService<IWorkCalendarService>(WORK_CALENDAR_SERVICE);
        } catch {
          return undefined;
        }
      },
    });

    // [#10749] Field-visibility authority for payload-snapshot redaction.
    // Resolved LAZILY on every read, for the same reason `tenancyPosture` is:
    // the security plugin may register after this one, and a resolver captured
    // at start would pin `undefined` for the life of the process — which here
    // means "never redact", i.e. the leak this seam closes, silently reopened
    // by load order. `getService` THROWS on an empty slot, so an absent
    // security plugin degrades to serving snapshots exactly as before. A
    // `security` service without `getReadableFields` counts as not installed:
    // the resolver answers `undefined` for it, as for an empty slot.
    const fieldVisibility = (): FieldVisibilitySource | undefined => {
      try {
        const sec = ctx.getService<FieldVisibilitySource>('security');
        return sec && typeof sec.getReadableFields === 'function' ? sec : undefined;
      } catch {
        return undefined;
      }
    };
    // Attached as the resolver itself, so the seam can tell "no security
    // service installed" (the snapshot is served whole, as the record is)
    // from "installed, with no answer for this reader" (the snapshot is
    // withheld) — an adapter that answers `undefined` for both would conflate
    // them. Attached whether or not a service is installed, so the seam's
    // per-reader askings that need no source (a notification recipient's
    // envelope, a search scope of one known object) are made as they were
    // when an adapter was attached here. [#20964] The masked-for-this-caller answer comes from the same
    // service: a service without `getQueryableFields` is read as "cannot
    // tell" and fails closed on (`resolveReadableSnapshotFields`). The generic
    // data door below is handed the same resolver.
    this.service.attachFieldVisibility(fieldVisibility);
    // [#23637] The same service's object-level read admission (`canReadObject`),
    // asked before a lookup target is read as the reader, so a target object
    // the reader may not read at all is skipped without a logged denial
    // (`ApprovalDisplay.admittedTargetObjects`). Resolved on every read, as
    // above; an absent service, or one without the member, leaves every
    // target to the caller-scoped read.
    // [#46496] Its `explain` also answers whether a caller may edit a request's
    // record, where the step lets those people take the request back; an absent
    // service opens that to nobody.
    this.service.attachObjectReadAdmission(() => {
      try {
        return ctx.getService<ObjectReadAdmission>('security');
      } catch {
        return undefined;
      }
    });

    // Record lock: block edits to a record while it has a pending request.
    // Record-delete cancel (#13568): void a record's pending requests when the
    // record itself is deleted — the other half of the lock's lifecycle, and
    // the reason `disableAutoHooks` now suppresses BOTH (a deployment that
    // wants no engine-level approval wiring wants neither half; leaving the
    // lock off and the cancel on would be a shape nobody asked for).
    // Delegation write-guard: a self-service OOO delegation may only name the
    // acting user as delegator, and someone else's may only be ended early
    // (#1322 follow-up). All bind under the same
    // package id, so unbindAllHooks clears them together.
    if (!this.options.disableAutoHooks) {
      try {
        unbindAllHooks(engine);
        unbindRecordLockProducer(engine);
        unbindRestoreJudge(engine);
        // [#23618] The refusal's title is narrowed by the writer's served fields,
        // through the same lazily-resolved authority the snapshot redaction reads.
        // …and it is worded in the writer's locale, with the object's label in
        // that locale, through the same lazily-read `i18n` service.
        bindApprovalLockHook(engine, ctx.logger, fieldVisibility, i18nService);
        // Ruling A on the record-page edit card: a locked master's detail rows
        // refuse insert / update / delete as well.
        bindDetailRowLockHook(engine, ctx.logger, i18nService);
        // [ADR-0162 D9] The data layer's one lock read asks this plugin which
        // records an approval holds, through the engine's internal producer
        // slot: bound beside the two locks it describes, cleared with them.
        bindRecordLockProducer(engine);
        bindRecordDeleteCancelHook(engine, this.service, ctx.logger);
        // [ADR-0148 D2 risk list] The recycle bin's restore asks this plugin
        // whether a row would come back reading the pending status of an
        // approval its delete cancelled, through the engine's internal judge
        // slot: bound beside the delete-cancel hook whose cancels it judges.
        bindRestoreJudge(engine);
        bindDelegationWriteGuard(engine, ctx.logger, i18nService);
        // [#10749] Generic-door snapshot redaction. Registered here so the
        // service door and the generic data door narrow together — see
        // `payload-redaction-middleware.ts` on why one door covered alone is
        // worse than none.
        bindSnapshotRedactionMiddleware(engine as any, fieldVisibility, ctx.logger);
        // [#21154] …and its query half: the redaction narrows only what a read
        // hands back, so a filter or a group key over the snapshot would select
        // on a value the reader is not served. See `payload-predicate-guard.ts`.
        bindSnapshotPredicateGuard(engine as any, fieldVisibility, ctx.logger);
      } catch (err: any) {
        ctx.logger.warn?.('[approvals] failed to bind approval hooks', { error: err?.message });
      }
    }

    // [ADR-0117 D6] The write that makes an organization's second company count
    // has its pending position steps looked up again, before the write answers.
    // Not behind `disableAutoHooks`, which is the record lock's switch: whom a
    // step waits on is the service's own.
    if (typeof engine.registerHook === 'function') {
      bindCompanyStructureHook(engine, positionStepSourceOf(this.service), ctx.logger);
    }

    // [#22559] The generic data door's read gate: a read of
    // `sys_approval_request` there returns only the requests this service's
    // own door would serve the caller — one visibility rule for both doors
    // (`request-read-gate.ts`). Bound whenever the service runs, NOT behind
    // `disableAutoHooks`: that switch is the record lock's (a caller driving
    // the manual API), and a read through the generic door needs the gate
    // whichever API wrote the row.
    // [#22589] …and its child tables, `sys_approval_action` (the decision log)
    // and `sys_approval_approver` (the approver index): a row there is served
    // only when its request is, by the same source.
    if (typeof (engine as any).registerMiddleware === 'function') {
      const visibility = requestVisibilitySourceOf(this.service);
      bindRequestReadGate(engine as any, visibility, ctx.logger);
      bindRequestChildReadGates(engine as any, visibility, ctx.logger);
      // [#27041] …and the flow and step labels in the reader's language, by
      // the approvals door's own lookup (`reader-locale-labels-middleware.ts`).
      // Bound beside the gate, not behind `disableAutoHooks`, for the gate's
      // reason: the approvals door localizes whenever the service runs.
      bindReaderLocaleLabelsMiddleware(engine as any, i18nService, ctx.logger);
      // [#37531] …and an action row's step label and system note, by the render
      // the approvals door's timeline is served by (`action-locale-middleware.ts`).
      const service = this.service;
      bindActionLocaleMiddleware(engine as any, i18nService, (rows, readContext) => service.localizeActionRows(rows, readContext), ctx.logger);
      // [#35723] …and the approval entries on a record's activity stream: one
      // `sys_activity` row per approval step, served only to a caller this
      // service would serve the request (`approval-activity-feed.ts`). The
      // gate and the producer bind together: an entry is never written where
      // its reads could not be narrowed.
      bindApprovalActivityReadGate(engine as any, visibility, ctx.logger);
      bindApprovalActivityFeed(engine as any, ctx.logger);
      // …each entry's line in the reader's language, by the same lookup, and
      // [#40399] a restore entry's fields narrowed to the reader by the same
      // lazily-resolved field-visibility source the snapshot redaction reads.
      bindApprovalActivityLocale(engine as any, i18nService, ctx.logger, fieldVisibility);
    } else {
      ctx.logger.warn(
        'ApprovalsServicePlugin: the ObjectQL engine has no middleware seam — reads of sys_approval_request, '
        + 'sys_approval_action and sys_approval_approver through the generic data door are NOT narrowed to the '
        + 'approval requests the caller may see. Grant no read on those objects to non-administrators on this stack, '
        + 'and withdraw the member baseline\'s read on sys_approval_request (member_default).',
      );
    }

    ctx.registerService('approvals', this.service);
    ctx.logger.info('ApprovalsServicePlugin: service registered');

    // Optional messaging service (ADR-0012): thread interactions (reassign /
    // remind / request-info / comment) notify users when present; without it
    // they degrade to audit-only.
    try {
      // `messaging` has no contract in the ledger, so this is the named local
      // surface the service itself already declares — not `any`. It omits
      // members on purpose; omitting one it USES would be a compile error at
      // the `attachMessaging` call, which is the whole point.
      const messaging = ctx.getService<ApprovalMessagingSurface>('messaging');
      if (messaging && typeof messaging.emit === 'function') {
        this.service.attachMessaging(messaging);
        // [#30509] The approval e-mail's text: title, body, and the link to
        // the request. A messaging service without the seam renders the
        // e-mail from the title and body alone.
        if (typeof messaging.registerBuiltinTemplates === 'function') {
          try {
            messaging.registerBuiltinTemplates(APPROVAL_EMAIL_TEMPLATES);
          } catch (err: any) {
            ctx.logger.warn('ApprovalsServicePlugin: the approval e-mail templates were NOT registered — approval e-mails carry the notice title and body with no link to the request', {
              error: err?.message ?? String(err),
            });
          }
        }
        // [#39641] Every topic the service sends, with its name and when it
        // fires, for the topic pickers (`approval-notification-topics.ts`).
        registerApprovalNotificationTopics(messaging, ctx.logger);
      }
    } catch { /* messaging not installed */ }

    // SLA escalation clock (ADR-0042): a plugin-internal job, deliberately
    // NOT a flow trigger (ADR-0041 §1). Interval sweep + one catch-up scan at
    // boot so a restart doesn't extend a breach by a scan period. Wired on
    // kernel:ready — the job service may start after this plugin. No `job`
    // service → SLA stays display-only.
    const wireEscalationClock = async () => {
      try {
        const jobs = ctx.getService<IJobService>('job');
        if (!jobs || typeof jobs.schedule !== 'function' || !this.service) return;
        const svc = this.service;
        const intervalMs = this.options.escalationScanIntervalMs ?? ESCALATION_SCAN_INTERVAL_MS;
        // Both sweeps ride this one clock: they walk the same `pending` set, and
        // the dead-run release (#3456) is reconciliation with the same "catch up
        // after a restart" requirement — a run killed BY the restart is exactly
        // the shape no in-band handler can clean up.
        // Genuinely independent — an escalation failure must not strand locked
        // records, and vice versa, so neither can short-circuit the other.
        const sweep = async () => {
          const results = await Promise.allSettled([
            svc.runEscalations(),
            svc.releaseDeadRunRequests(),
            // #4469 — the other half of the dead-run picture, and the one no
            // sweeper could see: a request already TERMINAL whose run is gone.
            // Read-only by design (it reports; it never rewrites a decision
            // that really happened), so it rides the same clock purely to make
            // the finding surface without an operator knowing to go looking.
            svc.inspectStrandedRequests(),
            // [ADR-0162 Execution item 8] The reconciler: judges every approval
            // whose mark no door cleared, and ends its hold. It takes the
            // place of the report above for the requests the check stamped.
            svc.reconcileMarkedApprovals(),
          ]);
          for (const r of results) {
            if (r.status === 'rejected') {
              ctx.logger.warn?.('[approvals] periodic sweep leg failed', {
                error: (r.reason as any)?.message ?? String(r.reason),
              });
            }
          }
        };
        await jobs.schedule(ESCALATION_JOB_NAME, { type: 'interval', intervalMs }, sweep);
        this.jobService = jobs;
        this.escalationJobScheduled = true;
        // [ADR-0162 Execution item 7] The sweeps run here, so an approval on an
        // object that declares `closedStates` may open on this host.
        svc.noteSweepClockScheduled();
        void sweep().catch((err: any) => {
          ctx.logger.warn?.('[approvals] boot sweep failed', { error: err?.message });
        });
        ctx.logger.info('ApprovalsServicePlugin: SLA escalation scan scheduled', { intervalMs });
      } catch { /* job service not installed */ }
    };
    // Actionable-link pages (ADR-0043): session-less confirm + redemption,
    // mounted straight on the host Hono app. GET only renders; the decision
    // happens exclusively on the POST (mail-gateway prefetch safe).
    const mountActionPages = async () => {
      try {
        // [#4251 B5] Canonical name FIRST. This read was `http-server`-only,
        // and `http-server` is the deprecated alias: the ledger records
        // `http.server` as canonical and as "the ONLY name present on all
        // provider paths" — `runtime.ts`'s `config.server` path registers no
        // alias at all. On that path this lookup threw, the catch below
        // swallowed it, and the ADR-0043 action pages silently never mounted,
        // so every approval e-mail link 404'd. Same latent alias-only miss
        // #4393 fixed in metadata/cloud-connection; per-name `try` because
        // `getService` THROWS on an empty slot, so `a() ?? b()` in one `try`
        // never reaches `b`.
        const readServer = (name: string): IHttpServer | undefined => {
          try { return ctx.getService<IHttpServer>(name); } catch { return undefined; }
        };
        const http = readServer('http.server') ?? readServer('http-server');
        const rawApp = http && typeof http.getRawApp === 'function' ? http.getRawApp() : null;
        if (!rawApp) ctx.logger.info('ApprovalsServicePlugin: no raw HTTP app on this kernel — the actionable-link pages are not mounted here; they are served through the HTTP dispatcher\'s /approvals/act domain, which calls the approvals service\'s handleActionPage');
        if (!rawApp || !this.service) return;
        const svc = this.service;
        const ACT_PATH = '/api/v1/approvals/act';
        const html = (c: any, body: string, status = 200) =>
          c.body(body, status, { 'Content-Type': 'text/html; charset=utf-8' });
        // [#34862] The inbox link under the Console's mount, as the service's
        // `handleActionPage` door builds it, so both doors answer one page.
        const consoleLink = this.consoleLink;
        const inboxHref = () => (consoleLink ? consoleLink(APPROVALS_INBOX_PATH) : APPROVALS_INBOX_PATH);
        rawApp.get(ACT_PATH, async (c: any) => {
          const token = String(c.req.query('token') ?? '');
          const peek = await svc.peekActionToken(token);
          if (!peek.ok) return html(c, renderResultPage(peek.reason, peek.request, inboxHref()), 200);
          return html(c, renderConfirmPage({
            request: peek.request, action: peek.action,
            approverName: await confirmPageApproverNameOf(svc)(peek.approverId),
            token, actPath: ACT_PATH,
          }));
        });
        rawApp.post(ACT_PATH, async (c: any) => {
          let token = '';
          let comment: unknown;
          try {
            const body = await c.req.parseBody();
            token = String(body?.token ?? '');
            comment = body?.comment;
          } catch { /* fall through to invalid */ }
          // [#35722] One page builder for both doors: a reject with no reason
          // is answered the confirm page again, as `handleActionPage` answers it.
          const out = await svc.redeemActionToken(token, { comment });
          const page = await actionRedemptionPage(out, {
            token, actPath: ACT_PATH, inboxHref: inboxHref(), approverName: confirmPageApproverNameOf(svc),
          });
          return html(c, page.html, page.status);
        });
        ctx.logger.info(`ApprovalsServicePlugin: actionable-link pages mounted at ${ACT_PATH}`);
      } catch { /* http server not installed */ }
    };

    // Pending-approver index backfill (issue #1745): rebuild the normalized
    // sys_approval_approver rows from the pending_approvers CSV so requests
    // written before the index existed (or drifted past a crashed sync) are
    // queryable. Idempotent; cost tracks the live pending queue.
    const backfillApproverIndex = async () => {
      try {
        const svc = this.service;
        if (!svc) return;
        const out = await svc.rebuildApproverIndex();
        if (out.inserted > 0 || out.deleted > 0) {
          ctx.logger.info('ApprovalsServicePlugin: approver index rebuilt', out);
        }
      } catch (err: any) {
        ctx.logger.warn?.('[approvals] approver index backfill failed', { error: err?.message });
      }
    };

    // Action-slot backfill (#21411): move the slot literals rows written
    // before `acted_as` existed still hold in `actor_id`, null the machine
    // sentinels earlier writers stored there (ADR-0118 D1), and give the votes
    // a pending request's tally still counts their `acted_as`. Every slot
    // reader reads `acted_as` with no fallback to `actor_id`, so this runs at
    // boot rather than waiting for an operator. Idempotent; see the module.
    //
    // `error`, not `warn`: a failed run leaves the system looking normal while
    // in-flight multi-approver tallies have lost the votes they already
    // counted and holders have lost sight of position-slot history.
    const slotEngine = engine as ApprovalEngine;
    const backfillSlots = async () => {
      try {
        const svc = this.service;
        const out = await backfillActionSlots(slotEngine, svc ? { labels: slotLabelSourceOf(svc) } : {});
        if (out.literalsMoved > 0 || out.sentinelsCleared > 0 || out.votesStamped > 0) {
          ctx.logger.info('ApprovalsServicePlugin: action slots backfilled', out);
        }
      } catch (err: any) {
        ctx.logger.error(
          '[approvals] action-slot backfill failed — approvals recorded before the slot column existed are '
          + 'missing from multi-approver tallies and from the already-acted visibility of the slot\'s holders, '
          + 'and stored machine actors still sit in the actor lookup where every join drops them, while '
          + 'everything else looks healthy. The repair is idempotent and runs at every boot: fix the cause '
          + 'below and restart.',
          err instanceof Error ? err : undefined,
          { error: err?.message ?? String(err) },
        );
      }
    };

    // Display-label backfill (#23889): fill the approval lists' display columns
    // on rows written before they existed, from stored data and by the live
    // writers' own rules, null-only and idempotent; see the module. After the
    // action-slot backfill, whose `acted_as` writes it labels if that pass could
    // not. `warn`: a failed run leaves list cells blank — visibly — and changes
    // no fact any decision, filter or index reads; the next boot retries.
    const backfillDisplayLabels = async () => {
      try {
        const svc = this.service;
        if (!svc) return;
        const out = await backfillApprovalDisplayLabels(slotEngine, slotLabelSourceOf(svc));
        if (out.requestsFilled > 0 || out.actionsFilled > 0) {
          ctx.logger.info('ApprovalsServicePlugin: approval display labels backfilled', out);
        }
      } catch (err: any) {
        ctx.logger.warn?.(
          '[approvals] display-label backfill failed — approval list cells for rows written before the label '
          + 'columns stay blank until a later boot fills them',
          { error: err?.message ?? String(err) },
        );
      }
    };

    // [ADR-0117 D6] The organizations that had several companies before this
    // version have their pending position steps looked up by company now, once.
    // After the index backfill, whose rows it rewrites, and awaited: until it
    // is done, people the record's company does not lead to can still read it.
    const lookUpPositionStepsByCompany = async () => {
      if (!this.service) return;
      try {
        const out = await positionStepSourceOf(this.service)();
        if (out.resolved > 0) {
          ctx.logger.info('ApprovalsServicePlugin: pending position steps looked up by company', out);
        }
      } catch (err: any) {
        ctx.logger.error(
          '[approvals] the pending steps of the organizations with several companies could not be looked up by company. '
          + 'Each keeps the approvers it opened with, from every company. The pass runs at every start: fix the cause '
          + 'below and restart.',
          err instanceof Error ? err : undefined,
          { error: err?.message ?? String(err) },
        );
      }
    };

    if (typeof (ctx as any).hook === 'function') {
      // [#46671] The clock's job row, and the passes over stored approvals, run
      // beside the rest of the boot: no other plugin's handler reads what they write.
      (ctx as any).hook('kernel:ready', async () => { void runBesideBoot(ctx, 'kernel:ready', 'approvals: escalation clock', wireEscalationClock); });
      (ctx as any).hook('kernel:ready', mountActionPages);
      // [#46223] The index reads the requests and the slots pass the actions; neither
      // needs the other's answer, so the boot waits for both at once.
      (ctx as any).hook('kernel:ready', async () => {
        void runBesideBoot(ctx, 'kernel:ready', 'approvals: stored approvals brought up to date', async () => {
          await Promise.all([backfillApproverIndex(), backfillSlots()]);
          await lookUpPositionStepsByCompany();
          await backfillDisplayLabels();
        });
      });
      // Flows are registered up to and during `kernel:ready`; one registered
      // later is told of when its approval step opens.
      (ctx as any).hook('kernel:bootstrapped', async () => { await this.service?.noticeRegisteredFlows(); });
      // [ADR-0150 D8 row R7] Open requests gain the package that holds their
      // flow, once the registry's bare-name holders are sealed
      // (`kernel:bootstrapped`): before that, a package of this boot could
      // still register and change who holds a name. The ambiguous set is
      // reported, never bound; never fails the boot. A kernel that dispatches
      // no boot-phase hook runs no pass. See `stored-process-package-backfill.ts`.
      (ctx as any).hook('kernel:bootstrapped', async () => {
        void runBesideBoot(ctx, 'kernel:bootstrapped', 'approvals: package of open requests', async () => {
          try {
            let ql: { registry?: { bareNameHoldersAreSealed?: boolean } } | undefined;
            let flows: Partial<FlowHolderSource> | undefined;
            try { ql = ctx.getService<typeof ql>('objectql'); } catch { ql = undefined; }
            try { flows = ctx.getService<Partial<FlowHolderSource>>('automation'); } catch { flows = undefined; }
            if (ql?.registry?.bareNameHoldersAreSealed !== true) return;
            if (!flows || typeof flows.flowHolder !== 'function') return;
            const report = await backfillProcessPackages(slotEngine as any, flows as FlowHolderSource);
            logProcessPackageBackfill(report, ctx.logger as any);
          } catch (err: any) {
            ctx.logger.warn?.(
              '[approvals] the sys_approval_request.process_package backfill did not finish: open requests that name no '
              + 'package keep naming none, each reads its flow through its run, and the next boot tries again.',
              { error: err?.message ?? String(err) },
            );
          }
        });
      });
    } else {
      await wireEscalationClock();
      await mountActionPages();
      await backfillApproverIndex();
      await backfillSlots();
      await lookUpPositionStepsByCompany();
      await backfillDisplayLabels();
    }

    // ADR-0019: contribute the `approval` node to the flow engine when one is
    // present. The node lets a flow suspend on an approval and resume on
    // decision; the service is wired to the same engine so `decide()` can
    // resume the suspended run.
    //
    // #4771 — the degradation must be LOUD (#4632). This used to be one
    // try/catch logging at `info`, and dev's default log level is `warn`: the
    // one line that says "every `approval` node in this deployment is dead"
    // was invisible in exactly the deployment where it is true, while the flow
    // registration was warning about `approval` in the deployments where it is
    // false. The catch is also narrowed to the service *lookup*, so a genuine
    // failure inside registerApprovalNode surfaces as itself instead of being
    // relabelled "no automation engine".
    let automation: ApprovalAutomationSurface | undefined;
    try {
      automation = ctx.getService<ApprovalAutomationSurface>('automation');
    } catch {
      automation = undefined; // no automation service registered in this stack
    }
    if (automation && typeof automation.registerNodeExecutor === 'function') {
      this.service.attachAutomation(automation);
      registerApprovalNode(automation, this.service, ctx.logger);
    } else {
      ctx.logger.warn(
        'ApprovalsServicePlugin: no automation engine — the `approval` flow node is NOT registered. '
        + 'Every ADR-0019 approval flow in this deployment fails at execution time with NO_EXECUTOR. '
        + 'Add @objectstack/service-automation to the stack to enable them.',
      );
    }
  }

  /**
   * The kernel's teardown hook (`Plugin.destroy?()`, core `types.ts`) — the
   * ONLY teardown entry point `ObjectKernel.performShutdown()` and
   * `LiteKernel.destroy()` invoke.
   *
   * [#10371] IT USED TO BE `stop()`, WHICH NOTHING CALLED. `Plugin` declares
   * `init()`, `start?()` and `destroy?()` and no `stop()`, so the kernel walked
   * past this plugin at shutdown: the SLA escalation job stayed scheduled and
   * this plugin's ObjectQL hooks stayed bound to an engine the kernel had
   * finished with. `start()` IS on the interface, so the pair read as symmetric
   * in review — that asymmetry is what let the same shape survive in six
   * packages at once.
   *
   * This member owns no timer of its own (the escalation clock belongs to
   * `service-job`), so it never cost a merge-queue eviction the way the
   * `plugin-reports` / `service-messaging` members did (#9371). The class is
   * the same one either way: a teardown the kernel does not reach.
   */
  async destroy(): Promise<void> {
    if (this.escalationJobScheduled) {
      // `DbJobAdapter.disarmHere`: a `cancel` switches the job off for the other servers too.
      const jobs: (IJobService & { disarmHere?(name: string): Promise<void> }) | undefined = this.jobService;
      try {
        await (jobs?.disarmHere?.(ESCALATION_JOB_NAME) ?? jobs?.cancel?.(ESCALATION_JOB_NAME));
      } catch { /* ignore */ }
      this.escalationJobScheduled = false;
      this.jobService = undefined;
    }
    if (this.engine) {
      try { unbindAllHooks(this.engine); } catch { /* ignore */ }
      try { unbindRecordLockProducer(this.engine); } catch { /* ignore */ }
      try { unbindRestoreJudge(this.engine); } catch { /* ignore */ }
    }
  }

  /**
   * Retained alias for {@link destroy}. Kept because it is public API of an
   * exported class, and removing it would break an embedder who learned to call
   * it directly precisely BECAUSE the kernel never did. The parameter is now
   * optional and ignored: `destroy()` takes no context, so teardown uses the
   * job service captured when the escalation clock was wired. Prefer kernel
   * shutdown; direct callers keep working unchanged.
   */
  async stop(_ctx?: PluginContext): Promise<void> {
    await this.destroy();
  }
}
