/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The actor line of a write a connected application made for a person
 * (objectstack#42850): 「Claude（以 Priya Shah 身份）」, "Claude (as Priya Shah)".
 *
 * A person connects an assistant over OAuth and it writes as that person, so
 * `actor_id` / `actor_name` are the person's and the row read as a change they
 * made themselves. plugin-audit records the application on the row's
 * `metadata`: `performed_by` (the OAuth client id), `on_behalf_of` (the person)
 * and `performed_by_client_name` (the application's name, as the writer read
 * it). An AI employee's write is a different performer with its own line; see
 * `activityAgentPerformer` in `./recordActivityFeed`.
 */
import { interpolateNames } from '@object-ui/i18n';
import type { FeedItem } from '@object-ui/types';
import type { SysActivityRow } from './recordActivityFeed';

/**
 * The translated texts of a connected application's actor line: `app` with
 * `{{app}}` and `{{user}}`, the translated `detail.connectedAppActor`;
 * `unnamedApp`, the translated `detail.connectedApp`, the words that stand in
 * `{{app}}` for a row that names no application.
 */
export interface ConnectedAppActorTemplates {
  app?: string;
  unnamedApp?: string;
}

/** English texts of {@link ConnectedAppActorTemplates}. */
export const CONNECTED_APP_ACTOR_FALLBACK = '{{app}} (as {{user}})';
export const CONNECTED_APP_FALLBACK = 'Connected app';

/** Any of these beside `performed_by` says an in-product agent performed the write, not an application. */
const AGENT_KEYS = ['agent_run_id', 'conversation_id', 'confirmation_id', 'performed_by_name'] as const;

/**
 * The application that performed this row's write for the person in `actor_id`,
 * or `null` when none did.
 *
 * `name` is absent on a row written before the name was recorded, and on one
 * whose application the writer could not read: the caller says "Connected
 * app", never the client id. A row with `performed_by` and no agent key is
 * read as an application's; the spec notes that a row alone cannot always tell
 * it from an in-product agent whose conversation the server did not resolve.
 *
 * The person must be on the row (`on_behalf_of`, which the writer always
 * stamps beside a client acting for someone): the application picks its own
 * name when it registers, so the name is shown beside a person and never in
 * the place of one.
 *
 * Only a row the platform wrote is read this way. An entry app code added
 * (`ctx.activity.append`) carries the `origin` the door stamped and may spell
 * any of these keys, so it keeps its plain actor line: an app cannot credit
 * its entry to a connected assistant.
 */
export function activityConnectedApp(row: SysActivityRow): { name?: string } | null {
  if (typeof row?.origin === 'string' && row.origin.trim()) return null;
  const raw = row?.metadata;
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const meta = parsed as Record<string, unknown>;
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  if (!text(meta.performed_by) || !text(meta.on_behalf_of)) return null;
  if (AGENT_KEYS.some((key) => text(meta[key]))) return null;
  const name = text(meta.performed_by_client_name);
  return name ? { name } : {};
}

/**
 * The line itself: `templates.app` (else {@link CONNECTED_APP_ACTOR_FALLBACK})
 * with the application's name, or `templates.unnamedApp` (else
 * {@link CONNECTED_APP_FALLBACK}), and `user` filled in. A template that lost
 * either hole is not used: the line names both or it is not this line.
 */
export function composeConnectedAppActor(
  templates: ConnectedAppActorTemplates | undefined,
  app: { name?: string },
  user: string,
): string {
  const given = templates?.app;
  const pattern = given?.includes('{{app}}') && given.includes('{{user}}') ? given : CONNECTED_APP_ACTOR_FALLBACK;
  return interpolateNames(pattern, { app: app.name ?? (templates?.unnamedApp || CONNECTED_APP_FALLBACK), user });
}

/**
 * What a feed item carries beyond {@link FeedItem} when its `actor` names a
 * performer beside the person: a connected application, or an AI employee.
 * Package-local hand-off, never authored: `activityRowToFeedItem` and
 * `auditEntriesToFeedItems` write it, the timeline reads it through
 * {@link actorNamesPerformer} to draw the line so the person stays readable.
 */
export interface PerformerActorFacts {
  actorNamesPerformer?: true;
}

/** Whether the item's `actor` names a performer beside the person. An item with a run is an AI employee's. */
export function actorNamesPerformer(item: FeedItem): boolean {
  return !!item.agentRun || (item as FeedItem & PerformerActorFacts).actorNamesPerformer === true;
}
