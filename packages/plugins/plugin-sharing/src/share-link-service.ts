// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  IShareLinkService,
  ShareLink,
  CreateShareLinkInput,
  ListShareLinksFilter,
  ResolveShareLinkResult,
  ShareLinkPermission,
  ShareLinkAudience,
} from '@objectstack/spec/contracts';
/**
 * [commit 8e13ca876 / #6430 — maintainer ruling A] Every method here that adjudicates
 * access takes the FULL envelope. The route-local `ShareLinkExecutionContext`
 * is the HTTP layer's 401 vocabulary and is deliberately not named in this
 * file: the contexts this file receives are forwarded into `engine.find`, where
 * `accessible_org_ids` (ADR-0105 D2), `posture` (ADR-0095 D2), `org_user_ids`,
 * `systemPermissions` and `tabPermissions` are all read. One read is exempt by
 * ruling: the caller's OWN share-link list, which ADR-0111 rules self-scoped
 * and `listLinks` reads under the system context (see `isLinkCreator`).
 */
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { Expression } from '@objectstack/spec';
import { askedByAWrite } from '@objectstack/core';
// [#7861] The record-level CEL seam — the same `@objectstack/formula` engine the
// server-side validation and hook-condition gates evaluate predicates through.
// See `assertEligible` for why this and not `compileCelToFilter`.
import { ExpressionEngine } from '@objectstack/formula';
// [#8489] The declared-field binding CONTRACT, imported rather than re-derived.
// This file used to carry its own `bindDeclaredFields` — a hand-written mirror
// whose own doc comment named what it was a copy of, which is exactly how a
// second copy of a contract goes stale behind a convention. `@objectstack/objectql`
// is a runtime `dependencies` entry here (not dev), and the canonical helper is
// published from the lean `./core` entry, so there is no structural reason to
// keep a copy. `declared-fields.ts`'s doc comment is the canonical statement of
// the rule; this seam defers to it instead of restating it.
import { declaredColumnSet, materializeDeclaredFields, readInternalColumn } from '@objectstack/objectql/core';
// [#14935] The ONE reading of `publicSharing.enabled`, imported from the
// package that DECLARES the key rather than spelled out again here. This file
// exported its own copy (#14637) and `@objectstack/runtime` kept a documented
// mirror of it, because `@objectstack/plugin-sharing` is only a DEV dependency
// of that package — but both packages already depend on `@objectstack/spec`,
// so the shared home the copy was justified by existed all along. The
// definition is unchanged, fail-closed included: an absent block, an absent
// schema and an engine that cannot answer `getSchema` are one answer, `false`
// — the same definition `getPolicy` below has always used.
import { isPublicSharingEnabled } from '@objectstack/spec/data';
import type { TenancyPosture } from '@objectstack/spec/security';
// [ADR-0131 D9] The one "which organization does an organization-less write
// resolve to?" decision (`@objectstack/core`'s, re-exported unchanged), and the
// engine's refusal for it — see
// `ShareLinkService.resolveMintOrganization`.
import {
  resolveSystemWriteOrganization,
  resolveTenantFieldName,
  SystemWriteOrganizationRequiredError,
} from '@objectstack/objectql';
import { resolveTenancyPosture } from '@objectstack/types';
import { SysShareLink } from './objects/sys-share-link.object.js';
import type { SharingEngine } from './sharing-service.js';
import {
  hashShareLinkPassword,
  verifyShareLinkPassword,
  isLegacyShareLinkPasswordHash,
} from './share-link-password.js';
import {
  deleteRowsForDeletedRecords,
  sweepOrphanedRowsByRecordExistence,
  type OrphanShareSweepOptions,
  type OrphanShareSweepResult,
} from './record-orphan-cleanup.js';

/** Service-elevated context for the plugin's own queries / mutations. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The organization object the ADR-0131 D9 decision counts on a `single` install. */
const ORGANIZATION_OBJECT = 'sys_organization';

/**
 * [#5190] The table whose orphans this service owns. `sys_share_link` is
 * `managedBy: 'engine-owned'` and its object doc states every write flows
 * through `IShareLinkService` — so the record-delete cascade reaches it through
 * this service, never by another module writing the table behind its back.
 */
const SHARE_LINK_SWEEP_SUBJECT = {
  table: 'sys_share_link',
  noun: 'share-link',
  issue: 'a share link is a bearer token, so a reused record id must not inherit it',
} as const;

/** URL-safe alphabet (RFC 4648 base64url minus padding). 64 symbols. */
/**
 * [#21197] Read one of `sys_share_link`'s two `internal: true` columns
 * (`token`, `password_hash`) for rows the engine handed back — one value per
 * row, in the rows' order (`null` where the column is unset).
 *
 * Both columns are declared `internal`, so every `engine.find` in this plugin,
 * system context included, returns rows WITHOUT them. This plugin's own routes
 * still need them: redemption verifies a password against the stored hash, and
 * the creator's link list hands back each token so the console can build the
 * URL. The dereference is objectql's one `readInternalColumn` — stripped
 * versus unset decided by the engine's registered declaration, recovery
 * through the privileged accessor, and FAIL-CLOSED where the strip ran and the
 * value cannot be recovered (for `password_hash`, "unset" would mean "no
 * password"). Named here so the routes and the service read the two columns
 * one way; the runtime's dispatcher twin of the redemption probe calls the
 * same objectql helper.
 */
export function readShareLinkInternalColumn(
  engine: Pick<SharingEngine, 'resolveInternalField' | 'getSchema'>,
  rows: readonly Record<string, unknown>[],
  field: 'token' | 'password_hash',
): Promise<unknown[]> {
  return readInternalColumn(engine, 'sys_share_link', rows, field);
}

const TOKEN_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** ~144 bits of entropy at 24 chars — well above the OWASP recommendation. */
const TOKEN_LENGTH = 24;

/** Default value when no per-object cap is configured. */
const DEFAULT_MAX_EXPIRY_DAYS = 365;

/**
 * Generate a URL-safe token. Uses `crypto.getRandomValues` when present
 * (browsers, Node ≥ 19) and falls back to `Math.random` only for the
 * pathological case of a polyfill-less old runtime. The fallback is
 * still ≥ 100 bits of entropy because of TOKEN_LENGTH.
 */
function generateToken(length: number = TOKEN_LENGTH): string {
  const g: any = globalThis as any;
  const bytes = new Uint8Array(length);
  if (g.crypto?.getRandomValues) {
    g.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length];
  }
  return out;
}

/** Internal helper — extract publicSharing policy from an object schema. */
function getPolicy(schema: any): {
  enabled: boolean;
  allowedAudiences: ShareLinkAudience[];
  allowedPermissions: ShareLinkPermission[];
  maxExpiryDays?: number;
  redactFields: string[];
  eligibility?: string;
} {
  const raw = schema?.publicSharing;
  if (!isPublicSharingEnabled(schema)) {
    return {
      enabled: false,
      allowedAudiences: [],
      allowedPermissions: [],
      // [#13856 -> #14033] The declared redaction set is read REGARDLESS of
      // `enabled` — DEFENCE IN DEPTH, not a live read. #13856: this branch
      // returned `[]`, so opting an object OUT WIDENED what an already-minted
      // token served (fail-open). #14033 then made `enabled` a standing
      // policy — `resolveToken`'s gate returns `null` before the only reader
      // of this list (the union below) and `createLink` never reads it, so
      // nothing reaches this today and the sibling keys are MOOT. But moot is
      // not "must not be read": #14581 measured that collapsing this back to
      // `[]` leaves the whole package suite green, so NO pin would catch a
      // regression of that gate — this is what fails CLOSED behind it. An
      // object with no `publicSharing` block keeps `[]`, exactly as before.
      redactFields: Array.isArray(raw?.redactFields) ? (raw.redactFields as string[]) : [],
    };
  }
  return {
    enabled: true,
    allowedAudiences: (raw.allowedAudiences as ShareLinkAudience[] | undefined) ?? ['link_only'],
    allowedPermissions: (raw.allowedPermissions as ShareLinkPermission[] | undefined) ?? ['view'],
    maxExpiryDays: typeof raw.maxExpiryDays === 'number' ? raw.maxExpiryDays : undefined,
    redactFields: Array.isArray(raw.redactFields) ? (raw.redactFields as string[]) : [],
    eligibility:
      typeof raw.eligibility === 'string' && raw.eligibility.trim() ? raw.eligibility : undefined,
  };
}


/** Parse `expiresAt` as either an ISO string or a relative duration like "7d", "24h", "30m". */
function normaliseExpiresAt(input: string | null | undefined, maxDays: number): string | null {
  if (!input) return null;
  const now = Date.now();
  const cap = now + maxDays * 86_400_000;

  // Relative duration shorthand.
  const m = /^([0-9]+)(s|m|h|d)$/i.exec(input);
  if (m) {
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    const ms = unit === 's' ? n * 1000 : unit === 'm' ? n * 60_000 : unit === 'h' ? n * 3_600_000 : n * 86_400_000;
    const at = now + ms;
    if (at > cap) {
      throw makeError(422, 'EXPIRY_TOO_LONG', `expiresAt exceeds the object's max of ${maxDays} days`);
    }
    return new Date(at).toISOString();
  }

  // Otherwise expect an ISO timestamp.
  const t = Date.parse(input);
  if (Number.isNaN(t)) {
    throw makeError(422, 'INVALID_EXPIRY', `expiresAt is not a valid ISO timestamp or duration: ${input}`);
  }
  if (t > cap) {
    throw makeError(422, 'EXPIRY_TOO_LONG', `expiresAt exceeds the object's max of ${maxDays} days`);
  }
  if (t <= now) {
    throw makeError(422, 'EXPIRY_IN_PAST', 'expiresAt must be in the future');
  }
  return new Date(t).toISOString();
}

/**
 * [#21839] The one exit projection for a share-link row: every copy that
 * leaves this service drops `password_hash`. The stored hash is needed by
 * exactly one reader — the verification inside `resolveToken`, which recovers
 * it into a local — and by no caller: not the creator (who chose the password),
 * not the list, not the redemption result. `createLink` built its return value
 * from the row it inserted, so the hash went back to the creator in the mint
 * response; the list and the redemption result already came from engine reads
 * that strip the `internal` column, and pass through here too so the
 * guarantee does not rest on which engine is wired.
 */
function withoutPasswordHash<T extends ShareLink>(link: T): T {
  if (!link || typeof link !== 'object' || !('password_hash' in link)) return link;
  const { password_hash: _omitted, ...rest } = link;
  return rest as T;
}

/**
 * [#7861] Enforce `publicSharing.eligibility` against the candidate record.
 *
 * ## Why this evaluator, and not the sharing-rule filter compiler
 *
 * The key's TSDoc promises "the same evaluator sharing rules use", and a
 * sharing rule's CEL `condition` is lowered by `compileCelToFilter`. That is
 * the PUSHDOWN path, and it is the wrong instrument here — measured, not
 * assumed:
 *
 *   compileCelToFilter("has(record.owner_id)")  → REJECTED (`unsupported`)
 *   celEngine.evaluate  ("has(record.owner_id)") → true
 *
 * The two answer different questions. A sharing rule asks *which records does
 * this rule share?* and must become a `WHERE` clause the driver can run, so its
 * vocabulary is bounded by what every backend can push down. Eligibility asks
 * *may THIS record, already fetched, be published?* — a verdict on one record
 * in hand, where no lowering is needed and the pushdown subset would only
 * amputate the predicate.
 *
 * Both are nonetheless the SAME evaluator in the sense the contract means:
 * `@objectstack/formula`'s CEL, through the one canonical front end
 * (`parseCelToAstWithReason`) that `cel-to-filter.ts` was moved onto in #6132 —
 * `cel-to-filter-parse-convergence.test.ts` is the pin that both parse alike.
 * Same dialect, same parse, different lowering. So the declared contract text
 * needed no change to be honoured, and `.describe()`'s "must evaluate to true
 * on the target record" is satisfied exactly.
 *
 * ## Why every failure is a refusal
 *
 * This is a restrictive policy, and the schema's own history note beside the
 * block states the standard it is held to: *"On a policy whose whole job is to
 * be restrictive, a silently dropped key fails OPEN."* An eligibility predicate
 * that cannot be compiled, or that faults on the record, is an UNANSWERED
 * question — and an unanswered question must not mint a capability token that
 * `resolveToken` will go on to serve anonymously. Same direction
 * `loadRecordForServing` already takes below, and the same call the declarative
 * hook-condition evaluator makes (#4775: fail LOUD, never `false`).
 *
 * The two failure kinds keep separate codes because the fix differs: a false
 * verdict is about THIS record (it does not qualify yet), while an unevaluable
 * predicate is broken for every record of the object until its author fixes it.
 *
 * ## [commit fc9ba76a5] Both seams call THIS function
 *
 * `createLink` calls it to refuse the MINT; `resolveToken` calls it again
 * before SERVING, through `stillEligible`. One implementation, so the two
 * points in a link's life cannot disagree about what the policy admits — the
 * drift a second, hand-matched evaluator would have invited on a security gate.
 * What differs is only what happens to the throw: at mint the caller is
 * authenticated and gets the code, at redemption it becomes the same
 * indistinguishable `null` a revoked token gets (see `stillEligible`).
 */
function assertEligible(
  source: string,
  record: Record<string, unknown>,
  schema: any,
  object: string,
): void {
  const expr: Expression = { dialect: 'cel', source };

  const compiled = ExpressionEngine.compile(expr);
  if (!compiled.ok) {
    throw makeError(
      422,
      'ELIGIBILITY_UNEVALUABLE',
      `Object '${object}' declares a publicSharing.eligibility predicate that does not compile ` +
        `(${celFault(compiled.error)}) — no link can be issued until it is fixed: ${source}`,
    );
  }

  // [#7861 / #8489] Bind the candidate record's DECLARED fields before
  // evaluating, so a predicate over a field the driver simply did not return is
  // not a fault. It matters more on this seam than on the others: several
  // drivers omit NULL columns entirely, so `record.status == 'published'` on a
  // row whose `status` is empty would fault — and this gate FAILS CLOSED, so a
  // fault is a refusal. Without the binding, an eligibility policy would refuse
  // links for exactly the rows whose field is empty rather than judging them.
  //
  // The RULE itself (declared-and-absent binds to `null`; an UNdeclared key
  // still faults, because that one really is an author typo; `undefined` in an
  // own key counts as absent, because CEL reads it exactly as it reads no key
  // at all) is stated once, in `declared-fields.ts`. Do not restate it here.
  //
  // The spread is load-bearing: the canonical helper materialises IN PLACE and
  // returns the same reference, while `record` is the row the caller just read
  // out of `engine.find`. Copying keeps this gate a pure read of it.
  const verdict = ExpressionEngine.evaluate<unknown>(expr, {
    record: materializeDeclaredFields({ ...record }, schema?.fields),
  });
  if (!verdict.ok) {
    throw makeError(
      422,
      'ELIGIBILITY_UNEVALUABLE',
      `Object '${object}' could not evaluate its publicSharing.eligibility predicate ` +
        `(${celFault(verdict.error)}) — refusing the link rather than issuing one past an ` +
        `unanswered policy: ${source}`,
    );
  }

  // Strictly `true`. A predicate resolving to a truthy non-boolean (a string, a
  // number) has not answered the question it was asked, so it is refused with
  // the other codes' direction rather than coerced into consent.
  if (verdict.value !== true) {
    throw makeError(
      422,
      'RECORD_NOT_ELIGIBLE',
      `Record is not eligible for link sharing under '${object}'s publicSharing.eligibility policy: ${source}`,
    );
  }
}

/**
 * [#29130] The SHAPE of the mint's `redactFields`: absent, or an array of
 * strings. A request-shape refusal (`400 VALIDATION_FAILED`), asked with the
 * mint's other request-shape checks, before any record is read. Returns the
 * list (`[]` when none was sent).
 */
function redactFieldsShape(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.some((name) => typeof name !== 'string')) {
    throw makeError(400, 'VALIDATION_FAILED', 'redactFields must be an array of field names');
  }
  return raw;
}

/**
 * The password a mint asks for: absent (or `null`) is a link without one, and
 * anything sent is a non-empty string. Any other value is refused with the
 * door's request-shape family (`400 VALIDATION_FAILED`), so a caller that sent
 * a password is never answered with a link that has none.
 */
function passwordShape(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string' || raw === '') {
    throw makeError(400, 'VALIDATION_FAILED', 'password must be a non-empty string; omit it for a link without one');
  }
  return raw;
}

/**
 * The record a mint names is one record's id, never an object: an operator
 * object (`{ $ne: null }`) would reach the record read as a condition and pick
 * a row for the caller.
 */
function assertRecordIdShape(raw: unknown): void {
  if (typeof raw === 'object') {
    throw makeError(400, 'VALIDATION_FAILED', 'recordId must be the id of one record, as a string');
  }
}

/**
 * The addresses a mint allows, normalised, or `null` when it names none. A
 * list is an array of strings: a single address sent as a string is refused
 * rather than read as a list of one, and an object, a number or a boolean is
 * refused rather than dropped, which left an `email` link nobody could open.
 */
function emailAllowlistShape(raw: unknown): string[] | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (!Array.isArray(raw) || raw.some((address) => typeof address !== 'string')) {
    throw makeError(400, 'VALIDATION_FAILED', 'emailAllowlist must be an array of email addresses');
  }
  if (raw.length === 0) return null;
  return raw.map((address: string) => address.trim().toLowerCase()).filter(Boolean);
}

/**
 * The label a mint carries, held to the bound `sys_share_link.label` declares.
 * The engine's record validator refuses the same values at the insert, but as
 * the platform's own write, which the door can only answer as a fault.
 */
function labelShape(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'object') {
    throw makeError(400, 'VALIDATION_FAILED', 'label must be a string');
  }
  const max = SysShareLink.fields.label.maxLength;
  const length = String(raw).length;
  if (max !== undefined && length > max) {
    throw makeError(400, 'VALIDATION_FAILED', `label must be at most ${max} characters (got ${length})`);
  }
  return raw as string;
}

/**
 * [#29130] Every `redactFields` entry must name a column a read of `object`
 * serves (`declaredColumnSet`). Refused with the door's request-shape family
 * (`400 VALIDATION_FAILED`), naming every unknown entry, so nothing is minted.
 * A schema with no checkable field map gives no verdict.
 */
function assertRedactFieldColumns(names: readonly string[], schema: unknown, object: string): void {
  if (names.length === 0) return;
  const columns = declaredColumnSet(schema as { fields?: unknown } | undefined);
  if (!columns) return;
  const unknown = Array.from(new Set(names.filter((name) => !columns.has(name))));
  if (unknown.length > 0) {
    throw makeError(
      400,
      'VALIDATION_FAILED',
      `redactFields names ${unknown.length === 1 ? 'a field' : 'fields'} object '${object}' does not have: ` +
        `${unknown.join(', ')} — a redaction that matches no field hides nothing, so no link was issued`,
    );
  }
}

/**
 * One line out of a CEL fault. The engine appends a source excerpt and a caret
 * line, which is right for a log and wrong for an API message.
 */
function celFault(error: { kind: string; message: string }): string {
  const first = String(error.message ?? '').split('\n')[0]!.trim();
  return `${error.kind}: ${first || 'unknown error'}`;
}

function makeError(status: number, code: string, message: string): Error {
  const err: any = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/**
 * [#21328] THE creator rule — "the caller created this link" — and the only
 * place it is written. Two methods ask it and both read this one predicate:
 * `revokeLink` (the creator may revoke their own link) and `listLinks` (is
 * this the caller's own list, and which rows are theirs). One predicate, so
 * the authority to revoke a link and the right to see it in your own list
 * cannot drift apart.
 *
 * Keyed on the caller's OWN user identity, and only on a non-empty one. A
 * context with no user identity is the creator of nothing: compared bare,
 * `undefined === undefined` would make every row whose `created_by` a driver
 * omitted "theirs", and `'' === ''` every row minted under an empty identity.
 * The system bypass is deliberately not part of the rule — it is a different
 * authority, and each caller states it beside this check.
 */
function isLinkCreator(
  row: { created_by?: unknown } | null | undefined,
  context: ExecutionContext,
): boolean {
  const caller = context.userId;
  return typeof caller === 'string' && caller.length > 0 && row?.created_by === caller;
}

export interface ShareLinkServiceOptions {
  engine: SharingEngine;
  /**
   * Override the default password hasher. The default is the platform's
   * password hash — scrypt with the account-password parameters
   * (`share-link-password.ts`) — so production needs no override.
   */
  hashPassword?: (plain: string) => Promise<string>;
  /**
   * Companion verifier — must accept hashes produced by `hashPassword`.
   *
   * [#21839] Legacy stored forms are re-hashed on a successful redemption
   * only while BOTH members are the defaults: an injected pair owns its own
   * stored forms, and this service cannot tell which of them are legacy.
   */
  verifyPassword?: (plain: string, hash: string) => Promise<boolean>;
  /**
   * Bypass the per-object opt-in check at MINT (useful when the schema scan
   * is happening after `start`). When omitted, `createLink` against an object
   * without `publicSharing.enabled=true` is rejected with 422.
   *
   * [#14033] Mint ONLY. `publicSharing.enabled` is a standing policy held
   * again at every redemption, and `resolveToken` reads the object's CURRENT
   * block regardless of how a row was minted: a link minted under this bypass
   * while the block is off does not resolve until the block is enabled. So
   * during a late schema scan the option helps MINTING, not serving: an object
   * the engine cannot return a schema for is `enabled: false` by `getPolicy`'s
   * definition (the same definition `createLink` uses), and redemption refuses
   * until the schema resolves and the block is enabled.
   */
  permissive?: boolean;
  /**
   * [ADR-0111 D8] Late-bound record-share management probe (the sharing
   * service's `canManageShares`). Lets a record's OWNER / Modify-All admin
   * revoke a link someone else minted on their record — not just the link's
   * creator. Absent → only the creator (and system) may revoke, the pre-D8
   * behaviour, so a deployment without the sharing service degrades safely.
   *
   * [commit 8e13ca876] An ENFORCEMENT probe — it decides a 403, and resolves ownership /
   * hierarchy scope under the context it is given — so it receives the caller's
   * COMPLETE envelope, exactly like the visibility read in `createLink`.
   */
  canManageShares?: (
    object: string,
    recordId: string,
    context: ExecutionContext,
  ) => Promise<boolean>;
  /**
   * [ADR-0111 D8 rule 1 — ruling 5950188467, A′] Late-bound mint-authority
   * probe (the sharing service's `canMintWithoutVisibility`): may the caller
   * mint on a record their visibility read refused, because they are its
   * OWNER or hold the explicit Modify-All bypass? `createLink` asks it only
   * after that read refused. It answers with `canManageShares`' own owner and
   * bypass branches and never with its hierarchy-depth branch. It is withheld
   * where an organization wall is in force, and it answers `false` when the
   * refusal was the object's capability AND-gate (`requiredPermissions`,
   * ADR-0066 D3), which is a hard stop the alternatives do not pass.
   *
   * Absent → visibility alone admits (the pre-A′ rule), so a deployment
   * without the sharing service never widens who may mint. A throwing probe
   * is a refusal. It receives the caller's COMPLETE envelope, like every
   * enforcement probe here.
   */
  canMintWithoutVisibility?: (
    object: string,
    recordId: string,
    context: ExecutionContext,
  ) => Promise<boolean>;
  /** [#5190] Optional logger for the record-delete cascade / orphan sweep. */
  logger?: {
    info?: (msg: any, ...rest: any[]) => void;
    /**
     * The GUARANTEED fallback channel (#9754, ruled on #10556). `error` stays
     * optional — hosts do inject reduced sinks — so `warn` is where a
     * durability report lands when `error` is absent, and a fallback that may
     * itself be missing is not a fallback. Call sites keep the
     * `logger?.warn?.(…)` spelling as the backstop for hosts the TYPE cannot
     * reach; `SweepLogger` in plugin-email's `outbox-sweep.ts` carries the full
     * reasoning and the measurement.
     *
     * ⚠️ This member is REQUIRED, and `ShareLinkServiceOptions` is PUBLICLY EXPORTED
     * from this package's `index.ts` — so a host passing `{ info, error }`
     * compiled before this landed and does not after. That break is declared,
     * shipped `minor`, and named in the changeset (maintainer ruling
     * 2026-08-24, #10556 limb (c)).
     */
    warn: (msg: any, ...rest: any[]) => void;
    error?: (msg: any, ...rest: any[]) => void;
    debug?: (msg: any, ...rest: any[]) => void;
  };
}

/**
 * Default `IShareLinkService` implementation.
 *
 * Persists every link in `sys_share_link`. The companion REST routes
 * (`registerShareLinkRoutes`) thin-wrap the service; the public
 * `/api/v1/share-links/:token` route resolves and re-injects the
 * "share-link principal" into the execution context so the standard
 * data middleware can authorise the downstream read.
 */
export class ShareLinkService implements IShareLinkService {
  private readonly engine: SharingEngine;
  private readonly permissive: boolean;
  private readonly hashPassword: (plain: string) => Promise<string>;
  private readonly verifyPassword: (plain: string, hash: string) => Promise<boolean>;
  private readonly canManageShares?: (
    object: string,
    recordId: string,
    context: ExecutionContext,
  ) => Promise<boolean>;
  private readonly canMintWithoutVisibility?: ShareLinkServiceOptions['canMintWithoutVisibility'];
  private readonly logger?: ShareLinkServiceOptions['logger'];
  /**
   * [#12981] Latched by the FIRST refused usage stamp on this instance and
   * never reset; `reportUsageStampRefusal` reads it so the durability report
   * is made once, not once per refused write (the rule's own words).
   */
  private usageStampRefusalReported = false;
  /** [#21839] Both password members are the defaults — legacy forms may be upgraded. */
  private readonly upgradesLegacyPasswordHashes: boolean;
  /** [#21839] Latched by the first refused legacy-hash upgrade; reported once. */
  private passwordUpgradeRefusalReported = false;

  constructor(opts: ShareLinkServiceOptions) {
    this.engine = opts.engine;
    this.permissive = opts.permissive ?? false;
    this.hashPassword = opts.hashPassword ?? hashShareLinkPassword;
    this.verifyPassword = opts.verifyPassword ?? verifyShareLinkPassword;
    this.upgradesLegacyPasswordHashes = !opts.hashPassword && !opts.verifyPassword;
    this.canManageShares = opts.canManageShares;
    this.canMintWithoutVisibility = opts.canMintWithoutVisibility;
    this.logger = opts.logger;
  }

  async createLink(
    input: CreateShareLinkInput,
    context: ExecutionContext,
  ): Promise<ShareLink> {
    if (!input.object) throw makeError(400, 'VALIDATION_FAILED', 'object is required');
    if (!input.recordId) throw makeError(400, 'VALIDATION_FAILED', 'recordId is required');

    const schema = this.engine.getSchema?.(input.object);
    const policy = getPolicy(schema);

    // [ADR-0111 D8 rule 1] Mint authority = the object's `publicSharing` opt-in
    // (this check, FIRST) AND — after the request-shape checks below — the
    // caller's authority over the record: visibility (the RLS-scoped read), or
    // the record owner, or an explicit Modify-All bypass (ruling 5950188467,
    // A′). An object that opts into publicSharing deliberately delegates
    // re-share power to anyone who can SEE the record. Objects that do not opt
    // in cannot be link-shared at all, by their owner included.
    if (!policy.enabled && !this.permissive && !context.isSystem) {
      throw makeError(
        422,
        'SHARING_NOT_ENABLED',
        `Object '${input.object}' has not enabled publicSharing in its schema`,
      );
    }

    const permission: ShareLinkPermission = input.permission ?? 'view';
    if (policy.enabled && policy.allowedPermissions.length > 0 && !policy.allowedPermissions.includes(permission)) {
      throw makeError(
        422,
        'PERMISSION_NOT_ALLOWED',
        `Object '${input.object}' does not allow share permission '${permission}'. Allowed: ${policy.allowedPermissions.join(', ')}`,
      );
    }

    const audience: ShareLinkAudience = input.audience ?? 'link_only';
    if (policy.enabled && policy.allowedAudiences.length > 0 && !policy.allowedAudiences.includes(audience)) {
      throw makeError(
        422,
        'AUDIENCE_NOT_ALLOWED',
        `Object '${input.object}' does not allow audience '${audience}'. Allowed: ${policy.allowedAudiences.join(', ')}`,
      );
    }

    if (audience === 'email' && (!input.emailAllowlist || input.emailAllowlist.length === 0)) {
      throw makeError(400, 'VALIDATION_FAILED', 'emailAllowlist is required when audience=email');
    }

    // [#29130] The shape of `redactFields` is a request-shape check like the two
    // above; whether each name is a column of the object is judged after the
    // authority check below.
    assertRecordIdShape(input.recordId);
    const emailAllowlist = emailAllowlistShape(input.emailAllowlist);
    const redactFields = redactFieldsShape(input.redactFields);
    const password = passwordShape(input.password);
    const label = labelShape(input.label);

    // Confirm the target record exists AND — for an HTTP caller — that the
    // caller holds authority over it. [Finding-2] Reading under the caller's
    // own context (positions/permissions/RLS) means a client can no longer
    // share arbitrary rows of a publicSharing-enabled object it cannot see;
    // the only callers who mint past a refused read are the record's owner and
    // an explicit Modify-All holder (A′, below). Internal (isSystem) callers
    // read under the system context as before.
    //
    // [commit 8e13ca876] `context` is passed through UNCHANGED — it is the caller's whole
    // resolved envelope and every dimension of it is an input to this read:
    // Layer 0 reads `accessible_org_ids` under the `group` posture (ADR-0105
    // D2, where an absent set denies), Layer 1 reads positions / permissions /
    // `org_user_ids`, and `posture` travels with the context rather than being
    // re-derived here (ADR-0095 D2). Rebuilding a subset at this seam is what
    // made this check answer 403 for every `group`-posture caller.
    //
    // [#7861] When an eligibility predicate is declared, this same read is the
    // one that fetches the record it judges — the projection widens instead of
    // a second query being issued, and it widens ONLY then, so an object
    // without the key keeps the exact `id`-only read it always had.
    const eligibility = policy.enabled ? policy.eligibility : undefined;
    const readRecord = async (readContext: ExecutionContext | typeof SYSTEM_CTX) => {
      const rows = await this.engine.find(input.object, {
        where: { id: input.recordId },
        ...(eligibility ? {} : { fields: ['id'] }),
        limit: 1,
        context: readContext,
      } as any);
      return Array.isArray(rows) ? (rows[0] as Record<string, unknown> | undefined) : undefined;
    };

    // Visibility first. A refusal the read THROWS (the CRUD gate's, on an
    // object the caller holds no read grant on) is kept, not swallowed: it is
    // re-thrown below unless an alternative admits, so a caller refused before
    // A′ is refused with the same envelope after it.
    let record: Record<string, unknown> | undefined;
    let visibilityRefusal: unknown;
    // A link hands the record on and outlives the visibility it is minted on,
    // so the read is asked on a write's behalf: a record the caller reads only
    // while a step waits on them does not count as one they see here.
    try {
      record = await askedByAWrite(() => readRecord(context.isSystem ? SYSTEM_CTX : context));
    } catch (err) {
      visibilityRefusal = err;
    }

    // [ruling 5950188467, A′] The owner and Modify-All alternatives, asked only
    // once visibility has refused. The probe is the sharing service's
    // `canMintWithoutVisibility`: `canManageShares`' owner and bypass branches
    // WITHOUT its hierarchy-depth branch — a hierarchy manager still needs
    // visibility to mint — withheld under an organization wall, and never past
    // a capability the object requires (ADR-0066 D3): when the read was refused
    // for a missing `requiredPermissions` capability, the probe answers `false`
    // and that refusal is re-thrown as it came. Admitted, the record is read
    // under the system context: the caller's authority is established, and the
    // eligibility gate below must judge the row the anonymous holder will be
    // served (`resolveToken` reads it the same way).
    //
    // A system caller reaches the probe only when its own system-context read
    // found nothing or failed, and the probe grants it nothing it lacks: it
    // admits only on a row it re-reads under that same system context. So a
    // missing record still answers a system caller 404, and a failing read
    // still fails.
    if (!record && this.canMintWithoutVisibility) {
      const admitted = await this.canMintWithoutVisibility(input.object, input.recordId, context)
        .catch(() => false);
      if (admitted) record = await readRecord(SYSTEM_CTX);
    }

    if (!record) {
      if (visibilityRefusal !== undefined) throw visibilityRefusal;
      // Don't distinguish "missing" from "not visible" for an untrusted caller.
      throw context.isSystem
        ? makeError(404, 'RECORD_NOT_FOUND', `${input.object}/${input.recordId} does not exist`)
        : makeError(403, 'FORBIDDEN', `Not permitted to share ${input.object}/${input.recordId}`);
    }

    // [#29130] Every `redactFields` entry must name a column of the object, or
    // nothing is minted. A name that matches no column strips nothing at
    // resolve, while the landing page still lists it as hidden — so one typo
    // served the field the minter meant to keep back, under a notice saying it
    // was withheld. The column set is the one a read SERVES (`declaredColumnSet`:
    // the field map plus the platform-provisioned columns), so a name is
    // accepted exactly when there is something for it to hide. Judged AFTER the
    // authority check, so a caller with no authority over the record learns
    // nothing about the object's columns from the refusal. A schema with no
    // checkable field map gives no verdict (the shared rule: a door that cannot
    // see the field map does not invent one), and the entries are kept as sent.
    assertRedactFieldColumns(redactFields, schema, input.object);

    // [#7861] The declared eligibility gate. Placed AFTER the authority check
    // (it needs the record, and a caller with no authority over the row must
    // not learn anything about its contents from the refusal) and BEFORE the
    // insert, so an ineligible link is never MINTED — which is the only
    // placement that helps, since `resolveToken` serves an existing row
    // anonymously under `SYSTEM_CTX` with no auth check to fall back on.
    if (eligibility) {
      assertEligible(eligibility, record, schema, input.object);
    }

    const maxDays = policy.maxExpiryDays ?? DEFAULT_MAX_EXPIRY_DAYS;
    const expires_at = normaliseExpiresAt(input.expiresAt, maxDays);

    const passwordHash = password === null ? null : await this.hashPassword(password);

    const row: ShareLink = {
      id: `shl_${generateToken(16)}`,
      token: generateToken(TOKEN_LENGTH),
      object_name: input.object,
      record_id: input.recordId,
      permission,
      audience,
      expires_at,
      email_allowlist: emailAllowlist,
      password_hash: passwordHash,
      redact_fields: redactFields.length > 0 ? redactFields : null,
      label,
      revoked_at: null,
      created_by: context.userId ?? null,
      created_at: new Date().toISOString(),
      last_used_at: null,
      use_count: 0,
    };

    // [ADR-0131 D9] The organization the link belongs to rides the stored row
    // and the write context — the `{ isSystem, tenantId }` shape #8844's
    // refusal prescribes for a system write. The mint response keeps the
    // contract's shape (`ShareLink` declares no organization column).
    const organizationId = await this.resolveMintOrganization(input, context);
    const stored = organizationId === undefined ? row : { ...row, organization_id: organizationId };
    await this.engine.insert('sys_share_link', stored, {
      context: { ...SYSTEM_CTX, tenantId: organizationId },
    });
    // [#21839] The row as stored carries the hash; the mint response does not.
    return withoutPasswordHash(row);
  }

  /**
   * [ADR-0131 D9, C8 stage 8b-0h] The organization a minted link is stamped
   * with — never a NULL row on a tenant-columned `sys_share_link`:
   *
   *  1. the LINKED RECORD's organization, read under the system context off the
   *     column the object is walled by, so field-level masking cannot hide it
   *     from the decision. It wins over the session's: under `group` a member
   *     active in one organization may mint on a record of another it can see,
   *     and the link exposes that record, so it belongs where the record does —
   *     the direct-grant rule `SharingService.resolveDirectGrantOrganization`
   *     follows for `sys_record_share`;
   *  2. the acting context's organization (`tenantId`), when the record names
   *     none — an object with no tenant column, or an organization-less row;
   *  3. otherwise `@objectstack/core`'s one D9 predicate: the Default
   *     Organization under `single` when exactly one exists, and a loud
   *     `ERR_SYSTEM_WRITE_ORGANIZATION_REQUIRED` refusal under a wall (and on a
   *     `single` install holding none or several) — nothing is written.
   *
   * The refusal is the engine's own: the envelope its system-insert rule
   * raises for this same write once the platform-namespace exemption retires,
   * so the mint answers alike before and after that.
   *
   * The posture is the REQUESTED one (`resolveTenancyPosture()`), the source
   * and fail-stricter direction `resolveAuthzContext` and the `tenancy`
   * service's `defaultOrgId()` read: a deployment that asked for a wall is
   * walled here even while it runs degraded.
   *
   * `undefined` means there is nothing to stamp: `sys_share_link` carries no
   * tenant column in this composition, or the composition registers no
   * organization object at all.
   *
   * A failing record read propagates: the mint fails and nothing is written,
   * rather than stamping the session's organization on a link whose record's
   * organization is unknown.
   */
  private async resolveMintOrganization(
    input: CreateShareLinkInput,
    context: ExecutionContext,
  ): Promise<string | undefined> {
    if (!this.tenantFieldOf('sys_share_link')) return undefined;

    const recordTenantField = this.tenantFieldOf(input.object);
    if (recordTenantField) {
      const rows = await this.engine.find(input.object, {
        where: { id: input.recordId },
        fields: ['id', recordTenantField],
        limit: 1,
        context: SYSTEM_CTX,
      });
      const value = Array.isArray(rows)
        ? (rows[0] as Record<string, unknown> | undefined)?.[recordTenantField]
        : undefined;
      if (typeof value === 'string' && value.trim() !== '') return value;
    }

    const acting = context.tenantId;
    if (typeof acting === 'string' && acting.trim() !== '') return acting;

    let posture: TenancyPosture;
    try {
      posture = resolveTenancyPosture();
    } catch {
      // An unreadable posture is the boot's to refuse; here it reads walled.
      posture = 'isolated';
    }
    const decision = await resolveSystemWriteOrganization({
      posture,
      probeOrganizations: () => this.probeOrganizations(),
      organizationObjectRegistered: !!this.engine.getSchema?.(ORGANIZATION_OBJECT),
    });
    if (decision.kind === 'derived') return decision.organizationId;
    if (decision.kind === 'no-organization-object') return undefined;
    throw new SystemWriteOrganizationRequiredError(
      'sys_share_link',
      posture,
      decision.reason,
      decision.organizationCount,
    );
  }

  /**
   * The install's organization ids, capped at two — only "0 / 1 / several"
   * decides. A composition that registers no organization object answers `[]`
   * without a read, as the engine's own probe does: the data door refuses an
   * unregistered name.
   */
  private async probeOrganizations(): Promise<readonly string[]> {
    if (!this.engine.getSchema?.(ORGANIZATION_OBJECT)) return [];
    const rows = await this.engine.find(ORGANIZATION_OBJECT, {
      fields: ['id'],
      limit: 2,
      context: SYSTEM_CTX,
    });
    return (Array.isArray(rows) ? rows : [])
      .map((r: any) => r?.id)
      .filter((id: unknown) => id != null && String(id) !== '')
      .map((id: unknown) => String(id));
  }

  /** The tenant column of `object`, or `null` when it has none / the engine cannot say. */
  private tenantFieldOf(object: string): string | null {
    if (typeof this.engine.getSchema !== 'function') return null;
    let schema: unknown;
    try {
      schema = this.engine.getSchema(object);
    } catch {
      return null;
    }
    return schema ? resolveTenantFieldName(schema) : null;
  }

  async revokeLink(idOrToken: string, context: ExecutionContext): Promise<void> {
    if (!idOrToken) throw makeError(400, 'VALIDATION_FAILED', 'id or token is required');
    const filter = idOrToken.startsWith('shl_') ? { id: idOrToken } : { token: idOrToken };
    const rows = await this.engine.find('sys_share_link', {
      where: filter,
      // object_name / record_id are needed for the [ADR-0111 D8] record-manager
      // revoke path below.
      fields: ['id', 'revoked_at', 'created_by', 'object_name', 'record_id'],
      limit: 1,
      context: SYSTEM_CTX,
    } as any);
    const row = Array.isArray(rows) ? (rows[0] as any) : undefined;
    if (!row) return; // No-op when missing

    // Who may revoke this link:
    //   - system / internal callers (bypass),
    //   - the link's CREATOR ([Finding-2]: the caller context used to be
    //     ignored, so any client could revoke any user's link — a sharing DoS),
    //   - [ADR-0111 D8] a record SHARE-MANAGER (the record's owner or a
    //     Modify-All admin): a link someone else minted on your record is your
    //     record's exposure to kill, not only its creator's. Probed via the
    //     late-bound sharing service; absent → creator-only (pre-D8 behaviour).
    //
    // [#21328] The creator half is `isLinkCreator` — the same rule
    // `listLinks` reads to decide which links are the caller's own.
    let permitted = context.isSystem === true || isLinkCreator(row, context);
    if (!permitted && this.canManageShares && row.object_name && row.record_id) {
      permitted = await this.canManageShares(String(row.object_name), String(row.record_id), context)
        .catch(() => false);
    }
    if (!permitted) {
      throw makeError(403, 'FORBIDDEN', 'Not permitted to revoke this share link');
    }
    if (row.revoked_at) return; // Already revoked
    await this.engine.update(
      'sys_share_link',
      { id: row.id, revoked_at: new Date().toISOString() },
      { context: SYSTEM_CTX },
    );
  }

  async listLinks(
    filter: ListShareLinksFilter,
    context: ExecutionContext,
  ): Promise<ShareLink[]> {
    // [#21328] ADR-0111's surface table rules this list SELF-SCOPED: a caller
    // lists the links they created. Both doors (`share-link-routes.ts` and the
    // runtime's `/share-links` domain) force `createdBy` to the caller for
    // exactly that reason — but the read below ran under the caller's context,
    // so it also demanded an object-level grant on `sys_share_link` that the
    // platform's member baseline does not carry. Every plain member's list was
    // refused, on every object, and the console's Share dialog (which loads
    // this list on open) failed for all of them, while an admin's answered.
    //
    // So the caller's OWN list is read under the system context, and only it.
    // The elevation fires when the creator filter IS the caller, by the creator
    // rule — which already refuses a context with no user identity, so an
    // identity-less caller never takes this path. Every other shape keeps
    // today's read under the caller's context: no creator filter, a foreign
    // creator, an empty or absent identity, and an admin listing someone
    // else's links. A system caller keeps its own bypass, as before; asking
    // for its own links returns the same rows either way.
    //
    // Two things keep the system read narrow, and neither trusts the filter
    // value: the `created_by` constraint is the caller's identity, written
    // server-side, and every row it returns must pass `isLinkCreator` before it
    // leaves — the same predicate `revokeLink` grants a creator's revoke with.
    // The projection is the one this method has always returned: the engine
    // strips both `internal` columns under any context, the token comes back
    // through the privileged accessor below, and the password hash never does.
    const selfScoped = isLinkCreator({ created_by: filter.createdBy }, context);

    const where: Record<string, unknown> = {};
    if (filter.object) where.object_name = filter.object;
    if (filter.recordId) where.record_id = filter.recordId;
    if (selfScoped) where.created_by = context.userId;
    else if (filter.createdBy) where.created_by = filter.createdBy;
    if (!filter.includeRevoked) where.revoked_at = null;

    const rows = await this.engine.find('sys_share_link', {
      where,
      limit: 200,
      orderBy: [{ field: 'created_at', order: 'desc' }],
      context: context.isSystem || selfScoped ? SYSTEM_CTX : context,
    } as any);
    const found = Array.isArray(rows) ? (rows as ShareLink[]) : [];
    const links = selfScoped ? found.filter((link) => isLinkCreator(link, context)) : found;
    // [#21197] The caller's own links (the route forces `createdBy` to the
    // caller), and the console builds and copies each link's URL from its
    // token — so the tokens come back through the privileged accessor. The
    // hash does NOT: no list consumer verifies a password, and the console
    // types the row without it.
    const tokens = await readShareLinkInternalColumn(
      this.engine,
      links as unknown as Record<string, unknown>[],
      'token',
    );
    links.forEach((link, i) => {
      if (typeof tokens[i] === 'string') link.token = tokens[i] as string;
    });
    // [#21839] The engine strips the hash already; the exit projection holds it
    // whichever engine is wired.
    return links.map(withoutPasswordHash);
  }

  async resolveToken(
    token: string,
    probe: { signedInUserId?: string; recipientEmail?: string; providedPassword?: string } = {},
  ): Promise<ResolveShareLinkResult | null> {
    if (!token || typeof token !== 'string' || token.length < 8) return null;

    const rows = await this.engine.find('sys_share_link', {
      where: { token },
      limit: 1,
      context: SYSTEM_CTX,
    } as any);
    const row = Array.isArray(rows) ? (rows[0] as ShareLink | undefined) : undefined;
    if (!row) return null;
    // [#21197] `token` is `internal`, so the row comes back without it. The
    // holder PRESENTED it and the lookup matched on it, so it is echoed back
    // rather than re-read: the redemption route answers it to the holder, and
    // the console's shared page addresses the link's companion routes by it.
    const asStored = row as unknown as Record<string, unknown>;
    if (!('token' in asStored)) asStored.token = token;

    if (row.revoked_at) return null;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return null;

    // Audience gating.
    //
    // [#23328] `signed_in`'s early return is kept: it reveals only whether the
    // CALLER is signed in, which the caller already knows, so the work it skips
    // leaks nothing about a server-side secret.
    if (row.audience === 'signed_in' && !probe.signedInUserId) return null;
    // [#23474] `email`'s verdict is computed here and combined with the
    // password verdict below, so an `email` link's refusal does the same work
    // whatever email and password are presented, as its answer bytes are
    // already the same (#23372). Scoped to `email`: it is the audience whose
    // satisfaction is a server-side list the caller supplies a guess against.
    const audiencePassed =
      row.audience === 'email'
        ? (() => {
            const allow = row.email_allowlist ?? [];
            const supplied = (probe.recipientEmail ?? '').trim().toLowerCase();
            return Boolean(supplied) && allow.includes(supplied);
          })()
        : true;

    // [#21197] `password_hash` is `internal`, so the row comes back without
    // it, and reading `row.password_hash` would read EVERY link as
    // unprotected. Recovered through the privileged accessor (fail-closed:
    // see `readShareLinkInternalColumn`) into a local, never onto the row —
    // the returned link carries no hash.
    const [passwordHash] = await readShareLinkInternalColumn(
      this.engine,
      [row as unknown as Record<string, unknown>],
      'password_hash',
    );
    // [#21839] A legacy stored form that just verified is re-hashed into the
    // current one — but only once every later gate has passed (below), so a
    // switched-off, gone or ineligible link takes no write.
    let upgradePasswordFrom: string | undefined;
    let passwordPassed = true;
    if (passwordHash) {
      if (!probe.providedPassword) {
        passwordPassed = false;
      } else {
        const ok = await this.verifyPassword(probe.providedPassword, String(passwordHash));
        if (!ok) {
          passwordPassed = false;
        } else if (audiencePassed && this.upgradesLegacyPasswordHashes && isLegacyShareLinkPasswordHash(passwordHash)) {
          // The upgrade write stays on the fully-passed path only.
          upgradePasswordFrom = probe.providedPassword;
        }
      }
    }
    // [#23474] A link serves only when its audience AND its password both
    // passed; otherwise the same `null`.
    if (!audiencePassed || !passwordPassed) return null;

    // [commit fc9ba76a5] The object's policy is read HERE, before the record probe,
    // because it decides that probe's projection. `redactFields` is still
    // computed from it below, unchanged.
    const schema = this.engine.getSchema?.(row.object_name);
    const policy = getPolicy(schema);

    // [#14033] `publicSharing.enabled` is a STANDING policy — held here, at
    // every redemption, not only at mint.
    //
    // ## Why the parent switch is held at redemption
    //
    // `createLink` reads `policy.enabled` (422 `SHARING_NOT_ENABLED`) and
    // nothing here did. So the predicate INSIDE the block (`eligibility`,
    // below) was re-evaluated on every redemption while turning the WHOLE
    // block off stopped no link already handed out: an author who wanted
    // anonymous serving to stop had to narrow the predicate rather than switch
    // the feature off — the opposite of what the surface reads like. Measured
    // before it was changed: a token minted while the block was on kept
    // serving the record in full after the block was turned off. The
    // maintainer ruled (2026-09-01, on #14033) that the switch is a standing
    // policy: re-read on every redemption, a block that is off stops every
    // existing token on it — retroactively, on deploy, as commit fc9ba76a5 was — and
    // re-enabling the block restores them. Not a revocation: no row moves.
    //
    // ## What the gate does NOT ask
    //
    // How the link was minted. A token minted under a system context or the
    // `permissive` bypass (system-context ledger row 37) carries no mark of
    // it, and the ruling's point 3 says that is right: redemption is an
    // anonymous act and is not exempted by how the row got there. So this
    // reads the CURRENT block and nothing else. An absent block is the same
    // switch at its default (`enabled` defaults to false) and refuses too.
    //
    // ## Placement, and what "off" switches off
    //
    // AFTER the cheap in-memory gates (a revoked or expired token still pays
    // no schema read) and BEFORE the record probe and the usage stamp: a
    // switched-off link reads no record and bumps no counter. Ruling point 4:
    // with the switch off nothing inside the block is evaluated — the
    // predicate is not run, the redaction set is never computed — and with it
    // on, the sibling keys keep exactly the redemption-time behaviour below.
    //
    // ## The refusal is the same `null`, and the reason goes to the log
    //
    // Same family as `stillEligible`: for a caller who may hold nothing but a
    // token, a distinguishable "sharing is off for this object" is an
    // existence oracle, so the answer is the one revoked / expired / unknown /
    // ineligible already give (over HTTP the generic 404). The readable
    // reason is written to the server-side log through the GUARANTEED `warn`
    // member — the caller was answered, so this is not a degradation and not
    // an `error`; it is the sink shape the eligibility refusal already uses.
    if (!policy.enabled) {
      this.logger?.warn?.(
        '[share-link] redemption refused — publicSharing.enabled is not true on the object '
          + '(the block is switched off; its links resolve again once it is re-enabled)',
        {
          link: row.id,
          object: row.object_name,
          record: row.record_id,
          reason: 'SHARING_NOT_ENABLED',
        },
      );
      return null;
    }
    const eligibility = policy.eligibility;

    // [#5190] Does the shared RECORD still exist? A share link is an
    // identity-less CAPABILITY token: whoever holds it has the access, no
    // principal required. So an orphaned link is worse than an orphaned
    // `sys_record_share` (#5103), whose recipients are at least a named set —
    // the moment a record id is reused (custom primary keys, an import that
    // preserves ids, any future id recycling) a link that morally died with its
    // record starts authorising a BRAND-NEW record, for whoever kept the URL.
    //
    // This is the fail-closed half of the fix and it is deliberately
    // independent of the delete cascade below: it holds for links that predate
    // the cascade, for a hook that never ran, and for the postures the cascade
    // skips. Same branch as revoked / expired — `null`, no distinct code, no
    // distinct error — because "that record is gone" is itself information an
    // unauthorised holder must not be able to read out of the endpoint.
    //
    // Placed AFTER the cheap in-memory gates (a revoked or expired token pays
    // no query) and BEFORE the usage stamp, so a dead record never bumps
    // `use_count` / `last_used_at` either.
    //
    // [commit fc9ba76a5] It is ONE read either way: when the object declares an
    // eligibility predicate the projection widens from `['id']` to the whole
    // row instead of a second query being issued — the same shape, for the
    // same reason, as the widening in `createLink`.
    const record = await this.loadRecordForServing(
      row.object_name,
      row.record_id,
      Boolean(eligibility),
    );
    if (!record) return null;

    // [commit fc9ba76a5] Re-evaluate `publicSharing.eligibility` BEFORE serving.
    //
    // ## Why a mint-time gate was not enough
    //
    // The state the predicate reads is mutable, and it is exactly the state an
    // editor changes: publish an article `public`, mint a link, then flip
    // `audience` to `internal` or `status` back to `draft`. The object's own
    // declared policy then says the record may not be reached anonymously,
    // while the token minted before the flip kept resolving and kept serving
    // the record in full to a caller with NO principal. Declared ≠ enforced,
    // and the remedy was to revoke every link on the record by hand — which
    // first requires knowing they exist.
    //
    // ## The argument that decided it (maintainer ruling, 2026-08-31)
    //
    // `recordStillExists` — the probe directly above, now
    // `loadRecordForServing` — is deliberately fail-CLOSED. So in THIS SAME
    // door a *deleted* record stopped being served immediately while a
    // *reclassified* one did not: two failure directions, one door. Where one
    // operation has two implementations that disagree, the governed
    // (fail-closed) side wins, and that is the side this now takes.
    //
    // The record is already fetched, so the marginal cost of holding the policy
    // at redemption is one CEL evaluation. A policy tightening therefore cuts
    // off links that were legitimately minted before it — that IS the intent,
    // declared as a behaviour change in the changeset rather than smoothed over.
    if (eligibility && !this.stillEligible(eligibility, record, schema, row)) return null;

    // Compute the effective redaction set (object default ∪ per-link).
    const redactFields = Array.from(
      new Set<string>([...(policy.redactFields ?? []), ...((row.redact_fields as string[]) ?? [])]),
    );

    if (upgradePasswordFrom !== undefined) {
      await this.upgradeLegacyPasswordHash(row, upgradePasswordFrom);
    }

    // Stamp usage. A refusal here MUST NOT block the read — by this line the
    // token, the record and the policy have all answered and the holder is
    // owed the record — but it is a DURABILITY degradation, not telemetry to
    // drop on the floor: see `reportUsageStampRefusal` (#12981).
    try {
      await this.engine.update(
        'sys_share_link',
        {
          id: row.id,
          last_used_at: new Date().toISOString(),
          use_count: (row.use_count ?? 0) + 1,
        },
        { context: SYSTEM_CTX },
      );
    } catch (err) {
      this.reportUsageStampRefusal(row, err);
    }

    return { link: withoutPasswordHash(row), redactFields };
  }

  /**
   * [#21839] Re-hash a link's password from a legacy stored form into the
   * current one, after `resolveToken` verified the presented password against
   * it. The plaintext is the presented one, so the new hash verifies the same
   * password the old one did — the link keeps working, with the weak form gone.
   *
   * A refusal does not block the read (the holder proved the password and is
   * owed the record), and the legacy hash it leaves behind still verifies. But
   * the upgrade is a claimed persistence — the stored form was meant to stop
   * being the weak one — so a refusal is reported at `error`, once per service
   * instance, the way `reportUsageStampRefusal` reports the usage stamp. The
   * report names the link, never the password or either hash.
   */
  private async upgradeLegacyPasswordHash(row: ShareLink, password: string): Promise<void> {
    try {
      const upgraded = await this.hashPassword(password);
      await this.engine.update(
        'sys_share_link',
        { id: row.id, password_hash: upgraded },
        { context: SYSTEM_CTX },
      );
    } catch (err) {
      if (this.passwordUpgradeRefusalReported) return;
      this.passwordUpgradeRefusalReported = true;
      const cause = (err as { message?: unknown } | null | undefined)?.message ?? err;
      const message =
        '[share-link] legacy password hash upgrade REFUSED — a protected link still stores its password in the '
        + 'legacy fast-hash form. The link keeps resolving (the legacy form still verifies), so nothing looks '
        + 'broken, but the stored form is not the slow hash it should now be. Fix: resolve the storage refusal '
        + 'named as the cause (the `sys_share_link` table, the driver, or the system-context write path); the '
        + 'upgrade is retried on the link\'s next successful redemption. Reported ONCE per service instance — '
        + `later refusals are silent. Cause: ${String(cause)}`;
      const meta = {
        link: row.id,
        object: row.object_name,
        record: row.record_id,
        reason: (err as { code?: unknown } | null | undefined)?.code ?? 'UNKNOWN',
      };
      if (this.logger?.error) this.logger.error(message, meta);
      else this.logger?.warn?.(message, meta);
    }
  }

  /**
   * [#12981] Storage refused the `use_count` / `last_used_at` stamp that
   * `resolveToken` issues on a successful resolution. Report it as a
   * durability degradation — ONCE per service instance.
   *
   * ## Why this is a durability site and not "usage telemetry"
   *
   * The catch this reporter replaced said "best-effort — usage telemetry is a
   * nice-to-have". The persistence CLAIM, though, is not made by
   * `resolveToken`'s response (which carries neither counter; its two public
   * HTTP callers project a nine-field whitelist that excludes both). It is
   * made by the declarations: `sys_share_link` declares `use_count` as
   * "Incremented by resolveToken on every successful resolution" and
   * `last_used_at` as "Stamped by resolveToken; used by the dashboard to
   * highlight active links", both `readonly: true` — which is exactly why this
   * write goes out under `SYSTEM_CTX` (`isSystem` exempts statically readonly
   * fields). And the shipped `active_links` grid lists both columns. So after
   * a swallowed refusal: HTTP 200 to the holder, and an admin grid asserting a
   * count the system's own declaration defines — now wrong, with no signal
   * anywhere. AGENTS.md → "Degradation log levels", in its own words:
   * persisted state and runtime state disagree while nothing looks broken.
   * ⇒ `error`, not `warn`. Neither legal alternative applies: the failure is
   * handed to no caller, and a write was genuinely issued.
   *
   * ## Why ONCE, per instance, never reset
   *
   * `resolveToken` runs on EVERY public share-link request. A line per refused
   * stamp is the mirror-image failure the rule names — "say it once, at the
   * first degradation, not once per failed write" — a flood nobody reads,
   * which is what made the founding incident's `warn` unreadable. The latch is
   * per service instance (the plugin builds one) and deliberately does not
   * reset on a later successful stamp: a latch that reset would print on every
   * other request under flapping storage, i.e. the per-request flood again.
   * Later refusals are silent BY DESIGN, and the one line says so.
   *
   * ## The sink, and why `error` is reachable here (published-sink level ruling, commit 953a81f4a)
   *
   * `ShareLinkServiceOptions['logger']` is the `{ info?, warn, error? }` shape
   * — `error` optional, `warn` required and guaranteed (#9754 / #10556) — the
   * ruling's own option-C terminal shape, and already published. What the
   * ruling forbids is raising a site to `error` when that means GROWING
   * `error?` onto a published sink that lacks it (its option B); this sink
   * declares it, so nothing is widened. Spelled the `outbox-sweep.ts` way: a
   * conditional `error?.(…)` call against a host sink without `error` emits
   * nothing, so the `warn` fallback is an explicit branch.
   */
  private reportUsageStampRefusal(row: ShareLink, err: unknown): void {
    if (this.usageStampRefusalReported) return;
    this.usageStampRefusalReported = true;
    const cause = (err as { message?: unknown } | null | undefined)?.message ?? err;
    const message =
      '[share-link] usage stamp REFUSED — `use_count` / `last_used_at` on `sys_share_link` are NOT being '
      + 'persisted. Links keep resolving normally (the holder is still served the record), so nothing looks '
      + 'broken, but the `active_links` grid and every "how often was this link used" audit now under-count. '
      + 'Fix: resolve the storage refusal named as the cause (the `sys_share_link` table, the driver, or the '
      + 'system-context write path); stamps refused meanwhile are NOT replayed. Reported ONCE per service '
      + `instance — later refusals are silent. Cause: ${String(cause)}`;
    const meta = {
      link: row.id,
      object: row.object_name,
      record: row.record_id,
      reason: (err as { code?: unknown } | null | undefined)?.code ?? 'UNKNOWN',
    };
    if (this.logger?.error) this.logger.error(message, meta);
    else this.logger?.warn?.(message, meta);
  }

  /**
   * [#5190 / commit fc9ba76a5] Read the shared record at redemption time: the existence
   * probe, and — when the object declares an eligibility predicate — the row
   * that predicate is judged on. `null` means "do not serve".
   *
   * Read under the SYSTEM context on purpose: the questions are EXISTENCE and
   * the object's own POLICY, not the holder's visibility — the token is the
   * authorisation, and an anonymous holder has no context to read under in the
   * first place.
   *
   * Fails CLOSED. A probe that throws (driver blip, unregistered object) is an
   * unanswered question, and an unanswered question must not authorise: the
   * caller treats `null` exactly like revoked. Note this is the OPPOSITE
   * direction from the orphan sweep, which leaves rows alone when its probe
   * fails — and for the same principle. Neither acts on an unanswered question;
   * for a grant the safe direction is "deny", for a deletion it is "keep".
   *
   * [commit fc9ba76a5] `withRecord` widens the projection from `['id']` to the whole row
   * rather than issuing a second query, and it widens ONLY when a predicate is
   * there to read it: an object with no `eligibility` key keeps the exact
   * `id`-only probe it has always had.
   */
  private async loadRecordForServing(
    object: string | null | undefined,
    recordId: string | null | undefined,
    withRecord: boolean,
  ): Promise<Record<string, unknown> | null> {
    if (!object || !recordId) return null;
    try {
      const rows = await this.engine.find(String(object), {
        where: { id: recordId },
        ...(withRecord ? {} : { fields: ['id'] }),
        limit: 1,
        context: SYSTEM_CTX,
      } as any);
      const found = Array.isArray(rows) ? rows[0] : undefined;
      return (found as Record<string, unknown> | undefined) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * [commit fc9ba76a5] The redemption half of the eligibility gate.
   *
   * ## It is the MINT gate, called again
   *
   * The verdict comes from `assertEligible` itself, not from a second
   * evaluation written to match it. Mint and redemption therefore cannot drift
   * on strictness (`true`, never merely truthy), on the declared-field binding,
   * or on which faults refuse: there is one implementation and both seams call
   * it.
   *
   * ## Why the answer collapses to a boolean here (ruling item 2, 2026-08-31)
   *
   * `assertEligible` throws two distinct codes on purpose —
   * `RECORD_NOT_ELIGIBLE` (this record does not qualify) and
   * `ELIGIBILITY_UNEVALUABLE` (the predicate is broken for every record until
   * its author fixes it) — because at MINT they reach a caller who has already
   * proved they can see the record, and the distinction tells them which thing
   * to fix.
   *
   * At REDEMPTION the caller may hold nothing but the token. Telling such a
   * caller "does not exist" apart from "revoked" apart from "no longer
   * eligible" is an existence oracle, judged here the same way the
   * `RESOURCE_NOT_FOUND` family is. So every refusal collapses into the one
   * answer revoked, expired and record-gone already give: `null` — no code, no
   * distinct error, nothing an anonymous holder can read a policy out of.
   *
   * The human-readable "why this link died" is not discarded; it goes to the
   * server-side log, which is where the ruling puts it.
   */
  private stillEligible(
    eligibility: string,
    record: Record<string, unknown>,
    schema: any,
    row: ShareLink,
  ): boolean {
    try {
      assertEligible(eligibility, record, schema, String(row.object_name));
      return true;
    } catch (err: any) {
      this.logger?.warn?.(
        '[share-link] redemption refused — the record is no longer eligible under publicSharing.eligibility',
        {
          link: row.id,
          object: row.object_name,
          record: row.record_id,
          // The distinction the anonymous response deliberately withholds. It
          // is readable HERE, and only here.
          reason: err?.code ?? 'UNKNOWN',
          detail: err?.message,
        },
      );
      return false;
    }
  }

  /**
   * [#5190] Delete every `sys_share_link` row belonging to records that have
   * just been deleted — the cascade half, driven by `record-share-cascade.ts`.
   *
   * DELETE, not `revoked_at`: the row's whole subject is gone, so there is no
   * link left to keep a revocation record OF, and the issue names the growth
   * this table would otherwise show (`sys_share_link` only ever grows, and
   * Setup's link lists point at records that do not exist). It is also what
   * #5103 does to the sibling table for the same reason. A link the ADMIN
   * revoked still keeps its audit row — that path is untouched.
   */
  async revokeLinksForDeletedRecords(
    object: string,
    recordIds: readonly string[],
  ): Promise<void> {
    await deleteRowsForDeletedRecords(
      this.engine,
      SHARE_LINK_SWEEP_SUBJECT.table,
      object,
      recordIds,
    );
  }

  /**
   * [#5190] Remove every share link whose RECORD no longer exists.
   *
   * The `sys_share_link` twin of `SharingService.sweepOrphanedRecordShares`,
   * running the very same walk (`record-orphan-cleanup.ts`): keyset pages, a
   * scan cap that reports itself, one batched existence probe per object per
   * page, and rows left strictly alone when that probe fails.
   *
   * Called on `kernel:bootstrapped` (unscoped — every link that predates the
   * cascade, plus anything a crashed hook missed) and from the cascade's
   * unbounded-delete branch (scoped to one object).
   */
  async sweepOrphanedShareLinks(
    options?: OrphanShareSweepOptions,
  ): Promise<OrphanShareSweepResult> {
    return sweepOrphanedRowsByRecordExistence(
      this.engine,
      SHARE_LINK_SWEEP_SUBJECT,
      options,
      this.logger,
    );
  }
}
