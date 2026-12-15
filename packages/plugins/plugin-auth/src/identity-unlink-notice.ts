// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The notice a person receives when an administrator removes one of their
 * linked sign-in methods (ADR-0166 D5, `admin-unlink-account.ts`): topic
 * `auth.identity_unlinked`, one messaging emit on the in-app inbox and email,
 * as the approvals plugin sends its lifecycle notices
 * (`plugin-approvals/src/approval-service/approval-notifier.ts`). A person's
 * own unlink sends none: they did it.
 *
 * ## What it says
 *
 * A title and a body that name the provider by the name its sign-in button
 * shows (`provider-display-name.ts`), as catalog keys of this package's bundle
 * (`translations/identity-unlink-notice.ts`) rendered in the person's
 * language at delivery, with the English text as the literal fallback. ⛔ No
 * administrator's name, no identity address, token or provider answer: the
 * notice tells the person what they can no longer do, and the audit row
 * (`identity_unlinked`, actor = the administrator) records who did it.
 *
 * ## Which organisation it is stamped with
 *
 * Messaging is organisation-scoped: an in-app message reaches members of its
 * own organisation only, and the recipient's delivery preferences are read in
 * it (`service-messaging` `emit`, step 3). The notice is stamped with the
 * organisation a new session of the person makes active (ADR-0093 D9,
 * `auth-manager-database-hooks.ts#selectActiveOrg`): the one they own, else
 * their first membership, read with the system context. So:
 *
 *  - a person with one membership, on any tenancy (a walled `isolated`
 *    deployment included), is told in it;
 *  - a person in several organisations is told once, in that one;
 *  - a person who is a member of no organisation, or whose membership cannot
 *    be read, is not told: there is no organisation whose members they are,
 *    so no emit is made, and the unlink answers `notified: false` with one
 *    `warn` naming why.
 *
 * ## A notice that fails never fails the unlink
 *
 * The binding is gone by the time the notice is sent. No messaging service,
 * an emit that throws, or one that resolves no recipient answers `notified:
 * false` and is reported once at `warn`; the unlink itself answers 200.
 *
 * ## The topic
 *
 * Described to the messaging service's topic registry on `kernel:ready`
 * ({@link registerIdentityUnlinkNotificationTopic}), feature-detected like
 * the auth SMS topics (`phone-sms-notification-topics.ts`), so an
 * administrator can pick it for an organisation's own template row. It is
 * not mandatory: a person who mutes the topic is not told, unless the host
 * lists it in the messaging service's `mandatoryTopics`.
 */

import type { NotificationTopicDescriptor, NotificationTopicText } from '@objectstack/service-messaging';
import { withSystemReadContext } from './objectql-adapter.js';
import {
  enIdentityUnlinkNoticeMessages as EN,
  type IdentityUnlinkNoticeMessageId,
} from './translations/identity-unlink-notice.js';

/** The topic the notice is emitted under. */
export const IDENTITY_UNLINKED_TOPIC = 'auth.identity_unlinked';

/** The channels the notice requests, in one emit. */
export const IDENTITY_UNLINKED_CHANNELS: readonly string[] = Object.freeze(['inbox', 'email']);

function text(id: IdentityUnlinkNoticeMessageId): Required<NotificationTopicText> {
  return { key: `messages.${id}`, fallback: EN[id] };
}

/** The topic, its name, when it fires and the one variable it sends. */
export const IDENTITY_UNLINK_NOTIFICATION_TOPICS = [
  {
    topic: IDENTITY_UNLINKED_TOPIC,
    label: text('authIdentityUnlinkedTopicLabel'),
    description: text('authIdentityUnlinkedTopicDescription'),
    variables: [{ name: 'providerName', description: text('authIdentityUnlinkedProviderNameVariable') }],
  },
] as const satisfies readonly NotificationTopicDescriptor[];

/** The logger slice this module reports on. */
export interface IdentityUnlinkNoticeLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Register {@link IDENTITY_UNLINK_NOTIFICATION_TOPICS} on `messaging` when it
 * offers the member. Returns whether it was registered; a refusal is logged
 * at `warn`, and the notice is sent either way.
 */
export function registerIdentityUnlinkNotificationTopic(messaging: unknown, logger: IdentityUnlinkNoticeLogger): boolean {
  const registrar = messaging as { registerNotificationTopics?: unknown } | null | undefined;
  if (!registrar || typeof registrar !== 'object' || typeof registrar.registerNotificationTopics !== 'function') {
    return false;
  }
  try {
    (registrar.registerNotificationTopics as (d: readonly NotificationTopicDescriptor[]) => void).call(
      registrar,
      IDENTITY_UNLINK_NOTIFICATION_TOPICS,
    );
    return true;
  } catch (err) {
    logger.warn(
      'Auth: the "sign-in method removed by an administrator" topic was NOT described to the messaging service — '
        + 'the notice is still sent, but the template topic picker does not offer this topic',
      { error: err instanceof Error ? err.message : String(err) },
    );
    return false;
  }
}

/**
 * The messaging slice the notice is sent through (`MessagingService.emit`),
 * declared here structurally so plugin-auth takes no runtime dependency on
 * the messaging service.
 */
export interface IdentityUnlinkMessagingSurface {
  emit(input: {
    topic: string;
    audience: string[];
    payload: Record<string, unknown>;
    keyedText: { titleKey: string; bodyKey: string; params: Record<string, string> };
    severity: 'info' | 'warning';
    channels: string[];
    dedupKey: string;
    source: { object: string; id: string };
    actorId: string;
    organizationId: string;
  }): Promise<unknown>;
}

/** The data-engine slice the organisation is read through. */
interface MemberReader {
  findOne(object: string, query: { where: Record<string, unknown> }): Promise<{ organization_id?: unknown } | null | undefined>;
}

/**
 * The organisation the notice is stamped with (module note): the person's
 * owned organisation, else their first membership; `undefined` when they hold
 * none. Throws when the membership cannot be read.
 */
export async function noticeOrganizationOf(engine: unknown, userId: string): Promise<string | undefined> {
  if (!engine || typeof (engine as { findOne?: unknown }).findOne !== 'function') {
    throw new Error('no data engine is composed');
  }
  const reader = withSystemReadContext(engine as never) as unknown as MemberReader;
  const owned = await reader.findOne('sys_member', { where: { user_id: userId, role: 'owner' } });
  const row = owned?.organization_id ? owned : await reader.findOne('sys_member', { where: { user_id: userId } });
  const id = row?.organization_id;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

export interface IdentityUnlinkNoticeInput {
  /** The person whose binding was removed: the notice's only recipient. */
  userId: string;
  /** The removed `sys_account` row's id: the notice's dedup key, one unlink one notice. */
  accountId: string;
  /** The provider's display name. */
  providerName: string;
  /** The administrator who removed it, as the notification's actor. */
  actorId: string;
}

/** Whether the notice went out, and why not when it did not. */
export type IdentityUnlinkNoticeOutcome =
  | { notified: true }
  | { notified: false; reason: 'no-messaging' | 'no-organization' | 'organization-unread' | 'no-recipient' | 'emit-failed' };

/** What an `EmitResult` says reached a channel: delivered now, or accepted into the outbox. */
function reachedAChannel(result: unknown): boolean {
  if (!result || typeof result !== 'object') return true;
  const r = result as { delivered?: unknown; enqueued?: unknown; deduped?: unknown };
  if (r.deduped === true) return true;
  if (typeof r.delivered !== 'number' && typeof r.enqueued !== 'number') return true;
  return Number(r.delivered ?? 0) + Number(r.enqueued ?? 0) > 0;
}

/**
 * Send the notice (module note). Never throws: every way it can fail answers
 * `notified: false` and is reported once at `warn`.
 */
export async function sendIdentityUnlinkNotice(
  deps: { messaging: IdentityUnlinkMessagingSurface | undefined; engine: unknown; logger?: IdentityUnlinkNoticeLogger },
  input: IdentityUnlinkNoticeInput,
): Promise<IdentityUnlinkNoticeOutcome> {
  const notTold = (reason: Exclude<IdentityUnlinkNoticeOutcome, { notified: true }>['reason'], why: string, error?: unknown) => {
    deps.logger?.warn(
      `[AuthPlugin] admin unlink of a ${input.providerName} sign-in method from user ${input.userId}: the person was `
        + `NOT told (${why}). The sign-in method was removed.`,
      error !== undefined ? { error: error instanceof Error ? error.message : String(error) } : undefined,
    );
    return { notified: false as const, reason };
  };
  if (!deps.messaging || typeof deps.messaging.emit !== 'function') {
    return notTold('no-messaging', 'no messaging service is composed');
  }
  let organizationId: string | undefined;
  try {
    organizationId = await noticeOrganizationOf(deps.engine, input.userId);
  } catch (error) {
    return notTold('organization-unread', 'their organisation membership could not be read', error);
  }
  if (!organizationId) {
    return notTold('no-organization', 'they are a member of no organisation, so no in-app message or email can reach them');
  }
  const params = { providerName: input.providerName };
  const title = EN.authIdentityUnlinkedTitle;
  const body = EN.authIdentityUnlinkedBody.split('{{providerName}}').join(input.providerName);
  try {
    const result = await deps.messaging.emit({
      topic: IDENTITY_UNLINKED_TOPIC,
      audience: [input.userId],
      payload: { title, body, providerName: input.providerName },
      keyedText: {
        titleKey: 'messages.authIdentityUnlinkedTitle',
        bodyKey: 'messages.authIdentityUnlinkedBody',
        params,
      },
      severity: 'warning',
      channels: [...IDENTITY_UNLINKED_CHANNELS],
      dedupKey: `${IDENTITY_UNLINKED_TOPIC}:${input.accountId}`,
      source: { object: 'sys_user', id: input.userId },
      actorId: input.actorId,
      organizationId,
    });
    if (!reachedAChannel(result)) {
      return notTold('no-recipient', `no channel accepted the notice in organisation ${organizationId}`);
    }
    return { notified: true };
  } catch (error) {
    return notTold('emit-failed', 'the messaging service refused the notice', error);
  }
}
