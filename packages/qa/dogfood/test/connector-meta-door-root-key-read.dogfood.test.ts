// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The connector metadata read doors, booted on the showcase: a stored row
// holding a top-level key the connector entry does not declare is served
// without that key, and a save of the served form keeps it at rest.
//
//  - READ: the row is seeded through the system context (the save door refuses
//    such a key, so that is the only way the row is written). The item read,
//    the layered view, the list (both spellings) and the history diff serve
//    neither the key's value nor the key, to a member and to an administrator.
//  - CARRY-FORWARD: a save of the served form succeeds, keeps both keys at rest,
//    and the next read still withholds them.
//
// Every value below is an obviously-fake placeholder, and every assertion on
// one is its absence from what a door served, or its presence at rest.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { type VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';
import { ensurePair } from './customization-pair.js';

/** [#38174] The writable package this file's new items are created in. */
const PAIR_PKG = 'com.example.showcase.custom';

const SYSTEM = { isSystem: true, positions: [], permissions: [] };

const PLACEHOLDERS = {
  credentialShaped: 'TEST_PLACEHOLDER_ROOT_CREDENTIAL_SHAPED',
  plain: 'TEST_PLACEHOLDER_ROOT_PLAIN',
  dottedRoot: 'TEST_PLACEHOLDER_DOTTED_ROOT',
  dottedUrl: 'TEST_PLACEHOLDER_DOTTED_PROVIDER_URL',
} as const;
const ALL_PLACEHOLDERS = Object.values(PLACEHOLDERS);

const ROW = 'crk_root_keys_stored';
const DOTTED = 'crk_dotted_keys_stored';

const rowsOf = (r: any): any[] => (Array.isArray(r) ? r : Array.isArray(r?.records) ? r.records : Array.isArray(r?.value) ? r.value : []);
const bodyOf = (row: any): Record<string, any> =>
  typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : (row?.metadata ?? {});
const itemOf = (json: any): Record<string, any> => (json?.item ?? json?.data?.item ?? json?.data ?? json) as Record<string, any>;
const holdsAPlaceholder = (v: unknown): boolean => {
  const text = typeof v === 'string' ? v : JSON.stringify(v ?? null);
  return ALL_PLACEHOLDERS.some((p) => text.includes(p));
};

describe('connector metadata read doors: root keys the entry does not declare are withheld', () => {
  let stack: VerifyStack;
  let admin: string;
  let member: string;
  let ql: any;

  const stored = async (name: string) =>
    rowsOf(await ql.find('sys_metadata', { where: { type: 'connector', name }, context: SYSTEM }));

  const instance = (name: string, over: Record<string, unknown> = {}) => ({
    name,
    label: `CRK ${name}`,
    type: 'api',
    description: 'A provider-bound instance for the root-key read pins.',
    provider: 'rest',
    providerConfig: { baseUrl: 'http://127.0.0.1:9/v1' },
    auth: { type: 'bearer', credentialRef: 'CRK_CREDENTIAL_REF' },
    ...over,
  });

  /** One door read: 200, names the connector (positive control), and serves no placeholder. */
  const expectWithheld = async (token: string, path: string, names: readonly string[]) => {
    const res = await stack.apiAs(token, 'GET', path);
    const text = await res.text();
    expect(res.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
    for (const name of names) expect(text.includes(name), `${path} names ${name}`).toBe(true);
    expect(holdsAPlaceholder(text), `${path} withholds every undeclared root key`).toBe(false);
    return text;
  };

  const expectRootKeysAbsent = (served: Record<string, any>, at: string) => {
    expect(served, at).not.toHaveProperty('apiKey');
    expect(served, at).not.toHaveProperty('region');
    expect(served.provider, at).toBe('rest');
  };

  beforeAll(async () => {
    stack = await bootShowcase({});
    ql = await stack.kernel.getServiceAsync<any>('objectql');
    admin = await stack.signIn();
    // [#38174] New items are created into a writable package (ADR-0070 D1): the showcase's `.custom` pair.
    await ensurePair(stack, admin, 'com.example.showcase');
    member = await stack.signUp('crk-member@connector-root-keys.test');

    // A clean save makes the row; the system context then writes the legacy body over it.
    const put = await stack.apiAs(admin, 'PUT', `/meta/connector/${ROW}?package=${PAIR_PKG}`, instance(ROW));
    expect(put.status, await put.clone().text()).toBe(200);
    const [row] = await stored(ROW);
    await ql.update('sys_metadata', {
      id: row.id,
      metadata: JSON.stringify({
        ...instance(ROW, { label: 'CRK root keys (seeded)' }),
        apiKey: PLACEHOLDERS.credentialShaped,
        region: PLACEHOLDERS.plain,
      }),
    }, { context: SYSTEM });
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('guard the guard: the stored row holds both undeclared root keys', async () => {
    const body = bodyOf((await stored(ROW))[0]);
    expect(body.label).toBe('CRK root keys (seeded)');
    expect(body.apiKey).toBe(PLACEHOLDERS.credentialShaped);
    expect(body.region).toBe(PLACEHOLDERS.plain);
  });

  it('withholds undeclared root keys on read: the item read and the layered view, for a member and an administrator', async () => {
    for (const token of [member, admin]) {
      const text = await expectWithheld(token, `/meta/connector/${ROW}`, [ROW, 'CRK root keys (seeded)']);
      const served = itemOf(JSON.parse(text));
      expectRootKeysAbsent(served, 'item');
      expect(served.providerConfig).toEqual({ baseUrl: 'http://127.0.0.1:9/v1' });

      const layered = JSON.parse(await expectWithheld(token, `/meta/connector/${ROW}/layers`, [ROW]));
      const layers = layered?.data ?? layered;
      expectRootKeysAbsent(layers.effective, 'layers.effective');
      if (layers.overlay) expectRootKeysAbsent(layers.overlay, 'layers.overlay');
    }
  });

  it('withholds undeclared root keys on read: the list, both spellings, for a member and an administrator', async () => {
    for (const token of [member, admin]) {
      await expectWithheld(token, '/meta/connector', [ROW]);
      await expectWithheld(token, '/meta/connectors', [ROW]);
    }
  });

  it('a save of the served form keeps the keys at rest; the next read and the history diff still withhold them', async () => {
    const read = await stack.apiAs(admin, 'GET', `/meta/connector/${ROW}`);
    const served = itemOf(await read.json());
    expectRootKeysAbsent(served, 'served');

    const body = Object.fromEntries(Object.entries(served).filter(([k]) => !k.startsWith('_')));
    const resave = await stack.apiAs(admin, 'PUT', `/meta/connector/${ROW}?package=${PAIR_PKG}`, { ...body, label: 'CRK root keys (edited)' });
    expect(resave.status, await resave.clone().text()).toBe(200);

    const atRest = bodyOf((await stored(ROW))[0]);
    expect(atRest.label).toBe('CRK root keys (edited)');
    expect(atRest.apiKey).toBe(PLACEHOLDERS.credentialShaped);
    expect(atRest.region).toBe(PLACEHOLDERS.plain);

    const reread = itemOf(JSON.parse(await expectWithheld(admin, `/meta/connector/${ROW}`, ['CRK root keys (edited)'])));
    expectRootKeysAbsent(reread, 'reread');

    // The history now holds the clean first save and the re-save that kept the keys.
    const diffText = await expectWithheld(admin, `/meta/connector/${ROW}/diff`, ['CRK root keys (edited)']);
    const diff = JSON.parse(diffText);
    const answer = diff?.data ?? diff;
    const added = (answer.added ?? []) as Array<{ path: string; value?: unknown }>;
    const apiKey = added.find((e) => e.path === 'apiKey');
    expect(apiKey, diffText.slice(0, 400)).toBeDefined();
    expect(apiKey!.value).toBeUndefined();
  });

  it('the stored row is never redacted: redaction is a serving act', async () => {
    const body = bodyOf((await stored(ROW))[0]);
    expect(body.apiKey).toBe(PLACEHOLDERS.credentialShaped);
    expect(body.region).toBe(PLACEHOLDERS.plain);
  });

  it('a cleared undeclared root key is withheld so a plain read then save answers 200, not 422', async () => {
    const put = await stack.apiAs(admin, 'PUT', `/meta/connector/crk_cleared?package=${PAIR_PKG}`, instance('crk_cleared'));
    expect(put.status, await put.clone().text()).toBe(200);
    const [row] = await stored('crk_cleared');
    await ql.update('sys_metadata', {
      id: row.id,
      metadata: JSON.stringify({ ...instance('crk_cleared', { label: 'CRK cleared (seeded)' }), apiKey: '', extra: {} }),
    }, { context: SYSTEM });

    const text = await expectWithheld(admin, `/meta/connector/crk_cleared`, ['crk_cleared']);
    const served = itemOf(JSON.parse(text));
    expect(served).not.toHaveProperty('apiKey');
    expect(served).not.toHaveProperty('extra');

    const body = Object.fromEntries(Object.entries(served).filter(([k]) => !k.startsWith('_')));
    const resave = await stack.apiAs(admin, 'PUT', `/meta/connector/crk_cleared?package=${PAIR_PKG}`, { ...body, label: 'CRK cleared (edited)' });
    expect(resave.status, await resave.clone().text()).toBe(200);
  });

  it('a withheld dot-spelled root key and a dot-spelled providerConfig URL survive a save of the served form', async () => {
    const put = await stack.apiAs(admin, 'PUT', `/meta/connector/${DOTTED}?package=${PAIR_PKG}`, instance(DOTTED));
    expect(put.status, await put.clone().text()).toBe(200);
    const [row] = await stored(DOTTED);
    const dottedUrl = `https://svc:${PLACEHOLDERS.dottedUrl}@api.vendor.example/v1`;
    await ql.update('sys_metadata', {
      id: row.id,
      metadata: JSON.stringify({
        ...instance(DOTTED, { label: 'CRK dotted (seeded)' }),
        providerConfig: { baseUrl: 'https://api.vendor.example/v1', 'v1.url': dottedUrl },
        'x.y': PLACEHOLDERS.dottedRoot,
      }),
    }, { context: SYSTEM });

    const text = await expectWithheld(admin, `/meta/connector/${DOTTED}`, ['CRK dotted (seeded)']);
    const served = itemOf(JSON.parse(text));
    expect(served).not.toHaveProperty('x.y');
    expect(served.providerConfig).not.toHaveProperty('v1.url');

    const body = Object.fromEntries(Object.entries(served).filter(([k]) => !k.startsWith('_')));
    const resave = await stack.apiAs(admin, 'PUT', `/meta/connector/${DOTTED}?package=${PAIR_PKG}`, { ...body, label: 'CRK dotted (edited)' });
    expect(resave.status, await resave.clone().text()).toBe(200);

    const atRest = bodyOf((await stored(DOTTED))[0]);
    expect(atRest.label).toBe('CRK dotted (edited)');
    expect(atRest['x.y']).toBe(PLACEHOLDERS.dottedRoot);
    expect(atRest.providerConfig['v1.url']).toBe(dottedUrl);

    // And the next read still withholds both.
    const reread = itemOf(JSON.parse(await expectWithheld(admin, `/meta/connector/${DOTTED}`, ['CRK dotted (edited)'])));
    expect(reread).not.toHaveProperty('x.y');
    expect(reread.providerConfig).not.toHaveProperty('v1.url');
  });
});
