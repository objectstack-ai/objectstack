// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What ACTUALLY happens when a write names a field the object never declares
 * (#4271) — the full chain: real QuickJS sandbox, real hook body, real engine,
 * real driver.
 *
 * This file exists to stop one sentence from drifting back. The
 * `hook-body-write-unknown-field` / `action-body-write-unknown-field` lint
 * messages used to tell authors the unknown column "silently never lands in
 * the stored record". A lint that misdescribes the failure it is warning about
 * teaches the wrong debugging instinct, so the real answer is pinned here.
 *
 * Nothing between the body and the engine's door filters the key:
 *
 *   1. `applyMutationsToInput` (./body-runner.ts) is a plain `Object.assign` —
 *      the sandbox's mutated input is copied onto the payload verbatim.
 *   2. `validateRecord` (objectql/src/validation/record-validator.ts) walks
 *      DECLARED fields on insert, and on update does `if (!def) continue`.
 *      It neither rejects the unknown key nor strips it.
 *   3. The declared-field door's POST-hook half (`undeclaredWriteFieldErrors`,
 *      commit b003cf2e8) judges the payload the `before*` hooks produced against
 *      the object's FIELD MAP and refuses it — `INVALID_FIELD` / 400, before any
 *      statement is built and with no driver reached.
 *
 * Until link 3 existed the DRIVER decided: on SQL the stray column entered the
 * statement and the whole write failed with a raw backend error.
 *
 * The lint messages, the `ScriptBodySchema` / `ActionSchema.body` notes and
 * `content/docs/automation/hook-bodies.mdx` all describe what happens here; if
 * any of them drifts back to "silently never lands" — or forward to "the
 * answer depends on your driver" — this file fails.
 *
 * [#8738] The body cases carry a real `beforeInsert` / `beforeUpdate` body
 * rather than a caller payload, because the two are judged by different halves
 * of the door: a key the CALLER names is refused before any hook runs (#8682 on
 * insert, #8738 on update), and that half is pinned separately below.
 *
 * ## Why there is one driver here and not two
 *
 * The file is named for a SPLIT: it used to run every case a second time on
 * `@objectstack/driver-memory`, a store without columns that would PERSIST an
 * undeclared key. That arm left when the driver was retired. Only it and
 * driver-mongodb, retired in the same programme, take that path. Of the drivers
 * that stay, the SQL family refuses the statement, and driver-odata's
 * `toRemote` sends only the properties the remote service declares, so neither
 * can store such a key. "Identical on every driver" is a
 * property of the engine's door, and it is pinned where the door lives, against
 * a double that DOES accept and store whatever it is handed:
 *
 *   - `objectql/src/engine-post-hook-undeclared-field.test.ts` — the undeclared
 *     key, with zero driver writes asserted;
 *   - `objectql/src/engine-formula-write-strip.test.ts` — the formula value of
 *     the last block, on a driver that records every payload.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL, bindHooksToEngine } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { hookBodyRunnerFactory, actionBodyRunnerFactory } from './body-runner.js';
import { QuickJSScriptRunner, SandboxError } from './quickjs-runner.js';
import type { EngineQueryOptions } from '@objectstack/spec/data';
import {
  captureExpectedReadRefusals,
  type ExpectedReadRefusalCapture,
} from '../expected-read-refusal-noise.js';

/**
 * The read-back query, TYPED rather than cast. The `as any` reads elsewhere in
 * this file predate the `query-options-erasure` ratchet and are counted as
 * grandfathered residue; new ones are not, and there is no reason for these
 * two to be erased — the options bag is an ordinary `where`.
 */
const rowById = (id: unknown): EngineQueryOptions => ({ where: { id } });

/** [#14241] The unfiltered read, typed for the same reason `rowById` is. */
const allRows: EngineQueryOptions = { where: {} };

/** `stagee` is the typo under test; `stage` is the field that exists. */
const DEAL = {
  name: 'deal',
  fields: {
    stage: { type: 'text', name: 'stage' },
    amount: { type: 'number', name: 'amount' },
  },
};

/** The #4271 authoring mistake, in the shape the hook rule flags. */
const TYPO_HOOK = {
  name: 'deal_stage_typo',
  object: 'deal',
  events: ['beforeInsert'],
  body: { language: 'js', source: `ctx.input.stagee = 'won';` },
};

/** The same body with the field name spelled correctly — the control. */
const CORRECT_HOOK = {
  name: 'deal_stage_ok',
  object: 'deal',
  events: ['beforeInsert'],
  body: { language: 'js', source: `ctx.input.stage = 'won';` },
};

/**
 * [#8738] The same authoring mistake on the UPDATE verb, and it has to be a
 * BODY rather than a caller payload — which is a change of METHOD, not of
 * subject.
 *
 * These two cases used to call `engine.update(...)` with the typo in the
 * caller's own payload, on the file's stated reasoning that "a `beforeUpdate`
 * body would only add the flat-input envelope to the thing under test". The
 * declared-field door falsifies that equivalence: since #8682 on insert and
 * #8738 on update, a key the CALLER names is refused by the schema before any
 * hook runs, so a caller payload no longer stands in for a body mutation — it
 * tests the PRE-hook half of the door instead.
 *
 * The subject is unchanged: a key a BODY writes is added AFTER the PRE-hook
 * door, so `applyMutationsToInput` → `validateRecord`'s `if (!def) continue` is
 * still intact and still proved here, and the POST-hook half of the door
 * (commit b003cf2e8) is what refuses it. The caller-payload half has its own
 * case below, pinning the pre-hook door — which commit b003cf2e8 deliberately did
 * NOT move, since #8737 put it ahead of the hooks so a refused payload consumes
 * no autonumber.
 */
const UPDATE_TYPO_HOOK = {
  name: 'deal_stage_typo_update',
  object: 'deal',
  events: ['beforeUpdate'],
  body: { language: 'js', source: `ctx.input.stagee = 'won';` },
};

/**
 * [commit 13a6cb4ad] This fixture provisions `deal` and nothing else, so
 * the engine's single-tenant probe (`ObjectQL.probeInstallOrganizations`,
 * memoised once per engine) reads a `sys_organization` that was never created.
 * The probe is fail-soft by construction — it catches `isMissingTableError` and
 * only that — but the driver and the engine each log the fault on the way out.
 * `expected-read-refusal-noise.ts` says why this withholds instead of muting.
 */
const ABSENT_TENANCY_TABLE = 'sys_organization';

describe('#4271 / #13657 an undeclared field written by an L2 body — refused by the engine, before the driver', () => {
  let engine: ObjectQL | null = null;
  let dir: string | null = null;
  /** [commit 13a6cb4ad] The expected-noise capture belonging to the latest boot. */
  let noise: ExpectedReadRefusalCapture | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
    // [commit 13a6cb4ad] The capture is a PIN, not a mute — asserted after teardown so a
    // failure here can never leave the engine running.
    //
    // [commit b003cf2e8] `required` is narrowed to nothing — the documented remedy for
    // "a table read on only SOME of a file's paths", which is what
    // `sys_organization` became here. The single-tenant probe runs on the way
    // to the STATEMENT, and the post-hook door now refuses the body-written
    // typo before that: the refusal paths never read the table, while the
    // control and the pre-image read on update still do. Requiring it would
    // redden the refusal cases for a read they are correct not to perform.
    // ⛔ Narrowed, NOT relaxed: the capture still withholds the refusal
    // wherever it does fire, and a capture that was never installed still
    // fails through the `??` branch below.
    expect(noise?.silentChannels([]) ?? ['no capture was installed']).toEqual([]);
    noise = null;
  });

  async function bootSql(hook?: unknown) {
    dir = mkdtempSync(join(tmpdir(), 'os-4271-'));
    const driver = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: join(dir, 'data.sqlite') },
      useNullAsDefault: true,
    });
    // [commit 13a6cb4ad] Installed before the driver runs a statement — the sink the
    // expected refusal's first half travels out on.
    noise = captureExpectedReadRefusals([ABSENT_TENANCY_TABLE]);
    noise.captureDriver(driver);
    await driver.initObjects([DEAL]); // a REAL table, with only the declared columns
    return boot(driver, hook);
  }

  async function boot(driver: unknown, hook?: unknown) {
    engine = new ObjectQL();
    // [commit 13a6cb4ad] The engine frame that sits directly above the driver's refusal.
    noise?.captureEngine(engine);
    engine.registerDriver(driver as any, true);
    await engine.init();
    engine.registry.registerObject(DEAL as any);
    engine.setDefaultBodyRunner(
      hookBodyRunnerFactory(new QuickJSScriptRunner(), { ql: engine, appId: 'deal' }),
    );
    if (hook) bindHooksToEngine(engine, [hook as any], { packageId: 'deal' });
    return engine;
  }

  describe('an L2 BODY-written undeclared key — refused before the statement', () => {
    it('insert answers the ADR-0112 envelope', async () => {
      const e = await bootSql(TYPO_HOOK);

      const err: any = await e.insert('deal', { stage: 'open', amount: 10 }).catch((x: unknown) => x);

      // The caller path's answer. Before commit b003cf2e8 this read
      // `code: 'SQLITE_ERROR', status: undefined`.
      expect(err?.code).toBe('INVALID_FIELD');
      expect(err?.status).toBe(400);
      expect(err?.field).toBe('stagee');
      expect(err?.message).toBe("Unknown field 'stagee' on object 'deal'");
    }, 30000);

    it('insert stores NOTHING', async () => {
      const e = await bootSql(TYPO_HOOK);

      await expect(e.insert('deal', { stage: 'open', amount: 10 })).rejects.toThrow();

      expect(await e.find('deal', { where: {} } as any)).toHaveLength(0);
    }, 30000);

    it('update is refused too, and the row is untouched', async () => {
      const e = await bootSql(UPDATE_TYPO_HOOK);
      const row = await e.insert('deal', { stage: 'open', amount: 10 });

      // The caller's payload is entirely DECLARED, so the PRE-hook door passes
      // it; the body then adds the typo, and the POST-hook door is what refuses
      // it — before any driver is consulted.
      const err: any = await e.update('deal', { id: row.id, stage: 'negotiating' } as any)
        .catch((x: unknown) => x);

      expect(err?.code).toBe('INVALID_FIELD');
      expect(err?.status).toBe(400);
      const after: any = (await e.find('deal', rowById(row.id)))[0];
      expect(after.stage).toBe('open');
      expect(after).not.toHaveProperty('stagee');
    }, 30000);

    it('the refusal quotes no statement and no values', async () => {
      const e = await bootSql(TYPO_HOOK);

      const err: any = await e.insert('deal', { stage: 'open', amount: 10 }).catch((x: unknown) => x);

      // #8682's Half B survived on this path: the SQL refusal carried the full
      // bound INSERT with its values in the message. Refusing pre-statement is
      // what puts it out of reach.
      expect(String(err?.message)).not.toMatch(/insert into/i);
      expect(String(err?.message)).not.toMatch(/\bvalues\b/i);
    }, 30000);

    it('CONTROL — the same body spelled right writes normally', async () => {
      const e = await bootSql(CORRECT_HOOK);

      const row = await e.insert('deal', { stage: 'open', amount: 10 });

      // Proves the refusals above are about the undeclared column and not a
      // broken fixture — and that `applyMutationsToInput` still reaches the
      // driver, which is the link the whole file exists to keep proved.
      expect((await e.find('deal', rowById(row.id)))[0].stage).toBe('won');
    }, 30000);
  });

  // ─── The other half of the same question: who refuses a CALLER's typo ──────

  /**
   * [#8682 / #8738] The PRE-hook half of the door, and the reason the cases above
   * are bodies: a key the caller names is refused by the object's FIELD MAP
   * before the hooks, before the statement and before any driver is consulted.
   *
   * Pinned here rather than left implicit because this file is where a reader
   * comes to learn what happens to an undeclared write, and half an answer is
   * what sent the old lint message wrong in the first place.
   */
  describe('a CALLER-supplied undeclared key — the schema refuses', () => {
    it('refused before the driver, and the row is untouched', async () => {
      const e = await bootSql();
      const row = await e.insert('deal', { stage: 'open', amount: 10 });

      const err: any = await e.update('deal', { id: row.id, stagee: 'won' } as any).catch((x: unknown) => x);

      expect(err?.code).toBe('INVALID_FIELD');
      expect(err?.status).toBe(400);
      const after: any = (await e.find('deal', rowById(row.id)))[0];
      expect(after.stage).toBe('open');
    }, 30000);
  });

  // ─── [#14241] The THIRD shape: a write the body issues through `ctx.api` ───

  /**
   * [#14241] Why neither block above answers for a `ctx.api` write.
   *
   * `hook-body-write-unknown-field`, `action-body-write-unknown-field` and
   * `flow-node-write-unknown-field` all tell authors the same thing about
   * `ctx.api.object('<lit>').update({ stagee: … })`: it is REFUSED at run time —
   * `INVALID_FIELD` / 400, identically on every driver, before any statement is
   * built. #13858 measured that and rewrote the three messages to say it. The
   * harness it measured with was a scratch and was deleted, which left three
   * live author-facing sentences with nothing under them.
   *
   * The two blocks above are the corroboration those sentences were written
   * from, and they are about DIFFERENT call shapes:
   *
   *   • the L2 BODY block mutates `ctx.input`, which the engine folds into the
   *     CALLER's payload — refused by the POST-hook half of the door (commit b003cf2e8);
   *   • the CALLER block hands the engine a payload directly — refused by the
   *     PRE-hook half (#8682 / #8738).
   *
   * A `ctx.api` write is neither. It is a SECOND, nested engine call the body
   * makes on its own behalf, with its own payload and its own trip through the
   * door — and its verdict comes back through the VM BOUNDARY, which is exactly
   * where a code and a status can be lost with every gate green (#3918 lost
   * both directions of the payload once; #7867 lost `status` alone, and served
   * the right diagnosis at the wrong HTTP status until it was restored).
   *
   * So what these cases pin is not "the engine refuses" — that is proved above —
   * but that the refusal ARRIVES: intact, in its ADR-0112 envelope, at the
   * caller who invoked the body. Asserting `code` AND `status` is the whole
   * point; a bare `toThrow()` here would pass on the VM's flattened
   * `<name>: <message>` string, i.e. on the precise regression this exists to
   * catch.
   */

  /**
   * The hook body the lint rule's own example describes: a literal object name,
   * a nested write, one key misspelled. `capabilities: ['api.write']` because
   * the sandbox refuses the surface without it — a body that cannot reach
   * `ctx.api` at all would make these cases green for the wrong reason.
   */
  const apiTypoHook = (targetId: unknown) => ({
    name: 'deal_api_typo',
    object: 'deal',
    events: ['beforeInsert'],
    body: {
      language: 'js',
      source: `await ctx.api.object('deal').update({ id: ${JSON.stringify(targetId)}, stagee: 'won' });`,
      capabilities: ['api.write'],
    },
  });

  /** The same nested write, spelled right — the control for both faces. */
  const apiCorrectHook = (targetId: unknown) => ({
    name: 'deal_api_ok',
    object: 'deal',
    events: ['beforeInsert'],
    body: {
      language: 'js',
      source: `await ctx.api.object('deal').update({ id: ${JSON.stringify(targetId)}, stage: 'won' });`,
      capabilities: ['api.write'],
    },
  });

  /** The action face of the same write. `type: 'script'` or no handler binds. */
  const apiTypoAction = (targetId: unknown) => ({
    name: 'deal_api_typo_action',
    object: 'deal',
    type: 'script',
    body: {
      language: 'js',
      source:
        `await ctx.api.object('deal').update({ id: ${JSON.stringify(targetId)}, stagee: 'won' });` +
        ` return 'unreachable';`,
      capabilities: ['api.write'],
    },
  });

  describe("a `ctx.api` write from a HOOK body — refused before the statement", () => {
    it('the refusal reaches the caller in its ADR-0112 envelope', async () => {
      const e = await bootSql();
      // Seeded BEFORE the hook is bound, so the body's nested write names a row
      // that exists: a refusal on a missing row would be RECORD_NOT_FOUND and
      // would pin nothing about undeclared fields.
      const seed = await e.insert('deal', { stage: 'open', amount: 10 });
      bindHooksToEngine(e, [apiTypoHook(seed.id) as any], { packageId: 'deal' });

      const err: any = await e.insert('deal', { stage: 'new', amount: 20 }).catch((x: unknown) => x);

      expect(err?.code).toBe('INVALID_FIELD');
      expect(err?.status).toBe(400);
      // The envelope crossed the VM boundary as a SandboxError — the hop that
      // #3918/#7867 each broke once. `innerMessage` is the un-wrapped text a
      // toast shows; `message` carries the sandbox's origin prefix.
      expect(err).toBeInstanceOf(SandboxError);
      expect(err?.innerMessage).toBe("Unknown field 'stagee' on object 'deal'");
    }, 30000);

    it('nothing lands — not the nested write, not the write that triggered it', async () => {
      const e = await bootSql();
      const seed = await e.insert('deal', { stage: 'open', amount: 10 });
      bindHooksToEngine(e, [apiTypoHook(seed.id) as any], { packageId: 'deal' });

      await expect(e.insert('deal', { stage: 'new', amount: 20 })).rejects.toThrow();

      // The half that distinguishes a REFUSAL from a partial write.
      const rows: any[] = await e.find('deal', allRows);
      expect(rows).toHaveLength(1);
      expect(rows[0].stage).toBe('open');
      expect(rows[0]).not.toHaveProperty('stagee');
    }, 30000);

    it('CONTROL — the same nested write spelled right lands', async () => {
      const e = await bootSql();
      const seed = await e.insert('deal', { stage: 'open', amount: 10 });
      bindHooksToEngine(e, [apiCorrectHook(seed.id) as any], { packageId: 'deal' });

      // Proves the refusals above are about the undeclared key and not about a
      // `ctx.api` surface that never worked in this fixture at all.
      await e.insert('deal', { stage: 'new', amount: 20 });

      expect((await e.find('deal', rowById(seed.id)))[0].stage).toBe('won');
    }, 30000);
  });

  describe("a `ctx.api` write from an ACTION body — refused before the statement", () => {
    it('the refusal reaches the caller in its ADR-0112 envelope', async () => {
      const e = await bootSql();
      const seed = await e.insert('deal', { stage: 'open', amount: 10 });
      // The action face binds through its OWN factory rather than the engine's
      // default body runner, which is the only structural difference from the
      // hook face — same VM, same `ctx.api`, same door.
      const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: e, appId: 'deal' })(
        apiTypoAction(seed.id) as any,
      );

      const err: any = await handler!({ object: 'deal', params: {} }).catch((x: unknown) => x);

      expect(err?.code).toBe('INVALID_FIELD');
      expect(err?.status).toBe(400);
      expect(err).toBeInstanceOf(SandboxError);
      expect(err?.innerMessage).toBe("Unknown field 'stagee' on object 'deal'");
    }, 30000);

    it('the target row is untouched', async () => {
      const e = await bootSql();
      const seed = await e.insert('deal', { stage: 'open', amount: 10 });
      const handler = actionBodyRunnerFactory(new QuickJSScriptRunner(), { ql: e, appId: 'deal' })(
        apiTypoAction(seed.id) as any,
      );

      await expect(handler!({ object: 'deal', params: {} })).rejects.toThrow();

      const after: any = (await e.find('deal', rowById(seed.id)))[0];
      expect(after.stage).toBe('open');
      expect(after).not.toHaveProperty('stagee');
    }, 30000);
  });
});

// ─── [#20805] A DECLARED field no store has a column for: `formula` ────────

/**
 * [#20805] The same question one field class over, closed the same way: by the
 * engine, in front of the driver.
 *
 * A `formula` field is DECLARED, so neither half of the declared-field door
 * above sees it; it is VIRTUAL (computed on read), so no driver has a column
 * for it. A full read returns the key, so every record written back carries
 * it. Measured on `main` 5bed1f6caf before the computed-field door existed: the
 * key entered the SQL statement and the WHOLE write failed — `SqliteError`
 * "table … has no column named doubled", no `status`, no `field`, on insert
 * (every context) and update.
 *
 * Now the engine strips the value on every write path, in every context, and
 * reports it under `computed` — never `readonly`, and never a refusal. The
 * recording-driver pins (batch, `insertMany`, multi, strict, the hooks' view)
 * are `packages/objectql/src/engine-formula-write-strip.test.ts`; this block
 * holds the real SQL table, which has no column for the key to land in.
 * PostgreSQL is not a cell here: this file reads no live server's URL.
 */
const FORMULA_OBJECT = {
  name: 'fx_proj',
  fields: {
    n: { type: 'number', name: 'n' },
    title: { type: 'text', name: 'title' },
    doubled: { type: 'formula', name: 'doubled', expression: 'record.n * 2' },
    note: { type: 'text', name: 'note', readonly: true },
  },
};

describe('#20805 a caller-supplied formula value — stripped and reported as computed', () => {
  let engine: ObjectQL | null = null;
  let dir: string | null = null;
  let noise: ExpectedReadRefusalCapture | null = null;

  afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = null;
    if (dir) { rmSync(dir, { recursive: true, force: true }); dir = null; }
    // The same PIN the block above asserts, for the same `sys_organization`
    // read (withheld where it fires, required nowhere).
    expect(noise?.silentChannels([]) ?? ['no capture was installed']).toEqual([]);
    noise = null;
  });

  async function bootFormula(): Promise<{ e: ObjectQL; driver: any }> {
    dir = mkdtempSync(join(tmpdir(), 'os-20805-'));
    const driver: any = new SqlDriver({
      client: 'better-sqlite3',
      connection: { filename: join(dir, 'data.sqlite') },
      useNullAsDefault: true,
    });
    noise = captureExpectedReadRefusals([ABSENT_TENANCY_TABLE]);
    noise.captureDriver(driver);
    await driver.initObjects([FORMULA_OBJECT]); // a REAL table: no `doubled` column
    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(FORMULA_OBJECT as any);
    return { e: engine, driver };
  }

  /** The row as the DRIVER holds it — below the engine's read-side formula hydration. */
  const stored = async (driver: any, id: unknown) => (await driver.find('fx_proj', rowById(id)))[0];

  const COMPUTED = { object: 'fx_proj', fields: ['doubled'], reason: 'computed' };

  it(
    'insert and update answer success, report computed, and store no such key',
    async () => {
      const { e, driver } = await bootFormula();

      const onInsert: unknown[] = [];
      const row = await e.insert('fx_proj', { n: 1, title: 'a', doubled: 5 }, { onFieldsDropped: (ev) => onInsert.push(ev) });
      expect(onInsert).toEqual([COMPUTED]);
      expect(await stored(driver, row.id)).not.toHaveProperty('doubled');
      expect(await stored(driver, row.id)).toMatchObject({ n: 1, title: 'a' });

      const onUpdate: unknown[] = [];
      await e.update('fx_proj', { id: row.id, n: 4, doubled: 99 }, { onFieldsDropped: (ev) => onUpdate.push(ev) });
      expect(onUpdate).toEqual([COMPUTED]);
      expect(await stored(driver, row.id)).not.toHaveProperty('doubled');
      // The writable field beside it DID land, and the formula answers from it.
      expect(await stored(driver, row.id)).toMatchObject({ n: 4 });
      expect(((await e.find('fx_proj', rowById(row.id)))[0] as any).doubled).toBe(8);

      // Every context: a system writer has no column to land in either.
      const onSystem: unknown[] = [];
      const sys = await e.insert('fx_proj', { n: 2, doubled: 7 }, { context: { isSystem: true }, onFieldsDropped: (ev: unknown) => onSystem.push(ev) } as any);
      expect(onSystem).toEqual([COMPUTED]);
      expect(await stored(driver, sys.id)).not.toHaveProperty('doubled');
    },
    30000,
  );

  it(
    'engine.validate strips and reports the same, and refuses an unknown key as insert does',
    async () => {
      const { e } = await bootFormula();

      const onValidate: unknown[] = [];
      const verdict = await e.validate('fx_proj', { n: 1, doubled: 5 }, { onFieldsDropped: (ev) => onValidate.push(ev) });
      expect(verdict.valid).toBe(true);
      expect(onValidate).toEqual([COMPUTED]);

      const onValidateUnknown: any = await e.validate('fx_proj', { n: 1, nope: 5 }).catch((x: unknown) => x);
      const onInsertUnknown: any = await e.insert('fx_proj', { n: 1, nope: 5 } as any).catch((x: unknown) => x);
      for (const err of [onValidateUnknown, onInsertUnknown]) {
        expect(err?.code).toBe('INVALID_FIELD');
        expect(err?.status).toBe(400);
        expect(err?.field).toBe('nope');
      }
    },
    30000,
  );

  it(
    'controls — a static readonly key is still stripped under readonly, a writable field still writes',
    async () => {
      const { e, driver } = await bootFormula();

      const events: unknown[] = [];
      const row = await e.insert('fx_proj', { n: 3, title: 'kept', note: 'forged' }, { onFieldsDropped: (ev) => events.push(ev) });
      expect(events).toEqual([{ object: 'fx_proj', fields: ['note'], reason: 'readonly' }]);
      const held = await stored(driver, row.id);
      expect(held).toMatchObject({ n: 3, title: 'kept' });
      expect(held?.note ?? null).toBeNull();
    },
    30000,
  );
});
