/**
 * objectstack#28472 — the ENVELOPE's `cascadeDeleteObjects` survives the unwrap.
 *
 * `GET /api/v1/meta/object/:name` serves the objects a delete of this object
 * also deletes BESIDE `item`. The adapter's unwrap returns `item` alone, so it
 * re-attaches the list under a symbol first, the seam `sortability` and
 * `disabledActions` cross the same way. Absent stays absent: it means no
 * engine answered, never that nothing cascades.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readCascadeDeleteObjects, readClearedReferences } from '@object-ui/core';
import { ObjectStackAdapter } from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

const LEAD = { name: 'crm_lead', fields: { name: { type: 'text' } } };

function adapterOver(body: unknown) {
  // A fresh object per response, as a real `res.json()` parses.
  const fresh = () => JSON.parse(JSON.stringify(body));
  const fetchImpl = vi.fn(async (url: any) => {
    const u = String(url);
    if (u.includes('/api/v1/discovery')) {
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { version: 'v1', routes: {} } }) } as any;
    }
    if (u.includes('/api/v1/meta/object/')) {
      return { ok: true, status: 200, statusText: 'OK', json: async () => fresh() } as any;
    }
    return { ok: true, status: 200, statusText: 'OK', json: async () => ({}) } as any;
  });
  return new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
}

describe('getObjectSchema carries the envelope cascadeDeleteObjects (objectstack#28472)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  it('carries the served list onto the schema, off its enumerable keys', async () => {
    const schema: any = await adapterOver({
      success: true,
      data: { type: 'object', name: 'crm_lead', item: LEAD, cascadeDeleteObjects: ['crm_campaign_member'] },
    }).getObjectSchema('crm_lead');
    expect(schema.name).toBe('crm_lead');
    expect(readCascadeDeleteObjects(schema)).toEqual(['crm_campaign_member']);
    // Never a document property: a schema written back carries no such key.
    expect(Object.keys(schema)).not.toContain('cascadeDeleteObjects');
    expect(JSON.stringify(schema)).not.toContain('crm_campaign_member');
  });

  it('carries an empty list as empty: nothing cascades', async () => {
    const schema: any = await adapterOver({
      success: true,
      data: { type: 'object', name: 'crm_lead', item: LEAD, cascadeDeleteObjects: [] },
    }).getObjectSchema('crm_lead');
    expect(readCascadeDeleteObjects(schema)).toEqual([]);
  });

  it('carries `clearedReferences` beside it the same way (objectstack#47369)', async () => {
    const served = [{ object: 'crm_task', field: 'lead' }];
    const envelope = { type: 'object', name: 'crm_lead', item: LEAD, cascadeDeleteObjects: [] };
    const schema: any = await adapterOver({ success: true, data: { ...envelope, clearedReferences: served } }).getObjectSchema('crm_lead');
    expect(readClearedReferences(schema)).toEqual(served);
    expect(JSON.stringify(schema)).not.toContain('crm_task');
    clearSharedDiscoveryCache();
    const without = await adapterOver({ success: true, data: envelope }).getObjectSchema('crm_lead');
    expect(readClearedReferences(without)).toBeUndefined();
  });

  /**
   * The list is filtered for the person who asked, so the next person signed in
   * to the same tab must not be answered from it. A switch of session drops the
   * adapter's cache whole (`clearCache()`, which `MetadataProvider` calls), and
   * the list rides on the cached definition, so it goes with it.
   */
  it('a session switch asks again, and the next person gets their own list (objectstack#47369)', async () => {
    const task = { object: 'crm_task', field: 'lead' };
    const secret = { object: 'crm_deal', field: 'secret_backer' };
    const body = { success: true, data: { type: 'object', name: 'crm_lead', item: LEAD, clearedReferences: [task, secret] } };
    const adapter = adapterOver(body);
    expect(readClearedReferences(await adapter.getObjectSchema('crm_lead'))).toEqual([task, secret]);
    body.data.clearedReferences = [task];
    // Control: without the switch the cached definition still answers.
    expect(readClearedReferences(await adapter.getObjectSchema('crm_lead'))).toEqual([task, secret]);
    adapter.clearCache();
    expect(readClearedReferences(await adapter.getObjectSchema('crm_lead'))).toEqual([task]);
    expect(JSON.stringify(readClearedReferences(adapter.peekObjectSchema('crm_lead')))).not.toContain('secret_backer');
  });

  it('carries nothing when the envelope has no `cascadeDeleteObjects`', async () => {
    const schema: any = await adapterOver({
      success: true,
      data: { type: 'object', name: 'crm_lead', item: LEAD },
    }).getObjectSchema('crm_lead');
    expect(readCascadeDeleteObjects(schema)).toBeUndefined();
  });
});
