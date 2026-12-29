// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two `views:` containers of one package that bind to one object: what the
 * boot serves is unchanged, and it says once per object that the later one
 * took the earlier one's place. The sentence is read by a person, so what is
 * asserted is what it NAMES. The boot of a real artifact file is held in
 * `packages/runtime` (`standalone-stack-two-view-containers.test.ts`).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQL } from './engine';
import { ObjectQLPlugin } from './plugin';

const reads = (label: string, object = 'crm_lead') => ({
  type: 'grid', label, columns: [{ field: 'name' }], data: { provider: 'object', object },
});
const OWN = { object: 'crm_lead', list: reads('All'), listViews: { mine: reads('Mine, first') } };
const LEAD = { name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text' } } };
const BY_LISTS = { listViews: { mine: reads('Mine, second'), extra: reads('Extra') } };

function boot(...packages: Array<{ id: string; views: unknown[]; objects?: unknown[] }>) {
  const ql = new ObjectQL();
  const warn = vi.spyOn((ql as any).logger, 'warn');
  for (const { id, views, objects } of packages) ql.registerApp({ id, name: id, objects, views: structuredClone(views) } as any);
  return {
    views: ql.registry.listItems<{ name: string; isDefault?: boolean; config?: { label: string } }>('view'),
    said: warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('view containers')),
  };
}

describe('two view containers of one object in one package', () => {
  it('names the package, the object, both places, the list replaced and the second default list', () => {
    const { views, said } = boot({ id: 'com.acme.crm', objects: [LEAD], views: [OWN, BY_LISTS] });
    expect(views.find(({ name }) => name === 'crm_lead.mine')?.config?.label).toBe('Mine, second');
    expect(views.filter(({ isDefault }) => isDefault).map(({ name }) => name).sort()).toEqual(['crm_lead.default', 'crm_lead.mine']);
    expect(said).toHaveLength(1);
    for (const named of ['com.acme.crm', "'crm_lead'", 'views[0]', 'views[1]', "'crm_lead.mine'", '2 default lists', 'build the package again']) {
      expect(said[0]).toContain(named);
    }
  });

  it('counts no second default list on another package\'s object: a container with only `listViews` names none there', () => {
    const { views, said } = boot({ id: 'com.acme.crm', objects: [LEAD], views: [] }, { id: 'com.acme.add', views: [OWN, BY_LISTS] });
    expect(views.filter(({ isDefault }) => isDefault).map(({ name }) => name)).toEqual(['crm_lead.default']);
    expect(said).toHaveLength(1);
    expect(said[0]).not.toContain('default lists');
  });

  it('says one line per object, and claims no lost list and no second default where there is none', () => {
    const { said } = boot({
      id: 'com.acme.crm',
      views: [
        { object: 'crm_lead', list: reads('All') },
        { object: 'crm_deal', list: reads('Deals', 'crm_deal') },
        { object: 'crm_lead', list: reads('All'), listViews: { extra: reads('Extra') } },
        { object: 'crm_deal', list: reads('Other deals', 'crm_deal') },
      ],
    });
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('views[0] and views[2]');
    expect(said[0]).not.toContain('replaced');
    expect(said[0]).not.toContain('default lists');
    expect(said[1]).toContain("'crm_deal.default'");
  });

  it('is silent for one container per object, two equal ones, and a container of another package', () => {
    expect(boot({ id: 'com.acme.crm', views: [OWN, { object: 'crm_deal', list: reads('Deals', 'crm_deal') }] }).said).toEqual([]);
    expect(boot({ id: 'com.acme.crm', views: [OWN, OWN] }).said).toEqual([]);
    expect(boot({ id: 'com.acme.crm', views: [OWN] }, { id: 'com.acme.add', views: [{ listViews: { extra: reads('Extra') } }] }).said).toEqual([]);
  });
});

describe('two view containers at the top level of a stack split into packages', () => {
  const kernels: ObjectKernel[] = [];
  afterEach(async () => { for (const kernel of kernels.splice(0)) await kernel.shutdown().catch(() => {}); });

  it('says the same line, under the stack\'s id and with their places at the top level', async () => {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    kernels.push(kernel);
    const warn = vi.spyOn((kernel as any).logger, 'warn');
    await kernel.use(new ObjectQLPlugin());
    const manifest = (id: string) => ({ id, name: id, version: '1.0.0', type: 'app' });
    await kernel.use({
      name: 'test.artifact',
      dependencies: ['com.objectstack.engine.objectql'],
      init: (ctx: PluginContext) => ctx.getService<{ register(m: unknown): Promise<void> }>('manifest').register({
        manifest: manifest('com.acme.suite'),
        views: [{ object: 'crm_deal', list: reads('Deals', 'crm_deal') }, OWN, BY_LISTS],
        packages: [{ manifest: { ...manifest('com.acme.body'), views: [{ object: 'crm_deal', list: reads('Deals', 'crm_deal') }] } }],
      }),
    });
    await kernel.bootstrap();
    const said = warn.mock.calls.map(([message]) => String(message)).filter((message) => message.includes('view containers'));
    expect(said).toHaveLength(1);
    for (const named of ['com.acme.suite', "'crm_lead'", 'views[1] and views[2]']) expect(said[0]).toContain(named);
  });
});
