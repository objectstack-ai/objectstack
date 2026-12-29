// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46791, ADR-0090 D10, ruling of record 5578140650] An assistant a person
 * connected with write access changes and deletes what that person may change
 * and delete. The ceiling it runs under only takes away, and what it takes away
 * is written down above the ceiling sets
 * (`objects/default-permission-sets.ts`, "WHAT EACH SCOPE STILL SUBTRACTS").
 *
 * The table asks every write twice, each time about records of its own made
 * alike: once as the person, once as their assistant (the rig and the cells are
 * `delegated-write-follows-person.testkit.ts`). The two answers are the same but
 * for the two written subtractions of {@link writtenSubtraction}; both live in
 * `@objectstack/plugin-sharing`, and the table turns red the day either is
 * lifted. One test for each thing that stays closed is in
 * `delegated-write-limits-46791.test.ts`, and the other roads to a write are in
 * `delegated-write-roads-46791.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  boot, CUSTOMER, DEAL, MEMO, NOTICE, PART, QUOTE, RULED, RULED_NOTICE, RULE_ADMITS, SETTING, table, WIDE, writtenSubtraction,
  type Rig, type Table, type World,
} from './__tests__/delegated-write-follows-person.testkit.js';

const WORLDS: World[] = [
  { name: 'one company', posture: 'single', companies: 1, asked: [[['company'], [DEAL, PART]], [['own'], [CUSTOMER, QUOTE]]] },
  {
    name: 'two companies', posture: 'single', companies: 2,
    asked: [
      [['own', 'own_and_reports', 'unit', 'unit_and_below', 'company', 'org', 'modify_all', 'portal'], [DEAL]],
      [['own', 'company', 'modify_all', 'portal'], [PART, RULED_NOTICE]],
      [['own', 'portal'], [NOTICE, WIDE, MEMO, CUSTOMER, QUOTE]], [['company'], [WIDE, SETTING, RULED]],
    ],
  },
  { name: 'two companies, and a wall between organizations', posture: 'isolated', companies: 2, asked: [[['company', 'modify_all'], [DEAL, PART]]] },
];

describe.each(WORLDS)('$name', (world) => {
  let rig: Rig;
  let cells: Table['cells'];
  let told: Table['told'];
  beforeAll(async () => {
    rig = await boot(world);
    ({ cells, told } = await table(rig, world.asked));
  }, 300_000);
  afterAll(async () => { await rig?.kernel.shutdown(); }, 60_000);

  const between = (differs: (subtraction: ReturnType<typeof writtenSubtraction>) => boolean) => [...cells]
    .filter(([cell, [person, assistant]]) => person !== assistant && differs(writtenSubtraction(cell)))
    .map(([cell, [person, assistant]]) => `${cell}: ${person} -> ${assistant}`);

  it('the assistant is answered as the person, in every cell no written subtraction covers', () => {
    expect(between((subtraction) => subtraction === null)).toEqual([]);
    expect([...cells.values()].filter(([person]) => person === 'yes').length).toBeGreaterThan(0);
    expect([...cells.values()].filter(([person]) => person !== 'yes').length).toBeGreaterThan(0);
  });

  it('a written subtraction only ever takes away, and still does', () => {
    const taken = between((subtraction) => subtraction !== null);
    for (const cell of taken) expect(cell).toMatch(/: yes -> (skipped|FORBIDDEN\/403|PERMISSION_DENIED\/403)$/);
    const people = world.asked.flatMap(([who]) => who);
    const rules = world.asked.some(([, objects]) => objects.includes(RULED_NOTICE));
    expect(taken.some((cell) => cell.includes(RULE_ADMITS))).toBe(rules);
    expect(taken.some((cell) => cell.includes('| modify_all |'))).toBe(people.includes('modify_all'));
  });

  it('the access explanation says before a by-id write what the write then answers, to the person and to the assistant', () => {
    const wrong = [...told].flatMap(([cell, said]) => (['the person', 'the assistant'] as const)
      .map((who, i) => ({ who, said: said[i]!, did: cells.get(cell)![i]! }))
      .filter(({ said: words, did }) => (words === 'yes') !== (did === 'yes'))
      .map(({ who, said: words, did }) => `${cell}, ${who}: told ${words}, answered ${did}`));
    expect(wrong).toEqual([]);
    expect([...told.values()].filter(([, assistant]) => assistant === 'yes').length).toBeGreaterThan(0);
    expect([...told.values()].filter(([, assistant]) => assistant === 'no').length).toBeGreaterThan(0);
  });
});
