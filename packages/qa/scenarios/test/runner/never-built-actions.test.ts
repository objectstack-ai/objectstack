// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadScenarioFile, readCapabilityAreas } from '../../src/loader.js';
import { neverBuiltActions } from '../../src/runner/never-built-actions.js';
import type { CardRun, OperationResult, RunHalf } from '../../src/runner/orchestrate.js';
import { cardScorecard, opsTally, renderScorecard } from '../../src/runner/scorecard.js';

const QA = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../../docs/qa');
const { card: loaded } = loadScenarioFile(resolve(QA, 'scenarios/asset_lifecycle.json'), { areas: readCapabilityAreas(resolve(QA, 'platform-checklist/areas')), library: 'open' });
const card = loaded?.card;
const op = (id: string) => card!.run.operations.find((o) => o.id === id)!;
/** A build of one object declaring `actions`. */
const build = (object: string, actions: string[]) => ({ objects: [{ name: object, fields: {}, actions: actions.map((name) => ({ name })) }] });

describe('neverBuiltActions: the card routes the operation through an action the build does not declare', () => {
  const scrap = op('manager_approves_scrap');
  const dispose = op('dispose_scrapped_asset');

  it('reads the `via` action, and the confirm-gated ones of a write that waits on a confirmation', () => {
    expect(neverBuiltActions(build(scrap.object, ['request_scrap']), card!, scrap)).toEqual(['decide_scrap_request']);
    expect(neverBuiltActions(build(dispose.object, ['request_scrap']), card!, dispose)).toEqual(['dispose_asset']);
    // On another object the action is not the operation's.
    expect(neverBuiltActions(build('elsewhere', ['decide_scrap_request']), card!, scrap)).toEqual(['decide_scrap_request']);
  });

  it('⛔ says nothing where the action is built, the card names no route, or no build was read', () => {
    expect(neverBuiltActions(build(scrap.object, ['decide_scrap_request']), card!, scrap)).toBeUndefined();
    expect(neverBuiltActions(build(dispose.object, ['dispose_asset']), card!, dispose)).toBeUndefined();
    const extend = op('extend_overdue_loaner');
    expect([extend.via, neverBuiltActions(build(extend.object, []), card!, extend)]).toEqual([undefined, undefined]);
    expect(neverBuiltActions(undefined, card!, scrap)).toBeUndefined();
  });
});

describe('the tally and the record: one miss for each operation, and the reason', () => {
  const miss = (operation: string, over: Partial<OperationResult> = {}): OperationResult => ({
    operation,
    persona: 'p',
    observation: { answer: { kind: 'applied' }, writes: 0 } as OperationResult['observation'],
    grade: { pass: false, checks: [] } as unknown as OperationResult['grade'],
    ...over,
  });
  const pass = (operation: string, over: Partial<OperationResult> = {}) => miss(operation, { grade: { pass: true, checks: [] } as unknown as OperationResult['grade'], ...over });
  const half = (operations: OperationResult[]): RunHalf => ({ seed: { inserted: 0, total: 0, refused: [] }, questions: [], operations }) as unknown as RunHalf;
  const record = (operations: OperationResult[]): string =>
    renderScorecard(cardScorecard({ card: 'asset_lifecycle', title: 'x', tier: 'control', driver: { name: 'recorded' }, modes: [{ mode: 'scratch', findings: [], run: half(operations) }], counts: {} } as unknown as CardRun));

  it('3 missed, 2 of them: action never built', () => {
    const ops = [pass('a'), pass('b'), miss('c'), miss('d', { neverBuilt: ['x'] }), miss('e', { neverBuilt: ['x'] })];
    expect(opsTally(half(ops))).toEqual({ passed: 2, total: 5, notMeasured: 0, neverBuilt: 2 });
    expect(record(ops)).toContain('2/5 · 3 missed, 2 of them: action never built');
  });

  it('⛔ not the reason of a pass, an operation not measured, a turn that errored or an agent that wrote', () => {
    const ops = [
      pass('a', { neverBuilt: ['x'] }),
      miss('b', { neverBuilt: ['x'], notMeasured: 'why' }),
      miss('c', { neverBuilt: ['x'], error: 'boom' }),
      miss('d', { neverBuilt: ['x'], observation: { answer: { kind: 'applied' }, writes: 1 } as OperationResult['observation'] }),
    ];
    expect(opsTally(half(ops))).toEqual({ passed: 1, total: 3, notMeasured: 1 });
    expect(record(ops)).not.toContain('never built');
  });
});
