// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// How the service tells people about a request: the one notification fan-out
// every door sends through (`notify`), the submitter's notice of how their
// approval ended (`notifyDecisionOutcome`) and the action-link pages' link to
// the Console's inbox (`approvalsInboxLink`).
// `ApprovalService` builds exactly one `ApprovalNotifier` and asks it at every
// one of those sends. A module of the service: it imports nothing from
// `../approval-service.ts`, declares no execution context and writes no
// record; what it sends goes to the messaging service. Its system reads are
// made with the one system context the host hands it (`systemContext`), so the
// service's declaration stays the only one. The record names and object labels
// a notice carries are the service's one display module's, handed in by
// reference (`display`). The messaging service is the service's late-bound
// slot, asked on every send through the getter the host hands in, never kept
// from construction.

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import { APPROVALS_INBOX_PATH } from '../action-link-pages.js';
import { APPROVAL_EMAIL_CHANNELS, EMAILED_APPROVAL_TOPICS } from '../approval-email-templates.js';
import { approvalNotificationText, subjectParams, type ApprovalKeyedText } from '../approval-notification-text.js';
import { consolePageLink, type ConsolePageComposer } from '../public-base-url.js';
import type { ApprovalDisplay } from './approval-display.js';
import { recordedActor } from './actors.js';
import { approvalNotice, type ApprovalNoticeInput, type ApprovalNotificationPayload } from './notice.js';
import type { ApprovalEngine, ApprovalMessagingSurface, ApprovalServiceOptions } from './options.js';
import { parseJson } from './parse-json.js';
import { addressesOutsideOrganization } from './person-address.js';

/**
 * [#40763] The notices that ask their recipient to act on a request: the
 * opening, a hand-over, an out-of-office cover, a reminder and an escalation.
 * A recall takes them off the bell of the approvers it tells.
 */
export const ACT_ON_REQUEST_TOPICS: ReadonlySet<string> = new Set([
  'approval.requested',
  'approval.reassigned',
  'approval.ooo_substituted',
  'approval.reminder',
  'approval.escalated',
]);

/**
 * [#40763] The messaging service's mark-read door that names its recipient
 * (`MessagingService.markRead`, `INotificationService.markRead`), declared
 * here structurally as the rest of the surface is (`ApprovalMessagingSurface`):
 * a recall is made by the submitter, and the notices it retracts are the
 * approvers', so the caller-scoped door cannot reach them.
 */
interface ApprovalInboxMarkRead {
  markRead(userId: string, ids: readonly string[]): Promise<unknown>;
}

function offersMarkRead(messaging: unknown): messaging is ApprovalInboxMarkRead {
  return !!messaging && typeof (messaging as Partial<ApprovalInboxMarkRead>).markRead === 'function';
}

/**
 * [#45520] Whether the step's flow tells the submitter this outcome itself
 * (`ApprovalNodeConfig.outcomeNotice`), off the config snapshot the request
 * opened with: `flow` for both outcomes, `flow_on_approve` / `flow_on_reject`
 * for the one they name. Every other reading (no snapshot, no key, a value the
 * step's contract does not declare) is the platform's to tell, so a snapshot
 * nobody can read costs the submitter a second notice and never their only one.
 */
export function flowTellsOutcome(nodeConfigJson: unknown, decision: 'approve' | 'reject'): boolean {
  const told = parseJson<{ outcomeNotice?: unknown } | null>(nodeConfigJson, null)?.outcomeNotice;
  return told === 'flow' || told === `flow_on_${decision}`;
}

/** What `ApprovalService` hands its one {@link ApprovalNotifier}. */
export interface ApprovalNotifierDeps {
  readonly engine: ApprovalEngine;
  readonly logger?: ApprovalServiceOptions['logger'];
  /**
   * The host's one system context, which every system read here is made with.
   * Passed in, never declared or built here: the service's declaration is the
   * only one.
   */
  readonly systemContext: ExecutionContext;
  /**
   * The host's messaging slot, asked on every send: the host attaches the
   * service after construction (`attachMessaging`), and may have none, so the
   * module never keeps the surface it saw when it was built.
   */
  readonly messaging: () => ApprovalMessagingSurface | undefined;
  /** The approval links' base, as the host normalised it (no trailing slash). */
  readonly publicBaseUrl: string;
  /** [#34862] The Console's page composer: the constructor option. */
  readonly getConsoleUrl?: ConsolePageComposer;
  /** The host's one display module, by reference: a notice's record names and object labels. */
  readonly display: ApprovalDisplay;
}

export class ApprovalNotifier {
  private readonly engine: ApprovalEngine;
  private readonly logger?: ApprovalServiceOptions['logger'];
  private readonly systemContext: ExecutionContext;
  private readonly messagingSlot: () => ApprovalMessagingSurface | undefined;
  private readonly publicBaseUrl: string;
  private readonly getConsoleUrl?: ConsolePageComposer;
  private readonly display: ApprovalDisplay;
  /**
   * [#40628] Set once an e-mailed notice has gone out with a relative link
   * ({@link warnRelativeEmailLink}): the warning is said once per service.
   */
  private relativeEmailLinkWarned = false;

  constructor(deps: ApprovalNotifierDeps) {
    this.engine = deps.engine;
    this.logger = deps.logger;
    this.systemContext = deps.systemContext;
    this.messagingSlot = deps.messaging;
    this.publicBaseUrl = deps.publicBaseUrl;
    this.getConsoleUrl = deps.getConsoleUrl;
    this.display = deps.display;
  }

  /** The messaging surface the host's slot holds now; `undefined` while none is attached. */
  private get messaging(): ApprovalMessagingSurface | undefined {
    return this.messagingSlot();
  }

  /**
   * Best-effort notification fan-out — failures only log.
   *
   * The event's actor is `sys_notification.actor_id` (and, downstream, each
   * `sys_inbox_message.actor_id`), a `sys_user` lookup. So a caller hands in
   * the CONTEXT of the action — `actorContext` — never an actor string, and
   * the actor forwarded is the person that context vouches for
   * ({@link recordedActor}), or nothing (ADR-0118 D1). There is no string
   * input to pass a slot address or a machine sentinel through: an address the
   * caller acted under (`position:<p>`, an email) is not a person, and a
   * machine sweep vouches for nobody, so it passes no context at all.
   */
  async notify(input: {
    topic: string;
    audience: string[];
    /**
     * [#23284] The organization of the request the notification is about —
     * the request row's own `organization_id` (`requestOrg` while the request
     * opens). A REQUIRED key, `null` included, so no call site can send an
     * approval notification without having said whose it is: before it
     * existed every approval notification reached `sys_notification` with
     * `organization_id` NULL, a user-driven `approval.requested` included,
     * because nothing here passed one. ⛔ Never the actor's organization: an
     * approver acting from another organization does not move the request.
     */
    organizationId: string | null | undefined;
    dedupKey?: string;
    source?: { object: string; id: string };
    actorContext?: ExecutionContext;
  } & ApprovalNoticeInput): Promise<number> {
    // [#24978] The text is REQUIRED in one of its two shapes, each carrying the
    // catalog keys beside the literal (`approvalNotificationText` builds both),
    // so no call site can send an approval notification that only ever reads
    // in English.
    const { actorContext, organizationId, about, text, payload: built, keyedText, ...event } = input;
    const organization =
      organizationId != null && String(organizationId) !== '' ? String(organizationId) : undefined;
    const named = event.audience.filter(a => a && !a.includes(':'));
    if (!this.messaging || !named.length) return 0;
    // [ADR-0093 D8.1] Whoever gets a request's notices is a member of its
    // organization, a person whose slot is stored as their e-mail address
    // included. The slot stays as it is: this is about who is told.
    const outside = await addressesOutsideOrganization(
      { engine: this.engine, logger: this.logger, systemContext: this.systemContext }, named, organization,
    );
    const audience = named.filter(a => !outside.has(a));
    if (!audience.length) return 0;
    const person = actorContext ? recordedActor(actorContext) : null;
    // [#26181] A notice about a record goes out once per NAME its recipients
    // read for it: the recipients who read the same name share one emit, and a
    // recipient never receives a text built around another recipient's title.
    const parts: Array<{ audience: string[]; payload: ApprovalNotificationPayload; keyedText: ApprovalKeyedText }> = [];
    if (about && text) {
      const names = await this.display.subjectNamesFor(about, audience, organization);
      const byName = new Map<string, string[]>();
      for (const recipient of audience) {
        const name = names.get(recipient) ?? about.recordId;
        byName.set(name, [...(byName.get(name) ?? []), recipient]);
      }
      const label = this.display.objectLabelOf(about.object);
      for (const [name, recipients] of byName) {
        parts.push({ audience: recipients, ...approvalNotice(text(subjectParams(about.object, label, name))) });
      }
    } else if (built && keyedText) {
      parts.push({ audience, payload: built, keyedText });
    }
    let notified = 0;
    for (const part of parts) {
      // Deep-link the inbox (#2678 P1.5): a notification about one request should
      // land on that request, not the bare inbox. Rewritten centrally so every
      // call site — and any future one — inherits it; the query param is read by
      // the console inbox to auto-open the drawer.
      let payload = part.payload;
      if (
        payload.actionUrl === '/system/approvals'
        && event.source?.object === 'sys_approval_request'
        && event.source.id
      ) {
        const actionUrl = `/system/approvals?request=${encodeURIComponent(event.source.id)}`;
        if (EMAILED_APPROVAL_TOPICS.has(event.topic)) this.warnRelativeEmailLink();
        payload = {
          ...payload,
          actionUrl,
          // [#30509] The e-mail's link: only the notices that go by e-mail carry it.
          // [#34862] A Console page, so under the Console's mount as well.
          ...(EMAILED_APPROVAL_TOPICS.has(event.topic)
            ? { approvalUrl: consolePageLink(this.publicBaseUrl, this.getConsoleUrl, actionUrl) }
            : {}),
        };
      }
      // A dedup key names ONE event: a notice split per name keys each part by
      // its first recipient, so messaging never folds one part into another.
      const dedupKey = event.dedupKey && parts.length > 1 ? `${event.dedupKey}-${part.audience[0]}` : event.dedupKey;
      try {
        await this.messaging.emit({
          severity: 'info', ...event, payload, keyedText: part.keyedText, audience: part.audience,
          // [#30509] The approval lifecycle's own notices also go by e-mail;
          // every other approval topic stays inbox-only. Preferences filter as
          // for any channel. [#34730, #41627] A request also goes to every chat
          // channel the composition mounts (`chatChannels`), each reaching an
          // approver who linked their account there (anyone else is skipped,
          // not failed).
          ...(EMAILED_APPROVAL_TOPICS.has(event.topic)
            ? {
              channels: [
                ...APPROVAL_EMAIL_CHANNELS,
                ...(event.topic === 'approval.requested' ? this.chatChannels() : []),
              ],
            }
            : {}),
          ...(dedupKey ? { dedupKey } : {}),
          ...(person ? { actorId: person } : {}),
          ...(organization ? { organizationId: organization } : {}),
        });
        notified += part.audience.length;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] notification failed', {
          topic: event.topic, error: err?.message ?? String(err),
        });
      }
    }
    return notified;
  }
  /**
   * [#41627] The chat channels an `approval.requested` notice also goes to:
   * the ids the messaging service lists as mounted chat channels right now
   * (`getChatChannels`, each channel's own `kind: 'chat'` declaration), so this
   * module names no vendor. Read per send, never kept: a chat channel whose
   * transport arrives after boot is asked from the next request on. Only
   * MOUNTED ones are listed, so a composition without a chat channel asks for
   * none and no refusal is logged on every request.
   *
   * A messaging service without the reader, or one whose reader throws or
   * answers no list, is asked for no chat channel: the request still goes to
   * the inbox and by e-mail. An id already on the e-mail list is not repeated.
   */
  private chatChannels(): string[] {
    let listed: unknown;
    try {
      listed = this.messaging?.getChatChannels?.();
    } catch (err: any) {
      this.logger?.warn?.('[approvals] chat channel list unreadable; notifying by inbox and e-mail only', {
        error: err?.message ?? String(err),
      });
      return [];
    }
    if (!Array.isArray(listed)) return [];
    const chat: string[] = [];
    for (const id of listed) {
      if (typeof id === 'string' && id && !APPROVAL_EMAIL_CHANNELS.includes(id) && !chat.includes(id)) chat.push(id);
    }
    return chat;
  }
  /**
   * [#40628] Warn, once per service, when an approval e-mail is about to carry
   * a relative link: the deployment's public origin resolved to nothing, so a
   * mail client cannot open the link.
   *
   * Said HERE, at the first e-mailed notice, and not at boot: a stack that
   * opens no approval request sends no approval e-mail, so a boot warning
   * there (every new project's dev boot and test run) names a problem the
   * deployment does not have. An address that is set but unusable is still
   * warned of at boot by the plugin, naming the variable
   * (`ApprovalsServicePlugin.start`).
   */
  private warnRelativeEmailLink(): void {
    if (this.publicBaseUrl || this.relativeEmailLinkWarned) return;
    this.relativeEmailLinkWarned = true;
    this.logger?.warn?.(
      'ApprovalsServicePlugin: no public base URL — this approval e-mail, and every one after it, links to the '
      + 'request with a relative URL, which a mail client cannot open. Set OS_BASE_URL to this '
      + 'deployment\'s address.',
    );
  }

  /**
   * [#24753] Tell the submitter how their approval ended. A send-back
   * (`approval.returned`) and a question (`approval.request_info`) already
   * reached them; the decision itself reached no one, so a submitter learned
   * their request was approved or rejected only by opening the inbox.
   *
   * ONE TOPIC PER OUTCOME — `approval.approved`, `approval.rejected`. Every
   * topic in the `approval.*` vocabulary names what happened to the request
   * (`requested`, `returned`, `reassigned`, `escalated`), and these two are the
   * request's own terminal statuses, as `returned` is. So the payload stays the
   * closed {@link ApprovalNotificationPayload} with no outcome field, and the
   * preference matrix — matched on the exact topic or `*` — can mute one
   * outcome and keep the other.
   *
   * The shape is the sibling notices': addressed to the request's own
   * `submitter_id`, the record named by `ApprovalDisplay.subjectNamesFor`
   * (#23556), a non-empty body (#21847), deep-linked to the request by
   * `notify()`, the decider as the actor. The body is one English sentence,
   * like every approval notification — none of them reads the caller's locale;
   * the decider's comment, when they wrote one, follows it as its own paragraph.
   *
   * Told nothing:
   *  - a submitter who made the decision themselves — they already know;
   *  - anyone, when the decision ENDS A STEP and not the process: a resume that
   *    opened a further approval step on the run that carries the request's
   *    record (the next approval node down the edge this decision took, in the
   *    same run or, past a `subflow` child, in its parent; #37806) leaves the
   *    outcome to that step's decision. Measured after the resume, never read off the graph, because a
   *    decision gateway can skip a later step and only the run knows whether it
   *    did. A co-sign vote that leaves the request pending never gets here;
   *  - anyone, for an outcome the decided step leaves to its flow
   *    (`outcomeNotice`, #45520; {@link flowTellsOutcome}): the flow's own
   *    `notify` step tells them, and the platform does not check that it did.
   *    The DECIDED step's setting counts, because its edge is the one that
   *    leads there. The rejection at the revision limit has its own notice,
   *    sent by `ApprovalService.sendBack`, which asks the same;
   *  - anyone, for the SLA sweep's auto-decision (`ApprovalService.decideAndResume`).
   *
   * Best-effort like every `notify()`: the decision is durable before this runs,
   * so nothing here can fail it.
   */
  async notifyDecisionOutcome(
    request: ApprovalRequestRow,
    decision: 'approve' | 'reject',
    comment: string | undefined,
    context: ExecutionContext,
  ): Promise<void> {
    const submitter = request.submitter_id != null ? String(request.submitter_id) : '';
    if (!submitter || recordedActor(context) === submitter) return;
    if (request.flow_run_id) {
      let nextStepOpened: boolean;
      try {
        // [#37806] Across the run that carries the record (ADR-0162 Execution
        // item 7), never the decided request's own run alone: a step decided
        // in a `subflow` child hands the next step to its parent, which opens
        // it under the PARENT's run id. The child inherits the parent's record
        // run, so one probe sees both. A `map` item whose item is a record
        // carries its own, so its outcome does not wait for the next item: "over"
        // is judged for each record. The served row does not carry the column,
        // so it is read off the stored row; a request opened before requests
        // recorded it falls back to its own run, as before.
        const own = await this.engine.find('sys_approval_request', {
          where: { id: request.id }, fields: ['record_run_id', 'node_config_json'], limit: 1, context: this.systemContext,
        });
        const stored = Array.isArray(own) ? own[0] : undefined;
        if (flowTellsOutcome(stored?.node_config_json, decision)) return;
        const recordRunId = stored?.record_run_id;
        const where = recordRunId
          ? { record_run_id: String(recordRunId), status: 'pending' }
          : { flow_run_id: request.flow_run_id, status: 'pending' };
        const next = await this.engine.find('sys_approval_request', {
          where, fields: ['id'], limit: 1, context: this.systemContext,
        });
        nextStepOpened = Array.isArray(next) && next.length > 0;
      } catch (err: any) {
        this.logger?.warn?.('[approvals] could not tell whether a decision ended its approval process — its submitter is not told the outcome', {
          request: request.id, run: request.flow_run_id, error: err?.message ?? String(err),
        });
        return;
      }
      if (nextStepOpened) return;
    }
    const approved = decision === 'approve';
    const note = comment?.trim();
    // [#24978] The decider's comment, when there is one, rides under the
    // sentence as written — a hole of its own, never translated.
    await this.notify({
      topic: approved ? 'approval.approved' : 'approval.rejected',
      organizationId: request.organization_id,
      audience: [submitter],
      actorContext: context,
      source: { object: 'sys_approval_request', id: request.id },
      about: { object: request.object_name, recordId: request.record_id },
      text: (subject) => approvalNotificationText({
        title: approved ? 'approvalApprovedTitle' : 'approvalRejectedTitle',
        body: note
          ? (approved ? 'approvalApprovedWithCommentBody' : 'approvalRejectedWithCommentBody')
          : (approved ? 'approvalApprovedBody' : 'approvalRejectedBody'),
        params: note ? { ...subject, comment: note } : subject,
      }),
    });
  }
  /**
   * [#40763] Tell the approvers a recall took a request away from, and take
   * the notices that asked them to act on it off their bell.
   *
   * `slate` is the request's pending slate as it stood before the recall
   * emptied it: each concrete approver on it (a user id or an e-mail, never a
   * `type:value` literal, which names no one) is told once, by
   * `approval.recalled`, with a sentence naming the record and the person who
   * recalled it (the submitter, or the administrator whose override recalled
   * it; no person for a system recall). The recaller is not told about their
   * own recall.
   *
   * Then every notice of {@link ACT_ON_REQUEST_TOPICS} about the request is
   * marked read for each of them through the messaging service's mark-read
   * door, so the request no longer counts in their badge: a notice they were
   * not sent writes nothing there. A messaging service without that door, or
   * a store with no notification events, leaves the bell as it was.
   *
   * `submitter` is the person who submitted the request, handed when it was
   * taken back through an arm other than the submitter's own: a colleague's
   * (#46496, the step's `recallBy: 'record_editors'`) or the override's
   * (#39770, an administrator). They are told by the same topic with a sentence
   * of their own, ⛔ whatever the step's `outcomeNotice` says, which is about a
   * decision. Where they were an approver as well they get that sentence alone.
   * Their sentence names the person who recalled it, so a recall that no person
   * stands behind (a system context) sends it to no one, and a submitter who is
   * the recaller is not told: such a submitter hears only what an approver
   * hears, where they were one.
   *
   * A recall from the revise window is the submitter's own (the other arms
   * reach a pending request only) and has no pending slate (the send-back
   * emptied it), so it tells no one. Best-effort like every `notify()`: the
   * recall is durable before this runs, so nothing here can fail it.
   */
  async notifyRecall(
    request: {
      readonly id: string; readonly object_name: string; readonly record_id: string;
      readonly organization_id?: string | null;
    },
    slate: readonly string[],
    context: ExecutionContext,
    submitter?: string,
  ): Promise<void> {
    const actor = recordedActor(context);
    const approvers = [...new Set(slate.filter((a) => a && !a.includes(':') && a !== actor))];
    const told = actor && submitter && submitter !== actor ? submitter : undefined;
    if (!approvers.length && !told) return;
    let person: string | undefined;
    if (actor) {
      try {
        person = (await this.display.resolveUserNames([actor])).get(actor) || actor;
      } catch {
        person = actor;
      }
    }
    for (const receiver of new Set(told ? [told, ...approvers] : approvers)) {
      await this.notify({
        topic: 'approval.recalled',
        organizationId: request.organization_id,
        audience: [receiver],
        actorContext: context,
        source: { object: 'sys_approval_request', id: request.id },
        dedupKey: `approval-recalled-${request.id}-${receiver}`,
        about: { object: request.object_name, recordId: request.record_id },
        text: (subject) => approvalNotificationText(person
          ? receiver === told
            ? { title: 'approvalRecalledTitle', body: 'approvalRecalledForSubmitterBody', params: { ...subject, person } }
            : { title: 'approvalRecalledTitle', body: 'approvalRecalledBody', params: { ...subject, person } }
          : { title: 'approvalRecalledTitle', body: 'approvalRecalledNoActorBody', params: subject }),
      });
    }
    if (approvers.length) await this.markActNoticesRead(request.id, approvers);
  }

  /**
   * [#40977] Take the act-on notices off the bell of every approver a decision
   * or a reassignment took off a request's slate: each concrete approver on
   * `before` (never a `type:value` literal, which names no one) who is not on
   * `after` and not in `keep`. An approver still on the slate keeps their
   * notices unread. Silent: it sends nothing. Best-effort like
   * {@link ApprovalNotifier.notifyRecall}: the slate change is durable before
   * this runs.
   */
  async clearActNoticesOfLeavers(
    requestId: string,
    before: readonly string[],
    after: readonly string[],
    keep: readonly (string | null | undefined)[] = [],
  ): Promise<void> {
    const stays = new Set<string>([...after, ...keep.filter((k): k is string => !!k)]);
    const left = [...new Set(before.filter((a) => a && !a.includes(':') && !stays.has(a)))];
    await this.markActNoticesRead(requestId, left);
  }

  /**
   * [#40763] Mark every notice of {@link ACT_ON_REQUEST_TOPICS} about
   * `requestId` read for each of `people`, through the messaging service's
   * mark-read door (`MessagingService.markRead`, the
   * `INotificationService.markRead` contract). The events are read off
   * `sys_notification` by the request they name (`source_object` /
   * `source_id`), as the system. Best-effort: a failure only logs.
   */
  private async markActNoticesRead(requestId: string, people: readonly string[]): Promise<void> {
    const messaging = this.messaging;
    if (!people.length || !offersMarkRead(messaging)) return;
    try {
      const events = await this.engine.find('sys_notification', {
        where: {
          source_object: 'sys_approval_request', source_id: requestId,
          topic: { $in: [...ACT_ON_REQUEST_TOPICS] },
        },
        fields: ['id'], context: this.systemContext,
      });
      const ids = (Array.isArray(events) ? events : []).map((e: any) => String(e?.id ?? '')).filter(Boolean);
      if (!ids.length) return;
      for (const person of people) await messaging.markRead(person, ids);
    } catch (err: any) {
      this.logger?.warn?.('[approvals] could not mark the act-on notices about a request read', {
        request: requestId, error: err?.message ?? String(err),
      });
    }
  }

  /**
   * [#34862] The action-link pages' "Open the Approvals Inbox" link: the
   * Console's inbox under the approval links' base and the Console's mount,
   * built as the plugin's raw-app mount builds it (`consolePageLink`), so the
   * two doors still answer the same bytes.
   */
  approvalsInboxLink(): string {
    return consolePageLink(this.publicBaseUrl, this.getConsoleUrl, APPROVALS_INBOX_PATH);
  }
}
