import { describe, expect, it } from 'vitest';
// What the modules under test load on demand, loaded at collection rather than inside a clocked test.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { mergeViewsIntoObjects } from '../providers/MetadataProvider';
import { buildViewTabs } from './objectViewTabs';
import { listOpensOnView } from './objectViewViewCrud';
import { defaultListViewId } from '../utils/viewIdentity';

/**
 * objectstack#46897 — an object that declares no list keeps the generated
 * "All records" when another package adds one, and opens on it.
 */
const EMAIL = { name: 'sys_email', fields: {}, _packageId: 'com.objectstack.service.email' };
const list = (key: string, packageId?: string, extra: Record<string, unknown> = {}) => ({
  name: `sys_email.${key}`, object: 'sys_email', viewKind: 'list', label: key,
  config: { type: 'grid', columns: ['subject'] }, ...(packageId ? { _packageId: packageId } : {}), ...extra,
});
const APP = 'com.example.crm';

function tabsOf(object: Record<string, any>, views: any[], savedViews: any[] = []) {
  const [objectDef] = mergeViewsIntoObjects([object], views);
  const tabs = buildViewTabs({
    definedViews: objectDef.listViews ?? {},
    primary: objectDef.list,
    primaryId: defaultListViewId(objectDef.name, objectDef.list),
    savedViews,
    viewOverrides: {},
    fallbackTab: () => ({ id: 'all', label: 'All Records', type: 'grid' }),
    onlyAddedListsOf: objectDef._onlyAddedLists ? objectDef.name : undefined,
  });
  return { ids: tabs.map((tab) => tab.id), opens: listOpensOnView({ objectDef, savedViews, views: tabs }).id, tabs };
}

describe('an object that declares no list (objectstack#46897)', () => {
  it('opens on the generated list; a list another package adds comes after it', () => {
    const { ids, opens } = tabsOf(EMAIL, [list('failed', APP), list('bounced', APP)]);
    expect(ids).toEqual(['all', 'sys_email.failed', 'sys_email.bounced']);
    expect(opens).toBe('all');
  });

  it('an app container served unexpanded adds its lists the same way', () => {
    const container = { name: 'sys_email', _packageId: APP, listViews: { failed: { type: 'grid', data: { provider: 'object', object: 'sys_email' }, columns: ['subject'] } } };
    const [merged] = mergeViewsIntoObjects([EMAIL], [container]);
    expect(merged._onlyAddedLists).toBe(true);
  });

  it('a list marked as the default opens first, and the generated list stays right after it', () => {
    const { ids, opens } = tabsOf(EMAIL, [list('failed', APP), list('inbox', APP, { isDefault: true })]);
    expect(ids).toEqual(['sys_email.inbox', 'all', 'sys_email.failed']);
    expect(opens).toBe('sys_email.inbox');
  });

  it('a list saved in the environment comes after it, and is drawn once', () => {
    const saved = list('mine_shared');
    const { ids, opens } = tabsOf(EMAIL, [saved], [saved]);
    expect(ids).toEqual(['all', 'sys_email.mine_shared']);
    expect(opens).toBe('all');
  });

  it('a list an administrator made the default opens first', () => {
    const saved = list('mine_shared', undefined, { isDefault: true });
    const { ids, opens } = tabsOf(EMAIL, [list('failed', APP), saved], [saved]);
    expect(ids).toEqual(['sys_email.mine_shared', 'all', 'sys_email.failed']);
    expect(opens).toBe('sys_email.mine_shared');
  });

  it('the generated list, once kept as a shared view, takes its own place and no second one is drawn', () => {
    const kept = list('all');
    for (const views of [[list('failed', APP), kept], [list('failed', APP)]]) {
      const { ids, opens, tabs } = tabsOf(EMAIL, views, [kept]);
      expect(ids).toEqual(['sys_email.all', 'sys_email.failed']);
      expect(opens).toBe('sys_email.all');
      expect(tabs[0].label).toBe('all');
    }
  });

  it('stays alone when nothing is added', () => {
    expect(tabsOf(EMAIL, []).ids).toEqual(['all']);
  });
});

describe('an object with a list of its own is as before (objectstack#46897)', () => {
  it('its own inline lists', () => {
    const own = { ...EMAIL, listViews: { sent: { type: 'grid', label: 'Sent' } } };
    expect(tabsOf(own, [list('failed', APP)])).toMatchObject({ ids: ['sent', 'sys_email.failed'], opens: 'sent' });
  });

  it('a list its own package ships', () => {
    const { ids } = tabsOf(EMAIL, [list('sent', EMAIL._packageId), list('failed', APP)]);
    expect(ids).toEqual(['sys_email.sent', 'sys_email.failed']);
  });

  it('an object no package owns, and a list no package owns', () => {
    for (const marks of [{}, { _packageId: 'sys_metadata' }]) {
      expect(tabsOf({ name: 'sys_email', fields: {}, ...marks }, [list('sent')]).ids).toEqual(['sys_email.sent']);
    }
  });
});
