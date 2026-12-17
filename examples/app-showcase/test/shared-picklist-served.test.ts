// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The showcase's shared picklist is SERVED, not just declared.
 *
 * `showcase_lead_source` (src/data/picklists/lead-source.picklist.ts) is one
 * option list that `showcase_account.lead_source` and
 * `showcase_contact.lead_source` reference by name, and one
 * `picklistExtensions` entry appends `trade_show` to it. Neither field authors
 * `options`; what a client reads is what the runtime resolves at registration.
 *
 * THE HARNESS registers the showcase's real stack (`objectstack.config.ts`)
 * through the `manifest` service of a real kernel running ObjectQL — the door
 * `AppPlugin` registers an app through on boot — and reads the two objects back
 * from the registry the object read exits serve from. A write is judged
 * against the same served field, so the last case writes the extension's value
 * and an unlisted one through the data engine.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import stack from '../objectstack.config.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { LeadSourcePicklist, EventsLeadSourceExtension } from '../src/data/picklists/lead-source.picklist.js';

const SYS = { context: { isSystem: true, positions: [], permissions: [] } as any };
const values = (field: any): unknown[] => (field?.options ?? []).map((o: any) => o.value);

const OWN = LeadSourcePicklist.options.map((o) => o.value);
const ADDED = EventsLeadSourceExtension.options.map((o) => o.value);

describe('showcase shared picklist — served with the extension merged', () => {
  let kernel: ObjectKernel;
  let driver: any;
  let objectql: any;

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } } as any);
    await kernel.use(new ObjectQLPlugin());
    await kernel.bootstrap();
    objectql = kernel.getService('objectql');
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    objectql.registerDriver(driver, true);
    kernel.getService<{ register(m: unknown): void }>('manifest').register({ ...(stack as any).manifest, ...stack });
  });

  afterAll(async () => {
    await driver?.disconnect?.();
    await kernel?.shutdown?.();
  });

  it('the stack declares the list, its extension, and two bound fields with no options of their own', () => {
    expect(((stack as any).picklists as any[]).map((p) => p.name)).toContain(LeadSourcePicklist.name);
    expect(((stack as any).picklistExtensions as any[]).map((e) => e.extend)).toContain(EventsLeadSourceExtension.extend);
    // The extension adds a value the list does not already carry — the merge is visible.
    for (const v of ADDED) expect(OWN).not.toContain(v);
    const objects = (stack as any).objects as any[];
    for (const name of ['showcase_account', 'showcase_contact']) {
      const field = objects.find((o) => o.name === name)?.fields?.lead_source;
      expect(field?.picklist, name).toBe('showcase_lead_source');
      expect(field?.options, name).toBeUndefined();
    }
  });

  it.each(['showcase_account', 'showcase_contact'])(
    '%s.lead_source is served with the list\'s options followed by the extension\'s',
    (objectName) => {
      const field: any = objectql.registry.getObject(objectName)?.fields?.lead_source;
      expect(field?.picklist).toBe('showcase_lead_source');
      expect(values(field)).toEqual([...OWN, ...ADDED]);
    },
  );

  it('a write accepts the merged value and refuses one the list does not carry', async () => {
    await installDefaultOrganization(objectql);
    const org = { organization_id: DEFAULT_ORGANIZATION_ID };
    const created = await objectql.insert(
      'showcase_contact',
      { name: 'Expo Visitor', email: 'expo@example.com', lead_source: 'trade_show', ...org },
      SYS,
    );
    const row = Array.isArray(created) ? created[0] : created;
    expect(row?.lead_source).toBe('trade_show');

    const err = await objectql
      .insert('showcase_contact', { name: 'Cold Caller', email: 'cold@example.com', lead_source: 'cold_call', ...org }, SYS)
      .then(() => undefined, (e: unknown) => e);
    expect(err, 'a value outside the resolved list is refused').toBeDefined();
    // The engine-level envelope: the record validator's code, naming the field
    // (the REST layer maps this code to its HTTP status).
    expect((err as any).code).toBe('VALIDATION_FAILED');
    expect(((err as any).fields as any[]).map((f) => f.field)).toContain('lead_source');
  });
});
