// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine } from '@objectstack/core';
import { createAdapterFactory } from 'better-auth/adapters';
import type { CleanedWhere, WhereOperator } from 'better-auth/adapters';
import { SystemObjectName } from '@objectstack/spec/system';
import { authSystemWriteContext } from './auth-actor-attribution.js';
import { inScimRequestScope } from './scim-connection-service.js';
import { adoptExistingMembership } from './adopt-membership.js';
import { refuseIssuerRepointWithLiveBindings } from './account-identity-preflight.js';
import {
  filterRevokedSessionRows,
  hideRevokedSessionRow,
  reconcileSessionDelete,
  withoutRevokedSessions,
} from './session-tombstone.js';
import {
  injectClientSecretOnRead,
  liftClientSecretForWrite,
  type SecretResolvingEngine,
} from './sso-client-secret.js';
import {
  applyIdpInitiatedToOidcConfigOnRead,
  applyUserInfoOptOutOnRead,
  restoreUserInfoEndpointOnWrite,
  stripIdpInitiatedFromOidcConfigOnWrite,
} from './sso-sign-in-options.js';
import { applyStandardSamlClaimsOnRead } from './sso-saml-standard-claims.js';
import { samlAccountKeyOnCreate, samlAccountKeyWhere } from './sso-saml-account-key.js';
import {
  idChunks,
  reattachInternalFieldsOnRead,
  type InternalFieldResolvingEngine,
} from './internal-field-readback.js';
import { decodeOrganizationMetadataOnRead } from './organization-metadata-decode.js';
import { endResetTokensOnCredentialWrite, type ResetTokenCache } from './credential-change-ends-reset-tokens.js';
import { insertOrVetoResetLink } from './reset-request-duplicate-refusal.js';
import { insertUnlessRecorded, teamWriteUnlessNameTaken, type RecordedFirstReader } from './create-recorded-first.js';
import { createSessionUserPrefetch } from './session-user-prefetch.js';
import { sessionUserJoinOf, type SessionUserJoin } from './session-user-join.js';
import { inCacheableSessionRead, type SessionReadCache } from './session-read-cache.js';
import { readProjectionWithoutFormulas } from './adapter-read-projection.js';
import { endOpenedAsOnUserSessionSweep } from './user-session-sweep-ends-opened-as.js';
import { withBanCauseCleared } from './user-ban-write.js';

/**
 * Mapping from better-auth model names to ObjectStack protocol object names.
 *
 * better-auth uses hardcoded model names ('user', 'session', 'account', 'verification')
 * while ObjectStack's protocol layer uses `sys_` prefixed names. This map bridges the two.
 */
export const AUTH_MODEL_TO_PROTOCOL: Record<string, string> = {
  user: SystemObjectName.USER,
  session: SystemObjectName.SESSION,
  account: SystemObjectName.ACCOUNT,
  verification: SystemObjectName.VERIFICATION,
  // Plugin models, bridged HERE rather than through a plugin `schema` option.
  // This comment used to justify that with "both hardcode their model name and
  // accept NO `schema` option (verified vs 1.6.2x)". That expired with the pin
  // (#8224). Measured 2026-08-19 against the installed `@better-auth/sso@1.7.1`
  // and `@better-auth/scim@1.7.0-rc.1`; scim's half re-measured 2026-08-27
  // against the installed stable `@better-auth/scim@1.7.1` (#3653) — unchanged:
  //   - sso DOES accept one now — `SSOOptions.schema.ssoProvider.{modelName,
  //     fields,additionalFields}` (dist/index-CZytzKv6.d.mts), honoured at
  //     runtime (dist/index.mjs, the plugin's own `schema:` block: `modelName:
  //     options?.modelName ?? options?.schema?.ssoProvider?.modelName ??
  //     'ssoProvider'`, plus a per-field `fieldName` fallback each).
  //   - scim still accepts none — `SCIMOptions` declares no `schema` /
  //     `modelName` / `fields` member at all.
  // What holds for both is narrower and is the actual reason: the auth manager
  // passes neither plugin a `schema` option, so their models arrive under
  // better-auth's own names. The table name is bridged here and
  // `createObjectQLAdapterFactory` (below) auto-maps their camelCase fields to
  // snake_case (oidcConfig→oidc_config, scimToken→scim_token, …) on every CRUD
  // op via resolveProtocolName. For scim that is the only available route; for
  // sso it is now a CHOICE (see #8224 — moving it onto the plugin option is an
  // open architecture question, deliberately not decided here). Off by default
  // (OS_SSO_ENABLED / OS_SCIM_ENABLED). See ADR-0135 D6 / ADR-0134.
  ssoProvider: 'sys_sso_provider',
  // (rc.1's one scim model, `scimProvider` → `sys_scim_provider`, retired
  // under commit 4d25d22d4: stable 1.7.x no longer derives that model.)
  // The stable @better-auth/scim 1.7.x model set (#3653). Verified against the
  // installed 1.7.1: `SCIMOptions` still declares no `schema` / `modelName` /
  // `fields` member, so the adapter bridge remains scim's ONLY naming route.
  // Field names are auto-snake_cased mechanically (connectionId→connection_id,
  // …) like every bridged model; `better-auth-schema-parity.test.ts` pins each
  // column against the sys_scim_* platform objects.
  scimConnectionBinding: 'sys_scim_connection_binding',
  scimGroup: 'sys_scim_group',
  scimGroupMember: 'sys_scim_group_member',
  scimIdentityTombstone: 'sys_scim_identity_tombstone',
  scimProjectionGrant: 'sys_scim_projection_grant',
  scimSubject: 'sys_scim_subject',
  scimUser: 'sys_scim_user',
};

/**
 * Resolve a better-auth model name to the ObjectStack protocol object name.
 * Falls back to the original model name for custom / non-core models.
 */
export function resolveProtocolName(model: string): string {
  return AUTH_MODEL_TO_PROTOCOL[model] ?? model;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * better-auth datetime columns (snake_case) per model.
 *
 * When the underlying driver stored these as JavaScript `Date` objects
 * (legacy behaviour), the libsql HTTP transport coerces the value to a REAL
 * column and round-trips it as a string like `"1779497911249.0"`. That
 * string is not a valid Date string (it has a trailing `.0`), so
 * `new Date(...)` produces `Invalid Date` and better-auth's client treats
 * the session as expired — causing a login/redirect loop.
 *
 * We normalise these legacy values back to ISO strings on **read** so the
 * factory's `supportsDates: false` parser can turn them into real Date
 * objects. New writes always go through better-auth's own
 * `Date → ISO string` conversion (because we declare `supportsDates: false`
 * below), so no further `.0`-suffixed values will ever be created.
 */
const LEGACY_DATETIME_FIELDS_BY_MODEL: Record<string, string[]> = {
  user: ['created_at', 'updated_at'],
  session: ['expires_at', 'created_at', 'updated_at'],
  account: [
    'access_token_expires_at',
    'refresh_token_expires_at',
    'created_at',
    'updated_at',
  ],
  verification: ['expires_at', 'created_at', 'updated_at'],
};

const NUMERIC_STRING_RE = /^-?\d+(\.\d+)?$/;

/**
 * If `value` looks like a stringified epoch-ms (optionally with `.0`),
 * convert it to an ISO 8601 string. Otherwise return it unchanged.
 */
function normaliseLegacyDate(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  if (!NUMERIC_STRING_RE.test(value)) return value;
  const n = parseFloat(value);
  if (!Number.isFinite(n)) return value;
  // Heuristic: epoch milliseconds are at least 10 digits (year 2001+).
  if (Math.abs(n) < 1e10) return value;
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return value;
  return d.toISOString();
}

/**
 * Walk a record and rewrite any legacy `.0`-suffixed datetime values
 * into ISO strings. Mutates and returns the record.
 */
function normaliseLegacyDates<T extends Record<string, any> | null | undefined>(
  model: string,
  record: T,
): T {
  if (!record) return record;
  const cols = LEGACY_DATETIME_FIELDS_BY_MODEL[model];
  if (!cols) return record;
  for (const col of cols) {
    if (col in record) {
      (record as Record<string, unknown>)[col] = normaliseLegacyDate(
        (record as Record<string, unknown>)[col],
      );
    }
  }
  return record;
}

/**
 * Every better-auth where operator {@link convertWhere} translates.
 *
 * `satisfies readonly WhereOperator[]` keeps a typo out; the `never` check in
 * `convertWhere`'s `default` arm keeps the SWITCH from falling behind this
 * list; and `auth-where-operator-coverage.test.ts` pins this list against the
 * runtime `whereOperators` export so it cannot fall behind better-auth's
 * vocabulary either. All three are needed: the first two only prove the file is
 * self-consistent, and a vocabulary that grew upstream is exactly the case
 * #5813 was.
 *
 * Ordered as better-auth declares it, so the two lists diff by eye.
 */
export const SUPPORTED_WHERE_OPERATORS = [
  'eq',
  'ne',
  'lt',
  'lte',
  'gt',
  'gte',
  'in',
  'not_in',
  'contains',
  'starts_with',
  'ends_with',
] as const satisfies readonly WhereOperator[];

// ---------------------------------------------------------------------------
// Case-insensitive identifiers — the normalised set (#5814)
// ---------------------------------------------------------------------------

/**
 * The identifier fields this adapter stores and compares **normalised**
 * (lower-cased), per the maintainer's 2026-08-09 ruling on #5814.
 *
 * ## Why a declared table and not a name heuristic
 *
 * Membership is a contract with two obligations that must hold **together**:
 *
 *   1. every write through this adapter normalises the field
 *      ({@link normaliseIdentifierWrite}), and
 *   2. a `mode: 'insensitive'` comparand on the field is normalised the same
 *      way ({@link convertWhere}), which is then an EXACT match against (1).
 *
 * Honour (2) without (1) and you get the mirror-image defect of the one #5814
 * was filed on: the query stops matching rows it used to match. So the set is
 * spelled out, keyed by better-auth model name, and both directions are driven
 * from this one declaration — a field cannot be added to one half only. A
 * heuristic (`/email$/`, `endsWith('_email')`) would let a field into the
 * compare half without anyone deciding that its writes are normalised, which is
 * exactly the widening this table exists to prevent.
 *
 * `sys_user.email` is the whole set today because it is the whole demand:
 * `@better-auth/scim` maps SCIM's `userName` onto better-auth's **`email`**
 * field (`SCIMUserFilterAttributeFields = { userName: "email" }`,
 * `@better-auth/scim@1.7.0-rc.1/dist/index.mjs:531`) and marks it
 * `caseExact: false` (`:409-417`, RFC 7643), so the where clause that reaches
 * this adapter is `{ field: 'email', operator: 'eq', mode: 'insensitive' }` on
 * model `user`. Adding a member is a deliberate act: it must ALSO be provable
 * that every producer of that field writes it normalised, and
 * `scim-case-insensitive-identifier.test.ts` pins the set so the addition
 * cannot be quiet.
 *
 * Keyed by better-auth **model** name (`user`), not by the protocol object name
 * (`sys_user`), because that is the name every call site in this file already
 * holds and the name `Where.field` has been transformed against. `user` is not
 * one of the bridged models (see `AUTH_MODEL_TO_PROTOCOL`), so its field names
 * reach `convertWhere` untouched by `remapWhere`, and `email` is spelled
 * identically on both sides (`auth-schema-config.ts` maps only the names that
 * actually differ).
 */
export const NORMALISED_IDENTIFIER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  user: ['email'],
};

/** Is `field` on `model` stored and compared lower-cased? */
function isNormalisedIdentifier(model: string, field: string): boolean {
  return NORMALISED_IDENTIFIER_FIELDS[model]?.includes(field) ?? false;
}

/**
 * Lower-case a comparand, element-wise for the array-valued operators
 * (`in` / `not_in`).
 *
 * Non-strings are returned untouched: better-auth's own `Where.mode` doc says
 * the flag "Only applies to string values", and an identifier column holding a
 * number/boolean/Date has no case to fold.
 */
function normaliseComparand(value: unknown): unknown {
  if (typeof value === 'string') return value.toLowerCase();
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v.toLowerCase() : v));
  return value;
}

/**
 * Normalise the identifier fields of an outgoing write payload (#5814).
 *
 * This is obligation (1) of {@link NORMALISED_IDENTIFIER_FIELDS} — the half
 * that makes the comparand normalisation in {@link convertWhere} an *exact*
 * match rather than a hopeful one.
 *
 * It is deliberately NOT a redundant belt over better-auth's own lower-casing.
 * better-auth's `internalAdapter` does lower-case `user.email` on
 * `createOAuthUser` / `createUser` / `updateUser` / `updateUserByEmail` —
 * measured 2026-08-20 against the installed `better-auth@1.7.1`, at
 * `dist/db/internal-adapter.mjs:127,146,602,615`.
 *
 * ⚠️ Two things about that sentence changed under it, and only one of them was
 * the version number. The previous stamp read `1.7.0-rc.2/…:120,139,594,607`
 * and called the dependency a **prerelease**; `1.7.1` is a stable release, so
 * that half of the reason is simply dead and is not restamped — it is removed.
 * What survives is the half that still holds and still carries the argument:
 * the lower-casing is an *internal* of the vendor's `dist`, invisible to any
 * published type, and it does not cover the raw {@link createObjectQLAdapter}
 * path (hand-built calls that never pass through better-auth at all). The
 * invariant the read half depends on has to be owned where it is relied upon —
 * which is why this function exists whether or not the vendor keeps doing it.
 *
 * Idempotent by construction, so a payload better-auth already normalised is
 * unchanged — which is why this adds no behaviour to any existing write.
 */
function normaliseIdentifierWrite<T extends Record<string, any>>(model: string, data: T): T {
  const fields = NORMALISED_IDENTIFIER_FIELDS[model];
  if (!fields) return data;
  let out: Record<string, any> | undefined;
  for (const field of fields) {
    const value = data[field];
    if (typeof value !== 'string') continue;
    const lowered = value.toLowerCase();
    if (lowered === value) continue;
    out ??= { ...data };
    out[field] = lowered;
  }
  return (out ?? data) as T;
}

/**
 * Convert better-auth where clause to ObjectQL query format.
 *
 * Field names in the incoming {@link CleanedWhere} are expected to already be
 * in snake_case (transformed by `createAdapterFactory`).
 *
 * ## The whole vocabulary, or a loud refusal — never a dropped predicate (#5813)
 *
 * better-auth's operator vocabulary is a closed list of eleven
 * (`whereOperators` in `@better-auth/core/db/adapter`). This function used to
 * translate eight of them and simply *fall off the end* of its `if / else if`
 * chain for `not_in` / `starts_with` / `ends_with`: no key was written into
 * `filter`, no warning was raised, and a `where` carrying only such a condition
 * compiled to `{}`.
 *
 * A dropped predicate does not narrow a result set — it WIDENS it, on the
 * identity tables:
 *
 *   - `findMany` / `count` answered over the whole table (bounded only by
 *     `limit`) — `GET /api/v1/auth/admin/list-users?searchOperator=starts_with`
 *     returned every user instead of the matching ones;
 *   - `update` / `delete` / `consumeOne` / `incrementOne` all resolve their
 *     target with `findOne(filter)` first, so `{}` selected an ARBITRARY row
 *     (in practice the first) and the write landed on the wrong record.
 *
 * So the `default` arm below THROWS rather than skipping. It is the same
 * restore-invariant discipline the #3948 family applied to driver-memory's
 * matcher and to objectql's `having`: an operator a layer cannot honour must be
 * refused by name, because silently answering a DIFFERENT question is the worse
 * of the two failures. It is also the seam a future vocabulary addition lands
 * on — better-auth growing a twelfth operator now fails loudly at the first
 * query instead of quietly widening one.
 *
 * Case semantics: `starts_with` / `ends_with` are case-SENSITIVE on both sides
 * of this translation — better-auth's `Where.mode` defaults to `"sensitive"`,
 * and `$startsWith` / `$endsWith` are case-sensitive at the contract layer per
 * the #5701 Q2=A ruling — so the direct translation opens no contract seam.
 *
 * ## `Where.mode` is read, never dropped (#5814)
 *
 * `mode` is better-auth's fourth `Where` field
 * (`mode?: "sensitive" | "insensitive"`, `@default "sensitive"`); it is NOT an
 * operator, and until #5814 this function did not read it at all. A dropped
 * `mode: 'insensitive'` is the fail-OPEN direction of #5813's fail-closed
 * defect: the query is answered, just case-sensitively, so whether it matches
 * degrades to "however the driver under the auth path happens to compare
 * strings". `@better-auth/scim` is the live producer — SCIM's `userName` is
 * `caseExact: false` per RFC 7643 and maps onto `user.email` — and because
 * SCIM's provisioning path is "look up, create if absent", the symptom of a
 * missed match is a DUPLICATE USER rather than an error.
 *
 * Two arms, per the maintainer's 2026-08-09 ruling:
 *
 *   - **A normalised identifier** ({@link NORMALISED_IDENTIFIER_FIELDS}): the
 *     comparand is lower-cased. The column is stored lower-cased
 *     ({@link normaliseIdentifierWrite}), so this is an EXACT case-insensitive
 *     match with no new query vocabulary — the request is honoured, not
 *     approximated.
 *   - **Any other field**: a loud `console.warn` naming the model, the field
 *     and the operator, and stating that the query is being answered
 *     case-sensitively. It does NOT throw: the ruling's own reasoning is that
 *     fail-closed here would upgrade an occasional duplicate into "userName
 *     queries entirely unavailable", and by AGENTS.md's degradation-level
 *     question this is a functional degradation — the caller gets a narrower
 *     answer than asked for and nothing claims to have persisted — so `warn`,
 *     not `error`. The one thing it may not be is silent.
 *
 * Why no `$ieq`: adding a case-insensitive equality operator was **deferred**
 * for demonstrated pull (#5814 option 1), and it would need an in-memory
 * execution face before it could join `FILTER_OPERATORS` at all — the
 * fail-closed reasoning `packages/spec/src/data/filter.zod.ts` records for
 * `$icontains`. Downgrading `eq + insensitive` to `$icontains` was **rejected**
 * (option 2): containment is not equality.
 */
function convertWhere(model: string, where: CleanedWhere[]): Record<string, any> {
  const filter: Record<string, any> = {};

  for (const condition of where) {
    const fieldName = condition.field;
    // better-auth declares `Where.operator` optional with `@default eq`, and
    // its factory materialises that default (`operator = "eq"` in
    // `transformWhereClause`) before an adapter ever sees the clause — which is
    // why `CleanedWhere` is `Required<Where>`. The raw `createObjectQLAdapter`
    // below takes a hand-built clause that never passed through the factory, so
    // the producer's own documented default is applied here rather than
    // assumed. This is the declared contract, not a lenient alias: any operator
    // that IS spelled out must be in the vocabulary.
    const operator = condition.operator ?? 'eq';

    // `mode` gets the same treatment as `operator` above and for the same
    // reason: better-auth's factory materialises the documented default
    // (`mode = "sensitive"` in `transformWhereClause`) before an adapter sees
    // the clause, but the raw `createObjectQLAdapter` below is handed clauses
    // that never passed through it — so the producer's own default is applied
    // here explicitly rather than assumed present.
    const mode = condition.mode ?? 'sensitive';
    const insensitive = mode === 'insensitive';
    const normalisedIdentifier = insensitive && isNormalisedIdentifier(model, fieldName);

    if (insensitive && !normalisedIdentifier) {
      // Loud, and it names all three things an operator needs to act: which
      // query, which field, and what was actually done instead.
      console.warn(
        `[plugin-auth] Case-insensitive match requested on '${model}.${fieldName}' ` +
          `(operator '${operator}', better-auth \`Where.mode: 'insensitive'\`), but ` +
          `'${model}.${fieldName}' is not a normalised identifier field — the query is ` +
          `being answered CASE-SENSITIVELY, so a differently-cased value will not match. ` +
          `ObjectQL has no case-insensitive equality operator (\`$ieq\` is deliberately deferred ` +
          `until there is demonstrated pull for it). Normalised identifier fields: ` +
          `${Object.entries(NORMALISED_IDENTIFIER_FIELDS)
            .map(([m, fs]) => fs.map((f) => `${m}.${f}`).join(', '))
            .join(', ')} ` +
          `(packages/plugins/plugin-auth/src/objectql-adapter.ts).`,
      );
    }

    // Honour the caller's DECLARED mode: a `sensitive` (or absent) clause keeps
    // its comparand byte-for-byte, even on a normalised column. Folding case
    // unasked would answer a different question than the one put — the same
    // failure in the opposite direction.
    const value = normalisedIdentifier ? normaliseComparand(condition.value) : condition.value;

    switch (operator) {
      case 'eq':
        filter[fieldName] = value;
        break;
      case 'ne':
        filter[fieldName] = { $ne: value };
        break;
      case 'in':
        filter[fieldName] = { $in: value };
        break;
      case 'not_in':
        filter[fieldName] = { $nin: value };
        break;
      case 'gt':
        filter[fieldName] = { $gt: value };
        break;
      case 'gte':
        filter[fieldName] = { $gte: value };
        break;
      case 'lt':
        filter[fieldName] = { $lt: value };
        break;
      case 'lte':
        filter[fieldName] = { $lte: value };
        break;
      case 'starts_with':
        filter[fieldName] = { $startsWith: value };
        break;
      case 'ends_with':
        filter[fieldName] = { $endsWith: value };
        break;
      case 'contains':
        // [#5710] `$contains`, NOT `$regex`. better-auth's `contains` is a
        // LITERAL substring search (`Where.mode` defaults to `"sensitive"`, and
        // the value comes straight from a caller — `/admin/list-users`'
        // `searchValue`), while `$regex` puts that value in a PATTERN position.
        //
        // What the bare `$regex` did, per backend, to one `contains('a.b')`:
        //   - driver-memory: `new RegExp('a.b')` — `.` is a wildcard, so it
        //     matched `axb`; an unbalanced `(` in the value made the pattern
        //     illegal (a throw on the mingo path, a silent no-match on the
        //     reference matcher's).
        //   - driver-sql / -sqlite-wasm / -turso: compiled to a substring
        //     `LIKE '%a.b%'` — metacharacters literal.
        // One operator, two answers, and the divergence only shows up when the
        // app's tests run on the memory double and production runs SQL (#4706).
        //
        // `$contains` is in the spec's `FILTER_OPERATORS` and every backend
        // evaluates it as a literal substring (SQL side escapes `%`/`_`/`\` and
        // emits an explicit `ESCAPE`), which is exactly better-auth's meaning.
        // Case semantics follow the #5701 Q2=A ruling (`$contains` is
        // case-SENSITIVE at the contract layer; the per-driver alignment is
        // #5702's budget), which matches better-auth's own `mode: 'sensitive'`
        // default.
        //
        // This is also the last live producer of `$regex` — it is what
        // `driver-memory/src/filter-refusal.ts` means by "refusing it here would
        // break a live producer", and the reason #5702's loud refusal is ordered
        // after this flip.
        filter[fieldName] = { $contains: value };
        break;
      default: {
        // Unreachable for the vocabulary this adapter is compiled against —
        // `operator` narrows to `never` here, so a twelfth member appearing in
        // better-auth's `whereOperators` with no `case` above is a TYPE error at
        // the assignment below, caught by `pnpm --filter
        // @objectstack/plugin-auth typecheck` long before a query runs. At
        // RUNTIME the value is the real operator string, which is what gets
        // named in the message.
        const unhandled: never = operator;
        throw new Error(
          `[plugin-auth] Unsupported better-auth where operator ` +
            `'${String(unhandled)}' on field '${fieldName}'. ` +
            `Supported operators: ${SUPPORTED_WHERE_OPERATORS.join(', ')}. ` +
            `Translate it to an ObjectQL operator in convertWhere() ` +
            `(packages/plugins/plugin-auth/src/objectql-adapter.ts) — refusing ` +
            `the query rather than dropping the predicate, which would widen ` +
            `the result set instead of narrowing it.`,
        );
      }
    }
  }

  return filter;
}

// ---------------------------------------------------------------------------
// ObjectQL → better-auth error mapping
// ---------------------------------------------------------------------------

/**
 * ObjectQL's record-validator (packages/objectql/src/validation/record-validator.ts)
 * throws a `ValidationError` — `code: 'VALIDATION_FAILED'`, a human `.message`,
 * and per-field `.fields[]` — when an incoming insert/update payload fails
 * field-level validation (e.g. a non-URL `image` on `POST /api/v1/auth/update-user`).
 *
 * better-auth only maps its OWN `APIError`s to clean HTTP responses; any other
 * error thrown from an adapter method propagates to better-call's router as an
 * unhandled fault → a raw **500 with an empty body**, so the client never learns
 * why the write was rejected.
 *
 * This is the auth-path analogue of the REST data layer's `mapDataError`
 * (packages/rest/src/rest-server.ts): we detect the ObjectQL validation envelope
 * (by `code` / `name`, so plugin-auth needs no hard dependency on
 * `@objectstack/objectql` and cross-realm `instanceof` can't bite) and re-throw
 * it as a better-auth `APIError('BAD_REQUEST', …)`, giving the endpoint a 400
 * that carries the validation message plus per-field detail.
 */
function isObjectQLValidationError(
  err: unknown,
): err is { code?: string; name?: string; message?: string; fields?: unknown } {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; name?: unknown };
  return e.code === 'VALIDATION_FAILED' || e.name === 'ValidationError';
}

/**
 * An engine-level POLICY refusal — a `beforeUpdate`/`beforeInsert` guard that
 * refused the write itself, rather than a payload the validator disliked.
 *
 * Detected by the same duck-typing as above (`code`), and for the same reason:
 * the guards live in this package but throw a plain engine-shaped error so that
 * BOTH transports can map it — `mapDataError` gives the REST data routes a 403,
 * this gives the auth pipeline one. The concrete case is the break-glass
 * last-administrator ban guard (ADR-0135 D5.2, `last-admin-guard.ts`):
 * without this arm, an over-broad SCIM deprovision would be refused correctly
 * and then reported to the IdP as an opaque 500, which is the one thing a guard
 * whose whole product is an explanation must not do.
 */
function isEnginePolicyRefusal(err: unknown): err is { code?: string; message?: string } {
  if (!err || typeof err !== 'object') return false;
  return (err as { code?: unknown }).code === 'PERMISSION_DENIED';
}

/**
 * A declared READ FAULT — an engine-level guard that could not complete a read
 * its verdict depends on, and so refused the write without reaching one
 * (`SERVICE_UNAVAILABLE`, 503, ADR-0112). The concrete case is the
 * last-administrator guard's fail-closed envelope (`last-admin-guard.ts`,
 * `readFault`): without this arm its refusal reached better-auth's router as an
 * unhandled fault, a 500 with an empty body.
 *
 * Read by the declared `code` AND `status`, both, the way `mapDataError`'s
 * declared-5xx relay reads them for the REST data routes, so the two
 * transports answer the same engine error with the same status and code. The
 * engine's prose is not relayed, as that relay withholds a declared fault's:
 * the guard's message names the driver's own failure, which is for the server
 * log, not the caller.
 */
function isEngineReadFault(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; status?: unknown };
  return e.code === 'SERVICE_UNAVAILABLE' && e.status === 503;
}

/**
 * [#7724] A REFERENTIAL refusal — the engine's `cascadeDeleteRelations` found
 * dependent rows it may neither cascade nor null, so it vetoed the delete
 * (`DELETE_RESTRICTED`, 409, ADR-0112).
 *
 * The third shape in this file, and the one that shows why the set had to be
 * widened rather than left at two. The two arms above both map errors raised by
 * code that *knows about better-auth* — the record validator and this package's
 * own policy guards. A referential restrict is raised by the ENGINE, several
 * layers below, and carries neither signature; `rethrowAsBetterAuthError` fell
 * through to `throw err`, better-auth's router saw an unhandled fault, and the
 * admin caller got a **500 with an empty body** for a refusal the engine had
 * explained in full. The client is told nothing at all — not the status, not the
 * dependent object, not the remedy.
 *
 * Mapped HERE, at the adapter, rather than at the REST transport: this is the
 * seam where an engine error crosses into better-auth, so one arm covers every
 * better-auth endpoint that deletes through the adapter. `rest-server.ts`'s
 * `mapDataError` already maps the same code correctly for the generic data
 * routes and is deliberately untouched — the two transports map the one engine
 * error independently, exactly as they already do for the two arms above.
 *
 * The structured half of the envelope rides along unchanged (`developerMessage`
 * / `dependentObject` / `dependentCount`), for the reason #7307 gives at the
 * REST mapping: dropping the remedy at the transport moves the defect rather
 * than fixing it, and the fields disclose nothing the envelope did not carry.
 */
function isReferentialDeleteRestriction(
  err: unknown,
): err is {
  code?: string;
  message?: string;
  developerMessage?: string;
  dependentObject?: string;
  dependentCount?: number;
  dependents?: unknown;
} {
  if (!err || typeof err !== 'object') return false;
  return (err as { code?: unknown }).code === 'DELETE_RESTRICTED';
}

/**
 * [#24948] The per-table list an organization-delete refusal carries
 * (`dependents: [{ object, count }]`, the count absent where it is withheld),
 * re-read from the engine error so the wire 409 names every table, not only the
 * first. `undefined` for any other refusal, which carries no list.
 */
function wireDependents(raw: unknown): Array<{ object: string; count?: number }> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Array<{ object: string; count?: number }> = [];
  for (const d of raw) {
    const object = (d as { object?: unknown } | null)?.object;
    if (typeof object !== 'string' || object === '') continue;
    const count = (d as { count?: unknown }).count;
    out.push(typeof count === 'number' ? { object, count } : { object });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * [#46607] Is `err` the driver's refusal of a value it cannot compare, such as a
 * token or a slug with a NUL character on PostgreSQL? It is answered in words of
 * this adapter's own: a caller of these doors may not be signed in.
 */
function isUnreadableComparandRefusal(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown } | null | undefined;
  return e?.code === 'INVALID_FILTER' && e.status === 400;
}

/**
 * Re-throw `err` as a better-auth `APIError` when it is an ObjectQL validation
 * failure (400), a value the database cannot compare (400), an engine policy
 * refusal (403), a referential delete restriction (409) or a declared engine
 * read fault (503); otherwise re-throw it verbatim. Always throws — the return type is `never`.
 */
async function rethrowAsBetterAuthError(err: unknown): Promise<never> {
  if (isObjectQLValidationError(err)) {
    const { APIError } = await import('better-auth/api');
    const fields = (err as { fields?: unknown }).fields;
    throw new APIError('BAD_REQUEST', {
      message:
        typeof err.message === 'string' && err.message.trim()
          ? err.message
          : 'Validation failed',
      code: 'VALIDATION_FAILED',
      ...(Array.isArray(fields) ? { fields } : {}),
    });
  }
  if (isUnreadableComparandRefusal(err)) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('BAD_REQUEST', { message: 'A value in this request cannot be looked up. Correct it and send the request again.', code: 'INVALID_FILTER' });
  }
  if (isEnginePolicyRefusal(err)) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('FORBIDDEN', {
      message:
        typeof err.message === 'string' && err.message.trim()
          ? err.message
          : 'Permission denied',
      code: 'PERMISSION_DENIED',
    });
  }
  if (isEngineReadFault(err)) {
    const { APIError } = await import('better-auth/api');
    const apiErr = new APIError('SERVICE_UNAVAILABLE', {
      message:
        'This request could not be completed: the data store could not answer a read it depends on. ' +
        'This is a server-side outage, not a refusal of the request: retry once the data store is reachable.',
      code: 'SERVICE_UNAVAILABLE',
    });
    (apiErr as { cause?: unknown }).cause = err;
    throw apiErr;
  }
  if (isReferentialDeleteRestriction(err)) {
    const { APIError } = await import('better-auth/api');
    throw new APIError('CONFLICT', {
      message:
        typeof err.message === 'string' && err.message.trim()
          ? err.message
          : 'Cannot delete: dependent records exist',
      code: 'DELETE_RESTRICTED',
      ...(typeof err.developerMessage === 'string' && err.developerMessage.length > 0
        ? { developerMessage: err.developerMessage }
        : {}),
      ...(err.dependentObject ? { dependentObject: err.dependentObject } : {}),
      ...(typeof err.dependentCount === 'number' ? { dependentCount: err.dependentCount } : {}),
      ...(wireDependents(err.dependents) ? { dependents: wireDependents(err.dependents) } : {}),
    });
  }
  throw err;
}

/**
 * Wrap every function-valued method of a better-auth adapter so an ObjectQL
 * `ValidationError` (400), a value the database cannot compare (400), an engine
 * policy refusal (403), a referential delete restriction (409, #7724) or a declared engine read fault (503) thrown
 * from the underlying engine surfaces as an `APIError` instead of an opaque 500. Non-function properties pass
 * through untouched, and every error that carries none of those signatures is
 * re-thrown verbatim.
 */
export function withValidationErrorMapping<A extends Record<string, any>>(adapter: A): A {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(adapter)) {
    out[key] =
      typeof value === 'function'
        ? async (...args: any[]) => {
            try {
              return await value(...args);
            } catch (err) {
              await rethrowAsBetterAuthError(err); // always throws
            }
          }
        : value;
  }
  return out as A;
}

// ---------------------------------------------------------------------------
// Adapter factory
// ---------------------------------------------------------------------------

/**
 * Wrap a data engine so its operations run as SYSTEM against the identity
 * tables — injecting `context.isSystem: true` (merged; any caller-supplied
 * context still wins on other keys). better-auth is the identity AUTHORITY: it
 * has already authenticated the session and scopes every query/write by its OWN
 * where-clauses (e.g. member.userId = session.user).
 *
 * READS run as system so a deployment's control-plane org-scope read hook —
 * which keys off the CALLER's user id — doesn't filter these caller-context-less
 * adapter reads of sys_member / sys_organization down to zero (which would make
 * `organization.list()` return no orgs for a real member).
 *
 * WRITES (`update` / `insert` / `delete`) also run as system (#3164). Several
 * identity columns are declared `readonly` on their schema — `sys_user.email`
 * (change-email), `banned` / `ban_reason` / `ban_expires` (admin ban) — and the
 * static-`readonly` UPDATE strip (#2948) runs on any NON-system update. Since
 * the adapter carries no caller context, `!ctx?.isSystem` was TRUE and the strip
 * silently DROPPED better-auth's own writes to those columns (change-email /
 * ban would return success but never persist). Marking the adapter's writes
 * system exempts them — correct, because these ARE the identity authority's own
 * writes; user-context writes to `managedBy: 'better-auth'` tables are already
 * rejected upstream by the identity write guard (ADR-0092 D2), so this path only
 * ever carries better-auth's internal writes.
 *
 * WRITES additionally carry `attributedUserId` when an auth request is in scope
 * (#4586) — the human whose click better-auth is executing. That is the
 * ATTRIBUTION half and nothing more: `isSystem` remains the AUTHORIZATION half,
 * unconditionally, so what a write may touch is byte-for-byte what it could
 * touch before. Reads never carry it — attribution describes a change, and a
 * read changes nothing.
 */
export function withSystemContext(engine: IDataEngine): IDataEngine {
  const e = engine as any;
  const asSystem = (q: any) => ({ ...(q ?? {}), context: { isSystem: true, ...(q?.context ?? {}) } });
  // The attributed human is spread FIRST so an explicit caller-supplied context
  // still wins on every key — the same precedence `isSystem` already had.
  // The context is the one `authSystemWriteContext()` builds for every
  // better-auth-owned write: the attributed human, the administrator
  // impersonating them on an impersonation session, and a forwarded AI agent's
  // client ([ADR-0090 D10 rule 5, #28367]), so the audit row records each side.
  // Inside a SCIM protocol request it is the verified connection instead, as
  // the service principal `actor: 'svc:scim:CONNECTION_ID'` with no human
  // ([#30960]; `ScimRequestScope.connectionId` says how it reaches here).
  const asAttributedSystem = async (q: any) => ({
    ...(q ?? {}),
    context: { ...(await authSystemWriteContext()), ...(q?.context ?? {}) },
  });
  return {
    insert: async (m: string, d: any, o?: any) => e.insert(m, d, await asAttributedSystem(o)),
    update: async (m: string, d: any, o?: any) => e.update(m, d, await asAttributedSystem(o)),
    delete: async (m: string, q?: any) => e.delete(m, await asAttributedSystem(q)),
    find: (m: string, q?: any) => e.find(m, asSystem(q)),
    findOne: (m: string, q?: any) => e.findOne(m, asSystem(q)),
    count: (m: string, q?: any) => e.count(m, asSystem(q)),
  } as unknown as IDataEngine;
}

/**
 * @deprecated Renamed to {@link withSystemContext} (#3164) now that writes are
 * system-scoped too, not only reads. Kept as an alias for one release so
 * external callers / in-flight imports don't break.
 */
export const withSystemReadContext = withSystemContext;

/**
 * Create an ObjectQL adapter **factory** for better-auth.
 *
 * Uses better-auth's official `createAdapterFactory` so that model-name and
 * field-name transformations (declared via `modelName` / `fields` in the
 * betterAuth config) are applied **automatically** before any data reaches
 * ObjectQL. This eliminates the need for manual camelCase ↔ snake_case
 * conversion inside the adapter.
 *
 * The returned value is an `AdapterFactory` – a function of type
 * `(options: BetterAuthOptions) => DBAdapter` – which is the shape expected
 * by `betterAuth({ database: … })`.
 *
 * @param dataEngine - ObjectQL data engine instance
 * @returns better-auth AdapterFactory
 */
export interface ObjectQLAdapterFactoryOptions {
  /**
   * Called after every successful `create`, with the protocol object name and
   * the row the engine returned, before `create` resolves — so it runs inside
   * the better-auth endpoint call that wrote the row, ahead of any later write
   * of that call. Awaited; a throw is swallowed (bookkeeping must never fail a
   * write that landed). The AuthManager uses it to know which user the current
   * request created without reading the row back (ADR-0093 D7).
   */
  onRecordCreated?: (objectName: string, row: Record<string, unknown>) => void | Promise<void>;
  /**
   * [#42430] The manager's session read cache (`session-read-cache.ts`), or
   * `undefined` for the uncached path. Consulted only by the session-by-token
   * read with its user, and only inside a "who is calling" read.
   */
  sessionReadCache?: SessionReadCache;
}

export function createObjectQLAdapterFactory(
  rawDataEngine: IDataEngine,
  factoryOptions: ObjectQLAdapterFactoryOptions = {},
) {
  const dataEngine = withSystemContext(rawDataEngine);
  // [#8009] The OIDC `clientSecret` seam needs the engine's PRIVILEGED secret
  // dereference, which `withSystemContext` deliberately does not carry (it
  // exposes the CRUD verbs only). `resolveSecretField` is a separately-named
  // privileged verb for exactly that reason (#7823), so it comes off the raw
  // engine. See `sso-client-secret.ts` for why the seam sits here at all.
  const secretEngine = rawDataEngine as unknown as SecretResolvingEngine;
  // [#7823, #7987] Same access rule for the internal-field readback seam:
  // `resolveInternalField` (#8118) is the privileged batch accessor that
  // recovers `sys_session.token` and `sys_account`'s OAuth token columns after
  // the engine's `internal: true` read strip, so better-auth's lifecycle
  // routes (revoke-other-sessions, sliding-expiry refresh, expired-session
  // cleanup) and its token-exchange routes (/get-access-token, /account-info,
  // /refresh-token) see the row whole while the generic data API does not.
  // See `internal-field-readback.ts`.
  const internalFieldEngine = rawDataEngine as unknown as InternalFieldResolvingEngine;
  // Field-name bridging for better-auth plugins the auth manager passes no
  // `schema` option (@better-auth/sso, @better-auth/scim — NOT "plugins that
  // expose no `schema` option": sso accepts one as of 1.7.1, #8224): when a
  // model is remapped via AUTH_MODEL_TO_PROTOCOL,
  // its camelCase model fields are also converted to snake_case columns on the
  // way in and back to camelCase on the way out. SCOPED by `objectName !== model`
  // so core / schema-declared models are byte-for-byte untouched.
  const camelToSnake = (s: string): string => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
  const snakeToCamel = (s: string): string => s.replace(/_([a-z])/g, (_m, c) => c.toUpperCase());
  const remapKeys = (obj: Record<string, any>, fn: (k: string) => string): Record<string, any> => {
    const out: Record<string, any> = {};
    for (const k of Object.keys(obj)) out[fn(k)] = obj[k];
    return out;
  };
  const remapWhere = (where: CleanedWhere[]): CleanedWhere[] =>
    where.map((c) => ({ ...c, field: camelToSnake(c.field) }));

  // [#3653] NATIVE transactions, SCOPED to SCIM protocol requests. Stable
  // `@better-auth/scim` refuses to mount on an adapter whose `transaction` is
  // the factory's sequential fallback (`assertNativeSCIMTransactions` reads
  // `adapterConfig.transaction` and demands a function) — provisioning
  // multi-writes must be atomic. The implementation is ObjectQL's own
  // `engine.transaction()`: it publishes the handle into the engine's AMBIENT
  // transaction store (ADR-0034), so every engine call the raw methods below
  // make inside the callback automatically binds to the same
  // connection/rollback scope — the trx adapter handed to the callback is
  // therefore the SAME wrapped adapter, captured at factory time below.
  //
  // ⚠️ The scoping is load-bearing, measured twice, not a hedge. better-auth
  // wraps its OWN whole request flows in `adapter.transaction` too
  // (`runWithTransaction` — sign-in/sign-up included), and two unscoped
  // variants each broke a measured surface:
  //  - `require: true` (fail closed on non-transactional drivers) 500'd every
  //    sign-up on the memory engine — 275 plugin-auth tests red;
  //  - unconditional real transactions starved the single-connection sqlite
  //    pools: the dogfood showcase boot deadlocked on `Acquire connection
  //    error` until the 180s hook timeout, in CI and reproduced locally.
  // Core better-auth flows never had native DB transactions here (the factory
  // default is the sequential as-is fallback), so they KEEP that historical
  // posture; the real transaction opens exactly where upstream's assertion
  // demands it — inside a SCIM protocol request (`/scim/v2/*`), the scope
  // `AuthManager.handleRequest` opens with `scimRequestScope.run(...)` around
  // the whole request. ⚠️ It was once stamped with `enterWith` inside the
  // `verifyBearerToken` callback and never reached this seam: an `enterWith`
  // marks only the async resource it runs in and that resource's descendants,
  // and the vendor resumes the endpoint handler from a continuation captured
  // before the verifier ran — measured on 1.7.2 as zero engine transactions
  // across POST + PATCH /Users while the mount-time assertion stayed green.
  // The scope is therefore pinned at RUN time (`scim-transaction-scope.test.ts`:
  // a SCIM mutation observed to call `engine.transaction`). Remaining
  // declared degrades on that path: an engine with no `transaction` API runs
  // the callback directly, and a driver without `beginTransaction` follows
  // the engine's ADR-0119 D1 warn-once degrade.
  let wrappedAdapter: unknown = null;
  // better-auth's `secondaryStorage` (set only on a host-built `authInstance`;
  // the host session store option is retired) and the verification store's identifier
  // setting, read off the options better-auth builds this adapter with
  // (below): a credential write ends the reset tokens' cache entries with
  // their rows, and is refused where identifiers are not kept plain
  // (`credential-change-ends-reset-tokens.ts`).
  let resetTokenCache: ResetTokenCache | undefined;
  let resetTokenIdentifierStorage: unknown;
  const endResetTokens = (objectName: string, payload: unknown, targets: readonly unknown[]) =>
    endResetTokensOnCredentialWrite(dataEngine as never, objectName, payload, targets, {
      cache: resetTokenCache,
      internalFieldEngine,
      identifierStorage: resetTokenIdentifierStorage,
    });
  const engineWithTx = rawDataEngine as unknown as {
    transaction?<T>(
      cb: (trxCtx: unknown, info: unknown) => Promise<T>,
      baseContext?: unknown,
      opts?: { require?: boolean },
    ): Promise<T>;
  };

  // [#40648] The body of the adapter's `findOne`, hoisted so the session read
  // below can issue the user read through the SAME code path the factory's
  // fallback join would take (every read-side seam applied, the same row
  // shape back).
  const findOneRow = async <T>(model: string, asked: CleanedWhere[], select?: string[]): Promise<T | null> => {
      const objectName = resolveProtocolName(model);
      const bridged = objectName !== model;
      // At a SAML ACS only: the account lookup asks for the provider's
      // stable account key, not the NameID (`sso-saml-account-key.ts`).
      const where = samlAccountKeyWhere(objectName, asked);
      const filter = convertWhere(model, bridged ? remapWhere(where) : where);
      let fields = bridged && select ? select.map(camelToSnake) : select;
      // [#7732] A projection that omits `revoked_at` would make every row look
      // live to the tombstone rule. Ask for it, then drop it again below if
      // the caller did not.
      const revokedAtIsBorrowed =
        objectName === SystemObjectName.SESSION &&
        Array.isArray(fields) &&
        fields.length > 0 &&
        !fields.includes('revoked_at');
      if (revokedAtIsBorrowed) fields = [...(fields as string[]), 'revoked_at'];

      const result = await dataEngine.findOne(objectName, { where: filter, fields });
      if (!result) return null;
      // [#7732] A revoked session is not a session — see `session-tombstone.ts`.
      if (await hideRevokedSessionRow(objectName, result)) return null;
      if (revokedAtIsBorrowed) delete (result as Record<string, unknown>).revoked_at;
      // [#7823, #7987] Session and account rows come back missing their
      // credential columns off the engine's generic read path
      // (`internal: true`); better-auth reads `session.token` back off this
      // result to re-sign cookies, refresh, sign out and revoke, and reads
      // `account.{accessToken,refreshToken,idToken}` back off it to answer
      // and refresh OAuth tokens. Re-attach them through the privileged
      // accessor. The projection guard uses the CALLER's select, not the
      // tombstone-borrowed one above.
      //
      // [#21197] FIRST, before the client-secret injection below: that
      // injection parses `sys_sso_provider.oidc_config` off this row, and
      // the blob is itself `internal` now — injecting into a row the strip
      // emptied would find nothing to inject into.
      //
      // [#24061] The read's own `where` rides along: a column the read was
      // keyed on (the session lookup by `token`) is answered from it, so
      // only columns the caller cannot already know cost a privileged read.
      await reattachInternalFieldsOnRead(
        internalFieldEngine,
        objectName,
        result,
        bridged && select ? select.map(camelToSnake) : select,
        bridged ? remapWhere(where) : where,
      );
      // [#8009] Read half — MANDATORY. `/sso/callback` reads the provider back
      // and authenticates to the IdP with the plaintext; encrypt-on-write
      // without this breaks every federated login.
      await injectClientSecretOnRead(secretEngine, objectName, result);
      // The vendor reads `oidcConfig.allowIdpInitiated`; the column answers it.
      applyIdpInitiatedToOidcConfigOnRead(objectName, result);
      applyUserInfoOptOutOnRead(objectName, result);
      // At a SAML ACS only: an unmapped member reads the standard claim its
      // assertion carries (`sso-saml-standard-claims.ts`). Not on the write
      // echoes below, which no sign-in reads a mapping from.
      applyStandardSamlClaimsOnRead(objectName, result);
      // [#18728] Ruling C's producer half: `sys_organization.metadata` is a
      // text column holding JSON, and better-auth decodes it on its two
      // write echoes only. Decode it here so all four READ routes
      // (`set-active`, `get-full-organization`, `delete`, `list` — every one
      // of them reaches the row through this verb, `list` via the factory's
      // fallback join) serve the object `OrganizationSchema` declares.
      // ⛔ Deliberately NOT in `create` / `update`: see
      // `organization-metadata-decode.ts`.
      decodeOrganizationMetadataOnRead(objectName, result as Record<string, unknown>);
      const norm = normaliseLegacyDates(model, result);
      return (bridged ? remapKeys(norm, snakeToCamel) : norm) as T;
  };

  // [#40648] Which user a session token named last time (`session-user-prefetch.ts`),
  // one store per adapter instance.
  const sessionUserPrefetch = createSessionUserPrefetch();

  /**
   * [#40648] The session-by-token read with its user, in one round when the
   * token resolved before. See `session-user-prefetch.ts` for what the hint
   * is, why it is not a session cache (ADR-0127 D7), and what the user read
   * can reveal.
   *
   * ⚠️ The session row is read exactly as without a hint, through
   * {@link findOneRow}, and decides everything: no row (unknown, revoked,
   * tombstoned) answers `null` whatever was prefetched; a row naming another
   * user than the hint discards the prefetched row and reads the named user,
   * which is the serial path. The prefetched row is used only when the fresh
   * session names the hinted id and the row read back carries that id.
   */
  const findSessionWithUser = async (
    model: string,
    where: CleanedWhere[],
    join: SessionUserJoin,
  ): Promise<Record<string, unknown> | null> => {
    const token = where[0]!.value as string;
    // [#42430] A "who is calling" read is answered from the manager's cache
    // when every serving condition holds (`session-read-cache.ts`); a miss
    // reads below exactly as before and keeps the answer.
    const cache = factoryOptions.sessionReadCache && inCacheableSessionRead() ? factoryOptions.sessionReadCache : undefined;
    if (cache) {
      const served = cache.serve(token);
      if (served) return served;
    }
    const opening = cache?.open(token);
    const userWhere = (id: string): CleanedWhere[] => [{ field: 'id', value: id, operator: 'eq', connector: 'AND' } as CleanedWhere];
    const hint = sessionUserPrefetch.hintFor(token);
    // Settled into a value on both arms, so a session read that throws or
    // answers nothing never leaves a rejected promise behind.
    const prefetched = hint === undefined
      ? undefined
      : findOneRow<Record<string, unknown>>(join.userModel, userWhere(hint)).then(
        (row) => ({ row }),
        () => ({ row: undefined }),
      );
    const session = await findOneRow<Record<string, unknown>>(model, where);
    if (!session) {
      sessionUserPrefetch.forget(token);
      cache?.forget(token);
      return null;
    }
    const named = session[join.from] ?? session.userId ?? session.user_id;
    if (named === undefined || named === null || named === '') {
      // The fallback join answers `null` for a session naming no user; so does this.
      return { ...session, [join.userModel]: null };
    }
    const userId = String(named);
    let user: Record<string, unknown> | null | undefined;
    if (prefetched && hint === userId) {
      const { row } = await prefetched;
      if (row && String(row.id) === userId) user = row;
    }
    if (user === undefined) user = await findOneRow<Record<string, unknown>>(join.userModel, userWhere(userId));
    sessionUserPrefetch.remember(token, userId);
    const answer = { ...session, [join.userModel]: user ?? null };
    if (cache && opening && user && session.id != null && session.id !== '') cache.store(opening, answer, String(session.id), userId);
    return answer;
  };
  const factory = createAdapterFactory({
    config: {
      adapterId: 'objectql',
      // We let better-auth handle Date↔string and boolean↔0/1 conversion so
      // that values land in the underlying SQL driver as primitive strings
      // and integers. Some drivers (e.g. libsql over the HTTP transport)
      // otherwise mangle `Date` objects into `"<epoch>.0"` strings that
      // break the client-side session parser.
      supportsBooleans: false,
      supportsDates: false,
      supportsJSON: true,
      transaction: async <R,>(cb: (trx: never) => Promise<R>): Promise<R> => {
        if (!wrappedAdapter) {
          // Cannot happen through betterAuth({ database }) — the factory runs
          // before any plugin can ask for a transaction — but fail loudly
          // rather than hand the callback a null adapter.
          throw new Error('[objectql-adapter] transaction requested before the adapter was constructed');
        }
        // Non-SCIM better-auth flows keep their historical sequential
        // behaviour — see the #3653 scoping note above for the two measured
        // breakages that make this conditional load-bearing.
        if (!inScimRequestScope()) return cb(wrappedAdapter as never);
        if (typeof engineWithTx.transaction !== 'function') {
          // Declared degrade (see the #3653 note above): no transaction API
          // on this engine — run directly, as the factory fallback would.
          return cb(wrappedAdapter as never);
        }
        return engineWithTx.transaction(async () => cb(wrappedAdapter as never));
      },
    },
    adapter: ({ getFieldName }) => withValidationErrorMapping({
      create: async <T extends Record<string, any>>(
        { model, data, select: _select }: { model: string; data: T; select?: string[] },
      ): Promise<T> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const payload = normaliseIdentifierWrite(model, data);
        // At a SAML ACS only: an account of a provider that keys on a stable
        // attribute is made with that key, not the NameID
        // (`sso-saml-account-key.ts`).
        const row = samlAccountKeyOnCreate(objectName, bridged ? remapKeys(payload, camelToSnake) : payload);
        // [#8009] Registration write door #1. Lift the OIDC `clientSecret` out
        // of the cleartext JSON blob into the `secret`-typed column so the
        // ENGINE encrypts it; `oidc_config` keeps everything else.
        liftClientSecretForWrite(objectName, row);
        // The provider's IdP-initiated toggle lives on its own column, never
        // in the blob (`sso-sign-in-options.ts`).
        stripIdpInitiatedFromOidcConfigOnWrite(objectName, row);
        restoreUserInfoEndpointOnWrite(objectName, row);
        // [#7725] `sys_member` declares `{organization_id, user_id}` unique, and
        // the platform auto-binds every user at sign-up (ADR-0093 D1/D2), so
        // better-auth's accept-invitation `createMember` collides on a pair that
        // by declaration IS the membership it is trying to create. Adopt that row
        // instead of minting a second one. Returns `null` for every other case —
        // other object, unidentifiable pair, no existing row — and then this is a
        // plain insert, byte for byte as before. See `adopt-membership.ts` for
        // why the seam is here and what adoption does to the role.
        // A password set on an account the user did not hold ends the user's
        // other reset tokens first (`credential-change-ends-reset-tokens.ts`).
        await endResetTokens(objectName, row, [row]);
        const adopted = await adoptExistingMembership(dataEngine as any, objectName, row);
        // A reset link's row refused as a duplicate is a veto, not a 500
        // (`reset-request-duplicate-refusal.ts`).
        // An organization or invitation recorded since the vendor looked for one
        // is the vendor's own refusal, and so is a team whose name is taken
        // (`create-recorded-first.ts`).
        const result = adopted ?? (await insertOrVetoResetLink(objectName, row, () =>
          insertUnlessRecorded(dataEngine as unknown as RecordedFirstReader, objectName, row, () => dataEngine.insert(objectName, row))));
        if (result === null) return null as unknown as T;
        if (factoryOptions.onRecordCreated && result && typeof result === 'object') {
          try {
            await factoryOptions.onRecordCreated(objectName, result as Record<string, unknown>);
          } catch {
            // Bookkeeping only — the row landed and the write stands.
          }
        }
        const norm = normaliseLegacyDates(model, result);
        return (bridged ? remapKeys(norm, snakeToCamel) : norm) as T;
      },

      // [#40648] `join` is honoured for exactly one shape, the session-by-token
      // read with its user (`findSessionWithUser`); for every other join this
      // returns the row without the joined key, and the factory runs its own
      // fallback query, as it did before `advanced.database.joins` was on.
      findOne: async <T>(
        { model, where, select, join }: { model: string; where: CleanedWhere[]; select?: string[]; join?: any },
      ): Promise<T | null> => {
        const sessionUser = sessionUserJoinOf(resolveProtocolName(model), where, select, join);
        if (sessionUser) return (await findSessionWithUser(model, where, sessionUser)) as T | null;
        return findOneRow<T>(model, where, select);
      },

      findMany: async <T>(
        { model, where: asked, limit, offset, sortBy, join: _join }: {
          model: string; where?: CleanedWhere[]; limit: number;
          offset?: number; sortBy?: { field: string; direction: 'asc' | 'desc' }; join?: any;
        },
      ): Promise<T[]> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        // Same as `findOne`: the vendor's `findAccountOwnerByKey` reads here.
        const where = asked ? samlAccountKeyWhere(objectName, asked) : asked;
        // A read of sessions is asked for the ones still held (`session-tombstone.ts`).
        const filter = await withoutRevokedSessions(
          objectName,
          where ? convertWhere(model, bridged ? remapWhere(where) : where) : {},
        );

        // better-auth's factory maps the names in `where`, `data` and `select`
        // to the object's declared columns before this adapter runs, and hands
        // the model name already mapped — but it leaves the sort name for the
        // adapter to name, so it arrives as the vendor's own field key (e.g.
        // `createdAt`). Name the sort column as the object declares it through
        // the vendor's `getFieldName`, so `find` is asked to order by a column
        // the object holds; the bridge below still applies where the model
        // name itself was not mapped.
        const orderBy = sortBy
          ? [{
              field: bridged
                ? camelToSnake(getFieldName({ model, field: sortBy.field }))
                : getFieldName({ model, field: sortBy.field }),
              order: sortBy.direction as 'asc' | 'desc',
            }]
          : undefined;

        // [#42399] Every declared column but the formula fields, which
        // better-auth never reads and which cost a store round when one reads
        // through a reference (`adapter-read-projection.ts`).
        const fields = readProjectionWithoutFormulas(rawDataEngine, objectName);
        const found = await dataEngine.find(objectName, {
          where: filter,
          limit: limit || 100,
          offset,
          orderBy,
          ...(fields ? { fields } : {}),
        });
        // [#7732] A revoked session is not a session — see `session-tombstone.ts`.
        const results = await filterRevokedSessionRows(objectName, found);
        // [#7823, #7987] Same readback, batched over the whole result. This is
        // the read `revoke-other-sessions` filters by `session.token`, where a
        // token-less row set made it answer `200 {status:true}` while revoking
        // nothing (measured) — and it is ALSO the read better-auth's
        // `internalAdapter.findAccounts(userId)` issues, which feeds every
        // OAuth token-exchange route. One privileged read serves the page per
        // column (#8118's batch shape); this verb has no projection, so no
        // guard is needed. [#21197] Before the injection below, for the same
        // ordering reason as `findOne`.
        await reattachInternalFieldsOnRead(internalFieldEngine, objectName, results);
        // [#8009] Same read half, per row — better-auth reaches the provider
        // through findMany as well as findOne.
        for (const r of results) {
          await injectClientSecretOnRead(secretEngine, objectName, r);
          applyIdpInitiatedToOidcConfigOnRead(objectName, r);
          applyUserInfoOptOutOnRead(objectName, r);
          applyStandardSamlClaimsOnRead(objectName, r);
        }

        return results.map((r) => {
          // [#18728] Same producer half as `findOne` above — an organization
          // page serves the decoded object too.
          decodeOrganizationMetadataOnRead(objectName, r as Record<string, unknown>);
          const norm = normaliseLegacyDates(model, r as Record<string, any>);
          return bridged ? remapKeys(norm, snakeToCamel) : norm;
        }) as T[];
      },

      count: async (
        { model, where: asked }: { model: string; where?: CleanedWhere[] },
      ): Promise<number> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const where = asked ? samlAccountKeyWhere(objectName, asked) : asked;
        const filter = where ? convertWhere(model, bridged ? remapWhere(where) : where) : {};
        return await dataEngine.count(objectName, { where: filter });
      },

      update: async <T>(
        { model, where, update }: { model: string; where: CleanedWhere[]; update: T },
      ): Promise<T | null> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const filter = convertWhere(model, bridged ? remapWhere(where) : where);

        // ObjectQL requires an ID for updates – find the record first
        const record = await dataEngine.findOne(objectName, { where: filter });
        if (!record) return null;

        const normalised = normaliseIdentifierWrite(model, update as any);
        const patch = bridged ? remapKeys(normalised, camelToSnake) : normalised;
        // [#8009] Write door #2 — `/sso/update-provider`. A create-only seam
        // would encrypt at registration and then write cleartext back on the
        // first config edit, leaving a column that only LOOKS protected.
        liftClientSecretForWrite(objectName, patch);
        stripIdpInitiatedFromOidcConfigOnWrite(objectName, patch);
        restoreUserInfoEndpointOnWrite(objectName, patch);
        // [#17440] Write door #2 again, for a different column. Account
        // identity is `(provider_id, account_id)` since better-auth 1.7.3, and
        // no column records which IdP vouched for a row — so re-pointing a
        // provider at a new issuer while accounts are still bound to it can
        // hand the new IdP's subject the old IdP's account. This is the LAST
        // moment at which the two are still distinguishable.
        await refuseIssuerRepointWithLiveBindings(
          dataEngine as never,
          objectName,
          record as Record<string, unknown>,
          patch as Record<string, unknown>,
        );
        // A password change ends the account holder's other reset tokens
        // before it lands (`credential-change-ends-reset-tokens.ts`).
        await endResetTokens(objectName, patch, [record]);
        // [#42235] A cause never outlives the ban it was written with: a
        // write of the ban state that names no cause clears it (`user-ban-write.ts`).
        // A team renamed to a name its organization already uses is refused
        // as on a create (`create-recorded-first.ts`).
        const result = await teamWriteUnlessNameTaken(
          dataEngine as unknown as RecordedFirstReader,
          objectName,
          { ...record, ...patch, id: record.id },
          () => dataEngine.update(objectName, {
            ...withBanCauseCleared(objectName, patch, record),
            id: record.id,
          }),
        );
        // [#16231] The payload carries the resolved `id` and no `where`, so
        // the engine dispatches `by-id` and answers the record or `null`. The
        // `number` limb of the declared union is the predicate path's affected
        // count, unreachable from here — refused rather than coerced, so this
        // adapter never hands `normaliseLegacyDates` a count shaped as a row.
        if (!result || typeof result === 'number') return null;
        // [#8009] Read half on the write echo too. `/sso/update-provider` takes
        // the provider it merges into from THIS answer (`lockSSOProviderRow`
        // is an `update`), not from a `findOne`: with the secret lifted to its
        // encrypted column, an echo without the read half hands the vendor a
        // blob with no `clientSecret`, and every update carrying an
        // `oidcConfig` — a mapping-only edit included — is refused "clientSecret
        // is required". Same two read halves as `findOne`, same order.
        await injectClientSecretOnRead(secretEngine, objectName, result);
        applyIdpInitiatedToOidcConfigOnRead(objectName, result);
        applyUserInfoOptOutOnRead(objectName, result);
        const norm = normaliseLegacyDates(model, result);
        return (bridged ? remapKeys(norm, snakeToCamel) : norm) as T;
      },

      updateMany: async (
        { model, where, update }: { model: string; where: CleanedWhere[]; update: Record<string, any> },
      ): Promise<number> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const filter = convertWhere(model, bridged ? remapWhere(where) : where);

        // Sequential updates: ObjectQL requires an ID per update
        const records = await findEveryNamed(dataEngine, objectName, filter);
        const normalised = normaliseIdentifierWrite(model, update);
        const patch = bridged ? remapKeys(normalised, camelToSnake) : normalised;
        // [#8009] Write door #3. Same column, same rule — a bulk edit must not
        // be the one path that writes the secret back in cleartext.
        liftClientSecretForWrite(objectName, patch);
        stripIdpInitiatedFromOidcConfigOnWrite(objectName, patch);
        restoreUserInfoEndpointOnWrite(objectName, patch);
        // `internalAdapter.updatePassword` is this door: the password change
        // ends each targeted holder's other reset tokens before any row lands
        // (`credential-change-ends-reset-tokens.ts`).
        await endResetTokens(objectName, patch, records);
        for (const record of records) {
          // [#17440] Same rule on the bulk door — a re-point smuggled through
          // `updateMany` is the same re-point.
          await refuseIssuerRepointWithLiveBindings(
            dataEngine as never,
            objectName,
            record as Record<string, unknown>,
            patch as Record<string, unknown>,
          );
          // [#42235] Same rule on the bulk door, row by row (`user-ban-write.ts`).
          await dataEngine.update(objectName, { ...withBanCauseCleared(objectName, patch, record), id: record.id });
        }
        return records.length;
      },

      delete: async (
        { model, where }: { model: string; where: CleanedWhere[] },
      ): Promise<void> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const filter = convertWhere(model, bridged ? remapWhere(where) : where);

        const record = await dataEngine.findOne(objectName, { where: filter });
        if (!record) return;

        // [#7732] An interactive revoke ends the session by stamping it, not by
        // deleting it — see `session-tombstone.ts` for the ledger and the seam.
        if (!(await reconcileSessionDelete(dataEngine, objectName, record))) return;

        await dataEngine.delete(objectName, { where: { id: record.id } });
      },

      deleteMany: async (
        { model, where }: { model: string; where: CleanedWhere[] },
      ): Promise<number> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const filter = await withoutRevokedSessions(objectName, convertWhere(model, bridged ? remapWhere(where) : where));

        // A door that ends every session an account holds also ends the ones
        // it opened as others — see `user-session-sweep-ends-opened-as.ts`.
        await endOpenedAsOnUserSessionSweep(dataEngine as never, objectName, where);

        const found = await dataEngine.find(objectName, { where: filter });
        // [#7732] Same rule, per row: a matched session the platform has
        // already tombstoned is left exactly as it is.
        const records = await filterRevokedSessionRows(objectName, found);
        for (const record of records) {
          if (!(await reconcileSessionDelete(dataEngine, objectName, record))) continue;
          await dataEngine.delete(objectName, { where: { id: record.id } });
        }
        return records.length;
      },

      // Single-row consume (better-auth 1.7+): find the guarded row, delete it
      // by id, and return it. A single-use auth value is redeemed at most
      // once, even across processes sharing a database — the row goes back
      // only to the call whose own delete removed it (`removedByThisDelete`),
      // and every other call is answered `null`, as better-auth's `consumeOne`
      // contract requires.
      consumeOne: async <T>(
        { model, where }: { model: string; where: CleanedWhere[] },
      ): Promise<T | null> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const filter = convertWhere(model, bridged ? remapWhere(where) : where);

        const record = await dataEngine.findOne(objectName, { where: filter });
        if (!record) return null;
        // [#21197] The consumed row is handed BACK to better-auth, which reads
        // its credential column off it — reset-password takes the user id from
        // `verification.value` of exactly this row — so it is re-attached
        // like every other read this adapter returns. Before the delete: the
        // privileged accessor reads the stored row, and after the delete
        // there is none.
        await reattachInternalFieldsOnRead(internalFieldEngine, objectName, record);
        const deletion = dataEngine.delete(objectName, { where: { id: record.id } });
        if (!(await removedByThisDelete(deletion, objectName))) return null;
        const norm = normaliseLegacyDates(model, record);
        return (bridged ? remapKeys(norm, snakeToCamel) : norm) as T;
      },

      // Guarded counter mutation (better-auth 1.7+). better-auth's contract:
      // `where` is both selector AND guard, `field = field + delta` for each
      // `increment` entry (negative deltas decrement) and the absolute `set`
      // values land in ONE atomic step, and the answer is the updated row, or
      // `null` once the guard matches no row, under concurrent invocation too.
      //
      // ObjectQL has no native `SET n = n + $delta ... RETURNING`, so each
      // attempt reads the guarded row, computes the new values from it, and
      // writes them with ONE conditional update (`multi: true`, the engine's
      // predicate path) whose predicate is the guard itself, the row's id and
      // every incremented counter at the value read: a compare-and-swap,
      // judged by the statement, not by the earlier read. Its affected count
      // decides. 1 is this call's write. 0 means the row moved between the
      // read and the write, so the next attempt reads again — answering `null`
      // when the guard no longer matches, counting from the new value when it
      // still does. Contention that outlasts the attempts throws, as the
      // contract asks, rather than answering `null` for a guard that may hold.
      //
      // The answer is the row as read, with this call's values over it and
      // its internal columns re-attached as every other read here does; its
      // `updated_at` is the value read before the write.
      //
      // This method and `consumeOne` stay native: the adapter answers both
      // itself, never through better-auth's fallbacks for them.
      incrementOne: async <T>(
        { model, where, increment, set }: {
          model: string; where: CleanedWhere[];
          increment: Record<string, number>; set?: Record<string, unknown>;
        },
      ): Promise<T | null> => {
        const objectName = resolveProtocolName(model);
        const bridged = objectName !== model;
        const filter = convertWhere(model, bridged ? remapWhere(where) : where);

        for (let attempt = 0; attempt < INCREMENT_ONE_ATTEMPTS; attempt++) {
          const record = await dataEngine.findOne(objectName, { where: filter });
          if (!record) return null;

          const patch: Record<string, any> = {};
          const asRead: Record<string, unknown>[] = [];
          for (const [field, delta] of Object.entries(increment)) {
            const col = bridged ? camelToSnake(field) : field;
            const read = (record as Record<string, any>)[col] ?? null;
            patch[col] = Number(read ?? 0) + delta;
            asRead.push({ [col]: read });
          }
          if (set) Object.assign(patch, bridged ? remapKeys(set, camelToSnake) : set);

          const written = await dataEngine.update(objectName, patch, {
            where: { $and: [filter, { id: record.id }, ...asRead] },
            multi: true,
          });
          if (written === 1) {
            // Same internal-field read-back as `findOne` and
            // `consumeOne`: the row handed back keeps the columns the engine's
            // read strips (a second factor's `secret`, its `backup_codes`).
            const row: Record<string, any> = { ...(record as Record<string, any>) };
            await reattachInternalFieldsOnRead(internalFieldEngine, objectName, row);
            Object.assign(row, patch);
            const norm = normaliseLegacyDates(model, row);
            return (bridged ? remapKeys(norm, snakeToCamel) : norm) as T;
          }
          // A predicate update answers its affected count. Anything but 0 or
          // 1 does not say whether THIS call wrote the one guarded row, so it
          // is refused by name rather than read as either.
          if (written !== 0) {
            throw new Error(
              `[objectql-adapter] incrementOne: the guarded update of a ${objectName} row answered ` +
                `${typeof written === 'number' ? written : typeof written}, not 0 or 1 rows written, ` +
                'so whether this call applied it is unknown',
            );
          }
        }
        throw new Error(
          `[objectql-adapter] incrementOne: the guarded ${objectName} row changed between every read and ` +
            `its conditional write (${INCREMENT_ONE_ATTEMPTS} attempts); nothing was written by this call — retry the operation`,
        );
      },
    }),
  });

  // Capture the WRAPPED adapter (transforms applied) so `config.transaction`
  // above can hand it to transaction callbacks — see the #3653 note there.
  return (options: Parameters<typeof factory>[0]) => {
    const adapter = readWholeSetWhenUnbounded(factory(options));
    wrappedAdapter = adapter;
    const built = options as { secondaryStorage?: unknown; verification?: { storeIdentifier?: unknown } } | undefined;
    const cache = built?.secondaryStorage as ResetTokenCache | undefined;
    resetTokenCache = cache ?? undefined;
    resetTokenIdentifierStorage = built?.verification?.storeIdentifier;
    return adapter;
  };
}

/**
 * How many read-then-conditional-write rounds `incrementOne` makes before it
 * reports contention: the bound better-auth's own fallback uses.
 */
const INCREMENT_ONE_ATTEMPTS = 5;

/**
 * Answer whether a by-id delete of one `objectName` row (`deletion`, already
 * issued) removed it for THIS call — the fact a single-use redemption
 * (`consumeOne`) is decided on.
 *
 * The engine's by-id delete answers it one of three ways (`IDataEngine.delete`;
 * `packages/objectql/src/engine-delete-and-aggregate.ts`): `true` when its
 * driver removed the row; `false` when its driver removed nothing, the row
 * being gone already; and a thrown `RECORD_NOT_FOUND` (`recordNotFoundError`,
 * `@objectstack/core`) when its own read of the row before the delete found
 * none. The last two are one fact — the row was removed, but not by this call
 * — and both answer `false`. A count of 1 or 0 reads as `true` or `false`.
 *
 * Any other answer does not say who removed the row, so it is refused by name
 * rather than read as either: a redemption the adapter cannot attribute to
 * this call is never handed to its caller.
 */
async function removedByThisDelete(deletion: Promise<unknown>, objectName: string): Promise<boolean> {
  let answer: unknown;
  try {
    answer = await deletion;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === 'RECORD_NOT_FOUND') return false;
    throw error;
  }
  if (answer === true || answer === 1) return true;
  if (answer === false || answer === 0) return false;
  throw new Error(
    `[objectql-adapter] consumeOne: the delete of a ${objectName} row answered ${String(answer)}, ` +
      'not whether this call removed it, so the value is not redeemed',
  );
}

/**
 * The models whose unbounded read is the whole set to its caller, by the name
 * the vendor's code reads them under ({@link readWholeSetWhenUnbounded}).
 *
 *  - `ssoProvider`, read by `@better-auth/sso` (1.7.12): the domain match of
 *    `/sign-in/sso` by email, the owner-filtered `/sso/providers` list, and
 *    the `providersLimit` count of `/sso/register`.
 *  - every model of better-auth's organization plugin (1.7.29), whose rules
 *    are judged on the rows such a read answers: the owner rules of
 *    `/organization/leave` and `/organization/update-member-role` (`member`),
 *    the pending-invitation limit (`invitation`), the team limit, the
 *    last-team rule and the team memberships a removed member leaves with
 *    (`team`), a role's holders and grants where dynamic access control is on
 *    (`member`, `organizationRole`), and the lists of each.
 *  - `session`: the sessions a person ends or lists, and the ones a sweep of
 *    an account runs the delete hooks for, asked for without the ended ones
 *    (`withoutRevokedSessions`, `session-tombstone.ts`).
 *  - `oauthAccessToken`, `oauthRefreshToken` and `oauthClient`, read by
 *    `@better-auth/oauth-provider` (1.7.29) when a session ends: the tokens
 *    issued in the session, which it revokes, and the applications holding
 *    them, which it tells. `oauthClient` is also the list of the applications
 *    a person or an organization registered.
 */
const WHOLE_SET_MODELS: ReadonlySet<string> = new Set([
  'ssoProvider',
  'member',
  'invitation',
  'team',
  'teamMember',
  'organizationRole',
  'session',
  'oauthAccessToken',
  'oauthRefreshToken',
  'oauthClient',
]);

/**
 * Every row `filter` selects. A filter naming its rows by a long list of ids is
 * read a chunk of them at a time (`idChunks`): when a session ends,
 * `@better-auth/oauth-provider` names every token issued in it in one list.
 */
async function findEveryNamed(engine: IDataEngine, objectName: string, filter: Record<string, any>): Promise<any[]> {
  const chunks = Array.isArray(filter.id?.$in) ? idChunks([...new Set(filter.id.$in)]) : [];
  if (chunks.length < 2) return engine.find(objectName, { where: filter });
  const records: any[] = [];
  for (const ids of chunks) {
    for (const record of await engine.find(objectName, { where: { ...filter, id: { $in: ids } } })) records.push(record);
  }
  return records;
}

/** A limit no set of rows reaches: the largest 32-bit signed integer, which every driver takes as a limit. */
const WHOLE_SET_LIMIT = 2_147_483_647;

/**
 * A read of one of {@link WHOLE_SET_MODELS} answers every row it selects when
 * its caller asks for no limit.
 *
 * better-auth's `createAdapterFactory` turns a `findMany` with no `limit` into
 * `options.advanced.database.defaultFindManyLimit ?? 100` before this adapter
 * runs — so the adapter's own `limit || 100` below never sees an unbounded
 * read on this path, while the vendor code that issued it takes the answer as
 * the whole set.
 *
 * So exactly those models, and only when the caller passed no `limit`, are
 * read with {@link WHOLE_SET_LIMIT} as an explicit limit: one read, no count
 * before it, through the same factory pipeline (model/field mapping, output
 * transforms, this adapter's read seams), no `sortBy` added — the order a
 * `.find` picks its first match from is the one it always was — and no other
 * model's bound moves.
 */
function readWholeSetWhenUnbounded<A extends { findMany: (args: any) => Promise<any> }>(adapter: A): A {
  const boundedFindMany = adapter.findMany.bind(adapter);
  adapter.findMany = ((args: { model: string; where?: unknown; limit?: number }) => boundedFindMany(
    args.limit === undefined && WHOLE_SET_MODELS.has(args.model) ? { ...args, limit: WHOLE_SET_LIMIT } : args,
  )) as A['findMany'];
  return adapter;
}

// ---------------------------------------------------------------------------
// Legacy adapter (kept for backward compatibility)
// ---------------------------------------------------------------------------

/**
 * Create a raw ObjectQL adapter for better-auth (without factory wrapping).
 *
 * > **Prefer {@link createObjectQLAdapterFactory}** for production use.
 * > The factory version leverages `createAdapterFactory` and automatically
 * > handles model-name + field-name transformations declared in the
 * > better-auth config.
 *
 * This function is retained for direct / low-level usage where callers
 * manage field-name conversion themselves.
 *
 * @param dataEngine - ObjectQL data engine instance
 * @returns better-auth CustomAdapter (raw, without factory wrapping)
 */
export function createObjectQLAdapter(rawDataEngine: IDataEngine) {
  const dataEngine = withSystemContext(rawDataEngine);
  // A password write ends the account holder's other reset tokens before it
  // lands, as the factory's does; this adapter is handed no secondary storage
  // (`credential-change-ends-reset-tokens.ts`).
  const endResetTokens = (objectName: string, payload: unknown, targets: readonly unknown[]) =>
    endResetTokensOnCredentialWrite(dataEngine as never, objectName, payload, targets, {
      internalFieldEngine: rawDataEngine as unknown as InternalFieldResolvingEngine,
    });
  return {
    create: async <T extends Record<string, any>>({ model, data, select: _select }: { model: string; data: T; select?: string[] }): Promise<T> => {
      const objectName = resolveProtocolName(model);
      const payload = normaliseIdentifierWrite(model, data);
      await endResetTokens(objectName, payload, [payload]);
      const result = await dataEngine.insert(objectName, payload);
      return result as T;
    },

    findOne: async <T>({ model, where, select, join: _join }: { model: string; where: CleanedWhere[]; select?: string[]; join?: any }): Promise<T | null> => {
      const objectName = resolveProtocolName(model);
      const filter = convertWhere(model, where);
      const result = await dataEngine.findOne(objectName, { where: filter, fields: select });
      return result ? result as T : null;
    },

    findMany: async <T>({ model, where, limit, offset, sortBy, join: _join }: { model: string; where?: CleanedWhere[]; limit: number; offset?: number; sortBy?: { field: string; direction: 'asc' | 'desc' }; join?: any }): Promise<T[]> => {
      const objectName = resolveProtocolName(model);
      const filter = where ? convertWhere(model, where) : {};
      const orderBy = sortBy ? [{ field: sortBy.field, order: sortBy.direction as 'asc' | 'desc' }] : undefined;
      const results = await dataEngine.find(objectName, { where: filter, limit: limit || 100, offset, orderBy });
      return results as T[];
    },

    count: async ({ model, where }: { model: string; where?: CleanedWhere[] }): Promise<number> => {
      const objectName = resolveProtocolName(model);
      const filter = where ? convertWhere(model, where) : {};
      return await dataEngine.count(objectName, { where: filter });
    },

    update: async <T>({ model, where, update }: { model: string; where: CleanedWhere[]; update: Record<string, any> }): Promise<T | null> => {
      const objectName = resolveProtocolName(model);
      const filter = convertWhere(model, where);
      const record = await dataEngine.findOne(objectName, { where: filter });
      if (!record) return null;
      const patch = normaliseIdentifierWrite(model, update);
      await endResetTokens(objectName, patch, [record]);
      const result = await dataEngine.update(objectName, {
        ...withBanCauseCleared(objectName, patch, record),
        id: record.id,
      });
      return result ? result as T : null;
    },

    updateMany: async ({ model, where, update }: { model: string; where: CleanedWhere[]; update: Record<string, any> }): Promise<number> => {
      const objectName = resolveProtocolName(model);
      const filter = convertWhere(model, where);
      const records = await dataEngine.find(objectName, { where: filter });
      const patch = normaliseIdentifierWrite(model, update);
      await endResetTokens(objectName, patch, records);
      for (const record of records) {
        await dataEngine.update(objectName, { ...withBanCauseCleared(objectName, patch, record), id: record.id });
      }
      return records.length;
    },

    delete: async ({ model, where }: { model: string; where: CleanedWhere[] }): Promise<void> => {
      const objectName = resolveProtocolName(model);
      const filter = convertWhere(model, where);
      const record = await dataEngine.findOne(objectName, { where: filter });
      if (!record) return;
      await dataEngine.delete(objectName, { where: { id: record.id } });
    },

    deleteMany: async ({ model, where }: { model: string; where: CleanedWhere[] }): Promise<number> => {
      const objectName = resolveProtocolName(model);
      const filter = convertWhere(model, where);
      const records = await dataEngine.find(objectName, { where: filter });
      for (const record of records) {
        await dataEngine.delete(objectName, { where: { id: record.id } });
      }
      return records.length;
    },
  };
}
