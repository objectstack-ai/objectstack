// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46524] One inbound request reads a person's queues once, and still never
 * answers from before a change.
 *
 * Which queues a person is in decides what they may read, so every case that
 * asks twice also says what the second answer has to be. The rig is the dated
 * units one: a real `ObjectQL` on better-sqlite3, the queue `q_mid` holding the
 * unit `bu_mid` and the position `p_queue`.
 */

import { AsyncResource } from 'node:async_hooks';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentInboundRequest, withRequestGrantRows } from '@objectstack/core';
import { bootDatedUnits, DAY, ORG, SYSTEM } from './__tests__/unit-membership-dates.testkit.js';
import { watchHeldReads } from './held-request-reads.js';

const OTHER_ORG = 'org_b';
/** Outside every request: what runs in it opens a request of its own. */
const elsewhere = new AsyncResource('another-request');
const context = { context: SYSTEM } as never;

let rig: Awaited<ReturnType<typeof bootDatedUnits>>;
/** Every read that reaches the engine, by object. */
let reads: string[];

beforeEach(async () => {
  rig = await bootDatedUnits();
  await rig.assignment('up1', 'u1', 'p_queue');
  reads = [];
  const find = rig.ql.find.bind(rig.ql);
  (rig.ql as any).find = (object: string, ...rest: unknown[]) => {
    reads.push(object);
    return (find as any)(object, ...rest);
  };
  watchHeldReads(rig.ql as never);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rig.ql.destroy();
});

const ask = (userId = 'u1', organizationId: string | null = ORG) => rig.queues.queuesOf(userId, organizationId);
const request = <T>(fn: () => Promise<T>) => withRequestGrantRows(fn);

describe('queuesOf inside one inbound request', () => {
  it('reads once, however often it is asked', async () => {
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      const once = reads.length;
      expect(once).toBeGreaterThan(0);
      for (let i = 0; i < 5; i++) expect(await ask()).toEqual(['q_mid']);
      expect(reads).toHaveLength(once);
    });
  });

  it('reads every time outside a request, as before', async () => {
    await ask();
    const once = reads.length;
    await ask();
    expect(reads).toHaveLength(2 * once);
  });

  it('the next request reads again, and sees what another process changed', async () => {
    expect(await request(() => ask())).toEqual(['q_mid']);
    await rig.driver.delete('sys_user_position', 'up1');
    expect(await request(() => ask())).toEqual([]);
  });

  it('two people never share an answer', async () => {
    await request(async () => {
      expect(await ask('u1')).toEqual(['q_mid']);
      expect(await ask('u2')).toEqual([]);
      expect(await ask('u1')).toEqual(['q_mid']);
    });
  });

  it('two organizations of one person never share an answer', async () => {
    await rig.driver.create('sys_queue', { id: 'q9', name: 'q_other', label: 'Other', organization_id: OTHER_ORG } as never);
    await rig.driver.create('sys_queue_member', { id: 'qm9', queue: 'q_other', recipient_type: 'user', recipient_id: 'u1', organization_id: OTHER_ORG } as never);
    await request(async () => {
      expect(await ask('u1', ORG)).toEqual(['q_mid']);
      expect(await ask('u1', OTHER_ORG)).toEqual(['q_other']);
      expect(await ask('u1', ORG)).toEqual(['q_mid']);
    });
  });

  it('isMember reads for itself', async () => {
    await request(async () => {
      await ask();
      await rig.driver.delete('sys_user_position', 'up1');
      expect(await rig.queues.isMember('u1', 'q_mid', ORG)).toBe(false);
    });
  });
});

describe('a change in the same request is seen by the next question', () => {
  it.each([
    ['the person loses the position', 'sys_user_position', 'up1'],
    ['the queue loses the position', 'sys_queue_member', 'qm2'],
    ['the queue is deleted', 'sys_queue', 'q1'],
  ])('%s', async (_what, object, id) => {
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      await rig.ql.delete(object, { where: { id }, ...(context as object) } as never);
      expect(await ask()).toEqual([]);
    });
  });

  it('the person joins the unit the queue holds', async () => {
    await request(async () => {
      expect(await ask('u2')).toEqual([]);
      await rig.ql.insert('sys_business_unit_member', { id: 'bm2', user_id: 'u2', business_unit_id: 'bu_mid', is_primary: true, organization_id: ORG }, context);
      expect(await ask('u2')).toEqual(['q_mid']);
    });
  });

  it('a write by another request is seen too', async () => {
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      const mine = currentInboundRequest();
      await elsewhere.runInAsyncScope(() => request(async () => {
        expect(currentInboundRequest()).not.toBe(mine);
        await rig.ql.delete('sys_user_position', { where: { id: 'up1' }, ...(context as object) } as never);
      }));
      expect(await ask()).toEqual([]);
    });
  });

  it('what is read while a write is under way is not held', async () => {
    let landing!: () => void;
    const mayLand = new Promise<void>((resolve) => { landing = resolve; });
    let started!: () => void;
    const under = new Promise<void>((resolve) => { started = resolve; });
    rig.ql.registerMiddleware(async (ctx, next) => {
      if (ctx.operation === 'delete' && ctx.object === 'sys_user_position') {
        started();
        await mayLand;
      }
      await next();
    });
    await request(async () => {
      const write = rig.ql.delete('sys_user_position', { where: { id: 'up1' }, ...(context as object) } as never);
      await under;
      expect(await ask(), 'the write has not landed').toEqual(['q_mid']);
      landing();
      await write;
      expect(await ask()).toEqual([]);
    });
  });
});

describe('a change that overtakes a read', () => {
  it('a write that lands while a read is under way ends what that read brings back', async () => {
    const find = rig.ql.find;
    let landed = false;
    (rig.ql as any).find = async (object: string, ...rest: unknown[]) => {
      const rows = await (find as any)(object, ...rest);
      if (object === 'sys_user_position' && !landed) {
        landed = true;
        await rig.ql.delete('sys_user_position', { where: { id: 'up1' }, ...(context as object) } as never);
      }
      return rows;
    };
    await request(async () => {
      expect(await ask(), 'the rows from before the write').toEqual(['q_mid']);
      expect(landed).toBe(true);
      expect(await ask()).toEqual([]);
    });
  });

  it('a unit of another request that has written and not committed keeps everything unheld', async () => {
    // One connection cannot be read beside its open transaction, so what a
    // second one would be answered, the rows before the unit, is replayed here.
    const committed = new Map<string, unknown>();
    const find = rig.ql.find;
    let open = false;
    (rig.ql as any).find = async (object: string, query: unknown) => {
      const key = JSON.stringify([object, query]);
      if (open) {
        expect(committed.has(key), key).toBe(true);
        return structuredClone(committed.get(key));
      }
      const rows = await (find as any)(object, query);
      committed.set(key, structuredClone(rows));
      return rows;
    };
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      let written!: () => void;
      const wrote = new Promise<void>((resolve) => { written = resolve; });
      let commit!: () => void;
      const mayCommit = new Promise<void>((resolve) => { commit = resolve; });
      const unit = elsewhere.runInAsyncScope(() => request(() => rig.ql.transaction(async () => {
        await rig.ql.delete('sys_user_position', { where: { id: 'up1' }, ...(context as object) } as never);
        written();
        await mayCommit;
      }, SYSTEM as never)));
      await wrote;
      open = true;
      expect(await ask(), 'not committed yet').toEqual(['q_mid']);
      open = false;
      commit();
      await unit;
      expect(await ask()).toEqual([]);
    });
  });

  it('an epoch bump that is no write ends the hold: it names no object', async () => {
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      await rig.driver.delete('sys_user_position', 'up1');
      rig.ql.writeEpoch.bump('remote');
      expect(await ask()).toEqual([]);
    });
  });

  it('a request that arrived before the write watch holds nothing, and a question never sets it', async () => {
    const fresh = await bootDatedUnits();
    try {
      await fresh.assignment('up1', 'u1', 'p_queue');
      const question = () => fresh.queues.queuesOf('u1', ORG);
      await request(async () => {
        expect(await question()).toEqual(['q_mid']);
        watchHeldReads(fresh.ql as never);
        expect(await question()).toEqual(['q_mid']);
        await fresh.driver.delete('sys_user_position', 'up1');
        expect(await question()).toEqual([]);
      });
      const unwatched = await bootDatedUnits();
      try {
        await unwatched.assignment('up1', 'u1', 'p_queue');
        const ask = () => unwatched.queues.queuesOf('u1', ORG);
        await ask();
        await elsewhere.runInAsyncScope(() => request(async () => {
          expect(await ask()).toEqual(['q_mid']);
          await unwatched.driver.delete('sys_user_position', 'up1');
          expect(await ask()).toEqual([]);
        }));
      } finally {
        await unwatched.ql.destroy();
      }
    } finally {
      await fresh.ql.destroy();
    }
  });
});

describe('units of work', () => {
  it('nothing is held while a change is not committed, and a rolled-back one leaves the old answer', async () => {
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      await expect(rig.ql.transaction(async () => {
        await rig.ql.delete('sys_user_position', { where: { id: 'up1' }, ...(context as object) } as never);
        expect(await ask(), 'inside the unit').toEqual([]);
        expect(await ask()).toEqual([]);
        throw new Error('undo');
      }, SYSTEM as never)).rejects.toThrow('undo');
      expect(await ask(), 'after it').toEqual(['q_mid']);
    });
  });

  it('a committed one stays seen', async () => {
    await request(async () => {
      await ask();
      await rig.ql.transaction(async () => {
        await rig.ql.delete('sys_user_position', { where: { id: 'up1' }, ...(context as object) } as never);
      }, SYSTEM as never);
      expect(await ask()).toEqual([]);
    });
  });

  it('rows read inside a unit are served inside it only', async () => {
    await request(async () => {
      let inside = 0;
      await rig.ql.transaction(async () => {
        await ask();
        inside = reads.length;
        await ask();
        expect(reads).toHaveLength(inside);
      }, SYSTEM as never);
      await ask();
      expect(reads.length).toBe(2 * inside);
    });
  });
});

describe('what is held is rows, not the answer', () => {
  it('an assignment that ends within the request ends the membership', async () => {
    const now = Date.now();
    await rig.driver.delete('sys_user_position', 'up1');
    await rig.assignment('up2', 'u1', 'p_queue', { valid_until: new Date(now + DAY).toISOString() });
    await request(async () => {
      expect(await ask()).toEqual(['q_mid']);
      const once = reads.length;
      vi.spyOn(Date, 'now').mockReturnValue(now + 2 * DAY);
      vi.useFakeTimers({ now: now + 2 * DAY, toFake: ['Date'] });
      try {
        expect(await ask()).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
      expect(reads, 'told from the same rows').toHaveLength(once);
    });
  });

  it('a row is served for 30 seconds at most', async () => {
    await request(async () => {
      await ask();
      const once = reads.length;
      const at = performance.now();
      vi.spyOn(performance, 'now').mockReturnValue(at + 30_001);
      await ask();
      expect(reads).toHaveLength(2 * once);
    });
  });

  it('a failed read is not held', async () => {
    await request(async () => {
      const find = rig.ql.find;
      let failed = false;
      (rig.ql as any).find = (object: string, ...rest: unknown[]) => {
        if (object !== 'sys_user_position' || failed) return (find as any)(object, ...rest);
        failed = true;
        return Promise.reject(new Error('the database is away'));
      };
      expect(await ask(), 'who cannot be told is in no queue').toEqual([]);
      expect(await ask()).toEqual(['q_mid']);
    });
  });
});

it('every object the question reads is one whose writes end the hold', async () => {
  await rig.driver.create('sys_queue_member', { id: 'qm3', queue: 'q_mid', recipient_type: 'team', recipient_id: 't1', organization_id: ORG } as never);
  await rig.driver.create('sys_queue_member', { id: 'qm4', queue: 'q_mid', recipient_type: 'unit_and_subordinates', recipient_id: 'bu_top', organization_id: ORG } as never);
  await rig.driver.create('sys_team_member', { id: 'tm1', team_id: 't1', user_id: 'u1', organization_id: ORG } as never);
  await rig.member('bm1', 'u1', 'bu_low');
  await request(async () => {
    expect(await ask()).toEqual(['q_mid']);
    const read = [...reads];
    // Position, team, unit and subtree members all took part.
    expect(new Set(read)).toEqual(new Set([
      'sys_queue', 'sys_queue_member', 'sys_user_position', 'sys_member', 'sys_team_member',
      'sys_business_unit', 'sys_business_unit_member',
    ]));
    // A source outside the watched set is never held, so it would be read again here.
    await ask();
    expect(reads).toEqual(read);
  });
});
