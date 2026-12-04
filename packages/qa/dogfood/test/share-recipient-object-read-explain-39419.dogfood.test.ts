// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#39419 · ruling 7406165681, option A] The ruled first step, measured on a
// real boot before any console code: can the served access-explain door tell
// an administrator that a share's recipient cannot open the shared kind of
// record at all, and does that answer change once a permission set granting
// read is assigned?
//
// ## The composition
//
// `bootStack` with the real `SecurityPlugin`, sharing, `ObjectQL`, SQL driver,
// REST and auth layers. One `private` object (a share is the only way another
// member reaches a row). The administrator is the seeded one (`signIn()`),
// holding the default administrator grant and nothing this file adds.
//
//   - The recipient holds only the fallback set, which names the object not
//     at all: no read on it.
//   - The administrator shares records with the recipient two ways: a
//     sharing rule naming the recipient as a user (the card's case), and a
//     manual share on one record.
//   - Then a permission set granting read on the object is assigned to the
//     recipient, and every question is asked again.
//
// ## What is asserted
//
//   ⭐ the scene: the rule and the manual share each wrote `sys_record_share`
//      rows naming the recipient, and the recipient's own read is refused;
//   ⭐ the administrator, asking about ANOTHER user, is answered (not refused);
//   ⭐ object-level: `allowed: false`, the `object_crud` layer `denies`;
//   ⭐ record-level, for a record the recipient holds a share on: the singular
//      and the batch forms answer `visible: false`, `decidedBy: 'object_crud'`;
//   ⭐ after the granting set: `allowed: true`, `object_crud` `grants`, the
//      shared record `visible: true` decided by another layer, and the
//      recipient's own read now succeeds.
//
// The readings the thread asked for (the answers verbatim, the batch cost for
// 100 and 200 ids, what a share row carries, what a position rule stores) are
// printed under the `[39419-reading]` prefix; only the decisions above are
// asserted.

import { describe, it, expect } from 'vitest';
import { performance } from 'node:perf_hooks';
import { bootStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, type PermissionSet } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const OBJECT = 'srx_repair_order';
const SYS = { context: { isSystem: true } } as const;
const RECIPIENT = 'srx-recipient@verify.test';
const POSITION = 'srx_manager';

const repairOrder = ObjectSchema.create({
  name: OBJECT,
  label: 'Repair Order',
  pluralLabel: 'Repair Orders',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    region: Field.select(['north', 'south'], { label: 'Region' }),
  },
});

const stackConfig = defineStack({
  manifest: {
    id: 'com.dogfood.share-recipient-object-read-explain',
    namespace: 'srx',
    version: '0.0.0',
    type: 'app',
    name: 'Share Recipient Without Object Read Fixture',
    description: 'One private object shared with a member whose sets grant no read on it.',
  },
  objects: [repairOrder],
});

/** Every member's fallback: names the object not at all. */
const noObjectSet: PermissionSet = PermissionSetSchema.parse({
  name: 'srx_no_object',
  label: 'Share recipient fixture — no grant on the repair order',
  objects: {},
});
/** The remedy: read on the object, nothing more. */
const readSet: PermissionSet = PermissionSetSchema.parse({
  name: 'srx_read_repair_order',
  label: 'Share recipient fixture — read repair orders',
  objects: {
    [OBJECT]: { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false },
  },
});

const reading = (label: string, value: unknown) =>
  // eslint-disable-next-line no-console
  console.log(`[39419-reading] ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);

describe('[#39419] the explain door answers an administrator about a share recipient without object read', () => {
  it(
    'denies at object_crud for the recipient, by object and by shared record, and grants once a read set is assigned',
    async () => {
      const stack = await bootStack(stackConfig as unknown as Parameters<typeof bootStack>[0], {
        security: new SecurityPlugin({
          defaultPermissionSets: [...securityDefaultPermissionSets, noObjectSet, readSet],
          fallbackPermissionSet: noObjectSet.name,
        }),
      });
      try {
        const ql: any = await stack.kernel.getServiceAsync('objectql');
        const admin = await stack.signIn();
        const recipient = await stack.signUp(RECIPIENT);
        const recipientId = String((await ql.findOne('sys_user', { where: { email: RECIPIENT }, ...SYS }))?.id ?? '');
        expect(recipientId, 'the recipient exists').toBeTruthy();
        const org = (await ql.findOne('sys_member', { where: { user_id: recipientId }, ...SYS }))?.organization_id;
        reading('recipient organization', org ?? null);

        const explain = async (body: Record<string, unknown>) => {
          const t0 = performance.now();
          const res = await stack.apiAs(admin, 'POST', '/security/explain', body);
          const text = await res.text();
          const ms = Math.round(performance.now() - t0);
          let json: any = null;
          try { json = JSON.parse(text); } catch { /* the status still reports */ }
          return { status: res.status, text, decision: json?.data ?? json, ms };
        };
        const crud = (decision: any) => (decision?.layers ?? []).find((l: any) => l.layer === 'object_crud');
        const readStatus = async (token: string, id: string) =>
          (await stack.apiAs(token, 'GET', `/data/${OBJECT}/${encodeURIComponent(id)}`)).status;

        // ── The scene ────────────────────────────────────────────────────
        const created: string[] = [];
        for (const [name, region] of [['north one', 'north'], ['north two', 'north'], ['south one', 'south']] as const) {
          const res = await stack.apiAs(admin, 'POST', `/data/${OBJECT}`, { name, region });
          expect(res.status, await res.clone().text()).toBe(201);
          const body = (await res.json()) as { id?: string; record?: { id?: string } };
          created.push(String(body.id ?? body.record?.id ?? ''));
        }
        const [north1, north2, south1] = created;

        // The card's case: a rule naming the recipient as a user.
        const rule = await stack.apiAs(admin, 'POST', '/sharing/rules', {
          name: 'srx_north_to_manager',
          label: 'North orders to the manager',
          object: OBJECT,
          recipientType: 'user',
          recipientId,
          criteria: { region: 'north' },
          accessLevel: 'read',
        });
        const ruleText = await rule.text();
        reading('rule save (user recipient)', { status: rule.status, body: ruleText });
        expect(rule.status, ruleText).toBe(201);
        const ruleId = String(JSON.parse(ruleText)?.id ?? JSON.parse(ruleText)?.data?.id ?? '');
        const evaluated = await stack.apiAs(admin, 'POST', `/sharing/rules/${ruleId}/evaluate`, {});
        reading('rule evaluate', { status: evaluated.status, body: await evaluated.text() });

        // A manual share on the south record.
        const manual = await stack.apiAs(admin, 'POST', `/data/${OBJECT}/${south1}/shares`, {
          recipientType: 'user', recipientId, accessLevel: 'read',
        });
        const manualText = await manual.text();
        reading('manual share grant', { status: manual.status, body: manualText });
        expect(manual.status, manualText).toBe(201);

        const shares = await ql.find('sys_record_share', { where: { object_name: OBJECT }, ...SYS });
        reading('sys_record_share rows (system read)', shares);
        const sharedIds = new Set((shares ?? []).filter((s: any) => s.recipient_id === recipientId).map((s: any) => String(s.record_id)));
        expect([...sharedIds].sort(), 'both share paths wrote rows naming the recipient').toEqual([north1, north2, south1].sort());

        // What the share list's REST read hands a row (the cell's inputs).
        const listed = await stack.apiAs(admin, 'GET', '/data/sys_record_share');
        const listedText = await listed.text();
        reading('GET /data/sys_record_share as admin', { status: listed.status, body: listedText });

        // The recipient's own read: refused (the card's report).
        const before = { north1: await readStatus(recipient, north1), south1: await readStatus(recipient, south1) };
        reading('recipient GET by id, before', before);
        expect(before.north1).toBe(403);
        expect(before.south1).toBe(403);

        // ── The door, before ─────────────────────────────────────────────
        const self = await explain({ object: OBJECT, operation: 'read' });
        reading('admin self-explain principal', { status: self.status, principal: self.decision?.principal });

        const objectBefore = await explain({ object: OBJECT, operation: 'read', userId: recipientId });
        reading('object-level, before (verbatim)', objectBefore.text);
        expect(objectBefore.status, `the administrator is admitted: ${objectBefore.text}`).toBe(200);
        expect(objectBefore.decision.allowed).toBe(false);
        expect(crud(objectBefore.decision)?.verdict).toBe('denies');

        const recordBefore = await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordId: north1 });
        reading('record-level north1 (rule share), before (verbatim)', recordBefore.text);
        expect(recordBefore.status, recordBefore.text).toBe(200);
        expect(recordBefore.decision.record).toEqual({ recordId: north1, visible: false, decidedBy: 'object_crud' });

        const batchBefore = await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordIds: [north1, north2, south1] });
        reading('batch [north1, north2, south1], before: records', batchBefore.decision?.records);
        expect(batchBefore.status, batchBefore.text).toBe(200);
        expect(batchBefore.decision.records).toEqual([north1, north2, south1].map((recordId) => ({ recordId, visible: false, decidedBy: 'object_crud' })));

        // ── Cost: one call for a page of ids ─────────────────────────────
        // 197 more rows, inserted under system authority (no owner needed),
        // so a 100-id and a 200-id page are real stored records.
        const filler: string[] = [];
        for (let i = 0; i < 197; i += 1) {
          filler.push(String((await ql.insert(OBJECT, { name: `filler ${i}`, region: 'south' }, SYS)).id));
        }
        const page100 = [north1, north2, south1, ...filler.slice(0, 97)];
        const page200 = [north1, north2, south1, ...filler];
        const cost: Record<string, number | string> = {};
        for (const [label, ids] of [['100', page100], ['200', page200]] as const) {
          for (let run = 0; run < 2; run += 1) {
            const r = await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordIds: ids });
            expect(r.status, r.text).toBe(200);
            expect(r.decision.records).toHaveLength(ids.length);
            cost[`batch ${label} run ${run + 1} ms`] = r.ms;
          }
        }
        const over = await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordIds: [...page200, north1] });
        cost['batch 201 status'] = over.status;
        const singles: number[] = [];
        for (const id of [north1, north2, south1]) singles.push((await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordId: id })).ms);
        cost['singular ms (3 asks)'] = singles.join(',');
        reading('cost', cost);

        // ── Another recipient kind: a position rule ──────────────────────
        await ql.insert('sys_user_position', { user_id: recipientId, position: POSITION, ...(org ? { organization_id: org } : {}) }, SYS);
        const positionRule = await stack.apiAs(admin, 'POST', '/sharing/rules', {
          name: 'srx_south_to_position',
          label: 'South orders to the manager position',
          object: OBJECT,
          recipientType: 'position',
          recipientId: POSITION,
          criteria: { name: 'south one' },
          accessLevel: 'read',
        });
        const positionText = await positionRule.text();
        reading('rule save (position recipient)', { status: positionRule.status, body: positionText });
        if (positionRule.status === 201) {
          const pid = String(JSON.parse(positionText)?.id ?? '');
          const pe = await stack.apiAs(admin, 'POST', `/sharing/rules/${pid}/evaluate`, {});
          reading('position rule evaluate', { status: pe.status, body: await pe.text() });
          const pShares = await ql.find('sys_record_share', { where: { source_id: pid }, ...SYS });
          reading('position rule share rows', pShares);
        }

        // ── The remedy: a permission set granting read ───────────────────
        expect(await catalogPermissionSet(ql, readSet.name), 'the read set is served by the catalog').toBeTruthy();
        await ql.insert('sys_user_permission_set', { user_id: recipientId, permission_set: readSet.name }, SYS);

        const objectAfter = await explain({ object: OBJECT, operation: 'read', userId: recipientId });
        reading('object-level, after (verbatim)', objectAfter.text);
        expect(objectAfter.status, objectAfter.text).toBe(200);
        expect(objectAfter.decision.allowed).toBe(true);
        expect(crud(objectAfter.decision)?.verdict).toBe('grants');

        const recordAfter = await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordId: north1 });
        reading('record-level north1, after (verbatim)', recordAfter.text);
        expect(recordAfter.status, recordAfter.text).toBe(200);
        expect(recordAfter.decision.record?.visible).toBe(true);
        expect(recordAfter.decision.record?.decidedBy).not.toBe('object_crud');

        const batchAfter = await explain({ object: OBJECT, operation: 'read', userId: recipientId, recordIds: [north1, north2, south1, filler[0]] });
        reading('batch [north1, north2, south1, unshared filler], after: records', batchAfter.decision?.records);
        expect(batchAfter.decision.records?.slice(0, 3).map((r: any) => r.visible)).toEqual([true, true, true]);
        expect(batchAfter.decision.records?.[3]?.visible, 'an unshared row stays invisible').toBe(false);
        expect(batchAfter.decision.records?.[3]?.decidedBy).not.toBe('object_crud');

        const after = { north1: await readStatus(recipient, north1), south1: await readStatus(recipient, south1) };
        reading('recipient GET by id, after', after);
        expect(after.north1).toBe(200);
        expect(after.south1).toBe(200);
      } finally {
        await stack.stop();
      }
    },
    240_000,
  );
});
