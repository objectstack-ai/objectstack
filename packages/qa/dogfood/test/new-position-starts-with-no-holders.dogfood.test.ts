// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A new position or permission set starts with no holders. Over a booted
// showcase and its own HTTP doors: creating one under a name stored
// assignments still carry is refused `409 RESOURCE_CONFLICT` at the live save
// and at the publish, the draft says so when it is read, no request body can
// claim the server's own exemptions, and a package move-in, which carries an
// existing definition over, keeps its holders.
//
// The same holds at the other end: a held position is not deleted, and an app's
// uninstall is not judged.
//
// The refusal tells the number to a writer whose own read reaches every row, and
// names the holders it reaches: the same write made in the name of an ordinary
// member tells neither.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };
const PKG = 'app.heldname';
const HOLDER_EMAIL = 'held.name.holder@example.com';
const MEMBER_EMAIL = 'held.name.member@example.com';

interface Engine {
  find(object: string, options?: unknown): Promise<Array<Record<string, unknown>>>;
  insert(object: string, data: Record<string, unknown>, options?: unknown): Promise<unknown>;
  delete(object: string, options?: unknown): Promise<unknown>;
}

describe('a new position or permission set starts with no holders', { timeout: 60_000 }, () => {
  let stack: VerifyStack;
  let admin: string;
  let ql: Engine;
  let holder: string;
  let member: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(admin, method, path, body);
    const text = await res.text();
    let json: any = {};
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
  const at = (type: string, name: string, more = '') => `/meta/${type}/${name}?package=${encodeURIComponent(PKG)}${more}`;
  const userId = async (email: string) => {
    await stack.signUp(email);
    const [user] = await ql.find('sys_user', { where: { email }, limit: 1, context: SYSTEM_CTX });
    expect(user?.id, `no sys_user row for ${email}`).toBeTruthy();
    return String(user.id);
  };
  const assign = (id: string, position: string) =>
    ql.insert('sys_user_position', { id, user_id: holder, position }, { context: SYSTEM_CTX });
  const served = async (type: string, name: string) => (await call('GET', `/meta/${type}/${name}`)).status;

  beforeAll(async () => {
    stack = await bootShowcase();
    admin = await stack.signIn();
    ql = (await stack.kernel.getServiceAsync('objectql')) as unknown as Engine;
    const created = await call('POST', '/packages', {
      manifest: { id: PKG, name: 'Held name', version: '0.1.0', type: 'app', namespace: 'heldname' },
    });
    expect(created.status, created.text).toBe(201);
    holder = await userId(HOLDER_EMAIL);
    member = await userId(MEMBER_EMAIL);
  }, 180_000);

  afterAll(async () => { await stack?.stop(); }, 60_000);

  it('a live save of a held position name is refused, naming the holder, until the assignment is removed', async () => {
    const name = 'heldname_lead';
    await assign('usp_held_lead', name);
    const refused = await call('PUT', at('position', name), { name, label: 'Lead' });
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toContain('RESOURCE_CONFLICT');
    expect(refused.text).toContain('1 assignment still names it');
    expect(refused.text).toMatch(/Holders include [^"]+\./);
    expect(await served('position', name)).toBe(404);

    await ql.delete('sys_user_position', { where: { id: 'usp_held_lead' }, context: SYSTEM_CTX });
    const saved = await call('PUT', at('position', name), { name, label: 'Lead' });
    expect(saved.status, saved.text).toBe(200);
  });

  it('a version rollback that brings a deleted position back is refused until the assignment is removed', async () => {
    const name = 'heldname_back';
    expect((await call('PUT', at('position', name), { name, label: 'Back' })).status).toBe(200);
    const removed = await call('DELETE', at('position', name));
    expect(removed.status, removed.text).toBe(200);
    await assign('usp_held_back', name);
    const rollback = () => call('POST', `/meta/position/${name}/rollback`, { toVersion: 1 });
    const refused = await rollback();
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toMatch(/1 assignment still names it.*Holders include [^"]+\./);
    expect(await served('position', name)).toBe(404);

    await ql.delete('sys_user_position', { where: { id: 'usp_held_back' }, context: SYSTEM_CTX });
    const back = await rollback();
    expect(back.status, back.text).toBe(200);
  });

  it('a request body cannot claim an exemption', async () => {
    const name = 'heldname_smuggled';
    await assign('usp_held_smuggled', name);
    const refused = await call('PUT', at('position', name), {
      item: { name, label: 'Smuggled' },
      carriesDefinitionOver: true, packagelessCreateProvenance: 'organization-ownership-ceremony', writeFace: 'package-unmanaged-import',
    });
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toContain('RESOURCE_CONFLICT');
  });

  it('a draft is stored and says so when read, and its publish is refused', async () => {
    const name = 'heldname_drafted';
    await assign('usp_held_drafted', name);
    const draft = await call('PUT', at('position', name, '&mode=draft'), { name, label: 'Drafted' });
    expect(draft.status, draft.text).toBe(200);
    const read = await call('GET', at('position', name, '&state=draft'));
    expect(read.status, read.text).toBe(200);
    expect(read.text).toContain('assignments still name it');
    const live = await call('POST', `/meta/position/${name}/publish?package=${encodeURIComponent(PKG)}`, {});
    expect(live.status, live.text).toBe(409);
    expect(await served('position', name)).toBe(404);
  });

  it('a held permission set name is refused the same way', async () => {
    const name = 'heldname_set';
    await ql.insert('sys_user_permission_set', { id: 'ups_held_set', user_id: holder, permission_set: name }, { context: SYSTEM_CTX });
    const refused = await call('PUT', at('permission', name), { name, label: 'Set', objects: {} });
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toContain('sys_user_permission_set');
  });

  it('a writer who cannot read the holders is told that assignments exist, with no number and no name', async () => {
    const name = 'heldname_unseen';
    await assign('usp_held_unseen', name);
    const protocol = (await stack.kernel.getServiceAsync('protocol')) as unknown as { saveMetaItem(request: unknown): Promise<unknown> };
    const refusal = await protocol.saveMetaItem({
      type: 'position', name, item: { name, label: 'Unseen' }, packageId: PKG, mode: 'publish', actor: member,
    }).then(() => undefined, (error: Error) => error);
    expect(refusal).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
    expect(refusal!.message).toContain(': assignments still name it (sys_user_position)');
    expect(refusal!.message).not.toContain('Holders include');
  });

  it('a package publish carrying a held position is refused, names the holder, and publishes nothing', async () => {
    const name = 'heldname_batched';
    const sibling = 'heldname_sibling';
    await assign('usp_held_batched', name);
    for (const item of [name, sibling]) {
      const draft = await call('PUT', at('position', item, '&mode=draft'), { name: item, label: item });
      expect(draft.status, draft.text).toBe(200);
    }
    const published = await call('POST', `/packages/${encodeURIComponent(PKG)}/publish-drafts`, {});
    expect(published.text).toContain('RESOURCE_CONFLICT');
    expect(published.text).toMatch(/Holders include [^"]+\./);
    expect(await served('position', name)).toBe(404);
    expect(await served('position', sibling)).toBe(404);
  });

  it('the delete of a held position is refused until the assignment is removed, whatever the request claims', async () => {
    const name = 'heldname_kept';
    expect((await call('PUT', at('position', name), { name, label: 'Kept' })).status).toBe(200);
    await assign('usp_held_kept', name);
    const refused = await call('DELETE', at('position', name), { heldNameExemption: 'uninstall' });
    expect(refused.status, refused.text).toBe(409);
    expect(refused.text).toMatch(/1 assignment still names it.*deactivate the position instead.*Holders include [^"]+\./);
    expect((await call('DELETE', at('position', name, '&heldNameExemption=uninstall'))).status).toBe(400);
    expect(await served('position', name)).toBe(200);
    await ql.delete('sys_user_position', { where: { id: 'usp_held_kept' }, context: SYSTEM_CTX });
    const gone = await call('DELETE', at('position', name));
    expect(gone.status, gone.text).toBe(200);
    expect(await served('position', name)).toBe(404);
  });

  it('uninstalling a package whose position is held is not judged', async () => {
    const id = 'app.heldgone';
    const name = 'heldgone_lead';
    expect((await call('POST', '/packages', { manifest: { id, name: 'Held gone', version: '0.1.0', type: 'app', namespace: 'heldgone' } })).status).toBe(201);
    expect((await call('PUT', `/meta/position/${name}?package=${id}`, { name, label: 'Lead' })).status).toBe(200);
    await assign('usp_held_gone', name);
    const removed = await call('DELETE', `/packages/${id}`);
    expect(removed.status, removed.text).toBe(200);
    expect(await served('position', name)).toBe(404);
  });

  it('a package move-in carries a held permission set over, and its grant stays', async () => {
    const name = 'heldname_loose';
    const now = new Date().toISOString();
    // A package-less set is a legacy row no door creates any more: seeded.
    await ql.insert('sys_metadata', {
      type: 'permission', name, package_id: null, scope: 'platform', state: 'active', version: 1, checksum: null,
      created_at: now, updated_at: now, metadata: JSON.stringify({ name, label: 'Loose', objects: {} }),
    }, { context: SYSTEM_CTX });
    expect((await call('PUT', `/meta/permission/${name}`, { name, label: 'Loose', objects: {} })).status).toBe(200);
    await ql.insert('sys_user_permission_set', { id: 'ups_held_loose', user_id: holder, permission_set: name }, { context: SYSTEM_CTX });
    const moved = await call('POST', `/packages/${encodeURIComponent(PKG)}/move-in`, { items: [{ type: 'permission', name }] });
    expect(moved.status, moved.text).toBe(200);
    const [row] = await ql.find('sys_metadata', { where: { type: 'permission', name, state: 'active' }, limit: 1, context: SYSTEM_CTX });
    expect(row?.package_id).toBe(PKG);
    expect(await ql.find('sys_user_permission_set', { where: { permission_set: name }, limit: 2, context: SYSTEM_CTX })).toHaveLength(1);
  });
});
