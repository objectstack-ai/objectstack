// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0165 D4, D5] The platform's in-process entrance for a background agent
 * run: given an AI service account's id (ADR-0151), answer that account's
 * execution context, or refuse.
 *
 * ## What it answers
 *
 * The account's envelope, built the way a key-admitted request of the same
 * account is built, minus the key:
 *
 *  - `userId` is the account and `principalKind` is `'agent'`, with no
 *    `onBehalfOf`: the account acts for nobody (ADR-0151 D3);
 *  - its grants are its own, resolved by {@link resolveUserAuthzGrants}, the
 *    resolver a key's admission uses, in the account's one organization
 *    (ADR-0151 D1). The resolver already withholds the `everyone` anchor, every
 *    system permission and every administrator standing from an account; the
 *    agent ceiling over the sets it does hold is applied where those sets are
 *    evaluated (`@objectstack/plugin-security`'s
 *    `clampPermissionSetsToAgentCeiling`), which keys on `principalKind:
 *    'agent'` and nothing this module adds. So an account holding View All
 *    still reads only what its row-level access allows;
 *  - the envelope is assembled by {@link assembleExecutionContext}, the one
 *    assembly every transport uses, so its account arm (no system permission,
 *    `isSystem: false`) is the same code a key-admitted account goes through;
 *  - `performedBy` is `{ agentId, runId }`: the agent definition's name and the
 *    id of the run (ADR-0165 D5). Neither is the account. The audit writer
 *    records `performed_by` = the agent, `on_behalf_of` = the account (the
 *    row's own `user_id`) and `agent_run_id` = the run, by the rule it already
 *    applies to every agent run (`auditPerformerMetadata`,
 *    `@objectstack/plugin-audit`). ADR-0151 D5's refusal stands: no key here
 *    names the account as a performer.
 *  - `agentChain` is the chain the run stamps on every write it makes
 *    (ADR-0165 D6): the chain the dispatch message carried, continued — its
 *    `rootRunId` kept and its `length` one more — or, for a run no chain
 *    started, a new chain of length 1 rooted at this run. Its `runId` and
 *    `agentId` are `performedBy`'s.
 *
 * It never answers `isSystem`, and it never answers a person.
 *
 * ## What it refuses (ADR-0165 D4)
 *
 * Every refusal is the branded {@link AgentAccountRunRefusedError}; there is no
 * default identity behind it, and no envelope is returned:
 *
 *  - `not_an_agent_account` — the id names no `sys_user` row, or a row whose
 *    `principal_kind` is not `agent` (a person, whatever calls this);
 *  - `suspended` — the account's ban is in force ({@link isUserBanInForce},
 *    the one suspension predicate, ADR-0151 D6);
 *  - `retired` — the account holds no current membership (ADR-0151 D6: retiring
 *    ends the membership and keeps the row);
 *  - `organization_ambiguous` — the account holds more than one current
 *    membership. ADR-0151 D1 says an account has exactly one organization and
 *    never gains a second; a store that holds two cannot say which
 *    organization's grants the run carries, so it is refused rather than
 *    guessed;
 *  - `agent_is_account` — the host named the account's own id as the agent.
 *    `performedBy.agentId` is the agent definition's name and never a
 *    `sys_user` id (ADR-0165 D5), so a run whose performer would be its own
 *    subject is refused before any store is read.
 *
 * A read of the stores that fails raises {@link AuthzStoreUnavailableError},
 * as every other admission does: an outage is never read as "no row".
 *
 * ## Cadence
 *
 * A run asks this at its start and again for each call it makes into the data
 * engine (ADR-0165 D4) — the cadence a key has. The ban and the membership are
 * read on every call, never cached here, so suspending or retiring an account
 * stops a run in flight at its next call. The grants follow the resolver's own
 * caching rules, exactly as a key's do.
 *
 * ## It is the platform's own seam
 *
 * Not an HTTP route, not an MCP tool, and not a member of the api handed to a
 * hook, a flow or app-authored code (ADR-0165 D4). It is exported from
 * `@objectstack/core` for the host that runs background agent runs, and
 * nothing in this repository's transports imports it.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { AgentRunChain } from '@objectstack/spec/contracts';
import { isMissingTableError } from '@objectstack/types';

import { assembleExecutionContext } from './assemble-execution-context.js';
import { AuthzStoreUnavailableError } from './authz-store-unavailable.js';
import { isGrantActive } from './grant-validity.js';
import {
  isAgentAccountRow,
  resolveUserAuthzGrants,
  vetOrganizationClaim,
  type ResolvedAuthzContext,
} from './resolve-authz-context.js';
import { isUserBanInForce, USER_BAN_FIELDS } from './user-ban.js';
import { continueAgentChain } from './agent-chain.js';

/** Why the entrance refused an account. */
export type AgentAccountRunRefusalReason =
  | 'not_an_agent_account'
  | 'suspended'
  | 'retired'
  | 'organization_ambiguous'
  | 'agent_is_account';

/** The ADR-0112 code a refusal carries: an existing `StandardErrorCode`, not a new one. */
export const AGENT_ACCOUNT_RUN_REFUSAL_CODE = 'PERMISSION_DENIED' as const;

/** The HTTP status `PERMISSION_DENIED` maps to, should a caller ever render one. */
export const AGENT_ACCOUNT_RUN_REFUSAL_STATUS = 403 as const;

const AGENT_ACCOUNT_RUN_REFUSAL_BRAND = '__objectstackAgentAccountRunRefused' as const;

const REFUSAL_MESSAGES: Record<AgentAccountRunRefusalReason, string> = {
  not_an_agent_account:
    'A background agent run runs only as an AI service account, and this id names no such account.',
  suspended: 'This AI service account is suspended, so it runs nothing until an administrator resumes it.',
  retired: 'This AI service account holds no organization membership: it is retired, and it runs nothing.',
  organization_ambiguous:
    'This AI service account holds more than one organization membership, so the organization its run '
    + 'belongs to cannot be told; it runs nothing until it holds exactly one.',
  agent_is_account:
    'A background agent run names the agent definition as its performer, never the AI service account it runs as; '
    + 'this run names the account for both.',
};

/**
 * The entrance's refusal. Recognise it by {@link isAgentAccountRunRefusedError}
 * (a brand), never by `instanceof`: this error crosses package boundaries, and a
 * second copy of this module answers `instanceof` false.
 */
export class AgentAccountRunRefusedError extends Error {
  /** Brand — tested by {@link isAgentAccountRunRefusedError}. */
  readonly [AGENT_ACCOUNT_RUN_REFUSAL_BRAND] = true as const;
  /** ADR-0112 code. */
  readonly code = AGENT_ACCOUNT_RUN_REFUSAL_CODE;
  /** HTTP status of {@link code}. */
  readonly status = AGENT_ACCOUNT_RUN_REFUSAL_STATUS;
  /** Which refusal. */
  readonly reason: AgentAccountRunRefusalReason;
  /** The account id the entrance was asked for — for the run record and logs. */
  readonly accountId: string;

  constructor(reason: AgentAccountRunRefusalReason, accountId: string) {
    super(REFUSAL_MESSAGES[reason]);
    this.name = 'AgentAccountRunRefusedError';
    this.reason = reason;
    this.accountId = accountId;
  }
}

/** True when `err` is the entrance's branded refusal. */
export function isAgentAccountRunRefusedError(err: unknown): err is AgentAccountRunRefusedError {
  return typeof err === 'object' && err !== null
    && (err as Record<string, unknown>)[AGENT_ACCOUNT_RUN_REFUSAL_BRAND] === true;
}

/** What the host hands the entrance: which account, and which run of which agent it is entered for. */
export interface AgentAccountRunInput {
  /** The AI service account's `sys_user` id: the account an administrator bound to the agent. */
  accountId: string;
  /** The agent definition's name — `performedBy.agentId` (ADR-0165 D5). */
  agentId: string;
  /** The id of the run record the host opened — `performedBy.runId` (ADR-0164 D6, ADR-0165 D5). */
  runId: string;
  /**
   * [ADR-0165 D6] The agent chain the triggering write carried: the `chain`
   * of the dispatch message that started this run (`AgentRunDispatch.chain`),
   * passed back unread. Absent for a run no chain started. The envelope
   * answered stamps the chain the run continues ({@link continueAgentChain}).
   */
  chain?: AgentRunChain;
  /** Clock injection for the ban expiry and the validity windows (tests). */
  nowMs?: number;
}

/** The `sys_user` columns the entrance decides on: the kind and the ban. */
const ACCOUNT_ROW_FIELDS = [...USER_BAN_FIELDS, 'principal_kind'] as const;

/** The `sys_member` columns the entrance decides on: the organization and the validity window. */
const MEMBERSHIP_ROW_FIELDS = ['organization_id', 'valid_from', 'valid_until'] as const;

function nonBlank(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`resolveAgentAccountRunContext: \`${name}\` must be a non-blank string.`);
  }
  return value.trim();
}

/** One system read; a failure that is not a missing table is the branded outage. */
async function readRows(
  ql: any,
  object: string,
  where: Record<string, unknown>,
  fields: readonly string[],
  limit: number,
): Promise<Array<Record<string, unknown>>> {
  try {
    let rows: any = await ql.find(object, { where, fields: [...fields], limit, context: { isSystem: true } });
    if (rows && rows.value) rows = rows.value;
    return Array.isArray(rows) ? rows : [];
  } catch (err) {
    // A store with no such table holds no such row (the key admission's rule
    // for its owner read); every other failure is an outage.
    if (isMissingTableError(err, object)) return [];
    throw new AuthzStoreUnavailableError(object, err);
  }
}

/**
 * [ADR-0165 D4, D5] Enter an AI service account for one call of a background
 * agent run: the account's execution context, or {@link AgentAccountRunRefusedError}.
 * See the module comment for what it answers and refuses.
 */
export async function resolveAgentAccountRunContext(
  ql: any,
  input: AgentAccountRunInput,
): Promise<ExecutionContext> {
  const accountId = nonBlank(input?.accountId, 'accountId');
  const agentId = nonBlank(input?.agentId, 'agentId');
  const runId = nonBlank(input?.runId, 'runId');
  // [ADR-0165 D5] The performer is the agent, never the subject: an agent id
  // equal to the account id is a host defect, refused before any read.
  if (agentId === accountId) throw new AgentAccountRunRefusedError('agent_is_account', accountId);
  // [ADR-0165 D6] The chain this run stamps on every write: the triggering
  // write's continued, or a new one. Computed before any read, so a chain the
  // host handed back malformed is refused (a `TypeError`, a host defect)
  // rather than replaced by a fresh one, which would restart the count.
  const agentChain = continueAgentChain(input.chain, { runId, agentId });
  if (!ql || typeof ql.find !== 'function') {
    // No engine, no store to read the account from: nothing can be established.
    throw new AuthzStoreUnavailableError('sys_user');
  }
  const nowMs = input.nowMs ?? Date.now();

  // 1. The row: an agent's, and not suspended. A person's id is refused here
  //    whatever calls this (ADR-0165 D4: "it refuses a `human` row").
  const [account] = await readRows(ql, 'sys_user', { id: accountId }, ACCOUNT_ROW_FIELDS, 1);
  if (!account || !isAgentAccountRow(account)) {
    throw new AgentAccountRunRefusedError('not_an_agent_account', accountId);
  }
  if (isUserBanInForce(account, nowMs)) {
    throw new AgentAccountRunRefusedError('suspended', accountId);
  }

  // 2. The one organization (ADR-0151 D1). Retirement ends the membership and
  //    keeps the row (ADR-0151 D6), so no current membership is retirement.
  const memberships = await readRows(ql, 'sys_member', { user_id: accountId }, MEMBERSHIP_ROW_FIELDS, 200);
  const organizations = new Set<string>();
  for (const row of memberships) {
    if (!isGrantActive(row, nowMs)) continue;
    // The resolver's own reading of a membership's organization, spelled as it
    // builds `accessible_org_ids` (`resolveUserAuthzGrants`), so the two reads
    // agree on the same row and step 3's re-check never names the wrong reason.
    const organizationId = row.organization_id ?? row.organizationId;
    if (typeof organizationId === 'string' && organizationId) organizations.add(organizationId);
  }
  if (organizations.size === 0) throw new AgentAccountRunRefusedError('retired', accountId);
  if (organizations.size > 1) throw new AgentAccountRunRefusedError('organization_ambiguous', accountId);
  const [tenantId] = organizations;

  // 3. Its own grants, through the resolver a key's admission uses, in that
  //    organization. The resolver reads the same row and the same memberships
  //    again; both answers are asked once more so that a row that changed
  //    between the reads is refused, never entered.
  const grants = await resolveUserAuthzGrants(ql, accountId, { tenantId, nowMs });
  if (grants.principalKind !== 'agent') {
    throw new AgentAccountRunRefusedError('not_an_agent_account', accountId);
  }
  if (vetOrganizationClaim(tenantId, grants.accessible_org_ids) === undefined) {
    throw new AgentAccountRunRefusedError('retired', accountId);
  }

  const authz: ResolvedAuthzContext = { ...grants, userId: accountId, tenantId };
  const context = assembleExecutionContext({
    authz,
    // No OAuth token, no request, no session: an account never consents to a
    // client, the run has no request to read a locale from, and the account
    // never signs in (ADR-0151 D2), so there is no bearer and no sign-in policy
    // gate to carry.
    oauth: undefined,
    localization: undefined,
    requestLocale: undefined,
    accessToken: undefined,
    authGate: undefined,
  });
  if (!context || context.userId !== accountId || context.principalKind !== 'agent' || context.onBehalfOf) {
    // The assembly's account arm is what makes this envelope the account's; an
    // answer that is not exactly that is refused, never handed on.
    throw new AgentAccountRunRefusedError('not_an_agent_account', accountId);
  }
  // [ADR-0165 D5] The run's attribution. The assembly decides `performedBy` for
  // the one door that names a performer at admission (the `/mcp` OAuth client)
  // and leaves it absent for an account; a background run names its agent and
  // its run here, and nothing else.
  // [ADR-0165 D6] Beside it, the chain the run continues, whose `runId` and
  // `agentId` are these same two.
  return { ...context, performedBy: { agentId, runId }, agentChain };
}
