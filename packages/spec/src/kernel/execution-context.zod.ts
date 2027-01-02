// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

/**
 * Execution Context Schema
 * 
 * Defines the runtime context that flows from HTTP request → data operations.
 * This is the "identity + environment" envelope that every data operation can carry.
 * 
 * Design:
 * - All fields are optional for backward compatibility
 * - `isSystem` bypasses permission checks (for internal/migration operations)
 * - `transaction` carries the database transaction handle for atomicity
 * - `traceId` enables distributed tracing across microservices
 * 
 * Usage:
 *   engine.find('account', { context: { userId: '...', tenantId: '...' } })
 */
import { lazySchema } from '../shared/lazy-schema';
import { requiredOneOf } from '../shared/refinement-projection';
import { AuthzPostureSchema } from '../security/explain.zod';

/**
 * [ADR-0069 · #23287, ruling C′ item 1] The CLOSED vocabulary of
 * authentication-policy posture codes — every `code` an `authGate` may carry.
 *
 * - `PASSWORD_EXPIRED` — the password is older than `passwordExpiryDays`.
 * - `PASSWORD_RESET_REQUIRED` — an administrator forced a password change
 *   (`sys_user.must_change_password`). It used to reuse `PASSWORD_EXPIRED`;
 *   the ruling gives the forced act its own code, because the forced reset and
 *   natural expiry are different events with a different follow-up (the forced
 *   act carries its own revocation switch).
 * - `MFA_REQUIRED` — enforced multi-factor is not yet enrolled and the grace
 *   window has elapsed.
 *
 * A new posture is a member added HERE, together with its row in
 * {@link AUTH_GATE_SCOPES}: the table is typed total over this enum, so a code
 * without a declared scope does not compile.
 */
export const AuthGateCodeSchema = z.enum(['PASSWORD_EXPIRED', 'PASSWORD_RESET_REQUIRED', 'MFA_REQUIRED']);
export type AuthGateCode = z.input<typeof AuthGateCodeSchema>;

/**
 * [ADR-0069 · #23287, ruling C′ item 1] What a posture HOLDS.
 *
 * - `account` — the user's standing: every credential the user holds is held,
 *   so an API key whose owner holds such a posture is refused with the same
 *   code a session gets.
 * - `credential` — password sign-in alone: the session is held, and the user's
 *   API keys keep working.
 */
export const AuthGateScopeSchema = z.enum(['account', 'credential']);
export type AuthGateScope = z.input<typeof AuthGateScopeSchema>;

/**
 * [ADR-0069 · #23287, ruling C′ items 1 and 2] Each posture code's scope,
 * declared ONCE, beside the codes it scopes. The API-key admission seam
 * (`resolveApiKeyAdmission`, `@objectstack/core`) reads this table to decide
 * whether a key's owner is held; no consumer restates it.
 *
 * Natural password expiry and the forced reset hold the password sign-in
 * only. Enforced MFA holds the account. A future account-standing posture (a
 * suspension, say) is `account`.
 */
export const AUTH_GATE_SCOPES: Readonly<Record<AuthGateCode, AuthGateScope>> = Object.freeze({
  PASSWORD_EXPIRED: 'credential',
  PASSWORD_RESET_REQUIRED: 'credential',
  MFA_REQUIRED: 'account',
});

/**
 * [ADR-0150 D3] The address of ONE granted permission set: the package that
 * holds it and its name. Permission sets are behavioural metadata, identified
 * by `(package, name)`, so a name alone does not say which set a principal
 * holds once two packages may each declare one of that name.
 *
 * `packageId` is a non-empty package id, or `null` for a set that no package
 * holds: one the environment authored, or one the platform registers. It is
 * always present, never omitted, and never `''`: an address names its
 * holder, the `null` holder included (the `packageId: z.string().nullable()`
 * spelling of the pending-drafts read in `api/protocol.zod.ts`, tightened to
 * non-empty).
 *
 * `posts` says WHERE the principal holds the set. A post is one held
 * (position, unit) pair: each position assignment that brings the set, with its
 * business unit (`sys_user_position.business_unit_id`) or `null` for an
 * assignment that names none; the `everyone` baseline and a membership role
 * under their position name, with `unit: null`; and a direct grant as
 * `{ position: null, unit: null }`. A set two posts bring carries both. Only an
 * assignment that counts for the grant itself counts here: inside its validity
 * window, in the active organization.
 *
 * The list is canonical, so two resolutions of the same facts carry equal
 * addresses: each post once, by position name and then by unit, `null` after
 * the names and ids. A record depth (`readScope` / `writeScope`) is read post
 * by post from the sets each post holds, and a post's `unit` /
 * `unit_and_below` depth applies in the post's unit. Nothing else reads the
 * posts, and the set's permission bits combine whatever the post.
 *
 * Optional: a producer that knows only which sets a principal holds omits the
 * key. Omitted means "not stated", never "held without a unit" (that is a post
 * with `unit: null`): a reader that needs the posts reads the person's grants
 * again.
 */
export const PermissionSetAddressSchema = lazySchema(() => z.object({
  packageId: z.string().min(1).nullable().describe('The package that holds the permission set, a non-empty package id; `null` for a set no package holds (environment-authored, or registered by the platform). Always present: an address names its holder.'),
  name: z.string().min(1).describe('The permission set\'s name, as its holder declares it (never rewritten or prefixed).'),
  posts: z.array(z.object({
    position: z.string().min(1).nullable().describe('The position the set is held through, the `everyone` baseline and a membership role included; `null` for a direct grant.'),
    unit: z.string().min(1).nullable().describe('The business unit the assignment is anchored to; `null` for a post without a unit.'),
  })).optional().describe('The posts the principal holds the set through, each a (position, unit) pair: every position assignment that brings it (inside its validity window, in the active organization), the `everyone` baseline and a membership role with `unit: null`, a direct grant with both `null`. Each once, by position then unit, `null` last. A record depth is read post by post, and a unit depth applies in the post\'s unit. Omitted: not stated by this producer.'),
}).describe('The address of one granted permission set (ADR-0150 D3): the package that holds it (`null` for the environment\'s own or the platform\'s), its name, and the posts it is held through.'));
/** Caller-supplied form of {@link PermissionSetAddressSchema}. */
export type PermissionSetAddress = z.input<typeof PermissionSetAddressSchema>;
/** Post-parse form of {@link PermissionSetAddressSchema}. */
export type PermissionSetAddressParsed = z.infer<typeof PermissionSetAddressSchema>;

/**
 * [ADR-0165 D6, "The carrier"] The agent chain a write descends from: the
 * agent runs that led to it, counted, so that one agent's write may start
 * another inside the bounds the agent record trigger asks (an agent does not
 * start itself again; a chain stops at its cap).
 *
 * Four members, because the bounds read two of them and a reader of a
 * refusal needs the other two: {@link rootRunId} names the first run of the
 * chain, {@link runId} and {@link agentId} the run this write descends from
 * most directly, and {@link length} how many agent runs the chain holds so
 * far, that run included.
 *
 * An agent run stamps it on every write it makes, in the background and in
 * the test panel alike, with `runId` and `agentId` equal to
 * `performedBy.runId` and `performedBy.agentId`. A run that a trigger started
 * from a write carrying a chain continues that chain: it keeps `rootRunId`
 * and adds one to `length`. Any other run starts one: `rootRunId` is its own
 * run id and `length` is 1.
 *
 * Provenance, never an authorization input, and server-constructed: no
 * transport entry point sets it, and no door reads it from a request.
 */
export const AgentChainSchema = lazySchema(() => z.object({
  rootRunId: z.string().min(1).describe('The id of the first agent run of the chain: the run that started it, whose own write carried no chain.'),
  runId: z.string().min(1).describe('The id of the agent run this write descends from most directly. Equal to `performedBy.runId` on that run\'s own writes.'),
  agentId: z.string().min(1).describe('The agent definition that run ran (its `name`). Equal to `performedBy.agentId` on that run\'s own writes. The agent record trigger does not start this agent off a write that carries the chain.'),
  length: z.number().int().min(1).describe('How many agent runs the chain holds so far, the run in `runId` included: 1 for a chain a run started, one more for each run that continued it. The agent record trigger starts no agent off a write whose chain has reached the cap.'),
}).describe('The agent chain a write descends from (ADR-0165 D6): the first run of the chain, the run this write descends from most directly and its agent, and how many runs the chain holds. Provenance, server-constructed, never an authorization input.'));
/** Caller-supplied form of {@link AgentChainSchema}. */
export type AgentChain = z.input<typeof AgentChainSchema>;
/** Post-parse form of {@link AgentChainSchema}. */
export type AgentChainParsed = z.infer<typeof AgentChainSchema>;

export const ExecutionContextSchema = lazySchema(() => z.object({
  /** Current user ID (resolved from session) */
  userId: z.string().optional(),

  /**
   * Stable principal label for AUDIT ATTRIBUTION when the operation is not a
   * real user — e.g. a service token (`svc:<name>`) or an automation. The audit
   * writer records this on `sys_audit_log.actor` so a non-user-authenticated
   * write (the class that left `user_id` null and made the os-790m7q env-delete
   * unattributable) is still attributable. `userId` takes precedence when set;
   * this is the fallback. The runtime/host sets it (e.g. the control plane's
   * service-mode auth) — the framework only defines + records the contract.
   */
  actor: z.string().optional(),

  /**
   * [#4586] The real HUMAN behind a write whose authorization subject is the
   * SYSTEM — **attribution only, never authorization**.
   *
   * The case it exists for: better-auth owns every write to the identity
   * tables (`sys_member`, `sys_user`, …) and its adapter runs them
   * `isSystem: true` **on purpose** — the route already authorized the action
   * under better-auth's own ACL (ADR-0092 D2 refuses user-context writes to
   * those tables outright). So the person who clicked *make admin* was known
   * exactly once, in the hook layer where the session exists, and was then
   * discarded: every `sys_member` role transition recorded "system" as its
   * actor. This field is the one hop that carries them through.
   *
   * **The invariant, and it is load-bearing:** nothing in the authorization
   * path reads this. It is not {@link userId} — that is the subject the
   * engine authorizes AS (RLS `current_user`, ownership stamps, permission
   * resolution). Promoting the attributed human to the write's authorization
   * subject would re-adjudicate a decision better-auth already made, opening
   * the second adjudication track ADR-0095 D3 closed. A context carrying only
   * this field authorizes exactly like a context carrying nothing —
   * ANONYMOUS, per ADR-0118 D2 ("absence is never system") — and a context
   * carrying it beside `isSystem: true` authorizes exactly like `isSystem`
   * alone. Attribution and authorization are separate fields on purpose.
   *
   * Relationship to {@link actor}: same intent (audit attribution), different
   * principal. `actor` is a LABEL for a caller that is not a user at all
   * (`svc:<name>`) and lands on `sys_audit_log.actor`; this is a real
   * `sys_user` id and lands on `sys_audit_log.user_id`, keeping that lookup
   * column joinable (ADR-0118 D1 — a user-lookup column holds an id or null,
   * never a sentinel). Absent = the write is genuinely machine-originated
   * (boot sync, migration, scheduled job) and records as `null`.
   *
   * Server-constructed only, never client-supplied — exactly like
   * {@link isSystem} and {@link flowRunId}. Surfaced to hooks as
   * `HookContext.provenance.attributedUserId`, deliberately NOT folded into
   * `session`: a hook that gates on `session.userId` must keep seeing "no
   * caller" here, because there is none.
   */
  attributedUserId: z.string().optional(),

  /**
   * Current user's unique email (resolved from session, falling back to a
   * `sys_user` lookup). Exposed to RLS as `current_user.email` for seedable,
   * human-readable owner scoping. Unique by auth invariant — unlike display
   * `name`, which is intentionally not surfaced to RLS.
   */
  email: z.string().optional(),
  
  /** Current organization/tenant ID (resolved from session.activeOrganizationId) */
  tenantId: z.string().optional(),

  /**
   * Active reference timezone (IANA name, e.g. `America/New_York`), resolved
   * once per request from the `localization` settings (platform default →
   * global → tenant; ADR-0053 Phase 2). When unset, consumers treat it as
   * `UTC` — today's behavior.
   */
  timezone: z.string().optional(),

  /**
   * Active locale (BCP-47, e.g. `en-US`). The request's own `Accept-Language`
   * wins (its highest-priority tag, `preferredLocaleFromHeader`); without one,
   * it is resolved from the `localization` settings alongside `timezone`, and
   * where nobody set a language there, it is the app's declared
   * `i18n.defaultLocale` before the platform's built-in `en-US`. The
   * precedence lives in the shared assembler (`assembleExecutionContextOrGuest`
   * in `@objectstack/core`), so the REST and MCP faces cannot disagree. Unset
   * for an anonymous caller.
   * Drives message catalogs and number/date formatting, and a flow run started
   * by this request carries it as `AutomationContext.locale`. When unset,
   * consumers treat it as `en-US`.
   */
  locale: z.string().optional(),

  /**
   * The workspace default locale alone (BCP-47), resolved from the
   * `localization` settings (else, for a request that names no language, the
   * app's declared default): the value `locale` falls back to when the request
   * names none. `locale` is the fold of the two, so once a request names a
   * locale the workspace default is gone from it; a producer of user-facing
   * text needs it as the second rung of its ladder (the request's locale, else
   * the workspace default, else `en`: `ApiErrorSchema.userMessage`,
   * "Language"), and reads it here. Unset for an anonymous caller, and when no
   * workspace default is configured.
   */
  workspaceLocale: z.string().optional(),

  /**
   * Active default currency (ISO 4217, e.g. `USD`, `CNY`), resolved from the
   * `localization` settings alongside `timezone`/`locale`. The tenant-level
   * fallback applied when a currency field/measure omits its own (the
   * `localization.currency` manifest contract). Undefined when no tenant
   * default is configured — consumers then render a plain number.
   */
  currency: z.string().optional(),

  /**
   * Position names held by the user (ADR-0090 D3; resolved from
   * `sys_user_position` plus the built-in identity projection — the four
   * ADR-0068 org-membership names like `org_admin` are included so gating
   * predicates keep working). Formerly `roles`.
   */
  positions: z.array(z.string()).default([]),

  /**
   * [ADR-0090 D10 — P1 shape] Principal taxonomy. What KIND of caller this
   * is. Evaluation semantics phase in later (agent intersection, guest
   * position, service lints); the shape lands pre-launch so every API
   * carries it from day one. Absent = 'human'.
   */
  principalKind: z.enum(['human', 'agent', 'service', 'guest', 'system']).optional(),

  /**
   * [ADR-0090 D10/D11 · ruling of record 6355206139] Whether the principal is
   * an internal org member or an external (portal/partner) one. The shared
   * authz resolver stamps `'external'` for the organization's `external`
   * members (`sys_member.role = external`, the reserved identity
   * `org_external`), whose posture rung is `EXTERNAL`. Externals reach rows
   * through explicit grants only — shares (share links included), sharing
   * rules, and position and permission-set grants with their RLS evaluated —
   * never the OWD baseline (owner_only floor), the `everyone`-anchored default
   * sets or the member directory, and they are never placed in the BU tree.
   * Absent = 'internal'.
   */
  audience: z.enum(['internal', 'external']).optional(),

  /**
   * [ADR-0095 D2/B2 — posture ladder] The monotonic authorization rung the
   * principal evaluated at (`PLATFORM_ADMIN > TENANT_ADMIN > MEMBER > EXTERNAL`),
   * derived once by the shared authz resolver from capability grants — never a
   * better-auth role. Carried here so enforcement/explain read the SAME derived
   * value instead of each re-deriving it (the divergence #2949 patched at the
   * explain boundary; #2947 closes the enforcement-boundary drop). Additive and
   * behavior-preserving: no enforcement decision consumes it yet — whether the
   * hot path evaluates BY posture is a larger ADR-level decision. Absent for
   * contexts resolved before the ladder existed or where no principal resolved.
   */
  posture: AuthzPostureSchema.optional(),

  /**
   * [ADR-0069] The AUTHENTICATION-policy gate posture resolved for this
   * request's session — present only while the principal is blocked from
   * protected resources by a policy they must remediate (expired password,
   * enforced MFA). Absent for every healthy session, which is the normal case.
   *
   * Computed ONCE per session in the auth `customSession` enrichment
   * (`AuthManager.computeAuthGate` → `user.authGate`), lifted onto the envelope
   * by the transport entry point, and consumed at the transport seam:
   * REST's `enforceAuth` answers `403 { code, message }` on a non-allow-listed
   * path. Both keys are required because the sole producer always sets both,
   * and `code` is the stable machine code the client branches on (the closed
   * {@link AuthGateCodeSchema}) while `message` is what the user reads.
   *
   * [#23287, ruling C′] An API key answers as the session does for an
   * `account`-scope posture ({@link AUTH_GATE_SCOPES}): the key-admission seam
   * asks the auth service for the key owner's postures and carries an
   * account-scope one here, so the door refuses the key with the session's
   * `403`. A `credential`-scope posture holds password sign-in only.
   *
   * AUTHENTICATION, not authorization — orthogonal to {@link posture} and to
   * `permissions`/`positions`: it does not narrow what the principal may do, it
   * suspends their access entirely until they remediate, while the allow-listed
   * remediation endpoints stay reachable (`isAuthGateAllowlisted`,
   * `@objectstack/core`). Nothing in the permission/RLS path reads it.
   *
   * Server-constructed only, never client-supplied — exactly like
   * {@link isSystem}. A guest/anonymous principal never carries one: there is
   * no authenticated session for a policy gate to attach to.
   *
   * Declared here (#7280) because it was previously written onto the envelope
   * behind an `as any` and was therefore invisible to the closed entry field set
   * (commit f586f1a89) — the one gate whose job is to stop a context field reaching one
   * transport and missing another.
   */
  authGate: z.object({
    /**
     * Stable machine code from the closed posture vocabulary
     * ({@link AuthGateCodeSchema}): `PASSWORD_EXPIRED`,
     * `PASSWORD_RESET_REQUIRED` or `MFA_REQUIRED`. Its scope (what the posture
     * holds) is {@link AUTH_GATE_SCOPES}[code].
     */
    code: AuthGateCodeSchema,
    /** Human-facing message explaining what must be remediated. */
    message: z.string(),
  }).optional().describe('ADR-0069 authentication-policy gate: present only while the principal is blocked from protected resources until they remediate (expired password, enforced MFA), absent for every healthy session. `code` is the stable machine code the client branches on, from the closed vocabulary PASSWORD_EXPIRED / PASSWORD_RESET_REQUIRED (an administrator forced a password change) / MFA_REQUIRED, and `message` is what the blocked user reads; both are required because the transport seam renders them as the 403 body. Each code declares a scope: MFA_REQUIRED holds the account, so an API key whose owner holds it is refused with the same 403; PASSWORD_EXPIRED and PASSWORD_RESET_REQUIRED hold password sign-in alone, and API keys of that owner keep working. AUTHENTICATION, not authorization — it suspends access entirely rather than narrowing it, and nothing in the permission/RLS path reads it, while the allow-listed remediation endpoints stay reachable. Server-constructed only, never client-supplied; a guest/anonymous principal never carries one.'),

  /**
   * [ADR-0090 D10 — P1 shape] Delegation link for agent/service principals
   * acting on behalf of a user. Agent effective permission = the agent's own
   * grants ∩ the delegator's grants (confused-deputy prevention; enforced
   * when agent evaluation lands).
   */
  onBehalfOf: z.object({
    userId: z.string(),
    principalKind: z.enum(['human', 'agent', 'service', 'guest', 'system']).optional(),
  }).optional(),

  /**
   * [ADR-0090 D10 rule 4 — dual attribution] WHO performed this operation,
   * when the performer is not the principal the write is authorized as.
   *
   * Two server-side producers set it, each naming its performer in its own
   * key so no key of this envelope holds two id namespaces (the audit row's
   * `performed_by` does hold both, by ruling; how its reader tells them apart
   * is stated below):
   *
   * - **The `/mcp` OAuth door** — the ONE door that resolves an agent, whose
   *   access token names an authorized client (`azp`) — sets {@link clientId}
   *   on exactly the branch that already decides `principalKind: 'agent'` and
   *   {@link onBehalfOf}.
   * - **The server-constructed in-product AI path** — the platform's own AI
   *   acting for the signed-in person, whose write runs AS that person
   *   (`principalKind` stays `'human'`, no {@link onBehalfOf}, the person's own
   *   grants) — sets {@link agentId}, with {@link conversationId} and, when a
   *   person confirmed the call, {@link confirmationId}. The same path running
   *   an agent outside a conversation (an agent run, ADR-0164 D5 and D6: a
   *   person runs the agent on one record and the platform writes its reply as
   *   that person) sets {@link agentId} with {@link runId}. An agent run has a
   *   second subject (ADR-0165 D5): a background run, which a record's save
   *   started and nobody is signed in for, runs as the agent's AI service
   *   account (ADR-0151), entered in process with no session and no key. Its
   *   write is authorized as that account — {@link userId} is the account,
   *   `principalKind` is `'agent'`, its own grants under the agent ceiling,
   *   still no {@link onBehalfOf} — and it carries the same {@link agentId}
   *   and {@link runId}, neither of which is the account (ADR-0151 D5's
   *   refusal of a `performedBy` naming the account stands). Ruled by the account
   *   owner on objectstack-ai/cloud#3826 (「3826 照建议（征询版）」, decision
   *   request 6890278459; carried by #33694 and #33786): accept AI on behalf of
   *   a person, the conversation id and the confirmation id on the write
   *   context, through the existing `performed_by` / `on_behalf_of` pair, with
   *   no new actor vocabulary. That adds a case to the rule 4 text, which names
   *   the agent principal only; the ADR note that records it is the ruling's
   *   bookkeeping.
   *
   * Absent on every other provenance, and the ABSENCE is the record: a write
   * carrying no `performedBy` was performed by the principal itself, so the
   * delegated and the personal write are told apart by a key being there
   * rather than by guesswork. A present `performedBy` names its performer —
   * at least one of {@link clientId} and {@link agentId}, each set only by its
   * own producer — and a context naming neither is refused at parse.
   *
   * The pair rule 4 names is deliberately asymmetric on this envelope, because
   * the envelope already carries one half: {@link userId} stays the subject
   * the write is authorized as — the person for a chat turn, a test-panel run
   * or a delegated OAuth call, the AI service account for a background agent
   * run (ADR-0165 D5) — so owner-stamping and `current_user.*` RLS keep
   * resolving to that subject (ADR-0073 D3 — attribution is not ownership),
   * and this names what acted for it.
   * {@link onBehalfOf} states the OAuth delegation from the AUTHORIZATION side
   * (it is what the confused-deputy intersection reads); this states it from
   * the ATTRIBUTION side, which is the side the audit writer reads.
   *
   * **ATTRIBUTION ONLY**, exactly like {@link actor} and
   * {@link attributedUserId}: nothing in the authorization path reads it, it
   * neither widens nor narrows what the write may touch, and it never becomes
   * the subject the write is authorized as. An OAuth agent's own ceiling
   * travels on `permissions` / `systemPermissions`, which the door already
   * replaces; the in-product AI's write carries its subject's own: the
   * person's, or for a background agent run the account's, under the agent
   * ceiling.
   *
   * Server-constructed only, never client-supplied — exactly like
   * {@link isSystem}. A request header, body member or model output never
   * sets a key of it. The in-product AI path's ids can START as values a
   * request named (the `:agentName` of the chat route, the conversation a
   * caller continues, the pending item an approval names), so that producer
   * owes one thing more: it stamps such an id only after the server resolved
   * it in its own store for the person in {@link userId} — {@link agentId}
   * the agent it actually ran, {@link conversationId} a conversation that
   * person owns, {@link confirmationId} a pending item that person's approval
   * decided for this operation. An id the server did not resolve is not
   * stamped. {@link runId} never starts as a request's value: it is the id of
   * the run record the server opened for this run. That keeps the envelope's refusal of caller-controlled ids
   * (ADR-0090 D10's 2026-09-20 note: `traceId`, `requestId`) whole.
   *
   * Surfaced to hooks as `HookContext.provenance.performedByClientId`,
   * `performedByAgentId`, `performedByConversationId`,
   * `performedByConfirmationId` and `performedByRunId`. The record-write audit writer records the
   * performer in `sys_audit_log.metadata` as `performed_by` beside
   * `on_behalf_of` — {@link clientId}, or {@link agentId} for the in-product AI
   * (owner ruling on objectstack-ai/cloud#3826: the existing pair, no new actor
   * vocabulary). So that one key holds two id kinds. Only when the
   * in-product agent is the recorded performer does the row also carry
   * {@link conversationId} as `conversation_id`, {@link confirmationId} as
   * `confirmation_id` and {@link runId} as `agent_run_id` (each when set); a row
   * naming an OAuth client never carries any of them. What a reader can tell
   * from a row: a value that matches the `client_id` of an existing
   * `sys_oauth_application` row is an OAuth client; a row carrying
   * `conversation_id`, `confirmation_id` or `agent_run_id` names an
   * in-product agent, and `agent_run_id` says the agent wrote in a run rather
   * than in a chat. (An action-invocation row's own `run_id` is another id:
   * the paused flow run a `resume_run` continued. The performer marks never
   * replace it, and an agent run that resumes a flow carries both.) A row
   * meeting none of these tells may name an in-product agent or
   * an OAuth client whose application has since been deleted (its rows keep
   * the `client_id`), and the row alone cannot tell which. Nor does the
   * contract keep an agent name and a `client_id` from being the same string:
   * where both tells apply the mark decides, and a matching value with no mark
   * is the OAuth client unless an agent shares that string.
   * If one envelope ever carried both performers, the row records
   * {@link clientId} and drops the agent with its marks. The
   * action-invocation, data-export and dataset-query rows record the
   * performer and the marks by the same rule. ⛔ It
   * does NOT move `actor`: ADR-0118 D1/D5 keeps that column two-valued (a user
   * id, or `null` for the system) and answers "which non-user acted" with an
   * ADDED attribution field — this one — never with a second actor
   * vocabulary.
   *
   * An object of sibling keys rather than a bare string, so a producer names
   * its own identifier without re-shaping a field that already shipped.
   * {@link runId} takes the room ADR-0090 D10's 2026-09-20 status note
   * reserved for a run id, as ADR-0164 D6 decides; {@link conversationId} is
   * not that id.
   */
  performedBy: z.object({
    /**
     * The OAuth client (`azp`) that performed the operation — the
     * `client_id` of the registered `sys_oauth_application` the access token
     * was issued to (not that row's `id`). Set by the `/mcp` OAuth door only.
     */
    clientId: z.string().optional().describe('The OAuth client (`azp`, the client_id of a registered sys_oauth_application) that performed the operation. Set by the /mcp OAuth door only; absent when the in-product AI performed it.'),
    /**
     * The in-product AI agent that performed the operation for the subject in
     * {@link userId} — the signed-in person, or for a background agent run the
     * agent's AI service account (ADR-0165 D5), which is the subject and never
     * this id — the agent a chat runs as (the same value as
     * `ToolExecutionContext.agentId`), or the agent an agent run ran
     * (ADR-0164), which is no conversation. Set by the server-constructed
     * in-product AI path only, and only once the server resolved it as the
     * agent it actually ran; never a `sys_user` id and never an OAuth client
     * id.
     */
    agentId: z.string().optional().describe('The in-product AI agent that performed the operation for the subject in userId (the signed-in person, or for a background agent run the agent\'s AI service account, ADR-0165 D5, which is the subject and never this id): the agent a chat runs as (the same value as ToolExecutionContext.agentId), or the agent an agent run ran (ADR-0164), which is not a conversation. Set by the server-constructed in-product AI path only, and only after the server resolved it as the agent it actually ran; never a sys_user id or an OAuth client id.'),
    /**
     * The AI conversation the operation was performed in — the same id as
     * `ToolExecutionContext.conversationId`. Set beside {@link agentId}, and
     * only once the server resolved it as a conversation the person in
     * {@link userId} owns.
     */
    conversationId: z.string().optional().describe('The AI conversation the operation was performed in (the same id as ToolExecutionContext.conversationId). Set beside agentId by the in-product AI path, and only after the server resolved it as a conversation the person in userId owns.'),
    /**
     * The confirmation the person gave before the operation ran — the id of
     * the pending item their approval decided: the pending-confirmation
     * service's item (`ActionConfirmationPending.pendingId`), whichever AI door
     * handed it off. Stamped only once the server resolved it as a pending item
     * that person's approval decided for this operation; absent when the
     * operation needed no confirmation.
     */
    confirmationId: z.string().optional().describe('The confirmation the person gave before the operation ran: the id of the pending-confirmation service item their approval decided, whichever AI door handed it off. Stamped only after the server resolved it as a pending item the person in userId decided for this operation; absent when the operation needed no confirmation.'),
    /**
     * The agent run the operation was performed in (ADR-0164 D6) — the id of
     * the run record the server opened for a run of {@link agentId} on a
     * record: one the person in {@link userId} started, or a background run a
     * record's save started, whose subject in {@link userId} is the agent's AI
     * service account (ADR-0165 D5). Set beside
     * {@link agentId} by the in-product AI path, only for a run and never for
     * a chat turn, and never from a value a request named. Absent on every
     * conversation write, so a run's write and a chat's write are told apart
     * by this key being there.
     */
    runId: z.string().optional().describe('The agent run the operation was performed in (ADR-0164 D6): the id of the run record the server opened for a run of agentId on a record: one the person in userId started, or a background run a record\'s save started, whose subject in userId is the agent\'s AI service account (ADR-0165 D5). Set beside agentId by the in-product AI path, only for a run and never for a chat turn, and never from a value a request named. Absent on every conversation write, so a run write and a chat write are told apart by this key being there.'),
  }).refine(requiredOneOf(['clientId', 'agentId']), {
    message: 'performedBy names its performer: clientId (the /mcp OAuth door) or agentId (the in-product AI path)',
  }).optional().describe('ADR-0090 D10 rule 4 dual attribution: what PERFORMED this operation, when the performer is not the principal the write is authorized as. Two server-side producers set it: the /mcp OAuth door names the agent client in clientId, on the same branch that decides principalKind: agent and onBehalfOf; the server-constructed in-product AI path, acting for the signed-in person and running as them, names its agent in agentId with conversationId and, when the person confirmed the call, confirmationId; the same path running an agent outside a conversation (an agent run, ADR-0164) names its agent in agentId with runId, whether the run is the signed-in person\'s or, in the background, an AI service account\'s that is itself the subject in userId (ADR-0165 D5). Absent everywhere else, and the absence is the record that the principal acted for itself; when present it names its performer, at least one of clientId and agentId, each set only by its own producer. ATTRIBUTION ONLY — no security middleware reads it, it never becomes the authorization subject, and userId stays the subject the write is authorized as (the person, or for a background agent run the AI service account) so owner-stamping and current_user.* RLS still resolve to it. Server-constructed only, never client-supplied: an id a request named (an agent name, a conversation, a pending item) is stamped only after the server resolved it in its own store for the person in userId, and an unresolved id is not stamped; runId is the id of the run record the server opened, never a request value. Surfaced to hooks as HookContext.provenance.performedByClientId / performedByAgentId / performedByConversationId / performedByConfirmationId / performedByRunId. The record-write audit writer records the performer (clientId, or agentId for the in-product AI) as sys_audit_log.metadata.performed_by beside on_behalf_of, so that key holds two id kinds. Only when the agent is the recorded performer does the row also carry conversationId as metadata.conversation_id, confirmationId as metadata.confirmation_id and runId as metadata.agent_run_id (each when set); a client row never carries them. A reader can tell: a value matching the client_id of an existing sys_oauth_application row is an OAuth client; a row carrying conversation_id, confirmation_id or agent_run_id names an in-product agent, and agent_run_id says it wrote in an agent run rather than a chat (the run_id an action-invocation row already carries is the paused flow run a resume_run continued, a different id the performer marks never replace). A row meeting none of these tells may name an agent or the client of a since-deleted application, and the row alone cannot tell which; nor does the contract keep an agent name and a client_id from being the same string: where both tells apply the mark decides, and a matching value with no mark is the client unless an agent shares that string. An envelope carrying both performers is recorded as the client. The action-invocation, data-export and dataset-query rows record the performer and the marks by the same rule. It does not move `actor`, which ADR-0118 D1/D5 keeps two-valued.'),

  /**
   * [#27908 — ruling 6513869839 on #27681, parameter 3] WHICH DOOR an action
   * invocation came through, so the audit row of that invocation tells an
   * agent's call from a click without a second log.
   *
   * A closed vocabulary of the doors that invoke a business action today:
   *
   * - `rest` — the REST `POST /actions/:object/:action` door, which the
   *   console's action buttons and the SDK call.
   * - `mcp` — the `/mcp` bridge's `run_action` and `resume_run` tools, which
   *   an AI client calls.
   *
   * A new member arrives with the door that sets it, never ahead of it.
   *
   * Set by those two doors, and only by them, on the envelope of the
   * invocation they hand the audit writer; absent on every other operation.
   * The door sets it from its own identity and overwrites whatever an earlier
   * hop left there, so no request header, body member or upstream envelope
   * can move it. Unlike {@link performedBy} it is set for every principal,
   * a human's API key or session on `/mcp` included: the surface is a fact
   * about the door, the performer a fact about the credential.
   *
   * **ATTRIBUTION ONLY**, exactly like {@link performedBy}: no security
   * middleware reads it, it widens and narrows nothing, it never becomes an
   * authorization subject, scope or gate, and which actions a door may run
   * is decided by the gates each door already runs (ADR-0011 `ai.exposed`,
   * ADR-0066 D4, ADR-0126). Server-constructed only, never client-supplied —
   * exactly like {@link isSystem}.
   *
   * Recorded by the audit writer as `sys_audit_log.metadata.surface` on the
   * `action_invocation` row, beside `performed_by` / `on_behalf_of` when an
   * agent performed the call.
   */
  surface: z.enum(['rest', 'mcp']).optional().describe('The door an action invocation came through: `rest` (the REST POST /actions/:object/:action door — console buttons, the SDK) or `mcp` (the /mcp bridge\'s run_action and resume_run tools — an AI client). Set only by those two doors, on the envelope of the invocation they hand the audit writer, from the door\'s own identity (an upstream value, header or body member never moves it); absent on every other operation. ATTRIBUTION ONLY — no security middleware reads it and it is never an authorization subject, scope or gate. Server-constructed only, never client-supplied. Recorded by the audit writer as sys_audit_log.metadata.surface on the action_invocation row.'),

  /**
   * WHO started the impersonation session this request runs in — the
   * administrator's `sys_user` id, when better-auth's admin plugin minted the
   * session for another user (`session.impersonatedBy`, stored as
   * `sys_session.impersonated_by`). Absent on every other request, and the
   * ABSENCE is the record: a write carrying no `impersonatedBy` was made by
   * the user in {@link userId} themselves.
   *
   * The subject does not move: {@link userId} stays the impersonated user, so
   * ownership stamps (`created_by`), `current_user.*` RLS and every permission
   * still resolve to them — the session IS theirs, which is what impersonation
   * means. This field only names the person at the keyboard, in the same
   * additive shape {@link performedBy} names an agent.
   *
   * **ATTRIBUTION ONLY**, exactly like {@link attributedUserId} and
   * {@link performedBy}: nothing in the authorization path reads it, it widens
   * and narrows nothing, and it never becomes the subject the write is
   * authorized as. Server-constructed only, never client-supplied — set by the
   * shared request-identity resolution from the session read that admitted
   * the caller, and only for a session credential (an API key carries none).
   *
   * Surfaced to hooks as `HookContext.provenance.impersonatedBy`, deliberately
   * NOT folded into `session`: a hook that gates on the caller must keep seeing
   * the impersonated user. Recorded by the audit writer as
   * `sys_audit_log.metadata.impersonated_by` and on the `sys_activity` row's
   * metadata; it does not move `actor` or `user_id` (ADR-0118 D1/D5).
   */
  impersonatedBy: z.string().optional().describe('The administrator (a sys_user id) who started the impersonation session this request runs in — better-auth admin plugin session.impersonatedBy, stored as sys_session.impersonated_by. Absent on every other request; absence is the record that the user in userId acted themselves. userId stays the impersonated user, so ownership, current_user.* RLS and permissions still resolve to them. ATTRIBUTION ONLY — no security middleware reads it and it never becomes the authorization subject. Server-constructed only from the session read that admitted the caller, never client-supplied. Surfaced to hooks as HookContext.provenance.impersonatedBy and recorded by the audit writer as sys_audit_log.metadata.impersonated_by and on the sys_activity row metadata; it does not move actor or user_id.'),

  /** Aggregated permission names (resolved from PermissionSet) */
  permissions: z.array(z.string()).default([]),

  /**
   * [ADR-0150 D3] The permission sets the principal was granted, each as its
   * address `(packageId, name)` ({@link PermissionSetAddressSchema}).
   *
   * Filled only from a resolved `(package, name)`: the resolver writes the
   * holder the D3 resolution rule answered, never a holder it guessed. A name
   * the rule refuses never appears here.
   *
   * {@link permissions} stays the display and compatibility field, with the
   * same order and contents as before; this field sits beside it and changes
   * nothing about it. The security plugin reads each name at the holder its
   * address names, and each address's `posts` for the record depth the set
   * brings.
   *
   * Optional with NO default: a context resolved without addresses parses
   * without the key. A name with no address then resolves as a caller with no
   * package reads it, and the posts are read from the person's grants. It is
   * not an access gate. Server-constructed only, never client-supplied.
   */
  permissionSetAddresses: z.array(PermissionSetAddressSchema).optional().describe('The permission sets the principal was granted, each as its (packageId, name) address (ADR-0150 D3). Filled only from a resolved (package, name), never from a guessed holder; a name the resolution rule refuses never appears. `permissions` stays the display and compatibility field, same order and contents. Each address carries the posts the set is held through, which its record depth is read from. Optional with no default: a context resolved without addresses parses without the key. Not an access gate. Server-constructed only, never client-supplied.'),

  /**
   * Aggregated system permissions (union of `PermissionSet.systemPermissions`
   * across the user's resolved permission sets). Used to gate app
   * entry (`AppSchema.requiredPermissions`) and system-level capabilities
   * like `manage_users`, `studio.access`, `setup.access`.
   */
  systemPermissions: z.array(z.string()).optional(),

  /**
   * Aggregated tab/app visibility overrides (merged by rank across the user's
   * resolved permission sets, highest wins: default_on > visible > default_off
   * > hidden, so `hidden` is the lowest).
   * Keyed by app name. A `hidden` value forces an app off the user's
   * authorized list even if `requiredPermissions` would otherwise pass.
   */
  tabPermissions: z.record(z.string(), z.enum(['visible', 'hidden', 'default_on', 'default_off'])).optional(),

  /**
   * IDs of all users in the active organization. Pre-resolved so RLS
   * expressions can scope visibility of identity tables (`sys_user`)
   * via `IN (current_user.org_user_ids)` without needing subquery
   * support in the RLS compiler. Populated by the runtime's
   * resolveExecutionContext from `sys_member`.
   */
  org_user_ids: z.array(z.string()).optional(),

  /**
   * [ADR-0105 D2] Every organization this principal currently holds a valid
   * membership in — the caller's **org access set**, resolved once by
   * `resolveAuthzContext` from `sys_member` under ADR-0091 validity windows.
   *
   * This is the read reach of the `group` tenancy posture, where the Layer 0
   * wall is `organization_id IN accessible_org_ids` (MOAC semantics: union
   * access across the member's organizations, no context switching). It is a
   * FIRST-CLASS authorization dimension, not a convenience: the wall compiler
   * reads it directly, and RLS policies may reference it as
   * `organization_id IN (current_user.accessible_org_ids)`.
   *
   * Relationship to {@link tenantId}: `tenantId` remains the ACTIVE
   * organization — the default write target and the UI's current context. In
   * `isolated` posture it also bounds reads (the wall is equality); in `group`
   * posture it does not — membership does. In `single` posture the set is
   * resolved but no wall consumes it.
   *
   * An authenticated principal with no valid membership resolves to an EMPTY
   * set, which fails the group wall closed (zero rows) — never fail-open.
   *
   * @example ['org_plant_a', 'org_plant_b', 'org_group_hq']
   */
  accessible_org_ids: z.array(z.string()).optional(),

  /**
   * Pre-resolved dynamic-membership arrays for RLS (§7.3.1). The runtime
   * resolves set-membership that would otherwise need a subquery — team
   * members under a manager, accounts in a sales rep's territories,
   * records shared with the user — and stages each set here under a
   * stable key. RLS policies then reference a key via
   * `field IN (current_user.<key>)`, which the compiler resolves against
   * this bag without any subquery support.
   *
   * `org_user_ids` is the one well-known, always-populated membership set
   * and stays a named field for back-compat; everything else lives here.
   * Keys are arbitrary `current_user.*` names; values are id arrays. A
   * missing or empty array makes the referencing policy drop out and
   * (if it was the only policy) fail closed — never fail open.
   *
   * @example { team_member_ids: ['u2', 'u3'], territory_account_ids: ['a7'] }
   */
  rlsMembership: z.record(z.string(), z.array(z.string())).optional(),

  /** Whether this is a system-level operation (bypasses permission checks) */
  isSystem: z.boolean().default(false),

  /**
   * Id of the automation flow RUN performing this operation, when the write
   * originates from a flow's data node. Server-constructed by the automation
   * engine at run setup and threaded through `resolveRunDataContext` — never
   * client-supplied, exactly like {@link isSystem} (this envelope is built from
   * the authenticated session, not from request input).
   *
   * Provenance, NOT authorization: it grants nothing on its own and no security
   * middleware keys on it. It exists so a hook can tell "the run that owns this
   * externalized state" from "an unrelated caller" — the approvals record lock
   * (#3456) uses it to let the run that opened a pending approval still write
   * its own target record, which `isSystem` cannot express for a
   * `runAs:'user'` run without elevating it.
   *
   * It is never a principal, so a context carrying `{ flowRunId }` alone is
   * not admitted: every principal gate keys on `isSystem`/`userId`/`positions`/
   * `permissions`, and a non-system context with none of the principal fields
   * is refused with `403 PERMISSION_DENIED` (ADR-0096 D5). The automation
   * engine builds no such context. A data node of a run that resolves no
   * principal (a schedule-triggered `runAs:'user'` run) is refused with
   * `AUTOMATION_UNSCOPED_RUN_DATA_ACCESS` before the data engine is called, and
   * a `runAs:'system'` run passes `isSystem: true` with this id beside it.
   * Surfaced to hooks as `HookContext.provenance`, deliberately not folded into
   * `session`.
   */
  flowRunId: z.string().optional(),

  /**
   * Id of the ROOT run of the tree {@link flowRunId} belongs to: the run the
   * tree was started on, at any depth of `subflow` children and `map` item
   * runs below it (ADR-0162 Execution item 7, "The root run"). On a run with
   * no parent it equals {@link flowRunId}. Server-constructed by the automation
   * engine beside {@link flowRunId}, from the root run it stamps on every run
   * of the tree, and carried wherever {@link flowRunId} is carried — never
   * client-supplied. Absent where {@link flowRunId} is, and on a run the
   * engine could not place in a tree.
   *
   * Provenance, NOT authorization, exactly like {@link flowRunId}. It exists so
   * a hook can tell a write made by ANY run of one tree from an unrelated
   * caller: the approvals plugin holds a record between two steps of an
   * approval on an object that declares `closedStates`, and lets through the
   * writes of that approval's own runs, which it knows by the root run its
   * requests record (ADR-0162 D5, "the hold"). Surfaced to hooks as
   * `HookContext.provenance.flowRootRunId`.
   */
  flowRootRunId: z.string().optional(),

  /**
   * [ADR-0165 D6] The agent chain this write descends from
   * ({@link AgentChainSchema}): set on every write of an agent run, and
   * copied unchanged by whatever carries that write's cause forward.
   *
   * - **Who sets it.** The run's own envelope: the host that runs an agent
   *   stamps it beside `performedBy.agentId` / `performedBy.runId`, which it
   *   equals in `agentId` / `runId` (the in-process entrance for a background
   *   run, `resolveAgentAccountRunContext` in `@objectstack/core`, stamps it
   *   from the chain the dispatch message carried). No transport entry point
   *   sets it, and a request never names it.
   * - **What carries it.** An api derived from the envelope keeps it — a
   *   hook's `ctx.api`, its `sudo()`, and the platform's own system api, which
   *   takes {@link flowRunId} and {@link flowRootRunId} off and keeps this key:
   *   the flow ids say which run owns a row, this key says what a write
   *   descends from. A flow keeps it too: the record-change trigger copies it
   *   from the triggering write into the run's context, which persists it
   *   through a pause, hands it to `subflow` and `map` children, and carries
   *   it on every data operation of the run under either `runAs`. An
   *   approval step the run pauses at is part of the run: the approvals
   *   service keeps the chain with the request and carries it on its own
   *   writes to the record (the status mirror, the restore).
   * - **Where it ends.** A person's decision in a paused flow ends it: from
   *   the step the decision resumes, the run's writes carry none, nor do the
   *   approval's own writes for that decision (a decision made in a signed-in
   *   session or through an action link; one made with an API key keeps it). A person's own write, a chat write, a job a hook
   *   queues, an outbound call that comes back through a door and a scheduled
   *   flow carry none.
   *
   * Provenance, NOT authorization: no security middleware reads it. Surfaced
   * to hooks as `HookContext.provenance.agentChain`, where the agent record
   * trigger reads it for the bounds of ADR-0165 D6.
   */
  agentChain: AgentChainSchema.optional(),

  /**
   * Id of the approval request whose RESTORE this write is: the approvals
   * plugin's write that puts a record back to its values before the save that
   * started an approval which ended without being approved (ADR-0019
   * amendment R4, "It is marked as the approval's own write"). Set by the
   * approvals plugin on that one update, in the system context it writes
   * under — never client-supplied, exactly like {@link flowRunId}, and no
   * transport entry point assembles it.
   *
   * Provenance, NOT authorization: it grants nothing, and no security
   * middleware keys on it. The engine surfaces it to hooks only from a system
   * context (`HookContext.provenance.approvalRestoreRequestId`), so an
   * ordinary caller's context that names it surfaces nothing; and it is spent
   * on the write that carries it: no api built over that context (a hook's
   * `ctx.api`, its `sudo()`, the platform's own system api) writes with it.
   */
  approvalRestoreRequestId: z.string().optional(),

  /**
   * The name of the approval's OWN flow, beside
   * {@link approvalRestoreRequestId} and only beside it: the flow the
   * triggering save started, read off the approval's root run when the
   * restore is written. The record-change trigger reads it for one thing: the
   * restore does not start a run of that flow (ADR-0019 amendment R4 ▲5).
   * Every other flow bound to the object, every hook, the audit log and every
   * recompute see an ordinary update, which is why the restore does not set
   * {@link skipTriggers}. Absent where the root run could not be read: then no
   * flow is held back. Provenance, not authorization, exactly like
   * {@link approvalRestoreRequestId}.
   */
  approvalRestoreFlowName: z.string().optional(),

  /**
   * Suppress record-change AUTOMATION (autolaunched flow triggers:
   * record-after-insert / -update / -delete) for writes made under this
   * context. Lifecycle HOOKS still run (derived/default fields, validation).
   *
   * Set by bulk/reference loads — notably package metadata SEED replay — where
   * the records are pre-existing END-STATE data, not user events: firing
   * "on create/update" automation (notifications, escalations, assignments,
   * approvals) for seed rows is semantically wrong AND dangerous. The
   * 2026-07-06 incident was a seeded critical case whose escalation flow
   * self-triggered into an infinite loop that wedged the whole kernel build.
   */
  skipTriggers: z.boolean().optional(),

  /**
   * Suppress metadata-bound AUTOMATION entirely for writes made under this
   * context: lifecycle hooks bound from metadata (`bindHooksToEngine`) are
   * skipped by the engine's `triggerHooks`, and record-change flow dispatch
   * is suppressed too (implies {@link skipTriggers}). Hooks registered in
   * code by plugins — audit, capability gates, sharing projection — carry no
   * metadata binding and STILL run: this flag must never bypass security or
   * audit. Set by the data-import runner (`runImport`) when its caller opts
   * out of "run automations & triggers" (`runAutomations: false`): over HTTP
   * the import doors admit that opt-out from the system principal alone, and
   * an in-process caller of the runner passes its own setting. Set by the
   * import undo only when the system principal undoes a job: the undo door is
   * not an exception to "only the system principal may take an app's declared
   * controls off a write", so any other caller's undo runs under the object's
   * hooks, record-change triggers and state machine.
   */
  skipAutomations: z.boolean().optional(),

  /**
   * True when this write is CURATED SEED data being (re)loaded by the seed
   * loader — a package's bootstrap/demo dataset, not a user-initiated event.
   * Set only by `SeedLoaderService` (server-constructed, never client-supplied,
   * exactly like {@link isSystem}).
   *
   * A seed is a Salesforce-sandbox-style snapshot of established facts: an
   * opportunity that is already `closed_won`, a case already `closed`, a
   * project already `completed`. It is NOT the record flowing through its
   * lifecycle. So the object's `state_machine` validation rule — the FSM
   * ENTRY-POINT check on insert (`initialStates`, #3165) and the TRANSITION
   * check on update — does not apply and is skipped for these writes. Without
   * this exemption a declared `initialStates` silently rejects every
   * mid-lifecycle seed row (and cascades its master-detail children), which is
   * why marketplace templates and heal/replay "installed but no data" (#3433).
   *
   * SCOPE: skips ONLY the `state_machine` rule. Every other validation
   * (field shape, `format`, `json_schema`, `cross_field`, `script`,
   * `conditional`) still runs — a seed with a malformed email or an
   * over-budget spend is a genuine bug worth catching. Automation is a
   * SEPARATE concern handled by {@link skipTriggers} (also set for seeds).
   */
  seedReplay: z.boolean().optional(),

  /**
   * Skip the object's `state_machine` validation rule for this write — both the
   * `initialStates` entry check on insert and the `transitions` check on update
   * (#3479). Same engine behavior as {@link seedReplay}, but a GENERAL,
   * server-set flag for any CURATED write of established facts that is not seed
   * replay: notably a data import flagged "historical" (migrating a batch of
   * already-`closed` tickets or `closed_won` deals), where the FSM entry point
   * would otherwise reject every mid-lifecycle row.
   *
   * `seedReplay` is the seed-specific specialization (it also implies
   * {@link skipTriggers} semantics at its callers); this is the plain
   * skip-the-state-machine intent. The engine treats either flag identically.
   * Server-constructed only, never client-supplied — the REST import runner sets
   * it from the request's explicit `treatAsHistorical` option, gated so a normal
   * import still walks the FSM, and the import undo sets it only when the
   * system principal undoes a job: any other caller's undo walks the FSM, so
   * a restore it refuses is reported per row. SCOPE is identical to
   * `seedReplay`: only the `state_machine` rule is skipped; every other
   * validation still runs.
   */
  skipStateMachine: z.boolean().optional(),

  /**
   * Preserve the ORIGINAL audit timeline for this write instead of stamping it
   * "now" (#3493, the other half of a "historical" import — {@link skipStateMachine}
   * covers the FSM half). When set:
   *
   *   - the built-in audit hook (`packages/objectql/src/plugin.ts`) treats
   *     `updated_at` / `updated_by` as CLIENT-PREFERRED (`?? now` / `?? userId`),
   *     symmetric with how `created_at` / `created_by` already behave on insert,
   *     so a supplied historical last-modified survives instead of being
   *     overwritten with the import instant;
   *   - the static-`readonly` write strip (`stripReadonlyFields`) admits a
   *     WHITELIST — the audit/timestamp family (`created_at` / `created_by` /
   *     `updated_at` / `updated_by`) plus author-declared business `readonly`
   *     fields (`closed_at`, `resolved_by`, …) — so migrating established facts
   *     doesn't silently drop them on the upsert-update path. Platform-managed
   *     `system` columns OUTSIDE that family (`organization_id` / tenancy, and
   *     any generated column) STAY stripped: this reinstates a timeline, it is
   *     NOT a backdoor to forge tenancy;
   *   - the SQL driver's update stamp respects a supplied `updated_at` rather
   *     than force-advancing it to `now` (`DriverOptions.preserveAudit`).
   *
   * Opt-IN and server-constructed only, never client-supplied — the REST import
   * runner sets it from the request's explicit `treatAsHistorical` option, gated
   * so a NORMAL write still auto-stamps and strips as before. Permissions / RLS /
   * field-level security are unaffected: this changes only which audit/readonly
   * values the runtime overwrites, never who may write the record.
   */
  preserveAudit: z.boolean().optional().describe('Historical import: preserve the ORIGINAL audit timeline for this write instead of stamping it "now". Opt-in and server-constructed only, never client-supplied. On the UPDATE path it admits a whitelist — the audit/timestamp family (created_at / created_by / updated_at / updated_by) plus author-declared business `readonly` fields — while platform-managed `system` columns (tenancy, generated) stay stripped. On INSERT the exemption does NOT apply: the create-side static `readonly` strip runs inside `engine.insert` itself (after the `beforeInsert` hooks, before validation — the 2026-09-03 ruling; the DataProtocol ingress copy it replaced is deleted) and reads only `context.isSystem`, so a non-system create carrying `preserveAudit` still has those fields stripped and is warned (WARN) that the exemption is UPDATE-only — replaying archival readonly facts on create requires a system context. Permissions / RLS / field-level security are unaffected.'),

  /**
   * The option values a data import KEPT for this write, by field name (#22183)
   * — the other half of `ImportRequest.createMissingOptions`.
   *
   * With that option on, the import's cell coercion keeps a `select` / `radio`
   * / `multiselect` cell that matches none of the field's options instead of
   * failing the row, and the import runner puts exactly the kept values here:
   * one entry per field, listing the unmatched cells (each unmatched item of a
   * multi-value cell). The engine's write-path option check admits a value
   * outside the field's options when it is listed here for that field, on this
   * write only, and still refuses every other value outside them. A field bound
   * to a shared picklist that did not resolve stays refused: that is a list
   * that failed to load, not a value the list lacks.
   *
   * Nothing else changes: the field's option list is not written, permissions /
   * RLS / field-level security are unaffected, and a LATER write that sends the
   * field is judged against the options again (one that leaves the field out is
   * not judged on it at all).
   *
   * Server-constructed only, never client-supplied — the import runner sets it
   * from the cells it kept, exactly like {@link skipStateMachine} and
   * {@link preserveAudit} from `treatAsHistorical`.
   */
  keptOptionValues: z.record(z.string(), z.array(z.string())).optional().describe('Import with `createMissingOptions`: per field name, the option values the import kept because they matched none of the field\'s options. The write-path option check admits exactly these values on this write (and still refuses every other value outside the options); the field\'s options are not changed, and a later write that sends the field is judged against them again. Server-constructed only (set by the import runner), never client-supplied.'),

  /**
   * OAuth 2.1 scopes granted to the access token that authenticated this
   * request, when the principal was resolved from an OAuth bearer token
   * (the MCP surface's human-client track, #2698). UNDEFINED for every
   * other provenance (session cookie, API key) — consumers must treat
   * "undefined" as "not scope-limited" and a present-but-empty array as
   * "no scopes granted" (fail-closed). Scopes only narrow the exposed tool
   * surface; permissions/RLS still bind every operation to the principal.
   */
  oauthScopes: z.array(z.string()).optional(),

  /** Raw access token (for external API call pass-through) */
  accessToken: z.string().optional(),
  
  /** Database transaction handle */
  transaction: z.unknown().optional(),
  
  /** Request trace ID (for distributed tracing) */
  traceId: z.string().optional(),
}));

/**
 * The CALLER-SUPPLIED form of the execution envelope — any subset of it.
 *
 * `positions`/`permissions`/`isSystem` carry parse-time defaults, so they are
 * required in the parsed shape ({@link ExecutionContextParsed}) even though a
 * caller never has to write them. This is the *input* side: what a data
 * operation may actually be handed. Use it wherever a context arrives from a
 * caller rather than out of a parse — `options.context` and everything the
 * engine threads it into.
 *
 * Any subset is legal input, but not every subset is admitted. A non-system
 * context that carries no principal (no user id, no position, no named
 * permission set) is refused by the security plugin with `403 PERMISSION_DENIED`
 * (ADR-0096 D5); a run id alone (`{ flowRunId }`) is provenance, not a
 * principal, and is refused the same way. A caller acting for no user passes the
 * explicit system opt-in: a system read passes `{ isSystem: true }`.
 *
 * Spelled `ExecutionContextInput` until protocol 17; ADR-0122 phase 2 moved the
 * author state onto the bare name and retired that synonym.
 */
export type ExecutionContext = z.input<typeof ExecutionContextSchema>;
/** Post-parse shape of {@link ExecutionContext} — defaults applied, transforms run (ADR-0122). */
export type ExecutionContextParsed = z.infer<typeof ExecutionContextSchema>;


/**
 * The execution context EVERY seed write must use — the one spelling of the
 * seed-write posture, so a seeder reads it instead of re-deriving it.
 *
 * Three flags, and the combination is load-bearing rather than cosmetic:
 *
 *   - {@link skipTriggers} is what suppresses record-change AUTOMATION for seed
 *     rows. A seed is pre-existing END-STATE data, not a stream of user events,
 *     so firing on-create/on-update flows (notifications, escalations,
 *     assignments, approvals) for it is semantically wrong. **{@link isSystem}
 *     alone does NOT suppress dispatch** — only this flag does — and a seed
 *     path that omitted it once seeded with automation live while the main path
 *     had it suppressed, a self-trigger loop that wedged first boot (#3760).
 *   - {@link isSystem} elevates past permission/RLS enforcement and disables
 *     the SecurityPlugin's auto-injection of `organization_id` / `owner_id`:
 *     seeds declare those per record, or are intentionally global.
 *   - {@link seedReplay} (#3433) exempts the write from the object's
 *     `state_machine` rule, entry check and transitions both, because a seed is
 *     a snapshot of established facts. Every OTHER validation still runs.
 *
 * Because divergence between copies of this value re-opens a boot-wedging
 * defect, it is declared HERE — beside the {@link ExecutionContext} contract
 * whose keys it sets — rather than privately per seeder (#17178). It is the
 * INNER context, deliberately: a seeder composes it into whatever options bag
 * its call takes (`{ context: SEED_WRITE_EXECUTION_CONTEXT }`), on insert or on
 * any other operation. ⛔ No options-bag or helper wrapper is exported around
 * it — the bag belongs to the call site, the posture belongs here.
 *
 * Known readers: `SeedLoaderService.SEED_OPTIONS`
 * (`@objectstack/metadata-protocol`), `AppPlugin`'s `SEED_WRITE_OPTIONS`
 * (`@objectstack/runtime`, replaying a stack's declared `data[]`) and
 * `@objectstack/verify`'s `seed(object, rows)` fixture writer.
 */
export const SEED_WRITE_EXECUTION_CONTEXT = {
  isSystem: true,
  skipTriggers: true,
  seedReplay: true,
} as const satisfies ExecutionContext;
