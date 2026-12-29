// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { publicOriginService, runBesideBoot, type Plugin, type PluginContext } from '@objectstack/core';
import { withDeploymentBaseUrl } from './deployment-base-url.js';
import type { IDataEngine, II18nService } from '@objectstack/spec/contracts';
import type {
  IEmailTransport,
  EmailAddress,
  IQueueService,
  QueueBackoffPolicy,
} from '@objectstack/spec/contracts';
import { SysEmail, SysEmailTemplate, SysIdentityEmail } from '@objectstack/platform-objects/audit';
import { backfillTemplatePackages, logTemplatePackageBackfill } from './stored-template-package-backfill.js';
import type { PackageScopedRegistry } from '@objectstack/objectql';
import {
  EmailService,
  LogTransport,
  EMAIL_SEND_QUEUE,
  isSendableAddress,
  type EmailPersistence,
  type EmailQueueDelivery,
  type TemplateLoader,
} from './email-service.js';
import { BUILTIN_EMAIL_TEMPLATES_PACKAGE_ID, createRegistryEmailTemplateLoader } from './template-loader.js';
import {
  makeTransport,
  SmtpTransport,
  smtpOptionsFromMailSettings,
  isEmailTransportProvider,
  unsupportedProviderFix,
  type EmailTransportProvider,
  type MakeTransportOptions,
  type SmtpConnectPolicy,
  type SmtpTransportOptions,
} from './transports/index.js';
import { BUILTIN_AUTH_TEMPLATES } from './templates/auth-templates.js';
import type {
  SettingsChangeHandler,
  SettingsUnsubscribe,
} from '@objectstack/spec/system';
import { bindEmailTemplateDoor, unbindEmailTemplateDoor } from './email-template-door.js';
import { sweepStrandedOutbox, type OutboxSweepResult } from './outbox-sweep.js';
import { readInternalHeadersJson } from './internal-header-readback.js';
import {
  describeLiveMailTransport,
  mailDeliveryCopy,
  type LiveMailTransportOrigin,
  type LiveMailTransportStatus,
} from './live-transport-status.js';
import { mailTestCopy, mailTestProviderFix, type MailTestCopy } from './mail-test-copy.js';
import {
  EMAIL_LOG_OBJECTS,
  TENANT_EMAIL_OBJECT,
  emailLogObjectOfJob,
  isEmailLogObject,
} from './email-log-objects.js';
import { installOutboxSenderBound } from './outbox-sender-bound.js';
import {
  EMAIL_ATTACHMENT_RECLAIM_QUEUE,
  EMAIL_ATTACHMENT_RECLAIM_GRACE_MS,
  type EmailAttachmentReclaimPayload,
  type EmailAttachmentStore,
} from './attachment-storage.js';
import {
  reclaimAttachmentContent,
  type AttachmentReclaimEngine,
} from './attachment-reclaim.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * Plugin configuration.
 */
export interface EmailServicePluginOptions {
  /**
   * Pluggable delivery transport. When omitted the plugin builds one
   * from `provider`/`apiKey`; if both omitted, falls back to
   * `LogTransport` (no real send).
   */
  transport?: IEmailTransport;
  /** Provider tag — `'log' | 'resend' | 'postmark' | 'smtp'`. Default `'log'`. */
  provider?: EmailTransportProvider;
  /** API key for resend/postmark. */
  apiKey?: string;
  /**
   * Provider-specific extra options — Postmark `messageStream`, or the
   * SMTP connection for `provider: 'smtp'` (`host` / `port` / `secure` /
   * `user` / `password`, see `SmtpTransportOptions`). A `smtp` provider
   * with no `host` THROWS at init: a boot that cannot deliver must fail
   * loudly rather than degrade to a LogTransport that reports success.
   */
  providerOptions?: Record<string, unknown>;
  /**
   * Where every SMTP transport this plugin builds may connect: the one built
   * at boot, the one built from saved `mail` settings and the one a `mail/test`
   * press builds. Applied last, after any `transportOptions`. Absent: SMTP
   * connects as it does without it. See {@link SmtpConnectPolicy}.
   */
  smtpConnect?: SmtpConnectPolicy;
  /** Default `From` address applied when `input.from` is omitted. */
  defaultFrom?: EmailAddress;
  /** Persist each attempt to sys_email. Default true when ObjectQL engine present. */
  persist?: boolean;
  /** Retry attempts on transport throw. Default 0. */
  retries?: number;
  /** Default template render context (merged into every sendTemplate call). */
  defaultTemplateContext?: Record<string, unknown>;
  /**
   * Deliver through the durable `queue` service instead of inline (#5160).
   * Default false — inline delivery, unchanged.
   *
   * When `true`, `send()` persists the `sys_email` row, publishes an
   * `email.send.async` job referencing it, and returns `status: 'queued'`
   * straight away; a worker delivers the row and finalizes it in place, and
   * `retries` becomes the queue's attempt budget (`retries + 1` attempts,
   * exponentially backed off, then DLQ) instead of an in-process loop.
   *
   * Declaring it `true` here — the constructor / `OS_EMAIL_QUEUE_ENABLED`
   * channel — is a DEPLOYMENT declaration, so a boot that cannot honour it
   * fails rather than starting half-configured (#5132 precedent). The
   * settings-page toggle is the opposite trade: it degrades to inline
   * delivery and says so, because one save must not stop the mail.
   */
  queueDelivery?: boolean;
}

/**
 * Backoff applied to queued deliveries: 1s, 2s, 4s … capped at 5 minutes.
 *
 * Deliberately unlike the inline loop's 2s ceiling — an SMTP host that just
 * rejected a connection is rarely ready 2s later, and the whole point of
 * moving the retry into `sys_job_queue` is that waiting minutes costs nothing
 * (no process is held open across it).
 */
const QUEUE_DELIVERY_BACKOFF: QueueBackoffPolicy = {
  type: 'exponential',
  delayMs: 1000,
  maxDelayMs: 5 * 60_000,
};

/**
 * The `settings` slot as THIS plugin consumes it.
 *
 * [#4251 B5] `service-settings` registers its `SettingsService` here and the
 * slot carries no `packages/spec` contract, so the four members this plugin
 * calls are declared structurally — plugin-email must not take a runtime
 * dependency on service-settings, which is optional. Same shape and reasoning
 * as plugin-auth's and rest's `SettingsReadSurface`; each consumer names the
 * slice it uses, so omitting a member it calls is a compile error rather than
 * silence. The change-bus types are the SPEC's, not re-declared here.
 */
interface MailSettingsSurface {
  /**
   * Capability probe only — never called. Its presence is what the call site
   * reads as "this settings service can serve a live client", so it is typed
   * as a member of unknown shape rather than given a fictional signature.
   */
  createClient?: unknown;
  /** Resolve the whole `mail` namespace as `key → { value, source }`. */
  getNamespace(
    namespace: string,
    ctx?: Record<string, unknown>,
  ): Promise<{ values: Record<string, { value?: unknown; source?: string } | undefined> }>;
  /** Rebuild the transport when the namespace changes. Optional: no change bus → the boot read stands. */
  subscribe?(namespace: string | undefined, handler: SettingsChangeHandler): SettingsUnsubscribe;
  /**
   * The namespaces this service offers. Read once, to bind `branding` only
   * where it is offered: a walled posture withholds it. Optional: a service
   * with no listing binds no branding.
   */
  listManifests?(): ReadonlyArray<{ namespace?: unknown } | undefined>;
  /** Override service-settings' validate-only `mail/test` fallback with a real send. */
  registerAction?(
    namespace: string,
    action: string,
    handler: (input: {
      values?: Record<string, unknown>;
      /** The request body the action was invoked with — the console posts its unsaved form edits here. */
      payload?: Record<string, unknown>;
      /** The caller's settings context; `userId` is the signed-in admin who pressed the button. */
      ctx?: { userId?: string };
      /** The caller's display language, which the answer is written in. Absent: English. */
      locale?: string;
    }) => Promise<unknown>,
  ): void;
  /**
   * State the live transport at the top of Setup → Notifications → Email Channel
   * (service-settings' `registerLiveStatus`).
   */
  registerLiveStatus?(
    namespace: string,
    provider: (input?: {
      /** The caller's display language, which the statement is written in. Absent: English. */
      locale?: string;
    }) => Promise<LiveMailTransportStatus | undefined>,
  ): void;
}

/** The identity object a `mail/test` press reads the caller's own address from. */
const ACCOUNT_OBJECT = 'sys_user';

/**
 * Who a `mail/test` press sends to: the `to` the request names, else the
 * signed-in admin's own account address.
 *
 * The served form has no recipient input — a settings manifest cannot declare
 * a value an action posts without storing it — so the console's request
 * carries no `to`. This used to fall back to `from_email`, the SENDER address
 * (usually a no-reply mailbox nobody reads), so "Sent test email to no-reply@…"
 * reported a delivery the operator could not observe, and with From empty the
 * button refused by asking for a "to" field the page does not have. The person
 * who pressed the button is the one recipient who can confirm the delivery,
 * and a signed-in admin has an account address.
 *
 * The read is pinned to the CALLER's own row — `where.id` is the request's
 * own `userId`, never a value the body names — and projects `email` alone. It
 * runs as the system because resolving who the caller is must not depend on
 * the caller holding read permission on the identity table (the reason the
 * shared authz resolver's own `sys_user` read gives); the one value it yields
 * reaches the caller in the result message, and it is their own address, so
 * nothing the caller could not already read is disclosed.
 *
 * Every refusal says that nothing was sent and what to do. A read that
 * fails is reported as a failed read, never as "you have no address".
 *
 * Every refusal is admin copy the settings page shows: it names what the admin
 * does (press Send test email signed in as an admin whose account has an email
 * address), never a request field or an endpoint. The `to` override is for API
 * callers — a non-empty string `to` in the `mail/test` request body wins over
 * the account address and skips the account read — and is documented here,
 * not in the refusal. Each refusal is written in the caller's display language
 * (`copy`, `mail-test-copy.ts`).
 */
async function resolveMailTestRecipient(
  payload: unknown,
  userId: unknown,
  engine: IDataEngine,
  copy: MailTestCopy,
): Promise<{ to: string } | { refusal: string }> {
  const named = payload && typeof payload === 'object' ? (payload as { to?: unknown }).to : undefined;
  if (typeof named === 'string' && named.trim() !== '') return { to: named.trim() };
  if (typeof userId !== 'string' || userId === '') {
    return { refusal: copy.noRecipient };
  }
  let row: Record<string, unknown> | null;
  try {
    row = await engine.findOne(
      ACCOUNT_OBJECT,
      { where: { id: userId }, fields: ['email'] },
      { context: { isSystem: true } },
    );
  } catch (err: any) {
    return { refusal: copy.recipientUnreadable(err?.message ?? String(err)) };
  }
  const email = row?.email;
  if (typeof email !== 'string' || email.trim() === '') {
    return { refusal: copy.recipientNoAddress };
  }
  return { to: email.trim() };
}

/**
 * Resolve a queue service that can actually carry a durable email job, or
 * `undefined`.
 *
 * The presence of a service named `queue` is NOT the question. `ObjectKernel`
 * pre-injects an in-memory fallback for `queue` on every boot that lacks a
 * queue plugin (`createMemoryQueue`), and that fallback delivers synchronously,
 * un-awaited, with no durability, no retry and no DLQ. Publishing to it would
 * let `send()` answer `queued` for a message nothing can ever retry — the
 * declared-but-not-delivered gap #5087 closed for transports, re-opened one
 * layer over. It labels itself for exactly this purpose
 * (`__serviceInfo.status === 'degraded'`, ADR-0076 D12), so read the label.
 */
/**
 * Resolve the `storage` capability that can hold out-of-row attachment
 * content (#5172), or `undefined`. (`storage` is the canonical slot since
 * #9683; `file-storage` is its deprecated v17 alias — service-storage
 * registers the same instance under both names.)
 *
 * Typed at the lookup — `EmailAttachmentStore`, declared in this package —
 * rather than erased to `any` (#4127/#4251, the #5210 shape): the three calls
 * this makes are `upload` / `download` / `delete`, and every one of them fails
 * *invisibly* if the slot's shape changes under us. An upload that throws
 * `x.upload is not a function` inside the offload's own `try` looks exactly
 * like "the operator has no storage", so mail would quietly stop being durable
 * with a log line blaming the deployment.
 *
 * Unlike `queue`, the kernel injects no in-memory fallback for `storage`,
 * so absence is a plain throw from `getService` and there is no `degraded`
 * label to read. The structural probe is still real: `SwappableStorageService`
 * forwards to whatever adapter the `storage` settings namespace names.
 */
export function resolveAttachmentStore(
  getService: (name: string) => unknown,
): EmailAttachmentStore | undefined {
  let storage: unknown;
  try { storage = getService('storage'); } catch { return undefined; }
  const candidate = storage as Partial<EmailAttachmentStore> | undefined;
  if (
    !candidate
    || typeof candidate.upload !== 'function'
    || typeof candidate.download !== 'function'
    || typeof candidate.delete !== 'function'
  ) {
    return undefined;
  }
  return candidate as EmailAttachmentStore;
}

export function resolveDurableQueue(getService: (name: string) => unknown): IQueueService | undefined {
  let queue: any;
  try { queue = getService('queue'); } catch { return undefined; }
  if (!queue || typeof queue.publish !== 'function' || typeof queue.subscribe !== 'function') {
    return undefined;
  }
  if (queue.__serviceInfo?.status === 'degraded') return undefined;
  return queue as IQueueService;
}

/** How the settings page and the deployment channel name the same address. */
const DEFAULT_FROM_FIX =
  'Fix: set a sender with a dotted domain — OS_EMAIL_FROM="Name <no-reply@example.com>" or '
  + 'config.email.defaultFrom (Setup → Notifications → Email Channel → From email on the settings '
  + 'channel). '
  + 'Bare hostnames such as "noreply@localhost" are not deliverable addresses.';

/**
 * Refuse a **declared** default sender no message could ever be sent from
 * (#14318).
 *
 * This is the constructor / CLI channel, so it THROWS, exactly as an
 * unbuildable transport does in {@link EmailServicePlugin.resolveTransport}: a
 * deployment that names a sender is declaring one, and a boot that cannot
 * honour the declaration must fail loudly rather than start half-configured.
 * The alternative was measured — `OS_EMAIL_FROM="ObjectOS Local
 * <noreply@localhost>"` booted clean, and the address was first judged inside
 * `normalizeMessage` on the first real send, which for a fresh deployment is
 * the first user's sign-up: better-auth ran that send through
 * `runInBackgroundOrAwait`, logged the throw and swallowed it, so the account
 * was created, the UI reported "verification email sent", and nothing had
 * been.
 *
 * `undefined` is NOT rejected: a service with no default sender is a
 * complete, working configuration for callers that always pass `input.from`,
 * and `normalizeMessage` already refuses a send that has neither.
 *
 * The settings channel takes the opposite trade — see
 * {@link EmailServicePlugin.applyMailSettings}: one bad save must not stop a
 * running server, so there the value is refused, the previous sender kept,
 * and the consequence stated at `error`.
 */
function assertSendableDefaultFrom(from: EmailAddress | undefined): void {
  if (from === undefined || isSendableAddress(from)) return;
  const shown = typeof from === 'string' ? from : (from?.address ?? '');
  throw new Error(
    `EmailServicePlugin: the configured default sender '${String(shown) || '(empty)'}' is not a valid email `
    + 'address, so EVERY message this deployment sends would be rejected before it reached the transport — '
    + 'including the sign-up verification mail, which is discarded in a background task and would leave users '
    + `told their mail was sent. ${DEFAULT_FROM_FIX}`,
  );
}

/**
 * The data engine this plugin persists through and reads templates beside:
 * `objectql`, else `data`, else `null`. Read, never recorded — a `null` here
 * is not a verdict (see {@link EmailServicePlugin.init}).
 */
function resolveDataEngine(ctx: PluginContext): IDataEngine | null {
  try { return ctx.getService<IDataEngine>('objectql') ?? null; }
  catch {
    try { return ctx.getService<IDataEngine>('data') ?? null; } catch { return null; }
  }
}

/** Two sweeps' counts as one: every count added, `truncated` when either was. */
function sumSweepResults(a: OutboxSweepResult, b: OutboxSweepResult): OutboxSweepResult {
  return {
    scanned: a.scanned + b.scanned,
    requeued: a.requeued + b.requeued,
    sent: a.sent + b.sent,
    logged: a.logged + b.logged,
    failed: a.failed + b.failed,
    skipped: a.skipped + b.skipped,
    truncated: a.truncated || b.truncated,
  };
}

/**
 * EmailServicePlugin — registers the `email` service.
 *
 * Lifecycle:
 *   - `init`: register sys_email + sys_email_template and the built-in auth
 *     templates (code-declared `email_template` items) via manifest;
 *     build transport (config → provider+apiKey → LogTransport fallback);
 *     wire ObjectQL-backed sys_email persistence + the registry
 *     TemplateLoader; register the EmailService so dependents can resolve it.
 *   - `start` (kernel:ready): bind the `mail` settings namespace, the
 *     delivery mode, the outbox drain, the queue subscribers and the boot
 *     sweep, and close the `sys_email_template` organization door.
 */
export class EmailServicePlugin implements Plugin {
  name = 'com.objectstack.service.email';
  /**
   * Services init() registers on every path (ADR-0116, #4131) — lets the
   * kernel name this plugin when a consumer requires one before it inits.
   */
  providesServices = ['email'];
  version = '1.0.0';
  type = 'standard' as const;
  dependencies = ['com.objectstack.engine.objectql'];
  /**
   * Order-if-present on the settings service (ADR-0116, #10250).
   *
   * `start()` registers a `kernel:ready` hook that reads the `mail` namespace
   * (SMTP host/port, provider, from-address). `SettingsServicePlugin` binds its
   * data engine from ITS `kernel:ready` hook, registered in ITS `start()` — so
   * whichever of the two plugins starts first registers the earlier hook, and
   * the earlier hook runs first. Start order is the topological order over this
   * declaration (`resolvePluginOrder`, used for BOTH phases in
   * `ObjectKernel.bootstrap`), so declaring the edge is what puts the bind
   * ahead of the read.
   *
   * Without it the ordering was incidental: `serve` happens to append the
   * always-on slate with `settings` ahead of `email`, but an app that declares
   * `requires: ['email']` gets email FIRST (declared tokens are prepended, the
   * slate only appended), and cloud's objectos-runtime mounts from its own
   * wiring. In that window `getNamespace('mail')` reads the in-memory fallback
   * and answers with the manifest DEFAULTS while the operator's saved SMTP row
   * sits unread in `sys_setting` — silently, on a transport that then delivers
   * nowhere.
   *
   * SOFT, not hard: a kernel with no settings service must still boot this
   * plugin (the transport is buildable from env/options alone). ADR-0049 —
   * declared is enforced: `serve-settings-ordering.pin.test.ts` boots a kernel
   * with the readers registered BEFORE settings and proves the order moves.
   */
  optionalDependencies = ['com.objectstack.service.settings'];

  private readonly options: EmailServicePluginOptions;
  private service?: EmailService;
  /** The engine {@link wireEngine} installed persistence + the template loader over, and what it built. */
  private engineWiring?: { engine: IDataEngine; persistence: EmailPersistence | undefined };
  /** Engine carrying the closed `sys_email_template` door — unbound in destroy(). */
  private boundEngine?: IDataEngine;
  /** SMTP transport currently in use, if any — closed in dispose(). */
  private liveSmtp?: SmtpTransport;
  /**
   * Where the transport this plugin last installed came from: the boot
   * (`environment`: these options, so the stack's `email` block, `OS_EMAIL_*`
   * or a host `transport`) or the `mail` namespace (`settings`). Kept with the
   * transport it describes, so a transport installed by anything else reads as
   * not stated ({@link liveTransportOrigin}).
   */
  private installedTransport?: { transport: IEmailTransport; origin: LiveMailTransportOrigin };
  /**
   * The `mail` settings page's override of `options.queueDelivery`.
   * `undefined` means no operator has touched the toggle (the manifest
   * default still resolves it), so the constructor declaration stands —
   * the same "is this value SELECTED or merely defaulted?" reading
   * `applyMailSettings` already applies to `provider`.
   */
  private queueDeliveryFromSettings?: boolean;
  /**
   * The product name an administrator SET in
   * Setup → Company Settings → Branding (`branding.workspace_name`), bound on `kernel:ready` where the settings
   * service offers that namespace. `undefined` ⇒ none is set, and the
   * deployment's own name applies ({@link senderBrandName}).
   */
  private brandingProductName?: string;
  /**
   * The default sender as DECLARED — the constructor's `defaultFrom`, then the
   * `mail` settings' From email with the From name somebody set, if any —
   * before {@link applyDefaultSender} names it. Kept apart from the live
   * sender so a later Branding save can rename a sender that has no name of
   * its own, and never one that has.
   */
  private declaredSender?: EmailAddress;
  /**
   * Settles when the boot outbox sweep (#5161) has finished — with its counts,
   * or `undefined` when the sweep itself failed (already reported at `error`).
   *
   * Boot does NOT await it, so this is how anything that needs determinism
   * (tests, an operator script) observes the sweep instead of guessing.
   */
  outboxSweepSettled?: Promise<OutboxSweepResult | undefined>;

  constructor(options: EmailServicePluginOptions = {}) {
    this.options = options;
  }

  /**
   * The product name a sender with no display name of its own goes out under:
   * the product name an administrator set (in Setup → Company Settings → Branding),
   * when there is one, else the
   * deployment's name (`defaultTemplateContext.appName`, which `os serve`
   * resolves from `OS_APP_NAME` > `config.email.appName` > … > top-level
   * `config.appName`), else `'ObjectStack'`. It is the chain the auth mails'
   * `{{appName}}` reads (plugin-auth binds the same `workspace_name` over the
   * same deployment name), so the sender and the subject name one product.
   * A From name somebody set always wins over it ({@link namedSender}).
   */
  private senderBrandName(): string {
    const deployment = this.options.defaultTemplateContext?.appName;
    return this.brandingProductName
      ?? (typeof deployment === 'string' && deployment.trim() ? deployment.trim() : undefined)
      ?? 'ObjectStack';
  }

  /**
   * `sender` as it goes out: a sender with a display name of its own keeps it;
   * one without — a bare address, or `{ address }` alone — takes
   * {@link senderBrandName}, so mail an administrator configured with an
   * address alone does not reach the recipient unbranded.
   */
  private namedSender(sender: EmailAddress | undefined): EmailAddress | undefined {
    if (!sender) return sender;
    // The string form is a bare address: it carries no display name.
    const declared = typeof sender === 'string' ? { address: sender } : sender;
    if (declared.name?.trim()) return sender;
    return { ...declared, name: this.senderBrandName() };
  }

  /**
   * Install the declared sender, named ({@link namedSender}), as the live
   * service's default `from` — after a `mail` save changes the declaration and
   * after a Branding save changes the name. A sender a caller passes as
   * `input.from` is the caller's and is never renamed.
   */
  private applyDefaultSender(): void {
    this.service?.setDefaultFrom(this.namedSender(this.declaredSender));
  }

  /**
   * The display name a `mail/test` send carries: the form's From name when it
   * has one, else the product name real mail without one goes out under — so
   * the test mail shows what the recipients will see.
   */
  private testSenderName(merged: Record<string, unknown>): string {
    const typed = typeof merged.from_name === 'string' ? merged.from_name.trim() : '';
    return typed || this.senderBrandName();
  }

  /**
   * Where the LIVE transport came from, for the page's `live.provider`:
   * the origin recorded when this plugin installed it, and `undefined` when
   * the live transport is not the one it installed (a caller swapped it
   * through `EmailService.setTransport`), since its origin is then unknown,
   * or when a save could not replace it ({@link keepPreviousTransport}). A
   * live LogTransport reads `none` whatever its origin: nothing delivers.
   */
  private liveTransportOrigin(): LiveMailTransportOrigin | undefined {
    const installed = this.installedTransport;
    if (!installed || !this.service) return undefined;
    return this.service.options.transport === installed.transport ? installed.origin : undefined;
  }

  /**
   * A settings apply that could not build what the `mail` namespace now
   * resolves keeps the previous transport. One the boot installed is still
   * `environment`; one an earlier save built is no longer what the namespace
   * resolves, so `settings` would be stale and its origin is dropped: the
   * page then states no provider until a save builds one again.
   */
  private keepPreviousTransport(): void {
    if (this.installedTransport?.origin === 'settings') this.installedTransport = undefined;
  }

  /**
   * Materialise the constructor-configured transport.
   *
   * Deliberately propagates `makeTransport`'s throw (missing SMTP host,
   * missing API key): on the construction path — `os serve`, an explicit
   * `new EmailServicePlugin({ provider: 'smtp' })` — a provider that cannot
   * be built must fail the boot. Falling back to a LogTransport here would
   * hand the operator a server that reports every send as successful and
   * delivers nothing (#5087).
   */
  private resolveTransport(ctx: PluginContext): IEmailTransport {
    if (this.options.transport) return this.options.transport;
    const provider = this.options.provider ?? 'log';
    if (provider === 'log') return new LogTransport(ctx.logger);
    const transport = this.buildTransport({
      provider,
      apiKey: this.options.apiKey,
      options: this.options.providerOptions,
      logger: ctx.logger,
    });
    if (transport instanceof SmtpTransport) this.liveSmtp = transport;
    return transport;
  }

  /**
   * Every provider transport this plugin builds goes through here or
   * {@link buildSmtpTransport}, so the host's `smtpConnect` reaches each SMTP
   * one.
   */
  private buildTransport(input: Omit<MakeTransportOptions, 'smtpConnect'>): IEmailTransport {
    const { smtpConnect } = this.options;
    return makeTransport({ ...input, ...(smtpConnect !== undefined ? { smtpConnect } : {}) });
  }

  /** An SMTP transport from `mail` settings, carrying the host's `smtpConnect`. */
  private buildSmtpTransport(smtp: SmtpTransportOptions, logger: PluginContext['logger']): SmtpTransport {
    const { smtpConnect } = this.options;
    return new SmtpTransport({ ...smtp, logger, ...(smtpConnect !== undefined ? { connect: smtpConnect } : {}) });
  }

  async init(ctx: PluginContext): Promise<void> {
    // The declared sender has to be sendable, and this is where that is
    // knowable — before a single message depends on it (#14318).
    assertSendableDefaultFrom(this.options.defaultFrom);

    // Register sys_email + sys_email_template via manifest service, and the
    // built-in auth templates as code-declared `email_template` items of this
    // package (ADR-0131 D6/D10): the registry loader resolves them like any
    // app's declaration, an app declaring the same `(name, locale)` wins over
    // them, and a Studio save overrides them at environment level.
    ctx.getService<{ register(m: any): void }>('manifest').register({
      id: BUILTIN_EMAIL_TEMPLATES_PACKAGE_ID,
      name: 'Email Service',
      version: '1.0.0',
      type: 'plugin',
      scope: 'system',
      defaultDatasource: 'cloud',
      namespace: 'sys',
      // `sys_identity_email` is `sys_email`'s deployment-level sibling for mail
      // about a person (ADR-0131 D7, ruling of record 6257510973, Q2 A).
      objects: [SysEmail, SysIdentityEmail, SysEmailTemplate],
      emailTemplates: BUILTIN_AUTH_TEMPLATES,
    });

    const transport = this.resolveTransport(ctx);
    if (!this.options.transport && (this.options.provider ?? 'log') === 'log') {
      ctx.logger.info(
        'EmailServicePlugin: no transport configured — using LogTransport (mail will NOT be sent)',
      );
    } else {
      ctx.logger.info(
        `EmailServicePlugin: using '${this.options.provider ?? 'log'}' provider`,
      );
    }

    this.installedTransport = { transport, origin: 'environment' };
    this.service = new EmailService({
      transport,
      defaultFrom: this.namedSender(this.options.defaultFrom),
      retries: this.options.retries,
      // `{{baseUrl}}` is the deployment's public origin, read at each send.
      defaultTemplateContext: withDeploymentBaseUrl(this.options.defaultTemplateContext, publicOriginService(ctx)),
      logger: ctx.logger,
    });
    this.declaredSender = this.options.defaultFrom;

    // [#28880] The stack's declared fallback locale joins a named-locale
    // template ladder (after the recipient's own tag, before en-US). Read
    // from the i18n service at each send, so one registered after this
    // plugin is seen; a host with no i18n service declares none.
    this.service.setTemplateFallbackLocale(() => {
      let i18n: II18nService | undefined;
      try { i18n = ctx.getService<II18nService>('i18n'); } catch { return undefined; }
      return i18n?.getFallbackLocale?.();
    });

    // A template's `option` holes read the served objects and the i18n
    // service, resolved at each send (resolve where it is used): an engine or
    // an i18n service registered after this plugin is seen, and a host with
    // no data engine builds no table, so such a hole is refused at render.
    this.service.setOptionLabelSources(() => {
      const engine = resolveDataEngine(ctx) as { getObject?: (name: string) => unknown; registry?: unknown } | null;
      if (!engine || typeof engine.getObject !== 'function') return undefined;
      let i18n: II18nService | undefined;
      try { i18n = ctx.getService<II18nService>('i18n'); } catch { i18n = undefined; }
      return { getObject: (name) => engine.getObject!(name), registry: engine.registry, ...(i18n ? { i18n } : {}) };
    });

    // [#23946] Persistence + the template loader are wired HERE, before the
    // service is handed out, and not at this plugin's `kernel:ready`. A
    // plugin that STARTS before this one runs its own `kernel:ready` hooks
    // first, and those can send mail: plugin-auth's dev admin seed signs its
    // account up from one, and with verification armed better-auth awaits
    // `sendVerificationEmail` → `sendTemplate` inside that hook. Wired at
    // `kernel:ready`, that send met a service with no loader and threw
    // `TEMPLATE_NOT_FOUND` into better-auth's background-task log, with no
    // `sys_email` row. Holding the send until `kernel:ready` cannot work: the
    // kernel runs `kernel:ready` handlers one after another, so this plugin's
    // handler waits behind the very hook that is waiting on the send.
    //
    // Everything the two read is already there: ObjectQL is this plugin's
    // hard dependency and registers `objectql` in its own `init`, the
    // engine's registry is fixed at construction, and the loader resolves
    // `protocol` at every load. An engine registered only later is wired at
    // `kernel:ready` instead, so absence here records nothing.
    const engine = resolveDataEngine(ctx);
    if (engine) this.wireEngine(ctx, engine);

    ctx.registerService('email', this.service);
    ctx.logger.info('EmailServicePlugin: email service registered');
  }

  /**
   * Install ObjectQL-backed `sys_email` persistence and the registry
   * {@link TemplateLoader} on the service, once per engine. Returns the
   * persistence it installed (`undefined` under `persist: false`).
   */
  private wireEngine(ctx: PluginContext, engine: IDataEngine): EmailPersistence | undefined {
    if (!this.service) return undefined;
    if (this.engineWiring?.engine === engine) return this.engineWiring.persistence;

    const persistence: EmailPersistence | undefined = this.options.persist === false
      ? undefined
      : {
        // `object` is the log the service chose for the row; absent (an
        // older caller) is the tenant log, as before the sibling existed.
        async insert(row, object = TENANT_EMAIL_OBJECT) {
          const created = await (engine as any).insert(object, row, {
            context: SYSTEM_CTX,
          });
          // The engine's OWN answer is forwarded, not laundered into
          // `row.id`. ObjectQL honours the id it is handed, so this confirms
          // `row.id` — and on the day some driver re-keys the row instead,
          // `EmailPersistence`'s insert contract (#5523) says so loudly here
          // rather than letting the outbox drain hook double-send the
          // message. `created` without a usable id means the engine reported
          // no identity at all, which is not a disagreement: confirm the row
          // we asked for.
          return created?.id ? { id: String(created.id) } : { id: String(row.id) };
        },
        async update(id, patch, object = TENANT_EMAIL_OBJECT) {
          await (engine as any).update(object, { id, ...patch }, {
            context: SYSTEM_CTX,
          });
        },
        // [#8149] The privileged readback for the `internal: true`
        // `headers_json` column. Taken off the RAW engine on purpose: the
        // dereference is a separately-named privileged verb (#8118)
        // precisely so it cannot be reached from a query string, and the
        // delivery paths above re-read rows through `find`, which omits the
        // column for every caller including `SYSTEM_CTX`. Inert — and never
        // calls the accessor — when the column is not flagged.
        async readHeadersJson(rowIds, object = TENANT_EMAIL_OBJECT) {
          return readInternalHeadersJson(engine as any, rowIds, object);
        },
      };

    // [ADR-0131 D6/D10] Templates resolve from the registry: the protocol's
    // layered `email_template` list (environment over code) when a metadata
    // door is mounted, the ObjectQL registry otherwise. Both are looked up
    // at each load — resolve where it is used — so a Studio save is live on
    // the next send, with no row, no projector and no restart.
    const registry = (engine as { registry?: unknown }).registry;
    const templateLoader: TemplateLoader = createRegistryEmailTemplateLoader(() => {
      let protocol: unknown;
      try { protocol = ctx.getService('protocol'); } catch { /* no metadata door on this host */ }
      return { protocol, registry } as never;
    });

    // Mutate the existing service instance so consumers that already
    // captured a reference (e.g. AuthManager) see the upgrade.
    if (persistence) this.service.setPersistence(persistence);
    this.service.setTemplateLoader(templateLoader);
    this.engineWiring = { engine, persistence };
    ctx.logger.info('EmailServicePlugin: sys_email / sys_identity_email persistence + template loader enabled');
    return persistence;
  }

  async start(ctx: PluginContext): Promise<void> {
    // [ADR-0150 D8 row R20] Legacy `sys_email_template` rows gain the package
    // that holds their template, once the registry's bare-name holders are
    // sealed (`kernel:bootstrapped`): before that, a package of this boot could
    // still register and change who holds a name. The ambiguous set is
    // reported, never bound; never fails the boot. See
    // `stored-template-package-backfill.ts`.
    ctx.hook('kernel:bootstrapped', async () => {
      void runBesideBoot(ctx, 'kernel:bootstrapped', 'email: package of stored templates', async () => {
        try {
          const engine = resolveDataEngine(ctx) as unknown as { find?: unknown; update?: unknown; registry?: unknown } | null;
          const registry = engine?.registry as (Partial<PackageScopedRegistry> & { bareNameHoldersAreSealed?: boolean; getObject?(name: string): unknown }) | undefined;
          if (!engine || typeof engine.find !== 'function' || typeof engine.update !== 'function') return;
          if (registry?.bareNameHoldersAreSealed !== true) return;
          if (typeof registry.packageScopedHoldersOf !== 'function' || typeof registry.getPackageScopedItem !== 'function'
            || typeof registry.getEnvironmentScopedItem !== 'function' || typeof registry.getPackage !== 'function'
            || typeof registry.getAllPackages !== 'function') return;
          if (!registry.getObject?.('sys_email_template')) return;
          const report = await backfillTemplatePackages(engine as any, registry as PackageScopedRegistry);
          logTemplatePackageBackfill(report, ctx.logger as any);
        } catch (err) {
          ctx.logger.warn(
            '[email] the sys_email_template.package_id backfill did not finish: rows that name no package keep naming none, '
              + 'and the next boot tries again.',
            { error: err instanceof Error ? err.message : String(err) },
          );
        }
      });
    });

    ctx.hook('kernel:ready', async () => {
      const engine = resolveDataEngine(ctx);
      if (!engine || !this.service) return;

      // ── Bind to the `mail` settings namespace (Phase 1) ──────────────
      // Allows the admin UI to live-update SMTP/provider/from-address
      // without restarting the process. Env-locked fields still win at
      // the resolver level, so config-via-env keeps its precedence.
      try {
        const settings = ctx.getService<MailSettingsSurface>('settings');
        if (settings && typeof settings.createClient === 'function') {
          // Re-applies still running. The page's live-transport statement
          // waits for them, so a read made just after a save names the
          // transport that save built, not the one it replaced.
          const applying = new Set<Promise<void>>();
          const applySettingsNow = async (phase: 'boot' | 'saved') => {
            try {
              const payload = await settings.getNamespace('mail');
              const values: Record<string, unknown> = {};
              const sources: Record<string, string> = {};
              for (const [k, v] of Object.entries(payload.values as Record<string, any>)) {
                values[k] = v?.value;
                if (v?.source) sources[k] = String(v.source);
              }
              this.applyMailSettings(values, sources, ctx, phase);
            } catch (err: any) {
              ctx.logger.warn('EmailServicePlugin: failed to apply mail settings: ' + (err?.message ?? err));
            }
          };
          const applySettings = (phase: 'boot' | 'saved' = 'boot'): Promise<void> => {
            const run = applySettingsNow(phase);
            applying.add(run);
            void run.finally(() => applying.delete(run));
            return run;
          };
          await applySettings('boot');
          // Subscribe to namespace changes; rebuild on every update.
          if (typeof settings.subscribe === 'function') {
            settings.subscribe('mail', () => {
              void applySettings('saved');
            });
            ctx.logger.info('EmailServicePlugin: bound to settings:changed for namespace=mail');
          }

          // A sender with no display name of its own goes out under the
          // product name (`senderBrandName`), and the Setup → Company Settings → Branding
          // product name is its first rung: read here, and again on every
          // Branding save, so a rename reaches the next mail with no restart.
          // Only an explicitly SET value counts — a manifest default is no
          // decision anybody made — exactly as plugin-auth binds the same key
          // to the auth mails' `{{appName}}`. Bound only where the settings
          // service LISTS `branding`: a walled posture withholds the
          // namespace, so there is nothing to bind and the deployment's name
          // stays in force.
          let brandingOffered = false;
          try {
            brandingOffered = typeof settings.listManifests === 'function'
              && settings.listManifests().some((m) => m?.namespace === 'branding');
          } catch (err: any) {
            ctx.logger.warn(
              'EmailServicePlugin: could not list settings namespaces, so the sender name does not follow '
              + 'Setup → Company Settings → Branding: ' + (err?.message ?? err),
            );
          }
          if (brandingOffered) {
            const applyBrand = async () => {
              try {
                const payload = await settings.getNamespace('branding', {});
                const resolved = payload.values.workspace_name;
                const explicit = resolved && (resolved.source ?? 'default') !== 'default'
                  && typeof resolved.value === 'string'
                  ? resolved.value.trim()
                  : '';
                this.brandingProductName = explicit || undefined;
                this.applyDefaultSender();
              } catch (err: any) {
                ctx.logger.warn(
                  'EmailServicePlugin: failed to apply branding.workspace_name to the sender name: '
                  + (err?.message ?? err),
                );
              }
            };
            await applyBrand();
            if (typeof settings.subscribe === 'function') {
              settings.subscribe('branding', () => {
                void applyBrand();
              });
            }
          }

          // The Email Channel page (Setup → Notifications → Email Channel)
          // states which transport is LIVE. The form shows what
          // is stored, and the stored default (provider `smtp`, no host) reads
          // as SMTP while every message goes to the development log. Asked on
          // each page read, after any re-apply still running, so it follows a
          // transport swap made from the same page.
          if (typeof settings.registerLiveStatus === 'function') {
            settings.registerLiveStatus('mail', async (input) => {
              await Promise.allSettled([...applying]);
              return this.service
                ? describeLiveMailTransport(this.service, input?.locale, this.liveTransportOrigin())
                : undefined;
            });
          }

          // Register the `mail/test` action handler so pressing "Send test
          // email" actually delivers one. This OVERRIDES the built-in
          // fallback in service-settings, which can only validate the form
          // (and says so) — the same pattern `storage/test` uses.
          //
          // The handler accepts both the persisted snapshot (`values`)
          // and the (possibly unsaved) form state posted as
          // `payload.values`, with overrides winning. When the merged
          // provider/credentials differ from what the live `svc` is bound
          // to, a one-shot temporary `EmailService` is built so the
          // operator can validate edits before hitting "Save".
          //
          // The recipient is the request's `to`, else the signed-in admin's
          // own address — see `resolveMailTestRecipient` for why it is not
          // `from_email`.
          if (typeof settings.registerAction === 'function') {
            const svc = this.service;
            settings.registerAction('mail', 'test', async ({ values, payload, ctx: actionCtx, locale }: any) => {
              // The answer is the toast the administrator reads: written in
              // the caller's display language (English when none is given).
              const callerLocale = typeof locale === 'string' ? locale : undefined;
              const copy = mailDeliveryCopy(callerLocale);
              // The refusals answered before anything is sent, in the same language.
              const refusals = mailTestCopy(callerLocale);
              const overrides = extractOverrides(payload);
              const merged: Record<string, unknown> = { ...(values ?? {}), ...overrides };
              const recipient = await resolveMailTestRecipient(payload, actionCtx?.userId, engine, refusals);
              if ('refusal' in recipient) {
                return { ok: false, severity: 'error', message: recipient.refusal };
              }
              const { to } = recipient;

              // Build a temporary service from the merged values when
              // the form differs from the live svc — covers the
              // "edited but not saved" path. For `smtp` this ALWAYS
              // happens: the button must exercise the host/port/TLS/
              // credentials on screen, and a real connection is the only
              // thing that can report an authentication failure honestly
              // (#5087 — this action used to report success for SMTP
              // while the live transport was still the LogTransport).
              let target: EmailService = svc;
              /** The form's transport the test used, when not the live one — named in the answer. */
              let testedVia: string | undefined;
              /** One-shot SMTP transport built for this test — closed below. */
              let tempSmtp: SmtpTransport | undefined;
              const provider = String(merged.provider ?? 'smtp');
              const apiKey = typeof merged.api_key === 'string' ? merged.api_key : undefined;
              if (provider === 'smtp') {
                const smtp = smtpOptionsFromMailSettings(merged);
                if (!smtp.host) {
                  // `smtp` may be nobody's choice: the manifest's default
                  // answers for a provider no one picked, and the page then
                  // shows an empty Provider select. Asking for a host there
                  // skips the step the admin actually owes (#40302).
                  const chosen = await mailProviderChosen(overrides, settings, actionCtx);
                  return {
                    ok: false,
                    severity: 'error',
                    message: chosen ? refusals.smtpHostRequired : refusals.providerRequired,
                  };
                }
                try {
                  tempSmtp = this.buildSmtpTransport(smtp, ctx.logger);
                  target = new EmailService({
                    transport: tempSmtp,
                    defaultFrom: merged.from_email
                      ? {
                          address: String(merged.from_email),
                          name: this.testSenderName(merged),
                        }
                      : undefined,
                    // Same sys_email audit trail as any other delivery —
                    // a test send is a send.
                    ...(svc.options.persistence ? { persistence: svc.options.persistence } : {}),
                    logger: ctx.logger,
                  });
                  testedVia = `smtp (${smtp.host}:${smtp.port ?? 587})`;
                } catch (err: any) {
                  return { ok: false, severity: 'error', message: refusals.transportBuildFailed('SMTP', err?.message ?? String(err)) };
                }
              } else if (provider === 'log') {
                // "None (log only — no real delivery)" on the form tests the
                // form's choice, as every other provider does: a one-shot
                // LogTransport, never the live service. Testing `svc` here
                // delivered a real mail over a live SMTP while the form said
                // nothing would be. A live LogTransport already IS the form's
                // choice, so that case keeps the saved-`log` answer below.
                if (!(svc.options.transport instanceof LogTransport)) {
                  target = new EmailService({
                    transport: new LogTransport(ctx.logger),
                    defaultFrom: merged.from_email
                      ? {
                          address: String(merged.from_email),
                          name: this.testSenderName(merged),
                        }
                      : undefined,
                    // Same sys_email audit trail as the smtp test above.
                    ...(svc.options.persistence ? { persistence: svc.options.persistence } : {}),
                    logger: ctx.logger,
                  });
                }
              } else {
                // A provider with no transport behind it — a value stored while
                // the settings page still offered SendGrid / Amazon SES (#5094).
                // Refuse before asking for an API key: nothing here can use one.
                if (!isEmailTransportProvider(provider)) {
                  return {
                    ok: false,
                    severity: 'error',
                    message: refusals.providerNotDeliverable(provider, mailTestProviderFix(refusals, provider)),
                  };
                }
                if (!apiKey) {
                  return { ok: false, severity: 'error', message: refusals.apiKeyRequired(provider) };
                }
                try {
                  const transport = this.buildTransport({
                    provider,
                    apiKey,
                    logger: ctx.logger,
                  });
                  target = new EmailService({
                    transport,
                    defaultFrom: merged.from_email
                      ? {
                          address: String(merged.from_email),
                          name: this.testSenderName(merged),
                        }
                      : undefined,
                    ...(svc.options.persistence ? { persistence: svc.options.persistence } : {}),
                    logger: ctx.logger,
                  });
                  testedVia = provider;
                } catch (err: any) {
                  return { ok: false, severity: 'error', message: refusals.transportBuildFailed(provider, err?.message ?? String(err)) };
                }
              }

              try {
                // ALWAYS inline, never the queue (#5160). The operator pressed
                // a button and is waiting for the SMTP server's own answer;
                // "queued" would be the same non-answer #5087 removed here.
                // The mail itself is in the caller's language too, and named
                // with the name it goes out under (#40302): an English,
                // vendor-named message reads as a misconfiguration.
                const brand = this.testSenderName(merged);
                const result = await target.sendInline({
                  to,
                  from: merged.from_email ? {
                    address: String(merged.from_email),
                    name: brand,
                  } : undefined,
                  subject: refusals.testMailSubject(brand),
                  text: refusals.testMailText(brand),
                });
                if (result.status === 'failed') {
                  // Carry the transport's own words (SMTP reply codes,
                  // provider error bodies) — the operator needs to read
                  // "535 authentication failed", not "Send failed".
                  return {
                    ok: false,
                    severity: 'error',
                    message: copy.testFailed(testedVia, result.error ?? 'unknown transport error'),
                  };
                }
                // A log-only "send" is not a delivery. Say so instead of
                // reporting the success it never had (#5087). Decided by the
                // send's own answer (`logged`), never by the transport's class:
                // any transport that only records the message says so there.
                if (result.status === 'logged') {
                  // The live service: what the operator already runs.
                  if (target === svc) {
                    return {
                      ok: false,
                      severity: 'warning',
                      message: copy.testLoggedLive,
                    };
                  }
                  // The form's unsaved "None (log only)": the same severity and
                  // the same words for what happened, plus the live transport the
                  // test did not use and what saving the form will do.
                  return {
                    ok: false,
                    severity: 'warning',
                    message: copy.testLoggedForm(describeLiveMailTransport(svc, callerLocale).label),
                  };
                }
                return {
                  ok: true,
                  severity: 'info',
                  message: copy.testSent(to, testedVia, String(result.id)),
                };
              } catch (err: any) {
                return { ok: false, severity: 'error', message: err?.message ?? String(err) };
              } finally {
                // The test transport is this call's own — release it rather
                // than leaving a connection behind on every button press.
                await tempSmtp?.close();
              }
            });
          }
        }
      } catch {
        // settings service not registered — env/constructor opts remain authoritative.
      }

      // Persistence + the template loader were wired in `init` (see there) on
      // every boot whose engine was registered by then; this wires them only
      // for a host that registered its engine later, and otherwise answers
      // what `init` installed.
      const persistence = this.wireEngine(ctx, engine);

      // Out-of-row attachment content (#5172). A thunk for the same reason the
      // queue is one: `storage` is a SwappableStorageService whose
      // adapter changes when the `storage` settings namespace does, and it may
      // register after this plugin. Resolving here once would pin the service
      // to the adapter that happened to exist at boot.
      this.service.setAttachmentStorage({
        resolve: () => resolveAttachmentStore((name) => ctx.getService(name)),
      });

      // Re-apply the delivery mode now that persistence exists: queue
      // delivery references a `sys_email` row, so it is only meaningful once
      // there is somewhere to write one. (`applyMailSettings` above may
      // already have set the flag; this recomputes the same answer.)
      this.applyQueueDelivery(ctx);

      // ── sys_email OUTBOX DRAIN (afterInsert) ─────────────────────────
      // Apps that can only `api.write` (e.g. sandboxed action bodies, which
      // expose no `api.email`) cannot reach the email service directly — the
      // only thing they CAN do is INSERT a sys_email row. Treat such a row,
      // inserted as `status:'queued'` with no `message_id`, as an outbox
      // entry: deliver it through the live transport, then finalize the SAME
      // row in place (`sent`/`failed`). Without this, those rows sat at
      // `queued` forever (declared-but-never-delivered).
      //
      // Rows that the service's own `send()` inserts are marked managed (see
      // EmailService.isServiceManaged) and skipped here, so they are
      // delivered exactly once by `send()` — never double-sent by the hook.
      if (persistence && typeof (engine as any).registerHook === 'function') {
        const svc = this.service;
        const DRAIN_PKG = 'com.objectstack.service.email.drain';
        if (typeof (engine as any).unregisterHooksByPackage === 'function') {
          (engine as any).unregisterHooksByPackage(DRAIN_PKG);
        }
        (engine as any).registerHook(
          'afterInsert',
          async (hookCtx: any) => {
            try {
              // Both logs: a row inserted into either, at `queued`, is an
              // outbox entry (the sibling shares the row shape, ADR-0131 D7).
              const object = hookCtx?.object;
              if (!isEmailLogObject(object)) return;
              const row = hookCtx?.result;
              if (!row || typeof row !== 'object') return;
              if (row.status !== 'queued' || row.message_id) return;
              const rowId = row.id != null ? String(row.id) : '';
              if (!rowId || svc.isServiceManaged(rowId)) return;
              // Defer past the current insert op: transport.send is network
              // I/O and must not run inside the insert's transaction, and the
              // row must be committed before we update it. Re-read under
              // system context to get the full row + re-check it is still an
              // undelivered queued entry (idempotent against concurrent drains).
              setTimeout(() => {
                void (async () => {
                  try {
                    const rows = await (engine as any).find(object, {
                      where: { id: rowId },
                      limit: 1,
                      context: SYSTEM_CTX,
                    });
                    const fresh = Array.isArray(rows) ? rows[0] : (rows as any)?.data?.[0];
                    const target = fresh ?? row;
                    if (target.status !== 'queued' || target.message_id) return;
                    // Sent from the configured sender, as the insert-time bound
                    // recorded it (`outbox-sender-bound.ts`), whatever the row
                    // says by the time it is read here.
                    await svc.deliverPersistedRow(target, { asConfiguredSender: true }, object);
                  } catch (err: any) {
                    // `error`, not `warn` (#5161): the insert returned, the row
                    // is there, everything looks normal — and the mail was NOT
                    // sent. Nothing else in this process will look at that row
                    // again, so a line nobody reads is the whole loss.
                    ctx.logger.error(
                      `EmailServicePlugin: outbox drain FAILED for ${object} row '${rowId}' — that message was `
                      + 'NOT sent and the row stays at `queued`; nothing retries it in this process. Fix: it is '
                      + 'picked up by the boot outbox sweep on the next restart; to have failures retried and '
                      + 'dead-lettered instead of waiting for one, turn on '
                      + 'Setup → Notifications → Email Channel → "Durable queue delivery" '
                      + '(@objectstack/service-queue over an ObjectQL engine). '
                      + `Cause: ${err?.message ?? err}`,
                    );
                  }
                })();
              }, 0);
            } catch (err: any) {
              // Same class one level up: the row was inserted and never even
              // scheduled for delivery.
              ctx.logger.error(
                'EmailServicePlugin: outbox drain hook error — an inserted sys_email row was never scheduled '
                + 'for delivery and stays at `queued`, undelivered, while the insert reported success. Fix: the '
                + `boot outbox sweep picks it up on the next restart. Cause: ${err?.message ?? err}`,
              );
            }
          },
          { packageId: DRAIN_PKG },
        );
        // An outbox row the service did not write is sent as the configured
        // sender, whatever its `from_address` says (`outbox-sender-bound.ts`).
        installOutboxSenderBound(engine as any, svc, DRAIN_PKG);
        ctx.logger.info('EmailServicePlugin: sys_email / sys_identity_email outbox drain hook installed');
      }

      // ── 'email.send.async' SUBSCRIBER ────────────────────────────────
      // The consuming half of queue delivery (#5160). The canonical payload
      // is `{ rowId }` — the id of a `sys_email` row `send()` already
      // persisted — and the worker finalizes THAT row in place.
      //
      // It used to be `svc.send(msg.data)`, which inserted a brand-new
      // sys_email row on every delivery: a message the queue retried 5 times
      // left 5 rows, four of them permanently `failed`, none of them carrying
      // the true attempt count. One message is one row; `attempt_count`
      // accumulates on it across redeliveries.
      try {
        const queue = ctx.getService<IQueueService>('queue');
        if (queue && typeof queue.subscribe === 'function' && this.service) {
          const svc = this.service;
          await queue.subscribe(EMAIL_SEND_QUEUE, async (msg: any) => {
            const data = msg?.data;
            const rowId = typeof data?.rowId === 'string' && data.rowId ? data.rowId : '';
            // `msg.attempts` is 1-based for the CURRENT delivery, so the
            // attempts already spent on this row is one fewer.
            const priorAttempts = Math.max(0, Number(msg?.attempts ?? 1) - 1);

            if (!rowId) {
              // Migration window: producers written against the pre-#5160
              // subscriber publish a raw SendEmailInput. Deliver it inline —
              // routing it through `send()` while queue mode is on would
              // re-publish the very message being consumed.
              const legacy = await svc.sendInline(data);
              if (legacy.status === 'failed') throw new Error(legacy.error ?? 'email send failed');
              return;
            }

            // The log the row lives in: the job names it for the sibling, and a
            // job naming none is `sys_email` — every job an 18.0 process
            // published included (expand-first, ADR-0131 D7 / Q2 A).
            const object = emailLogObjectOfJob(data?.object);
            if (!object) {
              // A job no retry can fix: report it, do not burn the budget.
              ctx.logger.error(
                `EmailServicePlugin: an ${EMAIL_SEND_QUEUE} job for row '${rowId}' names '${String(data?.object)}', `
                + `which is not a mail log (${EMAIL_LOG_OBJECTS.join(', ')}) — that message will NOT be delivered. `
                + 'Fix: publish delivery jobs through IEmailService.send(), which names the log it wrote.',
              );
              return;
            }
            const rows = await (engine as any).find(object, {
              where: { id: rowId },
              limit: 1,
              context: SYSTEM_CTX,
            });
            const row = Array.isArray(rows) ? rows[0] : (rows as any)?.data?.[0];
            if (!row) {
              // Do NOT throw: no number of retries makes a deleted row
              // reappear, and burning the attempt budget only moves the same
              // dead job to the DLQ later. Report it — a send that was
              // accepted and can never be delivered is a durability loss, and
              // it will look like nothing happened at all.
              ctx.logger.error(
                `EmailServicePlugin: ${object} row '${rowId}' referenced by an ${EMAIL_SEND_QUEUE} job no longer `
                + 'exists — that message will NEVER be delivered and the caller was already told it was queued. '
                + `Fix: stop deleting ${object} rows in \`queued\` state (it is an append-only log), or drain the `
                + 'queue before purging.',
              );
              return;
            }
            // Already delivered — a duplicate delivery (lease expiry, a
            // second worker) must not send the mail twice. A `logged` row
            // (log-only transport) carries its message id, so it stops here too.
            if (row.status === 'sent' || row.message_id) return;

            // maxAttempts: 1 — the QUEUE owns retrying. Letting the row loop
            // retry underneath it would multiply the two budgets together.
            const result = await svc.deliverPersistedRow(row, { maxAttempts: 1, priorAttempts }, object);
            if (result.status === 'failed') {
              // Force the queue to retry / DLQ by throwing
              throw new Error(result.error ?? 'email send failed');
            }
          });
          ctx.logger.info(`EmailServicePlugin: subscribed to ${EMAIL_SEND_QUEUE} queue`);
        }
      } catch (err) {
        ctx.logger.warn(`EmailServicePlugin: ${EMAIL_SEND_QUEUE} subscription failed`, err as any);
      }

      // ── 'email.attachment.reclaim' SUBSCRIBER (#5172) ─────────────────
      // The consuming half of out-of-row attachment content. Each job is
      // published at a row's terminal transition with a one-day delay and
      // carries the storage keys, so it can delete the content even when the
      // row it belonged to is gone by the time it fires — which is exactly
      // what keeps a future row-retention policy from orphaning bytes.
      try {
        const queue: IQueueService | undefined = resolveDurableQueue((name) => ctx.getService(name));
        if (queue) {
          const reclaimEngine = engine as unknown as AttachmentReclaimEngine;
          await queue.subscribe<EmailAttachmentReclaimPayload>(
            EMAIL_ATTACHMENT_RECLAIM_QUEUE,
            async (msg) => {
              const payload = msg?.data;
              if (!payload?.rowId) return;
              // A throw here is the job's retry signal, and the reclaimer
              // throws only for failures a retry can fix (a delete that did
              // not land). Both shipped adapters delete idempotently, so the
              // retry re-runs the whole key list cleanly.
              await reclaimAttachmentContent(payload, {
                engine: reclaimEngine,
                store: resolveAttachmentStore((name) => ctx.getService(name)),
                logger: ctx.logger,
                rearm: async (delayMs) => {
                  try {
                    await queue.publish<EmailAttachmentReclaimPayload>(
                      EMAIL_ATTACHMENT_RECLAIM_QUEUE,
                      payload,
                      {
                        delay: delayMs,
                        // A DIFFERENT key from the original publish: the job
                        // being re-armed is the one currently running, so
                        // reusing its key would let the running message's own
                        // idempotency record suppress its successor.
                        idempotencyKey: `${payload.object ?? TENANT_EMAIL_OBJECT}_attachments:${payload.rowId}:rearm:${Date.now()}`,
                        maxAttempts: 5,
                        retries: 4,
                        backoff: { type: 'exponential', delayMs: 60_000, maxDelayMs: 60 * 60_000 },
                        metadata: { object: payload.object ?? TENANT_EMAIL_OBJECT, rowId: payload.rowId },
                      },
                    );
                    return true;
                  } catch {
                    return false;
                  }
                },
              });
            },
          );
          ctx.logger.info(
            `EmailServicePlugin: subscribed to ${EMAIL_ATTACHMENT_RECLAIM_QUEUE} queue `
            + `(out-of-row attachment content is reclaimed ${Math.round(EMAIL_ATTACHMENT_RECLAIM_GRACE_MS / 3600_000)}h `
            + 'after a sys_email row reaches a terminal state; its filename/size/hash stay on the row forever)',
          );
        }
      } catch (err) {
        // `error`, not `warn`: without this subscriber, content that was
        // uploaded on the promise of being temporary is never deleted, and
        // nothing else in the process looks at those jobs.
        ctx.logger.error(
          `EmailServicePlugin: ${EMAIL_ATTACHMENT_RECLAIM_QUEUE} subscription FAILED — out-of-row attachment `
          + 'content will keep being written but never reclaimed, so the storage backend grows without bound '
          + 'while everything else looks healthy. Fix: check the durable queue service '
          + `(@objectstack/service-queue over an ObjectQL engine) and restart. Cause: ${(err as any)?.message ?? err}`,
        );
      }

      // ── CONSTRUCTOR / CLI GATE (#5160, #5132 precedent) ──────────────
      // `queueDelivery: true` from the constructor (or OS_EMAIL_QUEUE_ENABLED)
      // is a deployment declaration: this server was told to make mail
      // delivery survive its own restart. If it cannot, the honest answer is a
      // failed boot, not a server that looks configured and silently retries
      // in-process — the same judgement #5132 made for a provider that cannot
      // deliver.
      //
      // Asserted HERE, at kernel:ready, and not in `init()`: during Phase 1
      // the queue provider may simply not have registered yet, and the
      // kernel's own core-service fallbacks are injected only after that
      // phase. A verdict recorded then would be contradicted by the same boot
      // (AGENTS.md — "never record a verdict the boot can still contradict").
      if (this.options.queueDelivery === true) {
        const blocker = this.queueDeliveryBlocker(ctx, !!persistence);
        if (blocker) {
          throw new Error(
            `EmailServicePlugin: queueDelivery is enabled but ${blocker}, so mail would keep being delivered `
            + 'inline — a send that fails would be retried only in this process and lost if it dies, which is '
            + 'the durability this option was switched on to get. Fix: mount the queue capability backed by a '
            + 'durable adapter (@objectstack/service-queue over an ObjectQL engine, which upgrades to the '
            + 'sys_job_queue DbQueueAdapter)'
            + (persistence ? '' : ' and leave sys_email persistence on (`persist` must not be false)')
            + ', or set OS_EMAIL_QUEUE_ENABLED=false / omit `queueDelivery` to declare inline delivery.',
          );
        }
      }

      // ── STRANDED OUTBOX SWEEP (#5161) ────────────────────────────────
      // The `queued` rows nobody was consuming: a process that died between
      // the insert and the delivery left a row named after a queue that had no
      // reader. Swept HERE — one anchor with the boot gate above, after the
      // registries are settled and the subscriber is attached, so a re-queued
      // row has somewhere to land.
      //
      // NOT awaited: a backlog of stranded mail must not hold the server off
      // its port, and in inline mode every row is a transport round trip. And
      // self-catching BECAUSE it is not awaited: a `kernel:ready` handler that
      // throws now fails the boot on BOTH kernels (#5170 unified that), but
      // this sweep is detached from the handler, so an escaping rejection
      // would surface as an unhandled rejection instead — losing the report of
      // the very failure it exists to prevent. A stranded-row report is also
      // not grounds to refuse an otherwise healthy boot; the gate above is
      // where this plugin refuses.
      //
      // Both logs, each on its own: `sys_email` and its sibling
      // `sys_identity_email` (where the upgrade ceremony moved the identity
      // rows an 18.0 install wrote to `sys_email`). One log failing to sweep does not stop the
      // other, and the settled result is their sum.
      if (persistence) {
        const svc = this.service;
        this.outboxSweepSettled = (async () => {
          let total: OutboxSweepResult | undefined;
          for (const object of EMAIL_LOG_OBJECTS) {
            try {
              const swept = await sweepStrandedOutbox({ engine: engine as any, service: svc, logger: ctx.logger, object });
              total = total ? sumSweepResults(total, swept) : swept;
            } catch (err: any) {
              ctx.logger.error(
                `EmailServicePlugin: the boot sweep of stranded ${object} rows FAILED to run — messages accepted `
                + 'before the last restart are still sitting at `queued`, nothing else looks at them, and the '
                + `server will keep reporting healthy with that mail undelivered. Fix: make sure ${object} is `
                + 'readable by the system context (schema sync ran, the datasource is up), then restart to '
                + `re-sweep. Cause: ${err?.message ?? err}`,
              );
            }
          }
          return total;
        })();
      }

      this.bindTemplateDoor(ctx, engine);
    });
  }

  /**
   * Effective delivery mode: the settings toggle when an operator has set
   * one, otherwise the constructor / CLI declaration.
   */
  private queueDeliveryEnabled(): boolean {
    return this.queueDeliveryFromSettings ?? this.options.queueDelivery === true;
  }

  /**
   * Build the wiring handed to {@link EmailService}. `resolve` is a thunk on
   * purpose: `QueueServicePlugin` swaps its in-memory placeholder for the
   * `sys_job_queue`-backed adapter during `kernel:ready`, so a handle captured
   * now would publish into the discarded one for the life of the process
   * (AGENTS.md — "resolve where it is used, not where you start").
   */
  private makeQueueDelivery(ctx: PluginContext): EmailQueueDelivery {
    return {
      resolve: () => resolveDurableQueue((name) => ctx.getService(name)),
      // ONE retry budget, shared by both modes. `retries` already means
      // "extra attempts after the first" for inline delivery; queued, the
      // same number becomes the queue's total attempt cap. A second knob
      // here would let the two layers disagree, and nesting a row-level
      // loop inside a queue-level one would multiply them.
      maxAttempts: Math.max(1, (this.options.retries ?? 0) + 1),
      backoff: QUEUE_DELIVERY_BACKOFF,
    };
  }

  /** Push the effective delivery mode onto the running service. */
  private applyQueueDelivery(ctx: PluginContext): void {
    if (!this.service) return;
    this.service.setQueueDelivery(
      this.queueDeliveryEnabled() ? this.makeQueueDelivery(ctx) : undefined,
    );
  }

  /**
   * Why queue delivery cannot be honoured right now, or `undefined` when it
   * can. Phrased as a sentence fragment for both gates to embed.
   */
  private queueDeliveryBlocker(ctx: PluginContext, hasPersistence: boolean): string | undefined {
    if (!hasPersistence) {
      return 'sys_email persistence is disabled (`persist: false`), so a queued job would have no row to deliver';
    }
    if (!resolveDurableQueue((name) => ctx.getService(name))) {
      return 'no durable queue service is registered (the kernel\'s in-memory fallback delivers synchronously '
        + 'with no durability, retry or DLQ, so it cannot carry this)';
    }
    return undefined;
  }

  /**
   * Close the organization door on `sys_email_template` (ADR-0131 D6, ruling C
   * on §6 Q1): an organization does not create or edit a template row. The
   * table keeps the rows earlier releases wrote — customized ones included,
   * which the v18 migration ceremony promotes to environment-level templates —
   * but nothing in this plugin reads or writes it any more: templates resolve
   * from the registry (see the loader wired above). See email-template-door.ts.
   */
  private bindTemplateDoor(ctx: PluginContext, engine: IDataEngine): void {
    this.boundEngine = engine;
    try { bindEmailTemplateDoor(engine as any, ctx.logger as any); }
    catch (err: any) {
      ctx.logger.error(
        'EmailServicePlugin: the sys_email_template organization door was NOT closed — an organization\'s '
        + 'create and update of a template row are accepted for the life of this process, and the rows '
        + 'the v18 migration promotes can be changed under it. Cause: ' + (err?.message ?? err),
      );
    }
  }

  /**
   * Teardown — the kernel's ONLY teardown hook.
   *
   * [#10772] This body used to be spelled `dispose()`. `Plugin`
   * (`@objectstack/core`'s `types.ts`) declares `init()`, `start?(ctx)` and
   * `destroy?()` and no `dispose()`, and `ObjectKernel.performShutdown()` /
   * `LiteKernel.destroy()` walk the plugins in reverse calling
   * `plugin.destroy()` — so after `await kernel.shutdown()` had RESOLVED, the
   * two metadata subscriptions were still live, the SMTP transport was still
   * open and the template hook was still bound to the engine. `dispose()`
   * had exactly ONE caller in the whole repo, a test in this package; the
   * kernel was never one of them.
   *
   * Idempotent: every handle is cleared as it is released, so a second
   * teardown is a no-op rather than a second close.
   */
  async destroy(): Promise<void> {
    if (this.liveSmtp) {
      try { await this.liveSmtp.close(); } catch { /* best effort */ }
      this.liveSmtp = undefined;
    }
    if (this.boundEngine) {
      try { unbindEmailTemplateDoor(this.boundEngine as any); } catch { /* best effort */ }
      this.boundEngine = undefined;
    }
  }

  /**
   * Retained alias for {@link destroy}. Kept because it is public API of an
   * exported class: an embedder may have learned to call it directly precisely
   * BECAUSE the kernel never did, and deleting it would break them. Same
   * signature, same return type — a direct caller sees no change.
   */
  async dispose(): Promise<void> {
    await this.destroy();
  }

  /**
   * Translate the `mail` settings namespace snapshot into a transport
   * and `defaultFrom`, then hot-swap them on the running EmailService.
   *
   * Behaviour:
   *  - `provider = 'smtp'` builds a real {@link SmtpTransport} from
   *    `smtp_host` / `smtp_port` / `smtp_secure` / `smtp_user` /
   *    `smtp_password` and swaps it in (ADR-0012 — SMTP ships in core).
   *  - `provider = 'log'` installs the LogTransport, replacing whatever was
   *    live — a boot-built SMTP (`OS_EMAIL_SMTP_*` / `providerOptions`) or a
   *    host-supplied transport included, as every other selected provider
   *    replaces it. The page offers it as "None (log only — no real
   *    delivery)", so saving it stops delivery. The from-address is still
   *    applied.
   *  - `provider = 'resend' | 'postmark'` rebuilds the transport using
   *    `api_key` from settings.
   *  - anything else — including `sendgrid` / `ses`, which the settings page
   *    offered for several releases without a transport behind either (#5094)
   *    and which persisted workspaces still resolve — keeps the previous
   *    transport and reports at `error` with the SMTP migration that replaces
   *    it. A settings value written by an older release must not be able to
   *    stop a server from booting, and must not be able to look configured.
   *
   * **This path never throws.** A settings save must not be able to kill a
   * running server, so a transport that cannot be built leaves the previous
   * one in place — but it says so at `error` level, naming the consequence
   * (mail is NOT being delivered) and the fix, and `mail/test` surfaces the
   * same failure to whoever pressed the button. What it must never do is
   * keep a LogTransport and report success: that silent gap IS #5087.
   * (The constructor / CLI path is the opposite — it throws, so a boot that
   * cannot deliver fails loudly instead of starting half-configured.)
   *
   * `sources` carries each key's provenance from the resolver so the
   * unconfigured out-of-the-box state (`provider` still at its manifest
   * default of `smtp`, no host anywhere) is reported as the information it
   * is, while an OPERATOR-selected SMTP with no host is an error. Escalating
   * both would print an error on every fresh dev boot and train everyone to
   * skim errors — the failure mode AGENTS.md's degradation-log-level section
   * warns about.
   *
   * Env-locked fields (handled in SettingsService.get) still resolve
   * before this method ever sees them, so an env override transparently
   * wins.
   */
  private applyMailSettings(
    values: Record<string, unknown>,
    sources: Record<string, string>,
    ctx: PluginContext,
    phase: 'boot' | 'saved' = 'boot',
  ): void {
    if (!this.service) return;

    // ── Delivery mode (#5160) ────────────────────────────────────────
    // Handled before every early `return` below, so a provider that cannot
    // be built does not also strand the delivery mode at its old value.
    // Only an operator-SELECTED value overrides the constructor declaration;
    // the manifest default (`source: 'default'`) is not a decision anyone
    // made, and treating it as one would let a settings page nobody opened
    // silently switch off a mode the deployment declared.
    if ((sources.queue_delivery ?? 'default') !== 'default') {
      this.queueDeliveryFromSettings = values.queue_delivery === true
        || String(values.queue_delivery).toLowerCase() === 'true';
    }
    this.applyQueueDelivery(ctx);
    if (this.queueDeliveryEnabled() && phase === 'saved') {
      // Reported on a SAVE, not at boot: at boot the queue provider may
      // simply not have registered yet, and a verdict recorded then is one
      // this very boot can contradict. After a save the registry is settled
      // and this is the operator's immediate feedback. Inline delivery
      // continues either way — this save must not stop the mail, so what is
      // lost is durability, not delivery, and the line says which.
      const blocker = this.queueDeliveryBlocker(ctx, !!this.service.options.persistence);
      if (blocker) {
        ctx.logger.error(
          `EmailServicePlugin: "durable queue delivery" is ON but ${blocker} — mail is still being SENT, `
          + 'inline, but a failed send is retried only in this process and lost if it dies (no sys_job_queue '
          + 'job, no DLQ). Fix: mount the queue capability with a durable adapter '
          + '(@objectstack/service-queue over an ObjectQL engine), or turn the toggle off so inline delivery '
          + 'is the declared intent.',
        );
      } else {
        ctx.logger.info('EmailServicePlugin: durable queue delivery enabled from mail settings.');
      }
    }

    const fromEmail = typeof values.from_email === 'string' ? values.from_email : undefined;
    // Only a From name somebody SET names the sender. One left empty — or a
    // value the resolver answers as a manifest default, a decision nobody
    // made — leaves the sender nameless here, and the service names it with
    // the product name ({@link namedSender}).
    const fromName = (sources.from_name ?? 'default') !== 'default'
      && typeof values.from_name === 'string' && values.from_name.trim()
      ? values.from_name
      : undefined;
    let appliedFrom: string | undefined;
    if (fromEmail && !isSendableAddress({ address: fromEmail, name: fromName })) {
      // #14318 — the settings twin of the constructor assertion, taking this
      // method's stated trade: refuse the value, KEEP the previous sender,
      // never throw. `error` and not `warn` because nothing looks broken
      // afterwards — the save succeeds, the page shows the address the
      // operator typed — while every send made with it would be rejected
      // before it reached the transport.
      ctx.logger.error(
        `EmailServicePlugin: the saved From address '${fromEmail}' is not a valid email address — it is `
        + 'NOT applied (the previous sender is kept) because every message sent from it would be rejected '
        + `before reaching the transport, silently on the sign-up path. ${DEFAULT_FROM_FIX}`,
      );
    } else if (fromEmail) {
      this.declaredSender = fromName ? { address: fromEmail, name: fromName } : { address: fromEmail };
      this.applyDefaultSender();
      appliedFrom = fromEmail;
    }

    const provider = String(values.provider ?? 'smtp');

    if (provider === 'smtp') {
      const smtp = smtpOptionsFromMailSettings(values);
      if (!smtp.host) {
        // The settings page carries no host — but the boot may already have
        // built one from OS_EMAIL_SMTP_* / providerOptions, in which case
        // SMTP mail IS being delivered and there is nothing to report.
        if (this.service.options.transport instanceof SmtpTransport) {
          this.keepPreviousTransport();
          ctx.logger.info(
            'EmailServicePlugin: mail settings carry no SMTP host — keeping the SMTP transport configured '
            + 'at boot (OS_EMAIL_SMTP_HOST / providerOptions).',
          );
          return;
        }
        const selected = (sources.provider ?? 'default') !== 'default';
        const line = "EmailServicePlugin: provider='smtp' but no SMTP host is configured — the previous "
          + 'transport is kept and NO mail is delivered over SMTP. Fix: set '
          + 'Setup → Notifications → Email Channel → Host (or OS_MAIL_SMTP_HOST), or select another provider.';
        this.keepPreviousTransport();
        if (selected) ctx.logger.error(line);
        else ctx.logger.info(`${line} (Mail has never been configured — this is the out-of-the-box state.)`);
        return;
      }
      try {
        const transport = this.buildSmtpTransport(smtp, ctx.logger);
        this.service.setTransport(transport);
        this.installedTransport = { transport, origin: 'settings' };
        this.liveSmtp = transport;
        ctx.logger.info(
          `EmailServicePlugin: SMTP transport built from settings (host=${smtp.host}:${smtp.port ?? 587}, `
          + `tls=${smtp.secure !== false}, auth=${smtp.user ? 'yes' : 'no'}).`,
        );
      } catch (err: any) {
        this.keepPreviousTransport();
        ctx.logger.error(
          "EmailServicePlugin: provider='smtp' selected but the SMTP transport could NOT be built — the "
          + 'previous transport is kept and NO mail is delivered over SMTP. Fix the SMTP settings and save '
          + 'again. Cause: ' + (err?.message ?? err),
        );
      }
      return;
    }

    if (provider === 'log') {
      // "None (log only — no real delivery)" is a stop, and it stops: the
      // LogTransport replaces whatever was live, exactly as a saved SMTP host
      // or API key replaces it. Keeping the previous transport here (a
      // leftover from when `smtp` and `log` were both transport no-ops) went
      // on delivering over a boot-built SMTP while the page label and this
      // line both said nothing was delivered.
      const replaced = this.service.options.transport instanceof LogTransport
        ? undefined
        : describeLiveMailTransport(this.service).label;
      if (replaced) {
        const transport = new LogTransport(ctx.logger);
        this.service.setTransport(transport);
        this.installedTransport = { transport, origin: 'settings' };
        this.liveSmtp = undefined;
      }
      ctx.logger.info(
        `EmailServicePlugin: mail settings applied (provider=log, from=${appliedFrom ?? '∅'}); `
        + (replaced
          ? `the LogTransport now replaces the previous live transport (was: "${replaced}") — `
          : 'the LogTransport stays live — ')
        + 'messages are logged and recorded in sys_email, never delivered.',
      );
      return;
    }

    // A stored provider this build cannot deliver with — checked BEFORE the
    // api_key branch, because "set an API key" is the wrong instruction for a
    // provider that has no transport to hand the key to. Same shape as every
    // other failure here: previous transport kept, error naming the consequence
    // and the fix, no throw. Workspaces that saved `sendgrid` / `ses` while the
    // settings page still offered them arrive here on every boot (#5094).
    if (!isEmailTransportProvider(provider)) {
      this.keepPreviousTransport();
      ctx.logger.error(
        `EmailServicePlugin: provider='${provider}' is not a provider this server can deliver with — the `
        + 'previous transport is kept and NO mail is delivered through it. Fix: '
        + unsupportedProviderFix(provider),
      );
      return;
    }

    const apiKey = typeof values.api_key === 'string' ? values.api_key : undefined;
    if (!apiKey) {
      this.keepPreviousTransport();
      ctx.logger.error(
        `EmailServicePlugin: provider='${provider}' selected but api_key is empty — the previous transport `
        + 'is kept and NO mail is delivered through it. Fix: set Setup → Notifications → Email Channel → API key.',
      );
      return;
    }

    try {
      const transport = this.buildTransport({
        provider,
        apiKey,
        logger: ctx.logger,
      });
      this.service.setTransport(transport);
      this.installedTransport = { transport, origin: 'settings' };
      this.liveSmtp = undefined;
      ctx.logger.info(`EmailServicePlugin: transport rebuilt from settings (provider=${provider}).`);
    } catch (err: any) {
      this.keepPreviousTransport();
      ctx.logger.error(
        `EmailServicePlugin: provider='${provider}' selected but the transport could NOT be built — the `
        + 'previous transport is kept and NO mail is delivered through it. Cause: ' + (err?.message ?? err),
      );
    }
  }
}

/**
 * Whether a mail provider was CHOSEN for a `mail/test` run: named on the form
 * the page posted, or resolved from anywhere but the manifest default (saved
 * for the organization or deployment, or set by the environment). A namespace
 * that cannot be read, or a resolution with no source, counts as chosen, so the answer is then the host refusal
 * it always was (#40302).
 */
async function mailProviderChosen(
  overrides: Record<string, unknown>,
  settings: Pick<MailSettingsSurface, 'getNamespace'>,
  actionCtx: unknown,
): Promise<boolean> {
  const typed = overrides.provider;
  if (typeof typed === 'string' && typed.trim()) return true;
  try {
    const payload = await settings.getNamespace(
      'mail',
      actionCtx && typeof actionCtx === 'object' ? (actionCtx as Record<string, unknown>) : undefined,
    );
    const source = payload.values.provider?.source;
    // Only a resolution that SAYS it is the default is nobody's choice.
    return source !== 'default';
  } catch {
    return true;
  }
}

function extractOverrides(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object') return {};
  const p = payload as Record<string, unknown>;
  if (p.values && typeof p.values === 'object' && p.values !== null) {
    return p.values as Record<string, unknown>;
  }
  return p;
}
