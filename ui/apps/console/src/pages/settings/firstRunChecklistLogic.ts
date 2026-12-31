// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the first-run checklist on Home shows an administrator, and when a row
 * is done (objectstack#30206). The checklist replaces the dialog that asked for
 * the workspace timezone and default currency on the first screens
 * (objectui#11758, objectstack#28872); this module is that dialog's logic,
 * widened to every row.
 *
 * ## What the dialog's rulings still decide
 *
 * The director's ruling on objectui#11693 (B2) put a gate on the served display
 * zone: an administrator is asked, while `localization.timezone` is still the
 * manifest default, whether to set it to the browser's zone. Confirm writes
 * through the Settings page's own write path; decline writes nothing.
 * ⛔ Not taken: writing the browser's zone silently on sign-in. The first
 * administrator's browser would then decide the organization's clock with
 * nobody told, for `TODAY()`, report buckets and rendered datetimes alike.
 *
 * objectstack#28872 added the currency: `localization.currency` has no platform
 * default, and while no rung holds a value every code-less amount shows as a
 * plain number and nobody is told.
 *
 * Both still hold here. The browser only PRE-FILLS a row's fields; nothing is
 * written until the administrator presses the row's Confirm. A row that is not
 * done stays on the checklist, so an unset currency does not go unnoticed. What
 * changed is the form: a row on Home instead of a dialog at startup.
 *
 * ## Done is read from the real setting, never from a click
 *
 * Every row's `done` is computed from what the server answers: the resolved
 * settings values, the organization's name, its members and invitations. The
 * checklist keeps no record of which rows were "ticked". What it keeps, on this
 * device, is whether this administrator HID it ({@link dismissRecordKey}) and
 * what the server last answered ({@link ANSWERS_RECORD_PREFIX}).
 *
 * ## Required and optional rows
 *
 * The maintainer's ruling on objectstack#36739 (「基本信息合成一张表单一次保存；
 * 其余改可选」): the platform has ONE required row, the organization's basics
 * ({@link organizationBasics}: its name, language, country, time zone and
 * currency, saved together). Every other platform row ({@link OPTIONAL_ROWS})
 * is shown, says it is optional, still ticks itself from the real setting, and
 * never holds the checklist open: a customer who uses no AI, or an
 * administrator trying the product alone, can finish. A host adds its own
 * required rows through its profile (`firstRunChecklistProfile.ts`).
 *
 * The progress counts every row drawn, optional ones included ("2 of 5
 * done"); whether the checklist is finished is judged on the required rows
 * alone ({@link checklistCompletion}). The sidebar's entry is the one place
 * that waits for the optional rows too (`allDone`), so an optional row left
 * undone stays reachable from it.
 *
 * ## One offer
 *
 * Language, country and currency are all read from the browser's first
 * language (`browserLanguage`), so the three cannot contradict each other: the
 * country is that language's region and the currency is that region's. The
 * zone is the browser's own zone. Where the organization already stores a
 * language and no currency, the currency follows the stored language instead
 * ({@link currencySuggestion}, objectstack#46460).
 *
 * Kept apart from `FirstRunChecklist.tsx` so that module exports a component
 * only, and so every condition below is a pure function a test can drive
 * without rendering.
 *
 * @module
 */

import { ActionEngine, type ActionContext, type ActionDef } from '@object-ui/core';
import { currencyForLocale, isValueDomainMember } from '@objectstack/spec/browser-safe';
import { getSettingsNamespace, listSettingsManifests } from './api';
import {
  resolveLabel,
  type ResolvedSettingValue,
  type SettingsLiveValue,
  type SettingsManifest,
  type SettingsNamespacePayload,
  type Specifier,
} from './types';

/** The settings namespace that owns the workspace's regional defaults. */
export const LOCALIZATION_NAMESPACE = 'localization';

/** The settings namespace that owns outbound mail delivery. */
export const MAIL_NAMESPACE = 'mail';

/** The settings namespace that owns the built-in AI (Setup → AI & Embedder). */
export const AI_NAMESPACE = 'ai';

/** The `ai` key whose value in the running system the server states (`live.provider`). */
export const AI_PROVIDER_KEY = 'provider';

/** The `mail` key whose value in the running system the server states (`live.provider`). */
export const MAIL_PROVIDER_KEY = 'provider';

/** The key the localization cascade resolves the workspace's zone from. */
export const TIMEZONE_KEY = 'timezone';

/** The key a code-less amount takes its currency from. It has no platform default. */
export const CURRENCY_KEY = 'currency';

/** The workspace's default language. */
export const LOCALE_KEY = 'locale';

/** The workspace's default country, an ISO 3166-1 alpha-2 code. */
export const COUNTRY_KEY = 'default_country';

/**
 * The name plugin-auth gives the organization it creates for a deployment's
 * first owner (`ensure-default-organization.ts`, and the same literal in
 * `default-organization-invariant.ts`). Every invitee reads it until somebody
 * renames the organization (objectstack#30125 row 1), so a name still equal to
 * it is the one reading of "the company name was never set".
 * ⚠️ A copy of the server's literal: no test reads plugin-auth's source from
 * `ui/`, so a rename there must change this line too, or the row reads
 * "named" for an organization nobody named.
 */
export const DEFAULT_ORGANIZATION_NAME = 'Default Organization';

/** The rows the checklist can show, in the order it shows them. */
export type ChecklistRowId =
  | 'organization_basics'
  | 'mail'
  | 'invite'
  | 'assign_positions'
  | 'ai_provider'
  | 'connect_assistant';

/**
 * The rows an administrator may leave undone: shown, and marked optional, but
 * never what keeps the checklist open.
 *
 * `mail`, on the maintainer's ruling on objectstack#32643: a deployment whose
 * applications send no mail has nothing to set up, and a hosted tenant has no
 * transport of its own to set up, so a required mail row kept the checklist
 * open for good. A mail setup that delivers still reads done
 * ({@link isMailDelivering}).
 *
 * `invite`, `ai_provider` and `connect_assistant`, on the maintainer's ruling
 * on objectstack#36739: a lone administrator trying the product, or a customer
 * who uses no AI, could otherwise never finish. Each still reads done from the
 * real records, by the rules it always had.
 *
 * `assign_positions` (objectstack#47491) for the same reason: a lone
 * administrator has nobody to give a position to.
 */
export const OPTIONAL_ROWS: ReadonlySet<string> = new Set<ChecklistRowId>([
  'mail',
  'invite',
  'assign_positions',
  'ai_provider',
  'connect_assistant',
]);

/** Whether the checklist row `id` may be left undone ({@link OPTIONAL_ROWS}). */
export function isOptionalRow(id: string): boolean {
  return OPTIONAL_ROWS.has(id);
}

/** How far the checklist is along. */
export interface ChecklistCompletion {
  /** Rows shown that are done, optional ones included. */
  done: number;
  /** Rows shown, optional ones included. */
  total: number;
  /**
   * Every REQUIRED row shown is done (or none is shown): the checklist is
   * finished, whatever the optional rows say. Home's cards, which hide once
   * finished, read this.
   */
  complete: boolean;
  /**
   * Every row shown is done, optional ones included (or none is shown). The
   * sidebar's 「Initial setup n/m」 entry stays until this, so an optional row
   * left undone is still one press away.
   */
  allDone: boolean;
}

/**
 * The checklist's completion. The progress (`done` of `total`) counts every
 * row shown; `complete` is judged on the rows that are not optional, so an
 * optional row never holds the checklist open; `allDone` waits for every row.
 * `isOptional` defaults to the platform's own optional rows; the checklist
 * passes its profile's answer (`isProfileOptionalRow`), which a host can widen.
 */
export function checklistCompletion(
  rows: ReadonlyArray<{ id: string; done: boolean }>,
  isOptional: (id: string) => boolean = isOptionalRow,
): ChecklistCompletion {
  const done = rows.filter((row) => row.done).length;
  const complete = rows.every((row) => row.done || isOptional(row.id));
  return { done, total: rows.length, complete, allDone: done === rows.length };
}

/**
 * The most rows still to do, required and optional alike, for which the
 * checklist above the page folds to one line ({@link drawsOneLine}).
 */
export const ONE_LINE_ROWS_LEFT = 2;

/**
 * Whether the checklist above the page draws as one line: few enough rows are
 * left to do that each fits beside the title as its name and a Set button.
 */
export function drawsOneLine(rows: ReadonlyArray<{ done: boolean }>): boolean {
  const left = rows.filter((row) => !row.done).length;
  return left > 0 && left <= ONE_LINE_ROWS_LEFT;
}

/**
 * Where the "this administrator hid the checklist" record lives, per workspace
 * and per user: `os:first-run-checklist:<orgId>:<userId>`.
 *
 * The device's `localStorage`, narrowed by the two ids, for the reason the
 * dialog's "asked once" record lived there: the client holds no sign-in
 * session identifier to key on, and this is the narrowest scope it can see
 * that contains every tab of one sign-in. Another administrator, or the same
 * administrator in another workspace, still sees the checklist.
 *
 * ⛔ Not a server-side "dismissed" flag: that would be a new settings key, and
 * the dialog's ruling ruled out any new key. Hiding the checklist writes
 * nothing to the server and changes no row's state.
 */
export const DISMISS_RECORD_PREFIX = 'os:first-run-checklist';

export function dismissRecordKey(orgId: string, userId: string): string {
  return `${DISMISS_RECORD_PREFIX}:${orgId}:${userId}`;
}

export type ChecklistStorage = Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem' | 'length' | 'key'>>;

/** The device's `localStorage`, or `undefined` where reading it throws (a private window). */
export function deviceStorage(): ChecklistStorage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Did this administrator hide the checklist for this workspace on this device?
 *
 * Storage that cannot be read answers `false`: the checklist is part of the
 * page, not a dialog in front of it, so showing it once too often costs a
 * glance, while hiding it on an unreadable answer could leave an unset currency
 * unnoticed.
 */
export function wasDismissed(storage: ChecklistStorage | undefined, key: string): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/** Record that the checklist was hidden. Returns `false` when it could not be written. */
export function markDismissed(storage: ChecklistStorage | undefined, key: string): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}

/**
 * Where "the server answered that this session is not shown the checklist"
 * lives, per workspace and per user: `os:first-run-checklist-not-shown:<orgId>:<userId>`
 * (objectstack#37182).
 *
 * The checklist's provider is mounted above every app route, and the only way
 * it learns that a session may not write `localization` is to ask: the first
 * request of `readChecklistSettings` lists the settings manifests. For a
 * session that is never shown the checklist that request bought nothing, on
 * every console open: a plain member, and an ordinary organization owner on the
 * cloud's control plane, which holds `setup.write` but whose `localization`
 * manifest asks `manage_platform_settings`. No capability check before the
 * request can tell that second session apart: the permission a deployment's
 * manifest asks is known only once the list answers, and naming one in the
 * console would be a second copy of the manifest's declaration.
 *
 * So the answer is remembered on the device, beside the dismiss record and for
 * the same reason (the narrowest scope the client can see that holds every tab
 * of one sign-in), with what it was read for:
 *
 * - the capability set it was read for: any change to it (a grant, a
 *   revocation) is a different session as far as the checklist goes, and it
 *   reads again;
 * - when it was read: after {@link NOT_SHOWN_RECORD_TTL_MS} it reads again, so
 *   a deployment that starts showing the checklist to this session (a
 *   manifest's `writePermission` changed by an upgrade) is followed within a
 *   day.
 *
 * Only a server's ANSWER is remembered, never a read that failed; what an
 * administrator's checklist read is kept in its own record
 * ({@link ANSWERS_RECORD_PREFIX}). The record fails toward reading again: storage that cannot
 * be read, a record that does not parse, or one dated in the future, all read.
 */
export const NOT_SHOWN_RECORD_PREFIX = 'os:first-run-checklist-not-shown';

/** How long a "not shown" answer stands before the provider asks again: one day. */
export const NOT_SHOWN_RECORD_TTL_MS = 24 * 60 * 60 * 1000;

export function notShownRecordKey(orgId: string, userId: string): string {
  return `${NOT_SHOWN_RECORD_PREFIX}:${orgId}:${userId}`;
}

/**
 * Did the server answer, within the last {@link NOT_SHOWN_RECORD_TTL_MS}, that
 * this user in this workspace, holding exactly `held` (the capability list,
 * newline-joined), is not shown the checklist?
 */
export function wasAnsweredNotShown(
  storage: ChecklistStorage | undefined,
  key: string,
  held: string,
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return false;
    const record = JSON.parse(raw) as { held?: unknown; at?: unknown } | null;
    if (!record || record.held !== held || typeof record.at !== 'number') return false;
    const age = now - record.at;
    return age >= 0 && age < NOT_SHOWN_RECORD_TTL_MS;
  } catch {
    return false;
  }
}

/** Record that the server answered "not shown" for `held`. Returns `false` when it could not be written. */
export function markAnsweredNotShown(
  storage: ChecklistStorage | undefined,
  key: string,
  held: string,
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify({ held, at: now }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Where "this administrator's checklist stood aside" lives, per workspace and
 * per user: `os:first-run-checklist-stood-aside:<orgId>:<userId>`.
 *
 * The checklist stands aside from the sidebar and Home once it is hidden on
 * this device ({@link wasDismissed}) or every row it draws is done; only the
 * account menu's 「Initial setup」 item still leads to it. Reading every row
 * again on each full page load, to draw nothing, costs the administrator a
 * burst of requests beside their own first ones. So the provider remembers
 * that it stood aside, the way it remembers the server's "not shown" answer,
 * and asks nothing until the administrator reopens it from that item:
 *
 * - with the capability set it was read for: any change to it is a different
 *   session as far as the checklist goes, and it reads again (a member who
 *   was an administrator when it stood aside never gets the item from this
 *   record);
 * - with no expiry: a row that stops being done (a provider removed) shows
 *   again when the administrator reopens the checklist, which reads every
 *   row but a first record that was created ({@link ANSWERS_RECORD_PREFIX});
 *   nothing else reads it.
 *
 * Written only from a read the administrator was shown: an answer, never a
 * failure. The record fails toward reading again: storage that cannot be
 * read, or a record that does not parse, reads.
 */
export const STOOD_ASIDE_RECORD_PREFIX = 'os:first-run-checklist-stood-aside';

export function stoodAsideRecordKey(orgId: string, userId: string): string {
  return `${STOOD_ASIDE_RECORD_PREFIX}:${orgId}:${userId}`;
}

/**
 * Did the checklist stand aside for this user in this workspace, holding
 * exactly `held` (the capability list, newline-joined), when it was last read?
 */
export function wasStoodAside(storage: ChecklistStorage | undefined, key: string, held: string): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return false;
    const record = JSON.parse(raw) as { held?: unknown } | null;
    return Boolean(record) && record?.held === held;
  } catch {
    return false;
  }
}

/** Record that the checklist stood aside for `held`. Returns `false` when it could not be written. */
export function markStoodAside(
  storage: ChecklistStorage | undefined,
  key: string,
  held: string,
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify({ held, at: now }));
    return true;
  } catch {
    return false;
  }
}

/** Forget that the checklist stood aside: a read found a row to draw, or the server answered "not shown". */
export function clearStoodAside(storage: ChecklistStorage | undefined, key: string): void {
  if (!storage?.removeItem) return;
  try {
    storage.removeItem(key);
  } catch {
    // Unwritable: the next read finds the same answer and clears it again.
  }
}

/**
 * Where the checklist's last answers live, per workspace and per user:
 * `os:first-run-checklist-answers:<orgId>:<userId>` (objectstack#42699).
 *
 * While the checklist is unfinished its entry is drawn in every app, so every
 * full page load asked every row's question again: about ten requests, for a
 * count that had not moved. So each answer is remembered on the device, beside
 * the records above and for the same reason, and the next load draws from it.
 *
 * The answers are kept apart, one per question ({@link ChecklistAnswers}), so a
 * write to one row's source has that row read again and no other. Each is kept
 * with the capability set it was read for and the time it was read, and is
 * asked again:
 *
 * - when the administrator opens the list (the provider's `readNow`);
 * - after a write to its source made in this browser
 *   ({@link forgetAnswers}, {@link CHECKLIST_SETTINGS_NAMESPACES}), also one
 *   made on a page where no checklist is mounted: an organization's members
 *   page, or an assistant's consent page ({@link forgetAnswersOfSource});
 * - after {@link KEPT_ANSWER_TTL_MS}, for what changes elsewhere: a colleague
 *   who joins, another administrator's save, an assistant authorized from its
 *   own side.
 *
 * One answer has no age: a first record that WAS created. Every other row can
 * be undone (a provider removed, a member removed, a key revoked), that one
 * cannot.
 *
 * Only an answer is kept, never a failure. The record fails toward reading:
 * storage that cannot be read, a record that does not parse, one of another
 * capability set, or an answer dated in the future, all read.
 */
export const ANSWERS_RECORD_PREFIX = 'os:first-run-checklist-answers';

/** How long a kept answer stands before the provider asks again: ten minutes. */
export const KEPT_ANSWER_TTL_MS = 10 * 60 * 1000;

/** What each of the checklist's questions answered. */
export interface ChecklistAnswers {
  settings: ChecklistSettingsState;
  colleagues: { invited: boolean; actions: ColleagueAction[] };
  positions: { assigned: boolean };
  assistant: { connected: boolean };
  /** `objects`: the own apps' objects it was asked about. */
  firstRecord: { objects: string; created: boolean };
}

export type ChecklistAnswerPart = keyof ChecklistAnswers;

/** The settings namespaces whose saved values decide a row. */
export const CHECKLIST_SETTINGS_NAMESPACES: ReadonlySet<string> = new Set([
  LOCALIZATION_NAMESPACE,
  MAIL_NAMESPACE,
  AI_NAMESPACE,
]);

/** The objects whose records decide the invite row; its actions are run on the first. */
export const COLLEAGUE_SOURCE_OBJECTS = ['sys_user', 'sys_member', 'sys_invitation'] as const;

/** The objects whose records decide the assign-positions row ({@link readPositionsAssigned}). */
export const POSITION_SOURCE_OBJECTS = ['sys_user_position', 'sys_member'] as const;

/** The objects whose records decide the Connect an AI Assistant row (`useConnectedAccess`). */
export const ASSISTANT_SOURCE_OBJECTS = ['sys_oauth_consent', 'sys_api_key'] as const;

export function answersRecordKey(orgId: string, userId: string): string {
  return `${ANSWERS_RECORD_PREFIX}:${orgId}:${userId}`;
}

type KeptParts = { [Part in ChecklistAnswerPart]?: { at: number; answer: ChecklistAnswers[Part] } };

function readKeptParts(storage: ChecklistStorage, key: string, held: string): KeptParts {
  const raw = storage.getItem(key);
  const record = raw === null ? null : (JSON.parse(raw) as { held?: unknown; parts?: unknown } | null);
  if (!record || record.held !== held || typeof record.parts !== 'object' || record.parts === null) return {};
  return record.parts as KeptParts;
}

/**
 * The answers kept for this user in this workspace, holding exactly `held` (the
 * capability list, newline-joined), that still stand.
 */
export function keptAnswers(
  storage: ChecklistStorage | undefined,
  key: string,
  held: string,
  now: number = Date.now(),
): Partial<ChecklistAnswers> {
  if (!storage) return {};
  try {
    const parts = readKeptParts(storage, key, held);
    const stands = (part: ChecklistAnswerPart): boolean => {
      const at = parts[part]?.at;
      if (typeof at !== 'number' || at > now || !parts[part]?.answer) return false;
      return now - at < KEPT_ANSWER_TTL_MS || (part === 'firstRecord' && parts.firstRecord?.answer.created === true);
    };
    return {
      ...(stands('settings') ? { settings: parts.settings?.answer } : {}),
      ...(stands('colleagues') ? { colleagues: parts.colleagues?.answer } : {}),
      ...(stands('positions') ? { positions: parts.positions?.answer } : {}),
      ...(stands('assistant') ? { assistant: parts.assistant?.answer } : {}),
      ...(stands('firstRecord') ? { firstRecord: parts.firstRecord?.answer } : {}),
    };
  } catch {
    return {};
  }
}

/** Keep one question's answer for `held`. Returns `false` when it could not be written. */
export function keepAnswer<Part extends ChecklistAnswerPart>(
  storage: ChecklistStorage | undefined,
  key: string,
  held: string,
  part: Part,
  answer: ChecklistAnswers[Part],
  now: number = Date.now(),
): boolean {
  if (!storage) return false;
  let parts: KeptParts = {};
  try {
    parts = readKeptParts(storage, key, held);
  } catch {
    // Unreadable: written over.
  }
  try {
    storage.setItem(key, JSON.stringify({ held, parts: { ...parts, [part]: { at: now, answer } } }));
    return true;
  } catch {
    return false;
  }
}

/** Forget these answers, whatever they were read for: their source was written, or nothing draws them. */
export function forgetAnswers(
  storage: ChecklistStorage | undefined,
  key: string,
  forgotten: readonly ChecklistAnswerPart[],
): void {
  if (!storage) return;
  try {
    const raw = storage.getItem(key);
    if (raw === null) return;
    const record = JSON.parse(raw) as { held?: unknown; parts?: KeptParts } | null;
    const parts: KeptParts = { ...record?.parts };
    for (const part of forgotten) delete parts[part];
    storage.setItem(key, JSON.stringify({ held: record?.held, parts }));
  } catch {
    // Unreadable is read again anyway; unwritable, the age bounds it.
  }
}

/**
 * Forget, for every user and workspace this device holds answers for, what a
 * write to `objectName` can have changed. Whoever hears of the write need not
 * know whose checklist it moves: the members page names its organization by
 * the address, not by the active one, and forgetting an answer that still held
 * costs one read. `'*'` is a write that names no object.
 */
export function forgetAnswersOfSource(storage: ChecklistStorage | undefined, objectName: string): void {
  const written = (objects: readonly string[]) => objectName === '*' || objects.includes(objectName);
  const parts: ChecklistAnswerPart[] = [
    ...(written(COLLEAGUE_SOURCE_OBJECTS) ? (['colleagues'] as const) : []),
    ...(written(POSITION_SOURCE_OBJECTS) ? (['positions'] as const) : []),
    ...(written(ASSISTANT_SOURCE_OBJECTS) ? (['assistant'] as const) : []),
  ];
  if (parts.length === 0 || !storage?.key) return;
  try {
    for (let i = 0; i < (storage.length ?? 0); i++) {
      const key = storage.key(i);
      if (key?.startsWith(`${ANSWERS_RECORD_PREFIX}:`)) forgetAnswers(storage, key, parts);
    }
  } catch {
    // Unreadable is read again anyway.
  }
}

/**
 * The browser's own zone, or `undefined` when it reports none.
 *
 * `resolvedOptions().timeZone` is `undefined` on engines that cannot tell, and
 * ICU answers `Etc/Unknown` when the host zone is unknown; the second is not a
 * zone (`new Intl.DateTimeFormat('en-US', { timeZone: 'Etc/Unknown' })` throws),
 * which `isAdmissibleValue` refuses. This is the reader for a zone about to be
 * SAVED; `LocalizationFetchProvider` reads the zone it displays through
 * `readBrowserTimeZone` in `@object-ui/core`.
 */
export function browserTimeZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.length > 0 ? zone : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The browser's preferred language, the first of `navigator.languages`, else
 * `navigator.language`, or `undefined` when it reports none.
 *
 * Only the FIRST preference is read. A later one names a language the person
 * also reads, not where they are: `es-419` then `es` would otherwise land on
 * `es` → `ES` → EUR for someone in Latin America.
 */
export function browserLanguage(): string | undefined {
  try {
    if (typeof navigator === 'undefined') return undefined;
    const first = Array.isArray(navigator.languages) ? navigator.languages[0] : undefined;
    const tag = first || navigator.language;
    return typeof tag === 'string' && tag.length > 0 ? tag : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The currency of the browser's region, or `undefined` when its language
 * names no country region (`es-419`) or none at all.
 *
 * `currencyForLocale` from `@objectstack/spec/shared` decides: the tag's
 * region, or for a bare language the likely one (`zh` → `CN`), through the
 * CLDR table. No guess is made beyond that table, and the server stores none
 * (objectstack#46460): the table only fills a field somebody then confirms.
 */
export function browserCurrency(language: string | undefined = browserLanguage()): string | undefined {
  return currencyForLocale(language);
}

/**
 * The country of the browser's language: its region, or for a bare language
 * the likely one, read exactly as `currencyForLocale` reads it
 * (`new Intl.Locale(tag).maximize().region`). That is what keeps the country
 * and the currency one offer: `zh` → `CN` → CNY, `en-GB` → `GB` → GBP.
 *
 * A region that is not a country (`es-419`, `en-150`) answers `undefined`;
 * so does a malformed tag. Membership in the country domain is the row's
 * `isAdmissibleValue` check, not this function's.
 */
export function browserRegion(language: string | undefined = browserLanguage()): string | undefined {
  if (typeof language !== 'string' || language.trim() === '') return undefined;
  try {
    const region = new Intl.Locale(language.trim()).maximize().region;
    return typeof region === 'string' && /^[A-Z]{2}$/.test(region) ? region : undefined;
  } catch {
    return undefined;
  }
}

/** A tag's language and region subtags once maximized, or `undefined` for a malformed tag. */
function subtagsOf(tag: string): { language: string; region?: string } | undefined {
  try {
    const locale = new Intl.Locale(tag).maximize();
    return { language: locale.language, region: locale.region };
  } catch {
    return undefined;
  }
}

/**
 * The `locale` option to offer for the browser's language, or `undefined`.
 *
 * `locale` declares no value domain, so its `options` are exhaustive
 * (objectstack#5131) and the offer must be one of them. In order: the option
 * that IS the browser's tag; else the option with the same language and
 * region once both are maximized (`zh` → `zh-Hans-CN` matches `zh-CN`); else
 * the one option with the same language (`en-GB` → `en-US`). Two options of
 * that language and no region match: no offer, rather than a pick.
 */
export function localeOffer(spec: Specifier, language: string | undefined): string | undefined {
  if (typeof language !== 'string' || language.trim() === '') return undefined;
  const tag = language.trim();
  const values = (spec.options ?? []).map((option) => String(option.value));
  const exact = values.find((value) => value.toLowerCase() === tag.toLowerCase());
  if (exact) return exact;
  const wanted = subtagsOf(tag);
  if (!wanted) return undefined;
  const sameLanguage = values.filter((value) => subtagsOf(value)?.language === wanted.language);
  const sameRegion = sameLanguage.find((value) => subtagsOf(value)?.region === wanted.region);
  if (sameRegion) return sameRegion;
  return sameLanguage.length === 1 ? sameLanguage[0] : undefined;
}

/**
 * Would the settings write door admit `value` for this specifier?
 *
 * The same two rules the server applies to a `select` write, in the same
 * order. A declared `valueDomain` is the enforcement boundary (objectstack#5712),
 * judged by `isValueDomainMember` from `@objectstack/spec/shared`: the ONE
 * membership predicate the settings door and the record write path share, so
 * this is that predicate called, not a copy of it. Without a declared domain,
 * the `options` table is exhaustive (objectstack#5131).
 *
 * The server judges with ITS runtime's data and this runs on the browser's,
 * so a value this admits can still be refused at the door when the two
 * disagree. The row then shows the refusal in the field's error slot, exactly
 * where the Settings page shows it, and writes nothing.
 */
export function isAdmissibleValue(spec: Specifier, value: string): boolean {
  if (spec.valueDomain) return isValueDomainMember(spec.valueDomain, value);
  return (spec.options ?? []).some((option) => String(option.value) === value);
}

/**
 * Does the session hold the capability this manifest demands for a write?
 *
 * Fails CLOSED on every unknown, unlike `hasCapabilities`, which fails open on
 * an unreported answer. Both directions are about who is SHOWN the checklist,
 * never about who may write (the server enforces that on the PUT regardless):
 * a row put to someone who cannot answer it is the worse failure, and a holder
 * who is not shown it still has the Settings page. So:
 *
 * - `systemPermissions` not reported (`undefined`) → not shown;
 * - a manifest that declares no `writePermission` → not shown. The spec's
 *   parse default is `setup.write`, the service's own fallback is the read
 *   permission, and this client does not pick between them.
 */
export function mayWrite(
  manifest: Pick<SettingsManifest, 'writePermission'>,
  systemPermissions: readonly string[] | undefined,
): boolean {
  const required = manifest.writePermission;
  if (typeof required !== 'string' || required.length === 0) return false;
  return Array.isArray(systemPermissions) && systemPermissions.includes(required);
}

/** A resolved value that holds something: not `null`, `undefined` or blank. */
function holdsValue(value: unknown): boolean {
  return value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === '');
}

/**
 * Is this localization key set for the workspace?
 *
 * - `currency` has no platform default: it is set once any rung holds a value
 *   (a deployment whose manifest declares a default currency has one, and its
 *   amounts already carry the symbol).
 * - `timezone`, `locale` and `default_country` carry platform defaults
 *   (`UTC`, `en-US`, `US`): they are set once a rung other than the manifest
 *   default holds them. The resolved value's `source` says which rung that is.
 *   The spec declares it the effective entry of the cascade ("The first entry
 *   where `value` is non-null is also the effective `source`"), so it says the
 *   same thing the Settings page's `cascadeChain` walk finds, from a member
 *   that is always present.
 *
 * A key locked by the environment resolves from `env`, so it counts as set:
 * nobody on this page could change it.
 */
export function isKeySet(key: string, resolved: ResolvedSettingValue | undefined): boolean {
  if (!resolved) return false;
  if (key === CURRENCY_KEY) return holdsValue(resolved.value);
  return resolved.source !== 'default' && holdsValue(resolved.value);
}

/** One settings key a checklist row edits. */
export interface ChecklistField {
  key: string;
  /** The key's specifier, rendered with the Settings page's own field. */
  spec: Specifier;
  /** The key's resolved value, as the server answered it. */
  resolved: ResolvedSettingValue;
  /** Whether the key is already set ({@link isKeySet}). */
  set: boolean;
  /** What the browser suggests for an unset key, when the write door would take it. */
  offer?: string;
}

/** What the browser answers, each `undefined` when it cannot tell. */
export interface BrowserAnswers {
  language?: string;
  zone?: string;
}

/** The browser's answers, read once. */
export function readBrowserAnswers(): BrowserAnswers {
  return { language: browserLanguage(), zone: browserTimeZone() };
}

/**
 * The localization keys the organization's basics edit, in the order the form
 * draws them: language, country, time zone, currency.
 */
export const BASICS_SETTING_KEYS: readonly string[] = [LOCALE_KEY, COUNTRY_KEY, TIMEZONE_KEY, CURRENCY_KEY];

/** What the browser would offer for `spec`, before the admissibility check. */
function browserOfferFor(spec: Specifier, browser: BrowserAnswers): string | undefined {
  switch (spec.key) {
    case LOCALE_KEY:
      return localeOffer(spec, browser.language);
    case COUNTRY_KEY:
      return browserRegion(browser.language);
    case TIMEZONE_KEY:
      return browser.zone;
    case CURRENCY_KEY:
      return browserCurrency(browser.language);
    default:
      return undefined;
  }
}

/**
 * Languages whose bare tag (no region) still says one currency: each is the
 * language of one country, so the likely region `currencyForLocale` reads for
 * it is not a guess. `en`, `es`, `de`, `fr`, `pt`, `ar`, `ru` and the like are
 * left out on purpose: they are spoken where several currencies are used.
 * `zh` is here for its likely region, as `currencyForLocale` reads it.
 */
const ONE_COUNTRY_LANGUAGES: ReadonlySet<string> = new Set(['ja', 'ko', 'zh', 'th', 'vi', 'tr', 'pl', 'he', 'id', 'uk', 'cs', 'hu']);

/** A tag's language and its country, when it names one (`es-419` and a bare `en` name none). */
function witnessOf(tag: string | undefined): { language: string; country: boolean } | undefined {
  if (typeof tag !== 'string' || tag.trim() === '') return undefined;
  try {
    const locale = new Intl.Locale(tag.trim());
    return { language: locale.language, country: typeof locale.region === 'string' && /^[A-Z]{2}$/.test(locale.region) };
  } catch {
    return undefined;
  }
}

/**
 * The currency to suggest while none is chosen (objectstack#46460), read
 * through `currencyForLocale`, or `undefined` rather than a wrong one.
 *
 * - The organization's stored language decides first: a hosted environment is
 *   built with its creator's language stored and no currency, and a stored
 *   value is a better witness than whichever browser opens the page.
 * - A language says a currency only with its country (`en-GB`, `de-CH`). When
 *   the stored language names none and the browser speaks the same language
 *   with a country, the browser's decides.
 * - With no country on either side, a suggestion is made only for a language
 *   of one country ({@link ONE_COUNTRY_LANGUAGES}): a bare `en` or `es`
 *   suggests nothing.
 * - With no language stored, the browser's is read the same way.
 *
 * It is a suggestion only. The server stores no guessed currency, and nothing
 * here writes one: the administrator confirms it or chooses another.
 */
export function currencySuggestion(
  values: Record<string, ResolvedSettingValue>,
  browser: BrowserAnswers,
): string | undefined {
  const resolved = values[LOCALE_KEY];
  const storedTag = isKeySet(LOCALE_KEY, resolved) && typeof resolved?.value === 'string' ? resolved.value : undefined;
  const stored = witnessOf(storedTag);
  const browsers = witnessOf(browser.language);
  const says = (tag: string | undefined, witness: { language: string; country: boolean } | undefined) =>
    witness && (witness.country || ONE_COUNTRY_LANGUAGES.has(witness.language)) ? currencyForLocale(tag) : undefined;
  if (!stored) return says(browser.language, browsers);
  if (stored.country) return currencyForLocale(storedTag);
  if (browsers?.country && browsers.language === stored.language) return currencyForLocale(browser.language);
  return says(storedTag, stored);
}

/**
 * The suggestion the Localization page shows in an empty default currency, or
 * `undefined`: the key is declared and resolved, holds no value, is not pinned
 * by the environment, and the write door would take the suggested code.
 */
export function unsetCurrencySuggestion(
  manifest: SettingsManifest,
  values: Record<string, ResolvedSettingValue>,
  browser: BrowserAnswers,
): string | undefined {
  const spec = manifest.specifiers.find((s) => s.key === CURRENCY_KEY);
  const resolved = values[CURRENCY_KEY];
  if (!spec || !resolved || resolved.locked || isKeySet(CURRENCY_KEY, resolved)) return undefined;
  const candidate = currencySuggestion(values, browser);
  return candidate && isAdmissibleValue(spec, candidate) ? candidate : undefined;
}

/**
 * The organization's basics: one form, one row, one save (objectstack#36739).
 * Its name (written through the organization, not the settings) and the
 * localization keys of {@link BASICS_SETTING_KEYS}.
 */
export interface OrganizationBasics {
  /** The organization carries a name of its own ({@link isOrganizationNamed}). */
  named: boolean;
  /** The localization keys the form edits, each one the manifest declares and the server resolves. */
  fields: ChecklistField[];
  /** Named, and every field set: the row is done. */
  done: boolean;
}

/**
 * The organization's basics, from the localization namespace's manifest and
 * resolved values and the organization's name.
 *
 * A key is a field only when the manifest declares it and the server resolves
 * it: a deployment that retired a key gets no field that would write it. An
 * unset field carries the browser's offer when the write door would take it;
 * a set field carries none, and shows its current value.
 */
export function organizationBasics(
  manifest: SettingsManifest,
  values: Record<string, ResolvedSettingValue>,
  browser: BrowserAnswers,
  organizationName: unknown,
): OrganizationBasics {
  const fields: ChecklistField[] = [];
  for (const key of BASICS_SETTING_KEYS) {
    const spec = manifest.specifiers.find((s) => s.key === key);
    const resolved = values[key];
    if (!spec || !resolved) continue;
    const set = isKeySet(key, resolved);
    const candidate = set
      ? undefined
      : key === CURRENCY_KEY
        ? currencySuggestion(values, browser)
        : browserOfferFor(spec, browser);
    const offer = candidate && isAdmissibleValue(spec, candidate) ? candidate : undefined;
    fields.push({ key, spec, resolved, set, ...(offer ? { offer } : {}) });
  }
  const named = isOrganizationNamed(organizationName);
  return { named, fields, done: named && fields.every((field) => field.set) };
}

/**
 * Is outbound mail set up to deliver?
 *
 * The provider is one that delivers (`log` records and sends nothing, as its
 * own label says), a From address is set, and an SMTP provider has a host.
 * The server refuses a save that leaves a visible required field empty, so a
 * saved API-key provider carries its key; the key is encrypted and reads back
 * masked, which is why it is not judged here.
 */
export function isMailConfigured(values: Record<string, ResolvedSettingValue>): boolean {
  const provider = values.provider?.value;
  if (typeof provider !== 'string' || provider === '' || provider === 'log') return false;
  if (!holdsValue(values.from_email?.value)) return false;
  if (provider === 'smtp' && !holdsValue(values.smtp_host?.value)) return false;
  return true;
}

/**
 * Is the stated live value one in use? Read from `source`, never from a `null`
 * value ({@link SettingsLiveValue}): `'none'` is nothing in use; `'settings'`
 * is in use and always names an option; `'environment'` is in use, naming an
 * option or, with `value: null`, a provider the host hands over that no option
 * names (a hosting platform's own mail transport). `undefined` when the entry
 * is no statement the server serves, so the caller decides as if unstated.
 */
function liveValueInUse(stated: SettingsLiveValue | undefined): boolean | undefined {
  if (!stated || typeof stated !== 'object') return undefined;
  const { value, source } = stated;
  if (source === 'none') return false;
  if (source === 'environment' && value === null) return true;
  if (source === 'settings' || source === 'environment') return typeof value === 'string' && value !== '';
  return undefined;
}

/**
 * The mail row from the `mail` namespace's payload: done when the running
 * system delivers mail.
 *
 * The server's statement (`live.provider` of `GET /api/settings/mail`) decides
 * first, read from its `source` ({@link liveValueInUse}): a provider in use,
 * taken from the settings or from the deployment's own boot environment or
 * host (a host's own transport is stated with a `null` value), is done;
 * `source: 'none'` (the development log, which delivers nothing) is not done,
 * whatever was saved. Mail set up through the environment saves nothing, so
 * the saved values alone would keep that row not done for good. A payload
 * without the statement (a server older than it, or one that cannot state the
 * provider) falls back to the saved values ({@link isMailConfigured}), never
 * to "not set".
 */
export function isMailDelivering(payload: Pick<SettingsNamespacePayload, 'values' | 'live'>): boolean {
  return liveValueInUse(payload.live?.[MAIL_PROVIDER_KEY]) ?? isMailConfigured(payload.values);
}

/** Has the organization been given a name of its own? */
export function isOrganizationNamed(name: unknown): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  return trimmed !== '' && trimmed !== DEFAULT_ORGANIZATION_NAME;
}

/**
 * Has anyone besides the first administrator been asked in? More than one
 * member, or an invitation still waiting to be accepted.
 */
export function hasInvitedColleagues(
  members: readonly unknown[],
  invitations: ReadonlyArray<{ status?: unknown }>,
): boolean {
  return members.length > 1 || invitations.some((invitation) => invitation?.status === 'pending');
}

/** The slice of the data source {@link readPositionsAssigned} uses. */
export interface PositionsSource {
  find(object: string, query: Record<string, unknown>): Promise<{ data?: unknown } | unknown[] | null | undefined>;
}

/**
 * The most assignments {@link readPositionsAssigned} looks at. It bounds both
 * of its requests: the second names at most this many people.
 */
export const POSITION_ROWS_READ = 100;

/** The membership roles that administer the organization; every other one is a colleague's. */
const ADMINISTRATOR_ROLES: ReadonlySet<string> = new Set(['owner', 'admin']);

function rowsOf(res: { data?: unknown } | unknown[] | null | undefined): Array<Record<string, unknown>> {
  const rows = Array.isArray(res) ? res : res?.data;
  if (!Array.isArray(rows)) throw new Error('the answer carries no rows');
  return rows as Array<Record<string, unknown>>;
}

/**
 * Does a colleague hold a position in this organization now (objectstack#47491)?
 * A colleague is a member other than the viewer whose role is neither owner nor
 * administrator: the administrators reach everything already, so a position on
 * one of them says nothing about what the others can do.
 *
 * Two bounded requests, however large the organization is, and one while
 * nobody holds a position:
 *
 * 1. the assignments in force ({@link POSITION_ROWS_READ} at most). The window
 *    is the resolver's own: `valid_from` starts a grant at that instant,
 *    `valid_until` ends it at that instant;
 * 2. those people's memberships. An assignment can outlive the membership it
 *    was made for, so a person who left does not make the row read done.
 *
 * A read that fails rejects, and so does a full first page with no colleague
 * on it, which leaves the question open: the row is then left out, never
 * shown as not done.
 */
export async function readPositionsAssigned(
  source: PositionsSource,
  orgId: string,
  viewerId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const at = now.toISOString();
  const held = rowsOf(
    await source.find('sys_user_position', {
      $filter: {
        organization_id: orgId,
        user_id: { $ne: viewerId },
        $and: [
          // `$null`, not `null`: the adapter drops a key whose value is null, and the whole group with it.
          { $or: [{ valid_from: { $null: true } }, { valid_from: { $lte: at } }] },
          { $or: [{ valid_until: { $null: true } }, { valid_until: { $gt: at } }] },
        ],
      },
      $select: ['user_id'],
      $top: POSITION_ROWS_READ,
    }),
  );
  const holders = [...new Set(held.map((row) => row.user_id).filter((id): id is string => typeof id === 'string'))];
  if (holders.length === 0) return false;
  const members = rowsOf(
    await source.find('sys_member', {
      $filter: { organization_id: orgId, user_id: { $in: holders } },
      $select: ['user_id', 'role'],
      $top: POSITION_ROWS_READ,
    }),
  );
  // A membership can carry several roles, comma-separated.
  const isColleague = (member: Record<string, unknown>) =>
    !String(member.role ?? '').split(',').some((role) => ADMINISTRATOR_ROLES.has(role.trim()));
  if (members.some(isColleague)) return true;
  if (held.length >= POSITION_ROWS_READ) throw new Error('more assignments than one page, and no colleague on it');
  return false;
}

/** The object whose list (Setup → Users) the invite row opens. */
export const COLLEAGUE_OBJECT = 'sys_user';

/**
 * The actions of that list which bring a colleague in, in the order the row
 * prefers them: the platform's invitation, and on an environment the cloud
 * manages, where nobody is invited from inside, Add User, which adds the
 * person to the organization by email address (objectstack#43334).
 */
export const COLLEAGUE_ACTIONS = ['invite_user', 'add_sso_user'] as const;

/** One of {@link COLLEAGUE_ACTIONS}, as the server serves it on `sys_user`. */
export type ColleagueAction = ActionDef & { name: string; label?: string };

/** The slice of the data source {@link readColleagueActions} uses. */
export interface ServedObjectSource {
  getObjectSchema(objectName: string): Promise<unknown>;
}

/**
 * The colleague actions this deployment serves, in the row's order. Read from
 * the object definition the server serves: a host that offers its own
 * invitation instead registers `sys_user` without `invite_user` (plugin-auth's
 * `offerInviteUserAction: false`, objectstack#41321), and the row would lead
 * to a page with no way to invite (objectstack#41755). A read that fails
 * rejects, so the caller never takes it for "serves none".
 */
export async function readColleagueActions(source: ServedObjectSource): Promise<ColleagueAction[]> {
  const served = (await source.getObjectSchema(COLLEAGUE_OBJECT)) as { actions?: unknown } | null | undefined;
  const actions = Array.isArray(served?.actions) ? (served.actions as Array<ColleagueAction | null>) : [];
  return COLLEAGUE_ACTIONS.flatMap((name) => actions.find((action) => action?.name === name) ?? []);
}

/** Who is asking, and on which deployment: what an action's own rules are judged against. */
export interface ColleagueActionViewer {
  /** `buildExpressionUser`'s answer: the `current_user` every console predicate reads. */
  user: Record<string, unknown>;
  /** The capabilities the session holds. */
  systemPermissions: readonly string[];
  /** The served auth config's `features`. */
  features: Record<string, unknown>;
}

/**
 * The action the Users list offers this viewer for bringing a colleague in, or
 * `undefined` when it draws none. A served action can still be hidden by its
 * own rules (`invite_user` is, by its `visible`, while `features.cloudManaged`
 * is on), so those rules are what is asked, through the engine the console's
 * action bars filter with. ⛔ Never a second statement here of when an
 * action is hidden: the two would drift, and the row would lead to a page
 * without the button again (objectstack#43334).
 */
export function offeredColleagueAction(
  actions: readonly ColleagueAction[],
  { user, systemPermissions, features }: ColleagueActionViewer,
): ColleagueAction | undefined {
  const subject = { ...user, systemPermissions };
  const engine = new ActionEngine({ user: subject, current_user: subject, features } as ActionContext);
  // Every action here belongs to the one list the row opens; its declared
  // `locations` are not what is asked.
  for (const action of actions) engine.registerAction(action, { locations: ['list'] });
  return engine.getActionsForLocation('list')[0] as ColleagueAction | undefined;
}

/**
 * The built-in AI row: the provider the RUNNING system uses, as the server
 * states it (`live.provider` of `GET /api/settings/ai`), and the option that
 * names it.
 */
export interface AiProviderState {
  /** A provider is in use, read from the stated `source`: from the settings, or from the boot environment or host. */
  done: boolean;
  /**
   * The stated value: `null` when none is in use, or when the provider in use
   * comes from the environment and no option names it.
   */
  value: string | null;
  /** Where the running system took it from. */
  source: SettingsLiveValue['source'];
  /** The manifest's label for `value`, when its `provider` option table carries it. */
  optionLabel?: string;
}

/**
 * The built-in AI row from the `ai` namespace's payload, or `undefined` when
 * the server states nothing about the provider.
 *
 * Read from `live.provider`, never from `values.provider`: a stored value says
 * what was saved, and the runtime can run a provider it detected from its own
 * boot environment while nothing is saved. A payload without the statement is
 * "unknown", not "none in use", so the row is left out rather than shown as not
 * done (a server older than the statement answers exactly that).
 */
export function aiProviderState(payload: Pick<SettingsNamespacePayload, 'manifest' | 'live'>): AiProviderState | undefined {
  const stated = payload.live?.[AI_PROVIDER_KEY];
  if (!stated || typeof stated !== 'object') return undefined;
  const inUse = liveValueInUse(stated);
  if (inUse === undefined) return undefined;
  if (!inUse) return { done: false, value: null, source: 'none' };
  const { value, source } = stated;
  // In use from the environment, named by no option: done, the stated source
  // kept, and no option to name it by.
  if (value === null) return { done: true, value: null, source };
  const spec = payload.manifest.specifiers.find((s) => s.key === AI_PROVIDER_KEY);
  const option = (spec?.options ?? []).find((o) => String(o.value) === value);
  const label = option ? resolveLabel(option.label) : undefined;
  return { done: true, value, source, ...(label ? { optionLabel: label } : {}) };
}

/** The settings half of the checklist: the localization namespace and, when the session may write them, mail and the built-in AI. */
export interface ChecklistSettingsState {
  localization: {
    manifest: SettingsManifest;
    values: Record<string, ResolvedSettingValue>;
  };
  /** `undefined` when this session may not write mail, or its read failed. */
  mail?: { done: boolean };
  /**
   * `undefined` when this session may not write `ai`, its read failed, or the
   * server states no provider ({@link aiProviderState}).
   */
  ai?: AiProviderState;
  /** The mail or `ai` read failed: this answer stands for this load and is not kept. */
  partial?: true;
}

/**
 * Read what the settings rows need, or `null` for "this session is not shown
 * the checklist".
 *
 * The checklist is an administrator's: it is shown to a session that may write
 * `localization`, the namespace most of its rows edit, and to nobody else, so
 * a member never sees it. Reads through the Settings page's own client
 * (`api.ts`), never a new endpoint. The list request comes first because it
 * never refuses: it answers the manifests this session may READ, each
 * carrying its `writePermission`, so a session that may not touch
 * localization learns that without a `403` on the wire. Only a session that may
 * write then reads the namespace, and mail only when the list names mail and
 * the session may write it too.
 */
export async function readChecklistSettings(
  systemPermissions: readonly string[] | undefined,
): Promise<ChecklistSettingsState | null> {
  // No capability answer reported, or one that holds nothing: nothing below
  // could pass `mayWrite`, so no request is spent finding that out.
  if (!Array.isArray(systemPermissions) || systemPermissions.length === 0) return null;

  const { manifests } = await listSettingsManifests();
  const listed = manifests.find((m) => m.namespace === LOCALIZATION_NAMESPACE);
  if (!listed || !mayWrite(listed, systemPermissions)) return null;

  const { manifest, values } = await getSettingsNamespace(LOCALIZATION_NAMESPACE);
  if (!mayWrite(manifest, systemPermissions)) return null;

  const state: ChecklistSettingsState = { localization: { manifest, values } };
  const mailListed = manifests.find((m) => m.namespace === MAIL_NAMESPACE);
  if (mailListed && mayWrite(mailListed, systemPermissions)) {
    try {
      state.mail = { done: isMailDelivering(await getSettingsNamespace(MAIL_NAMESPACE)) };
    } catch {
      // A mail read that fails leaves the row out: the checklist says nothing
      // about a setting it could not read, rather than "not set".
      state.partial = true;
    }
  }
  const aiListed = manifests.find((m) => m.namespace === AI_NAMESPACE);
  if (aiListed && mayWrite(aiListed, systemPermissions)) {
    try {
      const ai = aiProviderState(await getSettingsNamespace(AI_NAMESPACE));
      if (ai) state.ai = ai;
    } catch {
      // Unreadable: the row is left out, as for mail.
      state.partial = true;
    }
  }
  return state;
}
