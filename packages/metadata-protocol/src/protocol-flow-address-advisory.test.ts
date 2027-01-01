// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44414] What the line of an ended bare flow address says, and when there is
// none. The registry is a small map of holders judged by the one rule
// (`resolvePackageScopedHolders`); the doors that ask are pinned over a real
// registry in `packages/runtime/src/flow-bare-address-ended-44414.integration.test.ts`
// and in the install door's own test.

import { describe, expect, it, vi } from 'vitest';
import { PackageScopedNameRefusedError, resolvePackageScopedHolders } from '@objectstack/core';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { captureFlowBareAddresses } from './protocol-flow-address-advisory.js';
import { FLOW_ADDRESS_USER_TEXT, flowAddressList } from './protocol-flow-address-advisory.user-text.js';

type Flow = Record<string, unknown> & { name: string };
const NAME = 'take_order';
const flow = (label: string, more: Record<string, unknown> = {}): Flow => ({ name: NAME, label, type: 'autolaunched', nodes: [{ id: 'start', type: 'start' }], edges: [], ...more });
const inbound = (label: string): Flow => flow(label, { type: 'api' });

const PACKAGES: Record<string, { name?: string; namespace?: string }> = {
  'com.acme.crm': { name: 'CRM', namespace: 'crm' },
  'com.acme.billing': { name: 'Billing', namespace: 'billing' },
  'com.acme.old': { name: 'Old' },
};
const [CRM, BILLING, OLD] = Object.keys(PACKAGES) as [string, string, string];

/** An engine whose registry serves `held`: package id to its flow of {@link NAME}. */
function engineOf(held: Map<string, Flow>) {
  return {
    registry: {
      listItems: () => [...held.values()],
      resolveItem: (type: string, name: string) => {
        const answer = resolvePackageScopedHolders<Flow>({ type: type as 'flow', name, callerPackageId: null }, {
          packageHolders: name === NAME ? [...held.keys()] : [], packageItem: (id) => held.get(id), environmentItem: () => undefined,
        }, () => new Set());
        if (answer.status === 'refused') throw new PackageScopedNameRefusedError(answer);
        return answer.status === 'resolved' ? answer.item : undefined;
      },
      getPackageScopedItem: (_type: string, _name: string, id: string) => held.get(id),
      getPackage: (id: string) => ({ manifest: PACKAGES[id]! }),
      getNamespaceAddressOwners: (namespace: string) => Object.keys(PACKAGES).filter((id) => PACKAGES[id]!.namespace === namespace),
    },
  };
}

/** What a write that adds `brought` beside `before` says. */
function said(before: Array<[string, Flow]>, brought: Array<[string, Flow]>, locales: string[] = ['en'], names: string[] | undefined = [NAME]) {
  const held = new Map(before);
  const capture = captureFlowBareAddresses(engineOf(held), names);
  for (const [id, body] of brought) held.set(id, body);
  return capture.ended(locales).map(({ issue }) => issue);
}

describe('a write that ends a flow\'s bare address', () => {
  it('names the flow, the outside callers and the address of each holder', () => {
    expect(said([[CRM, inbound('Take order')]], [[BILLING, flow('Bill order')]])).toEqual([{
      rule: 'flow-bare-address-ended',
      severity: 'warning',
      where: 'flow "take_order"',
      path: '',
      message: 'The bare address of flow \'take_order\' no longer answers: 2 packages hold a flow of that name now, and a call that names none of them is refused. '
        + 'The flow takes calls from outside: a sender that still posts to /api/v1/automation/hooks/take_order/HOOK_ID gets an error and the flow does not run.',
      hint: 'Call each flow at its namespace address. com.acme.crm: /api/v1/automation/hooks/crm/take_order/HOOK_ID; '
        + 'com.acme.billing: /api/v1/automation/billing/take_order/trigger',
      userMessage: 'The short address of the flow "Take order" no longer works, because another app now has a flow with the same name. '
        + 'Other systems call this flow, and their calls fail until they use its full address. Full addresses: '
        + 'CRM: /api/v1/automation/hooks/crm/take_order/HOOK_ID; Billing: /api/v1/automation/billing/take_order/trigger',
    }]);
  });

  it('is shorter for a flow nothing outside calls, whatever the flow it was brought does', () => {
    const [issue] = said([[CRM, flow('Take order')]], [[BILLING, inbound('Bill order')]]);
    expect(issue!.message).toContain('No call from outside starts the flow');
    expect(issue!.userMessage).toBe('The short address of the flow "Take order" no longer works, because another app now has a flow with the same name. '
      + 'Full addresses: CRM: /api/v1/automation/crm/take_order/trigger; Billing: /api/v1/automation/hooks/billing/take_order/HOOK_ID');
  });

  it('is said in the request\'s language, and of every served flow when the door names none', () => {
    const [issue] = said([[CRM, inbound('Take order')]], [[BILLING, flow('Bill order')]], ['zh-CN', 'en'], undefined);
    expect(issue!.userMessage).toContain('流程“Take order”的短地址已失效');
  });

  it('says that a holder whose package has no namespace is left none', () => {
    const [issue] = said([[OLD, flow('Old order')]], [[BILLING, flow('Bill order')]]);
    expect(issue!.hint).toContain('com.acme.old: none');
    expect(issue!.userMessage).toContain('Old: —; Billing: /api/v1/automation/billing/take_order/trigger');
  });
});

describe('a write that ends no address', () => {
  it('says nothing for the first holder, a holder\'s new version, a pair that was there, or a name the door did not write', () => {
    expect(said([], [[CRM, inbound('Take order')]])).toEqual([]);
    expect(said([[CRM, inbound('Take order')]], [[CRM, inbound('Take order 2')]])).toEqual([]);
    expect(said([[CRM, inbound('Take order')], [BILLING, flow('Bill order')]], [[BILLING, flow('Bill order 2')]])).toEqual([]);
    expect(said([[CRM, inbound('Take order')]], [[BILLING, flow('Bill order')]], ['en'], ['other'])).toEqual([]);
  });

  it('says nothing over a registry that cannot be read, and does not fail the write', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(captureFlowBareAddresses(undefined, [NAME]).ended(['en'])).toEqual([]);
    expect(captureFlowBareAddresses({}, [NAME]).ended(['en'])).toEqual([]);
    const engine = engineOf(new Map([[CRM, flow('Take order')]]));
    const capture = captureFlowBareAddresses(engine, [NAME]);
    engine.registry.resolveItem = () => { throw new Error('gone'); };
    expect(capture.ended(['en'])).toEqual([]);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('the sentences', () => {
  it('have every platform locale, each naming the flow and the addresses', () => {
    for (const entry of Object.values(FLOW_ADDRESS_USER_TEXT)) {
      for (const locale of PLATFORM_LOCALE_TAGS) {
        const text = entry[locale]!({ flow: 'FLOW', addresses: flowAddressList([{ label: 'APP', address: '/a' }, { label: 'B' }], locale) });
        for (const part of ['FLOW', 'APP', '/a']) expect(text, locale).toContain(part);
      }
    }
  });
});
