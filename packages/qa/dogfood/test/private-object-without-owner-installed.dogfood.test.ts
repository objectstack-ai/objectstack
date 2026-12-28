// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A private object without an owner, at the doors that carry one in: an
 * installed package that ships it is loaded as shipped (ADR-0087: writes stay
 * gated; reads diagnose, never drop) and named at the next start, while a save
 * of the same object to the metadata door is refused with the way out.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { PluginContext } from '@objectstack/core';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { externalUnownedSecurity, externalUnownedStack } from './fixtures/external-unowned-rows-fixture.js';

const OBJECT = 'pwoshop_product';
const product = (extra: Record<string, unknown> = {}) => ({
  name: OBJECT,
  label: 'Product',
  sharingModel: 'private',
  ownership: 'none',
  fields: { name: { type: 'text', label: 'Name' } },
  ...extra,
});
const PACKAGE = {
  manifest: { id: 'com.dogfood.pwoshop', namespace: 'pwoshop', name: 'Shop', version: '1.0.0', type: 'app', objects: [product()] },
};

let dir: string;
let stack: VerifyStack | undefined;
let token: string;

async function boot(): Promise<string[]> {
  await stack?.stop();
  const said: string[] = [];
  const recorder = {
    name: 'dogfood.log-recorder',
    version: '1.0.0',
    async init(ctx: PluginContext) {
      vi.spyOn(ctx.logger, 'warn').mockImplementation((message: string) => { said.push(message); });
    },
  };
  stack = await bootStack(externalUnownedStack as never, {
    databaseFile: join(dir, 'install.db'),
    security: externalUnownedSecurity(),
    extraPlugins: [recorder, new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed') })],
  });
  token = await stack.signIn();
  return said.filter((message) => message.includes('security-private-no-readable-owner'));
}

const call = async (method: string, path: string, body?: unknown) => {
  const res = await stack!.apiAs(token, method, path, body);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};

describe('a private object without an owner, installed and saved', () => {
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'private-without-owner-')); });
  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('an install is loaded and serves records, and the next start names the object with what to change', async () => {
    expect((await boot()).join('\n')).not.toContain(OBJECT);
    const installed = await call('POST', '/marketplace/install-local', PACKAGE);
    expect(installed.status, JSON.stringify(installed.body)).toBe(200);
    expect((await call('POST', `/data/${OBJECT}`, { name: 'One' })).status).toBe(201);
    expect((await call('GET', `/data/${OBJECT}`)).status).toBe(200);

    const [said, ...rest] = await boot();
    expect(rest).toEqual([]);
    expect(said).toContain(`'${OBJECT}'`);
    expect(said).toContain("Declare ownership: 'user'");
    expect((await call('GET', `/data/${OBJECT}`)).status).toBe(200);
  }, 240_000);

  it('a save of such an object is refused, and what the refusal names is accepted', async () => {
    const own = { id: 'com.dogfood.pwoown', namespace: 'pwoown', name: 'Own', version: '1.0.0', type: 'app' };
    expect((await call('POST', '/packages', own)).status).toBe(201);
    const name = 'pwoown_extra';
    const save = (extra: Record<string, unknown>) =>
      call('PUT', `/meta/object/${name}?package=${own.id}`, { ...product({ name, label: 'Extra', ...extra }) });
    const refused = await save({});
    expect([refused.status, refused.body?.code]).toEqual([422, 'INVALID_METADATA']);
    expect(JSON.stringify(refused.body)).toContain('security-private-no-readable-owner');
    for (const wayOut of [{ sharingModel: 'public_read' }, { ownership: 'user' }]) {
      const saved = await save(wayOut);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
  }, 120_000);
});
