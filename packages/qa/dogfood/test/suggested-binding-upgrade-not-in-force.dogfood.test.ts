// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0090 D5/D7, #45238] An accepted package default that an app upgrade
// makes ineligible leaves `everyone`, and the suggestion list says so.
//
// Each boot here is one version of the showcase over the same database file:
// what a member may read, and what the administrator is told, after the
// server restarts on the new version. Before #45238 the row of a set the
// derivation had taken out read exactly like one in force, and only the
// server log said why every member had lost their access.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import showcaseStack from '@objectstack/example-showcase';
import { SecurityPlugin } from '@objectstack/plugin-security';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

/** The showcase's `isDefault` set, and an object only it grants a member. */
const DEFAULT_SET = 'showcase_member_default';
const OBJECT = 'showcase_account';
const MEMBER = ['member.45238@example.com', 'Member!Pass123'] as const;

/** The showcase, its default set as `edit` leaves it. */
function version(edit: (set: any) => any): any {
  const stack = showcaseStack as any;
  return {
    ...stack,
    permissions: stack.permissions.map((p: any) => (p.name === DEFAULT_SET ? edit(structuredClone(p)) : p)),
  };
}

describe('#45238 — an accepted default that an upgrade takes out of everyone says so', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dogfood-45238-'));
  const databaseFile = join(directory, 'showcase.db');
  let stack: VerifyStack | undefined;
  let adminToken = '';
  let memberToken = '';

  const boot = async (config: any, firstBoot = false) => {
    await stack?.stop();
    // A VANILLA SecurityPlugin: the showcase's default is a package
    // declaration the deployment decides, not its configured baseline.
    stack = await bootShowcase({ security: new SecurityPlugin(), databaseFile }, config);
    adminToken = await stack.signIn();
    if (firstBoot) await stack.signUp(MEMBER[0], MEMBER[1], 'Member 45238');
    memberToken = await stack.signIn(MEMBER[0], MEMBER[1]);
  };
  const memberRead = async () => (await stack!.apiAs(memberToken, 'GET', `/data/${OBJECT}`)).status;
  const listedRow = async (set = DEFAULT_SET) => {
    const res = await stack!.apiAs(adminToken, 'GET', '/security/suggested-bindings');
    expect(res.status, await res.clone().text()).toBe(200);
    const row = (await res.json()).data.suggestions.find((r: any) => r.permission_set_name === set);
    expect(row, `no suggestion row for ${set}`).toBeTruthy();
    return row;
  };
  const act = async (id: string, what: 'confirm' | 'dismiss') => {
    const res = await stack!.apiAs(adminToken, 'POST', `/security/suggested-bindings/${id}/${what}`);
    const text = await res.text();
    expect(res.status, text).toBe(200);
    return JSON.parse(text).data;
  };

  beforeAll(async () => {
    await boot(showcaseStack, true);
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    rmSync(directory, { recursive: true, force: true });
  });

  it('CONTROL: accepted, the row is in force and a member reads', async () => {
    expect(await memberRead()).toBe(403);
    const accepted = await act((await listedRow()).id, 'confirm');
    expect(accepted).toMatchObject({ bindingCreated: true, suggestion: { in_force: true } });
    expect(await listedRow()).toMatchObject({ status: 'confirmed', deployment_decision: true, in_force: true });
    expect(await memberRead()).toBe(200);
  });

  it.each([
    ['adds delete', (set: any) => { set.objects[OBJECT].allowDelete = true; return set; },
      { kind: 'forbidden_bit', bit: { kind: 'delete_transfer', object: OBJECT } }],
    ['drops isDefault', ({ isDefault: _dropped, ...set }: any) => set, { kind: 'not_default' }],
  ])('a version that %s: the member is refused, and the row keeps the decision and names the cause', async (_what, edit, cause) => {
    await boot(version(edit));
    expect(await memberRead()).toBe(403);
    expect(await listedRow()).toMatchObject({
      status: 'confirmed', deployment_decision: true, in_force: false, not_in_force: cause,
    });
  }, 180_000);

  it('the withheld acceptance can be revoked, and is then a dismissed row like any other', async () => {
    const { suggestion } = await act((await listedRow()).id, 'dismiss');
    expect(suggestion.status).toBe('dismissed');
    expect(await listedRow()).not.toHaveProperty('in_force');
  });

  // Last: it needs a member whom no other accepted set lets read the object.
  it('a package switched off while the server runs: the member is refused at once, and the row says so with no restart', async () => {
    const PKG = 'com.example.switchoff45238';
    const SET = 'switchoff45238_reader';
    const land = async (method: string, path: string, body: unknown = {}) => {
      const res = await stack!.apiAs(adminToken, method, path, body as never);
      expect(res.status, `${method} ${path}: ${await res.text()}`).toBeLessThan(300);
    };
    await land('POST', '/packages', { id: PKG, name: 'Switch off', version: '1.0.0', type: 'app', namespace: 'switchoff45238' });
    await land('PUT', `/meta/permission/${SET}?package=${PKG}`, {
      name: SET, label: 'Reader', isDefault: true, objects: { [OBJECT]: { allowRead: true } },
    });
    expect(await memberRead()).toBe(403);
    await act((await listedRow(SET)).id, 'confirm');
    expect(await memberRead()).toBe(200);
    expect(await listedRow(SET)).toMatchObject({ in_force: true });

    await land('PATCH', `/packages/${PKG}/disable`);
    expect(await memberRead()).toBe(403);
    expect(await listedRow(SET)).toMatchObject({ status: 'confirmed', in_force: false, not_in_force: { kind: 'not_served' } });

    await land('PATCH', `/packages/${PKG}/enable`);
    expect(await memberRead()).toBe(200);
    const back = await listedRow(SET);
    expect(back).toMatchObject({ status: 'confirmed', in_force: true });
    expect(back).not.toHaveProperty('not_in_force');
  });
});
