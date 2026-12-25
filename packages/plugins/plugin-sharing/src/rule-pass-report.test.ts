// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a sharing-rule pass that could not confirm its grants says, and that it
 * says it once. The pass itself reports at `error`, naming the rule and the
 * remedy (`rule-pass-second-reading.ts`), so a caller that only hears it adds
 * no line; any other failure is still the caller's to report.
 */

import { describe, expect, it, vi } from 'vitest';
import { bindBusinessUnitTreeRecompute } from './bu-tree-recompute.js';
import { recomputeRuleRecipients } from './queue-hooks.js';
import { ruleRegrantQueue } from './rule-hooks.js';
import { RULE_PASS_REMEDY, RULE_PASSES_REMEDY, RulePassUnconfirmedError } from './rule-pass-second-reading.js';
import { backfillRuleGrants } from './sharing-plugin.js';

const RULE = { id: 'r1', name: 'won', active: true, recipient_type: 'business_unit', recipient_id: 'bu1' };
const unconfirmed = () => new RulePassUnconfirmedError(RULE as never, new Error('the database went away'));

/** A rule service whose whole-rule pass ends with `failure`. */
const failing = (failure: Error) => ({
  listEveryRule: async () => [RULE],
  revokeRuleGrantsForRetiredRecipients: async () => 0,
  evaluateRule: vi.fn(async () => { throw failure; }),
  inertRuleNames: [],
});

type Service = ReturnType<typeof failing>;
type Logger = { info: () => void; warn: ReturnType<typeof vi.fn> };

const callers: ReadonlyArray<[string, (service: Service, logger: Logger) => Promise<unknown>]> = [
  ['the re-grant queued for a queue', async (service, logger) => {
    await recomputeRuleRecipients(service as never, [RULE] as never, logger as never, { cause: 'queue changed', object: 'sys_queue', event: 'afterUpdate' });
    await ruleRegrantQueue.whenIdle();
  }],
  ['the re-grant queued for the business-unit tree', async (service, logger) => {
    const hooks: Array<{ event: string; object: string; run: (ctx: unknown) => Promise<void> }> = [];
    bindBusinessUnitTreeRecompute(
      { registerHook: (event: string, run: never, options: { object: string }) => void hooks.push({ event, run, object: options.object }) } as never,
      service as never,
      logger as never,
    );
    const hook = hooks.find((h) => h.event === 'afterInsert' && h.object === 'sys_business_unit_member')!;
    await hook.run({ input: { data: {} }, result: { id: 'm1', user_id: 'u1', business_unit_id: 'bu1' } });
    await ruleRegrantQueue.whenIdle();
  }],
  ['the backfill at boot', async (service, logger) => {
    expect(await backfillRuleGrants(service as never, [RULE], logger as never)).toBe(0);
  }],
];

describe('a pass that could not confirm its grants', () => {
  it('names the remedy before the cause, within what the evaluate route sends of a message', () => {
    const { message } = new RulePassUnconfirmedError(
      { id: 'r1', name: 'a'.repeat(120) } as never,
      new Error('x'.repeat(2_000)),
    );
    // The rule routes' `handleError` (`@objectstack/rest`, sharing-routes.ts) cuts at 500.
    expect(message.slice(0, 500)).toContain(`Remedy: ${RULE_PASS_REMEDY}. Cause: `);
  });

  it('names one remedy for one rule and one for several, by the same route', () => {
    const route = 'POST /api/v1/sharing/rules/:idOrName/evaluate';
    expect(RULE_PASS_REMEDY).toContain(`evaluate the rule again (${route})`);
    expect(RULE_PASSES_REMEDY).toContain(`evaluate each of those rules again (${route})`);
  });

  it.each(callers)('%s adds no line of its own', async (_name, call) => {
    const service = failing(unconfirmed());
    const logger = { info: () => {}, warn: vi.fn() };
    await call(service, logger);
    expect(service.evaluateRule).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each(callers)('%s reports any other failure', async (_name, call) => {
    const logger = { info: () => {}, warn: vi.fn() };
    await call(failing(new Error('the database went away')), logger);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
