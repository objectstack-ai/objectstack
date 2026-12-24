// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41277 — the position page's writes (`positionWrites.ts`), run
 * against the stateful double of the `/meta` item doors
 * (`draftPublishDoor-37440`), which judges the draft and publish pins as the
 * real doors do. Each request's options and order are asserted:
 *
 *  1. An edit reads the draft, then the layers, and starts from the position
 *     AS AUTHORED: the published row as stored. ⛔ Never the served read,
 *     which a translated position answers in the caller's locale (L2 S2).
 *  2. A draft pending from elsewhere (Studio's, the assistant's) refuses the
 *     write: an edit and a delete write nothing, and the draft stays as it
 *     was — no Setup surface draws it, so it is never published unseen
 *     (L1-d REWORK, option a; as the permission-set editor does).
 *  3. An edit's draft save carries the first-write pin (`If-None-Match: *`),
 *     so a draft appearing after the read is refused; the publish is pinned
 *     to the published row read and to the edit's own draft receipt, and a
 *     refused publish takes back the draft the edit wrote.
 *  4. A create is the first-write pin plus `createOnly`, its publish asserts
 *     no live row; a delete is the item's delete door at its package.
 *  5. An app position's adjustment reads the pair's `position_extension`
 *     row as authored and sends the difference to the server's adjustment
 *     door (S10, S12), pinned to the version read, never over a foreign
 *     draft, both lists empty to restore (S14); ⛔ no item door writes the
 *     row. S11 writes the supplemental set, then the reference, and a
 *     refused reference after a landed set is reported with a retry that is
 *     that write alone.
 */

import { describe, expect, it, vi } from 'vitest';
import { emitSaveAdvisories, type TranslateFn } from '../../../providers/saveAdvisoryToast';
import { draftPublishDoor, type DraftPublishDoor } from '../../__tests__/draftPublishDoor-37440';
import {
  addSinglePermission,
  adjustPosition,
  attachSupplementalSet,
  removeSinglePermission,
  restoreAppDefault,
  positionAdjustmentDoorUrl,
  refusalSentence,
  submitPositionAdjustment,
  type AdjustIo,
  type PositionAdjustmentRequest,
  deletePosition,
  draftUnreadableSentence,
  isWriteConflict,
  readPositionForWrite,
  writePositionLive,
} from './positionWrites';
import { writeSetLive } from '../permission-sets/permissionSetWrites';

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
    });
  });

  it('a draft pending from elsewhere is reported, never read as the body: only reads are made', async () => {
    const { door } = doorWithPosition();
    await pendingDraftOf(door, { ...AUTHORED, description: 'Drafted in Studio' });
    expect(await readPositionForWrite(client(door), NAME, PKG)).toEqual({ kind: 'pending-draft' });
    expect(doorsCalled(door)).toEqual(['getDraft', 'layered']);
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

  it('a pending draft the layers do not serve is unreadable; CONTROL — served, it is a pending draft', async () => {
    const { door } = doorWithPosition();
    await pendingDraftOf(door, { ...AUTHORED, label: 'Theirs' });
    const layered = door.client.layered;
    door.client.layered = async (...args) => ({ ...((await layered(...args)) as object), draft: undefined });
    expect(await readPositionForWrite(client(door), NAME, PKG)).toEqual({ kind: 'draft-unreadable', error: null });
    const say = (key: string) => key;
    expect(draftUnreadableSentence(null, say)).toBe('write.draftUnreadable');
    door.client.layered = layered;
    expect((await readPositionForWrite(client(door), NAME, PKG)).kind).toBe('pending-draft');
  });

  it('a draft read that fails, where the layers serve no `draft`, is unreadable and nothing is written; CONTROL — layers that serve `draft: null` read the position, pinned If-None-Match', async () => {
    const { door } = doorWithPosition();
    const theirs = { ...AUTHORED, label: 'Drafted in Studio' };
    await pendingDraftOf(door, theirs);
    const failure = Object.assign(new Error('upstream unavailable'), { status: 502 });
    door.client.getDraft = async () => {
      throw failure;
    };
    const layered = door.client.layered;
    door.client.layered = async (...args) => {
      const { draft: _draft, ...rest } = (await layered(...args)) as Record<string, unknown>;
      return rest;
    };
    expect(await readPositionForWrite(client(door), NAME, PKG)).toEqual({ kind: 'draft-unreadable', error: failure });
    expect(await deletePosition(client(door), NAME, PKG)).toEqual({ kind: 'draft-unreadable', error: failure });
    expect(doorsCalled(door).filter((d) => d !== 'getDraft' && d !== 'layered')).toEqual([]);
    expect(door.draftOf(TYPE, NAME, PKG)).toEqual(theirs);
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual(AUTHORED);
    // CONTROL: with no draft pending, layers that serve `draft: null` say so, and the edit goes out pinned.
    const { door: clean } = doorWithPosition();
    clean.client.getDraft = async () => {
      throw failure;
    };
    const read = await readPositionForWrite(client(clean), NAME, PKG);
    expect(read).toMatchObject({ kind: 'read', body: AUTHORED, draftPin: { ifNoneMatch: '*' } });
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

  it('over a pending draft an edit writes nothing: the draft stays theirs and nothing goes live', async () => {
    const { door } = doorWithPosition();
    const theirs = { ...AUTHORED, description: 'Drafted in Studio' };
    await pendingDraftOf(door, theirs);
    await expect(editAddingSet(door, 'crm_export')).rejects.toThrow('not read: pending-draft');
    expect(doorsCalled(door)).toEqual(['getDraft', 'layered']);
    expect(door.draftOf(TYPE, NAME, PKG)).toEqual(theirs);
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual(AUTHORED);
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
    });
    expect(outcome.kind).toBe('refused');
    expect(outcome.kind === 'refused' && isWriteConflict(outcome.error)).toBe(true);
    expect(doorsCalled(door)).toEqual(['save']);
    expect(door.draftOf(TYPE, NAME, PKG)).toEqual({ ...AUTHORED, label: 'Theirs' });
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual(AUTHORED);
  });

  it('a refused publish takes back the edit\'s own draft, pinned to its receipt', async () => {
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
    expect(doorsCalled(door)).toEqual(['getDraft', 'layered', 'reset']);
    expect(door.calls[2]).toEqual(['reset', TYPE, NAME, { packageId: PKG }]);
    expect(door.liveOf(TYPE, NAME, PKG)).toBeUndefined();
  });

  it('a delete over a pending draft deletes nothing: the draft and the live row stay', async () => {
    const { door } = doorWithPosition();
    const theirs = { ...AUTHORED, label: 'Drafted in Studio' };
    await pendingDraftOf(door, theirs);
    expect(await deletePosition(client(door), NAME, PKG)).toEqual({ kind: 'pending-draft' });
    expect(doorsCalled(door)).toEqual(['getDraft', 'layered']);
    expect(door.draftOf(TYPE, NAME, PKG)).toEqual(theirs);
    expect(door.liveOf(TYPE, NAME, PKG)).toEqual(AUTHORED);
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

// ─── objectstack#41800 — the `position_extension` row and S11's two writes ──

const EXT = 'position_extension';
const APP = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const ORG = 'com.objectstack.organization-customization';

type AdjustCall = [string, PositionAdjustmentRequest];

/**
 * The server's adjustment door over the double's state, as the real door
 * judges a request (`PUT /security/positions/:name/adjustment`): a
 * `parentVersion` other than the stored row's is `409 RESOURCE_CONFLICT`
 * (`reason: 'changed_meanwhile'`); a
 * pending draft is `409 RESOURCE_CONFLICT`; both lists empty delete the row;
 * the row is stored with `extend` and the app's version as `basedOn`.
 */
function io(door?: DraftPublishDoor): AdjustIo & { ensured: string[]; adjusted: AdjustCall[] } {
  const ensured: string[] = [];
  const adjusted: AdjustCall[] = [];
  return {
    ensured,
    adjusted,
    ensurePair: async (base) => {
      ensured.push(base);
      return { packageId: `${base}.custom` };
    },
    submit: async (position, request) => {
      adjusted.push([position, request]);
      if (!door) throw new Error('no door');
      const layers = (await door.client.layered(EXT, position, { packageId: PAIR })) as { overlayVersion: string | null; draft: unknown };
      door.calls.pop();
      if (request.parentVersion !== undefined && request.parentVersion !== layers.overlayVersion) {
        return { kind: 'refused', error: Object.assign(new Error('changed meanwhile'), { status: 409, code: 'RESOURCE_CONFLICT', reason: 'changed_meanwhile' }) };
      }
      if (layers.draft != null) {
        return { kind: 'refused', error: Object.assign(new Error('a draft is pending'), { status: 409, code: 'RESOURCE_CONFLICT' }) };
      }
      const addSets = request.addSets ?? [];
      const removeSets = request.removeSets ?? [];
      if (addSets.length === 0 && removeSets.length === 0) {
        await door.client.reset(EXT, position, { packageId: PAIR });
        door.calls.pop();
      } else {
        door.seedLive(EXT, position, PAIR, {
          extend: position,
          ...(addSets.length > 0 ? { addSets } : {}),
          ...(removeSets.length > 0 ? { removeSets } : {}),
          basedOn: '4.0.0',
        });
      }
      return { kind: 'published' };
    },
  };
}

/** No generic item door wrote the row: only reads reached `position_extension`. */
const onlyReadsOfTheRow = (door: DraftPublishDoor) =>
  door.calls.filter(([d, type]) => type === EXT && d !== 'getDraft' && d !== 'layered');

describe('an adjustment is sent to the server\'s door, never written through the item doors', () => {
  it('S10 — a first write: the pair from the ensure door, pinned to no row, the set\'s package on the entry', async () => {
    const door = draftPublishDoor();
    const deps = io(door);
    const outcome = await adjustPosition(client(door), deps, {
      position: 'crm_sales_rep',
      appPackageId: APP,
      change: { kind: 'add', name: 'showcase_contributor', package: 'com.example.showcase' },
    });
    expect(outcome).toEqual({ kind: 'published' });
    expect(deps.ensured).toEqual([APP]);
    expect(deps.adjusted).toEqual([
      ['crm_sales_rep', { addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }], parentVersion: null }],
    ]);
    expect(door.liveOf(EXT, 'crm_sales_rep', PAIR)).toEqual({
      extend: 'crm_sales_rep',
      addSets: [{ name: 'showcase_contributor', package: 'com.example.showcase' }],
      basedOn: '4.0.0',
    });
    expect(door.calls.find(([, , , options]) => options.packageId === PAIR)).toBeDefined();
    expect(onlyReadsOfTheRow(door)).toEqual([]);
  });

  it('S12 — an edit starts from the row as authored and is pinned to its version', async () => {
    const door = draftPublishDoor();
    const live = door.seedLive(EXT, 'crm_finance_approver', PAIR, {
      extend: 'crm_finance_approver',
      name: 'crm_finance_approver',
      addSets: [{ name: 'x', package: ORG }],
      _packageId: PAIR,
    });
    const deps = io(door);
    const outcome = await adjustPosition(client(door), deps, {
      position: 'crm_finance_approver',
      appPackageId: APP,
      change: { kind: 'remove-app', name: 'crm_sales_user' },
    });
    expect(outcome).toEqual({ kind: 'published' });
    expect(deps.adjusted).toEqual([
      ['crm_finance_approver', { addSets: [{ name: 'x', package: ORG }], removeSets: ['crm_sales_user'], parentVersion: live }],
    ]);
    expect(door.liveOf(EXT, 'crm_finance_approver', PAIR)).toEqual({
      extend: 'crm_finance_approver',
      addSets: [{ name: 'x', package: ORG }],
      removeSets: ['crm_sales_user'],
      basedOn: '4.0.0',
    });
    expect(onlyReadsOfTheRow(door)).toEqual([]);
  });

  it('refuses over a foreign pending draft: nothing sent, the draft kept', async () => {
    const door = draftPublishDoor();
    door.seedLive(EXT, 'p', PAIR, { extend: 'p', addSets: [{ name: 'a' }] });
    await door.client.save(EXT, 'p', { extend: 'p', addSets: [{ name: 'studio' }] }, { mode: 'draft', packageId: PAIR });
    door.calls.length = 0;
    const deps = io(door);
    const outcome = await adjustPosition(client(door), deps, { position: 'p', appPackageId: APP, change: { kind: 'add', name: 'b' } });
    expect(outcome).toEqual({ kind: 'pending-draft' });
    expect(deps.adjusted).toEqual([]);
    expect(onlyReadsOfTheRow(door)).toEqual([]);
    expect(door.draftOf(EXT, 'p', PAIR)).toEqual({ extend: 'p', addSets: [{ name: 'studio' }] });
  });

  it('a row written between the read and the door is refused as a conflict, and stays', async () => {
    const door = draftPublishDoor();
    door.seedLive(EXT, 'p', PAIR, { extend: 'p', addSets: [{ name: 'a' }] });
    const deps = io(door);
    const submit = deps.submit;
    deps.submit = async (position, request) => {
      door.seedLive(EXT, 'p', PAIR, { extend: 'p', addSets: [{ name: 'other' }] });
      return submit(position, request);
    };
    const outcome = await adjustPosition(client(door), deps, { position: 'p', appPackageId: APP, change: { kind: 'add', name: 'b' } });
    expect(outcome.kind).toBe('refused');
    expect(isWriteConflict((outcome as { error: unknown }).error)).toBe(true);
    expect(door.liveOf(EXT, 'p', PAIR)).toEqual({ extend: 'p', addSets: [{ name: 'other' }] });
  });

  it('S14 — restore sends both lists empty, which deletes the row; a change that empties the row does too', async () => {
    const door = draftPublishDoor();
    const live = door.seedLive(EXT, 'p', PAIR, { extend: 'p', addSets: [{ name: 'a' }] });
    const deps = io(door);
    expect(await restoreAppDefault(client(door), deps, { position: 'p', appPackageId: APP })).toEqual({ kind: 'published' });
    expect(deps.adjusted).toEqual([['p', { parentVersion: live }]]);
    expect(door.liveOf(EXT, 'p', PAIR)).toBeUndefined();

    door.seedLive(EXT, 'q', PAIR, { extend: 'q', addSets: [{ name: 'a' }] });
    await adjustPosition(client(door), deps, { position: 'q', appPackageId: APP, change: { kind: 'drop-added', name: 'a' } });
    expect(door.liveOf(EXT, 'q', PAIR)).toBeUndefined();
    expect(onlyReadsOfTheRow(door)).toEqual([]);
  });

  it('a restore with no row stored sends nothing', async () => {
    const door = draftPublishDoor();
    const deps = io(door);
    expect(await restoreAppDefault(client(door), deps, { position: 'p', appPackageId: APP })).toEqual({ kind: 'published' });
    expect(deps.adjusted).toEqual([]);
  });

  it('a refused ensure door sends nothing and answers the refusal', async () => {
    const door = draftPublishDoor();
    const deps = { ...io(door), ensurePair: async () => Promise.reject(Object.assign(new Error('forbidden'), { status: 403 })) };
    const outcome = await adjustPosition(client(door), deps, { position: 'p', appPackageId: APP, change: { kind: 'add', name: 'a' } });
    expect(outcome.kind).toBe('refused');
    expect(door.calls).toEqual([]);
    expect(deps.adjusted).toEqual([]);
  });
});

describe('refusalSentence — the marked userMessage first, the diagnostic message else', () => {
  const refusal = (fields: Record<string, unknown>) =>
    Object.assign(new Error("Permission set 'field_ops' cannot be saved with View All on Case."), { status: 400, code: 'VALIDATION_FAILED' }, fields);

  it('a refusal that carries a userMessage is worded by it, not by its English message', () => {
    expect(refusalSentence(refusal({ userMessage: '此权限集无法保存「工单的查看全部」。' }))).toBe('此权限集无法保存「工单的查看全部」。');
  });

  it('CONTROL — no userMessage, or an empty one, reads the message as before', () => {
    const english = "Permission set 'field_ops' cannot be saved with View All on Case.";
    expect(refusalSentence(refusal({}))).toBe(english);
    expect(refusalSentence(refusal({ userMessage: '  ' }))).toBe(english);
    expect(refusalSentence('plain')).toBe('plain');
    expect(refusalSentence(null)).toBe('');
  });
});

describe('submitPositionAdjustment — the request the door is sent, and its refusals', () => {
  const answer = (status: number, json: unknown) =>
    (async () => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } })) as never;

  it('a PUT to the position\'s door with only the request\'s keys', async () => {
    const sent: Array<[string, RequestInit | undefined]> = [];
    const outcome = await submitPositionAdjustment(
      'crm sales/rep',
      { removeSets: ['crm_sales_user'], parentVersion: 'v1' },
      async (input, init) => {
        sent.push([String(input), init]);
        return new Response(JSON.stringify({ success: true, data: { outcome: 'saved' } }), { status: 200 });
      },
    );
    expect(outcome).toEqual({ kind: 'published' });
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(positionAdjustmentDoorUrl('crm sales/rep'));
    expect(sent[0][0]).toMatch(/\/security\/positions\/crm%20sales%2Frep\/adjustment$/);
    expect(sent[0][1]?.method).toBe('PUT');
    expect(JSON.parse(String(sent[0][1]?.body))).toEqual({ removeSets: ['crm_sales_user'], parentVersion: 'v1' });
  });

  it('a stale pin is a write conflict, with the server\'s sentence', async () => {
    const outcome = await submitPositionAdjustment(
      'p',
      { addSets: [{ name: 'a' }], parentVersion: 'old' },
      answer(409, {
        success: false,
        error: { code: 'RESOURCE_CONFLICT', message: 'The adjustment changed since it was read.', details: { reason: 'changed_meanwhile' } },
      }),
    );
    expect(outcome.kind).toBe('refused');
    const error = (outcome as { error: unknown }).error;
    expect(isWriteConflict(error)).toBe(true);
    expect(refusalSentence(error)).toBe('The adjustment changed since it was read.');
  });

  it('CONTROL — the door\'s pending-draft 409 is not a conflict', async () => {
    const outcome = await submitPositionAdjustment(
      'p',
      { addSets: [{ name: 'a' }] },
      answer(409, { success: false, error: { code: 'RESOURCE_CONFLICT', message: 'A draft is pending.' } }),
    );
    expect(isWriteConflict((outcome as { error: unknown }).error)).toBe(false);
  });

  it('CONTROL — another refusal is not a conflict, and keeps its status and sentence', async () => {
    const outcome = await submitPositionAdjustment(
      'p',
      { addSets: [{ name: 'a' }] },
      answer(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'No package holds set a.' } }),
    );
    const error = (outcome as { error: { status?: number } }).error;
    expect(isWriteConflict(error)).toBe(false);
    expect(error.status).toBe(400);
    expect(refusalSentence(error)).toBe('No package holds set a.');
  });

  it("a refusal's marked userMessage is the sentence the editor shows; the diagnostic stays its message", async () => {
    const outcome = await submitPositionAdjustment(
      'p',
      { addSets: [{ name: 'a' }] },
      answer(400, {
        success: false,
        error: { code: 'VALIDATION_FAILED', message: 'Permission set a cannot be saved.', userMessage: '此权限集无法保存。' },
      }),
    );
    const error = (outcome as { error: Error }).error;
    expect(error.message).toBe('Permission set a cannot be saved.');
    expect(refusalSentence(error)).toBe('此权限集无法保存。');
  });

  it('a failed request answers the failure', async () => {
    const failure = new TypeError('network down');
    const outcome = await submitPositionAdjustment('p', {}, async () => Promise.reject(failure));
    expect(outcome).toEqual({ kind: 'refused', error: failure });
  });
});

describe('S11 — 添加权限: the supplemental set, then the reference, in that order', () => {
  const SET = { name: 'position_crm_sales_manager_extra', label: '销售经理 · 补充权限', packageId: ORG };
  const GRANT = { object: 'crm_opportunity', ops: ['read' as const], scope: 'org' as const };

  it('creates the set, then adds it to the position with its package', async () => {
    const door = draftPublishDoor();
    const outcome = await addSinglePermission(client(door), io(door), {
      position: 'crm_sales_manager',
      appPackageId: APP,
      set: { ...SET, exists: false },
      referenced: false,
      grant: GRANT,
    });
    expect(outcome).toEqual({ kind: 'published' });
    expect(door.liveOf('permission', SET.name, ORG)).toEqual({
      name: SET.name,
      label: SET.label,
      objects: { crm_opportunity: { allowRead: true, readScope: 'org' } },
    });
    expect(door.liveOf(EXT, 'crm_sales_manager', PAIR)).toEqual({
      extend: 'crm_sales_manager',
      addSets: [{ name: SET.name, package: ORG }],
      basedOn: '4.0.0',
    });
    const saves = door.calls.filter(([d]) => d === 'save').map(([, type]) => type);
    expect(saves).toEqual(['permission']);
    expect(onlyReadsOfTheRow(door)).toEqual([]);
  });

  it('a second single permission lands in the same set and writes no second reference', async () => {
    const door = draftPublishDoor();
    door.seedLive('permission', SET.name, ORG, { name: SET.name, label: SET.label, objects: { crm_opportunity: { allowRead: true } } });
    const outcome = await addSinglePermission(client(door), io(door), {
      position: 'crm_sales_manager',
      appPackageId: APP,
      set: { ...SET, exists: true },
      referenced: true,
      grant: { object: 'crm_account', ops: ['export'], scope: null },
    });
    expect(outcome).toEqual({ kind: 'published' });
    expect((door.liveOf('permission', SET.name, ORG) as { objects: unknown }).objects).toEqual({
      crm_opportunity: { allowRead: true },
      crm_account: { allowRead: true, allowExport: true },
    });
    expect(door.calls.some(([, type]) => type === EXT)).toBe(false);
  });

  it('write (2) refused after (1) landed: the partial failure is reported, and the retry is write (2) alone', async () => {
    const door = draftPublishDoor();
    const deps = io(door);
    const submit = deps.submit;
    let refuse = true;
    deps.submit = async (position, request) =>
      refuse
        ? { kind: 'refused', error: Object.assign(new Error('no package holds it'), { status: 400, code: 'VALIDATION_ERROR' }) }
        : submit(position, request);
    const outcome = await addSinglePermission(client(door), deps, {
      position: 'crm_sales_manager',
      appPackageId: APP,
      set: { ...SET, exists: false },
      referenced: false,
      grant: GRANT,
    });
    expect(outcome.kind).toBe('reference-refused');
    expect(door.liveOf('permission', SET.name, ORG)).toBeDefined();
    expect(door.liveOf(EXT, 'crm_sales_manager', PAIR)).toBeUndefined();

    refuse = false;
    door.calls.length = 0;
    expect(await attachSupplementalSet(client(door), deps, { position: 'crm_sales_manager', appPackageId: APP, set: SET })).toEqual({
      kind: 'published',
    });
    expect(door.calls.some(([, type]) => type === 'permission')).toBe(false);
    expect(door.liveOf(EXT, 'crm_sales_manager', PAIR)).toMatchObject({ addSets: [{ name: SET.name, package: ORG }] });
  });

  it('write (1) refused: nothing else is written', async () => {
    const door = draftPublishDoor();
    door.client.save = async () => {
      throw Object.assign(new Error('no'), { status: 403 });
    };
    const outcome = await addSinglePermission(client(door), io(door), {
      position: 'p',
      appPackageId: APP,
      set: { ...SET, exists: false },
      referenced: false,
      grant: GRANT,
    });
    expect(outcome.kind).toBe('set-refused');
    expect(door.calls.some(([d, type]) => d === 'layered' && type === EXT)).toBe(false);
  });

  it('removing the last single permission drops the reference first, then deletes the set', async () => {
    const door = draftPublishDoor();
    door.seedLive('permission', SET.name, ORG, { name: SET.name, objects: { crm_opportunity: { allowRead: true } } });
    door.seedLive(EXT, 'crm_sales_manager', PAIR, { extend: 'crm_sales_manager', addSets: [{ name: SET.name, package: ORG }] });
    const outcome = await removeSinglePermission(client(door), io(door), {
      position: 'crm_sales_manager',
      appPackageId: APP,
      set: SET,
      object: 'crm_opportunity',
    });
    expect(outcome).toEqual({ kind: 'published' });
    expect(door.liveOf(EXT, 'crm_sales_manager', PAIR)).toBeUndefined();
    expect(door.liveOf('permission', SET.name, ORG)).toBeUndefined();
    const resets = door.calls.filter(([d]) => d === 'reset').map(([, type]) => type);
    expect(resets).toEqual(['permission']);
    expect(onlyReadsOfTheRow(door)).toEqual([]);
  });
});

describe('[objectstack#42683] a live position write holds the draft\'s advisory toast until the publish answers', () => {
  const newSink = () => ({ warning: vi.fn<(title: string, options?: { description?: string; duration?: number }) => void>() });
  const FINDING = { severity: 'warning' as const, rule: 'hierarchy-scope-capability-required', path: 'objects.a.readScope', where: 'permission set "south"', message: 'no hierarchy resolver', hint: 'set readScope to own or org' };
  const t = ((key: string, options?: Record<string, unknown>) => {
    let out = String(options?.defaultValue ?? key);
    for (const [k, v] of Object.entries(options ?? {})) out = out.split(`{{${k}}}`).join(String(v));
    return out;
  }) as TranslateFn;
  function advisingClient(sink: ReturnType<typeof newSink>, publish: () => Promise<unknown>) {
    return {
      save: vi.fn(async (type: string, name: string) => {
        emitSaveAdvisories({ type, name, door: 'save', mode: 'draft', advisories: [FINDING] }, t, sink);
        return { success: true, version: 'v-draft', state: 'draft' };
      }),
      publish: vi.fn(publish),
      reset: vi.fn(async () => ({ success: true })),
      getDraft: vi.fn(async () => null),
    };
  }

  it('a refused publish raises no "Saved" toast', async () => {
    const sink = newSink();
    const refused = Object.assign(new Error('refused'), { status: 422, code: 'VALIDATION_FAILED' });
    const outcome = await writePositionLive(advisingClient(sink, async () => { throw refused; }) as never, {
      name: 'position_lead', packageId: PKG, body: { name: 'position_lead' }, pin: null,
    });
    expect(outcome).toEqual({ kind: 'refused', error: refused });
    expect(sink.warning).not.toHaveBeenCalled();
  });

  it('a publish that lands tells the findings once, as "Published"', async () => {
    const sink = newSink();
    const outcome = await writePositionLive(advisingClient(sink, async () => ({ success: true })) as never, {
      name: 'position_lead', packageId: PKG, body: { name: 'position_lead' }, pin: null,
    });
    expect(outcome).toEqual({ kind: 'published' });
    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.warning.mock.calls[0][0]).toMatch(/^Published/);
  });
});

describe('[objectstack#44018] a single permission announces no advice meant for the author of a set', () => {
  const SET = { name: 'position_crm_sales_manager_extra', label: '销售经理 · 补充权限', packageId: ORG };
  const AT = { position: 'crm_sales_manager', appPackageId: APP };
  const ADVICE = {
    severity: 'warning' as const, rule: 'security-rollup-source-unreadable', path: 'permissions[0].objects.crm_account',
    where: 'permission set "position_crm_sales_manager_extra"', message: 'reads crm_account.total, whose source it cannot read', hint: 'grant allowRead on the source',
  };
  const SENTENCE = '这个权限集里有一项不会生效。';
  const FOR_THE_PERSON = { ...ADVICE, rule: 'some-other-rule', userMessage: SENTENCE };
  const t = ((key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key)) as TranslateFn;

  /** The door double, with the gate's findings raised on the set's draft and on its publish, as the server answers. */
  function advisingDoor(findings: Array<typeof ADVICE & { userMessage?: string }>) {
    const door = draftPublishDoor();
    const warning = vi.fn<(title: string, options?: { description?: string; duration?: number }) => void>();
    const { save, publish } = door.client;
    door.client.save = async (...args: Parameters<typeof save>) => {
      const receipt = await save(...args);
      if (args[0] === 'permission') emitSaveAdvisories({ type: args[0], name: args[1], door: 'save', mode: 'draft', advisories: findings }, t, { warning });
      return receipt;
    };
    door.client.publish = async (...args: Parameters<typeof publish>) => {
      const answer = await publish(...args);
      if (args[0] === 'permission') emitSaveAdvisories({ type: args[0], name: args[1], door: 'publish', mode: 'publish', advisories: findings }, t, { warning });
      return answer;
    };
    return { door, warning };
  }
  const add = (door: DraftPublishDoor, deps = io(door)) =>
    addSinglePermission(client(door), deps, {
      ...AT, set: { ...SET, exists: false }, referenced: false, grant: { object: 'crm_account', ops: ['read'], scope: null },
    });

  it('adding one raises no toast for a finding with no sentence for the person, from either door', async () => {
    const { door, warning } = advisingDoor([ADVICE]);
    expect(await add(door)).toEqual({ kind: 'published' });
    expect(door.calls.filter(([d, type]) => type === 'permission' && (d === 'save' || d === 'publish'))).toHaveLength(2);
    expect(warning).not.toHaveBeenCalled();
  });

  it('removing one of several raises none either', async () => {
    const { door, warning } = advisingDoor([ADVICE]);
    door.seedLive('permission', SET.name, ORG, { name: SET.name, objects: { crm_account: { allowRead: true }, crm_lead: { allowRead: true } } });
    expect(await removeSinglePermission(client(door), io(door), { ...AT, set: SET, object: 'crm_lead' })).toEqual({ kind: 'published' });
    expect(warning).not.toHaveBeenCalled();
  });

  it('a finding with a sentence for the person is told once, alone, also when the position refuses the set', async () => {
    const landed = advisingDoor([ADVICE, FOR_THE_PERSON]);
    expect(await add(landed.door)).toEqual({ kind: 'published' });
    expect(landed.warning).toHaveBeenCalledTimes(1);
    expect(landed.warning.mock.calls[0][1]?.description).toBe(SENTENCE);

    const partial = advisingDoor([FOR_THE_PERSON]);
    const deps = io(partial.door);
    deps.submit = async () => ({ kind: 'refused', error: new Error('no') });
    expect((await add(partial.door, deps)).kind).toBe('reference-refused');
    expect(partial.warning).toHaveBeenCalledTimes(1);
  });

  it('the permission set editor\'s own save still tells it', async () => {
    const { door, warning } = advisingDoor([ADVICE]);
    await writeSetLive(client(door), { name: 'crm_sales', packageId: ORG, create: true, body: { name: 'crm_sales' } });
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning.mock.calls[0][1]?.description).toContain('[security-rollup-source-unreadable]');
  });
});
