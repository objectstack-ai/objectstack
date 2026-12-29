/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list the `notification-topic` / `notification-channel` faces offer: the
 * messaging service's preference options door,
 * `GET /api/v1/messaging/preference-options` (service-messaging
 * `preference-options-routes.ts`). It answers `{ topics, channels,
 * templateChannels }`, each a list of `{ value, wildcard, … }`; `topics` and
 * `channels` lead with the `'*'` entry, and a channel also says whether the
 * deployment can send on it (`configured`). `templateChannels` is exactly the
 * values a notification TEMPLATE's `channel` accepts (no `'*'`), which the
 * channel face offers on that object's record form instead of `channels`.
 *
 * The read rides the host's AUTHENTICATED fetch, `SchemaRendererContext.apiFetch`,
 * and only that: a surface whose host supplies none offers no list, and the
 * face is the plain text box. One request per fetch function for the page
 * session, shared by every field that draws from it (a preference form holds a
 * topic and a channel); a failed read is not kept, so the next field that
 * mounts asks again.
 *
 * The list is a SUGGESTION, never a closed set: the server stores any value an
 * administrator types. So an answer that cannot be read as the door's shape is
 * a failure like any other, and the face falls back to the plain text box.
 * Each list is read on its own from the one shared answer: a list the answer
 * does not carry fails the field that asked for it, and no other.
 *
 * A topic a platform feature registered also carries its `label`, its
 * `description` and, when the sender declared them, the `variables` a template
 * for it may use (ruling 7409753977 on #39412, D; the door's
 * `PreferenceTopicOption`). They are read as the door serves them, in whatever
 * language it answers: nothing is translated or listed here. `variables`
 * absent and `variables: []` are kept apart: absent means the sender declared
 * none, so the generic ones apply; `[]` means it declared that it sends none.
 */

import type { ApiFetch } from '@object-ui/react';
import type { RegistryItemHeader } from './registryCatalog.js';

/** The door the list is read from. */
export const PREFERENCE_OPTIONS_URL = '/api/v1/messaging/preference-options';

/** Which of the door's lists a field offers. */
export type PreferenceList = 'topics' | 'channels' | 'templateChannels';

/** One listed value: the value stored, and what the door says about it. */
export interface PreferenceOptionItem extends RegistryItemHeader {
  /** `true` on the `'*'` entry alone. */
  wildcard: boolean;
  /** `false` on a channel the deployment cannot send on right now; `true` otherwise. */
  configured: boolean;
  /** When a registered topic fires, as its sending feature registered it; absent otherwise. */
  description?: string;
  /**
   * The payload members a template for a registered topic may use. Absent
   * where the sender declared none (the generic variables apply); `[]` where it
   * declared that it sends none.
   */
  variables?: PreferenceTopicVariable[];
}

/** One payload member a template for a registered topic may use (`{{ name }}` / `{{ payload.name }}`). */
export interface PreferenceTopicVariable {
  name: string;
  description: string;
}

function listOf(raw: unknown, list: PreferenceList): PreferenceOptionItem[] {
  if (!Array.isArray(raw)) throw new Error(`GET ${PREFERENCE_OPTIONS_URL} answered no ${list} list.`);
  const items: PreferenceOptionItem[] = [];
  for (const entry of raw) {
    const value = (entry as { value?: unknown } | null)?.value;
    if (typeof value !== 'string' || value === '') continue;
    const { wildcard, configured, label, description, variables } = entry as {
      wildcard?: unknown;
      configured?: unknown;
      label?: unknown;
      description?: unknown;
      variables?: unknown;
    };
    const item: PreferenceOptionItem = { name: value, wildcard: wildcard === true, configured: configured !== false };
    if (typeof label === 'string' && label !== '') item.label = label;
    if (typeof description === 'string' && description !== '') item.description = description;
    if (Array.isArray(variables)) item.variables = variablesOf(variables);
    items.push(item);
  }
  return items;
}

/** A registered topic's declared variables: each entry that names a member, in the door's order. */
function variablesOf(raw: readonly unknown[]): PreferenceTopicVariable[] {
  const out: PreferenceTopicVariable[] = [];
  for (const entry of raw) {
    const { name, description } = (entry ?? {}) as { name?: unknown; description?: unknown };
    if (typeof name !== 'string' || name === '') continue;
    out.push({ name, description: typeof description === 'string' ? description : '' });
  }
  return out;
}

/** The door's answer, its lists not yet read. */
type PreferenceAnswer = Partial<Record<PreferenceList, unknown>>;

async function readPreferenceAnswer(doFetch: ApiFetch): Promise<PreferenceAnswer> {
  const res = await doFetch(PREFERENCE_OPTIONS_URL, {
    headers: { accept: 'application/json' },
    credentials: 'include',
  });
  if (!res.ok) throw new Error(`GET ${PREFERENCE_OPTIONS_URL} answered ${res.status}.`);
  const body = (await res.json()) as { data?: PreferenceAnswer } | null;
  return body?.data ?? {};
}

const answers = new WeakMap<ApiFetch, Promise<PreferenceAnswer>>();

/** The door's answer through `doFetch`, one request shared with every other caller. */
function loadPreferenceAnswer(doFetch: ApiFetch): Promise<PreferenceAnswer> {
  const existing = answers.get(doFetch);
  if (existing) return existing;
  const request = readPreferenceAnswer(doFetch).catch((err: unknown) => {
    if (answers.get(doFetch) === request) answers.delete(doFetch);
    throw err;
  });
  answers.set(doFetch, request);
  return request;
}

/** Read one of the door's lists through `doFetch`, sharing the request with every other caller. */
export function loadPreferenceOptions(doFetch: ApiFetch, list: PreferenceList): Promise<PreferenceOptionItem[]> {
  return loadPreferenceAnswer(doFetch).then((answer) => listOf(answer[list], list));
}
