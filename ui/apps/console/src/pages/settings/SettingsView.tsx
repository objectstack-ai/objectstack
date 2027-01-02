/**
 * <SettingsView> — single namespace renderer.
 *
 * Fetches manifest+values from `/api/settings/:namespace`, lays them
 * out via <SettingsField>, tracks dirty state, and saves through PUT.
 * A successful save or action reads the namespace again, manifest included.
 * Env-locked fields are read-only and show <EnvLockBadge>; one with a value
 * stored beneath the pin offers to clear that saved value.
 * The default currency is read-only while in use, and shows <InUseLockBadge>.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ConsoleColumnPage } from '@object-ui/app-shell';
import { Loader2, ArrowLeft, ChevronRight, RotateCcw, ShieldAlert, Cloud } from 'lucide-react';
import { Button, Card, CardContent, Skeleton, Badge, getLazyIcon } from '@object-ui/components';
import { ExpressionEvaluator } from '@object-ui/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAuth } from '@object-ui/auth';
import { SettingsField } from './SettingsField';
import { BrandingLogoUpload, isBrandingLogoRow } from './BrandingLogoUpload';
import { COMPANY_NAMESPACE, CompanyOrganizationSection } from './organization/CompanyOrganizationSection';
import type { MapRefusalAt } from './SettingsMapField';
import { fieldWording, settingsFieldRefusals } from './settingsFieldRefusals';
import {
  getJudgedClientAddress,
  getSettingsNamespace,
  lockedKeyOf,
  runSettingsAction,
  saveSettingsNamespace,
  type JudgedClientAddress,
  type JudgedClientAddressRoute,
} from './api';
import { AI_PROVIDER_NAMESPACE, aiProviderManagedByPlatform, isPlatformManagedRefusal } from './platformManaged';
import { SettingsPageNotFound, isUnknownSettingsPageRefusal } from './SettingsPageNotFound';
import { currencyChoiceNote, isCurrencyLockedInUse } from './currencyInUseLock';
import { calendarZoneMismatch, useDefaultCalendar } from './defaultCalendarZone';
import {
  CURRENCY_KEY,
  LOCALIZATION_NAMESPACE,
  TIMEZONE_KEY,
  isKeySet,
  readBrowserAnswers,
  unsetCurrencySuggestion,
} from './firstRunChecklistLogic';
import { RetentionShortenDialog } from './RetentionShortenDialog';
import { LIFECYCLE_NAMESPACE, RETENTION_OVERRIDES_KEY, useRetentionPage, type ShortenedWindow } from './retentionWindows';
import { resolveLabel, type SettingsNamespacePayload, type Specifier } from './types';
import { useFirstRunChecklistEntry } from './firstRunChecklistState';
import { useSettingsLabel, type SettingsLabelHelpers } from './useSettingsLabel';
import { useUnsavedLeaveGuard } from './useUnsavedLeaveGuard';

/**
 * Evaluate the manifest's `visible: "${data.foo === 'bar'}"` expression
 * against the live value map, through `@object-ui/core`'s `ExpressionEvaluator`
 * — the CSP-safe interpreter (`SafeExpressionParser`) every other `visible`
 * predicate in the renderer is judged by, never a compiled JS function. The
 * manifest's values are bound as `data`, the one namespace the server's
 * settings grammar reads too.
 *
 * Fails CLOSED: a predicate that does not evaluate hides the setting, the way
 * the server refuses a save whose `visible` it cannot parse. Showing a field
 * the deployment never meant to expose is the worse of the two mistakes.
 */
function evalVisibility(expr: string | undefined, data: Record<string, unknown>): boolean {
  if (!expr) return true;
  try {
    return new ExpressionEvaluator({ data }).evaluateCondition(expr, { throwOnError: true });
  } catch {
    return false;
  }
}

/**
 * The rows the judged client address is drawn beside (objectstack#30313): the
 * Allowed IP ranges of the deployment (`auth`, platform administrators) and of
 * an organization (`access_policy`, organization administrators), each with the
 * route gated to whoever may save that list. A save of a list that leaves this
 * address out is refused (`invalid_value`, `constraint.clientAddress`), so the
 * admin is shown it before saving rather than learning it from the refusal.
 */
const CLIENT_ADDRESS_ROUTES: ReadonlyMap<string, JudgedClientAddressRoute> = new Map<string, JudgedClientAddressRoute>([
  ['auth', '/admin/client-address'],
  ['access_policy', '/client-address'],
]);
const CLIENT_ADDRESS_KEY = 'allowed_ip_ranges';

/** The settings namespace of the organization's access policy page. */
const ACCESS_POLICY_NAMESPACE = 'access_policy';

/** The judged-address route of `namespace`, or undefined when its page draws no address. */
function clientAddressRouteOf(namespace: string | undefined): JudgedClientAddressRoute | undefined {
  return namespace === undefined ? undefined : CLIENT_ADDRESS_ROUTES.get(namespace);
}

/**
 * The note under Allowed IP ranges, one whole sentence per state so a pack
 * words each its own way: no address the server can establish (any non-empty
 * list is then refused at the save), an address read through a trusted proxy's
 * forwarded headers, or the transport's own peer address, which behind an
 * untrusted proxy is the proxy's.
 */
function clientAddressNote(
  judged: JudgedClientAddress,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (judged.clientAddress === null) return t('console.settingsView.clientAddressUnknown');
  return judged.trustProxy
    ? t('console.settingsView.clientAddressViaProxy', { address: judged.clientAddress })
    : t('console.settingsView.clientAddressDirect', { address: judged.clientAddress });
}

/** The specifiers before a payload is in hand: one array, so a hook keyed on it stays put. */
const NO_SPECIFIERS: readonly Specifier[] = [];

/** `{ ...rest }` without `key`, returned as a new object so React sees the change. */
function omitKey<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _dropped, ...rest } = map;
  return rest;
}

/**
 * A `SETTINGS_CRYPTO_UNAVAILABLE` refusal, as this view renders it
 * (objectstack#8273, PR objectstack#8396).
 *
 * The deployment has nothing able to encrypt a key the manifest declares
 * encrypted, so the write was REFUSED rather than quietly stored in the clear.
 * That is a property of the deployment, not of the value — which is why the
 * envelope locates the refusal (`details: { namespace, key }`) and never
 * carries the value itself.
 */
interface CryptoRefusal {
  /** `namespace.key` — the refused key, as located by `error.details`. */
  subject?: string;
  /**
   * The server's own sentence, carrying the operator prescription (wire
   * `SettingsServicePluginOptions.cryptoProvider`, or configure a real crypto
   * adapter). Rendered verbatim and never restated here: the server owns this
   * copy, and a second wording is how the two drift into disagreeing about how
   * to fix the deployment. Absent when the body carried no message — the
   * console renders nothing rather than inventing a prescription.
   */
  prescription?: string;
}

/**
 * Read the refusal out of the declared `error.details` slot.
 *
 * Deliberately inline rather than beside `lockedKeyOf` in `api.ts`: that helper
 * lives there because it is a dual-position COMPAT SHIM, reading the declared
 * `details.key` *and* the pre-objectstack#4224 `error.key` sibling. This code is
 * new in #8396 and has exactly one declared position, so there is no second
 * shape to reconcile and nothing for the wire-shape module to own.
 */
function cryptoRefusalOf(apiError: unknown): CryptoRefusal {
  const e = (apiError ?? {}) as {
    message?: unknown;
    details?: { namespace?: unknown; key?: unknown } | null;
  };
  const nonEmpty = (v: unknown): string | undefined =>
    typeof v === 'string' && v.length > 0 ? v : undefined;
  const details = e.details && typeof e.details === 'object' ? e.details : undefined;
  const namespace = nonEmpty(details?.namespace);
  const key = nonEmpty(details?.key);
  return {
    subject: key ? (namespace ? `${namespace}.${key}` : key) : undefined,
    prescription: nonEmpty(e.message),
  };
}

/**
 * The settings a refused save names, by the label each row draws
 * (objectui#13146): the manifest literal, through the same
 * `labels.fieldLabel` lookup `SettingsField` renders, so the toast and the row
 * call a setting by the same name in every pack.
 *
 * The refusal's `field` is the machine key and is never shown. The server's
 * `FieldError.label` is not read either: the settings service fills it with
 * the manifest literal, untranslated, so it would name the setting differently
 * from its row in any pack that translates the label. A key no specifier on
 * this page declares, or one whose label resolves empty, is left out: the page
 * has no product name for it, and its row (if any) carries its own message.
 * Order is the refusal's, which is the manifest's.
 */
function refusedSettingLabels(
  refused: ReadonlyArray<{ field: string }>,
  specifiers: ReadonlyArray<Specifier>,
  labels: SettingsLabelHelpers,
): string[] {
  const named: string[] = [];
  const seen = new Set<string>();
  for (const { field } of refused) {
    if (seen.has(field)) continue;
    seen.add(field);
    const spec = specifiers.find((s) => s.key === field);
    if (!spec) continue;
    const label = labels.fieldLabel(field, resolveLabel(spec.label));
    if (label) named.push(label);
  }
  return named;
}

/**
 * Specifier types that draw no value of their own: a `required` on one of
 * these names nothing an admin can fill, so the pre-save check skips it.
 */
const NON_INPUT_TYPES = new Set(['group', 'info_banner', 'child_pane', 'title_value', 'action_button']);

/**
 * The empty test the settings service applies to a `required` key: null,
 * undefined, or a string that is blank once trimmed. `false` and `0` are
 * values. Kept to the server's own predicate so the page and the server never
 * disagree about what "filled" means.
 */
function isEmptySettingValue(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/**
 * The value format each format-bearing specifier TYPE declares (objectui#13287):
 * ADR-0007's specifier table, "`email` / `url` / `phone` | typed input | string
 * | format validation" and "`color` | colour picker | hex string".
 *
 * Each grammar is the settings service's own, `DECLARED_VALUE_FORMATS` in
 * objectstack's `service-settings` (objectstack#24882), which refuses a miss at
 * the save door with one `FieldError` per key. Kept to the server's grammar so
 * the page never blocks a value the server and its readers accept, nor lets
 * through one the server will refuse:
 *
 *  - `email` — `local@domain` with a dotted domain.
 *  - `url` — `scheme://…`, a root-relative `/path`, a `data:` URI or a
 *    `blob:` URL (`branding.logo_url`'s reader takes absolute or relative).
 *  - `phone` — digits, spaces and `+ ( ) - .` only, at least 5 characters.
 *  - `color` — CSS hex, `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`.
 *
 * A `Map`, so a type spelled like an `Object.prototype` member looks up nothing.
 */
const DECLARED_VALUE_FORMATS: ReadonlyMap<string, RegExp> = new Map([
  ['email', /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/],
  ['url', /^(?:[a-z][a-z0-9+.-]*:\/\/\S+|\/\S*|data:\S+|blob:\S+)$/i],
  ['phone', /^[+()\-\s\d.]{5,}$/],
  ['color', /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i],
]);

/**
 * True when `value` misses the format its specifier `type` declares. A type
 * with no declared format, a non-string value, or an empty one passes: "no
 * value" is the `required` rule's business. Judged trimmed, as the server
 * judges it.
 */
function missesDeclaredFormat(type: string, value: unknown): boolean {
  const re = DECLARED_VALUE_FORMATS.get(type);
  if (!re || typeof value !== 'string' || value.trim() === '') return false;
  return !re.test(value.trim());
}

/**
 * The value a `json` key's draft stands for (objectstack#31241). The field is a
 * textarea, so its draft is the TEXT the admin typed; ADR-0007 declares a
 * `json` key persists an object, and the settings service refuses a string for
 * one. The text is parsed here, at save: blank text is a clear (`null`, back to
 * the default), text that does not parse is `{ ok: false }` and blocks the
 * save. A draft that is not a string (nothing typed yet) passes through.
 */
function parseJsonDraft(value: unknown): { ok: true; value: unknown } | { ok: false } {
  if (typeof value !== 'string') return { ok: true, value };
  if (value.trim() === '') return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(value) };
  } catch {
    return { ok: false };
  }
}

/**
 * The patch a save sends: the draft, with every `json` key's text replaced by
 * the value it parses to (objectstack#31241), so a `json` key never leaves the
 * page as text. Called only after {@link preSaveBlocks} passed, which refuses
 * text that does not parse; such a key would otherwise be sent unchanged and
 * refused by the server.
 */
function outgoingSettingsPatch(
  specifiers: ReadonlyArray<Specifier>,
  draft: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = { ...draft };
  for (const spec of specifiers) {
    if (spec.type !== 'json' || !spec.key || !(spec.key in draft)) continue;
    const parsed = parseJsonDraft(draft[spec.key]);
    if (parsed.ok) patch[spec.key] = parsed.value;
  }
  return patch;
}

/**
 * True when a `json` key's STORED value is text (objectstack#31241): a console
 * before that fix saved the textarea's text, so the setting holds a string
 * where ADR-0007 declares an object. A locked row is left alone: nothing on
 * this page can change it.
 */
function isStoredJsonText(spec: Specifier, resolved: { value?: unknown; locked?: boolean } | undefined): boolean {
  return spec.type === 'json' && !!resolved && !resolved.locked && typeof resolved.value === 'string';
}

/**
 * The draft a freshly loaded namespace starts with (objectstack#31241): every
 * `json` key whose stored value is text, with that text. The page only saves
 * what is in the draft, so without this an administrator told to "save the
 * page once" would find no Save at all and the text would stay text. Seeded,
 * the row counts as one unsaved change, and Save sends it through
 * {@link outgoingSettingsPatch} as the object it parses to. Text that does not
 * parse is blocked on its row like any other draft.
 */
function storedJsonTextDraft(payload: SettingsNamespacePayload): Record<string, unknown> {
  const draft: Record<string, unknown> = {};
  for (const spec of payload.manifest.specifiers) {
    if (!spec.key) continue;
    const resolved = payload.values[spec.key];
    if (isStoredJsonText(spec, resolved)) draft[spec.key] = resolved!.value;
  }
  return draft;
}

/**
 * Why the page blocked a save on one key: an empty `required`, a format miss,
 * or a `json` draft whose text does not parse (objectstack#31241).
 */
type PreSaveBlock = { key: string; rule: 'required' | 'format' | 'json'; type: string };

/**
 * The visible keys a save is blocked on, in manifest order: a `required` key
 * that holds no value (objectui#13239), or a value that misses the format its
 * type declares (objectui#13287). The spec declares `required` as "renderer +
 * server-side validation"; the server judges only the keys a save touches, so a
 * required key nobody edited is the renderer's half to check.
 *
 * - Visibility is the same `evalVisibility` reading the page renders by, over
 *   the live values (draft over stored): a hidden key is not checked.
 * - The value judged is the one the row shows (`liveValues`): the draft's when
 *   the key is in it, the stored value otherwise, unset for a default the
 *   server states is not in use. A set secret reads back as the mask, so it
 *   counts as filled.
 * - A locked row is not checked. An env lock reads back as `locked: true` with
 *   the environment's value in `value`, and the row's control is disabled, so
 *   nothing on this page could fill or fix it either way.
 */
function preSaveBlocks(
  specifiers: ReadonlyArray<Specifier>,
  values: SettingsNamespacePayload['values'],
  draft: Record<string, unknown>,
  liveValues: Record<string, unknown>,
): PreSaveBlock[] {
  const blocks: PreSaveBlock[] = [];
  for (const spec of specifiers) {
    const key = spec.key;
    if (!key || NON_INPUT_TYPES.has(spec.type)) continue;
    if (!evalVisibility(spec.visible, liveValues)) continue;
    const resolved = values[key];
    if (resolved?.locked) continue;
    let effective = liveValues[key];
    // A `json` key's draft is judged as the value its text parses to, and
    // only the draft: a value already stored is not this save's to block.
    if (spec.type === 'json' && key in draft) {
      const parsed = parseJsonDraft(draft[key]);
      if (!parsed.ok) {
        blocks.push({ key, rule: 'json', type: spec.type });
        continue;
      }
      effective = parsed.value;
    }
    if (spec.required && isEmptySettingValue(effective)) {
      blocks.push({ key, rule: 'required', type: spec.type });
    } else if (missesDeclaredFormat(spec.type, effective)) {
      blocks.push({ key, rule: 'format', type: spec.type });
    }
  }
  return blocks;
}

export function SettingsView() {
  const params = useParams<{ namespace?: string }>();
  const navigate = useNavigate();
  // objectui#4024 — the same convention the sibling `SettingsHub.tsx` already
  // uses (`useObjectTranslation` + `console.settings*`), rather than
  // `createSafeTranslation`: this is an app screen, not a published primitive
  // with provider-less consumers to keep green, and its own suites mount a
  // provider or pin the key-literal behaviour explicitly.
  const { t } = useObjectTranslation();
  const namespace = params.namespace ?? '';

  const [payload, setPayload] = useState<SettingsNamespacePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /**
   * The last load's failure, or null. `message` is the server's own sentence
   * when it sent one; without one the card shows `console.settingsView.loadError`,
   * translated at render so the fetch below reads no `t` (objectui#13254).
   */
  /**
   * The load's failure, or null. `managed` marks the hosted refusal
   * (`platformManaged.ts`): the platform provides this page's settings, so the
   * page says so instead of drawing an error or a form. `notFound` marks an
   * address that names no settings page (`SettingsPageNotFound.tsx`).
   */
  const [error, setError] = useState<{ message?: string; managed?: boolean; notFound?: boolean } | null>(null);
  /** Live edit map keyed by spec.key. Falls back to resolved value when undefined. */
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  /**
   * Per-field rejections from the last failed save, keyed by field name
   * (objectstack#4224). Empty until a save comes back `SETTINGS_VALIDATION`.
   *
   * Before #4224 the server sent this as a `Record<key, message>` hung beside
   * `error.code`, which `extractFieldErrors` could not read — so the whole
   * batch collapsed into one toast that named no field. It now arrives as the
   * declared `FieldError[]` under `error.details.fields`.
   *
   * Each carries the sentence the row shows and, for a `map` key, where the
   * refusal points inside the value (objectstack#31391), so the row and cell
   * it names are marked. A pre-save block points nowhere.
   */
  const [fieldErrors, setFieldErrors] = useState<Record<string, { message: string; at?: MapRefusalAt }>>({});
  /**
   * The last save's fail-closed crypto refusal, or null (objectui#4570).
   *
   * Unlike `fieldErrors` this deliberately does NOT clear when the key is
   * edited. A field error describes the VALUE the server saw, so typing
   * contradicts it; this describes the DEPLOYMENT's inability to encrypt, which
   * typing does not change. It clears when that claim can actually have become
   * false: a new save attempt, a save that succeeds, a discard, or a reload.
   */
  const [cryptoRefusal, setCryptoRefusal] = useState<CryptoRefusal | null>(null);
  /**
   * The row a blocked save moves focus to (objectui#13239). A fresh object per
   * request, so a second blocked save on the same key focuses it again.
   */
  const [focusKey, setFocusKey] = useState<{ key: string } | null>(null);
  const fieldListRef = useRef<HTMLDivElement>(null);
  /**
   * Counts the reads this page starts (objectui#13382). A read applies its
   * payload only while it is still the latest one, so a re-read that resolves
   * after a namespace change, or after a newer re-read, is dropped.
   */
  const readSeqRef = useRef(0);

  useEffect(() => {
    if (!focusKey) return;
    const row = Array.from(
      fieldListRef.current?.querySelectorAll<HTMLElement>('[data-settings-key]') ?? [],
    ).find((el) => el.dataset.settingsKey === focusKey.key);
    if (!row) return;
    // The control the row's label names, else the row's first focusable
    // control (a radio or checkbox group names itself from its label instead).
    const labelFor = row.querySelector('label[for]')?.getAttribute('for');
    const target =
      (labelFor ? row.ownerDocument.getElementById(labelFor) : null) ??
      row.querySelector<HTMLElement>(
        'input:not([type="hidden"]), textarea, [role="combobox"], [role="radio"], [role="checkbox"], [role="switch"], [role="slider"]',
      );
    target?.focus();
  }, [focusKey]);

  // objectui#13254 — the load is keyed on the namespace and nothing else. It
  // was a `useCallback` over `[namespace, t]` that this effect depended on, so
  // every new `t` re-ran it and the success path below dropped the draft in
  // place: i18next hands out a new `t` on a language switch and on every write
  // to its store. AGENTS.md #10: an effect never keys on a memoised identity.
  // The draft resets when the namespace changes, on save and on discard.
  useEffect(() => {
    if (!namespace) return;
    // A re-read still in flight for the namespace being left is now stale.
    readSeqRef.current += 1;
    const loadNamespace = async () => {
      setLoading(true);
      setError(null);
      try {
        const p = await getSettingsNamespace(namespace);
        setPayload(p);
        setDraft(storedJsonTextDraft(p));
        setFieldErrors({});
        setCryptoRefusal(null);
      } catch (err: any) {
        setError(
          isPlatformManagedRefusal(err?.status, err?.payload)
            ? { managed: true }
            : isUnknownSettingsPageRefusal(err?.status, err?.payload)
              ? { notFound: true }
              : { message: err?.message },
        );
      } finally {
        setLoading(false);
      }
    };
    void loadNamespace();
  }, [namespace]);

  /**
   * The served auth config's `features`, read once per page that can use them:
   * the AI page draws one line when the platform manages its provider
   * ({@link aiProviderManagedByPlatform}). The auth client holds the config
   * sign-in already read, so this asks no new request. The read goes through a
   * ref so the effect keys on the namespace alone (AGENTS.md #10).
   */
  const { getAuthConfig, refreshAuthConfig, refreshSession } = useAuth();
  // The first-run checklist keeps what it read; a save here has it read that row again.
  const checklist = useFirstRunChecklistEntry();
  const getAuthConfigRef = useRef(getAuthConfig);
  useEffect(() => {
    getAuthConfigRef.current = getAuthConfig;
  });
  const [authFeatures, setAuthFeatures] = useState<{ cloudManaged?: unknown } | null>(null);
  const readsAuthFeatures = namespace === AI_PROVIDER_NAMESPACE;
  useEffect(() => {
    if (!readsAuthFeatures) return;
    let live = true;
    Promise.resolve(getAuthConfigRef.current?.())
      .then((config) => {
        if (live) setAuthFeatures(config?.features ?? null);
      })
      .catch(() => {
        // Unreadable: no line, the page is what it serves.
      });
    return () => {
      live = false;
    };
  }, [readsAuthFeatures]);

  /**
   * The caller's address as the server judges it, on a page that draws it
   * ({@link CLIENT_ADDRESS_ROUTES}), or null: another page, not read yet, or
   * the read failed. A failure draws no note rather than a guess: each route is
   * gated to whoever may save its list and absent on an older server, and a
   * refused save still names the address in the row.
   */
  const [judgedRead, setJudgedRead] = useState<{
    namespace: string;
    judged: JudgedClientAddress;
  } | null>(null);
  useEffect(() => {
    const route = clientAddressRouteOf(namespace);
    if (!namespace || !route) return;
    let live = true;
    getJudgedClientAddress(route).then(
      (judged) => {
        if (live) setJudgedRead({ namespace, judged });
      },
      () => {
        // No note; see above.
      },
    );
    return () => {
      live = false;
    };
  }, [namespace]);
  // Tagged with the namespace it was read on, so another namespace's page
  // never draws it.
  const judgedAddress =
    judgedRead && judgedRead.namespace === namespace ? judgedRead.judged : null;
  const defaultCalendar = useDefaultCalendar(namespace);

  /**
   * The values the page shows, draft over stored: what the rows read, what
   * `visible` is judged against, and what a save is checked on. A key still at
   * its manifest default while the server states nothing is in use for it
   * (`live`, `source: 'none'`) shows as unset (objectstack#39044): that default
   * is not what runs, as mail's `smtp` on the development log is not.
   */
  const liveValues = useMemo(() => {
    const v: Record<string, unknown> = {};
    if (!payload) return v;
    for (const [k, r] of Object.entries(payload.values)) {
      v[k] = r.source === 'default' && payload.live?.[k]?.source === 'none' ? undefined : r.value;
    }
    return { ...v, ...draft };
  }, [payload, draft]);

  const dirtyKeys = useMemo(() => Object.keys(draft), [draft]);

  /** i18n helpers bound to this settings namespace. */
  const labels = useSettingsLabel(namespace);

  /** The Data Retention page's facts about its objects (objectstack#47390); inert elsewhere. */
  const retention = useRetentionPage(
    namespace,
    payload?.manifest.specifiers ?? NO_SPECIFIERS,
    liveValues[RETENTION_OVERRIDES_KEY],
  );
  /** The periods the pending save would shorten, while the page asks about them. */
  const [shortening, setShortening] = useState<ShortenedWindow[] | null>(null);

  // objectui#13163 — leaving the page asks first while it holds edits. Armed
  // exactly while the "N unsaved changes" bar is drawn: a loaded page, not the
  // skeleton or the error card. A draft outlives its page only across a
  // Back/Forward between two namespaces (the guard cannot see `popstate`); it
  // is then not on screen, so the skeleton and the error card must not prompt
  // for it — which is also why the error card's Back needs no guard. The
  // sentence is the existing `form.unsavedChanges` leave question.
  const hasUnsavedEdits =
    payload !== null && !loading && error === null && dirtyKeys.length > 0;
  const confirmLeave = useUnsavedLeaveGuard(hasUnsavedEdits, t('form.unsavedChanges'));

  if (!namespace) {
    return (
      <div className="p-6 text-muted-foreground">{t('console.settingsView.noNamespace')}</div>
    );
  }

  if (loading) {
    return (
      <div className="p-6 space-y-3 max-w-3xl">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-32 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (error?.managed) {
    // No form and no retry: nothing here is the administrator's to set.
    return (
      <div className="p-6 max-w-3xl">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4 me-1" /> {t('console.settingsView.back')}
        </Button>
        <Card className="mt-3" data-testid="settings-platform-managed">
          <CardContent className="py-8 text-center text-sm">
            <Cloud className="h-6 w-6 mx-auto mb-2 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">{t('console.settingsView.platformManagedTitle')}</p>
            <p className="mt-1 text-muted-foreground">{t('console.settingsView.platformManagedBody')}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (error?.notFound) {
    return <SettingsPageNotFound namespace={namespace} onBack={() => navigate(-1)} />;
  }

  if (error) {
    return (
      <div className="p-6 max-w-3xl">
        <Button variant="ghost" size="sm" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4 me-1" /> {t('console.settingsView.back')}
        </Button>
        <Card className="mt-3">
          <CardContent className="py-8 text-center text-sm text-destructive">
            {error.message ?? t('console.settingsView.loadError')}
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!payload) return null;

  const { manifest, values } = payload;
  const Icon = manifest.icon ? getLazyIcon(manifest.icon) : null;
  const title = labels.title(resolveLabel(manifest.label));
  const description = labels.description(manifest.description);
  const aiProviderManaged = aiProviderManagedByPlatform(namespace, manifest.specifiers, authFeatures);
  const currencyLocked = isCurrencyLockedInUse(namespace, payload);
  // objectstack#46460 — the server stores no guessed currency, so an empty
  // default currency shows a suggestion instead. It is drawn in the field and
  // is NOT part of `draft`: saving another setting on this page never stores
  // it, and it arms no leave question. Only its Confirm button, or a value
  // chosen by hand (then an ordinary edit), writes a currency.
  const currencySuggestion =
    namespace === LOCALIZATION_NAMESPACE && !(CURRENCY_KEY in draft)
      ? unsetCurrencySuggestion(manifest, values, readBrowserAnswers())
      : undefined;
  // Informational only (ADR-0157 D7): a calendar may keep its own zone.
  const calendarZone =
    namespace === LOCALIZATION_NAMESPACE
      ? calendarZoneMismatch(values[TIMEZONE_KEY]?.value, defaultCalendar)
      : null;

  /**
   * `access_policy` holds the screen watermark's switch, and the server states
   * the mark on the session. Read it again after a save, so the page of the
   * administrator who turned the switch shows the result at once.
   */
  const rereadSession = () => {
    if (namespace !== ACCESS_POLICY_NAMESPACE) return;
    void Promise.resolve(refreshSession?.()).catch(() => {
      // Keep the session the console holds; the next load reads again.
    });
  };

  /**
   * Read the namespace again after a successful save or action and take the
   * whole payload, manifest included (objectui#13382). The server computes
   * parts of the manifest on every read: objectstack#25448 puts a live-status
   * `info_banner` (id `live_status`) first in `manifest.specifiers`, and a
   * save can change what it says. The PUT answers values only, so without
   * this the banner kept the first load's text until a reload.
   *
   * The draft, field errors and crypto refusal are left alone: the caller
   * decides those. `loading` is not flipped, so the form does not flash its
   * placeholder. A failed re-read keeps what is on screen: the save or action
   * itself succeeded, so the page must not turn into an error.
   *
   * objectstack#39255 — the served auth config is read again too. A save can
   * move what it serves (`features.emailDelivery` once mail is set up, the
   * sign-in doors), and the console reads it once per signed-in stretch, so
   * without this the invite dialogs kept saying no email goes out until a
   * reload. A failed re-read keeps the old answer, as above.
   */
  const reread = async (ns: string) => {
    void Promise.resolve(refreshAuthConfig?.()).catch(() => {
      // Keep the answer the console holds; the next sign-in reads again.
    });
    const seq = ++readSeqRef.current;
    try {
      const fresh = await getSettingsNamespace(ns);
      if (readSeqRef.current === seq) {
        setPayload(fresh);
        // An edit to a currency this read finds locked could only be refused,
        // and would take the page's other edits down with it.
        if (isCurrencyLockedInUse(ns, fresh)) {
          setDraft((d) => (CURRENCY_KEY in d ? omitKey(d, CURRENCY_KEY) : d));
        }
      }
    } catch {
      // Keep the page as it is; the next load or save reads again.
    }
  };

  /** Confirm: stores the suggested currency alone, and leaves the page's edits as they are. */
  const onConfirmCurrency = async (currency: string) => {
    if (saving) return;
    setSaving(true);
    try {
      const res = await saveSettingsNamespace(
        namespace,
        outgoingSettingsPatch(manifest.specifiers, { [CURRENCY_KEY]: currency }),
      );
      setPayload({ ...payload, values: { ...values, ...res.values } });
      setFieldErrors((e) => (CURRENCY_KEY in e ? omitKey(e, CURRENCY_KEY) : e));
      toast.success(t('console.settingsView.saved'));
      checklist?.settingsSaved(namespace);
      void reread(namespace);
    } catch (err) {
      const failure = err as { message?: string; payload?: { error?: { message?: string } } } | undefined;
      const message = failure?.payload?.error?.message ?? failure?.message ?? t('console.settingsView.saveFailed');
      setFieldErrors((e) => ({ ...e, [CURRENCY_KEY]: { message } }));
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const onSave = async () => {
    if (dirtyKeys.length === 0) return;
    // objectui#13239 — a visible required field left empty blocks the save
    // here: no request goes out, each such row is marked through the same
    // field-error slot a server refusal uses, and focus moves to the first.
    // objectui#13287 — a value that misses its type's declared format blocks
    // the same way, with one message per format naming what is expected.
    const blocked = preSaveBlocks(manifest.specifiers, values, draft, liveValues);
    if (blocked.length > 0) {
      const messageFor = ({ rule, type }: PreSaveBlock): string => {
        if (rule === 'required') return t('form.fieldRequired');
        if (rule === 'json') return t('fields.object.invalidJson');
        if (type === 'email') return t('validation.email');
        if (type === 'url') return t('validation.url');
        if (type === 'phone') return t('console.settingsView.invalidPhone');
        return t('console.settingsView.invalidColor');
      };
      setFieldErrors(Object.fromEntries(blocked.map((b) => [b.key, { message: messageFor(b) }])));
      setFocusKey({ key: blocked[0].key });
      const named = refusedSettingLabels(
        blocked.map(({ key }) => ({ field: key })),
        manifest.specifiers,
        labels,
      );
      if (named.length > 0) {
        toast.error(
          t('console.settingsView.fieldErrorsToast', {
            count: named.length,
            settings: named.join(t('validation.formInvalidJoiner')),
          }),
        );
      }
      return;
    }
    // objectstack#47390 — a shorter retention erases records at the next
    // cleanup, so it is asked about before anything is sent.
    if (namespace === LIFECYCLE_NAMESPACE && RETENTION_OVERRIDES_KEY in draft) {
      setSaving(true);
      const shortened = await retention
        .shortenedBy(values[RETENTION_OVERRIDES_KEY]?.value, draft[RETENTION_OVERRIDES_KEY])
        .finally(() => setSaving(false));
      if (shortened.length > 0) {
        setShortening(shortened);
        return;
      }
    }
    await storeDraft();
  };

  /** Sends the page's edits, past every question asked before a save. */
  const storeDraft = async () => {
    setSaving(true);
    // Each attempt re-derives the refusal from scratch, so the panel always
    // reflects THIS save's verdict rather than a stale one from a previous try.
    setCryptoRefusal(null);
    try {
      const res = await saveSettingsNamespace(namespace, outgoingSettingsPatch(manifest.specifiers, draft));
      setPayload({ ...payload, values: { ...values, ...res.values } });
      setDraft({});
      setFieldErrors({});
      toast.success(t('console.settingsView.saved'));
      checklist?.settingsSaved(namespace);
      void reread(namespace);
      rereadSession();
    } catch (err: any) {
      const apiError = err?.payload?.error;
      if (apiError?.code === 'SETTINGS_LOCKED') {
        // `lockedKeyOf` reads both wire positions — see its note (objectstack#4224).
        const key = lockedKeyOf(apiError);
        // Parameterized, not concatenated: the key is spliced INTO the
        // sentence, so a pack can place it where its own grammar wants.
        toast.error(
          key
            ? t('console.settingsView.lockedByEnv', { key })
            : t('console.settingsView.lockedByEnvNoKey'),
        );
      } else if (apiError?.code === 'SETTINGS_CRYPTO_UNAVAILABLE') {
        // The deployment cannot encrypt a declared-secret key, so the write was
        // refused (objectstack#8396). This is neither a per-field rejection nor
        // a transient failure the user can retry their way out of — it stays on
        // screen as its own state, carrying the server's prescription, until
        // the deployment is reconfigured.
        //
        // The toast mirrors SETTINGS_LOCKED above: a code-specific sentence
        // naming the subject, not the generic `err.message`. It fires for the
        // same reason the validation branch's does — the panel can be scrolled
        // out of view, and a save that silently does nothing is the worse
        // failure.
        const refusal = cryptoRefusalOf(apiError);
        setCryptoRefusal(refusal);
        toast.error(
          refusal.subject
            ? t('console.settingsView.cryptoRefusalToast', { subject: refusal.subject })
            : t('console.settingsView.cryptoRefusalToastNoSubject'),
        );
      } else if (isPlatformManagedRefusal(err?.status, err?.payload)) {
        // A page read before the environment became hosted wrote a key the
        // platform now manages: nothing was written.
        toast.error(t('console.settingsView.platformManagedTitle'));
      } else {
        // Per-field rejections render against the inputs that caused them
        // (objectstack#4224). `extractFieldErrors` reads `details.fields`, so it
        // is handed `error` — the object that carries `details` — not the
        // whole body.
        //
        // The toast still fires: the offending field can be scrolled out of
        // view, or hidden behind a `visible` expression, and a save that
        // silently does nothing is the worse failure.
        //
        // With per-field rejections the toast names the settings by their
        // labels and leaves the reasons to the rows (objectui#13146). The
        // server's summary sentence (`SettingsValidationError.message`) is
        // written for logs: it leads with the namespace and each machine key,
        // calls every refusal "incomplete" even for a malformed value, and
        // repeats each row's whole message, help text included.
        // `{{settings}}` is the labels joined with the pack's own list
        // separator, the one the record form's field lists use.
        //
        // objectstack#30206 — a format miss (`invalid_format`) reads in the
        // console's words and the reader's language; every other refusal
        // keeps the server's sentence (`settingsFieldRefusals`).
        const perField = settingsFieldRefusals(apiError, manifest.specifiers, fieldWording(labels), t);
        if (perField?.length) {
          setFieldErrors(Object.fromEntries(perField.map((f) => [f.field, { message: f.message, at: f.at }])));
          const named = refusedSettingLabels(perField, manifest.specifiers, labels);
          toast.error(
            named.length > 0
              ? t('console.settingsView.fieldErrorsToast', {
                  count: named.length,
                  settings: named.join(t('validation.formInvalidJoiner')),
                })
              : t('console.settingsView.saveFailed'),
          );
        } else {
          // Not field-scoped (a 403, an unknown key, a server fault): the
          // server's sentence is the only account of what happened.
          toast.error(err?.message ?? t('console.settingsView.saveFailed'));
        }
      }
    } finally {
      setSaving(false);
    }
  };

  /**
   * Clear the value stored beneath an env pin (objectstack#30665): `null` for
   * this one key, the write the server lets through a pin (ADR-0007 D6). It
   * writes at once, after the row's own confirm, and leaves the draft alone: the
   * row cannot be edited, so the clear is not one of the page's edits. The pin
   * still answers the key, so the row reads the env value before and after.
   */
  const onClearSaved = async (key: string) => {
    setSaving(true);
    try {
      const res = await saveSettingsNamespace(namespace, { [key]: null });
      setPayload({ ...payload, values: { ...values, ...res.values } });
      toast.success(t('console.settingsView.savedCleared'));
      checklist?.settingsSaved(namespace);
      void reread(namespace);
      rereadSession();
    } catch (err: any) {
      // The pin itself never refuses a clear, so a refusal here is something
      // else (a lock a stored row carries, a 403): the server's sentence says
      // which, and `lockedByEnv` would misname it.
      toast.error(err?.message ?? t('console.settingsView.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const onAction = async (actionId: string) => {
    setSaving(true);
    try {
      const result = await runSettingsAction(namespace, actionId, draft);
      if (result.ok) {
        toast.success(result.message ?? t('console.settingsView.actionSucceeded'));
        checklist?.settingsSaved(namespace);
        // An action does not save the draft, so the draft stays as it is.
        void reread(namespace);
      } else {
        toast.error(result.message ?? t('console.settingsView.actionFailed'));
      }
    } catch (err: any) {
      toast.error(
        isPlatformManagedRefusal(err?.status, err?.payload)
          ? t('console.settingsView.platformManagedTitle')
          : (err?.message ?? t('console.settingsView.actionFailed')),
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    // ADR-0167 D1 / D3 (objectstack#41436) — a settings namespace is a
    // column page: the 48px bar names it, and its title, the Beta badge and
    // the description with "All settings" as its first crumb (objectui#12606)
    // sit first in the centred 720px column.
    <ConsoleColumnPage
      title={title}
      badge={
        manifest.beta ? (
          // `settingsHub.beta`, not a settingsView twin: it is the same
          // release-stage badge on the same feature, and zh deliberately
          // keeps it Latin (allowlisted in untranslated-identity-4376).
          // A second key would be one more thing to keep in step. Drawn
          // beside the column's title, not in the bar, which names the page.
          <Badge variant="secondary">{t('console.settingsHub.beta')}</Badge>
        ) : undefined
      }
      subtitle={description}
      breadcrumb={
        <span className="me-1.5 inline-flex items-center gap-1 align-top">
          <button
            type="button"
            className="hover:text-foreground hover:underline"
            onClick={() => confirmLeave(() => navigate('/system/settings'))}
            data-testid="settings-breadcrumb-hub"
          >
            {t('console.settingsView.backToHub')}
          </button>
          <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
        </span>
      }
      icon={
        Icon ? (
          // eslint-disable-next-line react-hooks/static-components -- getLazyIcon returns a module-cached stable component per name, not one created during render
          <Icon className="h-4 w-4" />
        ) : undefined
      }
      width={720}
      bodyClassName="pb-32"
      data-testid="settings-view-page"
    >
      {manifest.helpText ? (
        <p className="text-sm text-muted-foreground whitespace-pre-wrap">{manifest.helpText}</p>
      ) : null}

      {aiProviderManaged ? (
        <Card className="mt-4" data-testid="settings-ai-provider-managed">
          <CardContent className="py-3">
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Cloud className="h-4 w-4 shrink-0" aria-hidden="true" />
              {t('console.settingsView.aiProviderManaged')}
            </p>
          </CardContent>
        </Card>
      ) : null}

      {cryptoRefusal ? (
        <Card className="mt-4 border-destructive/50 bg-destructive/5">
          <CardContent className="py-4">
            <div role="alert" className="flex items-start gap-3">
              <ShieldAlert className="h-5 w-5 mt-0.5 shrink-0 text-destructive" />
              <div className="flex-1 text-sm">
                <p className="font-medium text-destructive">
                  {t('console.settingsView.cryptoRefusalTitle')}
                </p>
                <p className="mt-1">
                  {cryptoRefusal.subject ? (
                    <>
                      <code className="font-mono text-xs">{cryptoRefusal.subject}</code>{' '}
                      {t('console.settingsView.cryptoRefusalSubjectSuffix')}
                    </>
                  ) : (
                    t('console.settingsView.cryptoRefusalNoSubject')
                  )}
                </p>
                {cryptoRefusal.prescription ? (
                  <p className="mt-2 text-muted-foreground whitespace-pre-wrap">
                    {cryptoRefusal.prescription}
                  </p>
                ) : null}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {namespace === COMPANY_NAMESPACE ? (
        // objectstack#48185 — not settings: a rename writes at once and leaves
        // the page's edits alone; the re-read takes the name an unsaved legal
        // name shows.
        <CompanyOrganizationSection onRenamed={() => void reread(namespace)} />
      ) : null}

      <div className="mt-6 divide-y first:mt-0" ref={fieldListRef}>
        {manifest.specifiers
          .filter((spec) => evalVisibility(spec.visible, liveValues))
          .map((spec, idx) => {
            const key = spec.key;
            const resolved = key ? values[key] : undefined;
            const current = key ? liveValues[key] : undefined;
            const onChange = (v: unknown) => {
              if (!key) return;
              setDraft((d) => ({ ...d, [key]: v }));
              // Clear this field's rejection the moment it is edited. The
              // error describes the value the server saw, so keeping it on
              // screen while the user types contradicts what is in the box —
              // and the next save re-derives the set from scratch anyway.
              setFieldErrors((e) => (key in e ? omitKey(e, key) : e));
            };
            const row = (
              <SettingsField
                key={(key ?? `_layout_${idx}`) + idx}
                spec={spec}
                resolved={resolved}
                value={key === CURRENCY_KEY && currencySuggestion !== undefined ? currencySuggestion : current}
                onChange={onChange}
                onAction={spec.type === 'action_button' ? () => onAction(spec.id ?? key ?? 'test') : undefined}
                locked={resolved?.locked}
                inUseLocked={currencyLocked && key === CURRENCY_KEY}
                saving={saving}
                labels={labels}
                error={key ? fieldErrors[key]?.message : undefined}
                errorAt={key ? fieldErrors[key]?.at : undefined}
                mapFacts={retention.factsFor(spec)}
                note={
                  judgedAddress &&
                  clientAddressRouteOf(namespace) !== undefined &&
                  key === CLIENT_ADDRESS_KEY
                    ? clientAddressNote(judgedAddress, t)
                    : calendarZone && key === TIMEZONE_KEY
                      ? t('console.settingsView.calendarZoneDiffers', { ...calendarZone })
                      : currencyLocked && key === CURRENCY_KEY
                        ? t('console.settingsView.inUseLockNote')
                        : namespace === LOCALIZATION_NAMESPACE && key === CURRENCY_KEY
                          ? currencyChoiceNote(
                              {
                                set: isKeySet(CURRENCY_KEY, resolved),
                                suggestion: currencySuggestion,
                                shown: currencySuggestion ?? String(current ?? ''),
                                pinned: !!resolved?.locked,
                              },
                              t,
                            )
                          : isStoredJsonText(spec, resolved)
                            ? t('console.settingsView.jsonStoredAsText')
                            : undefined
                }
                // The scope the server writes this key at: the specifier's
                // own, else the manifest's, else the spec's default `tenant`.
                writeScope={spec.scope ?? manifest.scope ?? 'tenant'}
                onClearSaved={key ? () => onClearSaved(key) : undefined}
              />
            );
            // The logo's Upload image control (objectstack#39547), under its row.
            return isBrandingLogoRow(namespace, key) ? (
              <BrandingLogoUpload key={key} value={current} onUploaded={onChange} disabled={!!resolved?.locked || saving}>
                {row}
              </BrandingLogoUpload>
            ) : key === CURRENCY_KEY && currencySuggestion !== undefined ? (
              // The suggestion's one click (objectstack#46460), under its row.
              <div key={key}>
                {row}
                <div className="pb-4">
                  <Button
                    size="sm"
                    onClick={() => void onConfirmCurrency(currencySuggestion)}
                    disabled={saving}
                    data-testid="settings-confirm-suggested-currency"
                  >
                    {saving ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : null}
                    {t('console.settingsView.currencySuggestedConfirm', { currency: currencySuggestion })}
                  </Button>
                </div>
              </div>
            ) : row;
          })}
      </div>

      <RetentionShortenDialog
        shortened={shortening}
        page={retention}
        onCancel={() => setShortening(null)}
        onConfirm={() => {
          setShortening(null);
          void storeDraft();
        }}
      />

      {dirtyKeys.length > 0 ? (
        // objectstack#39802 — sticky to the bottom of the settings pane, not
        // fixed across the viewport: a fixed bar ran under the sidebar and
        // covered its account footer.
        <div className="sticky bottom-0 bg-background/95 backdrop-blur border-t shadow-lg z-40">
          <div className="max-w-3xl mx-auto px-6 py-3 flex items-center justify-between">
            {/* i18next's plural mechanism, NOT an English `change(s)`: the
                count picks the pack's own plural slot, and the base key serves
                every CLDR category a pack does not enumerate (objectui#3863) —
                which is what keeps `ru` Russian at 2 and 5. */}
            <div className="text-sm text-muted-foreground" data-testid="settings-unsaved-count">
              {t('console.settingsView.unsavedCount', { count: dirtyKeys.length })}
            </div>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft({});
                  // Discarding reverts to the stored values, so rejections of
                  // the edits being thrown away go with them.
                  setFieldErrors({});
                  setCryptoRefusal(null);
                }}
                disabled={saving}
              >
                <RotateCcw className="h-4 w-4 me-1" /> {t('console.settingsView.discard')}
              </Button>
              <Button onClick={onSave} disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 me-1 animate-spin" /> : null}
                {t('console.settingsView.saveChanges')}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </ConsoleColumnPage>
  );
}
