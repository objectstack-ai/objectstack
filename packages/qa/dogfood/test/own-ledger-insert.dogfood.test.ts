// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app's own code may insert into the app's own append-only object, and no
 * other automation may, on a real boot (#44280, ruling 8013726162; #45005): two
 * packages, each with a ledger of its own, and an action, a hook, a job and a
 * flow in each.
 *
 * What is pinned, in both directions, so neither package is special:
 *  - each of the four kinds, inserting into its own package's ledger: the row
 *    lands and names the person or the run behind it; into the other package's:
 *    `PERMISSION_DENIED`, delivered as that kind delivers a refusal, no row;
 *  - the body that WRITES is judged, not the one that set it off: a hook fired
 *    by the other package's action, a sub-flow of the other package's flow;
 *  - what is stored in this environment: in a package made here, one owner with
 *    that package's stored object and not with a shipped one's; in no package,
 *    the environment, one owner on both sides;
 *  - a source the server cannot name is refused, for a ledger of any package:
 *    an action handler and a hook that host code registers, a flow registered
 *    from code, and a run that goes on with an old version of its flow read
 *    back from the stored history;
 *  - a refused insert ends its body as any other refused write does;
 *  - `sys_audit_log` is no app's, and the platform still records every write.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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
const askStep = { type: 'screen', config: { title: 'Ask', fields: [{ name: 'comment', label: 'Comment', type: 'text' }] } };
const create = (objectName: string, who: string) => ({ type: 'create_record', config: { objectName, fields: { who } } });

const job = (name: string, source: string) => ({
  name, label: 'Post', schedule: { type: 'interval', intervalMs: 3_600_000 }, body: js(source),
});
/**
 * A body of package A that writes an ordinary record first and is refused
 * second: an insert into B's ledger, or a change of its own, which was always
 * refused.
 */
const HALF = ['insert', 'update'] as const;
const half = (kind: string, verb: (typeof HALF)[number]) =>
  `await ctx.api.object('ownla_plain').insert({ title: '${kind} ${verb}' }); `
  + (verb === 'insert' ? insertInto('ownlb_open', 'half') : `await ctx.api.object('ownla_open').update({ who: 'changed' }, { where: { who: 'seeded' } });`);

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
        ...['doc', 'plain', 'half'].map((name) => doc(`${ns}_${name}`)),
      ],
      actions: [
        ...targets.map((to) => action(`${ns}_post_${to}`, `${ns}_doc`, insertInto(`${to}_entry`, `${ns}-action`))),
        ...['update', 'delete'].map((verb) => action(`${ns}_${verb}_own`, `${ns}_doc`,
          `const [row] = await ctx.api.object('${ns}_entry').find({}); `
          + `await ctx.api.object('${ns}_entry').${verb}(${verb === 'update' ? "{ who: 'changed' }, " : ''}{ where: { id: row.id } });`)),
        action(`${ns}_audit`, `${ns}_doc`, `await ctx.api.object('sys_audit_log').insert({ action: 'create', object_name: '${ns}_doc' });`),
        ...(ns === 'ownla' ? HALF.map((verb) => action(`ownla_half_${verb}`, 'ownla_doc', half('action', verb))) : []),
        // Its handler is registered by host code, and the other one fires a host hook.
        { name: `${ns}_host`, label: 'Host', objectName: `${ns}_doc`, type: 'script', locations: ['list'], target: `${ns}_host_handler` },
        action(`${ns}_touch_plain`, `${ns}_doc`, `await ctx.api.object('${ns}_plain').insert({ title: 'host hook' });`),
        // Each sets off the other package's hook, and writes no ledger itself.
        ...[`${other(ns)}_nested_own`, `${ns}_nested_other`].map((into) => action(`${ns}_touch_${into}`, `${ns}_doc`,
          `await ctx.api.object('${other(ns)}_doc').insert({ title: '${into}' });`)),
      ],
      hooks: [
        hook(`${ns}_on_doc`, `${ns}_doc`, `${ns}-hook`),
        ...(ns === 'ownla'
          ? [{
              name: 'ownla_on_half', label: 'Half', object: 'ownla_half', events: ['afterInsert'], runAs: 'system',
              body: js(HALF.map((verb) => `if (ctx.input.title === '${verb}') { ${half('hook', verb)} }`).join('\n')),
            }]
          : []),
      ],
      jobs: [
        ...targets.map((to) => job(`${ns}_job_${to}`, insertInto(`${to}_entry`, `${ns}-job`))),
        ...(ns === 'ownla' ? HALF.map((verb) => job(`ownla_half_${verb}`, half('job', verb))) : []),
      ],
      flows: [
        ...targets.map((to) => flow(`${ns}_flow_${to}`, create(`${to}_entry`, `${ns}-flow`))),
        ...(ns === 'ownla'
          ? HALF.map((verb) => flow(`ownla_half_${verb}`,
              { type: 'create_record', config: { objectName: 'ownla_plain', fields: { title: `flow ${verb}` } } },
              verb === 'insert'
                ? create('ownlb_open', 'half')
                : { type: 'update_record', config: { objectName: 'ownla_open', filter: { who: 'seeded' }, fields: { who: 'changed' } } }))
          : []),
        // ownla depends on ownlb, so its flows may call ownlb's.
        ...(ns === 'ownlb'
          ? ['ownlb_sub_own', 'ownla_sub_other'].map((into) => flow(`ownlb_into_${into}`, create(into, 'ownlb-flow')))
          : [
              ...['ownlb_sub_own', 'ownla_sub_other'].map((into) => flow(`ownla_call_${into}`, { type: 'subflow', config: { flowName: `ownlb_into_${into}` } })),
              ...['ownla_resumed', 'ownlb_resumed'].map((into) => flow(`ownla_ask_${into}`, askStep, create(into, 'ownla-flow'))),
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
  let priorSwitch: string | undefined;

  async function boot(): Promise<void> {
    await stack?.stop();
    stack = await bootStack(app as never, { databaseFile: join(dir, 'verify.db') } as never);
    admin = await stack.signIn();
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

  /** What a start answered: whether it went through, and the whole answer, in words. */
  interface Answer { ok: boolean; status?: number; text: string; body?: any }
  async function ask(method: string, path: string, body?: unknown): Promise<Answer> {
    const res = await stack.apiAs(admin, method, path, body);
    const text = await res.text();
    const answered = text ? JSON.parse(text) : undefined;
    return { ok: res.status < 300 && (answered?.success ?? true) === true, status: res.status, text, body: answered };
  }
  async function send(method: string, path: string, body?: unknown): Promise<any> {
    const answer = await ask(method, path, body);
    expect(answer.ok, `${method} ${path}: ${answer.status} ${answer.text}`).toBe(true);
    return answer.body;
  }
  /** Starts a job by hand, and answers how its run is recorded. */
  async function runJob(name: string): Promise<Answer> {
    const ended = async () => (await rows('sys_job_run', { job_name: name })).filter((run) => run.status !== 'running');
    const before = (await ended()).length;
    await (stack.kernel.getService('job') as { trigger(job: string): Promise<void> }).trigger(name);
    await expect.poll(async () => (await ended()).length, { timeout: 10_000 }).toBe(before + 1);
    const run = (await ended()).sort((a, b) => String(a.started_at).localeCompare(String(b.started_at))).at(-1)!;
    return { ok: run.status === 'success', text: String(run.error ?? '') };
  }
  /** Runs `act`, and answers the one row it added. */
  async function posts(act: () => Promise<Answer>, object: string, who: string): Promise<any> {
    const before = new Set((await rows(object, { who })).map((row) => row.id));
    const answer = await act();
    expect(answer.ok, answer.text).toBe(true);
    const added = (await rows(object, { who })).filter((row) => !before.has(row.id));
    expect(added).toHaveLength(1);
    return added[0];
  }
  /** Runs `act`: its insert into `object` is refused as `kind`'s, in the one answer of every case, the log names the case `why`, and no row is added. */
  async function isRefused(act: () => Promise<Answer>, object: string, kind: string, why = 'other_owner', where: Record<string, unknown> = {}): Promise<void> {
    const before = await rows(object, where);
    const lines: string[] = [];
    const spies = ([process.stdout, process.stderr] as const).map((stream) => vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown) => {
      lines.push(String(chunk));
      return true;
    }) as never));
    const answer = await act().finally(() => spies.forEach((spy) => spy.mockRestore()));
    expect(answer.ok, answer.text).toBe(false);
    if (kind === 'action' || kind === 'hook') expect(answer.status, answer.text).toBe(403);
    if (kind !== 'job') expect(answer.text).toContain('PERMISSION_DENIED');
    expect(answer.text).toMatch(new RegExp(`'insert' on '${object}' from an? ${kind}`));
    expect(answer.text).toContain('only to an append-only object that its own app is known to own');
    expect(answer.text).not.toMatch(/belongs to (?:package|the platform|this environment|an owner)|other_owner|platform_object|_unknown/);
    expect(lines.join('')).toMatch(new RegExp(`Refused an insert into the append-only object '${object}' from an? ${kind}.*\\(${why}\\): the object belongs to `));
    expect(await rows(object, where)).toEqual(before);
  }
  const SOURCE_UNKNOWN = 'source_unknown';

  /** How each kind of body is started, and the word the refusal names it by. */
  const START: Record<string, (from: string, to: string, ledgerName?: string) => Promise<Answer>> = {
    action: (from, to) => ask('POST', `/actions/${from}_doc/${from}_post_${to}`, {}),
    hook: (from, to, ledgerName = 'entry') => ask('POST', `/data/${from}_doc`, { title: `${to}_${ledgerName}` }),
    job: (from, to) => runJob(`${from}_job_${to}`),
    flow: (from, to) => ask('POST', `/automation/${from}_flow_${to}/trigger`, {}),
  };

  for (const own of PACKAGES) {
    for (const kind of Object.keys(START)) {
      it(`${kind} of ${own}: inserts into its own ledger; ${other(own)}'s into the same ledger is refused`, async () => {
        const mine = await posts(() => START[kind]!(own, own), `${own}_entry`, `${own}-${kind}`);
        // Who caused the row stays visible: the person, or, for a job, nobody.
        expect(mine.created_by ?? null).toBe(kind === 'job' ? null : adminId);
        await isRefused(() => START[kind]!(other(own), own), `${own}_entry`, kind);
      }, 60_000);
    }

    it(`a hook of ${own} fired by ${other(own)}'s action is ${own}'s: its own ledger is open to it, the action's package's is not`, async () => {
      const caller = other(own);
      const fire = (into: string) => () => ask('POST', `/actions/${caller}_doc/${caller}_touch_${into}`, {});
      await posts(fire(`${own}_nested_own`), `${own}_nested_own`, `${own}-hook`);
      await isRefused(fire(`${caller}_nested_other`), `${caller}_nested_other`, 'hook');
    }, 60_000);
  }

  it("a sub-flow is its own package's, not the calling flow's: its own ledger is open to it, the caller's package's is not", async () => {
    const call = (into: string) => () => ask('POST', `/automation/ownla_call_${into}/trigger`, {});
    await posts(call('ownlb_sub_own'), 'ownlb_sub_own', 'ownlb-flow');
    await isRefused(call('ownla_sub_other'), 'ownla_sub_other', 'flow');
  }, 60_000);

  /** Starts a flow that waits at a screen, and answers how to go on with that run. */
  async function waiting(name: string): Promise<() => Promise<Answer>> {
    const { runId } = (await send('POST', `/automation/${name}/trigger`, {})).data;
    return () => ask('POST', `/automation/${name}/runs/${runId}/resume`, { inputs: { comment: 'go on' } });
  }

  it('a flow that waited is still its package\'s when it goes on, in this process and after a restart', async () => {
    const afterRestart = await waiting('ownla_ask_ownla_resumed');
    await posts(await waiting('ownla_ask_ownla_resumed'), 'ownla_resumed', 'ownla-flow');
    await isRefused(await waiting('ownla_ask_ownlb_resumed'), 'ownlb_resumed', 'flow');
    await boot();
    await posts(afterRestart, 'ownla_resumed', 'ownla-flow');
  }, 120_000);

  describe('a source the server cannot name', () => {
    it('an action handler that host code registers', async () => {
      (await engine()).registerAction('ownla_doc', 'ownla_host_handler', async (ctx: any) => {
        await ctx.api.object('ownla_open').insert({ who: 'host' });
        return { ok: true };
      });
      await isRefused(() => ask('POST', '/actions/ownla_doc/ownla_host', {}), 'ownla_open', 'action', SOURCE_UNKNOWN);
    }, 60_000);

    it("a hook that host code registers, fired by the owner's own action", async () => {
      (await engine()).registerHook('afterInsert', async (ctx: any) => {
        await ctx.api.sudo().object('ownla_open').insert({ who: 'host' });
      }, { object: 'ownla_plain', packageId: 'host-hook' });
      try {
        await isRefused(() => ask('POST', '/actions/ownla_doc/ownla_touch_plain', {}), 'ownla_open', 'action', SOURCE_UNKNOWN);
      } finally {
        (await engine()).unregisterHooksByPackage('host-hook');
      }
    }, 60_000);

    it('a flow registered from code with no source', async () => {
      (await stack.kernel.getServiceAsync('automation') as any).registerFlow('host_flow', flow('host_flow', create('ownla_open', 'host')));
      await isRefused(() => ask('POST', '/automation/host_flow/trigger', {}), 'ownla_open', 'flow', SOURCE_UNKNOWN);
    }, 60_000);
  });

  it.each(Object.keys(START))('a refused insert ends the %s as its refused update of a ledger row does', async (kind) => {
    await (await engine()).insert('ownla_open', { who: 'seeded' }, { context: SYSTEM });
    const start: Record<string, (verb: string) => Promise<Answer>> = {
      action: (verb) => ask('POST', `/actions/ownla_doc/ownla_half_${verb}`, {}),
      hook: (verb) => ask('POST', '/data/ownla_half', { title: verb }),
      job: (verb) => runJob(`ownla_half_${verb}`),
      flow: (verb) => ask('POST', `/automation/ownla_half_${verb}/trigger`, {}),
    };
    const left: Record<string, unknown> = {};
    for (const verb of HALF) {
      const { ok, status, text } = await start[kind]!(verb);
      expect(text).toContain(`'${verb}' on '${verb === 'insert' ? 'ownlb' : 'ownla'}_open'`);
      left[verb] = { ok, status, before: (await rows('ownla_plain', { title: `${kind} ${verb}` })).length, fired: (await rows('ownla_half', { title: verb })).length };
    }
    expect(left.insert).toEqual(left.update);
    // The record a hook fires on goes with the refusal, and what the hook wrote
    // before it; the other three keep what they wrote before.
    expect(left.insert).toMatchObject({ ok: false, before: kind === 'hook' ? 0 : 1, fired: 0 });
  }, 60_000);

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
   * C's, and what is stored here under A's id into what A ships.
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
      it.each(['action', 'hook', 'flow'])(`${who}: its own %s inserts into its own ledger, and not into another owner's`, async (kind) => {
        const mine = await posts(() => START[kind]!(ns, ns, 'open'), `${ns}_open`, `${ns}-${kind}`);
        expect(mine.created_by).toBe(adminId);
        await isRefused(() => START[kind]!(ns, other, 'open'), `${other}_open`, kind);
      }, 60_000);
    }

    it('a run that waited goes on with the old version of its flow, read back after a restart: the source is not known', async () => {
      const waits = (who: string) => flow(`${C}_waits`, askStep, create(`${C}_open`, who));
      const save = (who: string) => send('PUT', `/meta/flow/${C}_waits?package=${idOf(C)}`, waits(who));
      await save('old version');
      const goOn = await waiting(`${C}_waits`);
      await save('new version');
      await boot();
      await isRefused(goOn, `${C}_open`, 'flow', SOURCE_UNKNOWN);
      // The remedy the log names: the same flow, started again.
      await posts(await waiting(`${C}_waits`), `${C}_open`, 'new version');
    }, 120_000);
  });

  it("sys_audit_log is the platform's: an app's insert is refused, and the platform records the app's writes as before", async () => {
    await isRefused(() => ask('POST', '/actions/ownla_doc/ownla_audit', {}), 'sys_audit_log', 'action', 'platform_object',
      // The platform's own row about the invocation is another one.
      { action: 'create', object_name: 'ownla_doc' });
    await send('POST', '/actions/ownla_doc/ownla_touch_plain', {});
    for (const written of await rows('ownla_plain', { title: 'host hook' })) {
      expect(await rows('sys_audit_log', { action: 'create', object_name: 'ownla_plain', record_id: written.id })).toHaveLength(1);
    }
  }, 60_000);
});
