// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * assembleExecutionContext — the SINGLE assembly of an inbound request's
 * {@link ExecutionContext}, shared by every transport entry point.
 *
 * `resolveAuthzContext` (next door) already made AUTHORIZATION resolution
 * single-sourced. The step AFTER it — turning the resolved
 * {@link ResolvedAuthzContext} into the `ExecutionContext` envelope that
 * reaches enforcement — stayed hand-written per transport, and that duplication
 * produced a measured defect family:
 *
 *  - **#6071 — field drift.** The REST copy never set `principalKind`, so every
 *    enforcement judgment reading it (explain's guest⇒EXTERNAL floor, the
 *    security plugin's agent baseline, the perf-disclosure gate) was silently
 *    never-true on that face.
 *  - **commit 8e13ca876 / #6551 — dropped fields.** The share-link copies omitted
 *    `accessible_org_ids`, and the `group` posture's Layer 0 wall reads it
 *    directly: real 403s for callers who should have been let through. Both
 *    surfaces were since converted to pass the WHOLE envelope through.
 *
 * Both defects are the same shape: a field exists on `ExecutionContext`, one
 * copy carries it, another silently does not. This module makes that shape
 * unrepresentable by CLOSING the field set with a type
 * ({@link ExecutionContextEntryFields}) — every field a transport entry point
 * decides must be decided HERE, explicitly, and a new `ExecutionContext` field
 * fails to compile until it is either assembled or listed as
 * non-entry-resolved.
 *
 * ## Two named entries — the anonymous face is genuinely divergent (commit f586f1a89)
 *
 * ⭐ The record of this decision is ADR-0138 D9
 * (`docs/adr/0138-guest-model-anonymous-principal-doors-grants-and-organization.md`),
 * which transcribes the ruling below; until it was accepted, the ruling lived
 * only in this comment. Read the record before changing either entry. ADR-0138
 * D2 closes the adoption rule this section states: an unauthenticated request
 * is served by exactly six door classes — the public form doors, share links,
 * the public book and doc metadata reads, `authRequired: false` endpoints of
 * `type: 'object_operation'`, `authRequired: false` endpoints of
 * `type: 'flow'`, and the `acl: 'public_read'` file download. Only the two
 * endpoint classes serve the guest envelope {@link assembleExecutionContextOrGuest}
 * builds (the runtime face assembles it for every sessionless request, and
 * every other domain refuses it, since it carries no `userId`); the other four
 * derive their own narrow authorization from a declaration; everything else
 * answers 401, decided once per domain. A surface
 * adopting the guest entry outside that list is an amendment of ADR-0138, never
 * a call site added here. The list itself is recorded and ratcheted in the
 * authorization conformance matrix
 * (`packages/qa/dogfood/test/authz-conformance.matrix.ts`).
 *
 * The maintainer ruling of 2026-08-08 (Option A, landed as commit f586f1a89) settled the one
 * question that blocked convergence: what an anonymous request yields.
 *
 *  - {@link assembleExecutionContext} — the DEFAULT, fail-closed entry. No
 *    resolved principal → `undefined`, and the surface answers 401. This is the
 *    REST face's contract, unchanged.
 *  - {@link assembleExecutionContextOrGuest} — the EXPLICIT guest entry. No
 *    resolved principal → a first-class guest envelope
 *    (`principalKind: 'guest'`, `positions: ['guest']`), which the runtime /
 *    MCP dispatcher has always produced and whose consumers are live
 *    (`plugin-security/explain-engine.ts`: guest ⇒ `EXTERNAL` posture). A
 *    surface adopts this entry ONLY when its product semantics serve anonymous
 *    principals.
 *
 * Neither surface's runtime behaviour changes. What changes is that the
 * divergence is now NAMED API rather than drift — and the same is true of the
 * per-face values below (`accessToken`, `oauth`, `localization`): they are
 * REQUIRED inputs, so a face cannot silently omit one, and what a face chooses
 * to withhold it withholds on the record.
 *
 * Options B (guest everywhere — turns REST's anonymous 401s into authz-shaped
 * denials and makes anonymous-serving the DEFAULT posture of a new surface) and
 * C (no-ctx everywhere — deletes the guest principal, the `guest` position and
 * explain's `EXTERNAL` floor) were both considered and rejected: each breaks a
 * live consumer side.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';

import type { AuthGate } from './auth-gate.js';
import type { ResolvedAuthzContext } from './resolve-authz-context.js';

/**
 * `ExecutionContext` fields a transport ENTRY POINT does not resolve — they are
 * per-operation flags, engine internals, or attribution supplied further down
 * the stack. Listing one here is a deliberate, reviewable statement that no
 * request-identity resolution produces it; everything NOT listed is part of the
 * closed entry set below and must be assembled.
 *
 * - `actor` / `attributedUserId` — audit attribution, set by the host or the
 *   hook layer (ADR-0014 D2, #4586), never by identity resolution.
 * - `rlsMembership` — engine-side RLS scoping cache.
 * - `transaction` / `traceId` — per-operation handles.
 * - `flowRunId`, `flowRootRunId`, `skipTriggers`, `skipAutomations`, `seedReplay`,
 *   `skipStateMachine`, `preserveAudit`, `keptOptionValues` — per-write
 *   behaviour flags, server-constructed at the call site (`keptOptionValues`
 *   by the import runner, from the cells one import kept).
 * - `surface` — the door an ACTION INVOCATION came through (#27908), set by
 *   the action doors themselves on the invocation's envelope, never by
 *   identity resolution: the same credential reaches both doors.
 * - `approvalRestoreRequestId`, `approvalRestoreFlowName` — the approval's
 *   own-write mark (ADR-0019 amendment R4), set by the approvals plugin on
 *   its restore's update alone, never by identity resolution, so no request
 *   envelope carries it.
 * - `agentChain` — the agent chain a write descends from (ADR-0165 D6),
 *   stamped by an agent run's own envelope and copied by hooks and flows;
 *   provenance no door reads from a request, so no request envelope carries
 *   it.
 */
type NonEntryExecutionContextField =
  | 'actor'
  | 'attributedUserId'
  | 'rlsMembership'
  | 'transaction'
  | 'traceId'
  | 'flowRunId'
  | 'flowRootRunId'
  | 'skipTriggers'
  | 'skipAutomations'
  | 'seedReplay'
  | 'skipStateMachine'
  | 'preserveAudit'
  | 'keptOptionValues'
  | 'surface'
  | 'approvalRestoreRequestId'
  | 'approvalRestoreFlowName'
  | 'agentChain';

/**
 * The CLOSED field set every transport entry point must decide. Derived from
 * `ExecutionContext` itself, so adding a field to `ExecutionContextSchema`
 * widens this union automatically — and the assembly below stops compiling
 * until the new field is either assembled or declared non-entry-resolved.
 */
export type EntryExecutionContextField = Exclude<
  keyof ExecutionContext,
  NonEntryExecutionContextField
>;

/**
 * One value per closed field. Every key is REQUIRED (`-?`) while the VALUE may
 * be `undefined` — the decision may not be omitted, only made explicitly. This
 * is the type that makes the #6071 drift class unrepresentable.
 */
export type ExecutionContextEntryFields = {
  [K in EntryExecutionContextField]-?: ExecutionContext[K];
};

/**
 * Emission order of the assembled envelope, and a second, independent
 * exhaustiveness bite: `satisfies` rejects a stale name, and
 * `_ENTRY_FIELDS_EXHAUSTIVE` below rejects a missing one.
 */
export const ENTRY_EXECUTION_CONTEXT_FIELDS = [
  'positions',
  'permissions',
  'permissionSetAddresses',
  'systemPermissions',
  'isSystem',
  'principalKind',
  'onBehalfOf',
  'performedBy',
  'impersonatedBy',
  'audience',
  'userId',
  'tenantId',
  'email',
  'accessToken',
  'tabPermissions',
  'posture',
  'authGate',
  'org_user_ids',
  'accessible_org_ids',
  'organization_grants',
  'oauthScopes',
  'timezone',
  'locale',
  'workspaceLocale',
  'currency',
] as const satisfies readonly EntryExecutionContextField[];

/**
 * Compile-time proof that {@link ENTRY_EXECUTION_CONTEXT_FIELDS} covers the
 * whole closed set. A new `ExecutionContext` field that is neither assembled
 * nor listed as non-entry-resolved makes this `never`, and the initializer
 * below fails to compile.
 */
type MissingEntryField = Exclude<
  EntryExecutionContextField,
  (typeof ENTRY_EXECUTION_CONTEXT_FIELDS)[number]
>;
const _ENTRY_FIELDS_EXHAUSTIVE: [MissingEntryField] extends [never] ? true : never = true;
void _ENTRY_FIELDS_EXHAUSTIVE;

/**
 * OAuth 2.1 access-token provenance. Reaches the assembler from the `/mcp`
 * dispatch door ALONE (`acceptOAuthAccessToken`) — OAuth bearers carry coarse
 * tool-family scopes enforced at MCP tool dispatch, so honouring them on
 * another surface would bypass that scope model entirely.
 */
export interface OAuthTokenProvenance {
  /** The human `sub` the token was issued for. */
  userId: string;
  /** Granted scopes, surfaced on the envelope so MCP can narrow tool families. */
  scopes: string[];
  /**
   * The authorized client (`azp`). Present ⇒ this is an AI AGENT acting on
   * behalf of the human `userId`; absent ⇒ the token names no client and the
   * principal stays human (the scopes are still surfaced).
   */
  clientId?: string;
  /**
   * The agent's OWN permission CEILING, derived from {@link scopes} by the door
   * that speaks the OAuth scope vocabulary
   * (`scopesToAgentPermissionSets`, `@objectstack/spec/ai`).
   *
   * Interpreted THERE and not here on purpose: the scope vocabulary is
   * MCP-domain knowledge and `@objectstack/core` is the microkernel — it should
   * not acquire a dependency on the AI subdomain (concretely, every package
   * whose test config aliases `@objectstack/core` to its source would then have
   * to resolve `@objectstack/spec/ai` too, down to `driver-memory`). What the
   * ceiling REPLACES on the envelope is decided below, once, for every face —
   * and that is the part that drifted.
   */
  scopePermissions: string[];
  /**
   * Whether the token carries the user's consent to let this agent invoke
   * actions on their behalf — the `actions:execute` scope
   * (`MCP_OAUTH_SCOPE_ACTIONS`), evaluated at the same door for the same
   * reason.
   */
  delegatesActions: boolean;
}

/** Reference localization for an authenticated principal (@see resolveLocalizationContext). */
export interface EntryLocalization {
  timezone?: string;
  locale?: string;
  currency?: string;
}

/**
 * Everything the shared assembly needs. Every key is REQUIRED so a face cannot
 * silently omit one — a face that has no value for an input passes `undefined`
 * on the record, which is what turns the remaining divergences into named API.
 */
export interface ExecutionContextAssemblyInput {
  /** The shared authorization envelope (@see resolveAuthzContext). */
  authz: ResolvedAuthzContext;
  /**
   * OAuth access-token provenance, or `undefined` on a face that does not
   * accept one. Only the `/mcp` dispatch door passes a value; REST passes
   * `undefined` — which is why an OAuth-delegated agent (`onBehalfOf`,
   * `oauthScopes`) is not representable there. An AI service account's key
   * makes `principalKind: 'agent'` on every face (ADR-0151 D3), with no
   * `onBehalfOf`: that agent is its own subject, read from `authz`.
   */
  oauth: OAuthTokenProvenance | undefined;
  /**
   * Resolved reference localization, or `undefined` when the face resolved
   * none (anonymous requests have no scope to resolve against).
   */
  localization: EntryLocalization | undefined;
  /**
   * The request's OWN locale preference (`Accept-Language`, `?locale`, …),
   * which wins over the workspace default; `undefined` when the caller
   * expresses none. Each face extracts it its own way — the PRECEDENCE lives
   * here so the two cannot disagree about it (#3957).
   */
  requestLocale: string | undefined;
  /**
   * The session bearer to carry on the envelope, surfaced to hooks as
   * `session.accessToken` (`objectql/engine.ts` `buildSession`,
   * `spec/data/hook.zod.ts`).
   *
   * A NAMED per-face divergence, preserved deliberately (commit f586f1a89): the runtime /
   * MCP dispatcher passes `authz.accessToken`; the REST face has never carried
   * it and passes `undefined`, because widening a published hook surface to
   * expose the session token on a second transport is a product decision, not a
   * refactor. Being a required input, the choice is on the record at each face
   * instead of being an omission nobody can see.
   */
  accessToken: string | undefined;
  /**
   * [ADR-0069] The AUTHENTICATION-policy gate posture resolved for this
   * request's session (expired password / enforced MFA), or `undefined` when
   * the face resolves none — normalize a session user through
   * `normalizeAuthGate` rather than copying its `authGate` verbatim.
   *
   * A NAMED per-face divergence, on the same footing as {@link accessToken}
   * (#7280):
   *
   *  - the **REST** face lifts it onto the envelope, because that is where its
   *    consumer reads it (`RestServer.enforceAuth` → `403 { code, message }`);
   *  - the **runtime / MCP dispatcher** passes `undefined`, because it enforces
   *    the same ADR-0069 gate at its OWN seam (`HttpDispatcher.enforceAuthGate`
   *    calls `evaluateAuthGate` there on the admission's posture) and never reads
   *    `context.authGate` — carrying it would be a second, unread copy.
   *
   * Until #7280 declared it, this posture reached the envelope through an
   * `as any` spread AFTER assembly, which put it outside this closed set
   * entirely — the blind spot the set exists to remove.
   */
  authGate: AuthGate | undefined;
}

/** Drop `undefined`-valued keys, emitting in the closed set's declared order. */
function emit(fields: ExecutionContextEntryFields): ExecutionContext {
  const ctx: Record<string, unknown> = {};
  for (const key of ENTRY_EXECUTION_CONTEXT_FIELDS) {
    const value = fields[key];
    if (value !== undefined) ctx[key] = value;
  }
  return ctx as ExecutionContext;
}

/**
 * Decide every field of the closed set. The one branch is the principal's
 * PROVENANCE (agent / human / guest); everything else is a single expression
 * shared by every face.
 */
function entryFields(
  input: ExecutionContextAssemblyInput,
  anonymous: boolean,
): ExecutionContextEntryFields {
  const { authz, oauth, localization, requestLocale, accessToken, authGate } = input;

  // [ADR-0090 D10 — agent principal] An OAuth access token naming an authorized
  // client (`azp`) is an AI agent acting ON BEHALF OF the human `sub`. The
  // agent's OWN grants are its scope-derived CEILING, NOT the user's — so the
  // user-derived positions/permissions/systemPermissions are REPLACED with that
  // ceiling. The human stays the delegator (`onBehalfOf`), and the security
  // engine intersects the two so the agent can never exceed EITHER its
  // consented scope OR the user's own reach (confused-deputy prevention).
  // `userId` stays the human so owner-stamping and `current_user.*` RLS resolve
  // to them.
  //
  // [ADR-0151 D3] An AI service account is an agent principal of a different
  // provenance: its own subject. Its API key admits it, its row says so
  // (`authz.principalKind`), and it acts for nobody — no `onBehalfOf`, so no
  // intersection with anyone's grants: its own explicit grants are its whole
  // authority, under the agent ceiling. It carries no system permission. It
  // takes precedence over the OAuth arm: an account never consents to a client,
  // so no token names it, and an `onBehalfOf` naming it as a person would be
  // false.
  const account = !anonymous && authz.principalKind === 'agent';
  const agent = !anonymous && !account && oauth?.clientId ? oauth : undefined;

  return {
    // [ADR-0090 D9/D10] Principal taxonomy at the HTTP entry: a session-backed
    // request is a human principal; a sessionless one is a guest, holding the
    // built-in `guest` position implicitly and exclusively. Internal engine
    // calls that construct bare contexts never pass through here, so the
    // security plugin's empty-context skip path keeps its meaning.
    positions: agent ? [] : anonymous ? ['guest'] : authz.positions,
    permissions: agent ? agent.scopePermissions : authz.permissions,
    // [ADR-0150 D3] The address of each set the resolver granted, as the
    // security catalog resolved it (`ResolvedAuthzContext.permissionSetAddresses`):
    // the evaluator resolves each exactly, so it never picks between two
    // holders of a name. An agent principal's `permissions` are its
    // scope-derived ceiling names, which carry no address and resolve by D3
    // with no caller. Undefined is dropped by emit().
    permissionSetAddresses: agent ? undefined : authz.permissionSetAddresses,
    // [ADR-0090 D10] System capabilities on the agent principal gate business
    // ACTION invocation (`actionPermissionError` reads `ctx.systemPermissions`)
    // — a door SEPARATE from the object CRUD/FLS/RLS intersection, which is
    // driven by the resolved ceiling SETS (they carry no caps, so cap-gated
    // OBJECT access stays denied to the agent regardless of this line). The
    // `actions:execute` scope IS the user's consent to let this agent invoke
    // actions on their behalf; without it the agent holds none.
    systemPermissions: account
      ? []
      : agent
        ? agent.delegatesActions
          ? (authz.systemPermissions ?? [])
          : []
        : authz.systemPermissions,
    isSystem: false,
    principalKind: agent || account ? 'agent' : anonymous ? 'guest' : 'human',
    onBehalfOf: agent ? { userId: authz.userId!, principalKind: 'human' } : undefined,
    // [ADR-0090 D10 rule 4 — dual attribution] The same `azp` that made this
    // an agent principal, carried as the PERFORMER so the write is attributable
    // to the client and not only to the human it acts for. Until now the value
    // was consumed as a boolean here and dropped: `onBehalfOf` recorded WHO was
    // delegated FROM, and nothing downstream could name WHO acted, which left
    // an agent's `sys_audit_log` row byte-identical to the human's own (#17022).
    //
    // Attribution, not authorization: `userId` still stays the human above, the
    // ceiling still travels on `permissions`/`systemPermissions`, and no
    // security middleware reads this. `agent?.clientId` rather than `agent` is
    // what narrows the optional away — the guard that made `agent` truthy is
    // this same property.
    performedBy: agent?.clientId ? { clientId: agent.clientId } : undefined,
    // The administrator who started the impersonation session that admitted
    // `userId` (the resolver's session arm reads `session.impersonatedBy`).
    // Attribution, not authorization, in the shape `performedBy` uses: the
    // subject stays the impersonated user above, whose grants the envelope
    // carries, and no security middleware reads this. An anonymous entry has
    // no session to have been minted for anyone.
    impersonatedBy: anonymous ? undefined : authz.impersonatedBy,
    // [ADR-0090 D10/D11 · ruling of record 6355206139, letter B] The resolver's
    // population stamp: `'external'` for a holder of `org_external`, absent
    // (read as 'internal') otherwise. It rides an AGENT envelope too: the
    // population is the human's, and the agent's on-behalf-of leg is re-run
    // under this same envelope by the OWD floor (`plugin-sharing`), so an
    // agent acting for an external is floored exactly as the external is.
    // A guest is never external: it has no membership.
    audience: anonymous ? undefined : authz.audience,
    userId: authz.userId,
    tenantId: authz.tenantId,
    email: authz.email,
    accessToken,
    tabPermissions: authz.tabPermissions,
    // [ADR-0095 D2 / #2947] The derived posture rung, carried so every
    // transport presents enforcement the SAME value. Present only for an
    // authenticated principal (guest → absent).
    posture: authz.posture,
    // [ADR-0069 / #7280] The AUTHENTICATION-policy gate, carried for the seam
    // that reads it off the envelope (REST's `enforceAuth`). Anonymous → never:
    // a guest has no authenticated session for a policy gate to attach to, so
    // "gated guest" is not a state this entry can emit even if a face passed
    // one.
    authGate: anonymous ? undefined : authGate,
    /** Fellow-org user IDs for RLS scoping of identity tables. */
    org_user_ids: authz.org_user_ids,
    // [ADR-0105 D2] The caller's org access set — the `group` posture's Layer 0
    // wall reads it directly, so every transport must carry it (commit 8e13ca876).
    accessible_org_ids: authz.accessible_org_ids,
    // [ADR-0105 D4] …and what the caller holds in each of them, which is what
    // judges that organization's rows. An agent's own grants are its ceiling,
    // the same in every organization: the human it acts for is resolved on the
    // delegator's leg, with their own.
    organization_grants: agent ? undefined : authz.organization_grants,
    // OAuth provenance: surface the token's granted scopes so the MCP
    // dispatcher can narrow the exposed tool families (undefined for every
    // other provenance = not scope-limited).
    oauthScopes: oauth && authz.userId === oauth.userId ? oauth.scopes : undefined,
    // Anonymous → no localization (no scope to resolve against); the engine
    // default stands. [#3957] The request's OWN language preference wins over
    // the workspace default, so a rejection message is not rendered in English
    // beside the Chinese label of the very field it names.
    timezone: anonymous ? undefined : localization?.timezone,
    locale: anonymous ? undefined : (requestLocale ?? localization?.locale),
    // The workspace default alone, beside the fold above: the second rung of
    // the user-text ladder (`ExecutionContextSchema.workspaceLocale`).
    workspaceLocale: anonymous ? undefined : localization?.locale,
    currency: anonymous ? undefined : localization?.currency,
  };
}

/**
 * The DEFAULT, fail-closed entry (commit f586f1a89, the ruled Option A). An unauthenticated request
 * yields NO context — the surface answers 401. Every surface uses this one
 * unless serving anonymous principals is part of its product semantics.
 */
export function assembleExecutionContext(
  input: ExecutionContextAssemblyInput,
): ExecutionContext | undefined {
  if (!input.authz.userId) return undefined;
  return emit(entryFields(input, false));
}

/**
 * The EXPLICIT guest entry (commit f586f1a89, the ruled Option A). An unauthenticated request becomes
 * a first-class guest principal — `principalKind: 'guest'`, `positions:
 * ['guest']` — which enforcement consumers read today
 * (`plugin-security/explain-engine.ts`: guest ⇒ `EXTERNAL` posture).
 *
 * Adopt this ONLY on a surface that genuinely serves anonymous principals: the
 * built-in `guest` position is the declared vocabulary for "what anonymous may
 * do", and handing a guest envelope to a surface that previously answered 401
 * converts an authentication failure into an authorization evaluation.
 */
export function assembleExecutionContextOrGuest(
  input: ExecutionContextAssemblyInput,
): ExecutionContext {
  return emit(entryFields(input, !input.authz.userId));
}

/**
 * The locales a door hands a producer of user-facing text, in ladder order: the
 * request's locale (the fold `locale`, which is the request's own when it names
 * one and the workspace default otherwise), then the workspace default alone
 * (`workspaceLocale`). That is the ladder `ApiErrorSchema.userMessage`
 * ("Language") declares, before its `en` floor, as the two values
 * `SaveMetaItemRequestSchema.userTextLocales` carries. Unset rungs are left
 * out, so an anonymous or unlocalized caller yields `[]`: the producer's `en`.
 */
export function userTextLocalesOf(
  ctx: { readonly locale?: string; readonly workspaceLocale?: string } | null | undefined,
): string[] {
  const locales: string[] = [];
  for (const value of [ctx?.locale, ctx?.workspaceLocale]) {
    if (typeof value === 'string' && value.length > 0) locales.push(value);
  }
  return locales;
}
