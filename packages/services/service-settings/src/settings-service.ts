// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { FieldError } from '@objectstack/spec/api';
import {
  APP_SETTINGS_NAMESPACE_PREFIX,
  appSettingsManifestOf,
  appSettingsNamespace,
} from '@objectstack/spec/system';
import type {
  AppSettingParsed,
  AppSettingsParsed,
  SettingsManifest,
  ResolvedSettingValue,
  SettingsNamespacePayload,
  SettingsActionResult,
  SpecifierScope,
  SpecifierValueDomain,
  SettingsChangeEvent,
  SettingsChangeHandler,
  SettingsUnsubscribe,
} from '@objectstack/spec/system';
import {
  type DeclaredMapShape,
  type MapShapeMiss,
  declaredMapShape,
  firstMapShapeMiss,
  mapMissSentence,
} from './map-shape.js';
import type { AppSettingsQuery, IAppSettingsReader, IPubSub } from '@objectstack/spec/contracts';
import { countedAppSetting, isOfAppSettingType } from './app-setting-value.js';
import { assertWriteServed, rowsInForce } from './cloud-managed-settings.js';
import {
  SETTINGS_CHANGE_CLUSTER_CHANNEL,
  type ClusterSettingsChangePayload,
} from './settings-cluster-channel.js';
import {
  type CryptoAdapter,
  NoopCryptoAdapter,
  providesConfidentiality,
  settingAuditDigest,
} from './crypto-adapter.js';
import {
  type SettingsActionHandler,
  type SettingsDeclaredDefault,
  type SettingsLiveStatus,
  type SettingsLiveStatusProvider,
  type SettingsLiveValue,
  type SettingsOptionSource,
  type SettingsOptionSourceAnswer,
  type SettingsWritePredicate,
  type SettingsWritePredicateOptions,
  type SettingsRequestTransport,
  type SettingsDisplayOptions,
  type SettingsWriteOptions,
  SETTINGS_LIVE_STATUS_BANNER_ID,
  type SettingsAuditSink,
  type SettingsContext,
  type SettingsEngine,
  type SettingsRow,
  type SettingsServiceOptions,
  envKeyOf,
  SettingsCryptoUnavailableError,
  SettingsEngineNotBoundError,
  SettingsForbiddenError,
  SettingsLockedError,
  SettingsValidationError,
  UnknownKeyError,
  UnknownNamespaceError,
} from './settings-service.types.js';
// The published field-message catalog (ADR-0114). Rendered for the
// `value_domain` refusal so the settings door and the record write path say
// one thing about one domain; every other refusal here still carries its own
// hand-written sentence, unchanged.
import { renderValidationMessage } from '@objectstack/spec/system';
// The one predicate every layer asks "does this posture wall organizations
// off from each other?" with (`group` / `isolated`), never a re-spelled list.
import { postureEnforcesWall, type TenancyPosture } from '@objectstack/spec/security';
import {
  organizationIdOf,
  organizationReachAdmits,
  organizationReachRowOwner,
  resolveGuestOrganization,
  resolveOrganizationReach,
  UNOWNED_ORGANIZATION_REACH,
  type OrganizationReach,
  type SystemWriteOrganizationDecision,
} from '@objectstack/core';
import { SETTINGS_SECRET_MASK } from './settings-secret-redaction.js';
import { USER_OBJECT, assertUserReferenceResolves, registeredLabel } from './actor-reference.js';
import { settingsActionCopy } from './settings-action-copy.js';
import { homeCurrencyUnsetSentence } from './localization-currency-lock.js';
import type { HomeCurrencyUnsetWordingInput } from '@objectstack/objectql';
import { organizationNameOf, takesOrganizationNameDefault } from './organization-name-default.js';
import {
  firstRejectedDomainMember,
  knownValueDomain,
  valueDomainPhrasing,
} from './value-domains.js';
import {
  evaluateVisibility,
  referencedKeys,
  visibilitySource,
  VisibilityParseError,
} from './visibility-eval.js';

const DEFAULT_OBJECT = 'sys_setting';

/**
 * The tenant-less object that stores the cascade's GLOBAL rung (ADR-0131 D7).
 *
 * The global rung left the tenant-scoped `sys_setting`: a deployment-level
 * value has no organization, and a tenant-scoped table could only hold it as a
 * NULL-organization row that a walled posture hides from every reader. So the
 * rung has its own store, read and written ONLY here:
 *
 *  - a write at a key whose declared scope is `global` lands in this object,
 *    keyed `(namespace, key)` — never in `sys_setting`;
 *  - the resolver's global rung is read from this object and nowhere else.
 *    `sys_setting` reads exclude `scope = 'global'` in the query itself, so a
 *    row a pre-v18 database still holds there is not a second source for the
 *    rung. Moving those rows is the v18 upgrade ceremony's job (ADR-0131 D14:
 *    a manual operator step behind a boot refusal), ⛔ never a fallback read
 *    here and never an automatic move at boot.
 *
 * The rank table ({@link SettingsService.scopeRank}), the `source: 'global'`
 * resolution value and `SpecifierScope` are unchanged: they name the cascade
 * rung, not its storage.
 */
const PLATFORM_SETTING_OBJECT = 'sys_platform_setting';

/**
 * [#40808] The prefix of a namespace {@link SettingsService.recordOnce} keeps
 * its rows under. `registerManifest` refuses any namespace under it, in any
 * letter case, so no
 * manifest can register one: the settings door answers `SETTINGS_UNKNOWN_NAMESPACE` for it,
 * and Setup neither lists nor writes it.
 */
export const INTERNAL_RECORD_NAMESPACE_PREFIX = 'internal:';

/**
 * The platform-scope capability (`PLATFORM_CAPABILITIES`,
 * `@objectstack/spec/security`) every platform-scope settings manifest reads
 * and writes behind, and the one that marks an HTTP caller as the platform
 * rung a lock at the write's own rung does not bind
 * ({@link SettingsService.writesAsPlatform}).
 */
const PLATFORM_SETTINGS_CAPABILITY = 'manage_platform_settings';

/**
 * The execution context `SettingsService`'s own reads and writes of its two
 * stores — `sys_setting` and {@link PLATFORM_SETTING_OBJECT} — run under
 * (#8030, #21913).
 *
 * Both are platform-owned tables with platform-owned columns (`value_enc`,
 * `updated_by` are declared `readonly: true`), and this service is the only
 * writer of them — after its own capability, lock and validation gates. See
 * {@link SettingsService.upsertRow} for the full argument and for why the field
 * stays `readonly` for everybody else. On `sys_platform_setting` the opt-in also
 * carries the read past the object's own `requiredPermissions` gate: the
 * settings door in front of the service has already applied the manifest's
 * capability, and the platform-only capability on the object governs the
 * generic data API, not this service's plumbing (ADR-0131 D7).
 *
 * The reads ({@link SettingsService.loadRows}, `upsertRow`'s existence probe,
 * and [#21908] `readStoredHandle`'s re-read of the stored handle) and
 * `upsertRow`'s insert carry it too. They are plumbing: the door in front
 * of them, when there is one, has already authorized the caller, and
 * `loadRows` runs on every request's execution-context build. Without it they
 * reach the data engine with no principal and no system opt-in — the
 * principal-less hand-off ADR-0096 D5 closes — so the explicit opt-in is what
 * keeps them working once that hand-off denies.
 *
 * Frozen so a downstream engine adapter cannot mutate the service's posture by
 * writing into the bag it was handed.
 */
const SETTINGS_SYSTEM_CONTEXT = Object.freeze({ isSystem: true as const });

/**
 * The caller's user id, or `null` when the context names no user.
 *
 * The user rung is per owner: a `scope: 'user'` row belongs to the user its
 * `user_id` names. So the rung answers a resolve only for that same user
 * ({@link SettingsService.resolveKeyFromRows}), and a write of a user-scoped
 * key needs a user to pin the row to ({@link SettingsService.setMany} refuses
 * one without). An absent or empty id names nobody, and both read as "no user"
 * here: the read falls through to the tenant rung, then global, then the
 * default, and the write is refused.
 */
function callerUserIdOf(ctx: SettingsContext): string | null {
  return typeof ctx.userId === 'string' && ctx.userId !== '' ? ctx.userId : null;
}

/**
 * The caller's organization, and a row's.
 *
 * `sys_setting` declares its row identity as `(organization_id, namespace,
 * key, scope, user_id)`: a `tenant` row is one row PER ORGANIZATION, and a
 * `user` row belongs to one user in one organization. This service reads and
 * writes that table under its own system context, which carries no
 * organization, so neither the driver's tenant scope nor the security layer's
 * organization wall ever reaches those calls. The organization therefore has
 * to be carried here, explicitly, in every `where` and every written row — it
 * is taken from `SettingsContext.tenantId`, which the HTTP door fills from the
 * vetted authorization context, and handed to core security's reach rule
 * ({@link organizationReachOf}). An absent or empty id names no organization —
 * for the caller and for a row alike, spelled one way ({@link organizationIdOf}).
 */
function organizationOf(row: SettingsRow): string | null {
  return organizationIdOf(row.organization_id);
}

/*
 * Which `sys_setting` rows a caller's `tenant` and `user` rungs may draw on is
 * core security's ONE organization-reach rule ([ADR-0131 D1/D8/D9],
 * `OrganizationReach` / `resolveOrganizationReach`, `@objectstack/core`) — the
 * rule the resolver's direct localization fallback asks too, so the fallback
 * never answers what this service would refuse:
 *
 *  - `own` — that organization's rows, and only those. The organization is the
 *    caller's own, or — for a caller that names none where no wall stands —
 *    the one organization ADR-0131 D9's predicate derives
 *    ({@link SettingsOrganizationSource}): a process-wide reader (an email
 *    brand name, a boot-time locale) reads, and writes, as the organization it
 *    serves.
 *  - `no-organization-object` — the composition registers no organization
 *    object: the rows written with no organization.
 *  - `unowned` — no organization to name: no tenant or user rung at all; the
 *    global rung and the default answer.
 *
 * This service supplies the facts ({@link SettingsService.organizationReachOf}):
 * the posture IN FORCE, and D9's decision from its organization source.
 */

/**
 * The reach of a caller with no organization to name — and the reach a read of
 * a `global` key is made with: such a key has no tenant or user rung, so no
 * reach could change its answer, and no row below the global rung is loaded.
 */
const UNOWNED: OrganizationReach = UNOWNED_ORGANIZATION_REACH;

/**
 * Where the service learns the tenancy posture IN FORCE — the `tenancy`
 * service's answer, which the plugin supplies at bind time. `undefined` means
 * the composition reports no posture (no `tenancy` service registered).
 */
export type SettingsTenancyPostureSource = () =>
  | TenancyPosture
  | undefined
  | Promise<TenancyPosture | undefined>;

/**
 * Where the service learns which organization a caller that names none acts
 * in, where no wall stands — ADR-0131 D9's predicate
 * (`resolveSystemWriteOrganization`), answered from the composition's own
 * facts. The plugin supplies it at bind time; it is asked only for such a
 * caller, on a key below the global rung.
 *
 * Unset, the service asks the same predicate itself, through the engine it
 * holds ({@link SettingsService.organizationReachOf}). A host that binds its own
 * engine on a composition with no organization object states that with a
 * source answering `{ kind: 'no-organization-object' }`. A service with no
 * engine at all (the in-memory store) holds no organization's rows, and keeps
 * that reading.
 */
export type SettingsOrganizationSource = () => Promise<SystemWriteOrganizationDecision>;

/**
 * A value recorded in the database for one key, answered above its cascade
 * ({@link SettingsService.registerRecordedValue}); `undefined` where nothing
 * is recorded for the caller, so the cascade answers.
 *
 * `organization` is the organization the cascade reads this caller's stored
 * rows as ({@link organizationReachRowOwner}): an id, `null` where the
 * composition has no organization object, `undefined` where none can be named
 * (none yet, several, or a wall). Asked on demand and never remembered: a
 * second organization changes the answer.
 *
 * `alongside` sends the reads of the cascade beneath. A provider that asks the
 * database calls it as it does, so that the two are one round trip and not two;
 * its own answer still comes first. ⛔ Never called where nothing is read, or
 * where the cascade must be read after the record (an open unit of work).
 */
export type SettingsRecordedValue = (
  ctx: SettingsContext,
  organization: () => Promise<string | null | undefined>,
  alongside?: () => void,
) => Promise<ResolvedSettingValue | undefined>;

/**
 * The capability a namespace's read requires when its manifest declares no
 * `readPermission` — and therefore the one a row of a namespace with NO
 * registered manifest requires at the generic read door. One constant, read by
 * both, so the two defaults cannot drift apart.
 */
const DEFAULT_READ_CAPABILITY = 'setup.access';

/**
 * Value-bearing specifier types — drives which entries we expect to
 * find in the K/V store. Keeps the resolver in sync with the spec
 * without importing the (large) Zod enum at runtime.
 */
const LAYOUT_ONLY_TYPES = new Set([
  'group',
  'info_banner',
  'child_pane',
  'title_value',
  'action_button',
]);

/**
 * Specifier types whose stored value must be a member of the declared
 * `options` table.
 *
 * THE list is the spec's, not a judgement call made here: `SpecifierSchema`'s
 * superRefine (`settings-manifest.zod.ts`) rejects a manifest that authors one
 * of exactly these three types without a non-empty `options`. So "the types
 * that must declare an option table" and "the types whose value is checked
 * against it" name the same set — declared IS enforced, with no third list to
 * drift. `radio` and `multiselect` have no producer manifest today; they are
 * covered anyway because the alternative is that the first manifest to author
 * one silently re-opens this exact hole.
 */
const OPTION_BEARING_TYPES = new Set(['select', 'radio', 'multiselect']);

/**
 * The declared option values, in string form.
 *
 * String form because a stored value has been through JSON (and, over the REST
 * boundary, a form post): an option declared `value: 30` is legitimately read
 * back as `'30'`, and rejecting that would be enforcing the transport rather
 * than the enumeration. Same rule the record validator applies to
 * `select`/`multiselect` field options (objectui#2729).
 */
function declaredOptionValues(options: unknown): string[] {
  if (!Array.isArray(options)) return [];
  const out: string[] = [];
  for (const opt of options) {
    if (!opt || typeof opt !== 'object') continue;
    const v = (opt as Record<string, unknown>).value;
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      out.push(String(v));
    }
  }
  return out;
}

/**
 * The first member of `value` that the declared table does not admit, or
 * `null` when every member is admissible.
 *
 * ONE comparison, shared by both paths that produce an effective value — the
 * save path ({@link SettingsService.validatePatch}) and the env path
 * ({@link SettingsService.get} / `reportRejectedEnvOverride`). #5204 exists
 * precisely because one of those two checked the option table and the other
 * did not; two open-coded copies of this comparison would be the same defect
 * deferred rather than fixed.
 *
 * `multiselect` stores an array, `select`/`radio` a scalar; both are checked
 * element-wise against the one table. A scalar arriving at a multiselect is
 * wrapped rather than rejected — policing the value's SHAPE is a different
 * constraint (`invalid_type`) with a different owner, and inventing it here
 * would reject writes this check was never asked to touch.
 *
 * Returns a WRAPPER, not the offending value itself: a bare return cannot
 * distinguish "nothing was rejected" from "the rejected member WAS
 * `undefined`", and the latter would slip through the check. Same reason the
 * implementation uses `findIndex` rather than `find`.
 */
function firstRejectedOption(allowed: string[], value: unknown): { value: unknown } | null {
  const picked = Array.isArray(value) ? value : [value];
  const at = picked.findIndex((v) => !allowed.includes(String(v)));
  return at === -1 ? null : { value: picked[at] };
}

/**
 * The value bounds a specifier declares — `min`/`max` (numeric window),
 * `step` (numeric grid) and `minLength`/`maxLength` (string length window), as
 * `SpecifierSchema` spells them (#5932, #6199).
 */
interface DeclaredBounds {
  min?: number;
  max?: number;
  /**
   * The grid spacing, from the `step` declared under `SpecifierSchema`'s
   * "numeric bounds and step" comment (#6199). Only ever set to a FINITE
   * POSITIVE number — see {@link declaredBounds} for why a `0`, a negative or a
   * non-finite `step` declares no grid at all rather than an impossible one.
   */
  step?: number;
  minLength?: number;
  maxLength?: number;
}

/** A breached bound, in the form both call sites need to report it. */
interface RangeViolation {
  /**
   * `FieldErrorCode`, ADR-0114 — the member that mirrors the breached property.
   *
   * The window codes are the property's own name (`min` → `min_value`). A grid
   * breach has no such member, so it takes `invalid_value`, the catalog's
   * declared slot for "rejected for a reason no other member names" — the same
   * verdict `rest-server.ts` already reaches for Zod's `not_multiple_of`, which
   * is this exact condition arriving from the other direction. Inventing a
   * `not_multiple_of` member would be a `packages/spec` change, and the catalog
   * is closed on purpose.
   */
  code: 'min_value' | 'max_value' | 'min_length' | 'max_length' | 'invalid_value';
  /**
   * `range` (numeric window), `step` (numeric grid) or `length` (character
   * window) — picks the prose at both call sites.
   */
  kind: 'range' | 'step' | 'length';
  /** The declared window in machine form, for `FieldError.constraint`. */
  constraint: Record<string, unknown>;
  /** The declared window in prose (`min 6, max 64`), for the env log line. */
  declared: string;
}

/**
 * Relative slack allowed when deciding whether a value sits ON the declared
 * grid, as a fraction of the magnitudes involved (#6199).
 *
 * A grid check is `value === anchor + k * step` for some integer `k`, and in
 * binary floating point that equation is almost never exactly true for the
 * decimal grids people actually declare. `ai.temperature` declares `step: 0.1`;
 * `0.7 / 0.1` is `6.999999999999999`, not `7`, so an exact modulo would reject
 * a value the manifest's own default neighbourhood is made of. The tolerance is
 * RELATIVE rather than absolute because the absolute error scales with the
 * operands: at `step: 1e-6` an absolute `1e-9` would be a third of a step wide,
 * and at `max: 1048576` (`ai.max_tokens`) it would be tighter than one ULP.
 *
 * `1e-9` sits deliberately between the two errors it must separate. A double
 * carries ~2.2e-16 of relative precision, so a handful of arithmetic steps
 * accumulate ~1e-15 at worst — six orders of magnitude of headroom below this
 * bound. A genuine off-grid value is off by a fraction of a step: `0.15` on a
 * `0.1` grid misses by `0.05`, which is `3e-1` relative — eight orders of
 * magnitude above it. Nothing real lands in the gap.
 *
 * The direction of the remaining doubt is deliberate too. This gate is a
 * TIGHTENING of a path that accepted everything yesterday, so where the
 * arithmetic genuinely cannot tell (a value so large the grid is finer than the
 * double's own spacing there), it accepts. Rejecting a legitimate write is the
 * expensive mistake; letting one absurd-magnitude value through is not.
 */
const STEP_GRID_TOLERANCE = 1e-9;

/**
 * True when `value` sits on the grid `anchor + k * step` for some integer `k`,
 * within {@link STEP_GRID_TOLERANCE} (#6199).
 *
 * The ANCHOR is the declared `min` when there is one, else `0` — the HTML
 * step-base convention, and the one the vocabulary itself points at: `step`
 * lives under `SpecifierSchema`'s `min`/`max` comment, and a `slider` declaring
 * `min: 1, step: 2` means the odd numbers, not the even ones. Nothing in this
 * repo declares a different base; the only other `multipleOf`-shaped rule
 * anywhere (Zod's, mapped in `rest-server.ts`) is anchored at 0, which is the
 * same convention with no `min` declared.
 *
 * The comparison happens in the VALUE domain, not the multiplier domain:
 * `Math.abs(k - Math.round(k))` would measure the error as a fraction of a
 * step, so its meaning would change with the grid's fineness. Measuring
 * `value` against the nearest grid point keeps the tolerance a property of the
 * numbers, which is what the floating-point error is a property of.
 */
function isOnStepGrid(value: number, anchor: number, step: number): boolean {
  const k = Math.round((value - anchor) / step);
  if (!Number.isFinite(k)) return true; // cannot judge — accept, per the posture above
  const nearest = anchor + k * step;
  const scale = Math.max(Math.abs(value), Math.abs(anchor), Math.abs(step));
  return Math.abs(value - nearest) <= scale * STEP_GRID_TOLERANCE;
}

/**
 * The bounds this specifier declares, or `null` when it declares none.
 *
 * Keyed on the DECLARATION, not on the specifier `type` — deliberately, and
 * unlike the `options` check next door, which keys on `OPTION_BEARING_TYPES`.
 * The difference is the spec's, not a preference: `SpecifierSchema`'s
 * superRefine *ties* an option table to exactly `select`/`radio`/`multiselect`
 * (it rejects those three without one), so "types that must declare a table"
 * and "types whose value is checked against it" are the same set and no third
 * list can drift. It ties `min`/`max`/`step`/`minLength`/`maxLength` to nothing
 * — doc comments say `number`/`slider` and `text`/`textarea`, but the schema
 * accepts them on any specifier and only checks their ordering. Inventing a
 * type list here would therefore BE the third list, and it would recreate this
 * issue one level down: a `min` authored on a type not on my list would parse,
 * render, and quietly not be enforced. So: declared is enforced, wherever it is
 * declared. The value's SHAPE decides applicability instead (see
 * {@link firstRangeViolation}), which is exactly how the `pattern` branch in
 * `validatePatch` has always worked.
 *
 * `step` (#6199) is admitted on a STRICTER test than the window bounds: finite
 * AND positive. A window bound of `0` or `-3` is a perfectly meaningful window;
 * a `step` of `0` or `-0.1` is not a grid at all — `anchor + k * 0` is a single
 * point and a negative spacing names the same grid as its absolute value while
 * reading as an author error. Such a declaration therefore records NO grid,
 * which is the same disposition this function already gives a non-finite bound
 * and the same one `registerManifest` gives an option-bearing specifier with no
 * table: nothing to enforce, unchanged behaviour, never a refused write. It is
 * also the posture #5204 settled for the declaration audit one level up —
 * registration REPORTS, it never refuses — and there is nothing to report here,
 * because a manifest that declares an impossible grid rejects no writes and
 * misconfigures no deployment; it merely fails to constrain, which is exactly
 * where every other specifier without a `step` already sits.
 */
function declaredBounds(spec: {
  min?: unknown; max?: unknown; step?: unknown; minLength?: unknown; maxLength?: unknown;
}): DeclaredBounds | null {
  const out: DeclaredBounds = {};
  let any = false;
  for (const k of ['min', 'max', 'minLength', 'maxLength'] as const) {
    const v = spec[k];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[k] = v;
      any = true;
    }
  }
  if (typeof spec.step === 'number' && Number.isFinite(spec.step) && spec.step > 0) {
    out.step = spec.step;
    any = true;
  }
  return any ? out : null;
}

/**
 * The value as a number, or `null` when it is not a number at all.
 *
 * A string that parses is admitted for the same reason `declaredOptionValues`
 * compares in string form: a stored value has been through JSON and, over the
 * REST boundary, a form post, so a `number` specifier legitimately reads back
 * as `'42'` and rejecting that would enforce the transport rather than the
 * bound. Booleans, arrays and objects are NOT coerced (`Number(true)` is 1,
 * `Number([])` is 0) — a value of the wrong shape is `invalid_type`, a
 * different constraint with a different owner, and inventing it here would
 * reject writes this check was never asked to touch. Same posture, same
 * sentence, as `firstRejectedOption`.
 */
function numericValue(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * The bound this value breaches, or `null` when it sits inside every declared
 * window.
 *
 * ONE comparison, shared by both paths that produce an effective value — the
 * save path ({@link SettingsService.validatePatch}) and the env path
 * ({@link SettingsService.effectiveEnvOverride}) — for the same reason
 * {@link firstRejectedOption} is shared: #5204 exists precisely because one of
 * those two consulted the declared table and the other did not, and #5932's
 * triage ruled that the env half must reuse the one judgment point rather than
 * open a second implementation of the same comparison.
 *
 * A value that is not comparable against a declared window is left alone (a
 * non-numeric value under `min`/`max`/`step`, a non-string under
 * `minLength`/`maxLength`). Check ordering mirrors `record-validator.ts`'s
 * equivalent branches so the two report the same bound for the same value; a
 * value can breach only one side of a well-ordered window anyway, and
 * `SpecifierSchema` rejects `min > max` at parse time.
 *
 * The grid (`step`, #6199) is judged AFTER the window it lives inside, so a
 * value that is both out of range and off grid is reported as out of range.
 * That ordering is not cosmetic: the window is the coarser, more actionable
 * fact, and `validatePatch` emits at most one `FieldError` per key — telling an
 * author that `temperature: 40` misses the 0.1 grid, while true, buries that it
 * is twenty times the declared maximum.
 */
function firstRangeViolation(bounds: DeclaredBounds, value: unknown): RangeViolation | null {
  const { min, max, step, minLength, maxLength } = bounds;

  if (typeof min === 'number' || typeof max === 'number') {
    const n = numericValue(value);
    if (n !== null) {
      const constraint: Record<string, unknown> = {};
      if (typeof min === 'number') constraint.min = min;
      if (typeof max === 'number') constraint.max = max;
      const declared = [
        typeof min === 'number' ? `min ${min}` : null,
        typeof max === 'number' ? `max ${max}` : null,
      ].filter(Boolean).join(', ');
      if (typeof min === 'number' && n < min) {
        return { code: 'min_value', kind: 'range', constraint, declared };
      }
      if (typeof max === 'number' && n > max) {
        return { code: 'max_value', kind: 'range', constraint, declared };
      }
    }
  }

  if (typeof step === 'number') {
    const n = numericValue(value);
    // The anchor is the declared `min` when there is one, else 0 — see
    // {@link isOnStepGrid}. It travels in `constraint` alongside `step` because
    // a client cannot reconstruct the grid from the spacing alone, and the
    // specifier it came from may declare no `min` at all.
    const anchor = typeof min === 'number' ? min : 0;
    if (n !== null && !isOnStepGrid(n, anchor, step)) {
      return {
        code: 'invalid_value',
        kind: 'step',
        constraint: { step, ...(typeof min === 'number' ? { min } : {}) },
        declared: anchor === 0 ? `step ${step}` : `step ${step} from ${anchor}`,
      };
    }
  }

  if (typeof minLength === 'number' || typeof maxLength === 'number') {
    if (typeof value === 'string') {
      const actual = value.length;
      const constraint: Record<string, unknown> = {};
      if (typeof minLength === 'number') constraint.minLength = minLength;
      if (typeof maxLength === 'number') constraint.maxLength = maxLength;
      constraint.actual = actual;
      const declared = [
        typeof minLength === 'number' ? `min ${minLength}` : null,
        typeof maxLength === 'number' ? `max ${maxLength}` : null,
      ].filter(Boolean).join(', ') + ' characters';
      if (typeof maxLength === 'number' && actual > maxLength) {
        return { code: 'max_length', kind: 'length', constraint, declared };
      }
      if (typeof minLength === 'number' && actual < minLength) {
        return { code: 'min_length', kind: 'length', constraint, declared };
      }
    }
  }

  return null;
}

/**
 * A declared `pattern` in enforceable form (#6580): the source string as the
 * manifest spelled it (for `FieldError.constraint` and the env log line) and
 * the compiled `RegExp`. Compiled once and shared safely — `new RegExp(source)`
 * takes no flags here, and a flagless RegExp's `test()` is stateless
 * (`lastIndex` only advances under `g`/`y`).
 */
interface DeclaredPattern {
  source: string;
  re: RegExp;
}

/**
 * The `pattern` this specifier declares as something enforceable, or `null`
 * when it declares none — where "none" deliberately includes a declaration
 * that does not compile.
 *
 * The invalid-RegExp tolerance is the write gate's own, hoisted verbatim: the
 * `validatePatch` branch has always answered an uncompilable `pattern` with
 * `re = undefined` ("invalid manifest pattern — don't block writes"), and it
 * is the same disposition {@link declaredBounds} gives an impossible `step`
 * (#6199): such a manifest rejects no values and misconfigures no deployment,
 * it merely fails to constrain. Because BOTH doors obtain the declaration
 * through this one function, the tolerance can no longer drift between them.
 */
function declaredPattern(pattern: unknown): DeclaredPattern | null {
  if (typeof pattern !== 'string') return null;
  try {
    return { source: pattern, re: new RegExp(pattern) };
  } catch {
    return null; // invalid manifest pattern — nothing to enforce, never a refusal
  }
}

/**
 * The value, wrapped, when it is a string the declared pattern does not admit;
 * `null` when the pattern has nothing to say about it.
 *
 * ONE comparison, shared by both paths that produce an effective value — the
 * save path ({@link SettingsService.validatePatch}) and the env path
 * ({@link SettingsService.effectiveEnvOverride}) — for the reason #5204 is on
 * file and #5932's triage turned into a ruling: the same comparison living in
 * one door only is how `PUT /api/settings/:ns` came to refuse the very value
 * an `OS_*` override slid straight through (#6580). `pattern` was the last
 * declared constraint family judged on one door.
 *
 * A non-string value is left alone: a `pattern` constrains character shape, so
 * the value's SHAPE decides applicability — exactly how the write gate's
 * branch has always behaved (`typeof value === 'string'`), and the same
 * posture, same sentence, as `firstRangeViolation`'s length window. Policing
 * the value's type is a different constraint (`invalid_type`) with a different
 * owner.
 *
 * Returns a WRAPPER rather than a boolean for symmetry with
 * {@link firstRejectedOption}: the caller reports the offending value, and the
 * wrapper is the shape every family hands back at both call sites.
 */
function firstPatternMiss(declared: DeclaredPattern, value: unknown): { value: string } | null {
  if (typeof value !== 'string') return null;
  return declared.re.test(value) ? null : { value };
}

/**
 * The value format each format-bearing specifier TYPE declares — ADR-0007's
 * specifier table: "`email` / `url` / `phone` | typed input | string | format
 * validation" and "`color` | colour picker | hex string" (#24882).
 *
 * Keyed on the TYPE, unlike the bounds and the pattern next door, because here
 * the type IS the declaration: a specifier authors no separate format property,
 * so choosing `type: 'url'` is what declares the format. A `Map`, not an object
 * literal, so a type string spelled like an `Object.prototype` member can never
 * look one up.
 *
 * Each grammar is the platform's existing one for the same word, not a new
 * dialect invented here:
 *
 *  - `email` — the address grammar of the record validator's `email` field type
 *    and of `plugin-email`'s `isSendableAddress`, which is the live reader of
 *    `mail.from_email`. So a value this judge passes is one the mail transport
 *    will send from. It requires a dotted domain (`no-reply@localhost` is not
 *    sendable there) and is linear-time (no ReDoS).
 *  - `url` — the record validator's `url` field grammar: `scheme://…`, a
 *    root-relative `/path`, a `data:` URI or a `blob:` URL. NOT http(s)-only:
 *    the reader of `branding.logo_url` (`RuntimeConfigPlugin.logoUrl`) declares
 *    "absolute or relative URL", and the platform's own storage hands back a
 *    root-relative `/api/v1/storage/files/…` for an uploaded file, so a
 *    narrower grammar would flag values the reader serves correctly.
 *  - `phone` — the record validator's `phone` field grammar. No shipped settings
 *    manifest authors a `phone` specifier today (`company.phone` is `text`);
 *    the type is in ADR-0007's row, so it is judged rather than skipped.
 *  - `color` — CSS hex colour notation (`#rgb`, `#rgba`, `#rrggbb`,
 *    `#rrggbbaa`): ADR-0007 declares "hex string", the colour picker emits the
 *    six-digit form, and the reader serves the value as a browser theme colour.
 *
 * `code` is the ADR-0114 `FieldErrorCode` the save door's refusal of this
 * format carries (the catalog's closed set has no colour member, so `color`
 * takes `invalid_format`, the member for "a declared pattern/format the value
 * does not match"). It travels in the verdict so the call site reads it from
 * here rather than choosing a second time.
 */
const DECLARED_VALUE_FORMATS: ReadonlyMap<
  string,
  {
    re: RegExp;
    code: 'invalid_email' | 'invalid_url' | 'invalid_phone' | 'invalid_format';
    expected: string;
  }
> = new Map([
  ['email', {
    re: /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/,
    code: 'invalid_email' as const,
    expected: 'a well-formed email address (local@domain.tld, no spaces)',
  }],
  ['url', {
    re: /^(?:[a-z][a-z0-9+.-]*:\/\/\S+|\/\S*|data:\S+|blob:\S+)$/i,
    code: 'invalid_url' as const,
    expected: 'a well-formed URL (scheme://…, a root-relative /path, a data: URI or a blob: URL)',
  }],
  ['phone', {
    re: /^[+()\-\s\d.]{5,}$/,
    code: 'invalid_phone' as const,
    expected: 'a well-formed phone number (digits, spaces and + ( ) - . only, at least 5 characters)',
  }],
  ['color', {
    re: /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
    code: 'invalid_format' as const,
    expected: 'a hex colour (#rgb, #rgba, #rrggbb or #rrggbbaa)',
  }],
]);

/** A value that fails its type's declared format — see {@link firstFormatMiss}. */
interface FormatMiss {
  /** The specifier type whose format was missed (`email` / `url` / `phone` / `color`). */
  type: string;
  /** The `FieldErrorCode` (ADR-0114) the refusal of this format carries. */
  code: 'invalid_email' | 'invalid_url' | 'invalid_phone' | 'invalid_format';
  /** What the format expects, in prose that names no part of the value. */
  expected: string;
  /** The value's shape — its length — never its content. */
  shape: string;
}

/**
 * The format verdict for a value of this specifier type: a {@link FormatMiss}
 * when the type declares a format (ADR-0007) and the value does not satisfy
 * it, else `null`.
 *
 * ONE judgment, shared by both paths that produce an effective value — the
 * save path ({@link SettingsService.validatePatch}) and the env path
 * ({@link SettingsService.effectiveEnvOverride}) — for the reason the option,
 * bounds and pattern judges next door are shared: one comparison living on one
 * door only is how #5204 and #6580 happened.
 *
 * ## Both doors REFUSE a miss
 *
 * Refusing these values narrows what the settings door accepted, and no
 * ADR-0087 conversion can carry that: stored values are runtime state in
 * `sys_setting`, and an `OS_*` override is a deployment's environment. Under
 * the standing rule 「甲」 as the maintainer amended it, such a narrowing ships
 * now, as a breaking minor, rather than waiting on a later major. So a miss is
 * refused at both doors: the save door answers one `FieldError` for the key,
 * with `code` (`validatePatch`), and stores nothing; the env door rejects the
 * override the way it rejects every other family's miss
 * (`reportRejectedEnvOverride`), so it is not in force and the key resolves
 * from the next layer of the cascade.
 *
 * Neither door judges a value it is not handed. A row already stored that
 * misses its format is still served by every read, and it does not block a
 * save that does not TOUCH its key — the gate `validatePatch` applies to every
 * family, for the reason it gives there.
 *
 * A non-string value is left alone, as `firstPatternMiss` leaves it: a format
 * constrains character shape, and policing the value's type is a different
 * constraint (`invalid_type`) with a different owner. An empty or blank string
 * is left alone too, because "no value" is the `required` check's business.
 */
function firstFormatMiss(type: string, value: unknown): FormatMiss | null {
  const declared = DECLARED_VALUE_FORMATS.get(type);
  if (!declared) return null;
  if (typeof value !== 'string' || value.trim() === '') return null;
  // Judged trimmed: both live readers trim before use (`plugin-email`'s
  // address check, `RuntimeConfigPlugin`'s branding read), so surrounding
  // whitespace is not a format any reader trips over. Inner whitespace is.
  if (declared.re.test(value.trim())) return null;
  return {
    type,
    code: declared.code,
    expected: declared.expected,
    shape: stringShape(value),
  };
}

/** What a line may say of a text value it does not print: its length, never its content. */
function stringShape(value: string): string {
  return `a string of ${value.length} character${value.length === 1 ? '' : 's'}`;
}

/** A `json` value that is not a JSON object or array — see {@link jsonShapeMiss}. */
interface JsonShapeMiss {
  /** The value's shape — its kind and, for a string, its length — never its content. */
  shape: string;
}

/**
 * The shape verdict for a value of a `json` specifier (#31241): a
 * {@link JsonShapeMiss} when the value is neither a plain JSON object nor an
 * array, else `null`.
 *
 * ADR-0007's specifier table declares `json` | code editor | **object**: the
 * value a `json` key persists is the structure itself. Its readers index it as
 * one — `LifecycleService.loadGovernance` reads `lifecycle.quotas` as
 * `Record<object, number>` — so a JSON *text* stored in its place is not a
 * spelling of the same value. It is a different value, and every reader of the
 * key reads it as "nothing configured", silently. The console's `json` field
 * used to send exactly that: the textarea's text, a string.
 *
 * ONE judgment for both doors, as {@link firstFormatMiss} is: the save door
 * ({@link SettingsService.validatePatch}) refuses a miss with one
 * `invalid_type` `FieldError` for the key and stores nothing; the env door
 * ({@link SettingsService.effectiveEnvOverride}) rejects an `OS_*` override
 * whose text does not parse to an object or array, so it is not in force and
 * the key resolves from the next layer of the cascade.
 *
 * `null` / `undefined` pass: that is a clear, which falls back to the default.
 * Every other kind misses, a blank string included — a `json` key has no
 * "empty text" value to store.
 */
function jsonShapeMiss(type: string, value: unknown): JsonShapeMiss | null {
  if (type !== 'json') return null;
  if (value === null || typeof value === 'undefined') return null;
  if (Array.isArray(value)) return null;
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto === Object.prototype || proto === null) return null;
    return { shape: 'a non-plain object' };
  }
  if (typeof value === 'string') {
    return { shape: stringShape(value) };
  }
  return { shape: `a ${typeof value}` };
}

/** The `FieldError` code each kind of map miss is answered with (#30208; ADR-0114 catalog). */
const MAP_MISS_CODES: Record<MapShapeMiss['kind'], FieldError['code']> = {
  not_a_map: 'invalid_type',
  key: 'invalid_option',
  unknown_column: 'unknown_field',
  not_an_entry: 'invalid_shape',
  cell: 'invalid_shape',
};

/**
 * The map miss as discrete values (`FieldError.constraint`, ADR-0114), so a
 * client can mark the entry and the column without parsing the sentence.
 */
function mapMissConstraint(miss: MapShapeMiss, allowedKeys: string[]): Record<string, unknown> {
  switch (miss.kind) {
    case 'not_a_map':
      return { type: 'map' };
    case 'key':
      return { type: 'map', entry: miss.entry, ...(allowedKeys.length > 0 ? { allowed: allowedKeys.join(', ') } : {}) };
    case 'unknown_column':
      return { type: 'map', entry: miss.entry, column: miss.column };
    case 'not_an_entry':
      return { type: 'map', entry: miss.entry };
    case 'cell':
      return { type: 'map', entry: miss.entry, column: miss.column.name, kind: miss.column.kind };
  }
}

/** A rejected override's map value, described for the log line without its content. */
function describedMapValue(value: unknown): string {
  if (typeof value === 'string') return stringShape(value);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const n = Object.keys(value).length;
    return `an object of ${n} entr${n === 1 ? 'y' : 'ies'}`;
  }
  return Array.isArray(value) ? 'an array' : `a ${typeof value}`;
}

/** The specifier types whose value is a number. */
const NUMERIC_TYPES: ReadonlySet<string> = new Set(['number', 'slider']);

/** The declared `type` of one specifier key, or `''` when the manifest declares no such key. */
function declaredTypeOf(manifest: SettingsManifest, key: string): string {
  const spec = (manifest.specifiers ?? []).find((s) => s.key === key);
  return spec ? String(spec.type) : '';
}

interface RegisteredManifest {
  manifest: SettingsManifest;
  /** The declaration of the app package this page belongs to, its settings by key; absent on a platform page. */
  app?: { settings: AppSettingsParsed; byKey: ReadonlyMap<string, AppSettingParsed> };
  /** Resolved specifier scopes for fast lookup. */
  scopes: Map<string, SpecifierScope>;
  /** Specifiers marked encrypted (or implicit for `password`). */
  encryptedKeys: Set<string>;
  /** Default values from the manifest, keyed by specifier key. */
  defaults: Map<string, unknown>;
  /** Action handlers registered alongside this manifest. */
  actions: Map<string, SettingsActionHandler>;
  /**
   * Declared option values (string form) for every option-bearing specifier
   * that actually declares a non-empty table, keyed by specifier key.
   *
   * Precomputed at registration because `get()` is the service's hottest path
   * — `getNamespace` calls it once per specifier on every settings page load —
   * and the alternative is re-scanning `manifest.specifiers` per read. A key
   * ABSENT from this map is a key with nothing to enforce (not option-bearing,
   * or an option-bearing type whose manifest declares no usable table), so
   * absence means "unchanged behaviour" at both call sites rather than
   * "check against an empty set", which would reject everything.
   */
  optionTables: Map<string, string[]>;
  /**
   * Declared value bounds for every specifier that declares at least one of
   * `min` / `max` / `step` / `minLength` / `maxLength`, keyed by specifier key
   * (#5932, #6199).
   *
   * Precomputed for the same reason and read the same way as `optionTables`:
   * `get()` is the hottest path, and an ABSENT key means "this specifier
   * declares no window" — nothing to enforce, unchanged behaviour — rather
   * than "an empty window", which would reject everything.
   */
  bounds: Map<string, DeclaredBounds>;
  /**
   * Declared standard value domains (#5712), keyed by specifier key —
   * recorded only for the domains this side can enforce (see
   * `knownValueDomain`).
   *
   * Precomputed for the same reason and read the same way as `optionTables`:
   * an ABSENT key means "no domain declared" — for an option-bearing type the
   * #5131 exhaustive-options check stays the boundary, byte-for-byte unchanged
   * behaviour — while a PRESENT key moves the enforcement boundary onto the
   * standard's membership and degrades `options` to a UI convenience list.
   */
  valueDomains: Map<string, SpecifierValueDomain>;
  /**
   * Declared, compilable `pattern` for every specifier that has one (#6580),
   * keyed by specifier key.
   *
   * Precomputed for the same reason and read the same way as `optionTables`:
   * `get()` is the hottest path, and an ABSENT key means "nothing to enforce"
   * — no pattern declared, or a declaration that does not compile (the write
   * gate's own tolerance, see {@link declaredPattern}) — rather than "an
   * impossible pattern", which would reject everything.
   */
  patterns: Map<string, DeclaredPattern>;
  /**
   * Every `map` specifier's declared shape (#30208), keyed by specifier key:
   * its value columns, and the declared key table (`options`, string form)
   * that stands for the key column's domain when no option source answers.
   * An ABSENT key is not a map, or a map whose manifest declares no usable
   * column: nothing to judge, never "reject everything".
   */
  maps: Map<string, { shape: DeclaredMapShape; declaredKeys: string[] }>;
}

/** [#46671] The most stored rows a boot reads at once and keeps. */
const BOOT_ROWS_MAX = 1000;

/** [#46671] What keeps stored rows for the length of one boot (`boot-read-memo.ts` in `@objectstack/core`). */
export interface SettingsBootRows {
  /** Whether rows are kept now. */
  on(): boolean;
  /** Answer `load()`, or what `key` was answered earlier in this boot. */
  read(key: string, load: () => Promise<any[] | null>): Promise<any[] | null>;
  /** Forget what was kept. */
  drop(): void;
}

type BindArguments = Parameters<SettingsService['bindEngine']>;

let bindReads: (service: SettingsService, ...bind: BindArguments) => void;

/**
 * Let `service` read through `engine`, and go on refusing writes until
 * `bindEngine` is called: what `SettingsServicePlugin` does in its `start()`.
 * A plugin that starts later then reads the stored settings, and a write still
 * waits until the server is ready. Internal to this package: not on the entry
 * point, and nothing but the plugin has two steps to take.
 */
export function bindSettingsReads(service: SettingsService, ...bind: BindArguments): void {
  bindReads(service, ...bind);
}

/**
 * Concrete SettingsService. See `src/settings-service.types.ts` for
 * the supporting types and `README.md` for the high-level contract.
 */
export class SettingsService implements IAppSettingsReader {
  /**
   * [#46460] The sentence of the engine's `ERR_HOME_CURRENCY_UNSET` refusal for
   * a person. No currency is stored by a guess any more, so that refusal is
   * what someone who saved an amount before anyone chose reads first. This
   * service owns the setting, its page and their translations, so it words
   * the sentence: in the writer's language, else the language the write
   * carries for the organization, else the organization's stored one (one
   * settings read, at a refusal only), else English. The engine's host asks
   * through the `unsetCurrencyWording` member of its localization resolver;
   * the refusal's `code`, status and fields stay the engine's.
   */
  async homeCurrencyUnsetWording(input: HomeCurrencyUnsetWordingInput): Promise<string> {
    let language = input.locale ?? input.workspaceLocale;
    if (language === undefined) {
      try {
        const stored = await this.get('localization', 'locale', input.organizationId !== undefined ? { tenantId: input.organizationId } : {});
        language = typeof stored?.value === 'string' && stored.value.trim() !== '' ? stored.value : undefined;
      } catch {
        language = undefined;
      }
    }
    return homeCurrencyUnsetSentence(language, input.held);
  }

  private engine?: SettingsEngine;
  private readonly crypto: CryptoAdapter;
  private cryptoProvider?: import('@objectstack/spec/contracts').ICryptoProvider;
  private secretStore?: import('./settings-service.types.js').SettingsSecretStore;
  private audit?: SettingsAuditSink;
  private auditWriter?: import('./settings-service.types.js').SettingsAuditWriter;
  private readonly env: Record<string, string | undefined>;
  private readonly objectName: string;
  private readonly logger?: import('./settings-service.types.js').SettingsDiagnosticsLogger;
  private readonly registry = new Map<string, RegisteredManifest>();
  /**
   * `OS_*` overrides already reported as rejected (#5204), keyed
   * `<envVar>=<offending value>`. See {@link reportRejectedEnvOverride} for why
   * the value is part of the key and not just the var name.
   */
  private readonly reportedEnvOverrides = new Set<string>();
  /**
   * `<namespace>.<key>` pairs whose fail-closed encryption refusal (#8026) has
   * already been reported to the logger. Deduped for the same reason
   * {@link reportedEnvOverrides} is: a settings form that retries a save would
   * otherwise repeat one operator-actionable line per attempt.
   */
  private readonly reportedCryptoRefusals = new Set<string>();
  /**
   * `<namespace>.<key>` pairs whose missing secret audit fingerprint has
   * already been reported. See {@link secretAuditDigest}.
   */
  private readonly reportedUnkeyedAuditDigests = new Set<string>();
  /**
   * Namespaces whose pre-bind READ has already been reported (#10250). Deduped
   * for the same reason the two sets above are, and keyed by NAMESPACE rather
   * than by key: `getNamespace()` resolves every specifier in the namespace
   * through `get()`, so one in-window `getNamespace('mail')` reaches
   * {@link loadRows} once per declared key. One operator-actionable line per
   * namespace per window is the report; a dozen identical ones is noise that
   * gets filtered.
   */
  private readonly reportedPreBindReads = new Set<string>();
  /** In-memory fallback when no engine is wired. */
  private readonly memory: SettingsRow[] = [];
  /**
   * True while a `bindEngine` call is DECLARED-but-not-yet-arrived — the
   * window in which a write is refused, whether or not reads are served yet. See
   * `SettingsServiceOptions.engineBindPending` for why it is opt-in, and {@link SettingsEngineNotBoundError} for what the window did
   * before this flag existed.
   */
  private engineBindPending: boolean;
  /**
   * The tenancy posture source, bound with the engine. Unset — a service
   * constructed directly, or one whose host reports no posture — reads as a
   * deployment with no organization wall. See {@link organizationWallStands}.
   */
  private tenancyPosture?: SettingsTenancyPostureSource;
  /**
   * The organization a caller that names none acts in where no wall stands,
   * bound with the engine. Unset, it is derived through the engine the service
   * holds. See {@link organizationReachOf}.
   */
  private organizationSource?: SettingsOrganizationSource;
  /** Live-status providers by namespace — see {@link registerLiveStatus}. */
  private readonly liveStatusProviders = new Map<string, SettingsLiveStatusProvider>();
  /** Option sources by namespace, then key — see {@link registerOptionSource}. */
  private readonly optionSources = new Map<string, Map<string, SettingsOptionSource>>();
  /** Option-source failures already said, `namespace.key:cause` — see {@link optionSourceAnswer}. */
  private readonly reportedOptionSourceFaults = new Set<string>();
  /**
   * Whether a sourced key's `OS_*` verdict is held until the boot seals the
   * sources — see {@link holdOptionSourceVerdicts}.
   */
  private optionSourceVerdictsHeld = false;
  /** Sourced keys whose `OS_*` override was taken in force while held, `[namespace, key]`. */
  private readonly heldOptionSourceVerdicts = new Map<string, [string, string]>();
  /** Declared defaults by namespace, then key — see {@link registerDeclaredDefault}. */
  private readonly declaredDefaults = new Map<string, Map<string, SettingsDeclaredDefault>>();
  /** The values recorded in the database that answer a key above its cascade ({@link registerRecordedValue}). */
  private readonly recordedValues = new Map<string, SettingsRecordedValue>();
  /** Declared-default failures already said, `namespace.key` — see {@link defaultOf}. */
  private readonly reportedDeclaredDefaultFaults = new Set<string>();
  /** Write predicates by namespace, then key — see {@link registerWritePredicate}. */
  private readonly writePredicates = new Map<
    string,
    Map<string, { predicate: SettingsWritePredicate; requestHeaders: ReadonlySet<string> }>
  >();
  /** Change subscribers, optionally scoped to a namespace. */
  private readonly subscribers = new Set<{
    ns?: string;
    handler: SettingsChangeHandler;
  }>();
  /** [#46671] What one boot keeps of the stored rows; see {@link rowsOfBoot}. */
  private bootRows?: SettingsBootRows;
  /** The cluster transport, when a bridge attached one (the settings lane). */
  private clusterPubSub?: IPubSub;
  /** This node's cluster id: stamps `originNode` for loopback suppression. */
  private clusterNodeId?: string;
  /** Disposer for the cluster subscription, when attached. */
  private clusterUnsubscribe?: () => void;

  constructor(opts: SettingsServiceOptions = {}) {
    this.engine = opts.engine;
    this.crypto = opts.crypto ?? new NoopCryptoAdapter();
    this.cryptoProvider = opts.cryptoProvider;
    this.secretStore = opts.secretStore;
    this.audit = opts.audit;
    this.auditWriter = opts.auditWriter;
    this.env = opts.env ?? (typeof process !== 'undefined' ? process.env : {});
    this.objectName = opts.objectName ?? DEFAULT_OBJECT;
    this.logger = opts.logger;
    // An engine handed in at construction is already bound — there is no window
    // to guard, whatever the caller declared.
    this.engineBindPending = Boolean(opts.engineBindPending) && !this.engine;
  }

  /**
   * Late-bind a data engine and (optionally) an audit sink. Plugins
   * call this from `kernel:ready` once `objectql` is wired so the
   * SettingsService swaps from its in-memory fallback to the real
   * `sys_setting` / `sys_platform_setting` tables without re-registering the
   * service.
   */
  bindEngine(
    engine: SettingsEngine,
    audit?: SettingsAuditSink,
    extras?: {
      secretStore?: import('./settings-service.types.js').SettingsSecretStore;
      auditWriter?: import('./settings-service.types.js').SettingsAuditWriter;
      cryptoProvider?: import('@objectstack/spec/contracts').ICryptoProvider;
      /**
       * The tenancy posture IN FORCE. Read when a caller names no
       * organization: under a walled posture such a caller has no tenant or
       * user rung and may not write a `tenant` key at all.
       */
      tenancyPosture?: SettingsTenancyPostureSource;
      /**
       * ADR-0131 D9's answer for a caller that names no organization where no
       * wall stands: the one organization it reads and writes as, none, or a
       * composition with no organization object. Omitted, the service asks
       * D9 through `engine` itself (see `organizationDecision`).
       */
      organization?: SettingsOrganizationSource;
      /** [#46671] The stored rows one boot reads once. Omitted, every read asks the store. */
      bootRows?: SettingsBootRows;
    },
  ): void {
    // The window is over, for writes too.
    this.engineBindPending = false;
    this.adoptEngine(engine, audit, extras);
  }

  static {
    bindReads = (service, ...bind) => service.adoptEngine(...bind);
  }

  /** The body of {@link bindEngine}, which leaves the write window as it is. */
  private adoptEngine(...[engine, audit, extras]: BindArguments): void {
    this.engine = engine;
    if (audit) this.audit = audit;
    if (extras?.secretStore) this.secretStore = extras.secretStore;
    if (extras?.auditWriter) this.auditWriter = extras.auditWriter;
    if (extras?.cryptoProvider) this.cryptoProvider = extras.cryptoProvider;
    if (extras?.tenancyPosture) this.tenancyPosture = extras.tenancyPosture;
    if (extras?.organization) this.organizationSource = extras.organization;
    if (extras?.bootRows) this.bootRows = extras.bootRows;

    // Notify subscribers that the persistent store is now available so
    // late-binders (e.g. AIServicePlugin's adapter rebuild on saved
    // provider settings) can re-fetch with real DB-backed values rather
    // than only the in-memory defaults that were visible at
    // `kernel:ready` ordering before the engine was wired.
    this.emitEveryNamespace();
  }

  /** One local `key: '*'` change per registered namespace: every subscriber re-reads. */
  private emitEveryNamespace(): void {
    for (const ns of this.registry.keys()) {
      this.emitChange({
        namespace: ns,
        key: '*',
        scope: 'global',
        action: 'set',
        at: new Date().toISOString(),
      });
    }
  }

  /**
   * Settle the pre-bind window the OTHER way: no engine is coming, and the
   * in-memory fallback is this deployment's intended store.
   *
   * The counterpart to {@link bindEngine}, and the half that keeps the refusal
   * scoped to a genuine window rather than to "engine-less" in general.
   * `SettingsServicePlugin` declares `objectql` an OPTIONAL dependency and
   * degrades on purpose when it is absent ("lean test kernels without an
   * engine … no sys table, service still up"), so on those kernels the answer
   * to "is an engine coming?" is legitimately *no* — and it is knowable exactly
   * once, at the moment the plugin's `kernel:ready` hook fails to resolve
   * `objectql`. From here on such a service behaves exactly as it did before
   * the window guard existed.
   *
   * Idempotent, and a no-op once an engine is bound.
   */
  settleWithoutEngine(): void {
    this.engineBindPending = false;
  }

  /**
   * Refuse a write issued before {@link bindEngine} opened writes. An engine
   * that serves reads only ({@link bindSettingsReads}) does not open them.
   *
   * Placed at the top of the write door, BEFORE the manifest lookup and the
   * capability gate, because it is a precondition of the SERVICE rather
   * than a verdict on the request: in the window the service takes no write for
   * any namespace, any key, or any caller, and answering with a
   * request-specific error first would describe the wrong problem. There is no
   * information-disclosure cost to that ordering here — the window closes at
   * `kernel:ready` and no HTTP socket is open until `kernel:listening`, so no
   * untrusted caller can reach this branch.
   *
   * In `setMany` only the cloud-managed refusal (`assertWriteServed`) runs
   * ahead of it: on a hosted process a write naming a key the platform manages
   * is refused whether or not an engine is bound, so that answer is the same
   * in the window and after it.
   */
  private assertEngineBound(namespace: string, keys: string[]): void {
    if (!this.engineBindPending) return;
    throw new SettingsEngineNotBoundError(namespace, keys);
  }

  /**
   * Report a READ issued before an engine is bound (#10250). That window is the
   * first part of the one {@link assertEngineBound} refuses writes in: it ends in
   * the settings plugin's `start()` ({@link bindSettingsReads}).
   *
   * ## Why this reports instead of refusing
   *
   * The write half could refuse because a write in the window has no correct
   * outcome: nothing durable exists to write to. A READ does. An in-window read
   * of a setting that genuinely has no persisted row must answer the manifest
   * `default`, and that is an ordinary, common thing for a boot-time reader to
   * do. Refusing it would turn a correct startup sequence into an error — which
   * is why commit 1ec36b730's write refusal deliberately left reads open.
   *
   * What is wrong is not the answer, it is that the answer was produced WITHOUT
   * CONSULTING the store. In the window {@link loadRows} takes its `this.memory`
   * branch, which at boot holds nothing, so the caller receives the declared
   * `default` with `source: 'default'` and `locked: false` — an assertion about
   * persisted state made without reading persisted state — while a real
   * `sys_setting` row with a different value sits unread. Nothing distinguishes
   * that from "no row exists", at any level, which is what made this quieter
   * than the write half it was found beside.
   *
   * So the residual is made AUDIBLE rather than fatal, and the line names the
   * repair rather than the symptom: the reader declares
   * `optionalDependencies: ['com.objectstack.service.settings']` and the kernel
   * orders it after the bind (ADR-0116). On a correct boot this reporter never
   * fires — see `settings-prebind-read-warning.test.ts`, whose load-bearing
   * half is the SILENCE on an ordinary boot.
   *
   * ## What that claim rests on is COUNTED, not listed here
   *
   * "Never fires on a correct boot" is only as true as the state of EVERY
   * in-window settings reader, so that population is the thing to check when a
   * `Pre-bind READ` line is observed and you need to know whether it is a real
   * defect or expected noise. It is measured, not remembered:
   * `pnpm check:settings-bind-window` (`scripts/check-settings-bind-window.mjs`,
   * an AST sweep over every plugin unit, and the fuller statement of the two
   * remedies) prints the population as its verdict line.
   *
   * ⛔ Do not re-derive that count by hand here. This paragraph used to name
   * three readers as if they were the population; the population had grown
   * twice before anyone noticed, and nothing failed in the interval — which is
   * the argument for citing the gate instead of keeping a list. The names below
   * are EXAMPLES OF EACH SHAPE, because the shape is what tells you which
   * repair applies; the gate is what tells you the count. (Snapshot at the time
   * of writing, for orientation only — `4 declared / 0 self / 1 structurally
   * upstream / 0 ledgered (69 plugin unit(s) scanned)`.)
   *
   *  - `declared` — the read is in a `kernel:ready` hook registered from
   *    `start()`, which is exactly the sub-window the declaration above repairs.
   *    `plugin-email`, `service-sms`, `service-storage`, `plugin-auth`. Only the
   *    first three are on the always-on slate, which is the NARROWER set
   *    `serve-settings-ordering.pin.test.ts` pins at three — a pin on the slate,
   *    not on this population, so its three and the gate's four are both right.
   *  - `structurally upstream` (the gate's `cycle` verdict) — the settings
   *    plugin itself depends on it, so no ordering edge can ever move it later:
   *    `ObjectQLPlugin`. It is quiet for a reason no declaration could supply —
   *    its in-window use of the handle is `registerManifest`, a registry-only
   *    call that never reaches {@link loadRows}. A plugin in this position must
   *    not read settings VALUES in the window.
   *  - counted by nothing — a reader that takes the OTHER remedy this warning
   *    names, moving its read to `kernel:bootstrapped`, leaves the window and
   *    therefore leaves this population altogether. `@objectstack/mcp` is the
   *    shipped case: its `localization` read sat in a `start()` body, where no
   *    ordering edge could reach it. ⚠️ So a hand count keyed on
   *    `optionalDependencies` is not a cheap substitute for the gate's — it is
   *    blind to this shape and to the one above it.
   *
   * ## When it stays quiet, and why each case is not the window
   *
   *  - engine bound              — `loadRows` never reaches here.
   *  - `settleWithoutEngine()`   — no engine is EVER coming; the in-memory
   *                                fallback IS this deployment's store, so a
   *                                read of it is correct, not premature.
   *  - no declared pending bind  — a directly constructed `SettingsService`
   *                                ("unit tests, bootstrap, control-plane
   *                                mock"). Only `SettingsServicePlugin` sets
   *                                `engineBindPending`.
   */
  private reportPreBindRead(namespace: string): void {
    if (!this.engineBindPending || this.engine) return;
    if (this.reportedPreBindReads.has(namespace)) return;
    this.reportedPreBindReads.add(namespace);
    const message =
      `[SettingsService] Pre-bind READ of namespace '${namespace}': the data engine is ` +
      'declared but not yet bound, so this read was answered from the in-memory fallback ' +
      'and the manifest defaults — any persisted `sys_setting` row was NOT consulted. ' +
      "Declare optionalDependencies: ['com.objectstack.service.settings'] on the reading " +
      'plugin so it starts after the settings engine binds (earliest safe phase: ' +
      'kernel:bootstrapped).';
    if (this.logger?.warn) this.logger.warn(message);
    else console.warn(message);
  }

  /**
   * Cascade priority ranks for lock comparisons (lower = higher
   * precedence). env<global<tenant<user<default. A locked row at a
   * lower rank blocks writes at all higher ranks; one at the write's own
   * rank blocks every writer but the platform rung ({@link lockThatRefuses}).
   */
  private scopeRank(scope: SpecifierScope | 'env' | 'default'): number {
    switch (scope) {
      case 'global':  return 1;
      case 'tenant':  return 2;
      case 'user':    return 3;
      default:        return 99;
    }
  }

  /**
   * Whether a write is made by the platform rung — the one writer a lock at
   * the write's own rung does not bind (see {@link lockThatRefuses}).
   *
   * A locked row is platform-locked: the lock is the platform's statement that
   * this value is not the organization's to change. So the writers it does not
   * bind are exactly the platform's own:
   *
   *  - a trusted in-process caller (`enforced` unset) — the seed and boot paths
   *    {@link assertPermitted} already lets through ungated, and the system
   *    write that sets a lock in the first place;
   *  - an HTTP caller holding {@link PLATFORM_SETTINGS_CAPABILITY}, the
   *    capability every platform-scope settings manifest writes behind.
   *
   * An organization's administrator holds the namespace's write capability
   * (`setup.write`) and nothing more, so a lock binds it.
   */
  private static writesAsPlatform(ctx: SettingsContext): boolean {
    if (!ctx.enforced) return true;
    return (ctx.permissions ?? []).includes(PLATFORM_SETTINGS_CAPABILITY);
  }

  /**
   * The locked row that refuses a write at `scope`, among the rows the
   * caller's cascade reads lock state from (the global row, and the tenant row
   * its reach prefers) — or `undefined` when none does.
   *
   *  - A locked row at an UPPER rung refuses every write below it, the
   *    platform's included: the value is pinned above the rung being written.
   *  - A locked row at the write's OWN rung refuses every writer but the
   *    platform rung ({@link writesAsPlatform}), which writes through it and
   *    leaves the row locked. This is what makes a tenant row's lock bind the
   *    organization's own administrators, and what keeps their save agreeing
   *    with {@link get}, which reports that row as locked.
   *
   * The user rung carries no lock: the cascade never reads a user row's
   * `locked` ({@link resolveKeyFromRows}), so none is judged here either, and
   * what the read reports as locked is exactly what a non-platform write is
   * refused on.
   */
  private lockThatRefuses(
    candidates: ReadonlyArray<SettingsRow | undefined>,
    scope: SpecifierScope,
    platformRung: boolean,
  ): SettingsRow | undefined {
    return candidates.find(
      (r): r is SettingsRow =>
        r !== undefined &&
        r.locked === true &&
        (this.scopeRank(r.scope) < this.scopeRank(scope) ||
          (r.scope === scope && !platformRung)),
    );
  }

  // ---------------------------------------------------------------------
  // Change events (Phase 1)
  // ---------------------------------------------------------------------

  /**
   * Subscribe to `settings:changed` events. When `namespace` is set the
   * handler only fires for that namespace, otherwise it fires for every
   * mutation across the service.
   *
   * Returns an idempotent unsubscribe handle — call it from the
   * consumer's shutdown hook to avoid leaks.
   */
  subscribe(
    namespace: string | undefined,
    handler: SettingsChangeHandler,
  ): SettingsUnsubscribe {
    const entry = { ns: namespace, handler };
    this.subscribers.add(entry);
    return () => {
      this.subscribers.delete(entry);
    };
  }

  /**
   * Dispatch a change event to all matching subscribers. Errors thrown
   * by a handler are swallowed to keep the bus crash-safe — handlers
   * are expected to enqueue async work themselves.
   */
  private emitChange(event: SettingsChangeEvent): void {
    // Before any subscriber re-reads: a peer's write reaches no hook of this engine.
    this.bootRows?.drop();
    if (this.subscribers.size === 0) return;
    for (const sub of this.subscribers) {
      if (sub.ns && sub.ns !== event.namespace) continue;
      try {
        sub.handler(event);
      } catch {
        // Swallow — never break the writer because a listener misbehaves.
      }
    }
  }

  // ---------------------------------------------------------------------
  // Cluster lane: settings changes reach every replica
  // ---------------------------------------------------------------------

  /**
   * Attach a cluster pub/sub transport so this replica's settings writes fan
   * out on {@link SETTINGS_CHANGE_CLUSTER_CHANNEL} and a peer's writes reach
   * this replica's `settings:changed` subscribers. Called by
   * `MetadataClusterBridgePlugin` in `@objectstack/service-cluster` (its fifth
   * lane) once per boot at `kernel:ready`, and only where the deployment
   * declares several replicas over the Redis cluster driver; a single node
   * never attaches, so it emits exactly what it emitted before. Only `IPubSub`
   * crosses this seam: this package takes no dependency on the cluster
   * service. Idempotent on the `(pubsub, nodeId)` pair.
   *
   * Receipt re-emits, it never re-publishes: a peer's change is announced to
   * the LOCAL subscribers only, so no replica echoes what it received and the
   * bus carries one message per write. The payload is an address; every
   * subscriber re-reads the shared store, which holds the value.
   *
   * @returns a disposer that detaches the lane.
   */
  attachSettingsChangePubSub(pubsub: IPubSub, nodeId: string): () => void {
    if (this.clusterPubSub === pubsub && this.clusterNodeId === nodeId) {
      return () => this.detachSettingsChangePubSub();
    }
    this.detachSettingsChangePubSub();
    this.clusterPubSub = pubsub;
    this.clusterNodeId = nodeId;
    this.clusterUnsubscribe = pubsub.subscribe<ClusterSettingsChangePayload>(
      SETTINGS_CHANGE_CLUSTER_CHANNEL,
      (msg) => {
        const p = msg.payload;
        // Loopback guard: this node's own subscribers heard the write at the
        // door that persisted it.
        if (p?.originNode && p.originNode === this.clusterNodeId) return;
        if (typeof p?.namespace !== 'string' || p.namespace.length === 0) return;
        if (typeof p.key !== 'string' || p.key.length === 0) return;
        if (p.action !== 'set' && p.action !== 'reset') return;
        if (typeof p.scope !== 'string') return;
        this.emitChange({
          namespace: p.namespace,
          key: p.key,
          scope: p.scope,
          action: p.action,
          at: typeof p.at === 'string' ? p.at : new Date().toISOString(),
        });
      },
    );
    return () => this.detachSettingsChangePubSub();
  }

  /** Tear down the cluster wiring. Safe to call multiple times. */
  detachSettingsChangePubSub(): void {
    if (this.clusterUnsubscribe) {
      try {
        this.clusterUnsubscribe();
      } catch {
        /* idempotent */
      }
      this.clusterUnsubscribe = undefined;
    }
    this.clusterPubSub = undefined;
    this.clusterNodeId = undefined;
  }

  /**
   * The `cluster.resync` answer for the settings lane: the cluster driver's
   * connection came back after an outage, during which any change a peer
   * published was lost (the bus is at-most-once). Which namespaces changed is
   * what the lost signals carried, so every registered namespace is announced
   * locally (`key: '*'`, the shape the engine bind uses) and every subscriber
   * re-reads the shared store. Local only, never published. A no-op until a
   * transport is attached.
   */
  async resyncSettingsChangePubSub(): Promise<void> {
    if (!this.clusterPubSub) return;
    this.emitEveryNamespace();
  }

  /**
   * The cluster half of a write: publish the change's ADDRESS to peers.
   * Best-effort and fire-and-forget: a publish failure never fails the write
   * it announces (the row is persisted and this replica's subscribers already
   * heard it). No-op until a bridge attaches a transport.
   */
  private publishSettingsChange(event: SettingsChangeEvent): void {
    const pubsub = this.clusterPubSub;
    if (!pubsub) return;
    // Spelled field by field so nothing but the address can ride along.
    const payload: ClusterSettingsChangePayload = {
      originNode: this.clusterNodeId,
      namespace: event.namespace,
      key: event.key,
      scope: event.scope,
      action: event.action,
      at: event.at,
    };
    const warn = (err: unknown) =>
      this.logger?.warn?.(
        `settings: publishing the change to ${event.namespace}.${event.key} to peer replicas failed (${String(
          (err as { message?: unknown } | undefined)?.message ?? err,
        )}); peers pick it up on their next reload or restart`,
      );
    try {
      void pubsub
        .publish(SETTINGS_CHANGE_CLUSTER_CHANNEL, payload, { partitionKey: `settings:${event.namespace}` })
        .catch(warn);
    } catch (err) {
      warn(err);
    }
  }

  // ---------------------------------------------------------------------
  // Manifest registry
  // ---------------------------------------------------------------------

  /**
   * Register (or replace) a manifest. Idempotent.
   *
   * Registration is also where the deployment's `OS_*` overrides for this
   * namespace are audited against the manifest's option tables (#5204) — see
   * {@link auditEnvOverrides}. Registration REPORTS, it never rejects: a value
   * that was legal yesterday and left the table today must not keep an
   * existing deployment from booting.
   *
   * The one refusal is the reserved {@link INTERNAL_RECORD_NAMESPACE_PREFIX}
   * (#40808): a namespace under it holds platform records written by
   * {@link recordOnce}, and a manifest there would give those records a door.
   * The prefix is compared in any letter case (#40923): a store whose text
   * comparison ignores case (MySQL's default collation) would address the
   * record's row from a manifest spelled `INTERNAL:auth` all the same.
   *
   * So is {@link APP_SETTINGS_NAMESPACE_PREFIX}, the namespaces of app
   * packages: those pages come in through {@link serveAppSettings} only.
   */
  registerManifest(manifest: SettingsManifest): void {
    if (typeof manifest?.namespace === 'string'
      && manifest.namespace.toLowerCase().startsWith(INTERNAL_RECORD_NAMESPACE_PREFIX)) {
      throw new Error(
        `SettingsService.registerManifest: '${manifest.namespace}' is under the reserved `
          + `'${INTERNAL_RECORD_NAMESPACE_PREFIX}' prefix, which holds platform records and takes no manifest.`,
      );
    }
    if (typeof manifest?.namespace === 'string'
      && manifest.namespace.toLowerCase().startsWith(APP_SETTINGS_NAMESPACE_PREFIX)) {
      throw new Error(
        `SettingsService.registerManifest: '${manifest.namespace}' is under the reserved `
          + `'${APP_SETTINGS_NAMESPACE_PREFIX}' prefix, which holds the settings that app packages declare `
          + 'in `manifest.settings`. Name the namespace otherwise.',
      );
    }
    this.enterManifest(manifest);
  }

  /**
   * Take the page of an app out of service. Saved values stay, and count again
   * once the page is back. The pages of the platform and of plugins stay as
   * long as the server runs.
   */
  unregisterManifest(namespace: string): void {
    if (!namespace.toLowerCase().startsWith(APP_SETTINGS_NAMESPACE_PREFIX)) {
      throw new Error(
        `SettingsService.unregisterManifest: '${namespace}' is not the page of an app, and only the page of an app `
          + 'can be taken out while the server runs.',
      );
    }
    this.registry.delete(namespace);
  }

  /** The settings a served app page was declared with, or `undefined` when the package has none in service. */
  appSettingsOf(packageId: string): AppSettingsParsed | undefined {
    return this.registry.get(appSettingsNamespace(packageId))?.app?.settings;
  }

  /**
   * Serve the settings page of an app package, or, without `settings`, take it
   * out of service. The namespace and the rights are the platform's
   * ({@link appSettingsManifestOf}).
   */
  serveAppSettings(packageId: string, settings: AppSettingsParsed | undefined): void {
    if (settings === undefined) this.unregisterManifest(appSettingsNamespace(packageId));
    else this.enterManifest(appSettingsManifestOf(packageId, settings), settings);
  }

  /** {@link IAppSettingsReader.readAppSettings}: what `ctx.settings.read()` answers a script. */
  async readAppSettings({ packageId, organizationId }: AppSettingsQuery): Promise<Record<string, boolean | number>> {
    const namespace = appSettingsNamespace(packageId);
    const app = this.registry.get(namespace)?.app;
    if (!app) {
      throw Object.assign(new Error(`The package '${packageId}' declares no settings (\`manifest.settings\`).`), {
        code: 'RESOURCE_NOT_FOUND', status: 404, statusCode: 404,
      });
    }
    const ctx: SettingsContext = { tenantId: organizationId };
    // Never the defaults instead: an organization that switched something off would be treated as if it had not.
    if ((await this.organizationReachOf(ctx)).kind === 'unowned') {
      throw Object.assign(
        new Error(
          `The settings of '${packageId}' have one value for each organization, and this call belongs to none. `
            + 'Run the script for one organization.',
        ),
        { code: 'VALIDATION_ERROR', status: 400, statusCode: 400 },
      );
    }
    const values = await this.getMany(namespace, [...app.byKey.keys()], ctx);
    return Object.fromEntries(Object.entries(values).map(([key, { value }]) => [key, value as boolean | number]));
  }

  private enterManifest(manifest: SettingsManifest, app?: AppSettingsParsed): void {
    const scopes = new Map<string, SpecifierScope>();
    const encryptedKeys = new Set<string>();
    const defaults = new Map<string, unknown>();
    const optionTables = new Map<string, string[]>();
    const bounds = new Map<string, DeclaredBounds>();
    const valueDomains = new Map<string, SpecifierValueDomain>();
    const patterns = new Map<string, DeclaredPattern>();
    const maps = new Map<string, { shape: DeclaredMapShape; declaredKeys: string[] }>();
    const defaultScope = manifest.scope ?? 'tenant';
    for (const spec of manifest.specifiers) {
      if (!spec.key || LAYOUT_ONLY_TYPES.has(spec.type)) continue;
      scopes.set(spec.key, spec.scope ?? defaultScope);
      if (spec.encrypted || spec.type === 'password') encryptedKeys.add(spec.key);
      if (typeof spec.default !== 'undefined') defaults.set(spec.key, spec.default);
      // Declared bounds are recorded wherever they are declared — see
      // `declaredBounds` for why this is keyed on the declaration and the
      // option table is keyed on the type (#5932), and why a `step` that is not
      // a finite positive spacing records no grid at all (#6199).
      const declared = declaredBounds(spec);
      if (declared) bounds.set(spec.key, declared);
      // A declared standard value domain (#5712). `knownValueDomain` filters to
      // the members this side can enforce: `registerManifest` takes manifests
      // as given (no Zod pass), and a misspelt domain on a hand-built manifest
      // must fall back to unchanged behaviour — for an option-bearing type
      // that is the #5131 exhaustive table — rather than either an
      // unenforceable claim or an accept-everything hole.
      const domain = knownValueDomain((spec as { valueDomain?: unknown }).valueDomain);
      if (domain) valueDomains.set(spec.key, domain);
      // The declared `pattern`, compiled once (#6580). `declaredPattern`
      // carries the write gate's own tolerance — an uncompilable declaration
      // records nothing to enforce — so an absent entry means unchanged
      // behaviour at both call sites, never "reject everything".
      const pattern = declaredPattern(spec.pattern);
      if (pattern) patterns.set(spec.key, pattern);
      // A `map`'s columns and declared key table (#30208), judged at both
      // doors by `mapShapeVerdict`. Not an option table: its `options` name the
      // KEYS a map admits, never the value, so the option family must not see it.
      const mapShape = declaredMapShape(spec);
      if (mapShape) {
        maps.set(spec.key, {
          shape: mapShape,
          declaredKeys: declaredOptionValues((spec as { options?: unknown }).options),
        });
      }
      if (OPTION_BEARING_TYPES.has(spec.type)) {
        // A manifest with no option table cannot say what is legal. The spec
        // refuses that shape at parse time, but `registerManifest` takes
        // manifests as given (no Zod pass), so record nothing rather than
        // record an empty table — same leniency the save path takes, and the
        // reason the map's ABSENT key means "nothing to enforce".
        const allowed = declaredOptionValues((spec as { options?: unknown }).options);
        if (allowed.length > 0) optionTables.set(spec.key, allowed);
      }
    }
    const prev = this.registry.get(manifest.namespace);
    const actions = prev?.actions ?? new Map<string, SettingsActionHandler>();
    this.registry.set(manifest.namespace, {
      manifest,
      ...(app ? { app: { settings: app, byKey: new Map(app.specifiers.map((setting) => [setting.key, setting])) } } : {}),
      scopes,
      encryptedKeys,
      defaults,
      actions,
      optionTables,
      bounds,
      valueDomains,
      patterns,
      maps,
    });
    this.auditEnvOverrides(manifest.namespace);
  }

  /**
   * #5204 — report every `OS_*` override in this namespace whose value the
   * specifier's declared `options` table does not admit.
   *
   * Why at registration and not only on read: an override that will never take
   * effect is a **misconfigured deployment**, and the operator should learn
   * that at boot, next to the rest of the startup output — not the first time
   * somebody happens to open the settings page, and not never (a key nobody
   * reads during the process's life would otherwise stay silent forever).
   *
   * Why it does NOT refuse to boot: the option tables move. #5094 retired
   * `sendgrid` and `ses` from `mail.provider`; a deployment pinning
   * `OS_MAIL_PROVIDER=sendgrid` was correct the day it was written, and turning
   * an upgrade into a crash-on-start would punish exactly the operator this
   * message is trying to help. The value is ignored either way (see `get`); the
   * difference is whether the rest of the platform still comes up around it.
   */
  private auditEnvOverrides(namespace: string): void {
    const reg = this.registry.get(namespace);
    if (!reg) return;
    // Only the keys that declare something enforceable can be rejected, so only
    // they are worth walking: an option table (#5131/#5204), a value window
    // (#5932), a standard value domain (#5712), a pattern (#6580), or a format
    // its TYPE declares (#24882) — that last one has no per-key table, so its
    // keys are found by type. `effectiveEnvOverride` does the judging (and the
    // reporting); the value it returns is of no interest here.
    const enforceable = new Set([
      // A key whose options a source serves is judged when it is read: the
      // source reads services that register later in the boot, so a verdict
      // here would be drawn from the declared table it replaces.
      ...[...reg.optionTables.keys()].filter((key) => !this.optionSources.get(namespace)?.has(key)),
      ...reg.bounds.keys(),
      ...reg.valueDomains.keys(),
      ...reg.patterns.keys(),
      ...[...reg.scopes.keys()].filter((key) =>
        DECLARED_VALUE_FORMATS.has(declaredTypeOf(reg.manifest, key))),
      // A `map` (#30208): its key column's domain is a source when one is
      // registered, judged when read for the reason sourced option keys are.
      ...[...reg.maps.keys()].filter((key) => !this.optionSources.get(namespace)?.has(key)),
    ]);
    for (const key of enforceable) {
      this.effectiveEnvOverride(reg, namespace, key);
    }
  }

  /**
   * The `OS_*` override for this key **if it is actually in force**, else null.
   *
   * THE one place that answers "does env win here?", for every site that used to
   * ask in its own way. There were three, and #5204 is what having three costs:
   * `get()` coerced the value and returned it, `setMany` locked the key on the
   * mere PRESENCE of the variable, and neither consulted the `options` table
   * that the save path had been enforcing since #5131.
   *
   * Routing all three through one judgment is what keeps `locked` coherent. A
   * rejected override is not in force, so it must not pin the key either:
   * reporting `locked: false` from `get()` while `setMany` still threw
   * `SETTINGS_LOCKED` would leave the settings UI rendering the field as
   * editable and then failing the save — and, worse, would leave that key
   * configurable by NOTHING (env value rejected, UI refused), a lockout only an
   * env edit could clear. That is strictly worse than the hole #5204 closes,
   * and it is the same reasoning `validatePatch` already applies when it
   * refuses to lock a workspace out over historical drift.
   *
   * Reporting lives here rather than at the call sites so no future fourth
   * caller can read an override without the rejection being heard.
   *
   * #5932 added the second family of declared constraints (`min`/`max`/
   * `minLength`/`maxLength`) HERE rather than on the env path's own terms, for
   * the reason #5204 is on file: the same comparison in two places is how the
   * env half came to disagree with the save half in the first place. Both
   * families are judged at this one point, by the same helpers the save path
   * calls, and both produce the same verdict — an override that is not in force
   * contributes no value and pins nothing. #6199 folded `step` into that same
   * family rather than opening a third branch: it rides `DeclaredBounds` and
   * `firstRangeViolation`, so it arrives on both paths at once by construction
   * and cannot be the next constraint that is enforced on one door only.
   * #6580 closed the set out: `pattern`, the LAST declared constraint family
   * still judged on one door only, now arrives through the same shared helper
   * the save path calls ({@link firstPatternMiss}), in the same family order
   * the save path applies — options → pattern → valueDomain → bounds — so the
   * two doors report the same family for the same value. #24882 appends the
   * format a key's TYPE declares (`email` / `url` / `phone` / `color`) to the
   * end of that order, on both doors, through {@link firstFormatMiss}.
   */
  private effectiveEnvOverride(
    reg: RegisteredManifest,
    namespace: string,
    key: string,
  ): { envName: string; value: unknown } | null {
    const envName = envKeyOf(namespace, key);
    const envRaw = this.env[envName];
    if (typeof envRaw !== 'string') return null;

    // The type the key's default has (ADR-0007 rung 4, see `defaultOf`). A
    // number row that declares no default is still a number: without the type
    // it declares, its variable would be served as text.
    const value = coerceEnvValue(
      envRaw,
      this.defaultOf(reg, key) ?? (NUMERIC_TYPES.has(declaredTypeOf(reg.manifest, key)) ? 0 : undefined),
    );

    // An app's scripts are promised the declared type, so text that is no number is not in force.
    const setting = reg.app?.byKey.get(key);
    if (setting && !isOfAppSettingType(setting, value)) {
      this.reportRejectedEnvOverride(reg, namespace, key, envName, value, {
        what: `is not a ${setting.type} for`,
        detail: `Allowed values: ${setting.type === 'toggle' ? 'true or false' : 'a number'}.`,
        fix: setting.type === 'toggle' ? 'true or false' : 'a number',
      });
      return null;
    }

    // Families are judged in the SAME order `validatePatch` judges them —
    // options (when no domain is declared) → pattern → valueDomain → bounds —
    // so a value that breaks several declarations is rejected for the same
    // reason at both doors, not just rejected at both (#6580).
    //
    // A declared standard value domain (#5712) REPLACES the option table as
    // the membership boundary: the standard's membership is what the override
    // is judged against, and `options` is a UI convenience list this door does
    // not consult. Judged here — the ONE decision point — for the reason #5204
    // is on file: the same comparison in two places is how the env half came to
    // disagree with the save half in the first place.
    const domain = reg.valueDomains.get(key);
    // A `map`'s key table names its KEYS (#30208): it is judged entry by entry
    // in the map family below, never against the whole value here.
    if (!domain && !reg.maps.has(key)) {
      // A key with no declared table has nothing to enforce — unchanged
      // behaviour (#5131's exhaustive-options semantics, untouched when no
      // domain is declared).
      // [#31550] …and a source that ANSWERED is the table even when it
      // answered no options, as the map family judges its keys (#31422): the
      // `allowed.length` gate is the declared fallback's alone. The boot hold
      // below covers a list the boot is still filling.
      const { allowed, sourced, judge } = this.optionTableOf(namespace, key, reg.optionTables.get(key) ?? []);
      if (sourced || allowed.length > 0) {
        const rejected = judge(value);
        if (rejected && !this.holdsOptionSourceVerdict(namespace, key)) {
          this.reportRejectedEnvOverride(reg, namespace, key, envName, rejected.value, {
            what: 'is not a declared option for',
            detail: allowed.length > 0
              ? `Allowed values: ${allowed.join(', ')}.`
              : 'Allowed values: none (the running system offers no value right now).',
            fix: 'one of the allowed values',
          });
          return null;
        }
      }
    }

    // The declared `pattern` (#6580) — the last declared constraint family
    // that was judged on one door only. Judged by the same helper the save
    // path calls ({@link firstPatternMiss}), in the same position it holds
    // there: after the option table, before the domain membership and the
    // value window. A key with no compilable pattern has nothing to enforce
    // ({@link declaredPattern} — the write gate's invalid-RegExp tolerance,
    // shared by construction). The line gives the value's length, never the
    // value: a pattern may be there to keep a credential out of the key.
    const pattern = reg.patterns.get(key);
    if (pattern) {
      const miss = firstPatternMiss(pattern, value);
      if (miss) {
        this.reportRejectedEnvOverride(reg, namespace, key, envName, miss.value, {
          what: 'does not match the declared pattern for',
          detail: `Allowed values: strings matching /${pattern.source}/.`,
          fix: 'a value matching the declared pattern',
          shape: stringShape(miss.value),
        });
        return null;
      }
    }

    if (domain) {
      const rejected = firstRejectedDomainMember(domain, value);
      if (rejected) {
        const { member, example } = valueDomainPhrasing(domain);
        this.reportRejectedEnvOverride(reg, namespace, key, envName, rejected.value, {
          what: `is not a valid ${member} for`,
          detail: `Allowed values: any ${member} (e.g. '${example}').`,
          fix: `a valid ${member}`,
        });
        return null;
      }
    }

    // Likewise a key with no declared window (#5932).
    const bounds = reg.bounds.get(key);
    if (bounds) {
      const breach = firstRangeViolation(bounds, value);
      if (breach) {
        // A grid breach gets its own three fragments rather than being forced
        // through the window template (#6199): "is outside the declared step"
        // and "a value within the allowed step" are both false descriptions of
        // what happened — the value can sit squarely inside every declared
        // bound and still miss the grid, which is the whole point of the check.
        this.reportRejectedEnvOverride(reg, namespace, key, envName, value, breach.kind === 'step'
          ? {
            what: 'does not sit on the declared step grid for',
            detail: `Allowed values: ${breach.declared}.`,
            fix: 'a value on the declared step grid',
          }
          : {
            what: `is outside the declared ${breach.kind} for`,
            detail: `Allowed ${breach.kind}: ${breach.declared}.`,
            fix: `a value within the allowed ${breach.kind}`,
          });
        return null;
      }
    }

    // The format the key's TYPE declares (#24882), judged LAST — after every
    // family above, in the position it holds in `validatePatch`, so a value
    // that breaks a declared bound and its format is rejected for the bound at
    // both doors. Same helper as the save path ({@link firstFormatMiss}). The
    // line never prints the value, for any key: it carries the value's length
    // instead (`shape`).
    const formatMiss = firstFormatMiss(declaredTypeOf(reg.manifest, key), value);
    if (formatMiss) {
      this.reportRejectedEnvOverride(reg, namespace, key, envName, value, {
        what: `does not match the format its type '${formatMiss.type}' declares for`,
        detail: `Allowed values: ${formatMiss.expected}.`,
        fix: formatMiss.expected,
        shape: formatMiss.shape,
      });
      return null;
    }

    // A `map` (#30208): keyed rows of declared columns, the key admitted by the
    // key column's domain. Same judgement as the save door
    // ({@link mapShapeVerdict}). The line names the entry and the form
    // expected, never the value. A key-domain miss while the option sources'
    // verdicts are held is taken in force and judged again at the seal, as a
    // sourced option is.
    const mapVerdict = this.mapShapeVerdict(reg, namespace, key, value);
    if (mapVerdict && !(mapVerdict.miss.kind === 'key' && this.holdsOptionSourceVerdict(namespace, key))) {
      this.reportRejectedEnvOverride(reg, namespace, key, envName, value, {
        what: "is not the map of keyed rows its type 'map' declares for",
        detail: mapMissSentence(envName, mapVerdict.shape, mapVerdict.miss, mapVerdict.allowedKeys),
        fix: 'JSON text of an object of keyed rows the setting admits',
        shape: describedMapValue(value),
      });
      return null;
    }

    // A `json` key persists a JSON object or array (ADR-0007; #31241). The
    // override's text was parsed against the key's object default
    // (`coerceEnvValue`); text that did not parse, or parsed to a scalar, is
    // not that value, and every reader would index it as nothing configured.
    // Same helper as the save path ({@link jsonShapeMiss}); the line carries the
    // value's shape, never its content.
    const shapeMiss = jsonShapeMiss(declaredTypeOf(reg.manifest, key), value);
    if (shapeMiss) {
      this.reportRejectedEnvOverride(reg, namespace, key, envName, value, {
        what: "is not a JSON object or array, which its type 'json' declares for",
        detail: 'Allowed values: JSON text that parses to an object or an array.',
        fix: 'JSON text of an object or an array',
        shape: shapeMiss.shape,
      });
      return null;
    }

    return { envName, value };
  }

  /**
   * Emit the one loud line a rejected `OS_*` override owes its operator, at
   * most once per (env var, value) for the life of the service.
   *
   * **Level is `error`, deliberately.** AGENTS.md → "Degradation log levels"
   * decides this by one question: afterwards, does the system still look normal
   * from the outside while something it claims to honour has not landed? Here
   * it does — the read API answers with a perfectly plausible value tagged with
   * a perfectly plausible source, and nothing anywhere looks broken, while the
   * operator's declared intent is simply not in force. #5152 reached the same
   * verdict for `auth.membership_policy` in `bindAuthSettings` for the same
   * reason, and that case shows the stakes: a typo'd `invite_only` read as
   * `auto` leaves an operator believing the wall is up while every sign-up is
   * auto-bound.
   *
   * **Once, not once per read.** Same section: "Say it once, at the first
   * degradation, not once per failed write." `getNamespace` resolves every
   * specifier in the namespace on every settings page load, so a per-read line
   * would be a firehose — and training people to skim `error` is the
   * mirror-image failure AGENTS.md names in the very next paragraph. Keying the
   * dedupe on the VALUE as well as the var means a genuinely new bad value is
   * still reported: `this.env` may be a live `process.env` reference, so an
   * override can appear or change after registration and must not inherit an
   * earlier line's silence.
   *
   * **No structured `meta`.** Everything an operator needs is in the sentence,
   * and `Logger.redactSensitive` (`packages/core/src/logger.ts`) redacts any
   * meta field whose name merely CONTAINS `key`/`token`/`secret`/`password` —
   * so the obvious `{ key }` / `{ envKey }` field would arrive as
   * `***REDACTED***` and delete the diagnostic while looking complete (#5573).
   */
  private reportRejectedEnvOverride(
    reg: RegisteredManifest,
    namespace: string,
    key: string,
    envName: string,
    offending: unknown,
    /**
     * What this particular declaration refused, as the three fragments the one
     * sentence template needs. Passed in rather than branched on here so a
     * third constraint family reuses the dedupe, the redaction rule and the
     * consequence/fix prose instead of growing a second reporter beside them.
     *
     * `shape`, when given, replaces the value in the line for EVERY key, not
     * only an encrypted one: the pattern and format (#24882) families report
     * what the value looks like (its length) and never the value itself.
     */
    rejection: { what: string; detail: string; fix: string; shape?: string },
  ): void {
    // [#31550] Keyed by a stable serialisation of a structured value: by
    // `String(offending)` every map was `[object Object]`, so a second,
    // different bad map under the same variable was never said.
    const dedupeAt = `${envName}=${offending !== null && typeof offending === 'object' ? stableStringify(offending) : String(offending)}`;
    if (this.reportedEnvOverrides.has(dedupeAt)) return;
    this.reportedEnvOverrides.add(dedupeAt);

    // An option value is not a secret, but `encrypted` is authorable on ANY
    // specifier — so never echo the rejected value for a key whose contents are
    // held encrypted, in a message that lands in logs. Same rule, same reason,
    // as the save path's `invalid_option` error.
    const secret = reg.encryptedKeys.has(key);
    const rejected = typeof rejection.shape === 'string'
      ? ` The rejected value is ${rejection.shape}; it is not printed.`
      : secret ? '' : ` Rejected value: '${String(offending)}'.`;
    const message =
      `[SettingsService] env override ${envName} ${rejection.what} ` +
      `setting '${namespace}.${key}' — IGNORED.${rejected} ${rejection.detail} ` +
      `Consequence: this override does NOT take effect and nothing else looks wrong — ` +
      `'${namespace}.${key}' resolves from the next layer of the cascade instead ` +
      `(a stored global/tenant/user value, else the manifest default), and reads report ` +
      `THAT layer as the source rather than 'env'. ` +
      `Fix: set ${envName} to ${rejection.fix}, or unset it and configure ` +
      `'${namespace}.${key}' through the settings UI.`;

    if (this.logger?.error) this.logger.error(message);
    else console.error(message);
  }

  /**
   * Look up a manifest, or throw `UnknownNamespaceError`. A key with a
   * registered option source carries the source's options, as the namespace
   * read serves them ({@link servedManifest}); every other key carries its
   * declared table. `display.locale` is the language the options are named in.
   */
  getManifest(namespace: string, display: SettingsDisplayOptions = {}): SettingsManifest {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    return this.servedManifest(reg, namespace, {}, display);
  }

  /**
   * [Finding-1] Capability a manifest demands for an operation. Reads default to
   * `setup.access`; writes default to the manifest's `writePermission`, falling
   * back to its `readPermission`, then `setup.access` — so a write ALWAYS
   * requires at least as much as a read and is never ungated.
   */
  private requiredCapability(m: SettingsManifest, op: 'read' | 'write'): string {
    return op === 'read'
      ? (m.readPermission ?? DEFAULT_READ_CAPABILITY)
      : (m.writePermission ?? m.readPermission ?? DEFAULT_READ_CAPABILITY);
  }

  /**
   * [Finding-1] Enforce the manifest's capability for an ENFORCED (HTTP-boundary)
   * caller. Trusted in-process callers (`enforced` unset) are never gated — the
   * seed/boot paths that call the service directly keep full access.
   */
  private assertPermitted(m: SettingsManifest, op: 'read' | 'write', ctx: SettingsContext): void {
    if (!ctx.enforced) return;
    const required = this.requiredCapability(m, op);
    const held = new Set(ctx.permissions ?? []);
    if (!held.has(required)) {
      throw new SettingsForbiddenError(m.namespace, required, op);
    }
  }

  /**
   * List all registered manifests, optionally filtered by permission. Each is
   * served as {@link getManifest} serves it: a sourced key carries the options
   * the save judges against, not the declared table the source replaces.
   */
  listManifests(ctx: SettingsContext = {}, display: SettingsDisplayOptions = {}): SettingsManifest[] {
    const perms = new Set(ctx.permissions ?? []);
    const all = Array.from(this.registry.entries()).map(([namespace, reg]) =>
      this.servedManifest(reg, namespace, {}, display),
    );
    // Empty permissions ⇒ pass-through ONLY for a trusted (non-enforced)
    // in-process caller. An ENFORCED HTTP caller with no capabilities sees only
    // the manifests it may read — never the whole set (Finding-1: an
    // unauthenticated request previously enumerated every namespace).
    if (perms.size === 0 && !ctx.enforced) return all;
    return all.filter((m) => perms.has(this.requiredCapability(m, 'read')));
  }

  /**
   * The `namespace` predicate the generic read door ANDs onto a principal's
   * read of a settings store (`sys_setting`, `sys_setting_audit`,
   * `sys_platform_setting`, `sys_platform_setting_audit`), given the
   * capabilities the principal holds — or
   * `null` when it may read every namespace there is.
   *
   * The settings door has always applied a namespace's `readPermission`
   * ({@link assertPermitted}); the data API's read of the same rows did not, so
   * a principal the settings door refuses could list the namespace's rows, and
   * its audit trail, there instead. This is the same rule, from the same
   * {@link requiredCapability}, at the other door.
   *
   * A predicate rather than a filter over the result, so `count`, `aggregate`
   * and paging see exactly the rows a `find` returns. Two spellings, both total:
   *
   *  - the principal holds {@link DEFAULT_READ_CAPABILITY}: every namespace
   *    EXCEPT the registered ones whose capability it lacks. A row whose
   *    namespace has no registered manifest declares no `readPermission`, so it
   *    reads at the default — the one a manifest without the property gets.
   *  - it does not: ONLY the registered namespaces whose capability it holds.
   *    An empty list is the deny answer (`$in: []` matches no row).
   */
  namespaceReadScope(held: Iterable<string>): Record<string, unknown> | null {
    const capabilities = new Set(held);
    const readable: string[] = [];
    const withheld: string[] = [];
    for (const [namespace, reg] of this.registry) {
      (capabilities.has(this.requiredCapability(reg.manifest, 'read')) ? readable : withheld).push(namespace);
    }
    if (capabilities.has(DEFAULT_READ_CAPABILITY)) {
      return withheld.length === 0 ? null : { namespace: { $nin: withheld } };
    }
    return { namespace: { $in: readable } };
  }

  /** Register a handler for an `action_button` declared in a manifest. */
  registerAction(namespace: string, actionId: string, handler: SettingsActionHandler): void {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    reg.actions.set(actionId, handler);
  }

  /**
   * Register (or replace) the provider that states a namespace's LIVE status
   * on its page. See {@link SettingsLiveStatus}. The last registration wins,
   * the same override rule as {@link registerAction}.
   */
  registerLiveStatus(namespace: string, provider: SettingsLiveStatusProvider): void {
    if (!this.registry.has(namespace)) throw new UnknownNamespaceError(namespace);
    this.liveStatusProviders.set(namespace, provider);
  }

  /**
   * Register (or replace) the source that serves one option-bearing key's
   * options from the running system, in place of its manifest's declared
   * table. See {@link SettingsOptionSource}. The last registration wins, the
   * same override rule as {@link registerAction}.
   *
   * Unlike the other registrations it may come BEFORE the namespace's
   * manifest: registered first, the manifest's registration-time audit of
   * `OS_*` overrides already leaves the key's options to be judged when read,
   * and draws no verdict from the declared table the source replaces.
   */
  registerOptionSource(namespace: string, key: string, source: SettingsOptionSource): void {
    let byKey = this.optionSources.get(namespace);
    if (!byKey) this.optionSources.set(namespace, (byKey = new Map()));
    byKey.set(key, source);
  }

  /**
   * Hold the `OS_*` verdict on every sourced key until {@link sealOptionSources}.
   *
   * A source answers from a list the boot is still filling: the i18n service
   * reports the locales its plugins and the app's authored translations load,
   * and the authored ones arrive at `kernel:ready`, so a `kernel:ready` reader
   * of `localization.locale` can ask before the language its override names
   * is in the list. Judged then, the override would be reported IGNORED and
   * the reader would keep the next layer's value, though the boot goes on to
   * offer that language (AGENTS.md, "Startup registry reads").
   *
   * So while held, an override the source (or the declared table it stands
   * in for) does not admit is taken in force, unreported, and remembered.
   * The other families (pattern, domain, bounds, format) are judged as ever:
   * they do not depend on the list. A service nobody holds judges at once,
   * as it always has.
   */
  holdOptionSourceVerdicts(): void {
    this.optionSourceVerdictsHeld = true;
  }

  /**
   * End the hold: the lists the sources read are whole (the plugin calls this
   * at `kernel:bootstrapped`, after every `kernel:ready` handler). Each key
   * whose override was taken in force while held is judged again, now for
   * real: one its source still does not admit is reported IGNORED once, as at
   * any read, and a change is emitted for its namespace and key so a reader
   * that applied the held value reads the key again and drops it. One the
   * source now admits stays in force, and nothing is said. Idempotent.
   */
  sealOptionSources(): void {
    if (!this.optionSourceVerdictsHeld) return;
    this.optionSourceVerdictsHeld = false;
    const held = [...this.heldOptionSourceVerdicts.values()];
    this.heldOptionSourceVerdicts.clear();
    for (const [namespace, key] of held) {
      const reg = this.registry.get(namespace);
      if (!reg) continue;
      if (this.effectiveEnvOverride(reg, namespace, key) !== null) continue;
      this.emitChange({ namespace, key, scope: 'global', action: 'set', at: new Date().toISOString() });
    }
  }

  /**
   * Whether this key's option verdict is held (see {@link holdOptionSourceVerdicts}),
   * remembering the key for {@link sealOptionSources} when it is.
   */
  private holdsOptionSourceVerdict(namespace: string, key: string): boolean {
    if (!this.optionSourceVerdictsHeld || !this.optionSources.get(namespace)?.has(key)) return false;
    this.heldOptionSourceVerdicts.set(`${namespace}.${key}`, [namespace, key]);
    return true;
  }

  /**
   * The source's answer for one key, or `undefined` when no source is
   * registered or it has none. A source that throws is answered `undefined`
   * and said once per cause: the declared table then stands, the same answer a
   * composition without the source's service gets.
   */
  private optionSourceAnswer(
    namespace: string,
    key: string,
    input: Parameters<SettingsOptionSource>[0] = {},
  ): SettingsOptionSourceAnswer | undefined {
    const source = this.optionSources.get(namespace)?.get(key);
    if (!source) return undefined;
    try {
      return source(input) ?? undefined;
    } catch (err: any) {
      const cause = String(err?.message ?? err);
      const dedupeAt = `${namespace}.${key}:${cause}`;
      if (!this.reportedOptionSourceFaults.has(dedupeAt)) {
        this.reportedOptionSourceFaults.add(dedupeAt);
        this.logger?.warn?.(
          `SettingsService: the options of '${namespace}.${key}' could not be read from the running system; ` +
            `the manifest's declared options apply instead. Cause: ${cause}`,
        );
      }
      return undefined;
    }
  }

  /**
   * The option table one key is judged against, as the values it offers and
   * the judgment of a written value: a registered source's answer when it has
   * one, else `declared`, judged by {@link firstRejectedOption}. Both doors ask
   * here, the save (`validatePatch`) and the `OS_*` override
   * (`effectiveEnvOverride`), so a source moves both at once. `sourced` says
   * which table it is: `true` when a registered source answered (even with no
   * options), `false` for the declared fallback.
   */
  private optionTableOf(
    namespace: string,
    key: string,
    declared: string[],
  ): { allowed: string[]; sourced: boolean; judge: (value: unknown) => { value: unknown } | null } {
    const answer = this.optionSourceAnswer(namespace, key);
    if (!answer) return { allowed: declared, sourced: false, judge: (value) => firstRejectedOption(declared, value) };
    return {
      allowed: answer.options.map((opt) => opt.value),
      sourced: true,
      judge: (value) => {
        // Element-wise and in string form, as `firstRejectedOption` judges.
        const picked = Array.isArray(value) ? value : [value];
        const at = picked.findIndex((v) => !answer.admits(String(v)));
        return at === -1 ? null : { value: picked[at] };
      },
    };
  }

  /**
   * The map verdict for one key (#30208): the first way `value` is not the map
   * its `map` specifier declares, with what the sentence needs, or `null` when
   * it is the declared map, the key is not a map, or the value is a clear.
   *
   * ONE judgement for both doors ({@link firstMapShapeMiss}); the key column's
   * domain is the key's option table as {@link optionTableOf} serves it, a
   * registered source's answer else the declared `options`, so a source moves
   * both doors at once.
   *
   * [#31422] A source that answered is the domain even when it answered no
   * keys: the running system has nothing a key could name (a host with no
   * lifecycle-declared object), so every key is refused. Only the declared
   * fallback with no keys (no source registered, or one that could not answer)
   * admits every key, as a key with no declared `options` always has.
   */
  private mapShapeVerdict(
    reg: RegisteredManifest,
    namespace: string,
    key: string,
    value: unknown,
  ): { shape: DeclaredMapShape; miss: MapShapeMiss; allowedKeys: string[] } | null {
    const map = reg.maps.get(key);
    if (!map) return null;
    const { allowed, sourced, judge } = this.optionTableOf(namespace, key, map.declaredKeys);
    const admitsKey = sourced || allowed.length > 0 ? (entry: string) => judge(entry) === null : undefined;
    const miss = firstMapShapeMiss(map.shape, value, admitsKey);
    return miss ? { shape: map.shape, miss, allowedKeys: allowed } : null;
  }

  /**
   * The manifest a reader is served: the registered one, with each sourced
   * key's `options` replaced by its source's answer. The one resolution every
   * manifest read goes through: the namespace read passes the values in
   * effect, so the answer can offer the stored value as stored;
   * {@link getManifest} and {@link listManifests} pass none, and are served
   * the options a write is judged against. The registered manifest itself is
   * never changed.
   */
  private servedManifest(
    reg: RegisteredManifest,
    namespace: string,
    values: Record<string, ResolvedSettingValue>,
    display: SettingsDisplayOptions,
  ): SettingsManifest {
    const sources = this.optionSources.get(namespace);
    if (!sources || sources.size === 0) return reg.manifest;
    let changed = false;
    const specifiers = reg.manifest.specifiers.map((spec) => {
      if (!spec.key || !sources.has(spec.key)) return spec;
      const answer = this.optionSourceAnswer(namespace, spec.key, {
        current: values[spec.key]?.value,
        locale: display.locale,
      });
      if (!answer) return spec;
      changed = true;
      return { ...spec, options: answer.options.map((opt) => ({ ...opt })) } as typeof spec;
    });
    return changed ? { ...reg.manifest, specifiers } : reg.manifest;
  }

  /**
   * Register (or replace) the write predicate of one manifest key — a rule
   * over engine state that may refuse a CHANGE to the key. See
   * {@link SettingsWritePredicate}. The last registration wins, the same
   * override rule as {@link registerAction}. `options.requestHeaders` names the
   * request headers the predicate may read ({@link SettingsWritePredicateOptions}).
   */
  registerWritePredicate(
    namespace: string,
    key: string,
    predicate: SettingsWritePredicate,
    options: SettingsWritePredicateOptions = {},
  ): void {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);
    let byKey = this.writePredicates.get(namespace);
    if (!byKey) this.writePredicates.set(namespace, (byKey = new Map()));
    byKey.set(key, {
      predicate,
      requestHeaders: new Set((options.requestHeaders ?? []).map((name) => name.toLowerCase())),
    });
  }

  /**
   * [ADR-0144 D4, ruling record 7878579097] Register a value recorded in the
   * database that answers one key ABOVE its cascade, `OS_*` override
   * included: {@link get}, {@link getMany} and the inspection read answer it
   * where the provider answers one, and {@link getCascade} reads beneath it.
   * Today only the home currency (`localization-currency-record.ts`).
   */
  registerRecordedValue(namespace: string, key: string, provider: SettingsRecordedValue): void {
    this.recordedValues.set(`${namespace}.${key}`, provider);
  }

  /** The recorded answer for one key, where one is registered and answers. */
  private recordedValueOf(namespace: string, key: string, ctx: SettingsContext, alongside: () => void): Promise<ResolvedSettingValue | undefined> {
    const provider = this.recordedValues.get(`${namespace}.${key}`);
    return provider
      ? provider(ctx, async () => organizationReachRowOwner(await this.organizationReachOf(ctx)), alongside)
      : Promise.resolve(undefined);
  }

  /**
   * One key's recorded answer, else what `cascade` answers. A provider that has
   * to ask the database starts `cascade` with its own read; a recorded value
   * then answers whatever the cascade read, or failed to read.
   */
  private async recordedOr<T>(
    namespace: string,
    key: string,
    ctx: SettingsContext,
    recordedAs: (recorded: ResolvedSettingValue) => T,
    cascade: () => Promise<T>,
  ): Promise<T> {
    let started: Promise<T> | undefined;
    const recorded = await this.recordedValueOf(namespace, key, ctx, () => {
      if (started) return;
      started = cascade();
      started.catch(() => {});
    });
    return recorded ? recordedAs(recorded) : (started ?? cascade());
  }

  /**
   * Register (or replace) what the running deployment declares for one
   * manifest key — the value the key takes in the running system while nothing
   * is stored and no `OS_*` override is in force. See
   * {@link SettingsDeclaredDefault}. The last registration wins, the same
   * override rule as {@link registerAction}.
   */
  registerDeclaredDefault(namespace: string, key: string, provider: SettingsDeclaredDefault): void {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);
    let byKey = this.declaredDefaults.get(namespace);
    if (!byKey) this.declaredDefaults.set(namespace, (byKey = new Map()));
    byKey.set(key, provider);
  }

  /**
   * [#40808] Record one deployment-wide value ONCE and answer the value that
   * is recorded: the one this call wrote, or the one already there.
   *
   * For a value the platform itself records (the API-key policy start date),
   * that a setting serves as its declared default ({@link registerDeclaredDefault})
   * rather than storing it on the key's own global rung, where every reader
   * would take it for a person's edit. It is not a setting: no manifest, no
   * cascade, no change event, no config-change audit row. The row lives in
   * `sys_platform_setting` under a namespace that starts with
   * {@link INTERNAL_RECORD_NAMESPACE_PREFIX}, which no manifest can register,
   * so the settings door refuses it and Setup cannot write it.
   *
   * Once means once across restarts AND replicas: the store's UNIQUE
   * (`namespace`, `key`) index lets one insert win, and a replica whose insert
   * loses reads the winner's row back and answers that value, so every
   * replica runs on the same one. ⛔ Never overwrites: a recorded value is
   * returned as it is, whatever `value` this call carries.
   */
  async recordOnce(namespace: string, key: string, value: unknown): Promise<unknown> {
    if (typeof namespace !== 'string' || !namespace.startsWith(INTERNAL_RECORD_NAMESPACE_PREFIX)
      || namespace.length <= INTERNAL_RECORD_NAMESPACE_PREFIX.length) {
      throw new Error(
        `SettingsService.recordOnce: '${String(namespace)}' is not an internal record namespace; it must start with `
          + `'${INTERNAL_RECORD_NAMESPACE_PREFIX}', which no settings manifest can register.`,
      );
    }
    if (typeof key !== 'string' || key.trim() === '') {
      throw new Error(`SettingsService.recordOnce: '${namespace}' needs a non-empty key.`);
    }
    if (value === undefined || value === null) {
      throw new Error(`SettingsService.recordOnce: '${namespace}.${key}' needs a value to record.`);
    }
    this.assertEngineBound(namespace, [key]);
    const where = { namespace, key };
    if (this.engine) {
      const engine = this.engine;
      const readBack = async (): Promise<{ value: unknown } | undefined> =>
        (await engine.find(PLATFORM_SETTING_OBJECT, { where, limit: 1, context: SETTINGS_SYSTEM_CONTEXT }))[0];
      const existing = await readBack();
      if (existing && existing.value !== undefined && existing.value !== null) return existing.value;
      try {
        await engine.insert(
          PLATFORM_SETTING_OBJECT,
          {
            namespace,
            key,
            value,
            value_enc: null,
            encrypted: false,
            updated_at: new Date().toISOString(),
            updated_by: null,
          },
          { context: SETTINGS_SYSTEM_CONTEXT },
        );
      } catch (err) {
        // Another replica's insert won the unique index: its value is the one.
        const winner = await readBack();
        if (winner && winner.value !== undefined && winner.value !== null) return winner.value;
        throw err;
      }
      // Read back rather than answer `value`: what the store holds is what every
      // replica reads, and an engine that coerces a JSON column answers it here.
      const stored = await readBack();
      return stored && stored.value !== undefined && stored.value !== null ? stored.value : value;
    }
    const row: SettingsRow = {
      namespace,
      key,
      scope: 'global',
      user_id: null,
      value,
      value_enc: null,
      encrypted: false,
      updated_by: null,
    };
    const idx = this.memoryIndexOf(row);
    if (idx >= 0 && this.memory[idx].value !== undefined && this.memory[idx].value !== null) {
      return this.memory[idx].value;
    }
    if (idx >= 0) this.memory[idx] = row;
    else this.memory.push(row);
    return value;
  }

  /**
   * The bottom rung of the cascade for one key (ADR-0007 §Resolution, rung 4,
   * as amended): what the deployment declares for it
   * ({@link registerDeclaredDefault}), else the manifest `default`.
   *
   * THE one place that answers it, for every site that reads the default: the
   * cascade walk, a patch's clear, and the type an `OS_*` value is read as.
   * Before, those three read the manifest default, so with nothing stored a
   * key read as a console default the runtime never applied, and a save of
   * that default was "no change" to every write predicate.
   *
   * Asked on each use, never cached, so it follows the deployment's state. A
   * provider that throws is a functional degradation, not a durability one:
   * nothing claimed persisted is lost, the page shows the manifest default as
   * it did before this seam — so `warn`, once per key, naming the consequence.
   */
  private defaultOf(reg: RegisteredManifest, key: string): unknown {
    const namespace = reg.manifest.namespace;
    const provider = this.declaredDefaults.get(namespace)?.get(key);
    if (provider) {
      try {
        const declared = provider();
        // A provider is synchronous by contract (the cascade reads it inline);
        // a promise would be served as the value, so it is a fault like a throw.
        if (declared !== null && typeof declared === 'object' && typeof (declared as { then?: unknown }).then === 'function') {
          throw new Error('the provider answered a promise; a declared default is answered synchronously');
        }
        if (declared !== null && declared !== undefined) return declared;
      } catch (err: any) {
        const id = `${namespace}.${key}`;
        if (!this.reportedDeclaredDefaultFaults.has(id)) {
          this.reportedDeclaredDefaultFaults.add(id);
          this.logger?.warn?.(
            `SettingsService: the deployment's declared default for setting '${id}' could not be read, so with `
            + 'nothing stored it resolves to the manifest default, which may not be what runs. '
            + `Cause: ${err?.message ?? err}`,
          );
        }
      }
    }
    return reg.defaults.get(key);
  }

  /**
   * objectstack#41378 — the caller organization's own name, for a key that
   * takes it as its default (Company's legal name, `organization-name-default.ts`);
   * `undefined` for every other key, a reach that names no organization, or an
   * organization with no name. A read that fails is a functional degradation,
   * not a durability one: nothing stored is lost and the page shows the
   * manifest default, as before — so `warn`, once per key, naming the
   * consequence.
   */
  private async organizationNameDefaultOf(
    reg: RegisteredManifest,
    key: string,
    reach: OrganizationReach,
  ): Promise<string | undefined> {
    const namespace = reg.manifest.namespace;
    if (!takesOrganizationNameDefault(namespace, key)) return undefined;
    try {
      return await organizationNameOf(this.engine, reach, SETTINGS_SYSTEM_CONTEXT);
    } catch (err: any) {
      const id = `${namespace}.${key}`;
      if (!this.reportedDeclaredDefaultFaults.has(id)) {
        this.reportedDeclaredDefaultFaults.add(id);
        this.logger?.warn?.(
          `SettingsService: the organization's name could not be read as the default for setting '${id}', so with `
          + 'nothing stored it resolves to the manifest default. '
          + `Cause: ${err?.message ?? err}`,
        );
      }
      return undefined;
    }
  }

  /**
   * The namespace's live-status statement as an `info_banner` specifier, ready
   * to head the page, or `undefined` when no provider is registered or the
   * provider has nothing to state. The banner half of {@link liveStatementOf}.
   */
  async liveStatusOf(
    namespace: string,
    ctx: SettingsContext = {},
    display: SettingsDisplayOptions = {},
  ): Promise<SettingsManifest['specifiers'][number] | undefined> {
    return (await this.liveStatementOf(namespace, ctx, display)).banner;
  }

  /**
   * The namespace's live-status statement, from ONE call of its provider: the
   * `info_banner` specifier that heads the page (`banner`), and the values its
   * keys have in the running system (`live`, see {@link SettingsLiveStatus.values}).
   * Both are absent when no provider is registered or it has nothing to state;
   * `live` is absent too when the statement names no values.
   *
   * Asked on every page read and never cached, so the statement follows a
   * runtime swap (a transport rebuilt from this very namespace). A provider
   * that throws is not passed over in silence: the page then says the live
   * status could not be read, because a missing statement reads as "nothing
   * to worry about". A stated value the page cannot serve is left out of
   * `live` and logged once, without the value ({@link servedLiveValues}).
   */
  async liveStatementOf(
    namespace: string,
    ctx: SettingsContext = {},
    display: SettingsDisplayOptions = {},
  ): Promise<{ banner?: SettingsManifest['specifiers'][number]; live?: Record<string, SettingsLiveValue> }> {
    const provider = this.liveStatusProviders.get(namespace);
    if (!provider) return {};
    let status: SettingsLiveStatus | undefined;
    let live: Record<string, SettingsLiveValue> | undefined;
    try {
      status = await provider({
        namespace,
        ctx,
        organizationId: async () => organizationReachRowOwner(await this.organizationReachOf(ctx)),
        locale: display.locale,
      });
      // Read inside the same guard: a statement whose `values` cannot be read
      // (a throwing accessor) is a provider that could not answer, not a 500.
      if (status?.values !== undefined) {
        const { served, dropped } = this.servedLiveValues(namespace, status.values);
        if (dropped.length > 0) {
          this.logger?.warn?.(
            `SettingsService: the live status of settings namespace '${namespace}' states values this page `
            + `cannot serve; they are left out, so those keys read as not stated: ${dropped.join('; ')}`,
          );
        }
        if (Object.keys(served).length > 0) live = served;
      }
    } catch (err: any) {
      this.logger?.warn?.(
        `SettingsService: the live status of settings namespace '${namespace}' could not be read — `
        + `the page states that instead. Cause: ${err?.message ?? err}`,
      );
      status = {
        label: 'Live status unavailable',
        bannerText: 'The server could not read what is live for these settings right now. '
          + 'The values below are what is stored, which is not necessarily what is in use.',
        bannerSeverity: 'error',
      };
      live = undefined;
    }
    if (!status) return {};
    const banner = {
      type: 'info_banner',
      id: SETTINGS_LIVE_STATUS_BANNER_ID,
      label: status.label,
      required: false,
      bannerText: status.bannerText,
      bannerSeverity: status.bannerSeverity,
    } as SettingsManifest['specifiers'][number];
    return live ? { banner, live } : { banner };
  }

  /**
   * The live values a provider stated, as the page serves them: each entry
   * rebuilt from its `value` and `source` alone, so nothing else a runtime
   * attaches (a key it holds, a prefix of one) is ever served. An entry that
   * is not servable is left out and named in `dropped`, by its key and why,
   * never by its value: the key is not an option-bearing key of the
   * namespace, the value is not one its option table admits, or `value` and
   * `source` disagree about "none" (only `'environment'` may also carry a null
   * value: in use, supplied by the host, named by no option; `'settings'`
   * always names one). The value is kept out of `dropped`
   * because an entry this wrong may be carrying the very credential the rule
   * keeps off the page.
   */
  private servedLiveValues(
    namespace: string,
    values: unknown,
  ): { served: Record<string, SettingsLiveValue>; dropped: string[] } {
    const served: Record<string, SettingsLiveValue> = {};
    const dropped: string[] = [];
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      return { served, dropped: ['the live values are not an object keyed by setting key'] };
    }
    const reg = this.registry.get(namespace);
    for (const [key, entry] of Object.entries(values as Record<string, unknown>)) {
      const judged = this.judgeLiveValue(namespace, reg, entry, key);
      if ('why' in judged) dropped.push(`'${key}' ${judged.why}`);
      else served[key] = judged.served;
    }
    return { served, dropped };
  }

  /**
   * One stated live value judged once: the `{ value, source }` pair it is
   * served as, read from the entry a single time, or why it cannot be served.
   */
  private judgeLiveValue(
    namespace: string,
    reg: RegisteredManifest | undefined,
    entry: unknown,
    key: string,
  ): { served: SettingsLiveValue } | { why: string } {
    if (!reg?.scopes.has(key)) return { why: 'is not a key of this namespace' };
    const table = this.optionTableOf(namespace, key, reg.optionTables.get(key) ?? []);
    if (!table.sourced && table.allowed.length === 0) return { why: 'has no option table to serve a value from' };
    if (!entry || typeof entry !== 'object') return { why: 'is not stated as { value, source }' };
    const { value, source } = entry as { value?: unknown; source?: unknown };
    if (source !== 'settings' && source !== 'environment' && source !== 'none') {
      return { why: "names no source this page serves ('settings', 'environment' or 'none')" };
    }
    if (source === 'none') {
      return value === null ? { served: { value: null, source } } : { why: "states a value under source 'none'" };
    }
    // In use, supplied by the runtime's environment or host, and named by no
    // option (a host's own mail transport). Only 'environment' may say this:
    // what 'settings' resolves is always one of the options.
    if (source === 'environment' && value === null) return { served: { value: null, source } };
    if (typeof value !== 'string' || table.judge(value) !== null) {
      return { why: 'states a value that is not one of its options' };
    }
    return { served: { value, source } };
  }

  // ---------------------------------------------------------------------
  // Resolver
  // ---------------------------------------------------------------------

  /** Resolve a single key: a value recorded in the database ({@link registerRecordedValue}), else its cascade. */
  async get<T = unknown>(
    namespace: string,
    key: string,
    ctx: SettingsContext = {},
  ): Promise<ResolvedSettingValue<T>> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);
    return this.recordedOr(namespace, key, ctx,
      (recorded) => recorded as ResolvedSettingValue<T>,
      () => this.getCascade<T>(namespace, key, ctx));
  }

  /** {@link get} beneath a recorded value: the cascade alone, `OS_*` override first. */
  async getCascade<T = unknown>(
    namespace: string,
    key: string,
    ctx: SettingsContext = {},
  ): Promise<ResolvedSettingValue<T>> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);

    // 1. OS_* env — but only when the override is actually in force.
    //
    // #5204: the `options` table is an ENFORCEMENT surface on this side too.
    // `setMany` has checked it since #5131, yet an env override reached the
    // effective value without passing through that path at all, and did so at
    // the TOP of the cascade with `locked: true` — so `OS_MAIL_PROVIDER=sendgrid`
    // handed the mail plugin the exact value #5094 had just retired, through the
    // one door nobody was watching. `coerceEnvValue` only ever reshaped the
    // string by the default's type; it never consulted the enumeration.
    //
    // A rejected value is IGNORED rather than repaired: there is no honest way to
    // guess which declared option a typo meant, and guessing is worse than not
    // applying it (#5152, on `invite_only` silently read as `auto`). Ignored
    // means the env layer contributes NOTHING here — no value and, critically,
    // no `cascadeChain` entry: an `env` entry carrying `locked: true` would be
    // picked up by the `lockedEntry` scan below and reported as locking a value
    // it is not even providing, which is the opposite of what the read API owes
    // its caller.
    //
    // An override in force answers here without touching the store: this is
    // the lightweight read request paths call. What is stored beneath the pin
    // is listed by the inspection read, `getNamespace` (#30823).
    const envOverride = this.effectiveEnvOverride(reg, namespace, key);
    if (envOverride) {
      const { envName, value } = envOverride;
      return {
        value: value as T,
        source: 'env',
        locked: true,
        lockedReason: `Set via env: ${envName}`,
        cascadeChain: [
          { scope: 'env', value, locked: true, lockedReason: `Set via env: ${envName}`, effective: true },
        ],
      };
    }

    return this.resolveStored<T>(reg, namespace, key, ctx);
  }

  /**
   * {@link get}'s answer for one key, with the stored row that answers it:
   * its writer (`updated_by`) and its organization. `row` is absent when no
   * stored row answers: an `OS_*` override in force, or the declared default.
   * A reader that judges a value by who saved it (the branding logo door)
   * reads it here, never from the value alone.
   */
  async getWithRow<T = unknown>(
    namespace: string,
    key: string,
    ctx: SettingsContext = {},
  ): Promise<{ resolved: ResolvedSettingValue<T>; row?: { updatedBy: string | null; organizationId: string | null } }> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);
    return this.recordedOr<{ resolved: ResolvedSettingValue<T>; row?: { updatedBy: string | null; organizationId: string | null } }>(
      namespace, key, ctx,
      (recorded) => ({ resolved: recorded as ResolvedSettingValue<T> }),
      () => this.getCascadeWithRow<T>(reg, namespace, key, ctx),
    );
  }

  /** {@link getWithRow} beneath a recorded value. */
  private async getCascadeWithRow<T = unknown>(
    reg: RegisteredManifest,
    namespace: string,
    key: string,
    ctx: SettingsContext,
  ): Promise<{ resolved: ResolvedSettingValue<T>; row?: { updatedBy: string | null; organizationId: string | null } }> {
    if (this.effectiveEnvOverride(reg, namespace, key)) return { resolved: await this.getCascade<T>(namespace, key, ctx) };
    // The cascade materialises its rungs' rows in chain order, so the
    // effective entry's index names the row it came from; the default rung
    // materialises none.
    const read: SettingsRow[] = [];
    const resolved = await this.resolveStored<T>(reg, namespace, key, ctx, (row) => {
      read.push(row);
      return this.materialiseRow(row);
    });
    const at = resolved.cascadeChain?.findIndex((entry) => entry.effective) ?? -1;
    const row = at >= 0 ? read[at] : undefined;
    return row
      ? { resolved, row: { updatedBy: row.updated_by ?? null, organizationId: row.organization_id ?? null } }
      : { resolved };
  }

  /**
   * The stored cascade of one key, below any env override: what {@link get}
   * answers when no override is in force, and what a key an override pins
   * falls back to once the override is removed ({@link resetNamespace} reads
   * it to find a value stored beneath a pin).
   */
  private async resolveStored<T = unknown>(
    reg: RegisteredManifest,
    namespace: string,
    key: string,
    ctx: SettingsContext,
    materialise?: (row: SettingsRow) => Promise<unknown>,
  ): Promise<ResolvedSettingValue<T>> {
    const scope = reg.scopes.get(key)!;
    // For 'user' scope we pre-filter by user_id; for 'tenant' and 'global'
    // we load everything for the namespace and pick the right row below.
    // The user rung's pick compares the owner too (see `resolveKeyFromRows`),
    // and both rungs read only the rows the caller's organization reaches.
    const userId = scope === 'user' ? callerUserIdOf(ctx) : null;
    // A `global` key has no tenant or user rung, so no reach changes its
    // answer — and its readers (boot-time plugins, mostly) do not wait on the
    // posture for one.
    const reach = scope === 'global' ? UNOWNED : await this.organizationReachOf(ctx);
    const rows = await this.loadRows(namespace, userId, reach);
    return this.resolveKeyFromRows<T>(reg, key, scope, rows, userId, reach, materialise);
  }

  /**
   * [#10826] Resolve several keys of ONE namespace with at most TWO row loads
   * instead of one per key.
   *
   * `resolveLocalizationContext` (and `getNamespace` below) called {@link get}
   * once per key, and every call ran {@link loadRows} over the whole
   * namespace — three identical `sys_setting` reads inside one request,
   * measured as queries 16–18 of 24 on a live rig (PR #10824). The cascade
   * itself is per-key and cheap; only the ROW LOAD repeats. So: resolve each
   * key's env override first (an override answers without touching the store,
   * exactly as {@link get} does), then group the remaining keys by which
   * `loadRows` argument their scope requires — `user`-scoped keys read
   * `(namespace, userId)`, everything else `(namespace, null)` — one load per
   * group, and walk each key's cascade over its group's rows. [ADR-0131 D7]
   * The global rung lives in its own object and no grouping argument changes
   * it, so it is read once per call, whatever the grouping: at most two
   * `sys_setting` reads plus one `sys_platform_setting` read.
   *
   * Row-for-row equivalent to calling {@link get} per key BY CONSTRUCTION:
   * the env-override branch, the scope→userId mapping, and the cascade are
   * the same code ({@link resolveKeyFromRows} is extracted from `get`, not
   * copied). Nothing is cached; nothing survives the call.
   *
   * ## Key validation is UP-FRONT and TOTAL
   *
   * That equivalence covers every key that RESOLVES. It does not cover the
   * refusal, and this is the one respect in which `getMany` is not N `get`
   * calls — so it is stated here rather than left to be rediscovered from a
   * test.
   *
   * EVERY requested key is checked against the namespace's manifest before a
   * single env override is read and before any row is loaded. One undeclared
   * key therefore rejects the WHOLE call — {@link UnknownKeyError}, `code:
   * 'SETTINGS_UNKNOWN_KEY'` — and the caller receives NOTHING: no partial
   * `Record`, not even the subset it was entitled to. N per-key {@link get}
   * calls part ways on exactly this input: each declared key still answers,
   * and only the undeclared one throws. Same error class, same code; the
   * blast radius is what differs. (An unregistered NAMESPACE is refused first
   * and identically to `get`: {@link UnknownNamespaceError}.)
   *
   * Validating before the grouped walk rather than inside it is what makes
   * the refusal independent of key order, of scope grouping, and of which
   * keys happened to carry an env override — the call either refuses or
   * answers all of them, never something in between. `setMany` pre-flights
   * its whole patch the same way.
   *
   * What it costs a caller: against a host that registers a PARTIAL manifest,
   * a batched consumer loses ALL of its keys at once and must degrade for the
   * whole set — it cannot fall back key by key. `resolveLocalizationContext`
   * is the first consumer to inherit this and records its own degradation
   * locally: a partial `localization` manifest drops it to a shorter cascade
   * (no `global` scope layer, no `OS_LOCALIZATION_*` override) where the
   * per-key path would still have resolved the declared keys. A caller that
   * cannot afford the rule should intersect `keys` with the manifest itself,
   * or read per key. {@link getNamespace} can never trip it — it passes
   * exactly the registered keys.
   */
  async getMany(
    namespace: string,
    keys: readonly string[],
    ctx: SettingsContext = {},
  ): Promise<Record<string, ResolvedSettingValue>> {
    return this.resolveMany(namespace, keys, ctx, false);
  }

  /**
   * {@link getMany}, and, when `beneathPins` is set, the stored cascade
   * beneath every in-force env override too ({@link withStoredBeneath}).
   *
   * `beneathPins` is the inspection read's, {@link getNamespace}: the
   * namespace read the settings page draws from, where a field an `OS_*`
   * variable pins must say whether a value is stored beneath the pin, so the
   * page can offer the clear {@link setMany} lets through it (ADR-0007 D6).
   * `getMany` and {@link get} leave it off: they are the lightweight resolver
   * that request paths call (the localization read behind every request
   * context), and an override answers there without touching the store.
   * A pinned key joins the grouped load below, so the inspection read costs
   * no extra load unless every key of a group is pinned.
   */
  private async resolveMany(
    namespace: string,
    keys: readonly string[],
    ctx: SettingsContext,
    beneathPins: boolean,
  ): Promise<Record<string, ResolvedSettingValue>> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    for (const key of keys) {
      if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);
    }
    const out: Record<string, ResolvedSettingValue> = {};
    const pending: Array<{ key: string; scope: SpecifierScope; pinned?: true }> = [];
    // The stored rows, sent with the read of a recorded value: those of the keys
    // the cascade answers if nothing is recorded.
    let ahead: { scopes: string; rows: ReturnType<SettingsService['loadRowsOfScopes']> } | undefined;
    const scopesOf = (scopes: SpecifierScope[]) => [...new Set(scopes)].sort().join();
    const sendAhead = () => {
      if (ahead) return;
      const scopes = keys.filter((key) => {
        const pin = this.effectiveEnvOverride(reg, namespace, key);
        return !pin || (beneathPins && pin.value !== null && pin.value !== undefined);
      }).map((key) => reg.scopes.get(key)!);
      if (scopes.length === 0) return;
      ahead = { scopes: scopesOf(scopes), rows: this.loadRowsOfScopes(namespace, scopes, ctx) };
      ahead.rows.catch(() => {});
    };
    for (const key of keys) {
      const recorded = await this.recordedValueOf(namespace, key, ctx, sendAhead);
      if (recorded) {
        out[key] = recorded;
        continue;
      }
      const envOverride = this.effectiveEnvOverride(reg, namespace, key);
      if (envOverride) {
        const { envName, value } = envOverride;
        out[key] = {
          value,
          source: 'env',
          locked: true,
          lockedReason: `Set via env: ${envName}`,
          cascadeChain: [
            { scope: 'env', value, locked: true, lockedReason: `Set via env: ${envName}`, effective: true },
          ],
        };
        // An override whose value is null keeps its one entry: anything listed
        // beneath it would be the first non-null entry of the chain, which the
        // read contract makes the effective source, and the env value is.
        if (beneathPins && value !== null && value !== undefined) {
          pending.push({ key, scope: reg.scopes.get(key)!, pinned: true });
        }
        continue;
      }
      pending.push({ key, scope: reg.scopes.get(key)! });
    }
    if (pending.length > 0) {
      const userKeys = pending.filter((p) => p.scope === 'user');
      const otherKeys = pending.filter((p) => p.scope !== 'user');
      const scopes = pending.map((p) => p.scope);
      // A recorded value can leave keys that need other rows than were sent for.
      const { userId, reach, userRows, otherRows } = await (ahead?.scopes === scopesOf(scopes)
        ? ahead.rows
        : this.loadRowsOfScopes(namespace, scopes, ctx));
      const resolve = async (
        { key, scope, pinned }: (typeof pending)[number],
        rows: SettingsRow[],
        rowUserId: string | null,
      ): Promise<ResolvedSettingValue> => {
        if (!pinned) return this.resolveKeyFromRows(reg, key, scope, rows, rowUserId, reach);
        // A secret beneath a pin is not in force, so no caller needs its
        // plaintext, and decrypting it could only fail the read: its rows say
        // whether a value is stored, as the REST read's mask says it.
        const materialise = reg.encryptedKeys.has(key)
          ? async (row: SettingsRow) => storedSecretPresence(row)
          : undefined;
        const stored = await this.resolveKeyFromRows(reg, key, scope, rows, rowUserId, reach, materialise);
        return withStoredBeneath(out[key], stored);
      };
      for (const entry of userKeys) {
        out[entry.key] = await resolve(entry, userRows, userId);
      }
      for (const entry of otherKeys) {
        out[entry.key] = await resolve(entry, otherRows, null);
      }
    }
    return out;
  }

  /** The stored rows that keys of these scopes are resolved from, for one caller ({@link resolveMany}). */
  private async loadRowsOfScopes(
    namespace: string,
    scopes: readonly SpecifierScope[],
    ctx: SettingsContext,
  ): Promise<{ userId: string | null; reach: OrganizationReach; userRows: SettingsRow[]; otherRows: SettingsRow[] }> {
    const user = scopes.includes('user');
    const other = scopes.some((scope) => scope !== 'user');
    // [ADR-0131 D7] One load per required `loadRows` argument, as before —
    // and the global rung, which no argument changes, is read ONCE for both
    // (see `loadRowSets`).
    const userId = callerUserIdOf(ctx);
    const groups: Array<string | null> = [
      ...(user ? [userId] : []),
      ...(other ? [null] : []),
    ];
    // ONE organization reach for the whole call — every key is resolved for
    // the same caller, so the grouping above is by user only. Asked only
    // when a key below the global rung needs it (see `get`).
    const reach = scopes.some((scope) => scope !== 'global')
      ? await this.organizationReachOf(ctx)
      : UNOWNED;
    const sets = await this.loadRowSets(namespace, groups, reach);
    return {
      userId,
      reach,
      userRows: user ? sets[0] : [],
      otherRows: other ? sets[sets.length - 1] : [],
    };
  }

  /**
   * The per-key cascade walk over already-loaded namespace rows — extracted
   * verbatim from {@link get} for #10826 so `get`, `getMany` and
   * `getNamespace` share ONE implementation of the resolution order
   * (env is handled by the callers BEFORE the row load, exactly as before).
   *
   * `userId` is the caller's ({@link callerUserIdOf}), or `null` for a caller
   * that names no user and for every key not declared `scope: 'user'`. The user
   * rung answers only a row whose `user_id` equals it; with `null` there is no
   * user rung at all.
   *
   * `reach` is the caller's organization reach ({@link organizationReachOf}).
   * The tenant and user rungs each take ONE row, the one the reach owns
   * ({@link preferredRow}) — never whichever row a positional `find` happens
   * to meet first.
   *
   * `materialise` turns a row into the value its entry carries; by default
   * {@link materialiseRow}, which decrypts a secret.
   */
  private async resolveKeyFromRows<T = unknown>(
    reg: RegisteredManifest,
    key: string,
    scope: SpecifierScope,
    rows: SettingsRow[],
    userId: string | null,
    reach: OrganizationReach,
    materialise: (row: SettingsRow) => Promise<unknown> = (row) => this.materialiseRow(row),
  ): Promise<ResolvedSettingValue<T>> {
    // 2. cascade walk — OS_* env (handled by callers) > global > tenant > user > default
    //
    // Build the full chain in declared order so the UI can render
    // "Inherited from Global / Locked by Global / Overrides tenant"
    // badges. The first non-null entry wins as `source`.
    //
    // objectstack#42357 — a stored blank under a declared `valueDomain` reads
    // as unset. The write door refuses one, but a row saved before it did still
    // holds it, and the runtime readers of such a key take a blank as unset.
    // The rung keeps its entry with a `null` value, as a cleared row's does:
    // its lock still counts, and `getWithRow` matches entries to rows by index.
    const domainBearing = reg.valueDomains.has(key);
    // An app's setting answers what the stored value counts as now (`app-setting-value.ts`).
    const setting = reg.app?.byKey.get(key);
    let outdatedValue: unknown;
    const valueOf = async (row: SettingsRow): Promise<unknown> => {
      const value = await materialise(row);
      if (setting && value !== null && value !== undefined) {
        const counted = countedAppSetting(setting, value);
        if (counted !== value) outdatedValue ??= value;
        return counted;
      }
      return domainBearing && typeof value === 'string' && value.trim() === '' ? null : value;
    };
    const chain: NonNullable<ResolvedSettingValue['cascadeChain']> = [];

    const globalRow = rows.find((r) => r.key === key && r.scope === 'global');
    if (globalRow) {
      const value = await valueOf(globalRow);
      chain.push({
        scope: 'global',
        value,
        locked: !!globalRow.locked,
        lockedReason: globalRow.locked_reason ?? undefined,
      });
    }

    if (scope === 'tenant' || scope === 'user') {
      const tenantRow = this.preferredRow(
        rows.filter((r) => r.key === key && r.scope === 'tenant'),
        reach,
      );
      if (tenantRow) {
        chain.push({
          scope: 'tenant',
          value: await valueOf(tenantRow),
          locked: !!tenantRow.locked,
          lockedReason: tenantRow.locked_reason ?? undefined,
        });
      }
    }

    // The user rung answers its OWNER only. The pick compares `user_id` itself
    // rather than trusting the row set to be the caller's alone, and a caller
    // that names no user gets no user rung: the walk falls through to tenant,
    // global, then the default, exactly as if no user row existed.
    if (scope === 'user' && userId !== null) {
      const userRow = this.preferredRow(
        rows.filter((r) => r.key === key && r.scope === 'user' && r.user_id === userId),
        reach,
      );
      if (userRow) {
        chain.push({
          scope: 'user',
          value: await valueOf(userRow),
        });
      }
    }

    // Rung 4: what the deployment declares, else the manifest default (`defaultOf`).
    // objectstack#41378 — a key that takes the organization's own name answers
    // it here, while no rung above holds a value (`organizationNameDefaultOf`).
    const stored = chain.some((e) => e.value !== null && e.value !== undefined);
    const def = (stored ? undefined : await this.organizationNameDefaultOf(reg, key, reach))
      ?? this.defaultOf(reg, key);
    chain.push({ scope: 'default', value: def ?? null });

    // Effective row: highest priority entry. Lock anywhere up the chain
    // locks the effective value (lower scopes can't shadow it).
    const lockedEntry = chain.find((e) => e.locked === true);
    const effective = chain.find((e) => e.value !== null && e.value !== undefined) ?? chain[chain.length - 1];
    effective.effective = true;

    return {
      value: effective.value as T,
      source: effective.scope as ResolvedSettingValue['source'],
      locked: !!lockedEntry,
      lockedReason: lockedEntry?.lockedReason,
      cascadeChain: chain,
      ...(outdatedValue !== undefined ? { outdatedValue } : {}),
    };
  }

  /**
   * The ONE row a rung takes from its candidates (rows of one key on one rung,
   * already narrowed to the caller's owner for the user rung), by the caller's
   * organization reach ({@link OrganizationReach}):
   *
   *  - `own` — that organization's row, and no other: a row written with no
   *    organization is not its fallback (ADR-0131 D8). The organization is
   *    compared HERE, not trusted to the load's filter, the same way the user
   *    rung compares its owner.
   *  - `no-organization-object` — the row written with no organization.
   *  - `unowned` — none.
   *
   * Shared by the cascade walk and the lock pre-flight in {@link setMany}, so
   * the row that answers a read is the row whose lock refuses a write.
   */
  private preferredRow(candidates: SettingsRow[], reach: OrganizationReach): SettingsRow | undefined {
    return candidates.find((r) => SettingsService.withinReach(r, reach));
  }

  /**
   * The caller's organization reach — see {@link OrganizationReach}.
   *
   * A caller that names an organization is that organization's, under every
   * posture. One that names none is `unowned` behind a wall; elsewhere it is
   * whatever ADR-0131 D9's predicate answers ({@link SettingsOrganizationSource}):
   * the one organization it derives, none (refused there, so `unowned` here),
   * or a composition with no organization object. A source that THROWS is not
   * caught, for the posture's reason (see {@link organizationWallStands}).
   *
   * The rule is core security's (`resolveOrganizationReach`); this service
   * supplies its facts. ⛔ Kept by design, not drift: the posture IN FORCE where
   * the resolver's localization fallback reads the requested one, and a failed
   * read propagated where that fallback degrades it to the built-in defaults.
   */
  private async organizationReachOf(ctx: SettingsContext): Promise<OrganizationReach> {
    return resolveOrganizationReach({
      callerOrganizationId: ctx.tenantId,
      wallStands: () => this.organizationWallStands(),
      deriveOrganization: () => this.organizationDecision(),
    });
  }

  /**
   * ADR-0131 D9's answer for a caller that names no organization where no wall
   * stands: the bound source's when the host stated one, else the predicate
   * asked here, through the engine this service holds.
   *
   * The second branch is the same call the plugin's source makes
   * (`resolveGuestOrganization`, the one spelling of D9 for a caller with no
   * organization of its own), so a host that binds its own engine, or hands
   * one to the constructor, reads and writes as the organization the
   * composition derives rather than as no organization. An engine that exposes
   * no registry cannot say the organization object is absent, and the
   * predicate reads that as registered: a host that means the lean composition
   * says so with its source. No engine at all is the in-memory store, which
   * holds no organization's rows.
   */
  private async organizationDecision(): Promise<SystemWriteOrganizationDecision> {
    if (this.organizationSource) return this.organizationSource();
    if (!this.engine) return { kind: 'no-organization-object' };
    return resolveGuestOrganization(this.engine, await this.tenancyPosture?.());
  }

  /**
   * Does the tenancy posture IN FORCE wall organizations off from each other?
   *
   * Asked only for a caller that names no organization — a caller that names
   * one is read and written as that organization under every posture. No
   * posture source, or a source that reports none, is a deployment with no
   * wall this service can know of: it keeps the reading it always had. A
   * source that THROWS is not caught: the posture is an input to what this
   * caller may read and write, and a decision taken without it would be a
   * guess.
   */
  private async organizationWallStands(): Promise<boolean> {
    const source = this.tenancyPosture;
    if (!source) return false;
    const posture = await source();
    return posture !== undefined && postureEnforcesWall(posture);
  }

  /**
   * Resolve every value in a namespace + return the manifest.
   *
   * The inspection read: the one the settings page draws from
   * (`GET /api/settings/:namespace` serves it, redacted). Each key resolves
   * as {@link getMany} resolves it, and a key an `OS_*` override pins also
   * lists, beneath its env entry, the stored cascade the key falls back to
   * once the override is removed (#30823) — so the page can tell whether a
   * value is stored beneath the pin, at the scope a clear would null. A
   * secret's entries there carry the read mask or `null`, never its value.
   */
  async getNamespace(
    namespace: string,
    ctx: SettingsContext = {},
    display: SettingsDisplayOptions = {},
  ): Promise<SettingsNamespacePayload> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    // [Finding-1] Reading a namespace's values requires the manifest's read
    // capability for an enforced (HTTP) caller.
    this.assertPermitted(reg.manifest, 'read', ctx);

    // [#10826] One grouped row load instead of one per key — same resolution
    // per key by construction (getMany shares get()'s extracted cascade), and
    // [#30823] the stored cascade beneath each pin from that same load.
    const values = await this.resolveMany(namespace, Array.from(reg.scopes.keys()), ctx, true);
    // A key whose options a source serves is offered what the running system
    // offers, for the value in effect (`registerOptionSource`).
    return { manifest: this.servedManifest(reg, namespace, values, display), values };
  }

  /**
   * The namespace's secret-backed keys — every specifier declared
   * `encrypted: true` or `type: 'password'` (#7522).
   *
   * Published so the REST boundary can redact exactly the values this service
   * encrypts, reading the SAME set `setMany` consults to decide what gets
   * encrypted at all. Re-deriving the predicate at the boundary is how the two
   * sides drift into "encrypted on write, cleartext on read", which is the
   * defect this accessor exists to close.
   *
   * Note what it deliberately does NOT do: the values themselves keep coming
   * back as plaintext from `get()` / `getNamespace()` / `snapshotOf()`, because
   * in-process consumers (the mail, sms, storage and auth plugins, via
   * `createClient()`) need the real secret. Redaction is the caller's step, and
   * belongs to the REST read boundary only.
   *
   * Throws `UnknownNamespaceError` for an unregistered namespace rather than
   * answering an empty set: "I don't know this namespace" must never read as
   * "nothing here is secret".
   */
  secretKeysOf(namespace: string): ReadonlySet<string> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    return reg.encryptedKeys;
  }

  // ---------------------------------------------------------------------
  // Reactive client (Phase 1)
  // ---------------------------------------------------------------------

  /**
   * Build a reactive `ISettingsClient` for a namespace.
   *
   * The client maintains an internal snapshot of the resolved values,
   * refreshing on every `settings:changed` event for the namespace.
   * Consumers call `current` / `get(key)` for synchronous reads and
   * register handlers via `onChange()`.
   *
   * `schema` is optional. When supplied, the snapshot is parsed (and
   * defaulted) through the Zod schema on each refresh — this gives
   * plugins strong types and runtime validation in one call. When
   * absent, raw resolved values flow through unchanged (used by the
   * dynamic console UI which validates per-field).
   */
  async createClient<T extends Record<string, unknown> = Record<string, unknown>>(
    namespace: string,
    opts: {
      ctx?: SettingsContext;
      parse?: (raw: Record<string, unknown>) => T;
    } = {},
  ): Promise<{
    readonly namespace: string;
    readonly current: T;
    get<K extends keyof T>(key: K): T[K];
    onChange(handler: SettingsChangeHandler): SettingsUnsubscribe;
    refresh(): Promise<void>;
    dispose(): void;
  }> {
    const ctx = opts.ctx ?? {};
    let snapshot: T = await this.snapshotOf<T>(namespace, ctx, opts.parse);

    const off = this.subscribe(namespace, () => {
      // Fire-and-forget refresh; new readers see the latest snapshot.
      void this.snapshotOf<T>(namespace, ctx, opts.parse).then((next) => {
        snapshot = next;
      });
    });

    return {
      namespace,
      get current() {
        return snapshot;
      },
      get<K extends keyof T>(key: K): T[K] {
        return snapshot[key];
      },
      onChange: (handler) => this.subscribe(namespace, handler),
      refresh: async () => {
        snapshot = await this.snapshotOf<T>(namespace, ctx, opts.parse);
      },
      dispose: off,
    };
  }

  private async snapshotOf<T>(
    namespace: string,
    ctx: SettingsContext,
    parse?: (raw: Record<string, unknown>) => T,
  ): Promise<T> {
    const payload = await this.getNamespace(namespace, ctx);
    const raw: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload.values)) raw[k] = v.value;
    return parse ? parse(raw) : (raw as T);
  }

  // ---------------------------------------------------------------------
  // Mutations
  // ---------------------------------------------------------------------

  /**
   * Fail-closed gate for `encryptedKeys` writes (#8026).
   *
   * Refuses when BOTH credential paths are unavailable: no
   * `cryptoProvider` + `secretStore` pair (the Phase 3 `sys_secret` path), and
   * an inline {@link CryptoAdapter} that declares no confidentiality — i.e.
   * the `NoopCryptoAdapter` default, whose `encrypt()` is base64. Anything
   * that CAN protect the value is left alone: an injected KMS-backed adapter
   * keeps working exactly as before, and so does the `sys_secret` path the
   * shipped plugin wires.
   *
   * ## Boot vs write
   *
   * The card asked for this to be loud at boot. It cannot be *refused* at
   * boot: `SettingsServicePlugin` constructs the service in `init()` and binds
   * the real provider later, at `kernel:ready`, so a construction-time throw
   * would refuse every shipped deployment — and a namespace with no encrypted
   * specifier needs no provider at all. The refusal therefore lands at the
   * write, where the fact is finally knowable, and the LOUDNESS lands here:
   * one operator-actionable line through the deployment's own logger the first
   * time a given key is refused. A caller that swallows the thrown error still
   * leaves that line behind.
   *
   * Reads are deliberately NOT gated: `NoopCryptoAdapter.decrypt` still
   * decodes existing `b64:` rows, so a deployment that already wrote some can
   * still read them, report them, and migrate them. Refusing those reads too
   * would strand exactly the data this refusal exists to stop producing.
   */
  private assertEncryptionAvailable(namespace: string, key: string): void {
    if (this.cryptoProvider && this.secretStore) return;
    if (providesConfidentiality(this.crypto)) return;

    const err = new SettingsCryptoUnavailableError(namespace, key);
    const dedupeAt = `${namespace}.${key}`;
    if (!this.reportedCryptoRefusals.has(dedupeAt)) {
      this.reportedCryptoRefusals.add(dedupeAt);
      const message = `[SettingsService] ${err.message}`;
      if (this.logger?.error) this.logger.error(message);
      else console.error(message);
    }
    throw err;
  }

  /**
   * The audit fingerprint of a secret-valued setting: the crypto provider's
   * KEYED digest (`ICryptoProvider.keyedDigest`), never an unkeyed one.
   *
   * Both ledgers (`sys_audit_log` via {@link SettingsAuditSink} and
   * `sys_setting_audit` via {@link SettingsAuditWriter}) are readable by
   * people who must not be able to learn a secret. An unkeyed content hash
   * lets any such reader confirm a guessed value offline — and for the short,
   * low-entropy secrets settings carry (passwords, tokens of a known format),
   * guessing is the attack. Under the provider's server-held key the
   * fingerprint still answers "did this value change, and back to what it was
   * before?" (stable per key for equal input) without answering "is it X?".
   *
   * When no keyed digest can be had — no provider is wired (the legacy
   * inline-adapter path on a host that supplies none), or the provider
   * rejects — the ledgers record NO fingerprint (`null`), reported once per
   * key. Falling back to an unkeyed digest would be the exposure this method
   * exists to close; failing the write would let a ledger veto a settings
   * save, which neither audit seam is allowed to do.
   */
  private async secretAuditDigest(
    namespace: string,
    key: string,
    plain: string,
  ): Promise<string | null> {
    const provider = this.cryptoProvider;
    let reason: string;
    if (provider && typeof provider.keyedDigest === 'function') {
      try {
        return await provider.keyedDigest(plain);
      } catch (err: any) {
        reason = `the crypto provider refused a keyed digest (${err?.message ?? err})`;
      }
    } else {
      reason = 'no crypto provider with a keyed digest is wired';
    }
    const dedupeAt = `${namespace}.${key}`;
    if (!this.reportedUnkeyedAuditDigests.has(dedupeAt)) {
      this.reportedUnkeyedAuditDigests.add(dedupeAt);
      const message =
        `[SettingsService] ${namespace}.${key}: the audit trail records this secret-valued ` +
        `setting's write without a value fingerprint because ${reason}. Wire an ICryptoProvider ` +
        `(SettingsServiceOptions.cryptoProvider) to record its keyed digest.`;
      if (this.logger?.warn) this.logger.warn(message);
      else console.warn(message);
    }
    return null;
  }

  /**
   * The per-key entry {@link setMany} refuses a user-scoped key with when the
   * caller names no user. `invalid_value` is ADR-0114's declared slot for
   * "rejected for a reason no other member names" (the closed catalog has no
   * member for a missing owner, and a service does not invent one); the
   * constraint carries the declared scope, spelled as the specifier property
   * it comes from.
   */
  private ownerlessUserKeyError(reg: RegisteredManifest, key: string): FieldError {
    const spec = ((reg.manifest.specifiers ?? []) as Array<Record<string, unknown>>)
      .find((s) => s.key === key);
    const label = typeof spec?.label === 'string' ? spec.label : key;
    return {
      field: key,
      code: 'invalid_value',
      message:
        `${label} is a per-user setting, and this write names no user to store it for. ` +
        'Pass the user id of the person the value belongs to (`SettingsContext.userId`); ' +
        "a value meant for everyone belongs on a key declared at scope 'tenant' or 'global'.",
      label,
      constraint: { scope: 'user' },
    };
  }

  /**
   * The per-key entry {@link setMany} refuses a `tenant`-scoped key with when
   * no organization owns the write — the caller names none under a walled
   * posture, or where ADR-0131 D9 derives none. Same vocabulary as
   * {@link ownerlessUserKeyError}, for the same reason one level up: a
   * `tenant` row is one row per organization, and a row naming none belongs to
   * no organization's settings — no reach reads it (ADR-0131 D8).
   */
  private organizationlessTenantKeyError(reg: RegisteredManifest, key: string): FieldError {
    const spec = ((reg.manifest.specifiers ?? []) as Array<Record<string, unknown>>)
      .find((s) => s.key === key);
    const label = typeof spec?.label === 'string' ? spec.label : key;
    return {
      field: key,
      code: 'invalid_value',
      message:
        `${label} is a per-organization setting, and this write names no organization to store ` +
        'it for. Make the write from inside the organization it belongs to (the caller\'s active ' +
        "organization, `SettingsContext.tenantId`); a value meant for every organization belongs " +
        "on a key declared at scope 'global'.",
      label,
      constraint: { scope: 'tenant' },
    };
  }

  /**
   * Persist a single key. Throws SettingsLockedError when an env override in
   * force pins the key, unless `value` is a clear (`null` / `undefined`), which
   * clears the stored value beneath the pin and leaves the env value in force
   * (see {@link setMany}).
   */
  async set(
    namespace: string,
    key: string,
    value: unknown,
    ctx: SettingsContext = {},
  ): Promise<ResolvedSettingValue> {
    return (await this.setMany(namespace, { [key]: value }, ctx))[key];
  }

  /**
   * Persist multiple keys atomically (best-effort).
   *
   * A key declared `scope: 'user'` is written for one user, the caller
   * ({@link callerUserIdOf}). A batch that writes one with no user id is
   * refused WHOLE, before any write, with a {@link SettingsValidationError}
   * naming each such key (`invalid_value`, `constraint: { scope: 'user' }`):
   * the row it would store names no owner, and the user rung answers only its
   * owner, so no reader would ever see it while the write reported success.
   *
   * A key an env override in force pins refuses every write with
   * {@link SettingsLockedError} (`locked-by-env`, ADR-0007 D6) but a clear
   * (`null` / `undefined`): a clear nulls the row stored beneath the pin, so
   * the key falls back to its default once the override is removed, and
   * changes nothing in force — the answer still reads the env value with
   * `locked: true`. It is judged by the row locks and the write predicates
   * like any other clear.
   *
   * On a cloud-managed process (`OS_CLOUD_MANAGED=1`), a batch that names a
   * key the hosting platform manages (any `storage` key, a hidden `ai` key) is
   * refused WHOLE, first, for every caller, the trusted in-process one
   * included, with a `SettingsCloudManagedError` (`details.managedBy:
   * 'platform'`); a clear is refused too. Nothing is stored and no history row
   * or change event is written (see `cloud-managed-settings.ts`).
   *
   * The batch's change events go out once every row of it is written: one
   * per key, in patch order, to this replica's subscribers and to its peers.
   * A subscriber that re-reads the namespace in its handler reads the whole
   * batch, never part of it. When a row fails part-way, the rows written
   * before it are announced all the same, and then the error is thrown.
   *
   * `display` picks the language of a write predicate's refusal and hands it
   * the request the write arrived on, and nothing else (see
   * {@link refuseByWritePredicates}).
   */
  async setMany(
    namespace: string,
    patch: Record<string, unknown>,
    ctx: SettingsContext = {},
    display: SettingsWriteOptions = {},
  ): Promise<Record<string, ResolvedSettingValue>> {
    // A cloud-managed process refuses a write that names a key the hosting
    // platform manages, for EVERY caller — the trusted in-process one
    // included, not only the HTTP route — first, before any row, ledger row
    // or change event exists. This is the write entry every stored settings
    // value passes, so no new history row can name such a key on a hosted
    // process. The census and the reason are in `cloud-managed-settings.ts`.
    assertWriteServed(namespace, Object.keys(patch));
    // Writes are not open yet: refuse. See `assertEngineBound`.
    this.assertEngineBound(namespace, Object.keys(patch));
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    // [Finding-1] Writing requires the manifest's write capability for an
    // enforced (HTTP) caller. Checked BEFORE any lock/validation work so an
    // unauthorized write is rejected outright (this is the gate that was
    // missing — the write path previously trusted a spoofable header identity).
    this.assertPermitted(reg.manifest, 'write', ctx);

    // Pre-flight: reject the whole batch if any key is locked or unknown, is
    // user-scoped while the caller names no user, or is tenant-scoped while no
    // organization owns the write (both collected, refused below).
    const callerUserId = callerUserIdOf(ctx);
    // The reach every load below reads with, and the organization every row
    // below the global rung is stored for — resolved once for the batch, and
    // only when a key below the global rung asks for it: a `global` key has no
    // upper rung to be locked by and no organization to be stored for.
    let reach: OrganizationReach | undefined;
    const ownerless: FieldError[] = [];
    // Whether this caller may write through a lock at its own rung — judged
    // once for the batch, from the context alone (see `writesAsPlatform`).
    const platformRung = SettingsService.writesAsPlatform(ctx);
    for (const key of Object.keys(patch)) {
      if (!reg.scopes.has(key)) throw new UnknownKeyError(namespace, key);
      // An env override pins the key against writes — but only one that is IN
      // FORCE (#5204). This used to trigger on the mere PRESENCE of the
      // variable, which after the read-side gate would have produced a key
      // configurable by nothing at all: the env value rejected and ignored, the
      // UI refused with `SETTINGS_LOCKED`, and `get()` reporting `locked: false`
      // to a settings page that would then fail its own save. See
      // `effectiveEnvOverride`.
      //
      // [#30385] A CLEAR goes through the pin (ADR-0007 D6 keeps refusing every
      // other write): `null` / `undefined`, the spelling every clear in this
      // service uses, never a value such as `''` that a key would store. The
      // pin decides what is in force, and a clear changes nothing there — the
      // env value still wins, and the answer still reads `locked: true` from
      // `env`. What it does change is the stored value the key falls back to
      // once the override is removed, and that value is otherwise reachable by
      // nothing: the override hides it from every read and refuses every
      // write, so an operator who pinned a key to recover from a bad stored
      // value (`OS_AUTH_ALLOWED_IP_RANGES=` for an allow-list that locks them
      // out) gets the same bad value back the moment the pin is lifted. The
      // clear then meets every judgment a clear meets without a pin — the
      // Phase 2 row locks and the platform-rung rule below, the write
      // predicates — so no lock a row carries is bypassed.
      const clears = patch[key] === null || typeof patch[key] === 'undefined';
      if (!clears && this.effectiveEnvOverride(reg, namespace, key)) {
        throw new SettingsLockedError(namespace, key);
      }

      // Phase 2 lock — see `lockThatRefuses`: a locked row at an upper rung
      // refuses every write below it, and a locked row at the write's OWN rung
      // refuses every writer but the platform rung.
      const scope = reg.scopes.get(key)!;
      if (scope === 'global') {
        // The global rung's row is the only one a global key's cascade reads,
        // and only its own lock can bind the write. The platform rung writes
        // through it, so for that caller there is nothing to read.
        if (platformRung) continue;
        const rows = await this.loadRows(namespace, null, UNOWNED);
        const own = this.lockThatRefuses(
          [rows.find((r) => r.key === key && r.scope === 'global')],
          scope,
          platformRung,
        );
        if (own) throw new SettingsLockedError(namespace, key, `locked-by-${own.scope}`);
        continue;
      }
      if (scope === 'user' && callerUserId === null) {
        ownerless.push(this.ownerlessUserKeyError(reg, key));
        continue;
      }
      reach ??= await this.organizationReachOf(ctx);
      // A caller with no organization to name — behind a wall, or where D9
      // derives none — is `unowned` (see `organizationReachOf`), so `reach`
      // already carries the posture answer: no second read of it per key.
      if (scope === 'tenant' && reach.kind === 'unowned') {
        ownerless.push(this.organizationlessTenantKeyError(reg, key));
        continue;
      }
      const rows = await this.loadRows(namespace, scope === 'user' ? callerUserId : null, reach);
      // The rungs THIS caller's cascade reads lock state from — the global row
      // and the tenant row it prefers — so another organization's lock locks
      // nothing here, and the row that answers the read is the row whose lock
      // counts.
      const lock = this.lockThatRefuses(
        [
          rows.find((r) => r.key === key && r.scope === 'global'),
          this.preferredRow(rows.filter((r) => r.key === key && r.scope === 'tenant'), reach),
        ],
        scope,
        platformRung,
      );
      if (lock) {
        throw new SettingsLockedError(namespace, key, `locked-by-${lock.scope}`);
      }
    }
    if (ownerless.length > 0) {
      throw new SettingsValidationError(namespace, ownerless);
    }

    // Reject writes that would leave the namespace in a known-broken
    // state (visible required field empty / pattern mismatch). See
    // validatePatch for the exact semantics.
    await this.validatePatch(namespace, patch, ctx);

    // The keys' write predicates (ADR-0144 D4): rules over engine state that
    // may refuse a change the declarations above accept. After them, so a
    // malformed value is told about its own fault first; before the crypto
    // pass and every write, so a refused batch writes nothing.
    await this.refuseByWritePredicates(reg, namespace, patch, ctx, reach, display);

    // #8026 — a declared-encrypted key with nothing able to encrypt it fails
    // the WHOLE batch, here, rather than part-way down the write loop below.
    // The persist site enforces the same rule (that is the load-bearing half);
    // this pass is what keeps a refused batch from leaving the namespace
    // half-written.
    //
    // Ordered AFTER `validatePatch` deliberately. Both refuse the whole batch,
    // but they address different people: a validation error names something the
    // CALLER can fix in the form they are looking at, while this one names a
    // deployment the caller cannot reconfigure. Checked first, it would mask
    // every field-level diagnostic on a namespace that happens to carry a
    // secret. Clearing a key (null/undefined) is exempt throughout: there is no
    // plaintext to protect, and an operator must always be able to REMOVE a
    // value on a deployment that cannot store one.
    for (const [key, submitted] of Object.entries(patch)) {
      if (submitted === null || typeof submitted === 'undefined') continue;
      if (!reg.encryptedKeys.has(key)) continue;
      this.assertEncryptionAvailable(namespace, key);
    }

    // The batch is announced once it is written, never row by row. A
    // subscriber re-reads the namespace on each event (plugin-auth rebuilds
    // its whole audience from it), so an event fired between two rows of one
    // batch let it run a state nobody wrote: `audience_posture: 'open'`
    // applied with the permission set the batch was about to replace, kept
    // until a later pass landed. Each row's change is collected here and the
    // collected events go out below, one per key in patch order, the same
    // shape as before, to the local subscribers and to peer replicas alike.
    // In a `finally`: a row that fails part-way leaves the rows before it
    // written, and those are announced all the same, so no subscriber keeps
    // reading a value the store no longer holds. Neither announcement can
    // throw over the write's own error (`emitChange` swallows a listener's,
    // `publishSettingsChange` is fire-and-forget).
    const changes: SettingsChangeEvent[] = [];
    try {
      for (const [key, rawValue] of Object.entries(patch)) {
        const scope = reg.scopes.get(key)!;
        // global rows are deployment-wide and land in `sys_platform_setting`,
        // which has no organization and no user column (ADR-0131 D7, see
        // `rowIdentity`); user rows pin to the caller's user id, which the
        // pre-flight above guarantees is present. Tenant and user rows both
        // carry the organization the reach owns, HERE — the caller's, or the one
        // D9 derives for a caller that names none: this write runs under the
        // service's system context, which names no organization, so the row's
        // identity probe (`upsertRow`) must name the organization the row lands
        // in, or a second write misses the first and inserts beside it. Only a
        // composition with no organization object stores a row with none.
        const userId = scope === 'user' ? callerUserId : null;
        const organizationId = scope !== 'global' && reach ? organizationReachRowOwner(reach) ?? null : null;
        const isEncrypted = reg.encryptedKeys.has(key);
        const isNull = rawValue === null || typeof rawValue === 'undefined';

        let storedValue: unknown | null = null;
        let storedEnc: string | null = null;
        // The fingerprint both ledgers record. `null` only for a secret no
        // keyed digest could be computed for — see `secretAuditDigest`.
        let digest: string | null = null;

        if (!isNull) {
          if (isEncrypted) {
            const plain = typeof rawValue === 'string' ? rawValue : JSON.stringify(rawValue);
            // Phase 3 split: when a sys_secret store + ICryptoProvider are
            // wired, persist the ciphertext in sys_secret and keep the
            // handle id in sys_setting.value_enc. Otherwise fall back to
            // the legacy inline crypto adapter path for back-compat.
            if (this.cryptoProvider && this.secretStore) {
              // ADR-0128 D1: the settings producer's own scope.
              const handle = await this.cryptoProvider.encrypt(plain, {
                scope: 'settings',
                namespace,
                key,
                tenantId: ctx.tenantId,
              });
              await this.secretStore.insert({
                id: handle.id,
                namespace,
                key,
                kms_key_id: handle.kmsKeyId,
                alg: handle.alg,
                version: handle.version,
                ciphertext: handle.ciphertext,
                // [ADR-0131 D7] No organization: `sys_secret` is deployment-level
                // (`systemFields.tenant: false`); the owning `sys_setting` row
                // carries the organization, and the cipher is read by its id.
              });
              storedEnc = handle.id;
              digest = await this.secretAuditDigest(namespace, key, plain);
            } else {
              // #8026 — the legacy inline-adapter path persists only through an
              // adapter that declares real confidentiality. The base64 default
              // is refused here rather than silently writing a reversible
              // `value_enc` that reads as protected. Kept AT the write (not only
              // in the pre-flight above) so no future caller can reach this
              // branch and fall open.
              this.assertEncryptionAvailable(namespace, key);
              storedEnc = await this.crypto.encrypt(plain, { namespace, key });
              // Not `this.crypto.digest` — an adapter's digest is not keyed by
              // contract, and a secret is never fingerprinted with an unkeyed one.
              digest = await this.secretAuditDigest(namespace, key, plain);
            }
          } else {
            storedValue = rawValue;
            // The declared SHA-256 (#26465), not the adapter's digest.
            digest = settingAuditDigest(stableStringify(rawValue));
          }
        }

        // Hoisted so the reap below can re-read the SAME row this write targeted
        // (#8262) — the composite key is what makes the verification meaningful.
        const rowForKey: SettingsRow = {
          namespace,
          key,
          scope,
          user_id: userId,
          organization_id: organizationId,
          value: storedValue,
          value_enc: storedEnc,
          encrypted: isEncrypted,
          updated_at: new Date().toISOString(),
          updated_by: ctx.userId ?? null,
        };
        const { previousEnc, previous, rowId } = await this.upsertRow(rowForKey);

        // The audit's `old_hash`, taken HERE: after the upsert's probe named the
        // previous row, and before the reap below destroys the ciphertext a
        // secret's previous handle points at (#26534). Only an audited write
        // pays for it, and only a secret overwrite pays a read and a decrypt.
        // [#30923] Both ledgers read it: the `config_change` row's before half
        // carries the same fingerprint (see `auditPrevious`).
        const oldHash = !this.auditWriter && !this.audit
          ? null
          : isEncrypted
            ? await this.previousSecretAuditDigest(namespace, key, previous)
            : SettingsService.previousAuditDigest(previous);

        // Destroy the ciphertext the row USED to name (#8030) — but only once a
        // re-read confirms the row really stopped naming it (#8262); "a new
        // ciphertext was written" is not evidence that the repoint landed.
        // Ordered after the repoint on purpose, and never allowed to fail the
        // write — a guarantee that now covers the verification read as well as
        // the delete; see `reapRotatedSecret`. Not gated on `isEncrypted`: a key
        // that STOPS being encrypted (a manifest edit) orphans its handle in
        // exactly the same way, and the helper is self-guarding.
        await this.reapRotatedSecret(rowForKey, previousEnc, storedEnc);

        if (this.audit) {
          try {
            await this.audit.record({
              namespace,
              key,
              scope,
              userId: ctx.userId,
              // [#8145] The ledger row's tenant context. Its absence is what makes
              // an audit row invisible to RLS readers — see `SettingsAuditSink`.
              tenantId: ctx.tenantId,
              action: isNull ? 'reset' : 'set',
              valueDigest: isEncrypted ? SettingsService.maskedSecretDigest(digest) : digest ?? '',
              // [#30923] The after half, readable — never for a secret-valued
              // key (`auditReadable`), and never on a reset, which stores nothing.
              ...(!isNull && SettingsService.auditReadable(isEncrypted, null) ? { value: rawValue } : {}),
              // [#30923] The before half: what the same stored row held.
              previous: SettingsService.auditPrevious(previous, isEncrypted, oldHash),
              encrypted: isEncrypted,
              requestId: ctx.requestId,
              // The stored settings row this write landed on, so the ledger row
              // names it as its record (see `upsertRow`).
              recordId: rowId,
            });
          } catch {
            // [#8145] Never fail a write because a ledger is unhappy — the same
            // rule `auditWriter` below has always had, now applied to both sinks.
            // Load-bearing rather than defensive: this sink writes `sys_audit_log`,
            // owned by the OPTIONAL plugin-audit, so on a deployment without that
            // plugin the insert throws on every single settings write. The sink
            // the plugin supplies swallows and reports on its own; this guard is
            // what protects a HOST-supplied sink from taking down the write path.
          }
        }

        if (this.auditWriter) {
          try {
            await this.auditWriter.write({
              namespace,
              key,
              scope,
              action: isNull ? 'reset' : 'set',
              source: 'api',
              actorId: ctx.userId,
              // [ADR-0131 D3/D9] The organization whose value changed — the same
              // owner the settings row carries; none for a global value.
              ...(organizationId ? { organizationId } : {}),
              // #26465 / #26534: the previous value's digest, off the row the
              // upsert already read — keyed for a secret, see `oldHash` above.
              oldHash,
              newHash: isNull ? null : digest,
              encrypted: isEncrypted,
              requestId: ctx.requestId,
            });
          } catch {
            // never fail a write because the audit table is unhappy.
          }
        }

        const change: SettingsChangeEvent = {
          namespace,
          key,
          scope,
          action: isNull ? 'reset' : 'set',
          at: new Date().toISOString(),
        };
        changes.push(change);
      }
    } finally {
      for (const change of changes) {
        this.emitChange(change);
        this.publishSettingsChange(change);
      }
    }

    // Re-resolve so callers see the post-write effective values.
    const out: Record<string, ResolvedSettingValue> = {};
    for (const key of Object.keys(patch)) {
      out[key] = await this.get(namespace, key, ctx);
    }
    return out;
  }

  /**
   * Ask each patched key's {@link SettingsWritePredicate}, when the patch
   * changes the key, and refuse the whole batch with every refusal at once.
   * Each is handed the whole patch as `batch`, so a rule over several keys
   * judges the state after the write rather than one key against the rest
   * as they stand.
   *
   * "Changes" compares the submitted value (`null` / `undefined` read as a
   * clear) with the value the caller's cascade resolves today, so re-saving
   * the value in force — the console posts a form's dirty keys, and a form
   * can post back what it read — is never refused.
   */
  private async refuseByWritePredicates(
    reg: RegisteredManifest,
    namespace: string,
    patch: Record<string, unknown>,
    ctx: SettingsContext,
    reach: OrganizationReach | undefined,
    display: SettingsWriteOptions,
  ): Promise<void> {
    const byKey = this.writePredicates.get(namespace);
    if (!byKey) return;
    // The whole write, so a rule over several keys judges the state after it.
    const batch: Readonly<Record<string, unknown>> = Object.freeze(
      Object.fromEntries(Object.entries(patch).map(([key, submitted]) => [key, submitted ?? null])),
    );
    const refusals: FieldError[] = [];
    for (const [key, submitted] of Object.entries(patch)) {
      const registered = byKey.get(key);
      if (!registered) continue;
      const { predicate } = registered;
      const next = submitted ?? null;
      const current = (await this.get(namespace, key, ctx)).value ?? null;
      if (stableStringify(next) === stableStringify(current)) continue;
      const scope = reg.scopes.get(key)!;
      const organizationId = scope === 'global' || !reach ? undefined : organizationReachRowOwner(reach) ?? null;
      const refusal = await predicate({
        namespace,
        key,
        next,
        current,
        organizationId,
        ctx,
        locale: display.locale,
        // The whole write as built once above, never narrowed: `transport`
        // is narrowed to what this predicate declared, `batch` is the write.
        batch,
        ...(display.transport ? { transport: narrowTransport(display.transport, registered.requestHeaders) } : {}),
      });
      if (!refusal) continue;
      const spec = ((reg.manifest.specifiers ?? []) as Array<Record<string, unknown>>)
        .find((s) => s.key === key);
      const label = typeof spec?.label === 'string' ? spec.label : key;
      refusals.push({
        field: key,
        // ADR-0114's slot for "rejected for a reason no other member names":
        // the value is well-formed; the system's state refuses the change.
        code: 'invalid_value',
        message: refusal.message,
        label,
        ...(refusal.constraint ? { constraint: refusal.constraint } : {}),
      });
    }
    if (refusals.length > 0) throw new SettingsValidationError(namespace, refusals);
  }

  /**
   * Save-time validation for `setMany`, fulfilling the spec promise that
   * `required` is enforced server-side and hidden specifiers are not
   * validated. Semantics, tuned to reject broken configs without
   * breaking unrelated single-key writes:
   *
   * - The post-write value map is computed (current values overlaid
   *   with the patch; `null` patch entries fall back to the default).
   * - A specifier is checked only when the patch TOUCHES it — its own
   *   key is in the patch, or a key its `visible` expression references
   *   is (switching provider must validate that provider's fields).
   * - `required` + visible + empty → rejected.
   * - `pattern` (text fields) + non-empty value that mismatches → rejected.
   * - `options` (`select`/`radio`/`multiselect`) + non-empty value outside
   *   the declared table → rejected (`invalid_option`) — unless the specifier
   *   declares a `valueDomain`, which moves the boundary (next bullet).
   * - `valueDomain` (#5712) + a value that is not a member of the declared
   *   standard → rejected (`value_domain`). Unlike every other family here, a
   *   blank STRING (`""`, whitespace) is judged too and refused: it is no
   *   member, and stored it would read as the effective value while the
   *   runtime reads it as unset. `null` stays the clear. The domain REPLACES the
   *   option table as the membership boundary: `options` degrades to a UI
   *   convenience list, so a value outside `options` but inside the domain is
   *   accepted. Judged AFTER `pattern` — shape and membership narrow
   *   independently and a value must satisfy both, but the shape breach is the
   *   coarser, more actionable fact (same one-error-per-key ordering argument
   *   as window-before-grid).
   * - `min` / `max` / `minLength` / `maxLength` + non-empty value outside the
   *   declared window → rejected (`min_value` / `max_value` / `min_length` /
   *   `max_length`, #5932).
   * - `step` + non-empty numeric value that misses the declared grid
   *   (`min + k * step`, or `k * step` where no `min` is declared) → rejected
   *   (`invalid_value`, #6199).
   * - The format the specifier TYPE declares (`email` / `url` / `phone` /
   *   `color`, ADR-0007; #24882) + non-empty string value that misses it →
   *   rejected (`invalid_email` / `invalid_url` / `invalid_phone` /
   *   `invalid_format`, the code the verdict carries — see
   *   {@link firstFormatMiss}). Judged after every other family, so a value
   *   that also breaks one of those is refused for that one.
   * - All-null patches (namespace reset) skip validation rather than block the
   *   write.
   * - A `visible` predicate `evaluateVisibility` cannot parse → the write is
   *   REFUSED (`invalid_value`, #7169). See §Unparseable `visible` below for
   *   why this one is not lenient like its neighbours, and why it carries no
   *   TOUCH gate.
   *
   * The TOUCH gate is what keeps the options check from being a regression
   * for existing workspaces: a value that pre-dates a manifest's current
   * option table (a `mail.provider` of `sendgrid`, retired in #5094) only
   * fails the patch that writes that key. A patch changing `from_name`
   * alone is not rejected because a stale `provider` sits in the store —
   * otherwise every workspace carrying historical drift would be locked out
   * of its own settings page, unable to edit anything, which is worse than
   * the gap this closes. The value-window check (#5932) inherits that gate
   * for the same reason and one more: bounds get TIGHTENED over a product's
   * life (a `password_min_length` floor raised from 6 to 8), and a workspace
   * sitting below the new floor must still be able to edit its unrelated
   * settings — it is told about the key only when it writes that key. The
   * format check (#24882) inherits it for the first reason: a value stored
   * before that check existed is refused only by a patch that touches its key.
   *
   * At most one `FieldError` per offending key: every branch above `continue`s
   * once it has spoken, so a client is handed the first constraint the value
   * broke rather than a pile it must rank itself.
   *
   * ## Unparseable `visible` — the one branch that fails CLOSED (#7169)
   *
   * Maintainer ruling, 2026-08-10: *"save-time validation must refuse a
   * `visible` predicate the actual evaluator cannot parse — a silent skip of
   * the `required` gate is the worst failure class this repo names."*
   *
   * Until then this branch read `catch { continue; // stay lenient }`, and the
   * `continue` skipped the **whole specifier**. That is the asymmetry that
   * justifies breaking ranks with the lenient neighbours listed above: an
   * uncompilable `pattern` or a missing `options` table disables ONE check on
   * ONE key, and the rest of the specifier is still judged. `visible` is the
   * gate every other check hangs off, so an unparseable one switches off
   * `required`, `options`, `pattern`, `valueDomain` and the value window at
   * once — invisibly, with no diagnostic anywhere, for as long as the manifest
   * stands.
   *
   * **No TOUCH gate here, deliberately.** The gate above exists for stored
   * VALUES that pre-date a manifest's current constraints — data a workspace
   * cannot fix from a settings page it would be locked out of. This is not a
   * value fault: the defect is in the MANIFEST, it is the same for every
   * workspace running that code, and the fix is a one-line edit by whoever
   * ships the manifest. Gating it on touch would hide it again in exactly the
   * shape #7169 measured — the console posts only its dirty keys, so a
   * half-filled form never touches the empty `required` field whose predicate
   * is broken, and the refusal would never fire on the incident it exists for.
   * Resets still work: an all-null patch returns before this loop, so a
   * namespace whose manifest is broken can always be cleared.
   *
   * The predicate source travels in `constraint.visible` and is NOT redacted
   * for `encrypted` keys, unlike the value-bearing branches below: a `visible`
   * expression is manifest content that `GET /api/settings/:ns` already serves
   * to the console in full. It is the author's own text, never a stored secret.
   */
  private async validatePatch(
    namespace: string,
    patch: Record<string, unknown>,
    ctx: SettingsContext,
  ): Promise<void> {
    const reg = this.registry.get(namespace);
    if (!reg) return;
    const entries = Object.entries(patch);
    if (entries.length === 0) return;
    // An all-null patch is a reset — clearing values is never blocked.
    if (entries.every(([, v]) => v === null || typeof v === 'undefined')) return;

    // Post-write value map: resolved values overlaid with the patch.
    const data: Record<string, unknown> = {};
    for (const [key] of reg.scopes) {
      data[key] = (await this.get(namespace, key, ctx)).value;
    }
    for (const [key, value] of entries) {
      data[key] = value === null || typeof value === 'undefined'
        ? this.defaultOf(reg, key) ?? null
        : value;
    }

    const patchKeys = new Set(Object.keys(patch));
    // One `FieldError` per offending key (ADR-0114). The constraint kind is
    // known HERE and nowhere later — the route that serves this used to receive
    // a `key → message` map and could only re-emit the prose — so the code is
    // stamped at the point the check fails rather than inferred from the text.
    const errors: FieldError[] = [];

    for (const spec of (reg.manifest.specifiers ?? []) as Array<Record<string, unknown>>) {
      const key = spec.key as string | undefined;
      const type = String(spec.type ?? '');
      if (!key || LAYOUT_ONLY_TYPES.has(type)) continue;

      const label = typeof spec.label === 'string' ? spec.label : key;

      let visible = true;
      let deps: string[] = [];
      if (typeof spec.visible !== 'undefined') {
        try {
          visible = evaluateVisibility(spec.visible, data);
          deps = referencedKeys(spec.visible);
        } catch (err) {
          // Fail CLOSED (#7169) — see §Unparseable `visible` in the doc comment
          // above for the ruling, the asymmetry with the lenient branches, and
          // why there is no TOUCH gate on this one.
          const source = visibilitySource(spec.visible) ?? String(spec.visible);
          const detail = err instanceof VisibilityParseError
            ? err.detail
            : err instanceof Error ? err.message : String(err);
          errors.push({
            field: key,
            // `invalid_value` is ADR-0114's declared slot for "rejected for a
            // reason no other member names" — the same reading #5712 and #6199
            // took. Nothing in the closed catalog names a manifest-side
            // declaration fault, and inventing a member for one service's
            // manifest format is precisely the friction that catalog is for.
            code: 'invalid_value',
            message:
              `${label} declares a visibility predicate this service cannot evaluate: ${detail}. ` +
              `The write is refused rather than accepted with this field's declared constraints ` +
              `silently unenforced — fix the manifest's \`visible\` expression.`,
            label,
            // The predicate as a discrete value, so a client can name WHICH
            // expression refused without parsing the sentence (`FieldError.
            // constraint`, ADR-0114). Spelled `visible` — the manifest property
            // it comes from — like every other constraint key here.
            constraint: { visible: source },
          });
          continue;
        }
      }
      if (!visible) continue;
      if (!patchKeys.has(key) && !deps.some((d) => patchKeys.has(d))) continue;

      const value = data[key];
      const empty =
        value === null || typeof value === 'undefined' ||
        (typeof value === 'string' && value.trim() === '');

      const setting = reg.app?.byKey.get(key);
      if (setting && !empty && !isOfAppSettingType(setting, value)) {
        errors.push({
          field: key,
          code: 'invalid_type',
          message: `${label} must be ${setting.type === 'toggle' ? 'on or off' : 'a number'}.`,
          label,
        });
        continue;
      }

      if (spec.required === true && empty) {
        errors.push({
          field: key,
          code: 'required',
          message: `${label} is required for this configuration.`,
          label,
        });
        continue;
      }

      // A declared standard value domain (#5712) moves the enforcement
      // boundary off the option table: `options` is a UI convenience list for
      // a domain-bearing specifier, so the exhaustive check below is skipped
      // and the domain's membership is judged instead (after `pattern`, in its
      // own branch). `knownValueDomain` filters to enforceable members, so a
      // misspelt domain on a hand-built manifest leaves the #5131 semantics
      // in force rather than opening an accept-everything hole.
      const domain = knownValueDomain(spec.valueDomain);

      // A `select`/`radio`/`multiselect` value must be a member of the option
      // table the manifest declares. Until this check existed the `options`
      // list was a front-end convention only — the console dropdown emitted
      // legal values, but `PUT /api/settings/:ns` accepted any string at all,
      // so a script, a migration or AI-authored bootstrap code could write
      // `provider: 'sendgrid'` into a namespace that has no such provider and
      // the write would succeed silently, leaving each consumer to improvise.
      //
      // A blank STRING is judged here as it is under a value domain below: it
      // is a value the table does not offer (unless the table offers it), and
      // left unjudged it was stored as the effective override, so
      // `audience_posture: ''` answered 200 while any other unknown value was
      // refused. The clear is `null`, which is what the console sends.
      const blankChoice = typeof value === 'string' && empty;
      if ((!empty || blankChoice) && OPTION_BEARING_TYPES.has(type) && !domain) {
        // The table a registered option source serves, else the declared one
        // (see `optionTableOf`).
        const { allowed, sourced, judge } = this.optionTableOf(namespace, key, declaredOptionValues(spec.options));
        // A manifest with no option table cannot say what is legal. The spec
        // refuses that shape at parse time, but `registerManifest` takes
        // manifests as given (no Zod pass), so skip rather than reject every
        // write to a hand-built manifest — same leniency the unparseable
        // `visible` and invalid `pattern` branches already take.
        // [#31550] That leniency is the declared table's alone: a registered
        // source that ANSWERED is the table even when it answered no options,
        // and then no value is one of them (as the map family, #31422).
        if (sourced || allowed.length > 0) {
          // Shared with the env path (#5204) — see `firstRejectedOption` for the
          // array/scalar handling and why the result is wrapped.
          const rejected = judge(value);
          if (rejected) {
            const offending = rejected.value;
            // An option value is not a secret, but `encrypted` is authorable on
            // any specifier — so never echo the rejected value for a key whose
            // contents are held encrypted, in a message that lands in logs.
            const secret = reg.encryptedKeys.has(key);
            const got = blankChoice
              ? ' Received a blank value; send null to clear the setting.'
              : secret ? '' : ` Received '${String(offending)}'.`;
            errors.push({
              field: key,
              code: 'invalid_option',
              message: allowed.length > 0
                ? `${label} must be one of: ${allowed.join(', ')}.${got}`
                : `${label} offers no value to choose from right now.${got}`,
              label,
              // The allowed set as a discrete constraint, so a client composes
              // its own sentence instead of parsing ours (`FieldError.
              // constraint`, ADR-0114). Key and comma-joined form are the ones
              // the spec's own `{ allowed: 'draft, sent' }` example documents
              // and the record validator already emits for this same code.
              constraint: { allowed: allowed.join(', ') },
              ...(secret ? {} : { value: String(offending) }),
            });
            continue;
          }
        }
      }

      // Shared with the env path (#6580) — see `firstPatternMiss` for the
      // string-shape applicability and `declaredPattern` for the
      // invalid-RegExp tolerance (unchanged: an uncompilable manifest pattern
      // never blocks writes).
      if (!empty) {
        const declared = declaredPattern(spec.pattern);
        if (declared && firstPatternMiss(declared, value)) {
          const hint = typeof spec.description === 'string' ? ` ${spec.description}` : '';
          errors.push({
            field: key,
            code: 'invalid_format',
            message: `${label} does not match the expected format.${hint}`,
            label,
            // The declared pattern, so a client can format its own message
            // rather than parsing ours (`FieldError.constraint`, ADR-0114).
            constraint: { pattern: declared.source },
          });
          continue;
        }
      }

      // A declared standard value domain is enforced at save time (#5712).
      // `pattern` has already spoken above — shape and membership narrow
      // independently and a value must satisfy both — so what arrives here is
      // shape-valid, and the question is purely whether the standard's
      // membership admits it (`Mars/Olympus` is a shape-valid time zone that
      // does not exist; `ZZ` matches `^[A-Za-z]{2}$` and is assigned to
      // nobody).
      //
      // The refusal code is `value_domain` — ADR-0114's rule is that the code
      // is the constraint's OWN name, the way `max_length` names the bound it
      // breached. Until the field-level card's spec half landed (maintainer
      // ruling 2026-09-02) no `FieldErrorCode` member named a standard-domain
      // breach, so this branch took `invalid_value`, the catalog's declared
      // slot for "rejected for a reason no other member names"; that slot was
      // right only while no member named this one, and now one does. The
      // change is wire-visible on `PUT /api/settings/:namespace` and is pinned
      // as such (`settings-routes.test.ts`, `settings-service.test.ts`).
      // `invalid_option` would still be a lie about which set was consulted:
      // the declared options are exactly the list a domain-bearing value may
      // legitimately be outside of.
      //
      // A blank STRING is judged here too, unlike every other family below:
      // `""` (or whitespace) is not a member of any declared standard, so it
      // takes the refusal a non-member takes. Left unjudged it was stored as
      // the effective override at its scope while every runtime reader of the
      // key (the localization context, for one) reads a blank zone or country
      // as unset and serves the default, so the settings read and the runtime
      // disagreed about the effective value. The clear is `null` (or an absent
      // key): the console maps an emptied box to `null`, and the env door
      // already refuses a blank `OS_*` override for such a key. `null` and
      // `undefined` stay out of this arm — `empty` without being a string.
      const blank = typeof value === 'string' && value.trim() === '';
      if (domain && (!empty || blank)) {
        const rejected = firstRejectedDomainMember(domain, value);
        if (rejected) {
          const offending = rejected.value;
          // Same redaction rule as `invalid_option`, same reason: a domain
          // member is not a secret, but `encrypted` is authorable on any
          // specifier and this message travels back through the API and into
          // logs. The catalog templates always interpolate the offending
          // value, so a secret key is rendered with the mask the REST boundary
          // already uses for a withheld value — a redacted sentence rather
          // than a truncated one.
          const secret = reg.encryptedKeys.has(key);
          errors.push({
            field: key,
            code: 'value_domain',
            // The published catalog template for this code, rendered in `en`
            // (ADR-0114) — the same catalog the record write path renders, so
            // the two doors under one ruling describe one domain in one set of
            // words. The per-domain variant spells the standard out for a
            // human; the machine-readable half is `code` + `constraint`, which
            // is what a localized client re-renders from.
            message: renderValidationMessage({
              messageKey: `value_domain_${domain}`,
              label,
              field: key,
              params: {
                valueDomain: domain,
                value: secret ? SETTINGS_SECRET_MASK : String(offending),
              },
            }),
            label,
            // The declared domain, spelled by the property it comes from
            // (`FieldError.constraint`, ADR-0114), so a client can branch on
            // WHICH membership refused without parsing the sentence.
            constraint: { valueDomain: domain },
            ...(secret ? {} : { value: String(offending) }),
          });
          continue;
        }
      }

      // A declared value window is enforced at save time (#5932). Until this
      // branch existed `min`/`max`/`minLength`/`maxLength` were, like the
      // `options` table before #5131, a front-end convention: the console
      // number input clamps to the declared bounds, so an admin going through
      // the UI could not produce a bad one — but `PUT /api/settings/:ns` is an
      // authorizable public surface, and a script, a migration or AI-authored
      // bootstrap code could write anything at all. The load-bearing case is
      // `auth.password_min_length`, which declares `min: 6` and accepted `1`
      // (and negatives): the value reaches better-auth's password policy and
      // is honoured there, so the declaration was the only thing claiming a
      // floor existed and nothing was holding it.
      //
      // `step` (#6199) is the fifth and last of the value constraints
      // `SpecifierSchema` declares, and it joins the family here rather than
      // getting a branch of its own. The reading that settles it is the
      // schema's own: `step` sits under the SAME "numeric bounds and step"
      // comment as `min`/`max`, so it is authored as a bound and a declared
      // bound binds. Read the other way — a pure `input[type=number]` arrow
      // increment — it would have to have a UI consumer to be doing anything,
      // and it has none: `step` had zero read points anywhere in this repo or
      // in `objectui` when this branch was written, which is a declaration
      // enforcing nothing rather than a declaration enforcing presentation.
      if (!empty) {
        const bounds = declaredBounds(spec);
        const breach = bounds ? firstRangeViolation(bounds, value) : null;
        if (breach) {
          // Same redaction rule as `invalid_option`, same reason: a bound is
          // not a secret, but `encrypted` is authorable on any specifier and
          // this message travels back through the API (and into logs).
          const secret = reg.encryptedKeys.has(key);
          const got = secret ? '' : ` Received '${String(value)}'.`;
          errors.push({
            field: key,
            code: breach.code,
            message: breach.kind === 'length'
              ? `${label} must be within the declared length (${breach.declared}).${got}`
              : breach.kind === 'step'
                ? `${label} must line up with the declared step (${breach.declared}).${got}`
                : `${label} must be within the declared range (${breach.declared}).${got}`,
            label,
            // The declared window as discrete values, so a client composes its
            // own sentence instead of parsing ours (`FieldError.constraint`,
            // ADR-0114) — `{ min, max }` for a numeric window, and
            // `{ minLength, maxLength, actual }` for a length one, the keys
            // the spec's own examples and the record validator already use.
            constraint: breach.constraint,
            ...(secret ? {} : { value }),
          });
          continue;
        }
      }

      // The format the specifier TYPE declares (ADR-0007; #24882), judged last
      // so every family above keeps precedence. The code is the one the
      // verdict carries (`firstFormatMiss`), the same helper the env door
      // calls. The message names what the format expects and never the value,
      // for any key, so neither `value` nor a `Received` echo is attached: the
      // caller sent the value and needs only to be told what to send instead.
      // `constraint.type` names the declaring property, so a client can tell a
      // colour's `invalid_format` from a declared pattern's (`constraint.
      // pattern`) without parsing the sentence (ADR-0114).
      if (!empty) {
        const miss = firstFormatMiss(type, value);
        if (miss) {
          errors.push({
            field: key,
            code: miss.code,
            message: `${label} must be ${miss.expected}.`,
            label,
            constraint: { type: miss.type },
          });
          continue;
        }
      }

      // A `map` (#30208): an object of keyed rows, each key admitted by the key
      // column's domain and each cell of its column's kind. Same judgement as
      // the env door ({@link mapShapeVerdict}). Not gated on `empty`: a blank
      // string is not a map; a clear (`null`) passes inside the helper. The
      // code names what failed: `invalid_type` for a value that is not a map at
      // all, `invalid_option` for a key the domain does not admit,
      // `unknown_field` for a property no column declares, `invalid_shape` for
      // an entry or a cell that is not its column's form. The sentence names
      // the entry and the form expected.
      const mapVerdict = this.mapShapeVerdict(reg, namespace, key, value);
      if (mapVerdict) {
        const { shape, miss, allowedKeys } = mapVerdict;
        errors.push({
          field: key,
          code: MAP_MISS_CODES[miss.kind],
          message: mapMissSentence(label, shape, miss, allowedKeys),
          label,
          constraint: mapMissConstraint(miss, allowedKeys),
        });
        continue;
      }

      // A `json` key persists a JSON object or array (ADR-0007; #31241), so a
      // string — the JSON *text* the console's field used to send — or any
      // other scalar is refused here rather than stored for every reader to
      // index as nothing. Not gated on `empty`: a blank string is still a
      // string where a structure is declared; only `null` (a clear) passes,
      // inside the helper. The message names what to send and never the value.
      const shapeMiss = jsonShapeMiss(type, value);
      if (shapeMiss) {
        errors.push({
          field: key,
          code: 'invalid_type',
          message: `${label} must be a JSON object or array, not ${shapeMiss.shape}. Send the parsed value, not its JSON text.`,
          label,
          constraint: { type: 'json' },
        });
        continue;
      }
    }

    if (errors.length > 0) {
      throw new SettingsValidationError(namespace, errors);
    }
  }

  /**
   * Clear every persisted row in a namespace so values fall back to
   * env/defaults. Persisted rows are nulled rather than deleted so the audit
   * trail records the reset per key.
   *
   * A key an env override in force pins is cleared too when a value is stored
   * beneath the pin, by the clear {@link setMany} lets through a pin (ADR-0007
   * D6): it changes nothing in force — the env value still answers — and the
   * key falls back to its default once the override is removed, instead of to
   * the old stored value.
   *
   * Returns the number of cleared keys, pinned ones included.
   */
  async resetNamespace(namespace: string, ctx: SettingsContext = {}): Promise<number> {
    return (await this.resetNamespaceRows(namespace, ctx)).cleared;
  }

  /**
   * {@link resetNamespace}, also answering how many of the namespace's keys an
   * env override still pins after the reset: those keep their env value, and
   * the built-in `reset` action says so.
   */
  private async resetNamespaceRows(
    namespace: string,
    ctx: SettingsContext,
  ): Promise<{ cleared: number; pinned: number }> {
    const payload = await this.getNamespace(namespace, ctx);
    const reg = this.registry.get(namespace)!;
    const patch: Record<string, null> = {};
    let pinned = 0;
    for (const [key, v] of Object.entries(payload.values)) {
      // A pinned key answers `env` and hides its stored rows, so whether a
      // value is stored beneath the pin is read from the cascade below it.
      if (v.source === 'env') pinned++;
      const stored = v.source === 'env' ? (await this.resolveStored(reg, namespace, key, ctx)).source : v.source;
      if (stored === 'global' || stored === 'tenant' || stored === 'user') {
        patch[key] = null;
      }
    }
    const keys = Object.keys(patch);
    if (keys.length > 0) await this.setMany(namespace, patch, ctx);
    return { cleared: keys.length, pinned };
  }

  /**
   * Invoke a declared action (test connection, rotate, …). `display.locale` is
   * handed to the handler so the answer it composes is written in the caller's
   * language; it authorizes nothing.
   */
  async runAction(
    namespace: string,
    actionId: string,
    payload: unknown,
    ctx: SettingsContext = {},
    display: SettingsDisplayOptions = {},
  ): Promise<SettingsActionResult> {
    const reg = this.registry.get(namespace);
    if (!reg) throw new UnknownNamespaceError(namespace);
    // [Finding-1] Settings actions (test-connection, rotate, reset, …) are
    // mutating/side-effecting operations — gate them like a write for an
    // enforced (HTTP) caller.
    this.assertPermitted(reg.manifest, 'write', ctx);
    const handler = reg.actions.get(actionId);
    if (!handler) {
      // Built-in fallback: every namespace gets a `reset` action that
      // clears persisted rows (back to env/defaults). Plugins may
      // override it via registerAction for richer behaviour (e.g. the
      // AI plugin re-runs env adapter detection after the clear).
      //
      // Both answers are written in the caller's language (`display.locale`,
      // `settingsActionCopy`), as a handler's own answer is.
      const copy = settingsActionCopy(display.locale);
      if (actionId === 'reset') {
        const { cleared, pinned } = await this.resetNamespaceRows(namespace, ctx);
        const answer = cleared > 0 ? copy.resetCleared(cleared) : copy.resetNothing;
        return {
          ok: true,
          severity: 'info',
          // A key an env override pins keeps its env value through the reset,
          // so the answer says how many still do.
          message: pinned > 0 ? answer + copy.resetStillPinned(pinned) : answer,
        };
      }
      return {
        ok: false,
        severity: 'error',
        message: copy.noHandler(actionId, namespace),
      };
    }
    const values: Record<string, unknown> = {};
    for (const [key] of reg.scopes) {
      values[key] = (await this.get(namespace, key, ctx)).value;
    }
    try {
      return await handler({
        namespace, actionId, values, payload, ctx,
        ...(display.locale !== undefined ? { locale: display.locale } : {}),
      });
    } catch (err: any) {
      return {
        ok: false,
        severity: 'error',
        message: err?.message ?? 'Action handler threw.',
      };
    }
  }

  // ---------------------------------------------------------------------
  // Persistence helpers (engine or in-memory)
  // ---------------------------------------------------------------------

  /** The namespace's rows every rung of one key's cascade can draw on. */
  private async loadRows(
    namespace: string,
    userId: string | null,
    reach: OrganizationReach,
  ): Promise<SettingsRow[]> {
    return (await this.loadRowSets(namespace, [userId], reach))[0];
  }

  /**
   * One row set per requested `userId`, each holding every rung's rows for the
   * namespace — the global rung from `sys_platform_setting`, the tenant and
   * user rungs from `sys_setting` ([ADR-0131 D7]).
   *
   * The global rung does not depend on `userId`, so on the engine path it is
   * read ONCE and shared by every set; each set then costs one `sys_setting`
   * read. That is what keeps {@link getMany}'s grouped load at one
   * `sys_setting` read per grouping argument (#10826) with the rung's own read
   * added once, rather than once per group.
   *
   * On a cloud-managed process a row of a key the hosting platform manages is
   * left out of every set ({@link rowsInForce}), so each resolution reads that
   * key as if nothing were stored. The row itself stays.
   */
  private async loadRowSets(
    namespace: string,
    userIds: ReadonlyArray<string | null>,
    reach: OrganizationReach,
  ): Promise<SettingsRow[][]> {
    if (this.engine) {
      const [globalRows, ...scopedSets] = await Promise.all([
        this.loadGlobalRows(namespace),
        ...userIds.map((userId) => this.loadScopedRows(namespace, userId, reach)),
      ]);
      return scopedSets.map((scoped) => rowsInForce(namespace, [...globalRows, ...scoped]));
    }
    // The engine branch above was not taken. When a bind is DECLARED-but-pending
    // that is the pre-bind window, and this read is about to be answered from a
    // store the deployment does not actually keep its settings in — say so
    // (#10250). Placed here rather than in `get()` because this is the exact
    // point at which persisted state would have been consulted: an in-window
    // read satisfied by an `OS_*` env override returns before ever reaching
    // `loadRows`, and that answer IS correct (env outranks every persisted
    // scope), so it must not be reported.
    this.reportPreBindRead(namespace);
    // The in-memory fallback is ONE store for every rung: rows keep their
    // `scope` tag, and there is no table split to mirror. The organization
    // reach is applied to the tenant and user rungs exactly as the engine
    // query applies it; a global row belongs to no organization.
    return userIds.map((userId) =>
      rowsInForce(namespace, this.memory.filter(
        (r) =>
          r.namespace === namespace &&
          (userId === null || r.user_id === userId || r.scope === 'tenant' || r.scope === 'global') &&
          (r.scope === 'global' || SettingsService.withinReach(r, reach)),
      )),
    );
  }

  /**
   * Whether a `tenant` / `user` row is one the reach may draw on — the one
   * predicate the engine query, the in-memory filter and the rung's pick share.
   */
  private static withinReach(row: SettingsRow, reach: OrganizationReach): boolean {
    return organizationReachAdmits(reach, row.organization_id);
  }

  /**
   * [ADR-0131 D7] The global rung: the namespace's `sys_platform_setting` rows,
   * tagged `scope: 'global'` for the cascade walk. The object has no `scope`,
   * no `user_id` and no organization column — one row per `(namespace, key)`
   * for the deployment — so the read is `namespace` alone and needs no
   * tenant-audit bypass. The explicit system opt-in: see SETTINGS_SYSTEM_CONTEXT.
   */
  private async loadGlobalRows(namespace: string): Promise<SettingsRow[]> {
    const ofBoot = await this.rowsOfBoot('global', PLATFORM_SETTING_OBJECT, { context: SETTINGS_SYSTEM_CONTEXT });
    if (ofBoot) return ofBoot.filter((r) => r.namespace === namespace).map((r) => this.toSettingsRow(r, 'global'));
    const rows = await this.engine!.find(PLATFORM_SETTING_OBJECT, {
      where: { namespace },
      context: SETTINGS_SYSTEM_CONTEXT,
    });
    return rows.map((r) => this.toSettingsRow(r, 'global'));
  }

  /**
   * The tenant and user rungs: the namespace's `sys_setting` rows.
   *
   * ⛔ `scope = 'global'` is excluded IN THE QUERY. The global rung's one source
   * is {@link loadGlobalRows}; a global row a pre-v18 database still holds in
   * `sys_setting` must not answer as a second one — the v18 upgrade ceremony
   * moves it (ADR-0131 D14), and until then it is simply not a rung.
   */
  private async loadScopedRows(
    namespace: string,
    userId: string | null,
    reach: OrganizationReach,
  ): Promise<SettingsRow[]> {
    // No organization to name: no tenant or user rung, so nothing to read.
    const organization_id = organizationReachRowOwner(reach);
    if (organization_id === undefined) return [];
    const ofBoot = await this.rowsOfBoot(`organization:${JSON.stringify(organization_id)}`, this.objectName, {
      where: { organization_id, scope: { $in: ['tenant', 'user'] } },
      bypassTenantAudit: true,
      context: SETTINGS_SYSTEM_CONTEXT,
    });
    if (ofBoot) {
      return ofBoot
        .filter((r) => r.namespace === namespace && (userId === null || r.user_id === userId || r.scope === 'tenant'))
        .map((r) => this.toSettingsRow(r, r.scope as SpecifierScope));
    }
    // A user-keyed load must still see the tenant rows (user_id NULL):
    // resolveKey's user→tenant→global cascade and the Phase-2 upper-scope lock
    // check both search THIS one result set, so a bare user_id equality starves
    // them of every upper-scope row on engine-bound deployments while the
    // in-memory branch includes them (#11228). The global rung is not in this
    // table any more; `loadRowSets` adds it.
    const rungs: Array<Record<string, unknown>> = userId !== null
      ? [{ user_id: userId }, { scope: 'tenant' }]
      : [{ scope: 'tenant' }, { scope: 'user' }];
    // The organization filter, explicit in the query itself. NOTHING else
    // scopes this read: it runs under SETTINGS_SYSTEM_CONTEXT, which carries no
    // organization, so neither the driver's tenant scope nor the security
    // layer's organization wall applies to it — every organization's row came
    // back, and the cascade answered with whichever it met first. Each rung is
    // crossed with the ONE organization the reach owns (`OrganizationReach`) —
    // none at all only in a composition with no organization object, whose
    // rows carry none (ADR-0131's D9 note).
    const where: Record<string, unknown> = {
      namespace,
      $or: rungs.map((rung) => ({ ...rung, organization_id })),
    };
    // Bypass the tenant-scoping audit warning so loads work uniformly across
    // the tenant and user rungs without log noise; the organization scope is
    // the `where` above. The explicit system opt-in: see SETTINGS_SYSTEM_CONTEXT.
    const rows = await this.engine!.find(this.objectName, {
      where,
      bypassTenantAudit: true,
      context: SETTINGS_SYSTEM_CONTEXT,
    } as any);
    return rows.map((r) => this.toSettingsRow(r, r.scope as SpecifierScope));
  }

  /**
   * [#46671] The rows of every namespace at once, while a boot keeps them: a
   * boot reads some ten namespaces one after another, and each was a round trip
   * a hosted environment's visitor waited for. `undefined` outside a boot, and
   * for a store that holds more rows than one read should carry, whose
   * namespaces are read one by one as they always were.
   */
  private async rowsOfBoot(key: string, object: string, query: Parameters<SettingsEngine['find']>[1]): Promise<any[] | undefined> {
    if (!this.bootRows?.on()) return undefined;
    const rows = await this.bootRows.read(key, async () => {
      const found = await this.engine!.find(object, { ...query, limit: BOOT_ROWS_MAX + 1 });
      return found.length > BOOT_ROWS_MAX ? null : found;
    });
    return rows ?? undefined;
  }

  /** A stored row in the cascade's shape, on the rung its store says it is. */
  private toSettingsRow(r: any, scope: SpecifierScope): SettingsRow {
    return {
      namespace: r.namespace,
      key: r.key,
      scope,
      user_id: scope === 'global' ? null : r.user_id ?? null,
      organization_id: scope === 'global' ? null : r.organization_id ?? null,
      value: r.value ?? null,
      value_enc: r.value_enc ?? null,
      encrypted: Boolean(r.encrypted),
      locked: Boolean(r.locked),
      locked_reason: r.locked_reason ?? null,
      updated_at: r.updated_at,
      updated_by: r.updated_by ?? null,
    };
  }

  /**
   * Write one settings row, INSERT-or-UPDATE, and report the `value_enc` the
   * row held **before** the write (`null` when there was no row, or the row
   * carried no handle).
   *
   * ### Why the update is a SYSTEM write (#8030)
   *
   * `sys_setting.value_enc` and `sys_setting.updated_by` are declared
   * `readonly: true` (`packages/platform-objects/src/system/sys-setting.object.ts`;
   * the global rung's `sys_platform_setting` declares the same two the same way),
   * and the engine STRIPS author-declared read-only columns from a
   * **non-system** caller's UPDATE payload (`stripReadonlyFields`, gated on
   * `if (!opCtx.context?.isSystem)` in `packages/objectql/src/engine.ts`). On
   * THIS object the INSERT path is outside that strip — not by the 2026-07-24
   * "INSERT exempt" row (superseded by the 2026-09-03 ruling, #14147:
   * `engine.insert` runs the same strip for a non-system caller) but because
   * `sys_setting` is `sys_`-prefixed and `managedBy: 'engine-owned'`, which
   * `staticReadonlyInsertSubject` (`packages/objectql/src/validation/rule-validator.ts`)
   * leaves to the platform object's own guards while the UPDATE path applies no
   * such carve-out (#15719) — which is
   * exactly why the FIRST write of a secret landed correctly and every later
   * one silently did not: a rotation inserted a fresh `sys_secret` row, got its
   * 200 with a redacted echo and an advanced `updated_at`, and left
   * `value_enc` pointing at the ORIGINAL handle. The leaked credential an
   * admin had just "rotated" was still the one in force.
   *
   * `SettingsService` is a privileged writer: it has already run the
   * manifest's read/write capability gate (`assertPermitted`), the env-lock
   * and row-lock pre-flight, and `validatePatch` before anything
   * reaches here, and the columns in question are ones IT owns rather than
   * ones a caller forged. So the write is elevated — the same posture, and for
   * the same measured reason, as the roll-up recompute's elevation in
   * `ObjectQL.recomputeSummaries` (#7673): a platform-owned read-only column
   * whose only writer is the platform must be written as the platform.
   *
   * ⚠️ The elevation is deliberately scoped to THIS call and NOT to the field
   * declaration: `value_enc` stays `readonly: true`, so an external caller
   * reaching `sys_setting` directly still cannot repoint a secret handle. That
   * flag is a security control, and removing it is the wrong direction on this
   * defect.
   */
  /**
   * The composite key identifying ONE settings row, in the shape the engine
   * path needs — the object that stores the row's rung, the `where` that names
   * the row there, and the columns the row is written with.
   *
   * Extracted rather than repeated (#8262): `reapRotatedSecret`'s verification
   * read has to target **exactly** the row `upsertRow` just wrote. A re-read
   * aimed at a slightly different row would answer a different question while
   * looking correct — and the answer decides whether a ciphertext is deleted.
   *
   * [ADR-0131 D7] The rung picks the store. A `global` row lives in
   * `sys_platform_setting`, keyed `(namespace, key)` and written WITHOUT `scope`,
   * `user_id` or `organization_id` — that object declares none of them. A
   * `tenant` / `user` row lives in `sys_setting`, keyed by the identity that
   * object declares, `(organization_id, namespace, key, scope, user_id)`.
   *
   * The organization is IN the key, not left to the engine: this write runs
   * under SETTINGS_SYSTEM_CONTEXT, which carries none, so the existence probe
   * keyed without it found ANOTHER organization's row and the update rewrote
   * that row in place — one organization's save replacing another's value.
   * Neither carries a tenant-audit bypass: the global rung's object has no
   * tenant field to audit, and the tenant/user rungs keep the warning for a
   * write missing its tenant.
   */
  private rowIdentity(row: SettingsRow): {
    object: string;
    where: Record<string, unknown>;
    data: Record<string, unknown>;
  } {
    if (row.scope === 'global') {
      const { scope: _scope, user_id: _userId, organization_id: _organizationId, ...data } = row;
      return {
        object: PLATFORM_SETTING_OBJECT,
        where: { namespace: row.namespace, key: row.key },
        data,
      };
    }
    return {
      object: this.objectName,
      where: {
        namespace: row.namespace,
        key: row.key,
        scope: row.scope,
        user_id: row.user_id ?? null,
        organization_id: organizationOf(row),
      },
      data: { ...row, organization_id: organizationOf(row) },
    };
  }

  /** The in-memory store's index for the same composite key. */
  private memoryIndexOf(row: SettingsRow): number {
    return this.memory.findIndex(
      (r) =>
        r.namespace === row.namespace &&
        r.key === row.key &&
        r.scope === row.scope &&
        (r.user_id ?? null) === (row.user_id ?? null) &&
        (row.scope === 'global' || organizationOf(r) === organizationOf(row)),
    );
  }

  /**
   * `value_enc` as a handle-or-nothing. One normalisation for both the value
   * `upsertRow` REPORTS and the value `reapRotatedSecret` COMPARES it against
   * (#8262) — two spellings of "no handle" (`''` vs `null`) diverging across
   * those two call sites would make the comparison decide wrongly.
   */
  private static handleOf(value: unknown): string | null {
    return typeof value === 'string' && value !== '' ? value : null;
  }

  /**
   * [#30923] The ONE rule the `config_change` row's values are recorded by:
   * may this value be written READABLE?
   *
   * Never for a secret-valued key — `keyIsSecret` is `encryptedKeys`
   * membership: the manifest's `encrypted: true`, which `type: 'password'`
   * forces (see `registerManifest`), the only sensitivity flag a specifier
   * declares — and never for a value read off a row stored `encrypted: true`
   * (written while the key was declared secret, whatever its manifest says
   * now). Such a value is described by its masked fingerprint alone, as
   * ADR-0007 § Audit & history decides: a placeholder and a checksum, never
   * the plaintext.
   */
  private static auditReadable(keyIsSecret: boolean, row: SettingsRow | null): boolean {
    return !keyIsSecret && row?.encrypted !== true;
  }

  /**
   * A secret's fingerprint as the `config_change` row carries it, on either
   * half: `<encrypted:` + the keyed digest + `>`, or `<encrypted>` when no
   * keyed digest can be had (see `secretAuditDigest`).
   */
  private static maskedSecretDigest(digest: string | null): string {
    return digest === null ? '<encrypted>' : '<encrypted:' + digest + '>';
  }

  /**
   * [#30923] The before half of the `config_change` row
   * ({@link SettingsAuditSink}'s `previous`), off the row the upsert probed.
   *
   * `null` when that row held nothing: no row (a first write at this rung,
   * whatever a rung above it or the default answered), or a row an earlier
   * reset cleared. A value {@link auditReadable} allows is recorded with its
   * declared SHA-256, the `old_hash` the settings trail records; any other is
   * its masked fingerprint alone — the keyed digest `old_hash` records for a
   * secret, or `<encrypted>` where none can be had. That includes a plaintext
   * row of a key declared secret after it was written: the previous value is
   * not shown, and an unkeyed hash of it would be the fingerprint the trail
   * never carries for a secret.
   */
  private static auditPrevious(
    previous: SettingsRow | null,
    keyIsSecret: boolean,
    secretDigest: string | null,
  ): { value?: unknown; digest: string } | null {
    if (!previous) return null;
    const held =
      previous.encrypted === true
        ? SettingsService.handleOf(previous.value_enc) !== null
        : previous.value !== null && typeof previous.value !== 'undefined';
    if (!held) return null;
    if (SettingsService.auditReadable(keyIsSecret, previous)) {
      return { value: previous.value, digest: settingAuditDigest(stableStringify(previous.value)) };
    }
    // Only a secret key's `old_hash` is keyed; a non-secret key's is an
    // unkeyed hash and is never put beside a secret.
    return { digest: SettingsService.maskedSecretDigest(keyIsSecret ? secretDigest : null) };
  }

  /**
   * The `old_hash` of a non-secret write (#26465): the declared SHA-256 of
   * the value the row held before it, or `null` when it held none (no row, or
   * a reset row whose value is `null`).
   *
   * A row that held a SECRET also answers `null`: its value is ciphertext or a
   * handle, and an unkeyed hash of the decrypted secret is exactly the
   * fingerprint the audit trail must never carry (see `secretAuditDigest`). A
   * secret write takes its keyed `old_hash` from `previousSecretAuditDigest`.
   */
  private static previousAuditDigest(previous: SettingsRow | null): string | null {
    if (!previous || previous.encrypted) return null;
    if (previous.value === null || typeof previous.value === 'undefined') return null;
    return settingAuditDigest(stableStringify(previous.value));
  }

  /**
   * The `old_hash` of a secret write (#26534): the SAME keyed digest
   * `new_hash` records ({@link secretAuditDigest}), taken over the value the
   * row held before, so an overwrite's `old_hash` is the previous row's
   * `new_hash` and a same-value rewrite reads `old_hash === new_hash`.
   *
   * `null` when the row held no secret (no row, a reset row, or a row written
   * while the key was not secret-valued), and `null` when no keyed digest can
   * be had — the rule `new_hash` follows. Never a digest of the ciphertext:
   * that changes on every re-encryption, so it cannot say whether the value
   * changed. Never an unkeyed hash of the plaintext, either.
   *
   * The provider is checked BEFORE the read, so a write whose `new_hash` would
   * be `null` anyway pays no `sys_secret` read and no decrypt. The previous
   * plaintext lives only in this frame: it is digested and dropped, never
   * logged, returned or stored. A previous value that cannot be read back (its
   * handle already gone, or a data key that no longer opens it) records `null`,
   * says so on the logger, and never fails the write, the rule both audit
   * seams follow.
   */
  private async previousSecretAuditDigest(
    namespace: string,
    key: string,
    previous: SettingsRow | null,
  ): Promise<string | null> {
    if (!previous || previous.encrypted !== true) return null;
    if (SettingsService.handleOf(previous.value_enc) === null) return null;
    const provider = this.cryptoProvider;
    if (!provider || typeof provider.keyedDigest !== 'function') return null;
    let plain: string | null;
    try {
      plain = await this.decryptStored(previous);
    } catch (err) {
      const message =
        `[SettingsService] ${namespace}.${key}: the audit trail records this overwrite with no ` +
        `old_hash because the previous value could not be decrypted (${(err as Error)?.message ?? err}).`;
      if (this.logger?.warn) this.logger.warn(message);
      else console.warn(message);
      return null;
    }
    if (plain === null) return null;
    return this.secretAuditDigest(namespace, key, plain);
  }

  /**
   * Insert or update the row at its identity, and report what that identity
   * held BEFORE: `previousEnc` for the secret reaper (#8030), `previous` for
   * the audit's `old_hash` (#26465). Both come off the existence probe the
   * upsert makes anyway, so a write with no previous row costs no extra read.
   *
   * `rowId` is the id of the stored row the write landed on: the probed row's
   * on an update, the engine's insert result's on an insert. The `config_change`
   * ledger row records it as its `record_id`, so the ledger names the settings
   * row the way the CRUD mirror's own row about that write does. `null` when the
   * store hands back no id (the in-memory fallback, a host engine whose insert
   * returns nothing).
   */
  private async upsertRow(
    row: SettingsRow,
  ): Promise<{ previousEnc: string | null; previous: SettingsRow | null; rowId: string | null }> {
    if (this.engine) {
      const { object, where, data } = this.rowIdentity(row);
      // All three engine calls carry the explicit system opt-in
      // (SETTINGS_SYSTEM_CONTEXT): the probe and the insert for the same
      // reason as the update below, and none of them relies on a missing
      // principal to pass the security middleware.
      const existing = await this.engine.find(object, {
        where,
        limit: 1,
        context: SETTINGS_SYSTEM_CONTEXT,
      });
      if (existing[0]) {
        // Snapshot BEFORE the update: an engine may hand back the stored
        // object itself, which the update then rewrites in place.
        const previous = { ...(existing[0] as SettingsRow) };
        const previousEnc = SettingsService.handleOf(previous.value_enc);
        await this.engine.update(object, {
          where,
          data,
          context: SETTINGS_SYSTEM_CONTEXT,
        });
        return { previousEnc, previous, rowId: SettingsService.rowIdOf(previous) };
      }
      // Under the opt-in the engine no longer checks that a user-scope row's
      // `user_id` names a user, so the service keeps that refusal before the
      // insert (see assertUserReferenceResolves). The update branch above was
      // already a system write and is unchanged. A global row names no user
      // (its object has no `user_id`), so there is nothing to resolve.
      const engine = this.engine;
      if (object === this.objectName) {
        await assertUserReferenceResolves(
          async (id) => (await engine.find(USER_OBJECT, { where: { id }, limit: 1, context: SETTINGS_SYSTEM_CONTEXT }))[0],
          {
            object: this.objectName,
            field: 'user_id',
            label: registeredLabel(engine, { object: this.objectName, field: 'user_id' }, 'User'),
          },
          row.user_id,
        );
      }
      const inserted = await this.engine.insert(object, data, { context: SETTINGS_SYSTEM_CONTEXT });
      return { previousEnc: null, previous: null, rowId: SettingsService.rowIdOf(inserted) };
    }
    const idx = this.memoryIndexOf(row);
    if (idx >= 0) {
      const previous = this.memory[idx];
      // Merged, as the engine's UPDATE merges: a column this write does not
      // carry keeps what the row held — above all its lock, which a write the
      // platform rung makes through it must leave in place.
      this.memory[idx] = { ...previous, ...row };
      return { previousEnc: SettingsService.handleOf(previous.value_enc), previous, rowId: null };
    }
    this.memory.push(row);
    return { previousEnc: null, previous: null, rowId: null };
  }

  /**
   * The stored id of a settings row, as the engine returned or read it; `null`
   * when there is none. The in-memory fallback's rows carry no id, and nothing
   * stores them anywhere a ledger row could point at.
   */
  private static rowIdOf(row: unknown): string | null {
    const id = (row as { id?: unknown } | null | undefined)?.id;
    return typeof id === 'string' && id !== '' ? id : typeof id === 'number' ? String(id) : null;
  }

  /**
   * Delete the `sys_secret` row a rotated-away handle pointed at (#8030).
   *
   * Reaping rather than accepting the orphans is the security answer, not a
   * tidiness one: the whole point of rotating a leaked SMTP password or
   * provider API key is that the old value stops existing. An orphan row is a
   * decryptable copy of the credential the admin just retired, sitting in
   * `sys_secret` under the same data key, reachable by anyone who can read the
   * table — and it accumulates one row per rotation forever (the filer measured
   * 7 → 8 → 9 across three writes), so the exposure grows with exactly the
   * hygiene we ask operators to practise.
   *
   * Nothing else can reference the handle: ids are minted per `encrypt()` call,
   * `value_enc` on the row's own store (`sys_setting`, or `sys_platform_setting`
   * for the global rung) is the only column that holds one, and the audit
   * trail records digests (`hmac-sha256:…`) rather than handles — so it stays
   * readable after the ciphertext is gone.
   *
   * **Best-effort, and deliberately after the repoint.** The write has already
   * committed by the time this runs; a store that cannot delete (the port's
   * `delete` is optional, so pre-existing fakes and the legacy inline-crypto
   * path simply have none) or a delete that throws must never turn a
   * SUCCESSFUL rotation into an error — the new secret is already in force,
   * which is the property that matters.
   *
   * ## VERIFY the repoint; never infer it (#8262)
   *
   * `previousEnc !== nextEnc` says a new ciphertext was written. It does NOT
   * say the row stopped pointing at the old one — and the two come apart on a
   * `SettingsEngine` adapter that drops `context`: `value_enc` is
   * `readonly: true`, so a non-system UPDATE has it stripped
   * (`stripReadonlyFields`), the row keeps naming `previousEnc`, and deleting
   * on the inference destroys **the ciphertext still in force**.
   * `materialiseRow` then dereferences a dangling handle, gets nothing, and
   * the setting silently reads empty — unrecoverably, because the audit trail
   * records digests rather than handles, so nothing can even name what was
   * lost. That adapter is a documented extension point (see the ⛔ note on
   * `SettingsEngine.update`), which is exactly why the reaper cannot assume
   * the ideal one.
   *
   * So: re-read the row and delete only once storage confirms it no longer
   * names the handle. The criterion is `current !== previousEnc` rather than
   * the narrower `current === nextEnc`, deliberately — under a concurrent
   * rotation the row may already have moved on to a THIRD handle, in which
   * case `previousEnc` is genuinely unreferenced and the narrower test would
   * leak the orphan #8030 exists to prevent. Both refuse the case that
   * matters, where the row still names `previousEnc`.
   *
   * ⚠️ Every refusal branch leaves an ORPHAN, which is the recoverable
   * direction and the one #8103 sweeps. There is no recoverable direction on
   * the other side. And the added read is inside the same best-effort
   * guarantee as the delete: it runs after all cheap guards, only where a
   * destructive delete would otherwise follow, and can never fail the write.
   */
  private async reapRotatedSecret(
    row: SettingsRow,
    previousEnc: string | null,
    nextEnc: string | null,
  ): Promise<void> {
    if (!previousEnc || previousEnc === nextEnc) return;
    // Handles only. The legacy inline-crypto path stores the ciphertext ITSELF
    // in `value_enc`, and there is no `sys_secret` row to reap for it.
    if (!previousEnc.startsWith('sec_')) return;
    const del = this.secretStore?.delete;
    if (!del) return;

    // ── Verification read. Ordered after every cheap guard above so a rotation
    // that cannot reap anything never pays for it. ────────────────────────────
    let current: { found: boolean; handle: string | null };
    try {
      current = await this.readStoredHandle(row);
    } catch (err: any) {
      this.reportReapRefusal(
        `[SettingsService] could not confirm the secret rotation of '${row.namespace}.${row.key}' ` +
          `took effect, so the previous ciphertext '${previousEnc}' was LEFT IN PLACE rather than ` +
          `deleted. The rotation itself SUCCEEDED; that ciphertext is still stored and remains ` +
          `decryptable. Reason: ${err?.message ?? err}`,
      );
      return;
    }
    if (!current.found) {
      this.reportReapRefusal(
        `[SettingsService] could not confirm the secret rotation of '${row.namespace}.${row.key}' ` +
          `took effect — the row could not be read back after the write — so the previous ` +
          `ciphertext '${previousEnc}' was LEFT IN PLACE rather than deleted. It is still stored ` +
          `and remains decryptable.`,
      );
      return;
    }
    if (current.handle === previousEnc) {
      this.reportReapRefusal(
        `[SettingsService] REFUSED to delete rotated secret '${previousEnc}' for ` +
          `'${row.namespace}.${row.key}': the rotation did NOT take effect. The stored row still ` +
          `names that handle, so it is the ciphertext currently IN FORCE and deleting it would ` +
          `destroy the value. The newly written ciphertext (${nextEnc ?? 'none'}) is unreferenced. ` +
          `Cause: the SettingsEngine adapter in use is not forwarding the execution context — ` +
          `sys_setting.value_enc is declared readonly, and the engine strips it from a NON-system ` +
          `UPDATE. Fix the adapter to forward context verbatim, then re-apply the value: as far ` +
          `as storage is concerned this rotation never happened.`,
      );
      return;
    }

    try {
      await del.call(this.secretStore, previousEnc);
    } catch (err: any) {
      // Loud, because the operator's mental model after a rotation is "the old
      // credential is gone" and this is the one branch where it is not.
      this.reportReapRefusal(
        `[SettingsService] rotated secret '${previousEnc}' could not be deleted from ` +
          `sys_secret — the rotation itself SUCCEEDED (the new value is in force), but the ` +
          `previous ciphertext is still stored and remains decryptable. ` +
          `Reason: ${err?.message ?? err}`,
      );
    }
  }

  /**
   * Re-read the row's CURRENT `value_enc` straight from storage (#8262).
   *
   * `found: false` (the row could not be read back at all) is deliberately
   * distinct from `handle: null` (the row exists and holds no handle): the two
   * lead to OPPOSITE decisions in `reapRotatedSecret` — a reset-to-null must
   * still reap, an unreadable row must not.
   */
  private async readStoredHandle(
    row: SettingsRow,
  ): Promise<{ found: boolean; handle: string | null }> {
    if (this.engine) {
      const { object, where } = this.rowIdentity(row);
      // The explicit system opt-in, as the write it verifies carries: see
      // SETTINGS_SYSTEM_CONTEXT. Same object and same `where` as the write.
      const rows = await this.engine.find(object, {
        where,
        limit: 1,
        context: SETTINGS_SYSTEM_CONTEXT,
      });
      const current = Array.isArray(rows) ? rows[0] : undefined;
      if (!current) return { found: false, handle: null };
      return {
        found: true,
        handle: SettingsService.handleOf((current as { value_enc?: unknown }).value_enc),
      };
    }
    const idx = this.memoryIndexOf(row);
    if (idx < 0) return { found: false, handle: null };
    return { found: true, handle: SettingsService.handleOf(this.memory[idx].value_enc) };
  }

  /**
   * One channel for every branch in which a retired ciphertext outlives the
   * rotation. Loud on purpose: the operator's mental model afterwards is "the
   * old credential is gone", and these are the branches where it is not.
   */
  private reportReapRefusal(message: string): void {
    if (this.logger?.error) this.logger.error(message);
    else console.error(message);
  }

  /**
   * The plaintext an encrypted row's `value_enc` stands for, or `null` when
   * it names nothing (no value, or a `sys_secret` handle whose row is gone).
   * Throws when the decrypt does; each caller decides what that means.
   */
  private async decryptStored(row: SettingsRow): Promise<string | null> {
    if (!row.value_enc) return null;
    // Phase 3: when the value_enc looks like a sys_secret handle and
    // both the secretStore + cryptoProvider are wired, dereference
    // through sys_secret. Otherwise (legacy rows or in-memory tests)
    // fall back to inline crypto-adapter decryption.
    if (
      this.cryptoProvider &&
      this.secretStore &&
      typeof row.value_enc === 'string' &&
      row.value_enc.startsWith('sec_')
    ) {
      const secret = await this.secretStore.get(row.value_enc);
      if (!secret) return null;
      return this.cryptoProvider.decrypt(
        {
          id: secret.id,
          kmsKeyId: secret.kms_key_id,
          alg: secret.alg,
          version: secret.version,
          ciphertext: secret.ciphertext,
        },
        { scope: 'settings', namespace: row.namespace, key: row.key },
      );
    }
    return this.crypto.decrypt(row.value_enc, {
      namespace: row.namespace,
      key: row.key,
    });
  }

  private async materialiseRow(row: SettingsRow): Promise<unknown> {
    if (row.encrypted) {
      let plain: string | null;
      try {
        plain = await this.decryptStored(row);
      } catch (err) {
        // Decrypt failures are almost always operational: the crypto
        // provider's data key changed (e.g. InMemoryCryptoProvider
        // generated a fresh ephemeral key after a restart) and the
        // stored AES-GCM auth tag no longer verifies. Bubbling the
        // raw Node error would 500 the entire `getNamespace` request
        // and lock the operator out of the settings UI — including
        // the very inputs they'd use to re-enter the secret. Instead,
        // log once and surface `null` so the field renders as empty
        // and remains editable.
        console.warn(
          `[SettingsService] failed to decrypt ${row.namespace}.${row.key}: ${(err as Error)?.message ?? err}. ` +
            `Returning null so the namespace remains readable; re-save the field to repair.`,
        );
        return null;
      }
      if (plain === null) return null;
      // Try JSON parse so non-string secrets round-trip.
      try {
        return JSON.parse(plain);
      } catch {
        return plain;
      }
    }
    return row.value ?? null;
  }
}

// ---------------------------------------------------------------------------
// Local helpers
// ---------------------------------------------------------------------------

/**
 * [#30823] An env-pinned answer with the stored cascade beneath the pin: the
 * env entry stays first and the effective one, and below it come the entries
 * the key's read lists when no override is in force (the rows the caller's
 * cascade draws on, then the default), so a reader can tell whether a value is
 * stored at the scope a clear would null. Their own `effective` flag goes:
 * the stored pick is not what is in force. Nothing else of the answer moves.
 */
function withStoredBeneath(pinned: ResolvedSettingValue, stored: ResolvedSettingValue): ResolvedSettingValue {
  const beneath = (stored.cascadeChain ?? []).map((entry) => {
    const copy = { ...entry };
    delete copy.effective;
    return copy;
  });
  return { ...pinned, cascadeChain: [...(pinned.cascadeChain ?? []), ...beneath] };
}

/**
 * What a secret's row shows beneath a pin: the read mask when it stores a
 * value, else `null`. Read off the row, never decrypted.
 */
function storedSecretPresence(row: SettingsRow): string | null {
  const stored = row.encrypted ? row.value_enc : row.value;
  return stored === null || stored === undefined ? null : SETTINGS_SECRET_MASK;
}

/** Stable stringify so the audit digest is order-independent. */
function stableStringify(input: unknown): string {
  if (input === null || typeof input !== 'object') return JSON.stringify(input);
  if (Array.isArray(input)) return '[' + input.map(stableStringify).join(',') + ']';
  const obj = input as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

/** Re-typed env coercer (the canonical one lives in settings-service.types). */
/**
 * [#30203] The request as one write predicate sees it: the peer address, and
 * only the headers it named at registration.
 */
function narrowTransport(
  transport: SettingsRequestTransport,
  names: ReadonlySet<string>,
): SettingsRequestTransport {
  const headers: Record<string, string | string[] | undefined> = {};
  for (const [name, value] of Object.entries(transport.headers ?? {})) {
    if (names.has(name.toLowerCase())) headers[name] = value;
  }
  return {
    headers,
    ...(transport.remoteAddress ? { remoteAddress: transport.remoteAddress } : {}),
  };
}

function coerceEnvValue(raw: string, hint: unknown): unknown {
  if (typeof hint === 'boolean') return raw === 'true' || raw === '1' || raw === 'yes';
  if (typeof hint === 'number') {
    const n = Number(raw);
    return Number.isFinite(n) ? n : raw;
  }
  if (Array.isArray(hint) || (hint && typeof hint === 'object')) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}
