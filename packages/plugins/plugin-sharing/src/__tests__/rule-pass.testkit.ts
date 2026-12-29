// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A real `ObjectQL` over a real `SqlDriver` for the tests of a sharing-rule
 * pass and of the writes that end access: the shipped sharing objects, the
 * plugin's own recompute hooks bound as the plugin binds them, and a way to
 * run something in the middle of a pass.
 *
 * `bootServer` can be called more than once on one database. Each call has its
 * own engine and connection, and, given a second copy of the modules
 * ({@link freshModules}), its own re-grant queue: a second server.
 *
 * `.testkit.ts`, not `.test.ts`: it holds no assertions and is not collected
 * as a suite. Only tests import it, so it is never bundled into `dist`.
 */

import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysBusinessUnit, SysBusinessUnitMember } from '@objectstack/platform-objects/identity';
import { SysMetadataActivation } from '@objectstack/platform-objects/system';

import { SysQueue } from '../objects/sys-queue.object.js';
import { SysQueueMember } from '../objects/sys-queue-member.object.js';
import { SysRecordShare } from '../objects/sys-record-share.object.js';
import { SysSharingRule } from '../objects/sys-sharing-rule.object.js';
import type { DeclaredSharingRule } from '../declared-sharing-rules.js';

export const DEAL = 'rule_pass_deal';
export const ORG = 'org_a';
export const ORG_B = 'org_b';
export const POSITION = 'closer';
export const SYSTEM = { isSystem: true, positions: [], permissions: [] } as never;
/** The system, writing inside {@link ORG}. */
export const IN_ORG = { isSystem: true, tenantId: ORG, positions: [], permissions: [] } as never;

const text = (label: string) => ({ type: 'text', label });

const OBJECTS = [
  {
    name: DEAL, label: 'Deal', sharingModel: 'private',
    fields: {
      stage: text('Stage'), owner_id: text('Owner'), organization_id: text('Organization'),
      helper: { type: 'lookup', reference: 'sys_user', label: 'Helper' },
      unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Unit' },
      second_unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Second unit' },
    },
  },
  {
    name: 'sys_user', label: 'User', isSystem: true, fields: { name: text('Name') },
  },
  {
    name: 'sys_user_position', label: 'User Position', isSystem: true,
    fields: {
      user_id: text('User'), position: text('Position'), organization_id: text('Organization'), business_unit_id: text('Unit'),
      valid_from: { type: 'datetime', label: 'From' }, valid_until: { type: 'datetime', label: 'Until' },
    },
  },
  {
    name: 'sys_member', label: 'Member', isSystem: true,
    fields: { user_id: text('User'), role: text('Role'), organization_id: text('Organization') },
  },
  {
    name: 'sys_team_member', label: 'Team Member', isSystem: true,
    fields: { user_id: text('User'), team_id: text('Team'), organization_id: text('Organization') },
  },
  SysBusinessUnit, SysBusinessUnitMember, SysQueue, SysQueueMember, SysMetadataActivation, SysRecordShare, SysSharingRule,
];

export type SharingModules = typeof import('../sharing-service.js') & typeof import('../sharing-rule-service.js')
  & typeof import('../rule-hooks.js') & typeof import('../recipient-membership-recompute.js')
  & typeof import('../position-switch-recompute.js') & typeof import('../queue-hooks.js')
  & typeof import('../bu-tree-recompute.js') & typeof import('../ownership-queue-service.js')
  & typeof import('../sharing-plugin.js') & typeof import('../record-unit-hooks.js');

/** One copy of the plugin's modules. */
export async function freshModules(): Promise<SharingModules> {
  const [service, rules, hooks, membership, position, queueHooks, tree, queues, plugin, recordUnits] = await Promise.all([
    import('../sharing-service.js'),
    import('../sharing-rule-service.js'),
    import('../rule-hooks.js'),
    import('../recipient-membership-recompute.js'),
    import('../position-switch-recompute.js'),
    import('../queue-hooks.js'),
    import('../bu-tree-recompute.js'),
    import('../ownership-queue-service.js'),
    import('../sharing-plugin.js'),
    import('../record-unit-hooks.js'),
  ]);
  return { ...service, ...rules, ...hooks, ...membership, ...position, ...queueHooks, ...tree, ...queues, ...plugin, ...recordUnits };
}

export interface LogLine { level: 'warn' | 'error'; message: string; meta: string }

export interface Server {
  ql: ObjectQL;
  driver: SqlDriver;
  modules: SharingModules;
  rules: InstanceType<SharingModules['SharingRuleService']>;
  /** Every read the engine was asked for, as `verb object`. */
  reads: string[];
  /** Answers true for a read that is to fail. */
  faults: { read?: (object: string, options: string) => boolean };
  log: LogLine[];
  /** Run `body` once, when the next pass is about to write its first grant. */
  atFirstGrant(body: () => Promise<unknown>): void;
  /** Every queued re-grant has run. */
  drained(): Promise<void>;
}

export async function bootServer(
  driverConfig: Record<string, unknown>,
  modules: SharingModules,
  options: { declared?: DeclaredSharingRule[]; organizations?: string[] } = {},
): Promise<Server> {
  const driver = new SqlDriver(driverConfig as never);
  const silent = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
  const ql = new ObjectQL({ logger: silent } as never);
  ql.registerDriver(driver as never, true);
  await ql.init();
  ql.setTenancyPostureProvider(() => 'isolated');
  for (const object of OBJECTS) {
    ql.registerObject(object as never);
    await ql.syncObjectSchema(object.name);
  }

  const log: LogLine[] = [];
  const line = (level: LogLine['level']) => (message: unknown, meta?: unknown) =>
    void log.push({ level, message: String(message), meta: JSON.stringify(meta ?? {}) });
  const logger = { info: () => {}, debug: () => {}, warn: line('warn'), error: line('error') };

  const reads: string[] = [];
  const faults: Server['faults'] = {};
  let atGrant: (() => Promise<unknown>) | undefined;
  const target = ql as unknown as Record<'find' | 'count' | 'insert', (object: string, ...rest: unknown[]) => Promise<unknown>>;
  for (const verb of ['find', 'count'] as const) {
    const read = target[verb].bind(ql);
    target[verb] = async (object, ...rest) => {
      reads.push(`${verb} ${object}`);
      if (faults.read?.(object, JSON.stringify(rest[0] ?? {}))) throw new Error(`${object} is unreadable in this test`);
      return read(object, ...rest);
    };
  }
  const insert = target.insert.bind(ql);
  target.insert = async (object, ...rest) => {
    const body = object === 'sys_record_share' ? atGrant : undefined;
    if (body) {
      atGrant = undefined;
      await body();
    }
    return insert(object, ...rest);
  };

  const sharing = new modules.SharingService({ engine: ql as never });
  const queues = new modules.OwnershipQueueService({ engine: () => ql as never, logger });
  const rules = new modules.SharingRuleService({
    engine: ql as never, sharing, logger, ownershipQueues: () => queues,
    ...(options.declared ? { declaredRules: { list: () => options.declared! } as never } : {}),
  });
  rules.setDeclaredRuleScopes(options.organizations ?? [ORG]);

  modules.bindRuleHooks(ql as never, rules, [{ object_name: DEAL, active: true }], logger);
  modules.bindRecipientMembershipRecompute(ql as never, rules, logger, queues);
  modules.bindBusinessUnitTreeRecompute(ql as never, rules, logger);
  modules.bindPositionSwitchRecompute(ql as never, rules, logger, queues);
  modules.bindQueueRecipientRecompute(ql as never, rules, logger);
  modules.bindSharingRuleActivationReconcile(ql as never, rules);
  const plugin = new modules.SharingServicePlugin({ registerShareLinkRoutes: false }) as unknown as {
    ruleService: unknown; ruleGrantsBootReconciled: boolean; bindRuleRebindTriggers(engine: unknown, ctx: unknown): void;
  };
  plugin.ruleService = rules;
  plugin.ruleGrantsBootReconciled = true;
  plugin.bindRuleRebindTriggers(ql, { logger });

  return {
    ql, driver, modules, rules, reads, faults, log,
    atFirstGrant: (body) => { atGrant = body; },
    drained: async () => {
      while (modules.ruleRegrantQueue.pending > 0) await modules.ruleRegrantQueue.whenIdle();
    },
  };
}

/** A promise and the call that settles it. */
export function deferred() {
  let resolve!: () => void;
  return { promise: new Promise<void>((r) => { resolve = r; }), resolve };
}
