// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41277 — the position page's writes (`positionWrites.ts`), run
 * against the stateful double of the `/meta` item doors
 * (`draftPublishDoor-37440`), which judges the draft and publish pins as the
 * real doors do. Each request's options and order are asserted:
 *
 *  1. An edit reads the draft, then the layers, and starts from the position
 *     AS AUTHORED: the published row as stored, or the pending draft row.
 *     ⛔ Never the served read, which a translated position answers in the
 *     caller's locale (L2 S2).
 *  2. An edit's draft save is pinned to that draft read: `If-None-Match: *`
 *     with none pending, `If-Match` the pending draft's version over one. A
 *     pending draft is built on and kept when the publish is refused, never
 *     replaced or taken back (L2 S1).
 *  3. The publish is pinned to the published row read and to the edit's own
 *     draft receipt; a refused publish with no draft pending before takes
 *     back the draft the edit wrote, pinned to that receipt.
 *  4. A create is the first-write pin plus `createOnly`, its publish asserts
 *     no live row; a delete is the item's delete door at its package.
 */

import { describe, expect, it } from 'vitest';
import { draftPublishDoor, type DraftPublishDoor } from '../../__tests__/draftPublishDoor-37440';
import {
  deletePosition,
  draftUnreadableSentence,
  isWriteConflict,
  readPositionForWrite,
  writePositionLive,
} from './positionWrites';

const TYPE = 'position';
const NAME = 'region_mgr';
const PKG = 'com.example.crm.custom';
const AUTHORED = { name: NAME, label: 'Regional manager', description: 'Runs a region', permissionSets: ['crm_sales_user'] };
const TRANSLATED = { ...AUTHORED, label: '华东区域经理', description: '负责一个区域', _packageId: PKG };

/** The door with the position live, its served read translated as a `zh` session is served it. */
function doorWithPosition(): { door: DraftPublishDoor; live: string } {
  const door = draftPublishDoor();
  const live = door.seedLive(TYPE, NAME, PKG, AUTHORED);
  door.client.get = async (type, name, options = {}) => {
    door.calls.push(['get', type, name, options]);
    return TRANSLATED;
  };
  return { door, live };
}

/** Another writer's pending draft (Studio's, the assistant's), written before the edit reads. */
async function pendingDraftOf(door: DraftPublishDoor, body: Record<string, unknown>): Promise<string> {
  const receipt = (await door.client.save(TYPE, NAME, body, { mode: 'draft', packageId: PKG })) as { version: string };
  door.calls.length = 0;
  return receipt.version;
}

const client = (door: DraftPublishDoor) => door.client as never;
const doorsCalled = (door: DraftPublishDoor) => door.calls.map(([d]) => d);

async function editAddingSet(door: DraftPublishDoor, set: string) {
  const read = await readPositionForWrite(client(door), NAME, PKG);
  if (read.kind !== 'read') throw new Error(`not read: ${read.kind}`);
  const body = { ...read.body, permissionSets: [...(read.body.permissionSets as string[]), set] };
  const outcome = await writePositionLive(client(door), {
    name: NAME,
    packageId: PKG,
    body,
    pin: read.pin,
    draftPin: read.draftPin,
    hadDraft: read.hadDraft,
  });
  return { read, outcome };
}

describe('an edit reads the position as authored (readPositionForWrite)', () => {
  it('reads the draft first, then the layers, never the served (translated) item', async () => {
    const { door, live } = doorWithPosition();
    const read = await readPositionForWrite(client(door), NAME, PKG);
    expect(doorsCalled(door)).toEqual(['getDraft', 'layered']);
    expect(door.calls.every(([, , , options]) => options.packageId === PKG)).toBe(true);
    expect(read).toEqual({
      kind: 'read',
      body: AUTHORED,
      pin: { ifMatch: live },
      draftPin: { ifNoneMatch: '*' },
      hadDraft: false,
    });
  });

  it('over a pending draft, the body is that draft row and its version is the draft pin', async () => {
    const { door } = doorWithPosition();
    const theirs = { ...AUTHORED, description: 'Drafted in Studio' };
    const version = await pendingDraftOf(door, theirs);
    const read = await readPositionForWrite(client(door), NAME, PKG);
    expect(read).toMatchObject({ kind: 'read', body: theirs, draftPin: { ifMatch: version }, hadDraft: true });
  });

  it('a draft whose read is refused 403 is never written over', async () => {
    const { door } = doorWithPosition();
    const refusal = Object.assign(new Error('You may not read this draft.'), { status: 403 });
    door.client.getDraft = async () => {
      throw refusal;
    };
    expect(await readPositionForWrite(client(door), NAME, PKG)).toEqual({ kind: 'draft-unreadable', error: refusal });
    const say = (key: string, values?: Record<string, string>) => `${key}${values ? `:${values.reason}` : ''}`;
    expect(draftUnreadableSentence(refusal, say)).toBe('write.failed:You may not read this draft.');
  });

  it('a pending draft the layers do not serve is unreadable; CONTROL — served, it is read', async () => {
    const { door } = doorWithPosition();
    await pendingDraftOf(door, { ...AUTHORED, label: 'Theirs' });
    const layered = door.client.layered;
    door.client.layered = async (...args) => ({ ...((await layered(...args)) as object), draft: undefined });
    expect(await readPositionForWrite(client(door), NAME, PKG)).toEqual({ kind: 'draft-unreadable', error: null });
    const say = (key: string) => key;
    expect(draftUnreadableSentence(null, say)).toBe('write.draftUnreadable');
    door.client.layered = layered;
    expect((await readPositionForWrite(client(door), NAME, PKG)).kind).toBe('read');
  });

  it('a position with no layer at all is not found', async () => {
    const door = draftPublishDoor();
    expect(await readPositionForWrite(client(door), 'no_such', PKG)).toEqual({ kind: 'not-found' });
  });
});

describe('an edit writes the authored position, pinned (writePositionLive)', () => {
  it('with no draft pending: the draft save pins If-None-Match, the publish pins the live row and its own draft', async () => {
    const { door, live } = doorWithPosition();
    const { outcome } = await editAddingSet(door, 'crm_export');
    expect(outcome).toEqual({ kind: 'published' });
    const writes = door.calls.filter(([d]) => d === 'save' || d === 'publish');
    expect(writes.map(([d]) => d)).toEqual(['save', 'publish']);
    expect(writes[0][3]).toEqual({ mode: 'draft', packageId: PKG, ifNoneMatch: '*' });
    expect(writes[1][3]).toEqual({ packageId: PKG, draftVersion: expect.any(String), ifMatch: live });
    // The definition went live in the author's words, never the served translation.
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual({ ...AUTHORED, permissionSets: ['crm_sales_user', 'crm_export'] });
  });

  it('over a pending draft: built on it, pinned If-Match to it, and the change goes live with it', async () => {
    const { door } = doorWithPosition();
    const theirs = { ...AUTHORED, description: 'Drafted in Studio' };
    const version = await pendingDraftOf(door, theirs);
    const { outcome } = await editAddingSet(door, 'crm_export');
    expect(outcome).toEqual({ kind: 'published' });
    expect(door.calls.find(([d]) => d === 'save')?.[3]).toEqual({ mode: 'draft', packageId: PKG, ifMatch: version });
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual({ ...theirs, permissionSets: ['crm_sales_user', 'crm_export'] });
  });

  it('a draft written between the read and the save is refused as a concurrent edit, and kept', async () => {
    const { door } = doorWithPosition();
    const read = await readPositionForWrite(client(door), NAME, PKG);
    if (read.kind !== 'read') throw new Error('not read');
    await pendingDraftOf(door, { ...AUTHORED, label: 'Theirs' });
    const outcome = await writePositionLive(client(door), {
      name: NAME,
      packageId: PKG,
      body: { ...read.body, label: 'Mine' },
      pin: read.pin,
      draftPin: read.draftPin,
      hadDraft: read.hadDraft,
    });
    expect(outcome.kind).toBe('refused');
    expect(outcome.kind === 'refused' && isWriteConflict(outcome.error)).toBe(true);
    expect(doorsCalled(door)).toEqual(['save']);
    expect(door.draftOf(TYPE, NAME, PKG)).toEqual({ ...AUTHORED, label: 'Theirs' });
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual(AUTHORED);
  });

  it('a refused publish over a pending draft keeps it: nothing is taken back', async () => {
    const { door } = doorWithPosition();
    await pendingDraftOf(door, { ...AUTHORED, description: 'Drafted in Studio' });
    const read = await readPositionForWrite(client(door), NAME, PKG);
    if (read.kind !== 'read') throw new Error('not read');
    door.seedLive(TYPE, NAME, PKG, { ...AUTHORED, label: 'Published since' });
    const outcome = await writePositionLive(client(door), {
      name: NAME,
      packageId: PKG,
      body: { ...read.body, label: 'Mine' },
      pin: read.pin,
      draftPin: read.draftPin,
      hadDraft: read.hadDraft,
    });
    expect(outcome.kind === 'refused' && isWriteConflict(outcome.error)).toBe(true);
    expect(doorsCalled(door).filter((d) => d === 'reset')).toEqual([]);
    expect(door.draftOf(TYPE, NAME, PKG)).toEqual({ ...AUTHORED, description: 'Drafted in Studio', label: 'Mine' });
  });

  it('CONTROL — a refused publish with no draft pending before takes back its own draft, pinned to its receipt', async () => {
    const { door } = doorWithPosition();
    const read = await readPositionForWrite(client(door), NAME, PKG);
    if (read.kind !== 'read') throw new Error('not read');
    door.seedLive(TYPE, NAME, PKG, { ...AUTHORED, label: 'Published since' });
    const outcome = await writePositionLive(client(door), {
      name: NAME,
      packageId: PKG,
      body: { ...read.body, label: 'Mine' },
      pin: read.pin,
      draftPin: read.draftPin,
      hadDraft: read.hadDraft,
    });
    expect(outcome.kind === 'refused' && isWriteConflict(outcome.error)).toBe(true);
    const saved = door.calls.find(([d]) => d === 'save');
    const publish = door.calls.find(([d]) => d === 'publish');
    const reset = door.calls.find(([d]) => d === 'reset');
    expect(reset?.[3]).toEqual({ state: 'draft', packageId: PKG, ifMatch: publish?.[3].draftVersion });
    expect(saved).toBeDefined();
    expect(door.draftOf(TYPE, NAME, PKG)).toBeUndefined();
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual({ ...AUTHORED, label: 'Published since' });
  });

  it('a refused draft save publishes nothing', async () => {
    const { door } = doorWithPosition();
    door.client.save = async (type, name, _body, options = {}) => {
      door.calls.push(['save', type, name, options]);
      throw Object.assign(new Error('The package is locked.'), { status: 403 });
    };
    const { outcome } = await editAddingSet(door, 'crm_export');
    expect(outcome).toMatchObject({ kind: 'refused', error: { message: 'The package is locked.' } });
    expect(doorsCalled(door)).toEqual(['getDraft', 'layered', 'save']);
  });
});

describe('a create and a delete', () => {
  it('a create is the first-write pin with createOnly, and its publish asserts no live row', async () => {
    const door = draftPublishDoor();
    const body = { name: 'position_new_lead', label: 'New lead' };
    const outcome = await writePositionLive(client(door), { name: 'position_new_lead', packageId: PKG, body, create: true });
    expect(outcome).toEqual({ kind: 'published' });
    expect(door.calls.map(([d, , , o]) => [d, o])).toEqual([
      ['save', { mode: 'draft', packageId: PKG, ifNoneMatch: '*', createOnly: true }],
      ['publish', { packageId: PKG, draftVersion: expect.any(String), ifNoneMatch: '*' }],
    ]);
    expect(door.liveOf(TYPE, 'position_new_lead', PKG)).toEqual(body);
  });

  it('a create over a live row of the name is refused and its draft taken back', async () => {
    const door = draftPublishDoor();
    door.seedLive(TYPE, 'position_new_lead', PKG, { label: 'Theirs' });
    const outcome = await writePositionLive(client(door), {
      name: 'position_new_lead',
      packageId: PKG,
      body: { label: 'Mine' },
      create: true,
    });
    expect(outcome.kind === 'refused' && isWriteConflict(outcome.error)).toBe(true);
    expect(door.calls.map(([d]) => d)).toEqual(['save', 'publish', 'reset']);
    expect(door.liveOf(TYPE, 'position_new_lead', PKG)).toEqual({ label: 'Theirs' });
    expect(door.draftOf(TYPE, 'position_new_lead', PKG)).toBeUndefined();
  });

  it('a delete is the item\'s delete door at the package that holds it', async () => {
    const { door } = doorWithPosition();
    expect(await deletePosition(client(door), NAME, PKG)).toEqual({ kind: 'published' });
    expect(door.calls).toEqual([['reset', TYPE, NAME, { packageId: PKG }]]);
    expect(door.liveOf(TYPE, NAME, PKG)).toBeUndefined();
  });

  it('a refused delete answers the server\'s error', async () => {
    const { door } = doorWithPosition();
    const refusal = Object.assign(new Error('Held by 3 people.'), { status: 409, code: 'IN_USE' });
    door.client.reset = async () => {
      throw refusal;
    };
    expect(await deletePosition(client(door), NAME, PKG)).toEqual({ kind: 'refused', error: refusal });
    expect(isWriteConflict(refusal)).toBe(false);
  });
});
