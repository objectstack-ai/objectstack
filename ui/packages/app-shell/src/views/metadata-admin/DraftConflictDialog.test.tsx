// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#11773 — the draft-save version guard, against a door double that
 * answers the way the `/meta` door of the published `@objectstack/*`
 * 18.0.0-next.0 server was MEASURED to answer (the readings are on the pull
 * request):
 *
 *  - a `?mode=draft` save returns `{ success, version, seq, state, message }`;
 *    `version` is the token, keyed (`hmac-sha256:…`);
 *  - the draft read (`GET …?state=draft&package=P`) serves `version`, the token
 *    of the draft at THAT address (`null` when that address holds none — a
 *    read naming no package of a package-bound draft serves `null`), and
 *    answers `404 NO_DRAFT` with no draft at all;
 *  - an `If-Match` that is not the current draft's token, or `If-None-Match: *`
 *    while a draft exists, is `409 { error, code: 'METADATA_CONFLICT',
 *    currentVersion }` (`currentVersion: null` with no draft row); the two
 *    headers together are `400`;
 *  - a destructive change is `409 { error, code: 'DESTRUCTIVE_CHANGE', issues }`
 *    unless `?force=true`, judged BEFORE the version.
 *
 * The client is the REAL `MetadataClient`, so the headers on the wire and the
 * parsed refusal are production's, not a hand-built error object.
 */

import { describe, it, expect, vi } from 'vitest';
import { MetadataClient } from '@object-ui/data-objectstack';
import {
  DraftVersionGuard,
  draftPinOf,
  publishedPinOf,
  loadDraftPinSchemas,
  isPublishConflictKeptEditing,
  isPublishDraftMoved,
  heldDraftVersionOf,
  isDraftVersionConflict,
  isDraftReadRefused,
  readDraftForSave,
  type DraftConflictChoice,
} from './DraftConflictDialog';
import { isDraftReadUnresolved, settleDraftRead } from './draftVersionGuard';

// #40029: the pin readers take the spec schemas they judge with as a parameter.
const pinSchemas = await loadDraftPinSchemas();
import { draftPublishDoor } from '../__tests__/draftPublishDoor-37440';

interface SentPut {
  type: string;
  name: string;
  draft: boolean;
  force: boolean;
  ifMatch: string | null;
  ifNoneMatch: string | null;
  body: Record<string, unknown>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const v = (seq: number) => `hmac-sha256:${seq.toString(16).padStart(64, '0')}`;

/** The measured draft door, over `fetch`. */
function measuredDoor(options: { conflictCarriesCurrentVersion?: boolean } = {}) {
  const carriesCurrent = options.conflictCarriesCurrentVersion ?? true;
  const rows = new Map<string, { body: Record<string, unknown>; version: string }>();
  const puts: SentPut[] = [];
  const reads: string[] = [];
  let seq = 0;
  const rowKey = (type: string, name: string, pkg: string | null, draft: boolean) =>
    `${draft ? 'draft' : 'active'}:${type}/${name}@${pkg ?? ''}`;
  const write = (key: string, body: Record<string, unknown>) => {
    seq += 1;
    const version = v(seq);
    rows.set(key, { body, version });
    return version;
  };
  const conflict = (type: string, name: string, head: string | null) =>
    json(409, {
      error: `${type}/${name} has been modified since you loaded it. Expected parent null but current is ${head}.`,
      code: 'METADATA_CONFLICT',
      ...(carriesCurrent ? { currentVersion: head } : {}),
    });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const [, , , , type = '', name = ''] = url.pathname.split('/').map(decodeURIComponent);
    const pkg = url.searchParams.get('package');
    if ((init?.method ?? 'GET') === 'GET') {
      reads.push(`${url.pathname}?${url.searchParams.toString()}`);
      if (type === '_drafts') {
        const drafts = [...rows.keys()].filter((k) => k.startsWith('draft:')).map((k) => {
          const [t, rest] = k.slice('draft:'.length).split('/');
          return { type: t, name: rest!.split('@')[0] };
        });
        return json(200, { drafts });
      }
      if (url.searchParams.get('state') !== 'draft') return json(404, { error: 'not modelled' });
      const own = rows.get(rowKey(type, name, pkg, true));
      // Content falls back to any package's draft; the version is the address's.
      const served = own ?? [...rows.entries()].find(([k]) => k.startsWith(`draft:${type}/${name}@`))?.[1];
      if (!served) return json(404, { error: `No pending draft exists for ${type}/${name}.`, code: 'NO_DRAFT' });
      return json(200, { type, name, item: served.body, version: own ? own.version : null });
    }
    if (init?.method !== 'PUT') return json(404, { error: 'not modelled' });
    const draft = url.searchParams.get('mode') === 'draft';
    const force = url.searchParams.get('force') === 'true';
    const headers = new Headers(init.headers);
    const ifMatch = headers.get('If-Match');
    const ifNoneMatch = headers.get('If-None-Match');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    puts.push({ type, name, draft, force, ifMatch, ifNoneMatch, body });
    if (ifMatch !== null && ifNoneMatch !== null) {
      return json(400, { error: { code: 'VALIDATION_ERROR', message: 'Send If-Match or If-None-Match, not both.' } });
    }
    if (body.dropsAField && !force) {
      return json(409, {
        error: `${type}/${name} would drop or transform existing data: Field 'subject' removed. — re-submit with ?force=true to proceed.`,
        code: 'DESTRUCTIVE_CHANGE',
        issues: [{ code: 'field_removed', field: 'subject', message: "Field 'subject' removed." }],
      });
    }
    const key = rowKey(type, name, pkg, draft);
    const head = rows.get(key)?.version ?? null;
    if (ifMatch !== null && (head === null || ifMatch.replace(/^"|"$/g, '') !== head)) return conflict(type, name, head);
    if (ifNoneMatch !== null && head !== null) return conflict(type, name, head);
    const version = write(key, body);
    return json(200, {
      success: true,
      version,
      seq,
      state: draft ? 'draft' : 'active',
      message: `Saved ${type} '${name}' [seq=${seq}]`,
    });
  }) as typeof fetch;
  return {
    client: new MetadataClient({ baseUrl: 'http://localhost:3000', fetch: fetchImpl }),
    puts,
    reads,
    /** Another editor's save of the same draft row, outside this guard. */
    savedElsewhere(type: string, name: string, pkg: string, body: Record<string, unknown>) {
      return write(rowKey(type, name, pkg, true), body);
    },
    draftBody(type: string, name: string, pkg: string) {
      return rows.get(rowKey(type, name, pkg, true))?.body;
    },
    /** A publish promotes the draft row and drops it (`currentVersion: null` after). */
    publishDraft(type: string, name: string, pkg: string) {
      const key = rowKey(type, name, pkg, true);
      const row = rows.get(key);
      if (row) write(rowKey(type, name, pkg, false), row.body);
      rows.delete(key);
    },
  };
}

function guardOver(door: ReturnType<typeof measuredDoor>, ...answers: DraftConflictChoice[]) {
  const queue = answers.length ? [...answers] : ['cancel' as const];
  const ask = vi.fn(async () => (queue.length > 1 ? queue.shift()! : queue[0]!));
  const reload = vi.fn();
  const guard = new DraftVersionGuard({
    client: () => door.client,
    ask,
    reload,
    notSaved: (c) => new Error(`not saved: ${c.type}/${c.name}`),
  });
  return { guard, ask, reload };
}

const PKG = 'com.acme.app';
const DRAFT = { mode: 'draft' as const, packageId: PKG };

/** One editor's load: the draft read at the save's address, recorded where the buffer is installed. */
async function load(door: ReturnType<typeof measuredDoor>, guard: DraftVersionGuard, name = 'acme_task') {
  const read = await readDraftForSave(door.client, 'object', name, PKG);
  guard.recordRead('object', name, PKG, read.pin);
  return read;
}

describe('DraftVersionGuard — the first save after a load is pinned to the read (objectui#11773)', () => {
  it('a load of an item with a pending draft pins the first save to the version the read served', async () => {
    const door = measuredDoor();
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'saved earlier' });
    const { guard, ask } = guardOver(door);
    await load(door, guard);
    expect(await guard.save('object', 'acme_task', { label: 'A' }, DRAFT)).toBe('saved');
    expect(door.puts.map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([[v(1), null]]);
    expect(ask).not.toHaveBeenCalled();
    // The draft read named the package the save writes.
    expect(door.reads.some((r) => r.includes('state=draft') && r.includes(`package=${PKG}`))).toBe(true);
  });

  it('a load with no pending draft pins the first save to "no draft row" (If-None-Match: *)', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    await load(door, guard);
    expect(await guard.save('object', 'acme_task', { label: 'A' }, DRAFT)).toBe('saved');
    await guard.save('object', 'acme_task', { label: 'B' }, DRAFT);
    expect(door.puts.map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([
      [null, '*'],
      [v(1), null],
    ]);
  });

  it('two editors who each load and save once: the second save is refused, and the first editor\'s field survives', async () => {
    const door = measuredDoor();
    const a = guardOver(door, 'cancel');
    const b = guardOver(door, 'cancel');
    await load(door, a.guard);
    await load(door, b.guard);
    expect(await a.guard.save('object', 'acme_task', { label: 'A', pluralLabel: 'Tasks (A2)' }, DRAFT)).toBe('saved');
    await expect(b.guard.save('object', 'acme_task', { label: 'A', description: 'B' }, DRAFT)).rejects.toThrow(
      'not saved: object/acme_task',
    );
    expect(b.ask).toHaveBeenCalledWith({ type: 'object', name: 'acme_task' });
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'A', pluralLabel: 'Tasks (A2)' });
  });

  it('the same race with both drafts pending at load: the second save is refused on the read\'s version', async () => {
    const door = measuredDoor();
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'base' });
    const a = guardOver(door, 'cancel');
    const b = guardOver(door, 'cancel');
    await load(door, a.guard);
    await load(door, b.guard);
    await a.guard.save('object', 'acme_task', { label: 'A' }, DRAFT);
    await expect(b.guard.save('object', 'acme_task', { label: 'B' }, DRAFT)).rejects.toThrow('not saved');
    expect(door.puts.map((p) => p.ifMatch)).toEqual([v(1), v(1)]);
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'A' });
  });

  it('a read that failed pins nothing: the save goes unpinned, as before', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    const down = new Error('network down');
    const failing = { getDraft: vi.fn(async () => Promise.reject(down)) };
    const read = await readDraftForSave(failing, 'object', 'acme_task', PKG);
    expect(read).toEqual({ answer: null, pin: null, failed: down });
    guard.recordRead('object', 'acme_task', PKG, read.pin);
    await guard.save('object', 'acme_task', { label: 'A' }, DRAFT);
    expect(door.puts.map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([[null, null]]);
  });

  it('a clean 404 is "no draft", never a failure; a failed read is unresolved unless the layers serve `draft` (objectstack#41277)', async () => {
    // The measured door answers `404 NO_DRAFT` with no draft at all: no failure, the first-write pin.
    const clean = await readDraftForSave(measuredDoor().client, 'object', 'acme_task', PKG);
    expect(clean).toEqual({ answer: null, pin: { ifNoneMatch: '*' } });
    expect(isDraftReadUnresolved(clean, {})).toBe(false);
    // A client that throws the 404 instead is no failure either.
    const thrown404 = await readDraftForSave(
      { getDraft: vi.fn(async () => Promise.reject(Object.assign(new Error('No pending draft'), { status: 404, code: 'NO_DRAFT' }))) },
      'object',
      'acme_task',
      PKG,
    );
    expect('failed' in thrown404).toBe(false);
    expect(isDraftReadUnresolved(thrown404, {})).toBe(false);
    const failed = await readDraftForSave(
      { getDraft: vi.fn(async () => Promise.reject(Object.assign(new Error('upstream'), { status: 502 }))) },
      'object',
      'acme_task',
      PKG,
    );
    expect('failed' in failed).toBe(true);
    // Layers without the key cannot say whether a draft is pending; null or a document can.
    expect(isDraftReadUnresolved(failed, { effective: {} })).toBe(true);
    expect(isDraftReadUnresolved(failed, null)).toBe(true);
    expect(isDraftReadUnresolved(failed, { effective: {}, draft: null })).toBe(false);
    expect(isDraftReadUnresolved(failed, { effective: {}, draft: { label: 'pending' } })).toBe(false);
  });

  it('a read refused 403 is no absence: it carries the refusal, pins nothing, and serves no answer (objectstack#29015)', async () => {
    const refusal = Object.assign(new Error("You do not have permission to open the 'acme_board' dashboard."), {
      status: 403,
      code: 'PERMISSION_DENIED',
    });
    const gated = { getDraft: vi.fn(async () => Promise.reject(refusal)) };
    const read = await readDraftForSave(gated, 'dashboard', 'acme_board', PKG);
    expect(read).toEqual({ answer: null, pin: null, refused: refusal });
    expect(isDraftReadRefused(read.refused)).toBe(true);
    // Any other failure says nothing about the row, and carries no refusal.
    const failing = { getDraft: vi.fn(async () => Promise.reject(new Error('network down'))) };
    expect('refused' in (await readDraftForSave(failing, 'dashboard', 'acme_board', PKG))).toBe(false);
    expect(isDraftReadRefused(Object.assign(new Error('boom'), { status: 500 }))).toBe(false);
    expect(isDraftReadRefused(null)).toBe(false);
  });

  it('a pin belongs to its address: a read recorded for another package pins nothing here', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    guard.recordRead('object', 'acme_task', 'com.acme.other', { ifNoneMatch: '*' });
    await guard.save('object', 'acme_task', { label: 'A' }, DRAFT);
    expect(door.puts[0]!.ifNoneMatch).toBeNull();
  });

  it('a pin the caller carried is replaced by the held one: the two headers never leave together', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    await load(door, guard);
    expect(await guard.save('object', 'acme_task', { label: 'A' }, { ...DRAFT, ifMatch: 'hmac-sha256:stray' })).toBe(
      'saved',
    );
    expect(door.puts.map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([[null, '*']]);
  });
});

describe('draftPinOf — what one draft read says (objectui#11773)', () => {
  it('reads the version through the spec\'s member: a token, a served null, no draft, a server without the member', () => {
    expect(draftPinOf(pinSchemas, { type: 'object', name: 'x', item: {}, version: v(7) })).toEqual({ ifMatch: v(7) });
    expect(draftPinOf(pinSchemas, { type: 'object', name: 'x', item: {}, version: null })).toEqual({ ifNoneMatch: '*' });
    expect(draftPinOf(pinSchemas, null)).toEqual({ ifNoneMatch: '*' });
    // A server from before the read served a version (17.x): nothing to pin.
    expect(draftPinOf(pinSchemas, { type: 'object', name: 'x', item: {} })).toBeNull();
    // Not a token by the spec's own schema: nothing to pin.
    expect(draftPinOf(pinSchemas, { type: 'object', name: 'x', item: {}, version: 7 })).toBeNull();
  });

  it('a read that names no package of a package-bound draft serves null — which is why loads read at the save\'s package', async () => {
    const door = measuredDoor();
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'draft in the package' });
    const packageless = await door.client.getDraft<{ version?: unknown }>('object', 'acme_task');
    expect(packageless?.version).toBeNull();
    const atSave = await readDraftForSave(door.client, 'object', 'acme_task', PKG);
    expect(atSave.pin).toEqual({ ifMatch: v(1) });
  });
});

describe('DraftVersionGuard — each draft save sends the version the last one received (objectui#11773)', () => {
  it('with nothing recorded, a first save sends no pin; every later save sends the previous receipt\'s version', async () => {
    const door = measuredDoor();
    const { guard, ask } = guardOver(door);
    expect(await guard.save('object', 'acme_task', { label: 'A' }, DRAFT)).toBe('saved');
    expect(await guard.save('object', 'acme_task', { label: 'B' }, DRAFT)).toBe('saved');
    expect(await guard.save('object', 'acme_task', { label: 'C' }, DRAFT)).toBe('saved');
    expect(door.puts.map((p) => p.ifMatch)).toEqual([null, v(1), v(2)]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('saves sent back to back go one at a time, so the second never conflicts with the first', async () => {
    const door = measuredDoor();
    const { guard, ask } = guardOver(door);
    await load(door, guard);
    await guard.save('object', 'acme_task', { label: 'A' }, DRAFT);
    // An autosave and an explicit save (a column reorder) fired together.
    const [a, b] = await Promise.all([
      guard.save('object', 'acme_task', { label: 'B' }, DRAFT),
      guard.save('object', 'acme_task', { label: 'C' }, DRAFT),
    ]);
    expect([a, b]).toEqual(['saved', 'saved']);
    expect(ask).not.toHaveBeenCalled();
    expect(door.puts[2]!.ifMatch).toBe(v(2));
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'C' });
  });

  it('forget(): a buffer installed with no draft read behind it holds no pin, so its next save is unpinned', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    await guard.save('object', 'acme_task', { label: 'A' }, DRAFT);
    guard.forget();
    await guard.save('object', 'acme_task', { label: 'B' }, DRAFT);
    expect(door.puts.map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it('a pin belongs to one item: a save of another item (or package) sends none, and each item keeps its own', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    await guard.save('object', 'acme_task', { label: 'A' }, DRAFT);
    await guard.save('object', 'acme_note', { label: 'N' }, DRAFT);
    await guard.save('object', 'acme_task', { label: 'B' }, { mode: 'draft', packageId: 'com.acme.other' });
    await guard.save('object', 'acme_task', { label: 'C' }, DRAFT);
    expect(door.puts.map((p) => p.ifMatch)).toEqual([null, null, null, v(1)]);
  });

  it('a non-draft save passes straight through, unpinned and unrecorded', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door);
    await guard.save('permission', 'sales', { a: 1 }, {});
    await guard.save('permission', 'sales', { a: 2 }, {});
    expect(door.puts.map((p) => [p.draft, p.ifMatch, p.ifNoneMatch])).toEqual([
      [false, null, null],
      [false, null, null],
    ]);
  });
});

describe('DraftVersionGuard — a draft saved elsewhere is not overwritten in silence (objectui#11773)', () => {
  it('the stale save is refused, nothing else is sent, and "reload" hands the buffer back to the caller', async () => {
    const door = measuredDoor();
    const { guard, ask, reload } = guardOver(door, 'reload');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'mine', description: 'theirs' });

    expect(await guard.save('object', 'acme_task', { label: 'mine, again' }, DRAFT)).toBe('reloaded');
    expect(ask).toHaveBeenCalledWith({ type: 'object', name: 'acme_task' });
    expect(reload).toHaveBeenCalledTimes(1);
    // Their field survives: the refused body was never written.
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'mine', description: 'theirs' });
    expect(door.puts).toHaveLength(2);

    // The caller's reload re-reads the draft: the next save is pinned to THEIR version.
    await load(door, guard);
    await guard.save('object', 'acme_task', { label: 'mine', description: 'theirs', icon: 'x' }, DRAFT);
    expect(door.puts[2]!.ifMatch).toBe(v(2));
  });

  it('a save queued behind the refused one carries the replaced buffer and is dropped on "reload"', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door, 'reload');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'theirs' });
    const [first, queued] = await Promise.all([
      guard.save('object', 'acme_task', { label: 'stale 1' }, DRAFT),
      guard.save('object', 'acme_task', { label: 'stale 2' }, DRAFT),
    ]);
    expect([first, queued]).toEqual(['reloaded', 'reloaded']);
    expect(door.puts).toHaveLength(2);
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'theirs' });
  });

  it('"overwrite" re-sends the same body pinned to the refusal\'s currentVersion, wins, and pins the next save to its receipt', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door, 'overwrite');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    const theirs = door.savedElsewhere('object', 'acme_task', PKG, { label: 'theirs' });

    expect(await guard.save('object', 'acme_task', { label: 'mine, kept' }, DRAFT)).toBe('saved');
    expect(door.puts.slice(1).map((p) => [p.ifMatch, p.body])).toEqual([
      [v(1), { label: 'mine, kept' }],
      [theirs, { label: 'mine, kept' }],
    ]);
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'mine, kept' });

    await guard.save('object', 'acme_task', { label: 'next' }, DRAFT);
    // seq 1 mine, seq 2 theirs, seq 3 the overwrite.
    expect(door.puts[3]!.ifMatch).toBe(v(3));
  });

  it('"overwrite" of a draft that a publish drained re-sends with If-None-Match: * (currentVersion null)', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door, 'overwrite');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.publishDraft('object', 'acme_task', PKG);

    expect(await guard.save('object', 'acme_task', { label: 'after publish' }, DRAFT)).toBe('saved');
    expect(door.puts.slice(1).map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([
      [v(1), null],
      [null, '*'],
    ]);
  });

  it('a save landing between the refusal and the confirmed overwrite is refused again and asked about, never overwritten', async () => {
    const door = measuredDoor();
    const { guard, ask } = guardOver(door, 'cancel');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'theirs' });
    // The third editor saves while the first one's dialog is open; the author
    // overwrites, is asked again about the third save, and keeps editing.
    ask.mockImplementationOnce(async () => {
      door.savedElsewhere('object', 'acme_task', PKG, { label: 'a third editor' });
      return 'overwrite';
    });

    await expect(guard.save('object', 'acme_task', { label: 'mine, kept' }, DRAFT)).rejects.toThrow('not saved');
    expect(ask).toHaveBeenCalledTimes(2);
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'a third editor' });
    expect(door.puts.slice(1).map((p) => p.ifMatch)).toEqual([v(1), v(2)]);
  });

  it('control: a refusal without currentVersion (a server before the field) overwrites unpinned, as it always did', async () => {
    const door = measuredDoor({ conflictCarriesCurrentVersion: false });
    const { guard } = guardOver(door, 'overwrite');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'theirs' });
    expect(await guard.save('object', 'acme_task', { label: 'mine, kept' }, DRAFT)).toBe('saved');
    expect(door.puts.slice(1).map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([
      [v(1), null],
      [null, null],
    ]);
  });

  it('"keep editing" sends nothing, rejects, and keeps the stale pin so the next save is refused again', async () => {
    const door = measuredDoor();
    const { guard, ask } = guardOver(door, 'cancel');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'theirs' });

    await expect(guard.save('object', 'acme_task', { label: 'stale' }, DRAFT)).rejects.toThrow(
      'not saved: object/acme_task',
    );
    await expect(guard.save('object', 'acme_task', { label: 'still stale' }, DRAFT)).rejects.toThrow(
      'not saved: object/acme_task',
    );
    expect(ask).toHaveBeenCalledTimes(2);
    expect(door.puts.slice(1).every((p) => p.ifMatch === v(1))).toBe(true);
    expect(door.draftBody('object', 'acme_task', PKG)).toEqual({ label: 'theirs' });
  });

  it('once a publish dropped the draft, a held version is refused — and the publish\'s re-read pins "no draft row" instead', async () => {
    const door = measuredDoor();
    const { guard, ask } = guardOver(door, 'cancel');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.publishDraft('object', 'acme_task', PKG);

    await expect(guard.save('object', 'acme_task', { label: 'after publish' }, DRAFT)).rejects.toThrow('not saved');
    expect(ask).toHaveBeenCalledTimes(1);
    // What every editor does when the publish reload installs the buffer.
    await load(door, guard);
    expect(await guard.save('object', 'acme_task', { label: 'after publish' }, DRAFT)).toBe('saved');
    expect(door.puts.map((p) => [p.ifMatch, p.ifNoneMatch])).toEqual([
      [null, null],
      [v(1), null],
      [null, '*'],
    ]);
  });
});

describe('DraftVersionGuard — the door\'s two 409s stay apart (objectui#11773)', () => {
  it('DESTRUCTIVE_CHANGE passes through untouched, and the forced retry carries the same pin', async () => {
    const door = measuredDoor();
    const { guard, ask } = guardOver(door, 'overwrite');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);

    const refusal = await guard
      .save('object', 'acme_task', { label: 'mine', dropsAField: true }, DRAFT)
      .catch((e: unknown) => e);
    expect(refusal).toMatchObject({ status: 409, code: 'DESTRUCTIVE_CHANGE' });
    expect(isDraftVersionConflict(refusal)).toBe(false);
    expect(ask).not.toHaveBeenCalled();

    // The caller's own confirmation flow re-sends with `force`.
    expect(await guard.save('object', 'acme_task', { label: 'mine', dropsAField: true }, { ...DRAFT, force: true })).toBe(
      'saved',
    );
    expect(door.puts.slice(1).map((p) => [p.force, p.ifMatch])).toEqual([
      [false, v(1)],
      [true, v(1)],
    ]);
  });

  it('isDraftVersionConflict reads the code on the parsed refusal, never the prose', async () => {
    const door = measuredDoor();
    const { guard } = guardOver(door, 'cancel');
    await guard.save('object', 'acme_task', { label: 'mine' }, DRAFT);
    door.savedElsewhere('object', 'acme_task', PKG, { label: 'theirs' });
    const raw = await door.client
      .save('object', 'acme_task', { label: 'x' }, { ...DRAFT, ifMatch: 'hmac-sha256:stale' })
      .catch((e: unknown) => e);
    expect(raw).toMatchObject({ status: 409, code: 'METADATA_CONFLICT' });
    expect(isDraftVersionConflict(raw)).toBe(true);
    expect(isDraftVersionConflict(Object.assign(new Error('has been modified since you loaded it'), { status: 409 }))).toBe(
      false,
    );
  });
});

describe('DraftVersionGuard — the Save\'s publish is pinned to the published row (objectstack#36601)', () => {
  /** A publish door over one live row: `If-Match` / `If-None-Match: *` judged on it, the refusal parsed by the real client. */
  function publishDoor(live: string | null) {
    const state = { live, sent: [] as Array<[string | null, string | null]>, events: [] as string[] };
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const ifMatch = headers.get('If-Match');
      const ifNoneMatch = headers.get('If-None-Match');
      state.sent.push([ifMatch, ifNoneMatch]);
      state.events.push('publish');
      if ((ifMatch !== null && ifMatch !== state.live) || (ifNoneMatch !== null && state.live !== null)) {
        return json(409, {
          error: `object/acme_task published row advanced while you held the draft. The version token sent is not the current version (current is ${state.live}).`,
          code: 'METADATA_CONFLICT',
          currentVersion: state.live,
        });
      }
      state.live = v(100 + state.sent.length);
      return json(200, { success: true, version: state.live, seq: 1 });
    }) as typeof fetch;
    return { state, client: new MetadataClient({ baseUrl: 'http://localhost:3000', fetch: fetchImpl }) };
  }

  function guardWith(...answers: DraftConflictChoice[]) {
    const queue = [...answers];
    const ask = vi.fn(async () => queue.shift() ?? 'cancel');
    const reload = vi.fn();
    const guard = new DraftVersionGuard({
      client: () => measuredDoor().client,
      ask,
      reload,
      notSaved: (c) => new Error(`not saved: ${c.type}/${c.name}`),
    });
    return { guard, ask, reload };
  }

  it('publishedPinOf reads `overlayVersion` through the spec\'s member: a token, a served null, a server without it', () => {
    expect(publishedPinOf(pinSchemas, { overlayVersion: v(7) })).toEqual({ ifMatch: v(7) });
    expect(publishedPinOf(pinSchemas, { overlayVersion: null })).toEqual({ ifNoneMatch: '*' });
    expect(publishedPinOf(pinSchemas, { overlay: {} })).toBeNull();
    expect(publishedPinOf(pinSchemas, null)).toBeNull();
    expect(publishedPinOf(pinSchemas, { overlayVersion: 42 })).toBeNull();
  });

  it('sends the recorded pin, and holds the receipt\'s version for the next publish', async () => {
    const door = publishDoor(v(1));
    const { guard, ask } = guardWith();
    guard.recordPublished('object', 'acme_task', PKG, { ifMatch: v(1) });
    expect(await guard.publish(door.client, 'object', 'acme_task', { packageId: PKG })).toBe('published');
    expect(await guard.publish(door.client, 'object', 'acme_task', { packageId: PKG })).toBe('published');
    expect(door.state.sent).toEqual([
      [v(1), null],
      [v(101), null],
    ]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('a stale pin asks once, worded for the published layer; "reload" runs beforeReload before the caller\'s reload', async () => {
    const door = publishDoor(v(2));
    const { guard, ask, reload } = guardWith('reload');
    guard.recordPublished('object', 'acme_task', PKG, { ifMatch: v(1) });
    reload.mockImplementation(() => door.state.events.push('reload'));
    const beforeReload = vi.fn(async () => {
      door.state.events.push('discard');
    });
    expect(await guard.publish(door.client, 'object', 'acme_task', { packageId: PKG }, beforeReload)).toBe('reloaded');
    expect(ask).toHaveBeenCalledWith({ type: 'object', name: 'acme_task', layer: 'published' });
    expect(door.state.events).toEqual(['publish', 'discard', 'reload']);
    expect(door.state.live).toBe(v(2));
    // The reload drops every pin: the re-read records the next one.
    expect(guard.publishedFor('object', 'acme_task', PKG)).toBeNull();
  });

  it('"overwrite" re-sends pinned to the refusal\'s currentVersion; "keep editing" rejects and sends nothing more', async () => {
    const won = publishDoor(v(2));
    const a = guardWith('overwrite');
    a.guard.recordPublished('object', 'acme_task', PKG, { ifMatch: v(1) });
    expect(await a.guard.publish(won.client, 'object', 'acme_task', { packageId: PKG })).toBe('published');
    expect(won.state.sent).toEqual([
      [v(1), null],
      [v(2), null],
    ]);

    const kept = publishDoor(v(2));
    const b = guardWith('cancel');
    b.guard.recordPublished('object', 'acme_task', PKG, { ifMatch: v(1) });
    const keptEditing = await b.guard.publish(kept.client, 'object', 'acme_task', { packageId: PKG }).catch((e: unknown) => e);
    expect(String((keptEditing as Error).message)).toMatch(/not saved/);
    // Told apart from a refused publish, so the Save reads it as "not saved".
    expect(isPublishConflictKeptEditing(keptEditing)).toBe(true);
    expect(isPublishConflictKeptEditing(new Error('not saved'))).toBe(false);
    expect(kept.state.sent).toHaveLength(1);
    expect(kept.state.live).toBe(v(2));
  });

  it('a served null pins If-None-Match: *; with nothing recorded the publish is unpinned, as before', async () => {
    const first = publishDoor(v(3));
    const { guard } = guardWith('cancel');
    guard.recordPublished('object', 'acme_task', PKG, { ifNoneMatch: '*' });
    await expect(guard.publish(first.client, 'object', 'acme_task', { packageId: PKG })).rejects.toThrow(/not saved/);
    expect(first.state.sent).toEqual([[null, '*']]);

    const unpinned = publishDoor(v(3));
    const other = guardWith();
    expect(await other.guard.publish(unpinned.client, 'object', 'acme_task', { packageId: PKG })).toBe('published');
    expect(unpinned.state.sent).toEqual([[null, null]]);
  });
});

describe('DraftVersionGuard — a reload that keeps a pending draft keeps the publish pinned until the author re-confirms (objectstack#36726)', () => {
  const NAME = 'acme_task';

  /** A publish door over one live row, the refusal parsed by the real client. */
  function liveDoor(live: string) {
    const state = { live, sent: [] as Array<string | null> };
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const ifMatch = new Headers(init?.headers).get('If-Match');
      state.sent.push(ifMatch);
      if (ifMatch !== null && ifMatch !== state.live) {
        return json(409, { error: 'The published row moved.', code: 'METADATA_CONFLICT', currentVersion: state.live });
      }
      state.live = v(200 + state.sent.length);
      return json(200, { success: true, version: state.live, seq: 1 });
    }) as typeof fetch;
    return { state, client: new MetadataClient({ baseUrl: 'http://localhost:3000', fetch: fetchImpl }) };
  }

  function guardAnswering(...answers: DraftConflictChoice[]) {
    const queue = [...answers];
    const ask = vi.fn(async () => queue.shift() ?? 'cancel');
    const guard = new DraftVersionGuard({
      client: () => measuredDoor().client,
      ask,
      reload: vi.fn(),
      notSaved: (c) => new Error(`not saved: ${c.type}/${c.name}`),
    });
    return { guard, ask };
  }

  /** The conflict, answered "reload", then the reload's load: its draft read and its fresh `/layers` read. */
  async function reloadOverPendingDraft(
    left: 'kept' | 'discarded',
    order: 'read-first' | 'layers-first' = 'read-first',
    ...later: DraftConflictChoice[]
  ) {
    const door = liveDoor(v(2));
    const { guard, ask } = guardAnswering('reload', ...later);
    guard.recordPublished('object', NAME, PKG, { ifMatch: v(1) });
    expect(await guard.publish(door.client, 'object', NAME, { packageId: PKG }, async () => left)).toBe('reloaded');
    const draftPin = left === 'kept' ? { ifMatch: v(9) } : ({ ifNoneMatch: '*' } as const);
    if (order === 'read-first') guard.recordRead('object', NAME, PKG, draftPin);
    guard.recordPublished('object', NAME, PKG, { ifMatch: v(2) });
    if (order === 'layers-first') guard.recordRead('object', NAME, PKG, draftPin);
    return { door, guard, ask };
  }

  it('kept: the fresh read does not replace the pin the conflict was raised on, and the next publish is asked again', async () => {
    const { door, guard, ask } = await reloadOverPendingDraft('kept');
    expect(guard.publishedFor('object', NAME, PKG)).toEqual({ ifMatch: v(1) });
    await expect(guard.publish(door.client, 'object', NAME, { packageId: PKG })).rejects.toThrow(/not saved/);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(door.state.sent).toEqual([v(1), v(1)]);
    expect(door.state.live).toBe(v(2));
  });

  it('discarded: the reload re-read the live row, and is pinned to it at once', async () => {
    const { door, guard } = await reloadOverPendingDraft('discarded');
    expect(guard.publishedFor('object', NAME, PKG)).toEqual({ ifMatch: v(2) });
    expect(await guard.publish(door.client, 'object', NAME, { packageId: PKG })).toBe('published');
    expect(door.state.sent).toEqual([v(1), v(2)]);
  });

  it('kept, then the author overwrites: re-sent pinned to the refusal\'s currentVersion, and the receipt pins the next', async () => {
    const { door, guard } = await reloadOverPendingDraft('kept', 'read-first', 'overwrite');
    expect(await guard.publish(door.client, 'object', NAME, { packageId: PKG })).toBe('published');
    expect(door.state.sent).toEqual([v(1), v(1), v(2)]);
    expect(guard.publishedFor('object', NAME, PKG)).toEqual({ ifMatch: door.state.live });
  });

  it('a load that reads no pending draft ends it: the fresh pin is taken, whichever read is recorded first', async () => {
    for (const order of ['read-first', 'layers-first'] as const) {
      const { guard } = await reloadOverPendingDraft('kept', order);
      expect(guard.publishedFor('object', NAME, PKG)).toEqual({ ifMatch: v(1) });
      guard.recordRead('object', NAME, PKG, { ifNoneMatch: '*' });
      // Recorded before the release: taken now. Recorded after: taken as usual.
      guard.recordPublished('object', NAME, PKG, { ifMatch: v(2) });
      expect(guard.publishedFor('object', NAME, PKG)).toEqual({ ifMatch: v(2) });
    }
  });

  it('`forget` ends it too, and the pin it held for another item survives a reload of this one', async () => {
    const { guard } = await reloadOverPendingDraft('kept', 'read-first', 'reload');
    const other = liveDoor(v(5));
    guard.recordPublished('object', 'acme_other', PKG, { ifMatch: v(4) });
    expect(await guard.publish(other.client, 'object', 'acme_other', { packageId: PKG }, async () => 'discarded')).toBe('reloaded');
    expect(guard.publishedFor('object', NAME, PKG)).toEqual({ ifMatch: v(1) });
    guard.forget();
    expect(guard.publishedFor('object', NAME, PKG)).toBeNull();
  });
});

describe("DraftVersionGuard — the Save's publish is pinned to the draft it wrote (objectstack#37440, rule 10)", () => {
  const PIN_PKG = 'com.acme.crm';
  /** One buffer loaded over a live row, then its Save's guarded draft write. */
  async function savedBuffer(...answers: DraftConflictChoice[]) {
    const door = draftPublishDoor();
    const live = door.seedLive('object', 'acme_task', PIN_PKG, { label: 'live' });
    const queue = [...answers];
    const ask = vi.fn(async () => queue.shift() ?? 'cancel');
    const guard = new DraftVersionGuard({
      client: () => door.client as never,
      ask,
      reload: vi.fn(),
      notSaved: (c) => new Error(`not saved: ${c.type}/${c.name}`),
    });
    guard.recordRead('object', 'acme_task', PIN_PKG, { ifNoneMatch: '*' });
    guard.recordPublished('object', 'acme_task', PIN_PKG, { ifMatch: live });
    expect(await guard.save('object', 'acme_task', { label: 'mine' }, { mode: 'draft', packageId: PIN_PKG })).toBe('saved');
    // The Save's own receipt, read right after its save, never a re-read.
    const draftVersion = heldDraftVersionOf(guard)('object', 'acme_task', PIN_PKG);
    expect(draftVersion).toEqual(expect.any(String));
    const publish = () => guard.publish(door.client as never, 'object', 'acme_task', { packageId: PIN_PKG, draftVersion });
    return { door, guard, ask, publish, draftVersion };
  }

  it("PIN: another writer's draft write before the publish is refused, nothing is asked, and the refusal is marked the draft's", async () => {
    const { door, ask, publish } = await savedBuffer();
    door.interleave('object', 'acme_task', PIN_PKG, { label: 'theirs' });
    const err = await publish().catch((e: unknown) => e);
    expect(isDraftVersionConflict(err)).toBe(true);
    expect(isPublishDraftMoved(err)).toBe(true);
    // Not a live change: the published-row dialog is not opened for it.
    expect(ask).not.toHaveBeenCalled();
    expect(door.liveOf('object', 'acme_task', PIN_PKG)).toEqual({ label: 'live' });
    expect(door.draftOf('object', 'acme_task', PIN_PKG)).toEqual({ label: 'theirs' });
  });

  it('the published row moved and the draft did not: still asked as a live change (rule 8), never marked the draft\'s', async () => {
    const { door, ask, publish } = await savedBuffer('cancel');
    door.seedLive('object', 'acme_task', PIN_PKG, { label: 'published since' });
    const err = await publish().catch((e: unknown) => e);
    expect(ask).toHaveBeenCalledWith({ type: 'object', name: 'acme_task', layer: 'published' });
    expect(isPublishDraftMoved(err)).toBe(false);
    expect(isPublishConflictKeptEditing(err)).toBe(true);
    expect(door.draftOf('object', 'acme_task', PIN_PKG)).toEqual({ label: 'mine' });
  });

  it("an overwrite after a live change keeps the draft pin: the buffer's own draft goes live over the moved row", async () => {
    const { door, publish, draftVersion } = await savedBuffer('overwrite');
    door.seedLive('object', 'acme_task', PIN_PKG, { label: 'published since' });
    expect(await publish()).toBe('published');
    expect(door.liveOf('object', 'acme_task', PIN_PKG)).toEqual({ label: 'mine' });
    const sent = door.calls.filter(([c]) => c === 'publish').map(([, , , o]) => o.draftVersion);
    expect(sent).toEqual([draftVersion, draftVersion]);
  });

  it('CONTROL: with no write in between, the same pinned publish takes the buffer live', async () => {
    const { door, ask, publish } = await savedBuffer();
    expect(await publish()).toBe('published');
    expect(ask).not.toHaveBeenCalled();
    expect(door.liveOf('object', 'acme_task', PIN_PKG)).toEqual({ label: 'mine' });
    expect(door.draftOf('object', 'acme_task', PIN_PKG)).toBeUndefined();
  });
});

describe('settleDraftRead — a failed draft read stands for "no draft" only where the layers at its address say so (objectstack#41348)', () => {
  const failing = { getDraft: vi.fn(async () => Promise.reject(Object.assign(new Error('upstream'), { status: 502 }))) };

  it('a read that did not fail is answered as it is', async () => {
    const clean = await readDraftForSave(measuredDoor().client, 'object', 'acme_task', PKG);
    expect(settleDraftRead(clean, null, false)).toBe(clean);
  });

  it('a failed read beside `draft: null` at the same address is "no draft", pinned to the first write', async () => {
    const failed = await readDraftForSave(failing, 'object', 'acme_task', PKG);
    expect(settleDraftRead(failed, { effective: {}, draft: null }, true)).toEqual({ answer: null, pin: { ifNoneMatch: '*' } });
  });

  it('every other failed read is unresolved: a pending draft served without its version, layers at another address, no `draft` key', async () => {
    const failed = await readDraftForSave(failing, 'object', 'acme_task', PKG);
    expect(settleDraftRead(failed, { effective: {}, draft: { label: 'pending' } }, true)).toBeNull();
    expect(settleDraftRead(failed, { effective: {}, draft: null }, false)).toBeNull();
    expect(settleDraftRead(failed, { effective: {} }, true)).toBeNull();
    expect(settleDraftRead(failed, null, true)).toBeNull();
  });
});
