// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `unboundViewContainer` — what the boot loop logs for a `views:` container
 * that binds to no object, and what the author-time doors say of the same
 * entry. The sentences are read by a person, so what is asserted is what they
 * NAME: the entry, its views, the objects and the key to write.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectQL } from './engine';
import { unboundViewContainer } from './view-container-unbound';

const reads = (object?: string) => ({
  type: 'grid',
  columns: [{ field: 'name' }],
  ...(object === undefined ? {} : { data: { provider: 'object', object } }),
});

describe('unboundViewContainer', () => {
  it('names each view and each object of a container whose entries differ', () => {
    const found = unboundViewContainer({ listViews: { leads: reads('crm_lead'), deals: reads('crm_deal') } });
    for (const name of ['listViews.leads', 'listViews.deals', "'crm_lead'", "'crm_deal'"]) expect(found?.message).toContain(name);
    expect(found?.hint).toContain('one container per object');
  });

  it('names the entry that reads no object, and writes the fix with the object the others read', () => {
    const found = unboundViewContainer({ listViews: { leads: reads('crm_lead'), silent: reads() } });
    expect(found?.message).toContain('`silent` names no object');
    expect(found?.hint).toContain("object: 'crm_lead'");
  });

  it('asks for `object` when no view names one', () => {
    const found = unboundViewContainer({ list: reads(), listViews: { a: reads() } });
    expect(found?.message).toContain('`list`, `listViews.a`');
    expect(found?.hint).toContain('`object`');
  });

  it('is silent for a container that binds, and for an entry that holds no view', () => {
    expect(unboundViewContainer({ listViews: { leads: reads('crm_lead') } })).toBeUndefined();
    expect(unboundViewContainer({ object: 'crm_lead', listViews: { a: reads() } })).toBeUndefined();
    expect(unboundViewContainer({ name: 'crm_lead.a', viewKind: 'list', config: reads() })).toBeUndefined();
    expect(unboundViewContainer({})).toBeUndefined();
    expect(unboundViewContainer({ listViews: {} })).toBeUndefined();
  });

  it('names `list` when its empty object name is what leaves agreeing entries unbound', () => {
    const found = unboundViewContainer({ list: reads(''), listViews: { leads: reads('crm_lead') } });
    expect(found?.message).toContain('`list` names no object');
    expect(found?.hint).toContain("object: 'crm_lead'");
  });
});

describe('the boot loop on the same documents', () => {
  function boot(views: unknown[]) {
    const ql = new ObjectQL();
    const warn = vi.spyOn((ql as any).logger, 'warn');
    ql.registerApp({ id: 'com.acme.crm', name: 'crm', views } as any);
    return {
      names: ql.registry.listItems<{ name: string }>('view').map((view) => view.name).sort(),
      warnings: warn.mock.calls.map(([message]) => String(message)),
    };
  }

  it('registers a container bound through its `listViews`, and every view in it', () => {
    const { names, warnings } = boot([{ listViews: { waiting: reads('crm_lead'), mine: reads('crm_lead') } }]);
    expect(names).toEqual(['crm_lead', 'crm_lead.mine', 'crm_lead.waiting']);
    expect(warnings.filter((message) => message.includes('view'))).toEqual([]);
  });

  it('skips one that binds to nothing and logs which entry, in the shared words', () => {
    const container = { listViews: { leads: reads('crm_lead'), deals: reads('crm_deal') } };
    const { names, warnings } = boot([{ object: 'crm_lead', list: reads() }, container]);
    expect(names).toEqual(['crm_lead', 'crm_lead.default']);
    const said = warnings.filter((message) => message.includes('views[1]'));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(unboundViewContainer(container)!.message);
    expect(said[0]).toContain(unboundViewContainer(container)!.hint);
  });
});
