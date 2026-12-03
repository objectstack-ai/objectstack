// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// #39065, ruling B on ADR-0142 D4: two members of one queue claim the same
// parked record at once through the real HTTP data door
// (`PATCH /api/v1/data/OBJECT/ID` with `{ owner_id: <self> }`), on a booted
// stack with the real SecurityPlugin, sharing and a declared queue whose
// members are a position.
//
// The invariant is that exactly one claim lands and the stored owner is the
// winner. The loser is answered from the set 409, 404, 403: `409
// CONCURRENT_UPDATE` when its gate read the record unowned before the winner
// committed, otherwise what any request gets at that moment, `404
// RECORD_NOT_FOUND` where the record left its sight (`private`) and `403
// PERMISSION_DENIED` where it can still read it (`public_read`). Through this
// door one request usually runs to its commit before the other reads its
// session, so the late answers are the common ones here; which of the three a
// loser gets is timing, and is not pinned.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack } from '@objectstack/spec';
// The harness loads these two inside a function body; paid here, during collection, not in a clocked window.
import '@objectstack/service-datasource';
import '@objectstack/service-automation';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { bootStack, type VerifyStack } from './harness.js';
import { warmUpBoot } from './boot-warm-up.testkit.js';

// Booting the full in-process stack runs well past vitest's 5s default.
const BOOT_TIMEOUT = 120_000;

await warmUpBoot();

const PRIVATE_CASE = 'cqh_case';
const PUBLIC_CASE = 'cqh_public_case';
const QUEUE = 'cqh_intake';
const POSITION = 'cqh_agent';
/** Rounds per object: the race is a scheduling fact, so one round proves little. */
const ROUNDS = 4;
/** The answers a losing claim may get, as `code/status`. */
const LOSER_ANSWERS = new Set(['CONCURRENT_UPDATE/409', 'RECORD_NOT_FOUND/404', 'PERMISSION_DENIED/403']);

const memberSet = PermissionSetSchema.parse({
  name: 'cqh_member',
  label: 'Claim race member',
  isDefault: true,
  objects: Object.fromEntries(
    [PRIVATE_CASE, PUBLIC_CASE].map((o) => [o, { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true }]),
  ),
});

const config = () =>
  defineStack({
    manifest: { id: 'com.example.claim-race-http', namespace: 'cqh', version: '0.0.1', type: 'app', name: 'Claim race over HTTP' },
    objects: [
      { name: PRIVATE_CASE, label: 'Case', pluralLabel: 'Cases', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
      { name: PUBLIC_CASE, label: 'Public case', pluralLabel: 'Public cases', sharingModel: 'public_read', fields: { name: { type: 'text', label: 'Name' } } },
    ],
    queues: [{ name: QUEUE, label: 'Intake', members: [{ type: 'position', value: POSITION }] }],
    permissions: [memberSet],
  } as never);

interface Member {
  token: string;
  userId: string;
}

describe('[ADR-0142 D4, #39065] concurrent claims through the HTTP data door', () => {
  let stack: VerifyStack;
  let a: Member;
  let b: Member;
  let organizationId: string;

  beforeAll(async () => {
    stack = await bootStack(config());
    const members: Member[] = [];
    for (const email of ['cqh-a@verify.test', 'cqh-b@verify.test']) {
      const token = await stack.signUp(email);
      const ctx = await stack.contextFor(token);
      members.push({ token, userId: String(ctx.userId) });
      organizationId = String(ctx.tenantId);
    }
    [a, b] = members;
    const ql = (await stack.kernel.getServiceAsync('objectql')) as {
      insert(object: string, row: Record<string, unknown>, opts: unknown): Promise<unknown>;
    };
    for (const m of members) {
      await ql.insert(
        'sys_user_position',
        { user_id: m.userId, position: POSITION, organization_id: organizationId },
        { context: { isSystem: true } },
      );
    }
  }, BOOT_TIMEOUT);

  afterAll(async () => {
    await stack?.stop();
  });

  /** One claim through the door: `ok`, or the loser's `code/status`. */
  const claim = async (object: string, id: string, m: Member): Promise<string> => {
    const res = await stack.apiAs(m.token, 'PATCH', `/data/${object}/${id}`, { owner_id: m.userId });
    if (res.ok) return 'ok';
    const body = (await res.json()) as { code?: unknown; error?: { code?: unknown } };
    return `${String(body.code ?? body.error?.code)}/${res.status}`;
  };

  for (const object of [PRIVATE_CASE, PUBLIC_CASE]) {
    it(`${object}: exactly one claim lands and the loser is answered from 409, 404, 403, over ${ROUNDS} rounds`, async () => {
      const losers: Record<string, number> = {};
      for (let round = 0; round < ROUNDS; round++) {
        const id = `${object}_${round}`;
        await stack.hooks.run(object, 'insert', { id, name: 'parked', owner_id: null, queue: QUEUE, organization_id: organizationId }, { system: true });
        // Alternate who sends first, so neither member's position decides.
        const pair = round % 2 === 0 ? [a, b] : [b, a];
        const answers = await Promise.all(pair.map((m) => claim(object, id, m)));
        const won = pair.filter((_, i) => answers[i] === 'ok');
        expect(won.map((m) => m.userId), `round ${round}: ${answers.join(' | ')}`).toHaveLength(1);
        const [stored] = await stack.rows(object, { id });
        expect(stored?.owner_id, `round ${round}: the stored owner is the winner`).toBe(won[0].userId);
        for (const answer of answers.filter((x) => x !== 'ok')) {
          expect(LOSER_ANSWERS.has(answer), `round ${round}: loser answered ${answer}`).toBe(true);
          losers[answer] = (losers[answer] ?? 0) + 1;
        }
      }
      expect(Object.values(losers).reduce((n, c) => n + c, 0), JSON.stringify(losers)).toBe(ROUNDS);
    });
  }
});
