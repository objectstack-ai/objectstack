// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  LoopConfigSchema,
  ParallelConfigSchema,
  ParallelBranchSchema,
  TryCatchConfigSchema,
  TryCatchErrorValueSchema,
  FlowRegionSchema,
  analyzeRegion,
  findRegionEntry,
  validateControlFlow,
  collectFlowGraphs,
  FlowRegionShapeError,
  LOOP_MAX_ITERATIONS_CEILING,
  LOOP_NODE_TYPE,
  PARALLEL_NODE_TYPE,
  TRY_CATCH_NODE_TYPE,
} from './control-flow.zod';
import { FlowInnerRefusalSchema } from '../api/automation-api.zod';
import { findClosestMatches } from '../shared/suggestions.zod';

const node = (id: string, type = 'assignment') => ({ id, type, label: id });
const edge = (id: string, source: string, target: string) => ({ id, source, target });

describe('canonical construct type ids', () => {
  it('are distinct from BPMN interop node types', () => {
    expect(LOOP_NODE_TYPE).toBe('loop');
    expect(PARALLEL_NODE_TYPE).toBe('parallel');
    expect(TRY_CATCH_NODE_TYPE).toBe('try_catch');
  });
});

describe('LoopConfigSchema', () => {
  it('accepts a structured loop container with a body region', () => {
    const parsed = LoopConfigSchema.parse({
      collection: { dialect: 'cel', source: 'items' },
      iteratorVariable: 'item',
      indexVariable: 'i',
      body: {
        nodes: [node('w', 'noop')],
        edges: [],
      },
    });
    expect(parsed.iteratorVariable).toBe('item');
    expect(parsed.body?.nodes).toHaveLength(1);
  });

  it('defaults iteratorVariable to "item"', () => {
    const parsed = LoopConfigSchema.parse({ collection: { dialect: 'cel', source: 'items' } });
    expect(parsed.iteratorVariable).toBe('item');
  });

  it('accepts a legacy flat-graph loop (no body)', () => {
    const parsed = LoopConfigSchema.parse({ collection: { dialect: 'cel', source: 'tasks' }, iteratorVariable: 'currentTask' });
    expect(parsed.body).toBeUndefined();
  });

  it('rejects maxIterations above the engine ceiling', () => {
    expect(() =>
      LoopConfigSchema.parse({ collection: { dialect: 'cel', source: 'x' }, maxIterations: LOOP_MAX_ITERATIONS_CEILING + 1 }),
    ).toThrow();
  });

  // [#19939] RE-JUDGED IN PLACE: this pinned the single-brace `'template'`
  // marker riding the contract to the designer. Stage S3 made `collection` a
  // value slot: the contract (`FlowCollectionSlotSchema`) publishes the list
  // or the envelope and carries no marker — the `loop` descriptor declares
  // `xExpression: 'value'`, one slot on one channel.
  it('publishes `collection` through z.toJSONSchema as a list or a CEL envelope, with no single-brace marker (#19939)', () => {
    const schema = z.toJSONSchema(LoopConfigSchema, {
      target: 'draft-2020-12',
      io: 'input',
      unrepresentable: 'any',
    }) as { properties?: { collection?: { xExpression?: unknown; description?: unknown; anyOf?: Array<{ type?: unknown }> } } };
    expect(schema.properties?.collection?.xExpression).toBeUndefined();
    expect(schema.properties?.collection?.anyOf?.map((arm) => arm.type)).toEqual(['array', 'object']);
    expect(String(schema.properties?.collection?.description)).toContain('The list the node iterates');
  });

  it('accepts an inline array collection — the union map.collection declares', () => {
    // The executor has always resolved an already-an-array collection (shared
    // logic with `map`); the string-only declaration under-declared what it
    // reads, which the execute-time parse wiring surfaced.
    const parsed = LoopConfigSchema.parse({ collection: [1, 2, 3] });
    expect(parsed.collection).toEqual([1, 2, 3]);
  });
});

describe('ParallelConfigSchema', () => {
  it('requires at least two branches', () => {
    expect(() => ParallelConfigSchema.parse({ branches: [{ nodes: [node('a')] }] })).toThrow();
  });

  it('accepts two branch regions', () => {
    const parsed = ParallelConfigSchema.parse({
      branches: [
        { name: 'A', nodes: [node('a')] },
        { name: 'B', nodes: [node('b')] },
      ],
    });
    expect(parsed.branches).toHaveLength(2);
  });
});

describe('TryCatchConfigSchema', () => {
  it('accepts a try region with catch + retry', () => {
    const parsed = TryCatchConfigSchema.parse({
      try: { nodes: [node('t')] },
      catch: { nodes: [node('c')] },
      retry: { maxRetries: 3, backoffMs: 500 },
    });
    expect(parsed.errorVariable).toBe('$error');
    expect(parsed.retry?.maxRetries).toBe(3);
    expect(parsed.retry?.backoffMs).toBe(500);
  });

  // #4661: `retryDelayMs` was the automation spelling of `backoffMs` before the
  // retry policy converged onto one declaration. Its tombstone was a 16.x
  // retirement kit and aged out at 18 (#25767); the retry policy is strict, so
  // an authored number is still refused loudly — as an unknown key naming the
  // upgrade guide — rather than swallowed into the 1000ms default. Assert the
  // loud rejection, not merely its absence.
  it('refuses the aged-out `retryDelayMs` spelling as an unknown key naming the upgrade guide', () => {
    const parse = () => TryCatchConfigSchema.parse({
      try: { nodes: [node('t')] },
      retry: { maxRetries: 3, retryDelayMs: 500 },
    });
    expect(parse).toThrow(/Unrecognized key\(s\) on this retry policy: `retryDelayMs`/);
    expect(parse).toThrow(/https:\/\/objectstack\.ai\/docs\/protocol-upgrade/);
  });

  it('retry is opt-in: a declared but empty retry block does not retry', () => {
    const parsed = TryCatchConfigSchema.parse({
      try: { nodes: [node('t')] },
      retry: {},
    });
    expect(parsed.retry?.maxRetries).toBe(0);
    expect(parsed.retry?.backoffMs).toBe(1000);
    expect(parsed.retry?.backoffMultiplier).toBe(1);
    expect(parsed.retry?.maxRetryDelayMs).toBe(30000);
    expect(parsed.retry?.jitter).toBe(false);
  });
});

describe('analyzeRegion — well-formedness', () => {
  it('accepts a single-node region (entry == exit)', () => {
    const a = analyzeRegion(FlowRegionSchema.parse({ nodes: [node('only')] }));
    expect(a.errors).toEqual([]);
    expect(a.entryId).toBe('only');
    expect(a.exitId).toBe('only');
  });

  it('accepts a linear single-entry/single-exit chain', () => {
    const a = analyzeRegion(
      FlowRegionSchema.parse({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('e1', 'a', 'b'), edge('e2', 'b', 'c')],
      }),
    );
    expect(a.errors).toEqual([]);
    expect(a.entryId).toBe('a');
    expect(a.exitId).toBe('c');
  });

  it('rejects multiple entry nodes', () => {
    const a = analyzeRegion(
      FlowRegionSchema.parse({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('e1', 'a', 'c'), edge('e2', 'b', 'c')],
      }),
    );
    expect(a.errors.join(' ')).toMatch(/single-entry/);
  });

  it('rejects multiple exit nodes', () => {
    const a = analyzeRegion(
      FlowRegionSchema.parse({
        nodes: [node('a'), node('b'), node('c')],
        edges: [edge('e1', 'a', 'b'), edge('e2', 'a', 'c')],
      }),
    );
    expect(a.errors.join(' ')).toMatch(/single-exit/);
  });

  it('rejects a cyclic region', () => {
    const a = analyzeRegion({
      nodes: [node('a'), node('b')],
      edges: [edge('e1', 'a', 'b'), edge('e2', 'b', 'a')],
    });
    // Cycle => no entry/exit and a cycle error.
    expect(a.errors.join(' ')).toMatch(/cycle|entry|exit/);
  });

  it('rejects an edge that references a non-region node', () => {
    const a = analyzeRegion({
      nodes: [node('a')],
      edges: [edge('e1', 'a', 'ghost')],
    });
    expect(a.errors.join(' ')).toMatch(/not a region node/);
  });
});

describe('findRegionEntry', () => {
  it('returns the single entry id', () => {
    expect(findRegionEntry({ nodes: [node('a'), node('b')], edges: [edge('e', 'a', 'b')] })).toBe('a');
  });

  it('throws on a malformed region', () => {
    expect(() => findRegionEntry({ nodes: [node('a'), node('b')], edges: [] })).toThrow(/malformed/);
  });
});

describe('validateControlFlow', () => {
  it('passes a flow with a well-formed loop body', () => {
    expect(() =>
      validateControlFlow({
        nodes: [
          { ...node('start', 'start') },
          {
            ...node('loop1', LOOP_NODE_TYPE),
            config: { collection: { dialect: 'cel', source: 'items' }, iteratorVariable: 'item', body: { nodes: [node('w', 'noop')], edges: [] } },
          },
        ] as never,
      }),
    ).not.toThrow();
  });

  it('throws on a malformed loop body', () => {
    expect(() =>
      validateControlFlow({
        nodes: [
          {
            ...node('loop1', LOOP_NODE_TYPE),
            config: {
              collection: { dialect: 'cel', source: 'items' },
              body: { nodes: [node('a'), node('b')], edges: [] }, // two entries, two exits
            },
          },
        ] as never,
      }),
    ).toThrow(/loop 'loop1' body/);
  });

  it('ignores legacy flat-graph loops (no body)', () => {
    expect(() =>
      validateControlFlow({
        nodes: [{ ...node('loop1', LOOP_NODE_TYPE), config: { collection: { dialect: 'cel', source: 'items' }, iteratorVariable: 'x' } }] as never,
      }),
    ).not.toThrow();
  });

  it('throws when a parallel block has fewer than two branches', () => {
    expect(() =>
      validateControlFlow({
        nodes: [{ ...node('p', PARALLEL_NODE_TYPE), config: { branches: [{ nodes: [node('a')] }] } }] as never,
      }),
    ).toThrow(/at least 2 branches/);
  });

  it('validates try_catch try/catch regions', () => {
    expect(() =>
      validateControlFlow({
        nodes: [
          {
            ...node('tc', TRY_CATCH_NODE_TYPE),
            config: { try: { nodes: [node('a'), node('b')], edges: [] } }, // two entries
          },
        ] as never,
      }),
    ).toThrow(/try_catch 'tc' try/);
  });
});

// ─── [#28055] A multi-exit region refusal prescribes the join ───────────────
//
// Regions stay single-exit (ADR-0031). The refusal used to name the slot and
// the exits but not the cure, so an author whose guarded region branches found
// the join node by trial. It now says what to add, for every container kind
// that owns a region, at the same `where` path as before.
describe('a multi-exit region refusal prescribes the join', () => {
  // A parsed edge carries `type` and `isDefault`; spell them so the region typechecks.
  const jedge = (id: string, source: string, target: string) => ({ ...edge(id, source, target), type: 'default' as const, isDefault: false });
  // d → x and d → y: one entry, two exits.
  const forked = { nodes: [node('d'), node('x'), node('y')], edges: [jedge('e1', 'd', 'x'), jedge('e2', 'd', 'y')] };
  const refusalOf = (flow: unknown): string => {
    try {
      validateControlFlow(flow as never);
    } catch (err) {
      return (err as Error).message;
    }
    throw new Error('expected validateControlFlow to refuse the flow');
  };
  const expectPrescribed = (message: string, where: string) => {
    const lead = `${where}: region must be single-exit but has 2: x, y — `;
    expect(message.slice(0, lead.length)).toBe(lead);
    expect(message).toMatch(/add one node with an edge from each of x, y to it, so it is the region's only exit/);
    expect(message).toMatch(/an `assignment` node with no `config` sets nothing/);
  };

  it('a try_catch try region', () => {
    expectPrescribed(
      refusalOf({ nodes: [{ ...node('tc', TRY_CATCH_NODE_TYPE), config: { try: forked } }] }),
      "try_catch 'tc' try",
    );
  });

  it('a loop body', () => {
    expectPrescribed(
      refusalOf({
        nodes: [{
          ...node('sweep', LOOP_NODE_TYPE),
          config: { collection: { dialect: 'cel', source: 'items' }, iteratorVariable: 'item', body: forked },
        }],
      }),
      "loop 'sweep' body",
    );
  });

  it('a parallel branch', () => {
    expectPrescribed(
      refusalOf({ nodes: [{ ...node('fan', PARALLEL_NODE_TYPE), config: { branches: [{ nodes: [node('a')] }, forked] } }] }),
      "parallel 'fan' branch 1",
    );
  });

  it('names every exit when there are more than two', () => {
    const a = analyzeRegion({
      nodes: [node('d'), node('x'), node('y'), node('z')],
      edges: [jedge('e1', 'd', 'x'), jedge('e2', 'd', 'y'), jedge('e3', 'd', 'z')],
    });
    expect(a.errors).toHaveLength(1);
    expect(a.errors[0]).toMatch(/^region must be single-exit but has 3: x, y, z — add one node with an edge from each of x, y, z to it/);
  });

  it('the join it prescribes is accepted: d → x, d → y, x → j, y → j registers', () => {
    expect(() =>
      validateControlFlow({
        nodes: [{
          ...node('tc', TRY_CATCH_NODE_TYPE),
          config: {
            try: {
              nodes: [...forked.nodes, node('j')],
              edges: [...forked.edges, jedge('e3', 'x', 'j'), jedge('e4', 'y', 'j')],
            },
          },
        }] as never,
      }),
    ).not.toThrow();
  });

  it('a zero-exit region keeps its own refusal, with no join prescription', () => {
    const a = analyzeRegion({ nodes: [node('a'), node('b')], edges: [jedge('e1', 'a', 'b'), jedge('e2', 'b', 'a')] });
    expect(a.errors.join(' ')).toMatch(/region has no exit node/);
    expect(a.errors.join(' ')).not.toMatch(/add one node/);
  });
});

// ─── [#4001 批 10] unknown keys are rejected, not stripped ──────────────────

describe('control-flow strictness — an unknown key is refused, per shape', () => {
  it('FlowRegion: `name` and `label` get wrong-layer prescriptions, not renames', () => {
    for (const [key, expected] of [
      ['name', 'A region is not named'],
      ['label', 'A region is not labelled'],
    ] as const) {
      const result = FlowRegionSchema.safeParse({ nodes: [node('a')], [key]: 'body' });
      expect(result.success, `region.${key} must be refused`).toBe(false);
      expect(result.error!.issues[0]!.message).toContain(expected);
      // Neither has a canonical spelling on a region, so neither may be
      // renamed — suggesting one would point at a key this schema rejects.
      expect(result.error!.issues[0]!.message).not.toContain('Did you mean');
    }
  });

  // This is the entry that had to be MEASURED rather than curated by taste:
  // the bare edit-distance fallback answers `itemVariable` with
  // `indexVariable`, which binds the loop INDEX where the author wanted the
  // ITEM — a silently-wrong loop, prescribed by this campaign's own helper.
  // The control below re-runs the raw suggester so the alias cannot be
  // "cleaned up" as redundant: delete it and the wrong answer comes straight
  // back.
  it('Loop: `itemVariable` is aliased to `iteratorVariable`, overruling a WRONG edit-distance hit', () => {
    const LOOP_KEYS = ['collection', 'iteratorVariable', 'indexVariable', 'maxIterations', 'body'];
    const bare = findClosestMatches('itemVariable', LOOP_KEYS, Math.max(2, Math.floor('itemVariable'.length / 3)), 1);
    expect(bare, 'the raw suggester still gets this wrong — that is why the alias exists').toEqual(['indexVariable']);

    const result = LoopConfigSchema.safeParse({ collection: { dialect: 'cel', source: 'tasks' }, itemVariable: 'task' });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toContain('`itemVariable` → `iteratorVariable`');
    expect(result.error!.issues[0]!.message).not.toContain('indexVariable');
  });

  it('Loop: `flowName` is pointed at the `map` node, which is where it is real', () => {
    const result = LoopConfigSchema.safeParse({ collection: { dialect: 'cel', source: 'tasks' }, flowName: 'per_item' });
    expect(result.success).toBe(false);
    const message = result.error!.issues[0]!.message;
    expect(message).toContain('`map` node');
    expect(message).toContain('config.body');
  });

  it('Loop: a plain typo still rides the edit-distance fallback', () => {
    const result = LoopConfigSchema.safeParse({ collection: { dialect: 'cel', source: 'x' }, maxIteration: 5 });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toContain('`maxIteration` → `maxIterations`');
  });

  it('ParallelBranch: `label` → `name`, the word every NODE beside it uses', () => {
    // `FlowNodeSchema.label` is REQUIRED on every element of the `nodes[]`
    // array in the same literal, so borrowing it is an author's reasonable
    // guess — and 5 edits away, so only a named alias reaches it.
    const result = ParallelBranchSchema.safeParse({ label: 'Left', nodes: [node('a')] });
    expect(result.success).toBe(false);
    expect(result.error!.issues[0]!.message).toContain('`label` → `name`');
    // The declared spelling is untouched.
    expect(() => ParallelBranchSchema.parse({ name: 'Left', nodes: [node('a')] })).not.toThrow();
  });

  it('Parallel: the two join spellings get DISTINCT prescriptions, not one repeated twice', () => {
    const result = ParallelConfigSchema.safeParse({
      branches: [{ nodes: [node('a')] }, { nodes: [node('b')] }],
      join: 'all',
      joinGateway: 'j1',
    });
    expect(result.success).toBe(false);
    const bullets = result.error!.issues[0]!.message.split('\n').filter((l) => l.trim().startsWith('•'));
    expect(bullets).toHaveLength(2);
    // `guidance` emits one bullet per key verbatim, so a shared string would
    // print the same paragraph twice and read as a bug in the error itself.
    expect(bullets[0]).not.toBe(bullets[1]);
    expect(bullets[0]).toContain('joins IMPLICITLY');
    expect(bullets[1]).toContain('BPMN');
  });

  it('TryCatch: `finally` is answered with WHERE the always-run steps go', () => {
    const result = TryCatchConfigSchema.safeParse({
      try: { nodes: [node('t')] },
      finally: { nodes: [node('f')] },
    });
    expect(result.success).toBe(false);
    const message = result.error!.issues[0]!.message;
    expect(message).toContain('There is no `finally` region');
    // A prescription that only said "no such key" would leave the author
    // stuck; the construct really does have a place for those steps.
    expect(message).toContain('AFTER this container');
  });

  it('every legal shape this file already documented still parses', () => {
    // Anti-vacuity for the whole block: strictness that also refused the
    // declared spellings would make every assertion above pass for the wrong
    // reason. These are the showcase/app-todo shapes, verbatim in structure.
    expect(() => LoopConfigSchema.parse({
      collection: { dialect: 'cel', source: 'tasksToRemind' }, iteratorVariable: 'task', indexVariable: 'i',
      maxIterations: 500, body: { nodes: [node('w', 'noop')], edges: [] },
    })).not.toThrow();
    expect(() => ParallelConfigSchema.parse({
      branches: [{ name: 'A', nodes: [node('a')] }, { name: 'B', nodes: [node('b')] }],
    })).not.toThrow();
    expect(() => TryCatchConfigSchema.parse({
      try: { nodes: [node('t')] }, catch: { nodes: [node('c')] },
      errorVariable: '$error', retry: { maxRetries: 3, backoffMs: 500 },
    })).not.toThrow();
  });
});

describe('TryCatchErrorValueSchema', () => {
  // The value a `try_catch` binds to `errorVariable` (default `$error`). Two
  // shapes, and the difference between them is a FACT the catch region reads:
  // row identity is present exactly when the failure happened inside a loop
  // body, so absent means "not in a loop", never "row unknown".
  it('accepts the loop-free binding — `nodeId` + `message`, no row identity', () => {
    const value = TryCatchErrorValueSchema.parse({ nodeId: 'guard', message: 'card declined' });
    expect(value.nodeId).toBe('guard');
    expect(value.message).toBe('card declined');
    expect(value.iteration).toBeUndefined();
    expect(value.item).toBeUndefined();
    expect(Object.keys(value)).not.toContain('iteration');
    expect(Object.keys(value)).not.toContain('item');
  });

  it('accepts the loop-bound binding — the enclosing iteration and the item being processed', () => {
    // `loop { body: [ try_catch { try, catch } ] }`: the fourth row failed,
    // and the catch region can now record WHICH row without re-deriving it.
    const item = { id: 'rec_4', amount: 120 };
    const value = TryCatchErrorValueSchema.parse({ nodeId: 'guard', message: 'card declined', iteration: 3, item });
    expect(value.iteration).toBe(3);
    expect(value.item).toEqual(item);
    // `item` is whatever the loop iterated over — a primitive is as legal as a
    // record, and `null` is a value, not an absence.
    expect(TryCatchErrorValueSchema.parse({ nodeId: 'guard', message: 'x', iteration: 0, item: 'a@example.com' }).item).toBe('a@example.com');
    expect(TryCatchErrorValueSchema.parse({ nodeId: 'guard', message: 'x', iteration: 0, item: null }).item).toBeNull();
  });

  it('requires both core keys and a zero-based integer iteration', () => {
    expect(TryCatchErrorValueSchema.safeParse({ nodeId: 'guard' }).success).toBe(false);
    expect(TryCatchErrorValueSchema.safeParse({ message: 'card declined' }).success).toBe(false);
    expect(TryCatchErrorValueSchema.safeParse({ nodeId: 'guard', message: 'x', iteration: -1 }).success).toBe(false);
    expect(TryCatchErrorValueSchema.safeParse({ nodeId: 'guard', message: 'x', iteration: 1.5 }).success).toBe(false);
  });

  // #14954 — `code` (commit c5a7448d5): the engine binds the failing node's
  // platform-classified error code beside `nodeId` / `message`, so a catch
  // region can DISCRIMINATE ("the row is already there" vs "the store is
  // down") by branching on `$error.code` instead of parsing `message`. This
  // schema is a plain `z.object`, so an undeclared key is STRIPPED on any
  // round-trip through it — which is exactly what happened while the engine
  // bound a key the ONE shared shape did not declare. These pins hold the
  // declaration equal to the binding.
  it('preserves `code` on a round-trip — the key the engine binds is declared, not stripped', () => {
    const input = { nodeId: 'create', message: 'create_record(order) failed: duplicate', code: 'DUPLICATE_RECORD' };
    const value = TryCatchErrorValueSchema.parse(input);
    expect(value.code).toBe('DUPLICATE_RECORD');
    // The WHOLE object, not one key: a plain `z.object` strips silently, so
    // only equality of the parsed value with its input proves nothing was lost.
    expect(value).toEqual(input);
  });

  it('`code` is optional — absent means "no classified code", and the key is absent, not `undefined`', () => {
    const value = TryCatchErrorValueSchema.parse({ nodeId: 'guard', message: 'card declined' });
    expect(value.code).toBeUndefined();
    expect(Object.keys(value)).not.toContain('code');
    // Row identity and code compose: a loop-bound duplicate carries both.
    const both = { nodeId: 'create', message: 'dup', code: 'DUPLICATE_RECORD', iteration: 1, item: { id: 'r2' } };
    expect(TryCatchErrorValueSchema.parse(both)).toEqual(both);
  });

  it('`code` is an OPEN string, not a closed enum — a third-party or tenant-authored code parses (ADR-0112 D3/D4)', () => {
    // `NodeExecutor` is third-party-registrable and the code vocabulary is
    // `StandardErrorCode` ∪ registered ledger codes ∪ tenant-authored codes,
    // so a closed type would be false the moment anyone registers an executor.
    // Narrowing this key to `StandardErrorCode` is the documented wrong move.
    expect(TryCatchErrorValueSchema.parse({ nodeId: 'acme', message: 'x', code: 'ACME_RATE_LIMITED' }).code).toBe('ACME_RATE_LIMITED');
    expect(TryCatchErrorValueSchema.parse({ nodeId: 'acme', message: 'x', code: 'DUPLICATE' }).code).toBe('DUPLICATE');
    // Open in VALUE, not in TYPE: a non-string `code` is refused AT the key.
    const refused = TryCatchErrorValueSchema.safeParse({ nodeId: 'guard', message: 'x', code: 42 });
    expect(refused.success).toBe(false);
    expect(refused.error!.issues[0]!.path).toEqual(['code']);
    expect(refused.error!.issues[0]!.code).toBe('invalid_type');
  });

  it('preserves `userMessage` and `innerRefusal`, and both are optional', () => {
    const refused = {
      nodeId: 'guard', message: "Node 'w' failed: update_record(deal) failed: Name is reserved", userMessage: 'Name is reserved',
      innerRefusal: { code: 'VALIDATION_FAILED' as const, message: 'Name is reserved' },
    };
    expect(TryCatchErrorValueSchema.parse(refused)).toEqual(refused);
    expect(Object.keys(TryCatchErrorValueSchema.parse({ nodeId: 'guard', message: 'x' }))).toEqual(['nodeId', 'message']);
  });

  it('`innerRefusal` is the pair a failed run answers: every value FlowInnerRefusalSchema takes or refuses, this does too', () => {
    const pairs: unknown[] = [
      { code: 'UNIQUE_VIOLATION', message: 'taken' },
      { code: 'NOT_A_LEDGER_CODE', message: 'x' },
      { code: 'VALIDATION_FAILED' },
      { message: 'x' },
    ];
    for (const innerRefusal of pairs) {
      expect(TryCatchErrorValueSchema.safeParse({ nodeId: 'guard', message: 'x', innerRefusal }).success)
        .toBe(FlowInnerRefusalSchema.safeParse(innerRefusal).success);
    }
    expect(Object.keys(TryCatchErrorValueSchema.shape.innerRefusal.unwrap().shape)).toEqual(Object.keys(FlowInnerRefusalSchema.shape));
  });

  it('the describe text documents `code` — on the value and on `errorVariable` — so the reference page renders it', () => {
    // `content/docs/references/automation/control-flow.mdx` is generated from
    // these descriptions; this pins the prose the page renders rather than the
    // page (which `check:docs` holds equal to the schema).
    const opts = { target: 'draft-2020-12', io: 'input', unrepresentable: 'any' } as const;
    const value = z.toJSONSchema(TryCatchErrorValueSchema, opts) as { properties?: Record<string, { description?: string }> };
    expect(value.properties?.code?.description).toContain('ADR-0112');
    expect(value.properties?.code?.description).toContain('not a closed enum');
    expect(value.properties?.code?.description).toContain('"nothing failed"');
    const config = z.toJSONSchema(TryCatchConfigSchema, opts) as { properties?: Record<string, { description?: string }> };
    expect(config.properties?.errorVariable?.description).toContain('`code`');
    expect(config.properties?.errorVariable?.description).toContain('$error.code');
  });
});

// The sibling-guard question the batch was dispatched to answer: does closing
// the key gate collide with `validateControlFlow`, which has validated these
// same regions structurally since ADR-0031?
//
// The two are no longer disjoint, and since #16134 that is deliberate: the
// schema rejects undeclared KEYS *and* one structural fact — a duplicate node
// id — while the analysis rejects malformed STRUCTURE (single-entry /
// single-exit / acyclic), which no key check can decide. They meet at two
// seams. The canonical statement of that division is the `control-flow.zod.ts`
// docblock as #16835 left it (`c3ce76c210`); this block follows it rather than
// restating the boundary independently.
//
// The cases below pin the **#4001** seam only: `validateControlFlow`
// `safeParse`s each region slot before analyzing it, so that parse is also
// where a region's undeclared key surfaces. That seam duplicated nothing and
// removed nothing — the guard's structural prose is untouched, and it simply
// stopped silently repairing its own input before judging it.
//
// The **#16134** seam is pinned elsewhere: `FlowSchema`'s `superRefine` holds
// ONE node-id space across the top-level `nodes[]` and every region body,
// judged at every depth `collectFlowGraphs` walks, and past
// `MAX_REGION_DEPTH` (32) `analyzeRegion`'s own `duplicate node id` line is
// the only refusal of a within-region duplicate. `flow.test.ts`'s
// `the seam at MAX_REGION_DEPTH` case pins that hand-off.
describe('validateControlFlow and the unknown-key gate meet at the region-slot seam', () => {
  const flowWith = (cfg: Record<string, unknown>, type = LOOP_NODE_TYPE) =>
    ({ nodes: [{ ...node('c1', type), config: cfg }] } as never);

  it('STRUCTURE errors are still reported by the guard, in the guard\'s own words', () => {
    // Two entries / two exits — a key gate cannot see this, and the message
    // must stay the analysis\'s, not the schema\'s.
    expect(() => validateControlFlow(flowWith({
      collection: { dialect: 'cel', source: 'items' }, body: { nodes: [node('a'), node('b')], edges: [] },
    }))).toThrow(/single-entry/);
  });

  it('KEY errors now surface through that same guard, carrying the schema\'s prose', () => {
    let message = '';
    try {
      validateControlFlow(flowWith({
        collection: { dialect: 'cel', source: 'items' }, body: { nodes: [node('a')], edges: [], name: 'inner' },
      }));
    } catch (e) { message = (e as Error).message; }

    // The guard's own framing (which region, which container) …
    expect(message).toContain("loop 'c1' body");
    expect(message).toContain('invalid region');
    // … wrapping the schema's prescription, rather than replacing it.
    expect(message).toContain('A region is not named');
  });

  it('a PARALLEL BRANCH keeps its `name` — the slot picks the branch schema, and now it must', () => {
    // `regionSlotsOf` parses `branches[]` as `ParallelBranchSchema` and every
    // other slot as `FlowRegionSchema`. That used to be a fidelity choice (the
    // region schema would have STRIPPED `name`); with both strict it is a
    // correctness one — the region schema would REJECT a legal branch. Pinned
    // because the two schemas now differ by a rejection, not by a silent drop.
    expect(() => validateControlFlow(flowWith({
      branches: [
        { name: 'left', nodes: [node('a')], edges: [] },
        { name: 'right', nodes: [node('b')], edges: [] },
      ],
    }, PARALLEL_NODE_TYPE))).not.toThrow();

    // …and the region schema really would have refused it — the anti-vacuity
    // half, so this test cannot pass because `name` became universally legal.
    expect(FlowRegionSchema.safeParse({ name: 'left', nodes: [node('a')], edges: [] }).success).toBe(false);
  });

  it('the guard still ignores legacy flat-graph loops (no region to key-check)', () => {
    expect(() => validateControlFlow(flowWith({ collection: { dialect: 'cel', source: 'items' }, iteratorVariable: 'x' }))).not.toThrow();
  });

  it('nested regions are key-checked at depth, like the structural check', () => {
    let message = '';
    try {
      validateControlFlow(flowWith({
        collection: { dialect: 'cel', source: 'outer' },
        body: {
          nodes: [{
            ...node('inner', TRY_CATCH_NODE_TYPE),
            config: { try: { nodes: [node('x')], edges: [], label: 'oops' } },
          }],
          edges: [],
        },
      }));
    } catch (e) { message = (e as Error).message; }
    expect(message).toContain("loop 'c1' body → try_catch 'inner' try");
    expect(message).toContain('A region is not labelled');
  });
});

// ─── [#29719] The refusal carries the container's location as data ─────────
//
// `validateControlFlow` throws a `FlowRegionShapeError` at each of its three
// throw sites: the container's `path` (spelled as `collectFlowGraphs`'
// `FlowGraph.path`, plus `['nodes', i]`) and its `nodeId` ride on the error,
// so a reader such as the `flow-region-shape-invalid` lint rule anchors the
// fault without parsing the sentence. The sentence itself is unchanged: each
// case pins the engine's own words literally and derives only the part a
// judge it calls (Zod, `analyzeRegion`) words.
describe('validateControlFlow throws FlowRegionShapeError with the container path and id', () => {
  const refusalOf = (flow: unknown): FlowRegionShapeError => {
    try {
      validateControlFlow(flow as never);
    } catch (err) {
      expect(err).toBeInstanceOf(FlowRegionShapeError);
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).name).toBe('FlowRegionShapeError');
      return err as FlowRegionShapeError;
    }
    throw new Error('expected validateControlFlow to refuse the flow');
  };
  /** The path's graph half must be a path `collectFlowGraphs` hands out — one spelling. */
  const expectGraphPathSpelling = (flow: unknown, path: readonly (string | number)[]) => {
    const graphPaths = collectFlowGraphs(flow as never).map((g) => JSON.stringify(g.path));
    expect(path.slice(-2)[0]).toBe('nodes');
    expect(graphPaths).toContain(JSON.stringify(path.slice(0, -2)));
  };
  const loopCfg = (body: unknown) => ({ collection: { dialect: 'cel', source: 'items' }, iteratorVariable: 'item', body });
  const twoStep = { nodes: [node('a'), node('b')], edges: [edge('e1', 'a', 'b')] };

  it('an invalid region (the region schema refuses it): a top-level try_catch', () => {
    const tryRegion = { nodes: [node('a')], edges: [], bogus: true };
    const flow = { nodes: [node('start', 'start'), { ...node('tc', TRY_CATCH_NODE_TYPE), config: { try: tryRegion } }] };
    const err = refusalOf(flow);
    expect(err.path).toEqual(['nodes', 1]);
    expect(err.nodeId).toBe('tc');
    const issues = FlowRegionSchema.safeParse(tryRegion).error!.issues.map((i) => i.message).join('; ');
    expect(err.message).toBe(`try_catch 'tc' try: invalid region — ${issues}`);
    expectGraphPathSpelling(flow, err.path);
  });

  it('a region analysis error: a loop nested in a parallel branch', () => {
    const body = { nodes: [node('x'), node('y')], edges: [] }; // two entries, two exits
    const flow = {
      nodes: [
        node('start', 'start'),
        {
          ...node('fan', PARALLEL_NODE_TYPE),
          config: {
            branches: [
              twoStep,
              { nodes: [node('c'), { ...node('sweep', LOOP_NODE_TYPE), config: loopCfg(body) }], edges: [edge('e2', 'c', 'sweep')] },
            ],
          },
        },
      ],
    };
    const err = refusalOf(flow);
    expect(err.path).toEqual(['nodes', 1, 'config', 'branches', 1, 'nodes', 1]);
    expect(err.nodeId).toBe('sweep');
    expect(err.message).toBe(
      `parallel 'fan' branch 1 → loop 'sweep' body: ${analyzeRegion(body as never).errors.join('; ')}`,
    );
    expect(err.message.startsWith("parallel 'fan' branch 1 → loop 'sweep' body: region must be single-entry but has 2: x, y; ")).toBe(true);
    expectGraphPathSpelling(flow, err.path);
  });

  it('a parallel block with fewer than 2 branches, at the top level', () => {
    const flow = { nodes: [{ ...node('p', PARALLEL_NODE_TYPE), config: { branches: [twoStep] } }] };
    const err = refusalOf(flow);
    expect(err.path).toEqual(['nodes', 0]);
    expect(err.nodeId).toBe('p');
    expect(err.message).toBe("parallel 'p': a parallel block needs at least 2 branches");
    expectGraphPathSpelling(flow, err.path);
  });

  it('the nested case: a one-branch parallel inside a try region, whose sentence names no scope', () => {
    const flow = {
      nodes: [
        node('start', 'start'),
        {
          ...node('guard', TRY_CATCH_NODE_TYPE),
          config: {
            try: {
              nodes: [{ ...node('fan', PARALLEL_NODE_TYPE), config: { branches: [{ nodes: [node('only_step')], edges: [] }] } }],
              edges: [],
            },
            catch: { nodes: [node('catch_step')], edges: [] },
          },
        },
      ],
    };
    const err = refusalOf(flow);
    // The sentence the draft-publish verdict pins, byte for byte.
    expect(err.message).toBe("parallel 'fan': a parallel block needs at least 2 branches");
    expect(err.path).toEqual(['nodes', 1, 'config', 'try', 'nodes', 0]);
    expect(err.nodeId).toBe('fan');
    expectGraphPathSpelling(flow, err.path);
  });

  it('the index is the RAW list\'s: a dropped non-record member does not renumber the container', () => {
    // `collectFlowGraphs` hands out `nodes` without the `null`, while
    // `FlowGraph.path` keeps indexing the raw list; the container's index follows
    // `path`, so it reads 2 here, not 1.
    const flow = { nodes: [node('start', 'start'), null, { ...node('p', PARALLEL_NODE_TYPE), config: { branches: [twoStep] } }] };
    const err = refusalOf(flow);
    expect(err.path).toEqual(['nodes', 2]);
    expect(err.nodeId).toBe('p');
  });
});
