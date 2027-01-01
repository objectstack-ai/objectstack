// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#47769] What one caller's write keeps for the roll-up totals it moves, and for how long. */

import { describe, expect, it } from 'vitest';
import { answerOfCallersWrite, asCallersWrite, inCallersWrite, openRollUps } from './callers-write.js';

const ENGINE = { txStore: {} };
const on = ENGINE.txStore;
const write = <T>(body: () => Promise<T>, engine: unknown = on) => asCallersWrite(engine, false, body);
const total = <T>(body: () => Promise<T>, engine: unknown = on) => asCallersWrite(engine, true, body);

describe('one caller\'s write and the totals it moves (#47769)', () => {
  const who = {};
  const asking = () => {
    let asked = 0;
    return { ask: () => answerOfCallersWrite(who, 'org', async () => (asked += 1)), count: () => asked };
  };

  it('an answer serves the write and its totals, and the next write asks again', async () => {
    const { ask, count } = asking();
    const save = () => write(async () => [await ask(), ...await Promise.all([total(ask), total(() => total(ask))])]);
    expect([await save(), await save(), count()]).toEqual([[1, 1, 1], [2, 2, 2], 2]);
  });

  it('a write a hook makes asks for itself, and so does one of another engine or outside every write', async () => {
    const { ask } = asking();
    await write(async () => {
      expect([await ask(), await total(() => write(ask)), await total(ask, {}), await ask()]).toEqual([1, 2, 3, 1]);
    });
    expect([await ask(), await ask(), await total(ask)]).toEqual([4, 5, 6]);
  });

  it('two questions, and two that answer, are kept apart', async () => {
    await write(async () => {
      const ask = (of: object, question: string, answer: string) => answerOfCallersWrite(of, question, async () => answer);
      expect(await Promise.all([ask(who, 'a', '1'), ask(who, 'b', '2'), ask({}, 'a', '3'), ask(who, 'a', '4')])).toEqual(['1', '2', '3', '1']);
    });
  });

  it('a failure is no answer', async () => {
    let asked = 0;
    const ask = () => answerOfCallersWrite(who, 'org', async () => { asked += 1; if (asked === 1) throw new Error('down'); return asked; });
    await write(async () => {
      await expect(ask()).rejects.toThrow('down');
      expect([await ask(), await ask()]).toEqual([2, 2]);
    });
  });

  it('what is left for the end of the totals runs once the last is stored and before the write answers, also when it fails', async () => {
    const order: string[] = [];
    const store = (name: string) => total(async () => {
      const first = openRollUps(ENGINE)!;
      await total(async () => { expect(openRollUps(ENGINE)!.key).toBe(first.key); });
      first.afterwards(async () => {
        expect([openRollUps(ENGINE), inCallersWrite(on)]).toEqual([undefined, false]);
        order.push(`after ${name}`);
      });
      order.push(name);
    });
    const save = () => write(async () => { expect(openRollUps(ENGINE)).toBeUndefined(); await store('a'); await store('b'); });
    await save();
    order.push('answered');
    await write(async () => { await store('c'); throw new Error('no'); }).catch(() => order.push('failed'));
    expect(order).toEqual(['a', 'b', 'after a', 'after b', 'answered', 'c', 'after c', 'failed']);
  });

  it('a total is not seen as one from another engine, nor from a write a hook makes', async () => {
    await total(async () => {
      expect(openRollUps(ENGINE)).toBeDefined();
      expect(openRollUps({ txStore: {} })).toBeUndefined();
      expect(openRollUps(undefined)).toBeUndefined();
      await write(async () => { expect(openRollUps(ENGINE)).toBeUndefined(); });
    });
  });

  it('work nobody waited for takes nothing from a write that has ended', async () => {
    const { ask } = asking();
    let late!: Promise<unknown[]>;
    let end!: () => void;
    const ended = new Promise<void>((resolve) => { end = resolve; });
    await write(async () => { await ask(); late = ended.then(async () => [inCallersWrite(on), await ask(), await ask(), await total(async () => inCallersWrite(on))]); });
    end();
    expect(await late).toEqual([false, 2, 3, true]);
  });
});
