// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0171 D6] A server leaves out of its lists what the caller may not see,
 * as it leaves out what is gone. A sync that took the one for the other would
 * delete the file, so what is pinned here is that only a deleted item reads as
 * deleted, and that everything else stops the command.
 */
import { describe, expect, it } from 'vitest';
import { SyncServer } from './server.js';
import { readServed, type SyncSession, type SyncStop } from './session.js';
import { ID, folderWith, storedFrom } from './sync-46467.fixture.js';

interface Served {
  /** The items the server holds. */
  folder?: ReturnType<typeof folderWith>;
  /** The items its lists leave out. */
  unlisted?: string[];
  capabilities?: string[] | null;
  writable?: boolean;
  export?: Record<string, unknown>;
}

/** What a sync of the fixture's folder reads from such a server. */
async function read({ folder = folderWith(), unlisted = [], capabilities = ['manage_metadata'], writable = true, export: content = {} }: Served) {
  const items = storedFrom(folder);
  const answer = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (url: string) => {
    const path = new URL(url).pathname.replace('/api/v1', '');
    if (path === '/auth/me/permissions') return capabilities ? answer(200, { systemPermissions: capabilities }) : answer(404, {});
    if (path.endsWith('/export')) return answer(200, { success: true, data: content });
    if (path === '/meta/_drafts') return answer(200, { drafts: [] });
    const [, , type, name, layers] = path.split('/');
    if (layers !== 'layers') {
      return answer(200, { items: [...items.values()].filter((i) => i.type === type && !unlisted.includes(`${i.type}/${i.name}`)).map((i) => ({ name: i.name, _packageId: ID })) });
    }
    const item = items.get(`${type}/${decodeURIComponent(name!)}`)!;
    return answer(200, { overlay: item.body, overlayVersion: item.version });
  }) as typeof fetch;
  const session = { id: ID, server: new SyncServer('http://localhost', 'key', fetchImpl) } as unknown as SyncSession;
  return readServed(session, { manifest: { id: ID, namespace: 'leave' }, writable });
}

const stop = async (served: Served): Promise<string> =>
  read(served).then(() => 'read', (e: SyncStop) => [e.message, ...e.details].join('\n'));

describe('readServed', () => {
  it('reads every item as it was saved', async () => {
    const { items, hidden } = await read({});
    expect(Object.fromEntries([...items].map(([k, i]) => [k, i.body]))).toEqual(Object.fromEntries([...storedFrom(folderWith())].map(([k, i]) => [k, i.body])));
    expect(hidden).toEqual([]);
  });

  it('takes an item the server does not have as deleted', async () => {
    const without = folderWith({ 'apps/index.ts': '', 'apps/leave_app.app.ts': null });
    const { items } = await read({ folder: without });
    expect([...items.keys()].filter((key) => key.startsWith('app/'))).toEqual([]);
  });

  it('stops when the export says that something is not shown to the caller', async () => {
    const said = await stop({ unlisted: ['app/leave_app'], export: { apps: [], leftOut: [{ type: 'app', count: 1, reason: 'not_readable' }] } });
    expect(said).toContain('1 app');
    expect(said).toContain('requiredPermissions');
  });

  it('stops on an app that is in the export and in no list: the server lacks the service it needs', async () => {
    const said = await stop({ unlisted: ['app/leave_app'], export: { apps: [{ name: 'leave_app', requiresService: 'analytics' }] } });
    expect(said).toContain("app 'leave_app', which needs the service 'analytics'");
  });

  it('stops for a caller who may not change metadata: menus are served to them without what they may not open', async () => {
    expect(await stop({ capabilities: ['setup.access'] })).toContain('manage_metadata');
    expect(await stop({ capabilities: null })).toBe('read');
  });

  it('stops on a read-only package, and on one that holds more than the synced types', async () => {
    expect(await stop({ writable: false })).toContain('read-only');
    expect(await stop({ export: { flows: [{}, {}], leftOut: [{ type: 'hook', count: 1 }, { type: 'syncable' }] } })).toContain('2 flows, 1 hook');
  });
});
