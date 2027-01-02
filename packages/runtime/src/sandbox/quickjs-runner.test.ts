// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 30 — spawns the real producer once per single-cause fixture: 122 cases on real QuickJS sandboxes, the slowest being bodies that fill the default memory limit (up to 1.6 s) and real waits that are their subject (600 ms and 500 ms host awaits, 250 ms CPU budgets spent by busy loops, wall-ceiling rollbacks); CI reading 19.9 s for 121 of them (run 52159335650, Test Core shard log) and 14.7 s in a local run of all; the CI reading x 1.25, rounded up

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TRANSACTION_UNSUPPORTED_CODE } from '@objectstack/objectql';
import { QuickJSContext, RELEASE_SYNC } from 'quickjs-emscripten';
import { configureJobWorkerEntry } from './quickjs-job-worker-host.js';
import { QuickJSScriptRunner, SandboxError, isHostRelayedSandboxError, isRunnerOwnFault, safeJsonStringify } from './quickjs-runner.js';
import type { ScriptContext, ScriptRunOptions } from './script-runner.js';

// A pass-through spy on module construction, for the ADR-0102 isolation pin at
// the end of this file: it records every module the runner builds and the
// variant it was built from, and changes nothing else.
const built = vi.hoisted(() => [] as Array<{ variant: unknown; memory: () => unknown }>);
vi.mock('quickjs-emscripten', async (importOriginal) => {
  const real = await importOriginal<typeof import('quickjs-emscripten')>();
  return {
    ...real,
    newQuickJSWASMModule: async (...args: Parameters<typeof real.newQuickJSWASMModule>) => {
      const mod = await real.newQuickJSWASMModule(...args);
      built.push({ variant: args[0], memory: () => mod.getWasmMemory() });
      return mod;
    },
  };
});

// Generous hook budget: these tests exercise sandbox *behaviour*, not the stock
// 250ms hook budget. Every invocation compiles a fresh WASM module, and nested
// hooks compile another one inside the parent's budget — on a loaded CI machine
// that fixed cost alone can blow 250ms and flake (e.g. "hook 'lvl4' exceeded
// timeout of 250ms"). Tests that ARE about the default budget use
// `defaultRunner` below.
const runner = new QuickJSScriptRunner({ hookTimeoutMs: 10_000 });
const hookOpts: ScriptRunOptions = { origin: { kind: 'hook', name: 't' } };
const actionOpts: ScriptRunOptions = { origin: { kind: 'action', name: 't' } };

function ctx(over: Partial<ScriptContext> = {}): ScriptContext {
  return { input: {}, ...over };
}

describe('QuickJSScriptRunner — L1 expression', () => {
  it('evaluates a numeric expression', async () => {
    const r = await runner.evalExpression(
      { language: 'expression', source: '1 + 2 * 3' },
      ctx(),
      hookOpts,
    );
    expect(r.value).toBe(7);
  });

  it('evaluates against ctx.input via the wrapper', async () => {
    const r = await runner.run(
      { language: 'expression', source: '40 + 2' },
      ctx({ input: { x: 1 } }),
      hookOpts,
    );
    expect(r.value).toBe(42);
  });
});

describe('QuickJSScriptRunner — L2 hook script', () => {
  it('mutates ctx.input via JSON return', async () => {
    // Hook style: read ctx.input, return modified shape.
    const r = await runner.runScript(
      {
        language: 'js',
        source: 'return { ok: true, doubled: ctx.input.n * 2 };',
        capabilities: [],
      },
      ctx({ input: { n: 21 } }),
      hookOpts,
    );
    expect(r.value).toEqual({ ok: true, doubled: 42 });
  });

  it('respects the timeoutMs cap (CPU budget)', async () => {
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: 'while (true) {}',
          capabilities: [],
          timeoutMs: 50,
        },
        ctx(),
        hookOpts,
      ),
    ).rejects.toThrow(/CPU budget of 50ms/);
  });

  it('rejects use of api.read without capability', async () => {
    let called = 0;
    const api = {
      object: (n: string) => ({
        count: (..._args: unknown[]) => {
          called++;
          return 1;
        },
      }),
    };
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: "return ctx.api.object('opportunity').count({ a: ctx.input.id });",
          capabilities: [], // no api.read
        },
        ctx({ input: { id: 'x' }, api }),
        hookOpts,
      ),
    ).rejects.toThrow(/api\.read/);
    expect(called).toBe(0);
  });

  it('allows api.read when capability is granted', async () => {
    const api = {
      object: (_n: string) => ({
        count: (_filter: unknown) => 7,
      }),
    };
    const r = await runner.runScript(
      {
        language: 'js',
        source: "return ctx.api.object('o').count({ x: 1 });",
        capabilities: ['api.read'],
      },
      ctx({ input: {}, api }),
      hookOpts,
    );
    expect(r.value).toBe(7);
  });

  it('rejects log calls without log capability', async () => {
    // Four members since #7661 — see `ScriptContext['log']`.
    const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} };
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: "ctx.log.info('hi'); return 1;",
          capabilities: [],
        },
        ctx({ log }),
        hookOpts,
      ),
    ).rejects.toThrow(/'log'/);
  });

  it('crypto.uuid requires capability', async () => {
    await expect(
      runner.runScript(
        { language: 'js', source: 'return ctx.crypto.randomUUID();', capabilities: [] },
        ctx(),
        hookOpts,
      ),
    ).rejects.toThrow(/crypto\.uuid/);

    const r = await runner.runScript(
      { language: 'js', source: 'return ctx.crypto.randomUUID();', capabilities: ['crypto.uuid'] },
      ctx(),
      hookOpts,
    );
    expect(typeof r.value).toBe('string');
    expect((r.value as string).length).toBeGreaterThanOrEqual(36);
  });

  // ── `crypto.hash` retirement pins (#4391) ─────────────────────────────────
  //
  // `ScriptContext.crypto.hash` was typed on the host seam (and `crypto.hash`
  // was an authorable token, and the CLI inferred it) while `installCtx` wired
  // only `randomUUID`. The type promised a seam that never existed; spec 17
  // removed it rather than implementing it, so nothing may re-declare it
  // without also installing it.

  it('the VM ctx.crypto exposes exactly randomUUID, under ANY grant (#4391)', async () => {
    // The EXECUTABLE pin, and the load-bearing one. It enumerates what
    // `installCtx` actually put on the seam, and it has to: the defect was a
    // member DECLARED on the host seam and never installed, so a type-level
    // assertion reads the declaration — the very artefact that lied — and
    // would have passed green on the broken tree. Only running the sandbox
    // observes what the VM really got. That reason outlives any package's
    // script list.
    //
    // ⚠️ This used to justify itself the other way round — that
    // `@objectstack/runtime` "has no `typecheck` script (it sits in the DEBT
    // table of scripts/check-type-check-coverage.mjs)", so a type-level
    // assertion here "would never be compiled". False on this tree in BOTH
    // halves: the package declares `typecheck`
    // (`tsc --noEmit && pnpm check:test-typecheck`) and holds no DEBT entry,
    // and #14504's `tsconfig.test.json` — which that script NAMES via
    // `check:test-typecheck --project` — puts THIS file in its program
    // (measured with `tsc --listFiles`). The build config still excludes
    // `**/*.test.ts`, which is where the old sentence came from; it stopped
    // being the whole story when the test layer got its own program. A
    // directive here would be LIVE, so the pin below is executable by
    // ARGUMENT, not for want of a compiler.
    //
    // It is deliberately exhaustive rather than `hash`-specific: the defect was
    // a member advertised ahead of its implementation, so ANY new member must
    // come through a review that also updates this list.
    //
    // Every token the enum still offers is granted, so a failure cannot be
    // misread as "the capability simply was not granted".
    const allGrants = ['api.read', 'api.write', 'api.transaction', 'crypto.uuid', 'log'] as const;

    const keys = await runner.runScript(
      {
        language: 'js',
        source: 'return Object.keys(ctx.crypto).sort().join(",");',
        capabilities: [...allGrants],
      },
      ctx(),
      hookOpts,
    );
    expect(keys.value).toBe('randomUUID');

    // And the specific regression: no hash function reachable by any spelling.
    const typeofHash = await runner.runScript(
      {
        language: 'js',
        source: 'return typeof ctx.crypto.hash;',
        capabilities: [...allGrants],
      },
      ctx(),
      hookOpts,
    );
    expect(typeofHash.value).toBe('undefined');
  });

  it('ScriptContext.crypto declares randomUUID and nothing else (#4391)', () => {
    // Compile-time companion to the pin above, and it is LIVE — not dormant.
    // This sentence used to read "DORMANT today (runtime is not typechecked)",
    // which contradicts the correction 50 lines above it and is FALSE on this
    // tree: `@objectstack/runtime` declares
    // `typecheck` = `tsc --noEmit && pnpm check:test-typecheck`, holds no DEBT
    // entry, and #14504's `tsconfig.test.json` — which that script NAMES via
    // `check:test-typecheck --project` — puts THIS file in its program
    // (measured with `tsc --listFiles`). It is kept because re-declaring the
    // type without an implementation is the exact defect #4391 removed, and
    // this is where the next reader will look for that rule.
    type CryptoSeam = NonNullable< ScriptContext['crypto'] >;
    type ExtraMembers = Exclude< keyof CryptoSeam, 'randomUUID' >;
    const extraMembers: ExtraMembers[] = [];
    expect(extraMembers).toEqual([]);
  });

  // ── the `ctx.api` surface, and `sudo`'s absence from it (#14010) ─────────
  //
  // Same defect shape as the `crypto.hash` pins above, one layer out: a member
  // that is REAL on the host object and simply not marshalled into the VM.
  // `buildSandboxApi` (runtime/src/sandbox/body-runner.ts) hands a hook body the
  // engine's own `ScopedContext`, which HAS `sudo()` (objectql/src/engine.ts);
  // `installCtx` then rebuilds a VM-side `ctx.api` carrying `object` and the
  // transaction surface only. So the same handler source passes a native
  // `hook.handler(ctx)` test and TypeErrors once the build lowers it into a
  // body - and under a hook's default `onError: 'abort'` that aborts the
  // triggering write. Green tests, dead feature.
  //
  // This pin is the ABSENCE, recorded. It is not an argument that the absence
  // is wrong: putting privilege escalation on the documented body surface is a
  // maintainer call (`packages/spec/src/contracts/scoped-context.ts` says so in
  // as many words), and a hook has no declared `runAs` to authorize it with.
  // What the absence must never again be is UNDECLARED - it was documented as
  // working, and `os build` lowered handlers into it.

  it('the VM ctx.api exposes exactly object + the transaction surface, under ANY grant (#14010)', async () => {
    const allGrants = ['api.read', 'api.write', 'api.transaction', 'crypto.uuid', 'log'] as const;
    // A host api that DOES carry sudo - the real ScopedContext does, so this is
    // the production shape, not a stripped-down double. Any leak of the host
    // object into the VM would show up here as an extra key.
    const api = {
      object: (_n: string) => ({ count: () => 1 }),
      sudo: () => ({ object: (_n: string) => ({ update: () => 1 }) }),
    };

    const keys = await runner.runScript(
      {
        language: 'js',
        source: 'return Object.keys(ctx.api).sort().join(",");',
        capabilities: [...allGrants],
      },
      ctx({ api }),
      hookOpts,
    );
    // Exhaustive on purpose, exactly like the ctx.crypto pin: a new member has
    // to come through a review that also updates this list.
    expect(keys.value).toBe('__txBegin,__txCommit,__txRollback,object,transaction');

    // The specific regression, and the reason the host double above carries a
    // real `sudo`: the member is NOT missing upstream, it stops at the VM
    // boundary. A body cannot reach it by any spelling.
    const typeofSudo = await runner.runScript(
      {
        language: 'js',
        source: 'return typeof ctx.api.sudo;',
        capabilities: [...allGrants],
      },
      ctx({ api }),
      hookOpts,
    );
    expect(typeofSudo.value).toBe('undefined');
  });

  it('a body calling ctx.api.sudo() throws, and the message names NOTHING (#14010)', async () => {
    // The runtime half of the story the CLI now refuses to lower
    // (`extract-hook-body.ts` FORBIDDEN_PATTERNS). Two things are pinned, and
    // the second is why the refusal cannot live only here:
    //
    //   1. It THROWS rather than silently no-opping. That much is good: a
    //      silent drop would leave the computed column null for the life of
    //      the app (the failure mode `hook-api-update-readonly-field` exists
    //      to catch), whereas a throw is at least visible.
    //   2. The message is `TypeError: not a function` — QuickJS names neither
    //      the member nor the receiver, so the one diagnostic production gets
    //      identifies no member, no file and no line. Under a hook's default
    //      `onError: 'abort'` this arrives as an unrelated SAVE being refused,
    //      and nothing in it points at `sudo`.
    //
    // A message this blind cannot be the place an author learns the rule,
    // which is the argument for refusing at BUILD time, where the reason can
    // be spelled out and the handler can still be routed to a runtime that
    // supports it. This assertion is deliberately written against what QuickJS
    // actually emits: if a future runner starts naming the member, that is an
    // improvement and this pin should be updated to demand it.
    let elevated = 0;
    const api = {
      object: (_n: string) => ({ update: () => 1 }),
      sudo: () => {
        elevated++;
        return { object: (_n: string) => ({ update: () => 1 }) };
      },
    };
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: "await ctx.api.sudo().object('crm_account').update({ grade: 'A' }); return 1;",
          capabilities: ['api.read', 'api.write'],
        },
        ctx({ api }),
        hookOpts,
      ),
    ).rejects.toThrow(/TypeError: not a function/);
    // And the host's real sudo was never reached through the VM — the failure
    // is the marshalling boundary, not a broken host double.
    expect(elevated).toBe(0);
  });

  it('reports script-thrown errors with origin name', async () => {
    await expect(
      runner.runScript(
        { language: 'js', source: "throw new Error('bad');", capabilities: [] },
        ctx(),
        { origin: { kind: 'hook', name: 'oops' } },
      ),
    ).rejects.toThrow(/hook 'oops'/);
  });

  it('exposes the clean business message via SandboxError.innerMessage', async () => {
    // `.message` keeps the `<kind> '<name>' threw: …` debug wrapper for logs;
    // `.innerMessage` is the plain business message (no wrapper, no `Error: `
    // name prefix) that the HTTP layer surfaces to end users.
    const err = await runner
      .runScript(
        { language: 'js', source: "throw new Error('线索信息不完整');", capabilities: [] },
        ctx(),
        { origin: { kind: 'action', name: 'lead_apply_convert' } },
      )
      .then(() => null, (e) => e as SandboxError);
    expect(err).toBeInstanceOf(SandboxError);
    expect(err!.message).toContain("action 'lead_apply_convert' threw:");
    expect(err!.innerMessage).toBe('线索信息不完整');
  });

  it('marshals ctx.input containing a circular Timeout handle without crashing (#2674)', async () => {
    // A live setInterval handle links back on itself
    // (Timeout._idlePrev -> TimersList._idleNext -> …). Naive JSON.stringify
    // over ctx would throw "Converting circular structure to JSON" and take the
    // hook down. The runner must strip the back-edge and run the body.
    const timer = setInterval(() => {}, 1_000);
    try {
      const r = await runner.runScript(
        {
          language: 'js',
          source: 'return { ok: true, n: ctx.input.n };',
          capabilities: [],
        },
        ctx({ input: { n: 5, timer } as unknown as Record<string, unknown> }),
        hookOpts,
      );
      expect(r.value).toEqual({ ok: true, n: 5 });
    } finally {
      clearInterval(timer);
    }
  });

  it('marshals a BigInt in ctx.input by coercing to string rather than throwing', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source: 'return { big: ctx.input.big };',
        capabilities: [],
      },
      ctx({ input: { big: 42n } as unknown as Record<string, unknown> }),
      hookOpts,
    );
    expect(r.value).toEqual({ big: '42' });
  });
});

describe('safeJsonStringify — an object is dropped only when it is its own ancestor', () => {
  const written = (v: unknown): any => JSON.parse(safeJsonStringify(v));

  it('writes a record two rows share in both rows, and once more where it is nested deeper', () => {
    const w = { id: 1, site: { code: 'A' } };
    expect(safeJsonStringify([{ w }, { w }])).toBe('[{"w":{"id":1,"site":{"code":"A"}}},{"w":{"id":1,"site":{"code":"A"}}}]');
    expect(written([{ w }, { w }, { deep: [w, w] }])).toEqual([{ w }, { w }, { deep: [w, w] }]);
  });

  it('drops a true cycle at the back-edge, on every path that reaches it', () => {
    const parent: Record<string, unknown> = { id: 'p' };
    const child: Record<string, unknown> = { id: 'c', parent };
    parent.children = [child];
    // `null` is what JSON writes for a dropped array member.
    expect(written([parent, parent])).toEqual([
      { id: 'p', children: [{ id: 'c' }] },
      { id: 'p', children: [{ id: 'c' }] },
    ]);
    expect(written(child)).toEqual({ id: 'c', parent: { id: 'p', children: [null] } });
  });

  it('writes a shared bigint, date, null-prototype row, class-instance row and class-instance cell in every row', () => {
    class Cell { constructor(readonly low: number) {} }
    class Row { constructor(readonly parent: unknown) {} }
    const at = new Date(0);
    const bare = Object.assign(Object.create(null), { n: 9n, at, cell: new Cell(7) });
    const row = { n: '9', at: at.toISOString(), cell: { low: 7 } };
    expect(written([{ bare }, { bare }])).toEqual([{ bare: row }, { bare: row }]);
    const plain = { id: 1 };
    const shared = new Row(plain);
    expect(written({ a: shared, b: shared })).toEqual({ a: { parent: plain }, b: { parent: plain } });
    expect(written([new Row(plain), new Row(plain)])).toEqual([{ parent: plain }, { parent: plain }]);
  });

  it('writes what a host object links to once, so linked host objects cost their number and not their paths', () => {
    // Timers of one duration are linked in one list, each to its neighbours: a
    // host object in every sense (#2674). Written along every path, the list
    // costs twice; the requests of one HTTP agent grow with the square.
    class Host { links: Host[] = []; }
    const hosts = Array.from({ length: 8 }, () => new Host());
    for (const h of hosts) h.links = hosts.filter((o) => o !== h);
    // Every path through 8 fully linked objects is over 10,000 of them.
    expect(safeJsonStringify({ host: hosts[0] }).length).toBeLessThan(2_000);

    // A duration nothing else here uses: vitest's own 60,000 ms test timer would stand in the same list.
    const timers = Array.from({ length: 50 }, () => setTimeout(() => {}, 59_993));
    try {
      const starts = safeJsonStringify({ timer: timers[25] }).split('"_idleStart"').length - 1;
      expect(starts).toBeGreaterThan(0);
      expect(starts).toBeLessThanOrEqual(timers.length);
    } finally {
      timers.forEach(clearTimeout);
    }
  });
});

describe('QuickJSScriptRunner — L2 action script', () => {
  it('receives an object two parameters share under both, and returns one it uses twice in both places', async () => {
    const item = { id: 'i1', price: 3 };
    const r = await runner.runScript(
      { language: 'js', source: 'const one = { n: 1 }; return { ids: input.lines.map((l) => l.item && l.item.price), first: one, second: one };', capabilities: [] },
      { input: { lines: [{ item }, { item }, { item }] } },
      actionOpts,
    );
    expect(r.value).toEqual({ ids: [3, 3, 3], first: { n: 1 }, second: { n: 1 } });
  });

  it('runs a source that ends in a line comment, as a hook and as an action', async () => {
    const source = 'return ctx.input.a + 1;\n// done';
    for (const kind of ['hook', 'action'] as const) {
      const r = await runner.runScript({ language: 'js', source, capabilities: [] }, { input: { a: 1 } }, { origin: { kind, name: 'x' } });
      expect(r.value).toBe(2);
    }
  });

  it('passes input as the first argument and returns a value', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source: 'return { sum: input.a + input.b, who: ctx.user?.id };',
        capabilities: [],
      },
      { input: { a: 2, b: 3 }, user: { id: 'u1' } },
      actionOpts,
    );
    expect(r.value).toEqual({ sum: 5, who: 'u1' });
  });
});

// `ctx.record` is a read-only pre-fetched snapshot: nothing writes it back, so
// every write to it is discarded — for a DECLARED field exactly as much as for
// an unknown one, which is what made #4345 a false-completion trap rather than
// a typo. The engine cannot make the write land (that is the action's `ctx.api`
// channel), but it can refuse to lose it in silence.
describe('QuickJSScriptRunner — ctx.record writes are recorded, not silently dropped (#4345)', () => {
  const record = { id: 'deal_1', stage: 'negotiation', amount: 100 };

  it('reports no dropped writes when the context carries no record', async () => {
    const r = await runner.runScript(
      { language: 'js', source: 'return { ok: true };', capabilities: [] },
      ctx(),
      actionOpts,
    );
    // Distinct from `[]`: no snapshot existed, so no recorder was installed.
    expect(r.droppedRecordWrites).toBeUndefined();
  });

  it('reports an empty write set when the record is only read', async () => {
    const r = await runner.runScript(
      { language: 'js', source: 'return { stage: ctx.record.stage };', capabilities: [] },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    expect(r.value).toEqual({ stage: 'negotiation' });
    expect(r.droppedRecordWrites).toEqual([]);
  });

  it('records a plain property write — and the host snapshot is untouched', async () => {
    const host = { ...record };
    const r = await runner.runScript(
      { language: 'js', source: "ctx.record.stage = 'won'; return { ok: true };", capabilities: [] },
      ctx({ record: host }),
      actionOpts,
    );
    // The action still "succeeds" — that is the trap, and the report is the fix.
    expect(r.value).toEqual({ ok: true });
    expect(r.droppedRecordWrites).toEqual(['stage']);
    expect(host.stage).toBe('negotiation');
  });

  it('forwards the write inside the VM so a body using the snapshot as scratch stays coherent', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source: 'ctx.record.amount = ctx.record.amount * 2; return { amount: ctx.record.amount };',
        capabilities: [],
      },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    expect(r.value).toEqual({ amount: 200 });
    expect(r.droppedRecordWrites).toEqual(['amount']);
  });

  it('sees what static analysis cannot: computed keys, Object.assign, aliases, delete', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source:
          "var k = 'st' + 'age'; ctx.record[k] = 'won';" +
          "Object.assign(ctx.record, { amount: 1 });" +
          'var alias = ctx.record; alias.owner = "u1";' +
          'delete ctx.record.id;' +
          'return { ok: true };',
        capabilities: [],
      },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    // First-write order, deduplicated.
    expect(r.droppedRecordWrites).toEqual(['stage', 'amount', 'owner', 'id']);
  });

  it('catches a WHOLESALE replacement, and keeps recording afterwards', async () => {
    // `ctx.record = {…}` would swap a bare proxy out and silence every later
    // write — the one shape where the recorder could go quiet exactly when the
    // author was most confident they had persisted. The accessor reports the
    // replacement's own keys, which is what the author believed they wrote.
    const r = await runner.runScript(
      {
        language: 'js',
        source: "ctx.record = { stage: 'won', amount: 9 }; ctx.record.owner = 'u1'; return { ok: true };",
        capabilities: [],
      },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    expect(r.value).toEqual({ ok: true });
    expect(r.droppedRecordWrites).toEqual(['stage', 'amount', 'owner']);
  });

  it('reports a non-object replacement without inventing field names', async () => {
    const r = await runner.runScript(
      { language: 'js', source: 'ctx.record = null; return null;', capabilities: [] },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    expect(r.droppedRecordWrites).toEqual(['(whole record replaced)']);
  });

  it('keeps the snapshot readable through the accessor', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source: 'return { keys: Object.keys(ctx.record).sort(), stage: ctx.record.stage };',
        capabilities: [],
      },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    expect(r.value).toEqual({ keys: ['amount', 'id', 'stage'], stage: 'negotiation' });
    expect(r.droppedRecordWrites).toEqual([]);
  });

  it('reports each field once however often it is rewritten', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source: "ctx.record.stage = 'a'; ctx.record.stage = 'b'; ctx.record.stage = 'c'; return null;",
        capabilities: [],
      },
      ctx({ record: { ...record } }),
      actionOpts,
    );
    expect(r.droppedRecordWrites).toEqual(['stage']);
  });

  // A write is only DEAD if the snapshot never leaves the body as a value.
  // These four all LAND, so reporting them would be a false statement about the
  // stored record — worse than saying nothing.
  describe('a write whose snapshot escapes is live, and stays unreported', () => {
    const api = { object: () => ({ update: async (d: unknown) => d }) };
    const live = (source: string) =>
      runner.runScript(
        { language: 'js', source, capabilities: ['api.write'] },
        ctx({ record: { ...record }, api }),
        actionOpts,
      );

    it('handed to ctx.api as the payload — the canonical live shape', async () => {
      const r = await live("ctx.record.stage = 'won'; await ctx.api.object('d').update(ctx.record); return null;");
      expect(r.droppedRecordWrites).toEqual([]);
    });

    it('copied out of the body', async () => {
      const r = await live("ctx.record.stage = 'won'; return { patch: Object.assign({}, ctx.record) };");
      expect(r.droppedRecordWrites).toEqual([]);
    });

    it('returned whole', async () => {
      const r = await live("ctx.record.stage = 'won'; return ctx.record;");
      expect(r.droppedRecordWrites).toEqual([]);
    });

    it('serialised', async () => {
      const r = await live("ctx.record.stage = 'won'; return { n: JSON.stringify(ctx.record).length };");
      expect(r.droppedRecordWrites).toEqual([]);
    });

    it('but a property READ does not rescue the write', async () => {
      // Reading `ctx.record.id` consumes a field, not the object — the
      // assignment still goes nowhere. This is the distinction that keeps the
      // signal alive on real bodies: the showcase's own guard idiom below is
      // exactly this shape.
      const r = await live(
        "var id = ctx.recordId || (ctx.record && ctx.record.id); ctx.record.stage = 'won'; return { id: id };",
      );
      expect(r.droppedRecordWrites).toEqual(['stage']);
    });

    it('and enumerating BEFORE any write leaves the recorder armed', async () => {
      const r = await live("var keys = Object.keys(ctx.record); ctx.record.stage = 'won'; return { n: keys.length };");
      expect(r.droppedRecordWrites).toEqual(['stage']);
    });
  });

  it('leaves the hook path alone — a hook ctx carries no record, so nothing is recorded', async () => {
    const r = await runner.runScript(
      { language: 'js', source: 'ctx.input.total = 1; return null;', capabilities: [] },
      ctx({ input: {} }),
      hookOpts,
    );
    expect(r.droppedRecordWrites).toBeUndefined();
    expect(r.mutatedInput).toEqual({ total: 1 });
  });
});

describe('QuickJSScriptRunner — async host APIs', () => {
  it('awaits Promise return values from host APIs (asyncified)', async () => {
    const api = { object: () => ({ count: async () => 7 }) };
    const r = await runner.runScript(
      {
        language: 'js',
        source: "return await ctx.api.object('o').count({});",
        capabilities: ['api.read'],
      },
      ctx({ api }),
      hookOpts,
    );
    expect(r.value).toBe(7);
  });

  it('propagates rejections from async host APIs as SandboxError', async () => {
    const api = {
      object: () => ({
        count: async () => {
          throw new Error('db is on fire');
        },
      }),
    };
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: "return await ctx.api.object('o').count({});",
          capabilities: ['api.read'],
        },
        ctx({ api }),
        hookOpts,
      ),
    ).rejects.toThrow(/db is on fire/);
  });

  it('captures direct ctx.input mutations into result.mutatedInput', async () => {
    const r = await runner.runScript(
      {
        language: 'js',
        source: "ctx.input.normalized = (ctx.input.raw || '').toUpperCase();",
        capabilities: [],
      },
      { input: { raw: 'abc-9' } },
      hookOpts,
    );
    expect(r.mutatedInput).toMatchObject({ raw: 'abc-9', normalized: 'ABC-9' });
  });
});

// ---------------------------------------------------------------------------
// Nested cross-object writes (#1867).
//
// A hook body that issues an engine write (`ctx.api.object('parent').update`)
// re-enters the sandbox: the host-side write fires the *parent's* hook, which
// runs its own body inside a fresh VM while the child's hook is still in flight.
// The old asyncify host-call model crashed here ("memory access out of bounds"
// — the stack cannot be unwound twice). The deferred-promise + pump model must
// compose any depth of nesting safely.
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — nested sandbox re-entrancy (#1867)', () => {
  it('a host write that re-invokes the runner (parent hook) does not crash and returns correctly', async () => {
    // The parent's afterUpdate hook body, run when the child writes the parent.
    const parentBody = {
      language: 'js' as const,
      source: 'return { parentTouched: true, doubled: (ctx.input.n || 0) * 2 };',
      capabilities: [] as const,
    };
    const api = {
      object: (_n: string) => ({
        update: async (patch: Record<string, unknown>) => {
          // Re-enter the sandbox exactly as the engine does when the parent
          // write fires the parent's own hook body.
          const nested = await runner.run(
            parentBody,
            { input: { n: 21 } } as ScriptContext,
            { origin: { kind: 'hook', name: 'parent_hook' } },
          );
          return { updated: patch, nested: nested.value };
        },
      }),
    };
    const r = await runner.run(
      {
        language: 'js',
        source: "return await ctx.api.object('parent').update({ total: ctx.input.amount });",
        capabilities: ['api.write'],
      },
      ctx({ input: { amount: 100 }, api }),
      { origin: { kind: 'hook', name: 'child_hook' } },
    );
    expect(r.value).toEqual({
      updated: { total: 100 },
      nested: { parentTouched: true, doubled: 42 },
    });
  }, 15000);

  it('survives a multi-level nested write chain (child → parent → grandparent → …)', async () => {
    const makeApi = (depth: number): any => ({
      object: () => ({
        update: async () => {
          if (depth <= 0) return { leaf: true };
          const nested = await runner.run(
            { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'] },
            { input: {}, api: makeApi(depth - 1) } as ScriptContext,
            { origin: { kind: 'hook', name: `lvl${depth}` } },
          );
          return { depth, nested: nested.value };
        },
      }),
    });
    const r = await runner.run(
      { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'] },
      { input: {}, api: makeApi(4) } as ScriptContext,
      { origin: { kind: 'hook', name: 'child' }, timeoutMs: 10000 },
    );
    // Four levels of nesting resolve without a WASM crash.
    expect((r.value as any).nested.nested.nested.nested).toEqual({ leaf: true });
  }, 20000);

  it('runs concurrent nested invocations (fan-out) without cross-VM corruption', async () => {
    const leaf = { language: 'js' as const, source: 'return { leaf: true };', capabilities: [] as const };
    const api: any = {
      object: () => ({
        update: async () => {
          const [a, b, c] = await Promise.all([
            runner.run(leaf, { input: {} } as ScriptContext, { origin: { kind: 'hook', name: 'p1' } }),
            runner.run(leaf, { input: {} } as ScriptContext, { origin: { kind: 'hook', name: 'p2' } }),
            runner.run(leaf, { input: {} } as ScriptContext, { origin: { kind: 'hook', name: 'p3' } }),
          ]);
          return { a: a.value, b: b.value, c: c.value };
        },
      }),
    };
    const r = await runner.run(
      { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'] },
      { input: {}, api } as ScriptContext,
      { origin: { kind: 'hook', name: 'child' }, timeoutMs: 10000 },
    );
    expect(r.value).toEqual({ a: { leaf: true }, b: { leaf: true }, c: { leaf: true } });
  }, 20000);
});

// ---------------------------------------------------------------------------
// Timeout resolution (#1867). The engine default is a FALLBACK, not a hard
// ceiling: a hook body may declare a larger `timeoutMs` (spec allows ≤30s) so a
// legitimate nested-write rollup has room to settle instead of being clamped to
// the 250ms hook default and killed mid-flight.
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — timeout resolution honors body.timeoutMs (#1867)', () => {
  // Pin the hook default to 250ms EXPLICITLY (not the bare stock constructor) so
  // these assertions on the effective budget stay independent of any ambient
  // `OS_SANDBOX_HOOK_TIMEOUT_MS` the environment/CI may set (#3259). They assert
  // the resolution logic — body.timeoutMs vs the runner default — which is
  // identical whether that default came from the built-in constant or an
  // explicit option. (A dedicated suite below covers the env override itself.)
  const defaultRunner = new QuickJSScriptRunner({ hookTimeoutMs: 250 });

  it('honors a hook body timeoutMs above the 250ms hook default', async () => {
    // Host call settles at ~600ms — comfortably past the old 250ms hook cap but
    // within the body's declared 5000ms budget. Must resolve, not time out.
    const api = {
      object: () => ({
        update: async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 600));
          return { ok: true };
        },
      }),
    };
    const r = await defaultRunner.runScript(
      {
        language: 'js',
        source: "return await ctx.api.object('x').update({});",
        capabilities: ['api.write'],
        timeoutMs: 5000,
      },
      ctx({ api }),
      hookOpts, // hook origin → old code hard-capped at 250ms
    );
    expect(r.value).toEqual({ ok: true });
  }, 10000);

  it('applies the 250ms default CPU budget when the body declares no timeoutMs', async () => {
    // A synchronous busy loop burns CPU (unlike a never-settling host call, which
    // is idle and would hit the wall ceiling instead). The error embeds the
    // effective budget — asserting on it proves the 250ms default applied.
    await expect(
      defaultRunner.runScript(
        { language: 'js', source: 'while (true) {}', capabilities: [] },
        ctx(),
        hookOpts,
      ),
    ).rejects.toThrow(/CPU budget of 250ms/);
  }, 10000);

  it('lets a hook body LOWER its CPU budget below the default', async () => {
    await expect(
      defaultRunner.runScript(
        { language: 'js', source: 'while (true) {}', capabilities: [], timeoutMs: 50 },
        ctx(),
        hookOpts,
      ),
    ).rejects.toThrow(/CPU budget of 50ms/);
  }, 10000);
});

// ---------------------------------------------------------------------------
// Env-overridable CPU-budget defaults (#3259 / ADR-0102 D1). `OS_SANDBOX_HOOK_TIMEOUT_MS`
// sets the FALLBACK per-invocation CPU budget for hooks; an explicit constructor
// option still wins over the env, and a body's own timeoutMs still wins over the
// resolved default. A synchronous busy loop (`while(true){}`) burns CPU, so the
// error embeds the RESOLVED budget — asserting on it proves which value applied
// without a flaky wall-clock measurement. Each test constructs its runner AFTER
// setting the env (the constructor reads it once), and the env is saved/restored
// so a CI-wide value doesn't leak in or out.
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — env-overridable CPU-budget defaults (#3259)', () => {
  const HOOK_ENV = 'OS_SANDBOX_HOOK_TIMEOUT_MS';
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env[HOOK_ENV];
    delete process.env[HOOK_ENV];
  });
  afterEach(() => {
    if (saved === undefined) delete process.env[HOOK_ENV];
    else process.env[HOOK_ENV] = saved;
  });

  const runBurn = (r: QuickJSScriptRunner) =>
    r.runScript({ language: 'js', source: 'while (true) {}', capabilities: [] }, ctx(), hookOpts);

  it('falls back to the built-in 250ms CPU budget when the env var is unset', async () => {
    await expect(runBurn(new QuickJSScriptRunner())).rejects.toThrow(/CPU budget of 250ms/);
  }, 10000);

  it('uses OS_SANDBOX_HOOK_TIMEOUT_MS as the default when set', async () => {
    process.env[HOOK_ENV] = '150';
    await expect(runBurn(new QuickJSScriptRunner())).rejects.toThrow(/CPU budget of 150ms/);
  }, 10000);

  it('lets an explicit constructor option win over the env var', async () => {
    process.env[HOOK_ENV] = '150';
    await expect(runBurn(new QuickJSScriptRunner({ hookTimeoutMs: 50 }))).rejects.toThrow(/CPU budget of 50ms/);
  }, 10000);

  it('ignores a non-numeric / non-positive env value and keeps the built-in default', async () => {
    process.env[HOOK_ENV] = 'not-a-number';
    await expect(runBurn(new QuickJSScriptRunner())).rejects.toThrow(/CPU budget of 250ms/);
  }, 10000);
});

// ---------------------------------------------------------------------------
// CPU budget vs wall ceiling (ADR-0102 D1). The two bounds are distinct: CPU
// time bounds a runaway *script*; the wall ceiling bounds a body stuck on a host
// call that never settles. Critically, idle host-await time is NOT charged to the
// CPU budget — the regression that caused the #3259 flake.
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — CPU budget vs wall ceiling (ADR-0102)', () => {
  it('does NOT charge idle host-await time to the CPU budget (#3259 root cause)', async () => {
    // Host settles ~500ms — well past the 250ms CPU budget — but the VM burns ~no
    // CPU while awaiting, so it MUST resolve. The old wall-clock 250ms killed this.
    const api = {
      object: () => ({
        update: async () => {
          await new Promise<void>((resolve) => setTimeout(resolve, 500));
          return { ok: true };
        },
      }),
    };
    const r = new QuickJSScriptRunner({ hookTimeoutMs: 250 });
    const out = await r.runScript(
      { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'] },
      ctx({ api }),
      hookOpts,
    );
    expect(out.value).toEqual({ ok: true });
  }, 10000);

  it('cuts a body stuck on a never-settling host call at the wall ceiling', async () => {
    // CPU budget 250ms is never reached (the VM is idle); wallCeilingMs 300ms —
    // effective ceiling max(300, 250) = 300 — is the backstop that fires.
    const api = { object: () => ({ update: () => new Promise<never>(() => {}) }) };
    const r = new QuickJSScriptRunner({ hookTimeoutMs: 250, wallCeilingMs: 300 });
    await expect(
      r.runScript(
        { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'] },
        ctx({ api }),
        hookOpts,
      ),
    ).rejects.toThrow(/wall-clock ceiling of 300ms/);
  }, 10000);
});

describe('QuickJSScriptRunner — a limit that runs out during the setup of the sandbox', () => {
  const LIMIT = 5_000;
  const BODY = "return 'ran';";
  // Every value the setup marshals and every graft it installs, for its kind.
  const FULL: Record<'job' | 'hook' | 'action', { ctx: ScriptContext; opts?: Partial<ScriptRunOptions> }> = {
    job: { ctx: { input: { a: 1 }, api: {}, session: { id: 's' } } as never },
    hook: {
      ctx: {
        input: { a: 1 }, previous: { a: 0 }, user: { id: 'u' }, session: { id: 's' }, api: {}, result: { id: 'r' },
        dispatch: { mode: 'record' }, inputOptions: { multi: false }, provenance: { flowRunId: 'f' },
      } as never,
      opts: { resultChange: 'carry' },
    },
    action: { ctx: { input: { a: 1 }, record: { id: 'r' }, user: { id: 'u' }, api: {} } as never },
  };
  const KINDS = ['job', 'hook', 'action'] as const;

  /** Runs a body with `step` in the place of every evaluation in the VM, in order. */
  async function runWith(
    kind: (typeof KINDS)[number],
    step: (code: string, index: number, evaluate: (code: string) => ReturnType<QuickJSContext['evalCode']>) => ReturnType<QuickJSContext['evalCode']>,
  ): Promise<unknown> {
    const real = QuickJSContext.prototype.evalCode;
    let index = 0;
    const spy = vi.spyOn(QuickJSContext.prototype, 'evalCode').mockImplementation(function (this: QuickJSContext, code, ...rest) {
      return step(code, index++, (c) => real.call(this, c, ...rest));
    });
    try {
      const run = new QuickJSScriptRunner().run(
        { language: 'js', source: BODY, capabilities: [] }, FULL[kind].ctx,
        { ...FULL[kind].opts, origin: { kind, name: 'slow' }, timeoutMs: LIMIT },
      );
      return await run.then((r) => r.value, (err: unknown) => err);
    } finally {
      spy.mockRestore();
    }
  }

  /** What the VM evaluates up to and including the body, in order. */
  async function stepsOf(kind: (typeof KINDS)[number]): Promise<string[]> {
    const codes: string[] = [];
    expect(await runWith(kind, (code, _i, evaluate) => (codes.push(code), evaluate(code)))).toBe('ran');
    return codes.slice(0, codes.findIndex((code) => code.includes(BODY)) + 1);
  }

  let now: { ahead: number };
  beforeEach(() => {
    now = { ahead: 0 };
    const clock = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => clock() + now.ahead);
    // The step used that time: it is the processor time the limit counts.
    const cpu = process.threadCpuUsage.bind(process);
    vi.spyOn(process, 'threadCpuUsage').mockImplementation((since) => {
      const { user, system } = cpu();
      return { user: user + now.ahead * 1000 - (since?.user ?? 0), system: system - (since?.system ?? 0) };
    });
  });
  afterEach(() => vi.restoreAllMocks());

  // The clocks jump over the limit as the step begins, and the step then runs long
  // enough for the engine to ask whether it is to stop: every step in turn, so one
  // added later is covered, and no machine has to be slow.
  it.each(KINDS)("a %s ends with the limit's message, whichever step the limit stops", async (kind) => {
    const steps = await stepsOf(kind);
    expect(steps.some((code) => code.includes('JSON.stringify, Array.isArray'))).toBe(true);
    expect(steps.some((code) => code.includes('__ctx.api.transaction ='))).toBe(true);
    expect(steps.length).toBeGreaterThan(8);

    const answers: Array<{ step: string; answer: unknown }> = [];
    for (const [at, code] of steps.entries()) {
      const answer = await runWith(kind, (source, index, evaluate) => {
        if (index !== at) return evaluate(source);
        now.ahead += LIMIT + 1;
        return evaluate(`{ let spin = 0; while (spin < 20000) spin++; }\n${source}`);
      });
      answers.push({ step: code.slice(0, 80), answer });
    }

    const message = `${kind} 'slow' exceeded CPU budget of ${LIMIT}ms (after 0 pump iterations)`;
    expect(answers.map(({ step, answer }) => ({ step, message: (answer as Error)?.message ?? answer })))
      .toEqual(steps.map((code) => ({ step: code.slice(0, 80), message })));
    for (const { answer } of answers) {
      expect(answer).toBeInstanceOf(SandboxError);
      expect((answer as SandboxError).innerMessage).toBe(kind === 'action' ? `Action 'slow' timed out: it exceeded its ${LIMIT} ms time limit and was stopped. Nothing it wrote was saved.` : undefined);
      expect((answer as SandboxError).status).toBe(kind === 'action' ? 500 : undefined);
      expect((answer as SandboxError).code).toBe(kind === 'action' ? 'ACTION_TIMED_OUT' : undefined);
    }
  });

  // The clock is over the limit here too, once the step has failed: what stopped it decides.
  it.each([
    ['JSON.stringify, Array.isArray', 'failed to install the query argument encoder: Error: broken'],
    ['__ctx.api.transaction =', 'failed to install ctx.api.transaction: Error: broken'],
  ])('a step that fails for another reason keeps its own message (%s)', async (mark, message) => {
    for (const kind of KINDS) {
      const answer = await runWith(kind, (code, _index, evaluate) => {
        if (!code.includes(mark)) return evaluate(code);
        const failed = evaluate("throw new Error('broken')");
        now.ahead += LIMIT + 1;
        return failed;
      });
      expect((answer as Error).message).toContain(message);
    }
  });
});

describe('QuickJSScriptRunner — long-running async host work (pump budget)', () => {
  // Regression: an action's single `ctx.api.update(...)` can synchronously drive
  // a large amount of awaited host work — e.g. a record-change flow that the
  // engine runs inline inside the afterUpdate hook chain (see tianshun-mtc
  // `lead_apply_convert` → `lead_convert_approval`). From the sandbox's view
  // that is ONE asyncified host call that takes many event-loop turns to settle.
  //
  // The pump loop must bound that wait by the configured `timeoutMs`, NOT by a
  // fixed iteration count: a legitimately-progressing call that needs >1000
  // event-loop turns but finishes well within the timeout must still resolve.
  // The old fixed `pumps < 1000` cap fired in ~tens of ms and surfaced as
  // "did not resolve after 1000 pump iterations" — the exact production error.

  it('resolves an action whose host call settles after >1000 event-loop turns', async () => {
    const TURNS = 1500; // comfortably exceeds the old 1000-pump cap
    let observed = 0;
    const api = {
      object: () => ({
        // One asyncified host call that internally needs many macrotask turns
        // before its promise settles — mirrors a CRUD write that synchronously
        // runs a long downstream automation.
        update: async () => {
          for (let i = 0; i < TURNS; i++) {
            await new Promise<void>((resolve) => setImmediate(resolve));
          }
          observed = TURNS;
          return { ok: true };
        },
      }),
    };

    const r = await runner.runScript(
      {
        language: 'js',
        source: "return await ctx.api.object('wid').update({ id: 'x', status: 'pending' });",
        capabilities: ['api.write'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );

    expect(r.value).toEqual({ ok: true });
    expect(observed).toBe(TURNS);
  }, 40000);

  it('resolves an action that makes >1000 sequential host calls', async () => {
    const N = 1500;
    let calls = 0;
    const api = {
      object: () => ({
        update: async () => {
          calls++;
          return { i: calls };
        },
      }),
    };

    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          const o = ctx.api.object('wid');
          for (let i = 0; i < ${N}; i++) { await o.update({ id: 'x', i }); }
          return { calls: ${N} };
        `,
        capabilities: ['api.write'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );

    expect(r.value).toEqual({ calls: N });
    expect(calls).toBe(N);
  }, 40000);

  it('still enforces the wall ceiling on a host call that never settles', async () => {
    const api = {
      object: () => ({
        // Never resolves — an idle body burns no CPU, so it is the wall ceiling
        // (not the CPU budget) that must kill it rather than hang forever.
        update: () => new Promise<never>(() => {}),
      }),
    };
    const r = new QuickJSScriptRunner({ actionTimeoutMs: 300, wallCeilingMs: 300 });
    await expect(
      r.runScript(
        {
          language: 'js',
          source: "return await ctx.api.object('wid').update({ id: 'x' });",
          capabilities: ['api.write'],
        },
        ctx({ api }),
        actionOpts,
      ),
    ).rejects.toThrow(/wall-clock ceiling/i);
  }, 10000);
});

// ---------------------------------------------------------------------------
// ctx.api.transaction(fn) — explicit transaction boundary inside the sandbox.
//
// The body drives begin / op / op / commit through deferred promises across
// many pump iterations; we assert the handle is threaded explicitly (every
// in-tx op carries the SAME tx number, out-of-tx ops carry none), commit/
// rollback fire correctly, and a tx left open by a throw or a timeout is
// rolled back by the runner's finally.
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — ctx.api.transaction', () => {
  /** A ScopedContext-shaped mock that records every op with its tx binding. */
  function makeTxApi() {
    const events: Array<{ op: string; name?: string; tx: number | null }> = [];
    let nextTx = 0;
    const repoFor = (tx: number | null) => (name: string) => ({
      insert: async (rec: unknown) => { events.push({ op: 'insert', name, tx }); return { id: 'r', tx, rec }; },
      findOne: async () => { events.push({ op: 'findOne', name, tx }); return { tx }; },
      count: async () => { events.push({ op: 'count', name, tx }); return 0; },
    });
    const api = {
      object: repoFor(null),
      beginTransaction: async () => {
        const handle = ++nextTx;
        events.push({ op: 'begin', tx: handle });
        return { ctx: { object: repoFor(handle) }, handle };
      },
      commitTransaction: async (handle: number) => { events.push({ op: 'commit', tx: handle }); },
      rollbackTransaction: async (handle: number) => { events.push({ op: 'rollback', tx: handle }); },
    };
    return { api, events };
  }

  it('threads one tx handle through all in-tx ops and commits on success', async () => {
    const { api, events } = makeTxApi();
    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          await ctx.api.object('a').insert({ pre: 1 });        // out of tx
          const out = await ctx.api.transaction(async () => {
            await ctx.api.object('a').insert({ x: 1 });
            await ctx.api.object('b').insert({ y: 2 });
            return 'done';
          });
          await ctx.api.object('a').insert({ post: 1 });       // out of tx
          return out;
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );

    // The callback's return value is forwarded.
    expect(r.value).toBe('done');
    // Strict ordering + handle threading.
    expect(events).toEqual([
      { op: 'insert', name: 'a', tx: null },  // before tx
      { op: 'begin', tx: 1 },
      { op: 'insert', name: 'a', tx: 1 },     // both in-tx ops share handle #1
      { op: 'insert', name: 'b', tx: 1 },
      { op: 'commit', tx: 1 },
      { op: 'insert', name: 'a', tx: null },  // after tx — unbound again
    ]);
  }, 30000);

  // `HookApi.transaction` declares a callback of `(tx, { owned })`, and the
  // error-handling guide teaches `async (tx) => { await tx.object(…) }`. The
  // sugar used to call the callback with no argument, so that form passed
  // `os validate` and died at run time on `undefined.object`.
  it('hands the callback a tx whose ops ride the transaction, and { owned: true } when it opened one', async () => {
    const { api, events } = makeTxApi();
    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          return await ctx.api.transaction(async (tx, info) => {
            await tx.object('a').insert({ x: 1 });
            await ctx.api.object('b').insert({ y: 2 });
            return info;
          });
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );

    expect(r.value).toEqual({ owned: true });
    expect(events).toEqual([
      { op: 'begin', tx: 1 },
      { op: 'insert', name: 'a', tx: 1 },
      { op: 'insert', name: 'b', tx: 1 },
      { op: 'commit', tx: 1 },
    ]);
  }, 30000);

  it('reads inside the tx also reuse the handle', async () => {
    const { api, events } = makeTxApi();
    await runner.runScript(
      {
        language: 'js',
        source: `
          await ctx.api.transaction(async () => {
            await ctx.api.object('a').findOne({ id: 1 });
            await ctx.api.object('a').insert({ x: 1 });
          });
        `,
        capabilities: ['api.read', 'api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );
    expect(events).toEqual([
      { op: 'begin', tx: 1 },
      { op: 'findOne', name: 'a', tx: 1 },
      { op: 'insert', name: 'a', tx: 1 },
      { op: 'commit', tx: 1 },
    ]);
  }, 30000);

  it('rolls back (not commits) when the callback throws, and re-throws the original error', async () => {
    const { api, events } = makeTxApi();
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: `
            await ctx.api.transaction(async () => {
              await ctx.api.object('a').insert({ x: 1 });
              throw new Error('boom');
            });
          `,
          capabilities: ['api.write', 'api.transaction'],
          timeoutMs: 30000,
        },
        ctx({ api }),
        actionOpts,
      ),
    ).rejects.toThrow(/boom/);

    expect(events.map((e) => e.op)).toEqual(['begin', 'insert', 'rollback']);
    expect(events.some((e) => e.op === 'commit')).toBe(false);
  }, 30000);

  // One level per body: a `ctx.api.transaction` inside another in the same
  // body is refused at the inner begin, before any driver call, and the refusal
  // travels out through the outer callback, which rolls its own unit back. The
  // hook docs and the data skill state this bound beside "joins".
  it('refuses a nested transaction at the inner begin: one begin, the outer unit rolled back, nothing after it runs', async () => {
    const { api, events } = makeTxApi();
    const err = await runner.runScript(
      {
        language: 'js',
        source: `
          await ctx.api.transaction(async () => {
            await ctx.api.object('a').insert({ x: 1 });
            await ctx.api.transaction(async () => {
              await ctx.api.object('a').insert({ never: 1 });
            });
            await ctx.api.object('a').insert({ never: 2 });
          });
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    ).then(() => null, (e) => e as SandboxError);

    expect(err).toBeInstanceOf(SandboxError);
    expect(err?.message).toMatch(/nested/i);
    expect(events).toEqual([
      { op: 'begin', tx: 1 },
      { op: 'insert', name: 'a', tx: 1 },
      { op: 'rollback', tx: 1 },
    ]);
  }, 30000);

  it('requires the api.transaction capability', async () => {
    const { api } = makeTxApi();
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: `await ctx.api.transaction(async () => {});`,
          capabilities: ['api.write'], // no api.transaction
          timeoutMs: 30000,
        },
        ctx({ api }),
        actionOpts,
      ),
    ).rejects.toThrow(/api\.transaction/);
  }, 30000);

  it('rolls back a transaction the body leaves open when the wall ceiling fires', async () => {
    const events: Array<{ op: string; tx: number | null }> = [];
    let nextTx = 0;
    const api = {
      object: () => ({
        // never settles — the in-tx op stalls until the wall ceiling cuts in
        insert: () => new Promise<never>(() => {}),
      }),
      beginTransaction: async () => {
        const handle = ++nextTx;
        events.push({ op: 'begin', tx: handle });
        return { ctx: { object: () => ({ insert: () => new Promise<never>(() => {}) }) }, handle };
      },
      commitTransaction: async (h: number) => { events.push({ op: 'commit', tx: h }); },
      rollbackTransaction: async (h: number) => { events.push({ op: 'rollback', tx: h }); },
    };

    // Idle in-tx op → the wall ceiling (not the CPU budget) is the backstop.
    const r = new QuickJSScriptRunner({ wallCeilingMs: 300 });
    await expect(
      r.runScript(
        {
          language: 'js',
          source: `
            await ctx.api.transaction(async () => {
              await ctx.api.object('a').insert({ x: 1 });
            });
          `,
          capabilities: ['api.write', 'api.transaction'],
          timeoutMs: 300,
        },
        ctx({ api }),
        actionOpts,
      ),
    ).rejects.toThrow(/ceiling/i);

    // begin happened, the op stalled, wall ceiling fired → finally rolled it back.
    expect(events.map((e) => e.op)).toEqual(['begin', 'rollback']);
  }, 10000);

  it('degrades to non-transactional when the driver lacks tx support', async () => {
    const events: Array<{ op: string; tx: number | null }> = [];
    // No beginTransaction — mimics an in-memory driver without tx primitives.
    const api = {
      object: () => ({
        insert: async () => { events.push({ op: 'insert', tx: null }); return { id: 'r' }; },
      }),
    };
    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          return await ctx.api.transaction(async () => {
            await ctx.api.object('a').insert({ x: 1 });
            return 'ok';
          });
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );
    // Callback still runs and returns; the op simply isn't wrapped in a tx.
    expect(r.value).toBe('ok');
    expect(events).toEqual([{ op: 'insert', tx: null }]);
  }, 30000);

  it('on that degrade the callback still gets a tx, and { owned: false }: there is no transaction to own', async () => {
    const inserts: unknown[] = [];
    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          return await ctx.api.transaction(async (tx, info) => {
            await tx.object('a').insert({ x: 1 });
            return info;
          });
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api: { object: () => ({ insert: async (rec: unknown) => { inserts.push(rec); return { id: 'r' }; } }) } }),
      actionOpts,
    );
    expect(r.value).toEqual({ owned: false });
    expect(inserts).toEqual([{ x: 1 }]);
  }, 30000);

  // -------------------------------------------------------------------------
  // #6406 — `begin` may JOIN a transaction the host already had open
  // (ADR-0067 D2). `owned: false` in its result says the OUTER caller owns the
  // one and only commit/rollback, so every close path here abstains.
  //
  // `ScopedContext` abstains for a joined handle on its own side too, which is
  // the guarantee that holds for every caller. These cases use a hand-written
  // `ctx.api` that does NOT, so what they measure is this file's own wiring:
  // whether the runner asks at all. The end-to-end behaviour against the real
  // engine is `transaction-ambient-join.integration.test.ts`.
  // -------------------------------------------------------------------------
  /** Like {@link makeTxApi}, but `begin` JOINS a handle the host already holds. */
  function makeJoinedTxApi() {
    const events: Array<{ op: string; name?: string; tx: unknown }> = [];
    const outerHandle = { __outer: true };
    const repoFor = (tx: unknown) => (name: string) => ({
      insert: async () => { events.push({ op: 'insert', name, tx }); return { id: 'r' }; },
      findOne: async () => { events.push({ op: 'findOne', name, tx }); return null; },
    });
    const api = {
      object: repoFor(null),
      beginTransaction: async () => {
        events.push({ op: 'begin(joined)', tx: outerHandle });
        return { ctx: { object: repoFor(outerHandle) }, handle: outerHandle, owned: false };
      },
      commitTransaction: async (h: unknown) => { events.push({ op: 'commit', tx: h }); },
      rollbackTransaction: async (h: unknown) => { events.push({ op: 'rollback', tx: h }); },
    };
    return { api, events, outerHandle };
  }

  it('does NOT commit a JOINED transaction — the outer owner does', async () => {
    const { api, events, outerHandle } = makeJoinedTxApi();
    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          return await ctx.api.transaction(async () => {
            await ctx.api.object('a').insert({ x: 1 });
            return 'ok';
          });
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );

    expect(r.value).toBe('ok');
    // The in-tx op still rides the OUTER handle — joining is what puts it on
    // the one connection — but nothing here closes that transaction.
    expect(events).toEqual([
      { op: 'begin(joined)', tx: outerHandle },
      { op: 'insert', name: 'a', tx: outerHandle },
    ]);
  }, 30000);

  it('tells the callback it does not own a JOINED transaction, and its tx rides the outer handle', async () => {
    const { api, events, outerHandle } = makeJoinedTxApi();
    const r = await runner.runScript(
      {
        language: 'js',
        source: `
          return await ctx.api.transaction(async (tx, info) => {
            await tx.object('a').insert({ x: 1 });
            return info;
          });
        `,
        capabilities: ['api.write', 'api.transaction'],
        timeoutMs: 30000,
      },
      ctx({ api }),
      actionOpts,
    );

    expect(r.value).toEqual({ owned: false });
    expect(events).toEqual([
      { op: 'begin(joined)', tx: outerHandle },
      { op: 'insert', name: 'a', tx: outerHandle },
    ]);
  }, 30000);

  it('does NOT roll back a JOINED transaction when the body throws — the error propagates instead', async () => {
    const { api, events } = makeJoinedTxApi();
    await expect(
      runner.runScript(
        {
          language: 'js',
          source: `
            await ctx.api.transaction(async () => {
              await ctx.api.object('a').insert({ x: 1 });
              throw new Error('boom');
            });
          `,
          capabilities: ['api.write', 'api.transaction'],
          timeoutMs: 30000,
        },
        ctx({ api }),
        actionOpts,
      ),
    ).rejects.toThrow(/boom/);

    // The sugar's catch reaches `__txRollback`, which abstains, and re-throws —
    // so the host owner hears the failure and decides for the whole unit.
    expect(events.map((e) => e.op)).toEqual(['begin(joined)', 'insert']);
  }, 30000);

  it('does NOT roll back a JOINED transaction the body leaves open at the wall ceiling', async () => {
    const events: Array<{ op: string; tx: unknown }> = [];
    const outerHandle = { __outer: true };
    const api = {
      object: () => ({ insert: () => new Promise<never>(() => {}) }),
      beginTransaction: async () => {
        events.push({ op: 'begin(joined)', tx: outerHandle });
        return {
          ctx: { object: () => ({ insert: () => new Promise<never>(() => {}) }) },
          handle: outerHandle,
          owned: false,
        };
      },
      commitTransaction: async (h: unknown) => { events.push({ op: 'commit', tx: h }); },
      rollbackTransaction: async (h: unknown) => { events.push({ op: 'rollback', tx: h }); },
    };

    const r = new QuickJSScriptRunner({ wallCeilingMs: 300 });
    await expect(
      r.runScript(
        {
          language: 'js',
          source: `
            await ctx.api.transaction(async () => {
              await ctx.api.object('a').insert({ x: 1 });
            });
          `,
          capabilities: ['api.write', 'api.transaction'],
          timeoutMs: 300,
        },
        ctx({ api }),
        actionOpts,
      ),
    ).rejects.toThrow(/ceiling/i);

    // The owned case above rolls back here, to avoid leaking a half-applied
    // transaction on a connection nobody else holds. A JOINED handle is the
    // host's live transaction on the host's connection: rolling it back from a
    // VM teardown would discard writes the outer caller has not finished with,
    // and there is nothing to leak — the timeout error reaches that caller,
    // which decides.
    expect(events.map((e) => e.op)).toEqual(['begin(joined)']);
  }, 10000);

  // `{ require: true }`: the option `ScopedContext.transaction` honours in
  // process. The sugar used to drop it, so a body that asked to be refused
  // without a transaction ran without one and kept every write before a throw.
  describe('{ require: true }', () => {
    /** Runs `source` with the transaction and write capabilities. */
    const run = (api: unknown, source: string) =>
      runner.runScript(
        { language: 'js', source, capabilities: ['api.write', 'api.transaction'], timeoutMs: 30000 },
        ctx({ api }),
        actionOpts,
      );
    /** A `ctx.api` whose host opens nothing: `begin` answers `null`, as `ScopedContext` does on a driver with no transactions. */
    function makeNoTxApi() {
      const events: string[] = [];
      const api = {
        object: () => ({ insert: async () => { events.push('insert'); return { id: 'r' }; } }),
        beginTransaction: async () => { events.push('begin(null)'); return null; },
        commitTransaction: async () => { events.push('commit'); },
        rollbackTransaction: async () => { events.push('rollback'); },
      };
      return { api, events };
    }
    const WRITE = `async (tx, info) => { await tx.object('a').insert({ x: 1 }); return info; }`;

    it('refuses before the callback runs when the driver has no transactions, with the in-process code', async () => {
      const { api, events } = makeNoTxApi();
      const err = await run(api, `return await ctx.api.transaction(${WRITE}, { require: true });`)
        .then(() => null, (e) => e as SandboxError);

      expect(err).toBeInstanceOf(SandboxError);
      expect(err?.code).toBe(TRANSACTION_UNSUPPORTED_CODE);
      // The author's sentence, not a sandbox fault.
      expect(err?.innerMessage).toContain('transaction({ require: true }) cannot be honoured');
      // Asked, and nothing after it: no write, and nothing opened to roll back.
      expect(events).toEqual(['begin(null)']);
    }, 30000);

    it('refuses the same way on a ctx.api with no beginTransaction at all', async () => {
      const inserts: unknown[] = [];
      const api = { object: () => ({ insert: async (rec: unknown) => { inserts.push(rec); return { id: 'r' }; } }) };
      const err = await run(api, `return await ctx.api.transaction(${WRITE}, { require: true });`)
        .then(() => null, (e) => e as SandboxError);

      expect(err?.code).toBe(TRANSACTION_UNSUPPORTED_CODE);
      expect(inserts).toEqual([]);
    }, 30000);

    it('a body can catch the refusal by code and carry on without a transaction', async () => {
      const { api, events } = makeNoTxApi();
      const r = await run(api, `
        try {
          await ctx.api.transaction(${WRITE}, { require: true });
        } catch (e) {
          const info = await ctx.api.transaction(${WRITE});
          return { code: e.code, info };
        }
      `);

      expect(r.value).toEqual({ code: TRANSACTION_UNSUPPORTED_CODE, info: { owned: false } });
      // The refused call left no open transaction behind: the second is not "nested".
      expect(events).toEqual(['begin(null)', 'begin(null)', 'insert']);
    }, 30000);

    it('changes nothing when the driver opens a transaction', async () => {
      const { api, events } = makeTxApi();
      const r = await run(api, `return await ctx.api.transaction(${WRITE}, { require: true });`);

      expect(r.value).toEqual({ owned: true });
      expect(events).toEqual([
        { op: 'begin', tx: 1 },
        { op: 'insert', name: 'a', tx: 1 },
        { op: 'commit', tx: 1 },
      ]);
    }, 30000);

    it('is satisfied by JOINING a transaction the host has open', async () => {
      const { api, events, outerHandle } = makeJoinedTxApi();
      const r = await run(api, `return await ctx.api.transaction(${WRITE}, { require: true });`);

      expect(r.value).toEqual({ owned: false });
      expect(events).toEqual([
        { op: 'begin(joined)', tx: outerHandle },
        { op: 'insert', name: 'a', tx: outerHandle },
      ]);
    }, 30000);

    it.each(['', ', undefined', ', {}', ', { require: false }'])('without it the callback still runs with no transaction: transaction(fn%s)', async (opts) => {
      const { api, events } = makeNoTxApi();
      const r = await run(api, `return await ctx.api.transaction(${WRITE}${opts});`);

      expect(r.value).toEqual({ owned: false });
      expect(events).toEqual(['begin(null)', 'insert']);
    }, 30000);
  });
});

// ---------------------------------------------------------------------------
// Idle pump backoff (#3233). While the body only *waits* on an in-flight host
// promise, the pump loop must not spin setImmediate ~200k×/s doing nothing — it
// ramps up to a small capped setTimeout. Correctness (progress + deadline) is
// unchanged; these assert the spin is gone and settlements are still caught.
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — idle pump backoff (#3233)', () => {
  it('does not busy-spin while idle-waiting on a slow host call — pump count stays bounded', async () => {
    // A host call that never settles; the wall ceiling cuts it off. Under the old
    // unconditional setImmediate yield this reported ~50k pump iterations for a
    // ~250ms wait; the adaptive backoff keeps it to a small bounded number.
    const api = { object: () => ({ update: () => new Promise<never>(() => {}) }) };
    const r = new QuickJSScriptRunner({ wallCeilingMs: 300 });
    const err = await r
      .runScript(
        { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'], timeoutMs: 300 },
        ctx({ api }),
        hookOpts,
      )
      .then(() => null, (e) => e as SandboxError);
    expect(err).toBeInstanceOf(SandboxError);
    const m = /after (\d+) pump iterations/.exec(err!.message);
    expect(m, `ceiling message should report the pump count: ${err?.message}`).toBeTruthy();
    const pumps = Number(m![1]);
    // ~300ms at an ≤8ms idle poll ≈ tens of pumps, not tens of thousands.
    expect(pumps).toBeLessThan(1000);
  }, 10000);

  it('still promptly catches a host call that settles during the idle backoff', async () => {
    // Settles at ~120ms — past the fast-pump window, squarely in the backoff
    // regime — and must still resolve well within the timeout.
    const api = {
      object: () => ({
        update: async () => { await new Promise<void>((r) => setTimeout(r, 120)); return { ok: true }; },
      }),
    };
    const start = Date.now();
    const r = await runner.runScript(
      { language: 'js', source: "return await ctx.api.object('x').update({});", capabilities: ['api.write'], timeoutMs: 5000 },
      ctx({ api }),
      hookOpts,
    );
    expect(r.value).toEqual({ ok: true });
    // Caught within a backoff slice of the ~120ms settlement, nowhere near the timeout.
    expect(Date.now() - start).toBeLessThan(1000);
  }, 10000);

  // [#44391] The settling call ends the sleep; the timer is only the fallback.
  it('goes on when the host call settles, without waiting for the sleep to run out', async () => {
    // The loop's own sleeps (8 ms at most) never run out here, so only the call
    // that settles can end one. Every other timer is real.
    const realSetTimeout = globalThis.setTimeout;
    let asleep = 0;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms !== undefined && ms <= 8) { asleep++; return realSetTimeout(() => {}, 0); }
      return realSetTimeout(fn, ms);
    }) as typeof setTimeout);
    try {
      const api = {
        object: () => ({
          update: async ({ n }: { n: number }) => {
            await new Promise<void>((r) => realSetTimeout(r, 30));
            if (n === 3) throw new Error('refused');
            return { n };
          },
        }),
      };
      const run = runner.runScript(
        {
          language: 'js', capabilities: ['api.write'], timeoutMs: 5000,
          source: `const x = ctx.api.object('x'); const a = await x.update({ n: 1 }); const b = await x.update({ n: 2 });
            let c; try { await x.update({ n: 3 }); } catch (e) { c = 'rejected'; } return [a.n, b.n, c];`,
        },
        ctx({ api }),
        hookOpts,
      );
      const answer = await Promise.race([run.then((r) => r.value), new Promise((r) => realSetTimeout(() => r('still asleep'), 3000))]);
      expect(answer).toEqual([1, 2, 'rejected']);
      expect(asleep).toBeGreaterThanOrEqual(3);
    } finally {
      spy.mockRestore();
    }
  }, 10000);

  it('cuts a call that never settles, beside and after calls that did, in no more passes than an idle wait takes', async () => {
    // Ten calls settle first, some before the loop sleeps and some during a
    // sleep; one settles beside the stuck call. None may leave a wake behind:
    // the second of waiting that follows takes about 130 passes of the loop.
    const api = {
      object: () => ({
        find: async ({ ms }: { ms: number }) => { if (ms) await new Promise<void>((r) => setTimeout(r, ms)); return []; },
        update: () => new Promise<never>(() => {}),
      }),
    };
    const err = await new QuickJSScriptRunner({ wallCeilingMs: 1000 })
      .runScript(
        {
          language: 'js', capabilities: ['api.read', 'api.write'], timeoutMs: 1000,
          source: `const x = ctx.api.object('x'); for (let i = 0; i < 10; i++) await x.find({ ms: i % 2 ? 3 : 0 });
            return await Promise.all([x.find({ ms: 20 }), x.update({})]);`,
        },
        ctx({ api }),
        hookOpts,
      )
      .then(() => null, (e) => e as SandboxError);
    expect(err?.message).toMatch(/wall-clock ceiling of 1000ms/);
    expect(Number(/after (\d+) pump iterations/.exec(err!.message)![1])).toBeLessThan(250);
  }, 10000);
});

describe('QuickJSScriptRunner — one fresh WASM module per invocation, no memory shared by two running bodies (ADR-0102 D2 invariant)', () => {
  const body = { language: 'js' as const, source: 'return { ok: true };', capabilities: [] };

  it('builds a new module for every run, and gives concurrent runs memories of their own', async () => {
    built.length = 0;
    await runner.runScript(body, ctx(), hookOpts);
    await Promise.all([runner.runScript(body, ctx(), hookOpts), runner.runScript(body, ctx(), actionOpts)]);

    expect(built).toHaveLength(3);
    expect(built[1].memory()).not.toBe(built[2].memory());
  });

  it('never builds from the stock variant, which compiles per run (D3)', async () => {
    built.length = 0;
    await runner.runScript(body, ctx(), hookOpts);
    await runner.runScript(body, ctx(), hookOpts);

    expect(built).toHaveLength(2);
    for (const { variant } of built) {
      expect(variant).toBeDefined();
      expect(variant).not.toBe(RELEASE_SYNC);
    }
  });
});

// ---------------------------------------------------------------------------
// A body's memory limit covers all the memory the body keeps. What it keeps in
// total is the size of the run's own WebAssembly memory, so the cases read that
// size and the error, never the process's memory or a clock beyond "not the
// wall ceiling".
// ---------------------------------------------------------------------------
describe('QuickJSScriptRunner — a body\'s memory limit covers all the memory the body keeps', () => {
  const MB = 1024 * 1024;
  const OUT_OF_MEMORY = 'InternalError: out of memory';
  /** How a log and a job's run history name it: the script, and the limit it has. */
  const ended = (who = "hook 't'", memoryMb = 32): string => `${who} threw: ${OUT_OF_MEMORY} (its memory limit is ${memoryMb} MB)`;
  const generous = new QuickJSScriptRunner({ hookTimeoutMs: 10_000, actionTimeoutMs: 10_000, jobTimeoutMs: 10_000 });
  const unhandled: unknown[] = [];
  const note = (reason: unknown): void => void unhandled.push(reason);

  beforeEach(() => {
    configureJobWorkerEntry('in-process');
    built.length = 0;
    unhandled.length = 0;
    process.on('unhandledRejection', note);
  });
  afterEach(async () => {
    // One turn, so a rejection nobody took would have been reported.
    await new Promise<void>((r) => setImmediate(r));
    process.off('unhandledRejection', note);
    configureJobWorkerEntry(undefined);
    expect(unhandled).toEqual([]);
  });

  const keep = (count: number, bytes: number): string =>
    `const kept = []; for (let i = 0; i < ${count}; i++) kept.push(new Uint8Array(${bytes}));`;
  const HUNDRED_KB = 100 * 1024;
  const UNTIL_REFUSED = { blocks: `for (;;) kept.push(new Uint8Array(${HUNDRED_KB}));`, small: 'for (;;) kept.push(new Uint8Array(1024));', values: 'for (let i = 0; ; i++) kept.push({ i, text: "row " + i });' };

  const run = (source: string, over: Partial<ScriptContext> = {}, opts: { memoryMb?: number; kind?: 'hook' | 'action' | 'job'; resultChange?: 'carry' | 'detect' } = {}) =>
    generous.runScript(
      { language: 'js', source, capabilities: ['api.read', 'api.write', 'api.transaction', 'log'], memoryMb: opts.memoryMb },
      ctx(over),
      { origin: { kind: opts.kind ?? 'hook', name: 't' }, resultChange: opts.resultChange },
    );
  /** Every field a door could read off the refusal. */
  const refusalOf = (work: Promise<unknown>) => work.then(
    () => 'the run ended without an error',
    (e: SandboxError) => ({
      own: { ...e }, message: e.message, name: e.name, sandbox: e instanceof SandboxError,
      hostRelayed: isHostRelayedSandboxError(e), runnerOwn: isRunnerOwnFault(e),
    }),
  );
  /** Records of twenty short fields. */
  const rows = (count: number) => Array.from({ length: count }, (_, i) =>
    Object.fromEntries(Array.from({ length: 20 }, (_, k) => [k ? `field_${k}` : 'id', `value ${i} ${k}`])));
  const memoryBytes = (): number => (built.at(-1)!.memory() as { buffer: ArrayBuffer }).buffer.byteLength;

  it.each(['hook', 'action', 'job'] as const)('%s: blocks past the limit end as one block above it does', async (kind) => {
    const one = await refusalOf(run(`return new Uint8Array(${33 * MB}).length;`, {}, { kind }));
    expect(one).toMatchObject({ sandbox: true, message: ended(`${kind} 't'`), own: { innerMessage: OUT_OF_MEMORY } });
    for (const loop of Object.values(UNTIL_REFUSED)) {
      expect(await refusalOf(run(`const kept = []; ${loop}`, {}, { kind }))).toEqual(one);
    }
    // Also where the body only starts to keep it after an answer.
    expect(await refusalOf(run(`await null; const kept = []; ${UNTIL_REFUSED.blocks}`, {}, { kind }))).toEqual(one);
  });

  it('an expression: blocks past the limit end as one block above it does', async () => {
    const evaluate = (source: string) => refusalOf(generous.evalExpression({ language: 'expression', source }, ctx(), hookOpts));
    const one = await evaluate(`new Uint8Array(${33 * MB}).length`);
    expect(one).toMatchObject({ sandbox: true, message: ended(), own: { innerMessage: OUT_OF_MEMORY } });
    expect(await evaluate(`(() => { const kept = []; ${UNTIL_REFUSED.blocks} })()`)).toEqual(one);
    expect(await evaluate(`(() => { const kept = []; try { ${UNTIL_REFUSED.small} } catch (e) {} return 1; })()`)).toEqual(one);
  });

  it('a body that catches the error still ends with it, and no call of its goes out after it', async () => {
    const called: string[] = [];
    const seam = (name: string) => async () => void called.push(name);
    const over = {
      api: { object: () => ({ insert: seam('insert'), find: seam('find') }), beginTransaction: seam('begin') },
      log: { debug: () => called.push('log'), info: () => called.push('log'), warn: () => called.push('log'), error: () => called.push('log') } as never,
    };
    for (const loop of Object.values(UNTIL_REFUSED)) {
      const source = `let kept = []; const tried = [];
        const attempt = async (call) => { try { await call(); } catch (e) { tried.push(String(e)); } };
        try { ${loop} } catch (e) { kept = null; }
        ctx.api.object('x').insert({ n: 1 }).catch(() => {});
        await attempt(() => ctx.api.object('x').find({}));
        await attempt(() => ctx.api.transaction(async () => {}));
        await attempt(() => ctx.log.info('after'));
        return 'went on';`;
      expect(await refusalOf(run(source, over))).toMatchObject({ message: ended() });
    }
    expect(called).toEqual([]);
  });

  it('one block above the limit stays an error the body can catch and go on from', async () => {
    const inserted: unknown[] = [];
    const api = { object: () => ({ insert: async (row: unknown) => { inserted.push(row); return row; } }) };
    const r = await run(
      `let said; try { new Uint8Array(${33 * MB}); } catch (e) { said = String(e); }
       await ctx.api.object('x').insert({ said }); return said;`,
      { api },
    );
    expect(r.value).toBe(OUT_OF_MEMORY);
    expect(inserted).toEqual([{ said: OUT_OF_MEMORY }]);
  });

  it.each([
    { memoryMb: 1, passes: 5, ends: 20 },
    { memoryMb: 8, passes: 70, ends: 100 },
    { memoryMb: undefined, passes: 250, ends: 400 },
    { memoryMb: 128, passes: 1000, ends: 1400 },
  ])('memoryMb $memoryMb: a body that keeps $passes x 100 KB passes, one that keeps $ends x 100 KB ends', async ({ memoryMb, passes, ends }) => {
    expect((await run(`${keep(passes, HUNDRED_KB)} return kept.length;`, {}, { memoryMb })).value).toBe(passes);
    // After an `await` as well: the memory then grows while a queued job runs.
    expect((await run(`await null; ${keep(passes, HUNDRED_KB)} return kept.length;`, {}, { memoryMb })).value).toBe(passes);
    expect(await refusalOf(run(`${keep(ends, HUNDRED_KB)} return kept.length;`, {}, { memoryMb })))
      .toMatchObject({ message: ended(undefined, memoryMb) });
    // The engine's own part is under 6 MB, and the last step of a growth is 5 % of the size.
    expect(memoryBytes()).toBeLessThanOrEqual(Math.max(16 * MB, ((memoryMb ?? 32) + 6) * 1.06 * MB));
  });

  it('memory a body lets go of is used again: what it keeps counts, not what it ever had', async () => {
    const r = await run(`let n = 0; for (let i = 0; i < 2000; i++) n += new Uint8Array(${HUNDRED_KB}).length; return n;`);
    expect(r.value).toBe(2000 * HUNDRED_KB);
  });

  // What the host hands in is the body's to keep: the answer of a read, and an error.
  it.each([
    { what: 'an answer above the limit', count: 6 },
    { what: 'an answer too large to hand in at all', count: 20 },
    { what: 'an error whose fields are too large to hand in', count: 20, fails: (fields: unknown[]) => Object.assign(new Error('refused'), { code: 'VALIDATION_FAILED', fields }) },
    { what: 'an error whose message is', count: 20, fails: (fields: unknown[]) => new Error(JSON.stringify(fields)) },
  ])('$what ends the run with the same error, at once', async ({ count, fails }) => {
    // Each text its own: the engine keeps equal ones once.
    const answer = Array.from({ length: count }, (_, id) => ({ id, text: String(id).padStart(MB, 'x') }));
    const api = {
      object: () => ({
        find: async () => {
          if (fails) throw fails(answer);
          return answer;
        },
      }),
    };
    const stuckAtTheCeiling = new Promise<string>((r) => { setTimeout(() => r('still running'), 9_000).unref(); });
    const outcome = refusalOf(run(`const rows = await ctx.api.object('x').find({}); return rows.length;`, { api }, { memoryMb: 6 }));
    expect(await Promise.race([outcome, stuckAtTheCeiling])).toMatchObject({ message: ended(undefined, 6) });
  });

  it('a rejection that arrives once the run is over is not left unhandled', async () => {
    let reject!: (e: Error) => void;
    const api = { object: () => ({ find: () => new Promise((_, no) => { reject = no; }), count: async () => { setTimeout(() => reject(new Error('late')), 0); return 1; } }) };
    const source = `ctx.api.object('x').find({}).catch(() => {}); await ctx.api.object('x').count({}); const kept = []; try { ${UNTIL_REFUSED.values} } catch (e) {} await new Promise(() => {});`;
    expect(await refusalOf(run(source, { api }))).toMatchObject({ message: ended() });
    await new Promise<void>((r) => setTimeout(r, 5));
  });

  it('a call whose arguments take the body over its limit is not made', async () => {
    const inserted: unknown[] = [];
    const api = { object: () => ({ insert: async (row: unknown) => void inserted.push(row) }) };
    const source = `const rows = []; for (let i = 0; i < 24; i++) rows.push('x'.repeat(${MB}) + i);
      try { await ctx.api.object('x').insert({ rows }); } catch (e) {} return 'went on';`;
    expect(await refusalOf(run(source, { api }))).toMatchObject({ message: ended() });
    expect(inserted).toEqual([]);
  });

  it('an open transaction is rolled back, and never committed', async () => {
    const steps: string[] = [];
    const handle = {};
    const inner = { object: () => ({ insert: async () => void steps.push('insert') }) };
    const api = {
      ...inner,
      beginTransaction: async () => (steps.push('begin'), { ctx: inner, handle, owned: true }),
      commitTransaction: async () => void steps.push('commit'),
      rollbackTransaction: async (h: unknown) => void steps.push(h === handle ? 'rollback' : 'another'),
    };
    const source = `await ctx.api.transaction(async () => {
      await ctx.api.object('x').insert({}); const kept = [];
      try { ${UNTIL_REFUSED.blocks} } catch (e) {}
    }); return 'went on';`;
    expect(await refusalOf(run(source, { api }))).toMatchObject({ message: ended() });
    expect(steps).toEqual(['begin', 'insert', 'rollback']);
  });

  it('a body that goes over and never returns ends with the memory error, not at its time limit', async () => {
    const source = `let kept = []; try { ${UNTIL_REFUSED.values} } catch (e) { kept = null; } for (;;) {}`;
    const started = Date.now();
    expect(await refusalOf(generous.runScript({ language: 'js', source, capabilities: [], timeoutMs: 8_000 }, ctx(), actionOpts)))
      .toMatchObject({ message: ended("action 't'") });
    expect(Date.now() - started).toBeLessThan(7_500);
  });

  it('the run after one that went over starts on a new memory of the engine\'s first size', async () => {
    await refusalOf(run(`const kept = []; ${UNTIL_REFUSED.blocks}`));
    const grown = built.at(-1)!.memory();
    expect(memoryBytes()).toBeGreaterThan(16 * MB);
    expect((await run('return ctx.input.n + 1;', { input: { n: 1 } })).value).toBe(2);
    expect(built.at(-1)!.memory()).not.toBe(grown);
    expect(memoryBytes()).toBe(16 * MB);
  });

  // The comparison needs more room than these limits leave, and gets it.
  it.each(['carry', 'detect'] as const)('comparing ctx.result (%s) does not end a run whose body is within its limit', async (resultChange) => {
    const result = rows(400);
    const untouched = await run('return ctx.result.length;', { result }, { resultChange, memoryMb: 1 });
    expect([untouched.value, untouched.resultChange, untouched.resultChanged ?? false]).toEqual([400, undefined, false]);
    const rebuilt = await run('ctx.result = ctx.result.map((r) => ({ ...r, seen: true }));', { result }, { resultChange, memoryMb: 1 });
    if (resultChange === 'detect') expect(rebuilt.resultChanged).toBe(true);
    else expect((rebuilt.resultChange!.commit() as unknown[])).toHaveLength(400);
  });

  // What the comparison keeps has room beside the limit, and the body none of it.
  it.each([
    { what: 'records of one small value', record: (i: number): object => ({ n: i }) },
    { what: 'empty records', record: (): object => ({}) },
    { what: 'empty lists', record: (): object => [] },
  ])('a body handed a ctx.result of many $what keeps no more than its limit', async ({ record }) => {
    const over = { result: Array.from({ length: 8_000 }, (_, i) => record(i)) };
    const opts = { resultChange: 'carry', memoryMb: 4 } as const;
    expect((await run(`${keep(20, HUNDRED_KB)} return kept.length;`, over, opts)).value).toBe(20);
    expect(await refusalOf(run(`${keep(45, HUNDRED_KB)} return kept.length;`, over, opts))).toMatchObject({ message: ended(undefined, 4) });
  });

  it.each(['input', 'previous', 'records', 'result'] as const)('a ctx.%s above the limit ends the run before the body starts', async (key) => {
    const called: string[] = [];
    const large = rows(1_000);
    const handed: Partial<ScriptContext> = key === 'records' ? { records: large.map((input) => ({ input })) } as never : { [key]: large };
    const log = { info: () => called.push('log') } as never;
    expect(await refusalOf(run("ctx.log.info('started');", { ...handed, log }, { memoryMb: 1, resultChange: key === 'result' ? 'carry' : undefined })))
      .toMatchObject({ message: ended(undefined, 1) });
    expect(called).toEqual([]);
  });

  // The counts the upgrade entry and the changeset name.
  it.each(['read', 'write'] as const)('under the default limit a ctx.api %s of 10,000 records of twenty short fields passes, and one of 15,000 ends', async (call) => {
    const api = { object: () => ({ find: async (q: { limit: number }) => rows(q.limit), insert: async (sent: unknown[]) => sent.length }) };
    const work = (count: number) => run(
      call === 'read'
        ? `return (await ctx.api.object('x').find({ limit: ${count} })).length;`
        : `const sent = []; for (let i = 0; i < ${count}; i++) { const r = { id: 'value ' + i }; for (let k = 1; k < 20; k++) r['field_' + k] = 'value ' + i + ' ' + k; sent.push(r); }
           return await ctx.api.object('x').insert(sent);`,
      { api },
      { kind: 'action' },
    );
    expect((await work(10_000)).value).toBe(10_000);
    expect(await refusalOf(work(15_000))).toMatchObject({ message: ended("action 't'") });
  }, 30_000);

  it.each(['beforeInsert', 'afterInsert'])('under the default limit a batch hook on %s handed 5,000 of them in ctx.records passes, and one handed 10,000 ends', async (event) => {
    const batch = (count: number) => run('return ctx.records.length;', { event, records: rows(count).map((input, index) => ({ index, input, ...(event === 'afterInsert' ? { result: { ...input } } : {}) })) } as never);
    expect((await batch(5_000)).value).toBe(5_000);
    expect(await refusalOf(batch(10_000))).toMatchObject({ message: ended() });
  }, 30_000);
});
