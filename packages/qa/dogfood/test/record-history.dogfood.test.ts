// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48394] `GET /data/:object/:id/history` on a real boot: the real
// SecurityPlugin, ObjectQL, SQL driver, REST and auth layers plus AuditPlugin,
// whose mirror writes every row read here. The rows are then dated 40 days back
// and the record's activity rows removed, as retention leaves them.
//
// Pinned: who is answered (a reader of the record, and nobody who may not read
// it, through a share while it lasts, by an API key as its owner), that nobody
// gains a right to `sys_audit_log`, that no row about another record is
// answered, and that a field the reader is not served is in no entry. The
// read's own rules, row by row, are plugin-audit's
// `record-history.integration.test.ts`; the door's are rest's
// `record-history-routes.test.ts`.
//
// `@objectstack/plugin-audit` resolves through its BUILT output here, so a
// verdict on a change to it is a verdict on its last build.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { AuditPlugin } from '@objectstack/plugin-audit';
import { defineStack } from '@objectstack/spec';
import { RecordHistoryResponseSchema, type RecordHistoryResponse } from '@objectstack/spec/api';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { catalogPermissionSet } from './catalog-permission-set.js';

const DEAL = 'rhd_deal';
const UNTRACKED = 'rhd_untracked';
const NO_FEED = 'rhd_no_feed';
const SYS = { context: { isSystem: true } } as const;
const DAYS_40 = new Date(Date.now() - 40 * 86_400_000).toISOString();

const fields = () => ({
  name: Field.text({ label: 'Name', required: true }),
  status: Field.text({ label: 'Status' }),
  margin: Field.text({ label: 'Margin' }),
});
const object = (name: string, enable: object) =>
  ObjectSchema.create({ name, label: name, pluralLabel: name, sharingModel: 'private', enable, fields: fields() } as never);

const stackDef = defineStack({
  manifest: { id: 'com.dogfood.record-history', namespace: 'rhd', version: '0.0.0', type: 'app', name: 'Record History Fixture', description: 'Private objects with and without trackHistory.' },
  objects: [object(DEAL, { trackHistory: true }), object(UNTRACKED, {}), object(NO_FEED, { trackHistory: true, activities: false })],
});

const all = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const grants = { [DEAL]: all, [UNTRACKED]: all, [NO_FEED]: all };
const workSet = PermissionSetSchema.parse({ name: 'rhd_work', label: 'Work', objects: grants });
const withholdSet = PermissionSetSchema.parse({
  name: 'rhd_withhold', label: 'Withhold', objects: grants,
  fields: { [`${DEAL}.margin`]: { readable: false, editable: false } },
});
/** The platform's sets with the member's activity read taken away, as a deployment may. */
const setsWithoutActivity = securityDefaultPermissionSets.map((set: any) =>
  set.name === 'member_default'
    ? { ...set, objects: Object.fromEntries(Object.entries(set.objects ?? {}).filter(([name]) => name !== 'sys_activity')) }
    : set);

describe('[#48394] the record history door', () => {
  for (const withActivity of [true, false]) {
    describe(withActivity ? 'on the platform default sets' : 'for members who may not read the activity stream', () => {
      let stack: VerifyStack;
      let ql: any;
      const token: Record<string, string> = {};
      const user: Record<string, string> = {};

      const call = async (who: string, method: string, path: string, body?: unknown) => {
        const res = await stack.apiAs(token[who], method, path, body);
        return { status: res.status, body: (await res.json().catch(() => undefined)) as any };
      };
      const history = (who: string, id: string, qs = '', objectName = DEAL) => call(who, 'GET', `/data/${objectName}/${id}/history${qs}`);
      const served = async (who: string, id: string, objectName = DEAL): Promise<RecordHistoryResponse> => {
        const answer = await history(who, id, '', objectName);
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        return RecordHistoryResponseSchema.parse(answer.body.data) as RecordHistoryResponse;
      };
      const create = async (objectName = DEAL) => {
        const made = await call('owner', 'POST', `/data/${objectName}`, { name: 'First', status: 'open', margin: 'MARGINONE' });
        expect(made.status).toBe(201);
        const id = String(made.body.id ?? made.body.record?.id);
        expect((await call('owner', 'PATCH', `/data/${objectName}/${id}`, { status: 'won', margin: 'MARGINTWO' })).status).toBe(200);
        return id;
      };
      /** Date the record and its ledger rows 40 days back, and take its activity rows away. */
      const age = async (id: string, objectName = DEAL) => {
        const ledger = ql.getDriverForObject('sys_audit_log');
        for (const row of await ql.find('sys_audit_log', { where: { record_id: id }, ...SYS })) {
          await ledger.update('sys_audit_log', row.id, { created_at: DAYS_40 });
        }
        await ql.getDriverForObject(objectName).update(objectName, id, { created_at: DAYS_40 });
        const activity = ql.getDriverForObject('sys_activity');
        for (const row of await ql.find('sys_activity', { where: { record_id: id }, ...SYS })) await activity.delete('sys_activity', row.id);
      };

      beforeAll(async () => {
        stack = await bootStack(stackDef as never, {
          security: new SecurityPlugin({
            defaultPermissionSets: [...(withActivity ? securityDefaultPermissionSets : setsWithoutActivity), workSet, withholdSet],
          }),
          extraPlugins: [new AuditPlugin()],
        });
        ql = await stack.kernel.getServiceAsync('objectql');
        for (const [who, sets] of Object.entries({ owner: [workSet.name], reader: [withholdSet.name] })) {
          const email = `rhd-${who}@verify.test`;
          token[who] = await stack.signUp(email);
          user[who] = String((await ql.findOne('sys_user', { where: { email }, ...SYS })).id);
          for (const name of sets) {
            expect(await catalogPermissionSet(ql, name)).toBeTruthy();
            await ql.insert('sys_user_permission_set', { user_id: user[who], permission_set: name }, SYS);
          }
        }
      }, 180_000);
      afterAll(async () => {
        await stack?.stop();
      });

      if (!withActivity) {
        it('is refused, although the record itself is answered', async () => {
          const id = await create();
          expect((await call('owner', 'GET', `/data/${DEAL}/${id}`)).status).toBe(200);
          expect((await call('owner', 'GET', '/data/sys_activity')).status).toBe(403);
          const answer = await history('owner', id);
          expect(answer.status).toBe(403);
          expect(answer.body.error.code).toBe('PERMISSION_DENIED');
        });
        return;
      }

      it('answers a change older than the activity stream keeps: old and new value, who and when', async () => {
        const id = await create();
        await age(id);
        const filter = encodeURIComponent(JSON.stringify({ object_name: DEAL, record_id: id }));
        const stream = await call('owner', 'GET', `/data/sys_activity?$filter=${filter}`);
        expect([stream.status, stream.body.records]).toEqual([200, []]);
        const { entries, nextCursor, complete } = await served('owner', id);
        expect(entries.map((e) => e.action).sort()).toEqual(['create', 'update']);
        const update = entries.find((e) => e.action === 'update')!;
        expect(update.changes).toContainEqual({ field: 'status', from: 'open', to: 'won' });
        expect(update.changes).toContainEqual({ field: 'margin', from: 'MARGINONE', to: 'MARGINTWO' });
        expect(update.at).toBe(DAYS_40);
        expect(update.actor.id).toBe(user.owner);
        expect(update.actor.name).toBeTruthy();
        expect([nextCursor, complete]).toEqual([null, true]);
      });

      it('gives nobody a right to the ledger', async () => {
        const id = await create();
        expect((await history('owner', id)).status).toBe(200);
        expect((await call('owner', 'GET', '/data/sys_audit_log')).status).toBe(403);
        expect((await call('owner', 'GET', `/data/sys_audit_log?$filter=${encodeURIComponent(JSON.stringify({ record_id: id }))}`)).status).toBe(403);
      });

      it("answers who may not read the record as the record read does, and follows a share while it lasts", async () => {
        const id = await create();
        const read = () => call('reader', 'GET', `/data/${DEAL}/${id}`);
        const hidden = await history('reader', id);
        expect([hidden.status, hidden.body]).toEqual([404, (await read()).body]);
        const share = await call('owner', 'POST', `/data/${DEAL}/${id}/shares`, { recipientType: 'user', recipientId: user.reader, accessLevel: 'read' });
        expect(share.status, JSON.stringify(share.body)).toBeLessThan(300);
        const shared = await served('reader', id);
        // The withheld field is in no entry, before or after; the other one is.
        expect(JSON.stringify(shared)).not.toMatch(/margin|MARGIN/i);
        expect(shared.entries.find((e) => e.action === 'update')!.changes).toEqual([{ field: 'status', from: 'open', to: 'won' }]);
        const shareId = share.body?.data?.id ?? share.body?.id;
        expect((await call('owner', 'DELETE', `/data/${DEAL}/${id}/shares/${shareId}`)).status).toBeLessThan(300);
        expect((await history('reader', id)).status).toBe(404);
      });

      it('answers no row about another record, and takes no parameter that could name one', async () => {
        const id = await create();
        const other = await create();
        await call('owner', 'PATCH', `/data/${DEAL}/${other}`, { status: 'OTHERRECORD' });
        expect(JSON.stringify(await served('owner', other))).toContain('OTHERRECORD');
        expect(JSON.stringify(await served('owner', id))).not.toContain('OTHERRECORD');
        for (const qs of [`?record_id=${other}`, '?object_name=sys_user', '?$filter=%7B%7D']) expect((await history('owner', id, qs)).status).toBe(400);
      });

      it('answers a deleted record as a missing one', async () => {
        const id = await create();
        expect((await call('owner', 'DELETE', `/data/${DEAL}/${id}`)).status).toBe(200);
        expect((await history('owner', id)).status).toBe(404);
      });

      it("is offered by trackHistory alone: not without it, not by the platform's own objects, and with the feed off", async () => {
        expect((await history('owner', await create(UNTRACKED), '', UNTRACKED)).status).toBe(405);
        expect((await call('owner', 'GET', `/data/sys_user/${user.owner}`)).status).toBe(200);
        expect((await history('owner', user.owner, '', 'sys_user')).status).toBe(405);
        expect((await served('owner', await create(NO_FEED), NO_FEED)).entries).toHaveLength(2);
      });

      it('answers an API key as its owner, and an anonymous caller not at all', async () => {
        const id = await create();
        const minted = await call('reader', 'POST', '/keys', { name: 'rhd' });
        expect(minted.status).toBe(201);
        const key = minted.body?.data?.key ?? minted.body?.key;
        const byKey = (path: string) => stack.api(path, { headers: { 'x-api-key': key } } as never);
        expect((await byKey(`/data/${DEAL}/${id}/history`)).status).toBe(404);
        const own = await call('reader', 'POST', `/data/${DEAL}`, { name: 'Mine' });
        expect((await byKey(`/data/${DEAL}/${own.body.id ?? own.body.record.id}/history`)).status).toBe(200);
        expect((await stack.api(`/data/${DEAL}/${id}/history`)).status).toBe(401);
      });
    });
  }
});
