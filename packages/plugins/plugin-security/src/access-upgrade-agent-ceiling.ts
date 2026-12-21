// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0151 D3; the maintainer's ruling 7880044818, option B] Package-shipped
 * permission sets above the AI ceiling that an AI service account holds — one
 * reading, read in two places:
 *
 * - **after the upgrade**, by the access upgrade boot report (its item 7,
 *   `access-upgrade-report.ts`), over the sets the security catalog serves;
 * - **before the upgrade**, by the upgrade plan, over the sets the INCOMING
 *   version ships: the service this module registers
 *   ({@link AGENT_CEILING_PLAN_SERVICE}), which objectql's `planUpgrade` looks
 *   up when a plan is asked and answers as its environment's
 *   `agentCeilingClamps`.
 *
 * Both read one predicate (`agentCeilingBreaches`, `agent-ceiling-clamp.ts`)
 * and one holder reader (`agentHoldersOfPermissionSet`,
 * `agent-held-permission-set-edit-gate.ts`), and both name the same remedy:
 * the object's `readScope` at `'org'`, which the ceiling never clears.
 *
 * Neither refuses or holds anything. The clamp at evaluation stays the
 * guarantee; the finding tells the administrator that the accounts will get
 * less than the set says, and how to keep the read intent.
 *
 * ## The plan's holders are the environment's, as it stands
 *
 * The plan reads who holds each incoming set NOW: the AI service accounts'
 * grant rows and the positions the catalog serves before the upgrade. A set
 * the installed version already ships under the same name in the same package
 * reaches those holders the moment the upgrade registers it. A position the
 * incoming version newly binds to the set is not counted: no account holds it
 * through that position until the upgrade has installed it, and the boot
 * report reads it then.
 *
 * ## A holder read that did not complete is never "no AI account"
 *
 * A failed or partial holder read throws {@link AgentCeilingHolderReadError}
 * naming what it was reading. The boot report stops on it; the plan answers
 * the class `null`.
 */

import { stackPackageBodies, type SecurityCatalogReader } from '@objectstack/core';
import { agentCeilingBreaches } from './agent-ceiling-clamp.js';
import { agentHoldersOfPermissionSet, type AgentHolderOfSet } from './agent-held-permission-set-edit-gate.js';

/** The service name the upgrade plan looks the reading up by (objectql `planUpgrade`). */
export const AGENT_CEILING_PLAN_SERVICE = 'security.agentCeilingPlan';

/** The table the AI service accounts are read from (`isAgentAccountRow`); absent ⇒ the boot report does not judge item 7. */
export const AGENT_HOLDER_OBJECT = 'sys_user';

/** A package-shipped set above the agent ceiling that AI service accounts hold. */
export interface AgentCeilingClamp {
  set: string;
  packageId: string;
  /** What the ceiling clears for the accounts, as `agentCeilingBreaches` phrases it. */
  items: string[];
  accounts: AgentHolderOfSet[];
  /** What keeps the read intent: the object's `readScope` at `'org'`, which the clamp never clears. */
  remedy: { readScope: 'org' };
}

/** The engine surface the holder read goes through — ObjectQL satisfies it as it stands. */
export interface AgentCeilingEngine {
  getObject(name: string): unknown;
  find(object: string, options: Record<string, unknown>): Promise<unknown>;
  registry?: unknown;
}

/** A permission set to judge: its name, the package that ships it and its definition. */
export interface ShippedPermissionSet {
  name: string;
  packageId?: string;
  definition?: unknown;
}

/** A holder read that did not complete: `reading` names what was being read. */
export class AgentCeilingHolderReadError extends Error {
  constructor(readonly reading: string, readonly reason: unknown) {
    super(`${reading} could not be read: ${reason instanceof Error ? reason.message : String(reason)}`);
    this.name = 'AgentCeilingHolderReadError';
  }
}

/**
 * Each package-shipped set the ceiling would clamp, with the AI service
 * accounts holding it as `agentHoldersOfPermissionSet` reads them, sorted by
 * set then package. A set no AI account holds is not listed. A holder read
 * that did not complete throws {@link AgentCeilingHolderReadError}.
 */
export async function readAgentCeilingClamps(
  engine: AgentCeilingEngine,
  catalog: SecurityCatalogReader,
  managedSets: readonly ShippedPermissionSet[],
): Promise<AgentCeilingClamp[]> {
  const holderEngine = {
    find: async (object: string, query: Record<string, unknown>) => {
      const rows = await engine.find(object, query);
      return Array.isArray(rows) ? rows : [];
    },
    getSchema: (object: string) => engine.getObject(object),
    registry: engine.registry,
  };
  const out: AgentCeilingClamp[] = [];
  for (const set of managedSets) {
    const items = agentCeilingBreaches(set.definition);
    if (items.length === 0 || set.packageId === undefined) continue;
    const reading = `the AI service accounts holding permission set '${set.name}'`;
    let read;
    try {
      read = await agentHoldersOfPermissionSet(holderEngine, catalog, set.name, set.packageId);
    } catch (e) {
      throw new AgentCeilingHolderReadError(reading, e);
    }
    if (read.degraded !== undefined) throw new AgentCeilingHolderReadError(reading, new Error(read.degraded));
    if (read.holders.length === 0) continue;
    out.push({ set: set.name, packageId: set.packageId, items, accounts: read.holders, remedy: { readScope: 'org' } });
  }
  return out.sort((a, b) => (a.set < b.set ? -1 : a.set > b.set ? 1 : a.packageId < b.packageId ? -1 : 1));
}

// ─────────────────────────────────────────────────────────────────────────────
// The plan's reading: the incoming version's shipped sets.
// ─────────────────────────────────────────────────────────────────────────────

/** What the upgrade plan asks (objectql `planUpgrade`, by {@link AGENT_CEILING_PLAN_SERVICE}). */
export interface AgentCeilingPlanService {
  /**
   * The permission sets the incoming artifact ships that carry what the AI
   * ceiling clears, while an AI service account holds them directly or
   * through a position. Rejects with {@link AgentCeilingHolderReadError}
   * when a holder read did not complete.
   */
  planAgentCeiling(incoming: unknown): Promise<AgentCeilingClamp[]>;
}

const isBag = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The permission sets an artifact ships, each with the package that ships it:
 * the `permissions` of each body of its `packages` list, or of the artifact
 * itself when it carries none (the one-package shape). A body without an id
 * ships no set any account can hold by package.
 */
export function shippedPermissionSets(artifact: unknown): ShippedPermissionSet[] {
  const bodies = stackPackageBodies(artifact);
  const out: ShippedPermissionSet[] = [];
  for (const body of bodies.length > 0 ? bodies : isBag(artifact) ? [artifact] : []) {
    if (typeof body.id !== 'string' || body.id === '' || !Array.isArray(body.permissions)) continue;
    for (const set of body.permissions) {
      if (!isBag(set) || typeof set.name !== 'string' || set.name === '') continue;
      out.push({ name: set.name, packageId: body.id, definition: set });
    }
  }
  return out;
}

/**
 * The plan service over this environment's engine and security catalog. The
 * catalog read is built at each plan (`catalogOf`), so a plan asked after a
 * reload reads what the catalog serves then.
 */
export function createAgentCeilingPlanService(
  engine: AgentCeilingEngine,
  catalogOf: () => SecurityCatalogReader,
): AgentCeilingPlanService {
  return {
    planAgentCeiling: (incoming) => readAgentCeilingClamps(engine, catalogOf(), shippedPermissionSets(incoming)),
  };
}
