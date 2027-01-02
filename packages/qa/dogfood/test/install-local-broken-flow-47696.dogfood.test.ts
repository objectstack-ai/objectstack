// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47696] A package with a flow the automation engine cannot register is not
// installed, on the real showcase composition (ruling 8283614237).
//
// Before: the install answered 200 with `hotLoaded: true`, the engine refused
// the flow with one line in the log, and running the flow answered 404. The
// verdict's parity with the registration is pinned case by case in
// `engine-judge-packaged-flow.test.ts` (`@objectstack/service-automation`),
// which flows and objects are read in `marketplace-install-flow-refusal.test.ts`
// (`@objectstack/cloud-connection`). Pinned here, through the two together:
//
//   1. a fresh install and a dry run of a broken flow are refused, and nothing
//      of the package is served or listed;
//   2. an upgrade to a broken flow is refused, and the installed version goes
//      on running;
//   3. the engine's own reading of a package's flow decides, not a save's: a
//      flow its package ships switched off, one that needs a secret nobody has
//      set yet, and one a save would refuse today all install;
//   4. a flow is typed with the object its own package delivers;
//   5. a package installed BEFORE this rule, with a broken flow, still loads
//      after a restart: its objects are served, its other flow runs, and only
//      the broken one is refused, as until now. It can be repaired by an upgrade.

import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootShowcase } from './showcase-boot.js';

type Rec = Record<string, unknown>;
type Answer = { status: number; body: any };

const ROUTE = '/marketplace/install-local';
const START = { id: 'start', type: 'start', label: 'Start' };
const END = { id: 'end', type: 'end', label: 'End' };
const flow = (name: string, over: Rec = {}): Rec => ({
  name, label: name, type: 'autolaunched', status: 'active', nodes: [START, END],
  edges: [{ id: 'e1', source: 'start', target: 'end' }], ...over,
});
const through = (name: string, node: Rec, start?: Rec): Rec => flow(name, {
  nodes: [start ? { ...START, config: start } : START, { id: 'm', label: 'Middle', ...node }, END],
  edges: [{ id: 'e1', source: 'start', target: 'm' }, { id: 'e2', source: 'm', target: 'end' }],
});
/** The two flows of the card. */
const noSource = (name: string) => through(name, { type: 'script', config: { body: { language: 'js', capabilities: [] } } });
const noSecret = (name: string) => flow(name, { type: 'api' });
const pause = (id: string) => ({ id, type: 'wait', label: id, waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } });
const twoPauses = (name: string) => flow(name, {
  nodes: [START, pause('a'), pause('b'), END],
  edges: [['start', 'a'], ['start', 'b'], ['a', 'end'], ['b', 'end']].map(([source, target], i) => ({ id: `e${i}`, source, target })),
});
/** Reads a date field of the package's own object as a time: refused where the field is a `date`. */
const dueAsTime = (ns: string) => through(`${ns}_due`, {
  type: 'assignment', config: { assignments: { at: { dialect: 'cel', source: 'timestamp(record.due)' } } },
}, { objectName: `${ns}_item`, triggerType: 'record-after-update' });

/** Subtracts two columns the platform adds to the package's own object: date-times, which carry no `-`. */
const columnsSubtracted = (ns: string) => through(`${ns}_age`, {
  type: 'assignment', config: { assignments: { age: { dialect: 'cel', source: 'record.updated_at - record.created_at' } } },
}, { objectName: `${ns}_item`, triggerType: 'record-after-update' });

const idOf = (ns: string) => `com.dogfood.${ns}`;
const pkg = (ns: string, flows: Rec[], { version = '1.0.0', due = 'datetime' } = {}) => ({
  id: idOf(ns), namespace: ns, name: ns, version, type: 'app',
  objects: [{
    name: `${ns}_item`, label: 'Item', pluralLabel: 'Items', sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name' }, due: { type: due, label: 'Due' } },
  }],
  flows,
});

describe('dogfood: a package with a flow that cannot be registered is not installed (#47696)', () => {
  let storageDir: string;
  let stack: VerifyStack;
  let token: string;

  const boot = async (): Promise<void> => {
    stack = await bootShowcase({ extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })] });
    token = await stack.signIn();
  };
  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const install = (manifest: unknown, options: Rec = {}) => call('POST', ROUTE, { manifest, ...options });
  const run = async (name: string) => (await call('POST', `/automation/${name}/trigger`, {})).status;
  const listed = async () => ((await call('GET', ROUTE)).body?.data?.items ?? []).map((i: any) => [i.manifestId, i.version]);
  const refusedFor = (answer: Answer, name: string, says: RegExp): void => {
    expect(answer.status, JSON.stringify(answer.body)).toBe(422);
    expect(answer.body.error.code).toBe('INVALID_METADATA');
    expect(answer.body.error.message).toMatch(says);
    expect(answer.body.error.message).toContain('Nothing was installed or written.');
    expect(answer.body.error.details.failedItem).toEqual({ type: 'flow', name });
    expect(answer.body.error.details.path).toMatch(/^flows\[0\]/);
  };

  beforeAll(async () => {
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-install-broken-flow-'));
    await boot();
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it.each([
    ['a script node without a source', 'bfsrc', noSource('bfsrc_run'), /body\.source/],
    ['an api flow without a secret', 'bfapi', noSecret('bfapi_run'), /config\.secret/],
  ])('%s: the install and its dry run are refused, and nothing of the package is there', async (_case, ns, body, says) => {
    refusedFor(await install(pkg(ns, [body]), { dryRun: true }), `${ns}_run`, says);
    refusedFor(await install(pkg(ns, [body])), `${ns}_run`, says);
    expect(await listed()).toEqual([]);
    expect(readdirSync(storageDir).filter((f) => f.includes(ns))).toEqual([]);
    expect((await call('GET', `/meta/object/${ns}_item`)).status).toBe(404);
    expect((await call('GET', `/meta/flow/${ns}_run`)).status).toBe(404);
  });

  it('an upgrade to a broken flow is refused, and the installed version goes on running', async () => {
    expect((await install(pkg('bfupg', [flow('bfupg_run')]))).status).toBe(200);
    expect(await run('bfupg_run')).toBe(200);
    refusedFor(await install(pkg('bfupg', [noSource('bfupg_run')], { version: '1.1.0' })), 'bfupg_run', /body\.source/);
    expect(await listed()).toEqual([[idOf('bfupg'), '1.0.0']]);
    expect(await run('bfupg_run')).toBe(200);
  });

  it('a flow is typed with the columns the platform adds to its object', async () => {
    refusedFor(await install(pkg('bfcol', [columnsSubtracted('bfcol')])), 'bfcol_age', /updated_at/);
    expect((await call('GET', '/meta/flow/bfcol_age')).status).toBe(404);
  });

  // A key the registration takes off or turns into another: as posted, the flow schema would refuse each.
  it.each([
    ['a read-time verdict copied from a metadata read', 'bfcopy', { _diagnostics: { valid: true } }],
    ['a docsUrl that is no URL', 'bfurl', { protection: { lock: 'no-delete', docsUrl: 'internal policy' } }],
    ['a long reason beside no lock', 'bfnolock', { protection: { lock: 'none', reason: 'r'.repeat(600) } }],
  ])('a flow with %s runs, so it installs', async (_case, ns, over) => {
    const answer = await install(pkg(ns, [flow(`${ns}_run`, over)]));
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(await run(`${ns}_run`)).toBe(200);
  });

  it('the long reason of a lock that binds or of a flow marked a draft, and a version that is no string, are refused as the registration refuses them', async () => {
    refusedFor(await install(pkg('bflock', [flow('bflock_run', { protection: { lock: 'full', reason: 'r'.repeat(600) } })])), 'bflock_run', /_lockReason/);
    const draft = { _draft: true, protection: { lock: 'none', reason: 'r'.repeat(600) } };
    refusedFor(await install(pkg('bfdraft', [flow('bfdraft_run', draft)])), 'bfdraft_run', /_lockReason/);
    refusedFor(await install({ ...pkg('bfver', [flow('bfver_run')]), version: 2 }), 'bfver_run', /_packageVersion/);
    expect((await call('GET', '/meta/flow/bflock_run')).status).toBe(404);
    expect((await call('GET', '/meta/flow/bfver_run')).status).toBe(404);
  });

  it('the door judges the flow and the fields the engine is handed when the package registers', async () => {
    const engine = await stack.kernel.getServiceAsync<any>('automation');
    const judged = vi.spyOn(engine, 'judgePackagedFlow');
    const registered = vi.spyOn(engine, 'registerFlow');
    try {
      const odd = { _diagnostics: { valid: true }, _draft: true, protection: { lock: 'full', reason: 'Audit', docsUrl: 'internal policy' } };
      const plain = { protection: { lock: 'none', reason: 'None' } };
      const answer = await install({
        ...pkg('bfsame', [flow('bfsame_a', { label: 'replaced' }), flow('bfsame_a', odd), flow('bfsame_b', plain)], { version: '1.2.3' }),
        plugins: [{ name: 'nested', flows: [flow('bfsame_c', odd)] }],
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      expect(judged.mock.calls.map(([name]) => name)).toEqual(['bfsame_a', 'bfsame_b', 'bfsame_c']);
      for (const [name, definition] of judged.mock.calls) {
        const handed = registered.mock.calls.filter(([n]) => n === name).slice(-1)[0];
        expect(definition, String(name)).toEqual(handed?.[1]);
      }
      const types = (fields: any) => Object.fromEntries(Object.entries<any>(fields).map(([name, field]) => [name, field.type]));
      const engineQl = await stack.kernel.getServiceAsync<any>('objectql');
      const served = types(engineQl.registry.getObject('bfsame_item').fields);
      const said = types((judged.mock.calls[0]![2] as (object: string) => unknown)('bfsame_item'));
      expect(said).toMatchObject({ due: 'datetime', created_at: 'datetime', updated_at: 'datetime' });
      // The search companion is the one column a registration adds that the door leaves out: a text.
      expect(Object.keys(served).filter((name) => served[name] !== said[name]).map((name) => served[name]).filter((t) => t !== 'text')).toEqual([]);
    } finally {
      judged.mockRestore();
      registered.mockRestore();
    }
  });

  it('a flow shipped switched off, one whose secret is not set yet, and one only a save refuses: all install, and upgrade', async () => {
    const flows = [
      flow('bfok_off', { defaultActive: false }),
      flow('bfok_hook', { type: 'api', nodes: [{ ...START, config: { secretRef: 'BFOK_HOOK_SECRET' } }, END] }),
      twoPauses('bfok_wait'),
    ];
    for (const version of ['1.0.0', '1.1.0']) {
      const answer = await install(pkg('bfok', flows, { version }));
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    }
    for (const { name } of flows) {
      expect((await call('GET', `/meta/flow/${name as string}`)).body?.registration?.state, String(name)).toBe('registered');
    }
  });

  it('a flow is read with the object its own package delivers', async () => {
    refusedFor(await install(pkg('bfdue', [dueAsTime('bfdue')], { due: 'date' })), 'bfdue_due', /timestamp/);
    const answer = await install(pkg('bfdue', [dueAsTime('bfdue')], { due: 'datetime' }));
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  });

  describe('a package installed before this rule, over a restart', () => {
    beforeAll(async () => {
      // What an older runtime left: the ledger entry of an installed package,
      // one of whose flows the engine refuses.
      expect((await install(pkg('bfold', [flow('bfold_good'), flow('bfold_bad')]))).status).toBe(200);
      const file = readdirSync(storageDir).map((f) => join(storageDir, f)).find((f) => f.endsWith('.json') && f.includes('bfold'))!;
      const entry = JSON.parse(readFileSync(file, 'utf8'));
      entry.manifest.flows[1] = noSecret('bfold_bad');
      await stack.stop();
      writeFileSync(file, JSON.stringify(entry));
      await boot();
    }, 300_000);

    it('it loads: listed, its object served, its other flow runs; the broken one is refused, as before', async () => {
      const entry = (await call('GET', ROUTE)).body.data.items.find((i: any) => i.manifestId === idOf('bfold'));
      expect(entry).toBeDefined();
      expect(entry.notLoaded).toBeUndefined();
      expect((await call('GET', '/data/bfold_item')).status).toBe(200);
      expect(await run('bfold_good')).toBe(200);
      expect(await run('bfold_bad')).toBe(404);
      expect((await call('GET', '/meta/flow/bfold_bad')).body?.registration?.state).toBe('refused');
    });

    it('an upgrade that repairs the flow installs, and the flow runs', async () => {
      const answer = await install(pkg('bfold', [flow('bfold_good'), flow('bfold_bad')], { version: '1.1.0' }));
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      expect(await run('bfold_bad')).toBe(200);
    });
  });
});
