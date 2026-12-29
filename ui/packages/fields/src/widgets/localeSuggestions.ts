/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The list the `locale-tag` face suggests (objectstack#39660, analysis
 * 7408971705 (3)): the organization's Localization settings,
 * `GET /api/settings/localization` (service-settings `settings-routes.ts`).
 * One read answers both halves of what the face shows:
 *
 *  - the languages the deployment ships, which are the served options of the
 *    `locale` specifier (`localization-locale-options.ts`, the i18n service's
 *    locale list, each named in its own language; the manifest's declared
 *    table where the composition carries no i18n service);
 *  - the organization's language, which is `values.locale.value`, the value
 *    in effect. The settings service always serves the value in effect among
 *    the options, under its own spelling, so it is found there and listed
 *    first.
 *
 * The read rides the host's AUTHENTICATED fetch, `SchemaRendererContext.apiFetch`,
 * and only that. The page is gated (`setup.access`): a reader it refuses, a
 * failed read, or an answer that is not the page's shape is no list at all,
 * and the face is the plain text box, with no notice. One request per fetch
 * function for the page session, shared by every field that draws from it; a
 * failed read is not kept, so the next field that mounts asks again.
 *
 * The list is a SUGGESTION, never a closed set: the field stores any tag it
 * accepts today.
 */

import type { ApiFetch } from '@object-ui/react';

/** The page the list is read from. */
export const LOCALIZATION_SETTINGS_URL = '/api/settings/localization';

/** The specifier key whose options and value the face reads. */
const LOCALE_KEY = 'locale';

/** One suggested language: the tag stored, and the name it is shown by. */
export interface LocaleSuggestion {
  value: string;
  label: string;
  /** `true` on the organization's language alone, which is listed first. */
  organization: boolean;
}

function unreadable(what: string): Error {
  return new Error(`GET ${LOCALIZATION_SETTINGS_URL} answered no ${what}.`);
}

/** The page's answer, read: the served options of `locale`, the organization's first. */
export function localeSuggestionsOf(data: unknown): LocaleSuggestion[] {
  const { manifest, values } = (data ?? {}) as { manifest?: unknown; values?: unknown };
  const specifiers = (manifest as { specifiers?: unknown } | null | undefined)?.specifiers;
  if (!Array.isArray(specifiers)) throw unreadable('manifest');
  const spec = specifiers.find((entry) => (entry as { key?: unknown } | null)?.key === LOCALE_KEY) as
    | { options?: unknown }
    | undefined;
  if (!spec || !Array.isArray(spec.options)) throw unreadable(`${LOCALE_KEY} options`);

  const inEffect = ((values as Record<string, { value?: unknown } | undefined> | null | undefined)?.[LOCALE_KEY])
    ?.value;
  const organization = typeof inEffect === 'string' && inEffect !== '' ? inEffect : null;

  const out: LocaleSuggestion[] = [];
  for (const entry of spec.options) {
    const { value, label } = (entry ?? {}) as { value?: unknown; label?: unknown };
    if (typeof value !== 'string' || value === '' || out.some((s) => s.value === value)) continue;
    out.push({
      value,
      label: typeof label === 'string' && label !== '' ? label : value,
      organization: value === organization,
    });
  }
  const at = out.findIndex((s) => s.organization);
  if (at > 0) out.unshift(...out.splice(at, 1));
  return out;
}

async function readLocaleSuggestions(doFetch: ApiFetch): Promise<LocaleSuggestion[]> {
  const res = await doFetch(LOCALIZATION_SETTINGS_URL, {
    headers: { accept: 'application/json' },
    credentials: 'include',
  });
  if (!res.ok) throw new Error(`GET ${LOCALIZATION_SETTINGS_URL} answered ${res.status}.`);
  const body = (await res.json()) as { data?: unknown } | null;
  return localeSuggestionsOf(body?.data);
}

const answers = new WeakMap<ApiFetch, Promise<LocaleSuggestion[]>>();

/** The suggested languages through `doFetch`, one request shared with every other caller. */
export function loadLocaleSuggestions(doFetch: ApiFetch): Promise<LocaleSuggestion[]> {
  const existing = answers.get(doFetch);
  if (existing) return existing;
  const request = readLocaleSuggestions(doFetch).catch((err: unknown) => {
    if (answers.get(doFetch) === request) answers.delete(doFetch);
    throw err;
  });
  answers.set(doFetch, request);
  return request;
}
