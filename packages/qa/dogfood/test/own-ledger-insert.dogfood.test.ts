// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app's own code may insert into the app's own append-only object, on a real
 * boot (#44280, ruling 8013726162): two packages, each with a ledger of its own,
 * and an action, a hook, a job and a flow in each.
 *
 * An insert into an append-only object by app-authored automation is told once
 * per kind and object that a coming release refuses it. The body of the package
 * that owns the object is not told; every other body is, as before.
 *
 * What is pinned, in both directions, so neither package is special:
 *  - each of the four kinds, inserting into its own package's ledger: no notice;
 *    into the other package's: the notice. Either way the row lands and names
 *    the person or the run behind it;
 *  - the body that WRITES is judged, not the one that set it off: a hook fired
 *    by the other package's action, a sub-flow of the other package's flow;
 *  - what is stored in this environment: in a package made here, one owner with
 *    that package's stored object and not with a shipped one's; in no package,
 *    the environment, one owner on both sides;
 *  - `sys_audit_log` keeps the notice for every app.
 *
 * The notice is said once per kind and object per process. So a case that reads
 * both sides on one ledger inserts for the owner FIRST, and every other case has
 * a ledger of its own.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const PACKAGES = ['ownla', 'ownlb'] as const;
type Ns = (typeof PACKAGES)[number];
const other = (ns: Ns): Ns => (ns === 'ownla' ? 'ownlb' : 'ownla');
const idOf = (ns: string) => `com.dogfood.${ns}`;
const SYSTEM = { isSystem: true } as const;

const ledger = (name: string) => ({
  name, label: name, managedBy: 'append-only', nameField: 'who', sharingModel: 'public_read',
  fields: { who: { type: 'text', label: 'Who' } },
});
const doc = (name: string) => ({
  name, label: name, nameField: 'title', sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' } },
});
const insertInto = (object: string, who: string) => `await ctx.api.object('${object}').insert({ who: '${who}' });`;
const js = (source: string) => ({ language: 'js', source, capabilities: ['api.read', 'api.write'] });
const action = (name: string, objectName: string, source: string) => ({
  name, label: name, objectName, type: 'script', locations: ['list'], body: js(`${source} return { ok: true };`),
});
/** Inserts into the ledger a new document's title names. */
const hook = (name: string, object: string, who: string) => ({
  name, label: name, object, events: ['afterInsert'], runAs: 'system',
  body: js(`if (ctx.input.title) await ctx.api.object(ctx.input.title).insert({ who: '${who}' });`),
});
const flow = (name: string, ...steps: ReadonlyArray<Record<string, unknown>>) => ({
  // `screen`: a flow a person starts by name.
  name, label: name, type: 'screen', status: 'active', runAs: 'system',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    ...steps.map((step, i) => ({ id: `step${i}`, label: `Step ${i}`, ...step })),
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: ['start', ...steps.map((_step, i) => `step${i}`)].map((source, i) => ({ id: `e${i}`, source, target: i < steps.length ? `step${i}` : 'end' })),
});
const ask = { type: 'screen', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } };
const create = (objectName: string, who: string) => ({ type: 'create_record', config: { objectName, fields: { who } } });

/**
 * One package: its ledgers, its document, and one body of each kind per target
 * ledger. `*_nested_*` take the row of a body another package's body set off.
 */
function pack(ns: Ns) {
  const targets = [ns, other(ns)];
  return {
    manifest: {
      id: idOf(ns), name: ns, namespace: ns, version: '1.0.0', type: 'app',
      ...(ns === 'ownla' ? { dependencies: { [idOf('ownlb')]: '*' } } : {}),
      objects: [
        ...['entry', 'open', 'nested_own', 'nested_other', 'sub_own', 'sub_other', 'resumed'].map((name) => ledger(`${ns}_${name}`)),
        doc(`${ns}_doc`),
      ],
      actions: [
        ...targets.map((to) => action(`${ns}_post_${to}`, `${ns}_doc`, insertInto(`${to}_entry`, `${ns}-action`))),
        ...['update', 'delete'].map((verb) => action(`${ns}_${verb}_own`, `${ns}_doc`,
          `const [row] = await ctx.api.object('${ns}_entry').find({}); `
          + `await ctx.api.object('${ns}_entry').${verb}(${verb === 'update' ? "{ who: 'changed' }, " : ''}{ where: { id: row.id } });`)),
        action(`${ns}_audit`, `${ns}_doc`, `await ctx.api.object('sys_audit_log').insert({ action: 'create', object_name: '${ns}_doc' });`),
        // Each sets off the other package's hook, and writes no ledger itself.
        ...[`${other(ns)}_nested_own`, `${ns}_nested_other`].map((into) => action(`${ns}_touch_${into}`, `${ns}_doc`,
          `await ctx.api.object('${other(ns)}_doc').insert({ title: '${into}' });`)),
      ],
      hooks: [hook(`${ns}_on_doc`, `${ns}_doc`, `${ns}-hook`)],
      jobs: targets.map((to) => ({
        name: `${ns}_job_${to}`, label: 'Post', schedule: { type: 'interval', intervalMs: 3_600_000 },
        body: js(insertInto(`${to}_entry`, `${ns}-job`)),
      })),
      flows: [
        ...targets.map((to) => flow(`${ns}_flow_${to}`, create(`${to}_entry`, `${ns}-flow`))),
        // ownla depends on ownlb, so its flows may call ownlb's.
        ...(ns === 'ownlb'
          ? ['ownlb_sub_own', 'ownla_sub_other'].map((into) => flow(`ownlb_into_${into}`, create(into, 'ownlb-flow')))
          : [
              ...['ownlb_sub_own', 'ownla_sub_other'].map((into) => flow(`ownla_call_${into}`, { type: 'subflow', config: { flowName: `ownlb_into_${into}` } })),
              ...['ownla_resumed', 'ownlb_resumed'].map((into) => flow(`ownla_ask_${into}`, ask, create(into, 'ownla-flow'))),
            ]),
      ],
    },
  };
}

const app = {
  manifest: { id: 'com.dogfood.ownledger', name: 'ownledger', namespace: 'ownledger', version: '1.0.0', type: 'app' },
  requires: ['automation', 'triggers', 'queue', 'job', 'audit'],
  objects: [],
  packages: PACKAGES.map(pack),
};

describe('an app inserts into its own append-only object', () => {
  let dir: string;
  let stack: VerifyStack;
  let admin: string;
  let adminId: string;
  let warned: string[] = [];
  let priorSwitch: string | undefined;

  async function boot(): Promise<void> {
    await stack?.stop();
    stack = await bootStack(app as never, { databaseFile: join(dir, 'verify.db') } as never);
    admin = await stack.signIn();
    const { logger } = stack.kernel as unknown as { logger: { warn(message: unknown, ...rest: unknown[]): void } };
    const warn = logger.warn.bind(logger);
    logger.warn = (message, ...rest) => { warned.push(String(message)); warn(message, ...rest); };
  }
  const engine = async () => (await stack.kernel.getServiceAsync('objectql')) as any;
  const rows = async (object: string, where: Record<string, unknown>): Promise<any[]> => (await engine()).find(object, { where, context: SYSTEM });

  beforeAll(async () => {
    priorSwitch = process.env[SCHEDULED_WORK_ENV];
    process.env[SCHEDULED_WORK_ENV] = 'true';
    dir = mkdtempSync(join(tmpdir(), 'dogfood-own-ledger-'));
    await boot();
    adminId = (await rows('sys_user', {}))[0].id;
  }, 240_000);
  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
    if (priorSwitch === undefined) delete process.env[SCHEDULED_WORK_ENV];
    else process.env[SCHEDULED_WORK_ENV] = priorSwitch;
  });

  async function send(method: string, path: string, body?: unknown): Promise<any> {
    const res = await stack.apiAs(admin, method, path, body);
    const text = await res.text();
    expect(res.status, `${method} ${path}: ${text}`).toBeLessThan(300);
    const answered = text ? JSON.parse(text) : undefined;
    expect(answered?.success ?? true, `${method} ${path}: ${text}`).toBe(true);
    return answered;
  }
  /** Runs `act`, waits for its row, and answers the row and the kinds of body the notice named for `object`. */
  async function post(act: () => Promise<unknown>, object: string, who: string): Promise<{ row: any; told: string[] }> {
    warned = [];
    const before = new Set((await rows(object, { who })).map((row) => row.id));
    const added = async () => (await rows(object, { who })).filter((row) => !before.has(row.id));
    await act();
    await expect.poll(async () => (await added()).length, { timeout: 10_000 }).toBe(1);
    const told = warned
      .filter((line) => line.includes(`Deprecated: inserting into '${object}' from `))
      .map((line) => /from (?:a|an) (\w+)/.exec(line)![1]!);
    return { row: (await added())[0], told };
  }

  /** How each kind of body is started, and the word the notice names it by. */
  const START: Record<string, (from: string, to: string, ledgerName?: string) => Promise<unknown>> = {
    action: (from, to) => send('POST', `/actions/${from}_doc/${from}_post_${to}`, {}),
    hook: (from, to, ledgerName = 'entry') => send('POST', `/data/${from}_doc`, { title: `${to}_${ledgerName}` }),
    job: (from, to) => (stack.kernel.getService('job') as { trigger(name: string): Promise<void> }).trigger(`${from}_job_${to}`),
    flow: (from, to) => send('POST', `/automation/${from}_flow_${to}/trigger`, {}),
  };

  for (const own of PACKAGES) {
    for (const kind of Object.keys(START)) {
      it(`${kind} of ${own}: no notice for its own ledger; ${other(own)}'s into the same ledger is told`, async () => {
        const mine = await post(() => START[kind]!(own, own), `${own}_entry`, `${own}-${kind}`);
        expect(mine.told).toEqual([]);
        // Who caused the row stays visible: the person, or, for a job, nobody.
        expect(mine.row.created_by ?? null).toBe(kind === 'job' ? null : adminId);

        const theirs = await post(() => START[kind]!(other(own), own), `${own}_entry`, `${other(own)}-${kind}`);
        expect(theirs.told).toEqual([kind]);
      }, 60_000);
    }

    it(`a hook of ${own} fired by ${other(own)}'s action is ${own}'s: its own ledger, no notice; the action's package's ledger, the notice`, async () => {
      const caller = other(own);
      const fire = (into: string) => () => send('POST', `/actions/${caller}_doc/${caller}_touch_${into}`, {});
      expect((await post(fire(`${own}_nested_own`), `${own}_nested_own`, `${own}-hook`)).told).toEqual([]);
      expect((await post(fire(`${caller}_nested_other`), `${caller}_nested_other`, `${own}-hook`)).told).toEqual(['hook']);
    }, 60_000);
  }

  it("a sub-flow is its own package's, not the calling flow's: its own ledger, no notice; the caller's package's ledger, the notice", async () => {
    const call = (into: string) => () => send('POST', `/automation/ownla_call_${into}/trigger`, {});
    expect((await post(call('ownlb_sub_own'), 'ownlb_sub_own', 'ownlb-flow')).told).toEqual([]);
    expect((await post(call('ownla_sub_other'), 'ownla_sub_other', 'ownlb-flow')).told).toEqual(['flow']);
  }, 60_000);

  it('a flow that waited is still its package\'s when it goes on, in this process and after a restart', async () => {
    const start = async (into: string): Promise<string> => (await send('POST', `/automation/ownla_ask_${into}/trigger`, {})).data.runId;
    const goOn = (into: string, runId: string) => () => send('POST', `/automation/ownla_ask_${into}/runs/${runId}/resume`, { inputs: { comment: 'go on' } });
    const waits = await start('ownla_resumed');
    expect((await post(goOn('ownla_resumed', await start('ownla_resumed')), 'ownla_resumed', 'ownla-flow')).told).toEqual([]);
    expect((await post(goOn('ownlb_resumed', await start('ownlb_resumed')), 'ownlb_resumed', 'ownla-flow')).told).toEqual(['flow']);
    await boot();
    expect((await post(goOn('ownla_resumed', waits), 'ownla_resumed', 'ownla-flow')).told).toEqual([]);
  }, 120_000);

  it.each(['update', 'delete'])("the owner's own %s of a ledger row is refused, and the row stays as it was", async (verb) => {
    const before = await rows('ownla_entry', {});
    expect(before.length).toBeGreaterThan(0);
    const res = await stack.apiAs(admin, 'POST', `/actions/ownla_doc/ownla_${verb}_own`, {});
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("added by the object's owner and never changed or deleted afterwards");
    expect(await rows('ownla_entry', {})).toEqual(before);
  }, 60_000);

  /**
   * What is stored in this environment. Package C is made here; the
   * environment's own items are in no package. Each inserts into its own
   * ledger, and into another owner's: C into package A's, the environment into
   * C's.
   */
  describe('metadata stored in this environment', () => {
    const C = 'ownlc';
    const ENV = 'ownle';
    /** The stored items of `ns`: a ledger, a document, and one body of each kind per target ledger. */
    const items = (ns: string, targets: readonly string[]): Array<[type: string, item: { name: string } & Record<string, unknown>]> => [
      ['object', ledger(`${ns}_open`)],
      ['object', doc(`${ns}_doc`)],
      ['hook', hook(`${ns}_on_doc`, `${ns}_doc`, `${ns}-hook`)],
      ...targets.flatMap((to): Array<[string, { name: string } & Record<string, unknown>]> => [
        ['action', action(`${ns}_post_${to}`, `${ns}_doc`, insertInto(`${to}_open`, `${ns}-action`))],
        ['flow', flow(`${ns}_flow_${to}`, create(`${to}_open`, `${ns}-flow`))],
      ]),
    ];

    beforeAll(async () => {
      await send('POST', '/packages', { manifest: { id: idOf(C), name: C, namespace: C, version: '1.0.0', type: 'app', dependencies: { [idOf('ownla')]: '*' } } });
      for (const [type, item] of items(C, [C, 'ownla'])) await send('PUT', `/meta/${type}/${item.name}?package=${idOf(C)}`, item);
      // No door creates an item in no package any more; an environment that has
      // some holds them as rows, laid here as they are stored.
      const now = new Date().toISOString();
      for (const [type, item] of items(ENV, [ENV, C])) {
        await (await engine()).insert('sys_metadata', {
          type, name: item.name, package_id: null, scope: 'platform', state: 'active', version: 1, checksum: null,
          created_at: now, updated_at: now, metadata: JSON.stringify(item),
        }, { context: SYSTEM });
      }
      await boot();
    }, 120_000);

    for (const [who, ns, other] of [['a package made here', C, 'ownla'], ['the environment', ENV, C]] as const) {
      it.each(['action', 'hook', 'flow'])(`${who}: its own %s is not told for its own ledger, and is for another owner's`, async (kind) => {
        const mine = await post(() => START[kind]!(ns, ns, 'open'), `${ns}_open`, `${ns}-${kind}`);
        expect(mine.told).toEqual([]);
        expect(mine.row.created_by).toBe(adminId);
        const theirs = await post(() => START[kind]!(ns, other, 'open'), `${other}_open`, `${ns}-${kind}`);
        expect(theirs.told).toEqual([kind]);
      }, 60_000);
    }
  });

  it("sys_audit_log keeps the notice: the platform's ledger is no app's", async () => {
    warned = [];
    await send('POST', '/actions/ownla_doc/ownla_audit', {});
    expect(warned.filter((line) => line.includes("inserting into 'sys_audit_log' from an action body"))).toHaveLength(1);
  }, 60_000);
});
