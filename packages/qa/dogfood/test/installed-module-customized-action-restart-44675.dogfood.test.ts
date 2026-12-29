// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44675, ADR-0146 D9, ADR-0150 D4] After a restart, a customized action of an
// installed module is the customized version: the same body under the same
// declaration as before the restart.
//
// An installed App and an installed package of `type: 'module'` that depends on
// it. The customization of a module's action is stored in the `.custom` pair of
// its App (ADR-0146 D3), and the boot binds the stored actions before the
// install-local plugin brings the packages of its ledger back. At that moment
// the module is not registered, so nothing says the stored row is a
// customization of its action. Unless the engine binds the stored actions again
// once every package is back, the module's shipped body runs, until the next
// save or install.
//
// So the second boot here is over the same database and the same ledger, and
// nothing is saved or installed on it: every reading after the restart comes
// from what the boot itself did. The install-local plugin is mounted after the
// engine, as `os serve` mounts it, so the engine's bind runs before the
// packages are back.
//
// Pinned, each before and after the restart: the body that runs; the
// declaration in force, by the required parameter only the customization
// declares and by the label each read serves. Controls: the same for the
// installed App's own action, and the shipped version of a module's action
// nobody customized.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { declaredOverride, ensurePair, inPair, pairOf } from './customization-pair.js';

const LIMIT = 180_000;
const ROUTE = '/marketplace/install-local';
const VERSION = '1.0.0';
const HOST = { id: 'com.dogfood.host44675', name: 'host', namespace: 'host', version: VERSION, type: 'app' };
const APP = 'com.dogfood.shop44675';
const MODULE = 'com.dogfood.desk44675';

/** Each action, by the package that ships it and the object it acts on. */
const OF_MODULE = { name: 'desk_close', object: 'desk_ticket', base: MODULE };
const OF_APP = { name: 'shop_close', object: 'shop_order', base: APP };
const UNTOUCHED = { name: 'desk_reopen', object: 'desk_ticket', base: MODULE };
type Subject = typeof OF_MODULE;

const object = (name: string) => ({
  name, label: name, nameField: 'title', sharingModel: 'public_read_write',
  fields: { title: { type: 'text', label: 'Title' } },
});
/** `version` is what the body answers and what the label says; only the customized one asks for a reason. */
const action = (subject: Subject, version: 'shipped' | 'customized') => ({
  name: subject.name, label: `${subject.name} ${version}`, type: 'script',
  objectName: subject.object, locations: ['record_page'],
  ...(version === 'customized' ? { params: [{ name: 'reason', label: 'Reason', type: 'text', required: true }] } : {}),
  body: { language: 'js', capabilities: [], source: `return { ran: '${version}' };` },
});
const PACKAGES = [
  {
    id: APP, name: 'Shop', namespace: 'shop', version: VERSION, type: 'app',
    objects: [object('shop_order')], actions: [action(OF_APP, 'shipped')],
  },
  {
    id: MODULE, name: 'Desk', namespace: 'desk', version: VERSION, type: 'module', dependencies: { [APP]: `^${VERSION}` },
    objects: [object('desk_ticket')], actions: [action(OF_MODULE, 'shipped'), action(UNTOUCHED, 'shipped')],
  },
];

interface Reading {
  /** What a call that gives the reason ran. */
  body: unknown;
  /** What a call that gives none answers: the shipped declaration asks for nothing. */
  withoutReason: unknown;
  /** The label the action's own read serves, and the one on the object it acts on. */
  labels: unknown[];
}
const answering = (subject: Subject, version: 'shipped' | 'customized'): Reading => ({
  body: version,
  withoutReason: version === 'customized' ? [400, 'VALIDATION_ERROR'] : version,
  labels: [`${subject.name} ${version}`, `${subject.name} ${version}`],
});

describe('a customized action of an installed module, over a restart (#44675)', () => {
  let root: string;
  let savedHome: string | undefined;
  let stack: VerifyStack | undefined;
  let admin: string;
  let ledger: any[];
  const before: Record<string, Reading> = {};
  const after: Record<string, Reading> = {};

  /** Boot over the one database and the one ledger; called again, it is a restart. */
  async function boot(): Promise<void> {
    await stack?.stop();
    stack = undefined;
    stack = await bootStack({ manifest: HOST } as never, {
      hostRoot: root,
      databaseFile: join(root, 'verify.db'),
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(root, 'ledger') })],
    } as never);
    admin = await stack.signIn();
  }
  const call = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const res = await stack!.apiAs(admin, method, path, body as never);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
    const answer = await call(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
    return answer.body?.data ?? answer.body;
  };
  /** The body that ran, or the status and code of the refusal. */
  const run = async (subject: Subject, params: Record<string, unknown>): Promise<unknown> => {
    const answer = await call('POST', `/actions/${subject.object}/${subject.name}`, { params });
    return answer.status === 200
      ? /"ran":"(\w+)"/.exec(JSON.stringify(answer.body))?.[1]
      : [answer.status, answer.body?.error?.code ?? answer.body?.code];
  };
  const itemOf = async (path: string): Promise<any> => {
    const answer = await ok('GET', path);
    return answer?.item ?? answer;
  };
  /** The runs first, so that no read of the metadata comes before them. */
  const read = async (subject: Subject): Promise<Reading> => {
    const body = await run(subject, { reason: 'done' });
    const withoutReason = await run(subject, {});
    const own = await itemOf(`/meta/action/${subject.name}`);
    const holder = await itemOf(`/meta/object/${subject.object}`);
    return { body, withoutReason, labels: [own?.label, ...(holder?.actions ?? []).filter((a: any) => a?.name === subject.name).map((a: any) => a.label)] };
  };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dogfood-44675-'));
    savedHome = process.env.OS_HOME;
    process.env.OS_HOME = join(root, 'home');
    await boot();
    for (const manifest of PACKAGES) expect((await ok('POST', ROUTE, { manifest })).hotLoaded, manifest.id).toBe(true);
    await ensurePair(stack!, admin, APP);
    // The module's pair is its App's, by the server's own answer.
    expect((await ok('POST', `/packages/${MODULE}/ensure-customization`)).packageId).toBe(pairOf(APP));
    for (const subject of [OF_MODULE, OF_APP]) {
      await ok('PUT', inPair(`/meta/action/${subject.name}`, APP), declaredOverride(action(subject, 'customized'), subject.base, VERSION));
      // The bind a save raises is not awaited by its door.
      await vi.waitFor(async () => expect(await run(subject, { reason: 'done' })).toBe('customized'), { timeout: 10_000, interval: 100 });
    }
    for (const subject of [OF_MODULE, OF_APP, UNTOUCHED]) before[subject.name] = await read(subject);

    await boot();
    for (const subject of [OF_MODULE, OF_APP, UNTOUCHED]) after[subject.name] = await read(subject);
    ledger = (await ok('GET', ROUTE)).items;
  }, LIMIT);
  afterAll(async () => {
    await stack?.stop();
    if (savedHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = savedHome;
    rmSync(root, { recursive: true, force: true });
  }, LIMIT);

  it('before the restart the customizations are in force and the other action is the shipped one (precondition)', () => {
    expect(before).toEqual({
      [OF_MODULE.name]: answering(OF_MODULE, 'customized'),
      [OF_APP.name]: answering(OF_APP, 'customized'),
      [UNTOUCHED.name]: answering(UNTOUCHED, 'shipped'),
    });
  });

  it('the second boot brought both packages back from the ledger (precondition)', () => {
    for (const { id } of PACKAGES) {
      const entry = ledger.find((item) => item?.manifestId === id);
      expect(entry, JSON.stringify(ledger)).toBeDefined();
      expect(entry.notLoaded).toBeUndefined();
    }
  });

  it('after the restart the module\'s action runs the customized body', () => {
    expect(after[OF_MODULE.name]?.body).toBe('customized');
  });

  it('after the restart the customization is the declaration in force, at the call and on every read', () => {
    const { withoutReason, labels } = answering(OF_MODULE, 'customized');
    expect(after[OF_MODULE.name]).toMatchObject({ withoutReason, labels });
  });

  it('after the restart the installed App\'s own customized action is the customized version (control)', () => {
    expect(after[OF_APP.name]).toEqual(answering(OF_APP, 'customized'));
  });

  it('after the restart a module\'s action nobody customized is the shipped version (control)', () => {
    expect(after[UNTOUCHED.name]).toEqual(answering(UNTOUCHED, 'shipped'));
  });
});
