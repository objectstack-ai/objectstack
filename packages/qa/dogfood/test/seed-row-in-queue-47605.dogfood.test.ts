// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A seeded row that an assignment rule parks in a queue waits there to be
// claimed: the seed-ownership claim does not hand it to the administrator.
//
// A record sits in a queue when its `queue` is set and its `owner_id` is empty
// (ADR-0142 D3). The claim used to read only the empty owner, so the parked
// row went to the first administrator, and a row a person released back to its
// queue went to the administrator again at the next start.
//
//  1. One organization, the boot seed, over a database file: the parked row
//     keeps no owner once an administrator exists, a release back to the queue
//     holds over a restart, and a claim holds too. The seeded row in no queue
//     is still handed over.
//  2. Walled organizations, the per-organization replay: the same answer from
//     the organizations plugin's own claim.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field, defineSeed } from '@objectstack/spec/data';
import { defineQueue } from '@objectstack/spec/security';
import { defineAssignmentRule } from '@objectstack/spec/automation';

const OBJECT = 'srq_ticket';
const QUEUE = 'srq_intake';
const SYS = { isSystem: true } as const;

const Ticket = ObjectSchema.create({
  name: OBJECT,
  label: 'Ticket',
  pluralLabel: 'Tickets',
  sharingModel: 'private',
  fields: {
    name: Field.text({ label: 'Name', required: true }),
    routed: Field.boolean({ label: 'Routed' }),
  },
});

const fixture = defineStack({
  manifest: {
    id: 'com.dogfood.seed-row-in-queue',
    namespace: 'srq',
    version: '0.0.0',
    type: 'app',
    name: 'Seed Row In Queue Fixture',
    description: 'One seeded ticket is routed to a queue, one is not.',
  },
  objects: [Ticket],
  queues: [defineQueue({ name: QUEUE, label: 'Intake', members: [] })],
  assignmentRules: [
    defineAssignmentRule({
      name: 'srq_route',
      object: OBJECT,
      entries: [{ name: 'routed', criteria: 'record.routed == true', assignTo: { type: 'queue', value: QUEUE } }],
    }),
  ],
  data: [
    defineSeed(Ticket, {
      externalId: 'name',
      records: [{ name: 'waits', routed: true }, { name: 'plain', routed: false }],
    }),
  ],
}) as unknown as Parameters<typeof bootStack>[0];

type Row = { id: string; name: string; owner_id: string | null; queue: string | null };

async function tickets(stack: VerifyStack): Promise<{ waits: Row; plain: Row }> {
  const ql = await stack.kernel.getServiceAsync<any>('objectql');
  const rows = (await ql.find(OBJECT, { where: {} }, { context: SYS })) as Row[];
  expect(rows.map((r) => r.name).sort()).toEqual(['plain', 'waits']);
  return { waits: rows.find((r) => r.name === 'waits')!, plain: rows.find((r) => r.name === 'plain')! };
}

describe('a seeded row in a queue is not handed to the administrator', () => {
  it('one organization: it waits at the first start, and a release holds over a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dogfood-srq-'));
    const databaseFile = join(dir, 'app.db');
    let stack: VerifyStack | undefined;
    try {
      stack = await bootStack(fixture, { databaseFile });
      let token = await stack.signIn();

      const first = await tickets(stack);
      expect(first.waits).toMatchObject({ owner_id: null, queue: QUEUE });
      const admin = first.plain.owner_id;
      expect(admin, 'the seeded row in no queue is still handed over').toBeTruthy();

      // Claim, then release, over the data door a person uses.
      const claimed = await stack.apiAs(token, 'PATCH', `/data/${OBJECT}/${first.waits.id}`, { owner_id: admin });
      expect(claimed.status, await claimed.clone().text()).toBe(200);
      await stack.stop();
      stack = await bootStack(fixture, { databaseFile });
      token = await stack.signIn();
      expect((await tickets(stack)).waits).toMatchObject({ owner_id: admin, queue: QUEUE });

      const released = await stack.apiAs(token, 'PATCH', `/data/${OBJECT}/${first.waits.id}`, { owner_id: null });
      expect(released.status, await released.clone().text()).toBe(200);
      await stack.stop();
      stack = await bootStack(fixture, { databaseFile });
      await stack.signIn();

      const last = await tickets(stack);
      expect(last.waits, 'the release holds over the restart').toMatchObject({ owner_id: null, queue: QUEUE });
      expect(last.plain.owner_id).toBe(admin);
    } finally {
      await stack?.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  it('walled organizations: the organization owner gets the other row, not the waiting one', async () => {
    // A walled deployment must declare who a new user joins, or it is refused.
    const policy = process.env.OS_AUTH_MEMBERSHIP_POLICY;
    process.env.OS_AUTH_MEMBERSHIP_POLICY = 'invite-only';
    let stack: VerifyStack | undefined;
    try {
      stack = await bootStack(fixture, { multiTenant: true });
      await stack.signIn();
      const { waits, plain } = await tickets(stack);
      expect(plain.owner_id, 'the seeded row in no queue is still handed over').toBeTruthy();
      expect(waits).toMatchObject({ owner_id: null, queue: QUEUE });
    } finally {
      await stack?.stop();
      if (policy === undefined) delete process.env.OS_AUTH_MEMBERSHIP_POLICY;
      else process.env.OS_AUTH_MEMBERSHIP_POLICY = policy;
    }
  }, 180_000);
});
