// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47009] `POST /packages/:id/publish-drafts` with `items`: it publishes the
 * named drafts alone, together or not at all, and each entry's `draftVersion`
 * and `parentVersion` hold as they do on the per-item publish.
 *
 * What is real: the door, the protocol, ObjectQL, and a SqlDriver over on-disk
 * better-sqlite3. What is read back is what landed in SQLite.
 */

// Pays the lint root's first load at collection, never inside a clocked case.
import '../lint-root-preload.testkit.js';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject } from '@objectstack/metadata-core';
import { captureExpectedReadRefusals, type ExpectedReadRefusalCapture } from '../expected-read-refusal-noise.js';
import { HttpDispatcher } from '../http-dispatcher.js';

const PKG = 'com.notes.app';
/** The object the views bind to; the build probe reads it. */
const UNBOUND_PROBE_OBJECT = 'anything';

let dir: string;
let noise: ExpectedReadRefusalCapture;
let engine: ObjectQL;
let protocol: ObjectStackProtocolImplementation;
let dispatcher: HttpDispatcher;

beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-publish-items-'));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
    noise = captureExpectedReadRefusals([UNBOUND_PROBE_OBJECT]);
    noise.captureDriver(driver);
    await driver.initObjects(objects);
    engine = new ObjectQL();
    noise.captureEngine(engine);
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of objects) engine.registry.registerObject(o, '@objectstack/platform-objects');
    engine.registry.installPackage({ id: PKG, name: PKG, version: '1.0.0' } as any, 'authored');
    protocol = new ObjectStackProtocolImplementation(engine as any, undefined, undefined, 'package-author');
    const services: Record<string, unknown> = { protocol, objectql: engine };
    dispatcher = new HttpDispatcher({
        getService: (name: string) => (services[name] ? Promise.resolve(services[name]) : null),
        context: { getService: () => null, trigger: vi.fn() },
    } as any);
});

afterEach(async () => {
    await engine.destroy();
    rmSync(dir, { recursive: true, force: true });
    expect(noise.tablesSeen()).toEqual([]);
});

/** Saves a view as a draft or live; answers its version token. */
async function save(name: string, label: string, mode: 'draft' | 'publish' = 'draft'): Promise<string> {
    const { version } = await protocol.saveMetaItem({
        type: 'view', name, packageId: PKG, mode,
        item: {
            name, label, type: 'grid', object: UNBOUND_PROBE_OBJECT, viewKind: 'list',
            data: { provider: 'object', object: UNBOUND_PROBE_OBJECT }, columns: ['id'],
        },
    } as any) as { version: string };
    return version;
}

async function publish(body: unknown): Promise<{ status: number; data: any; error: any }> {
    const caller = { request: {}, executionContext: { userId: 'u_alice', systemPermissions: ['manage_metadata', 'studio.access'] } } as any;
    const { response } = await dispatcher.handlePackages(`/${PKG}/publish-drafts`, 'POST', body, {}, caller) as any;
    return { status: response.status, data: response.body?.data, error: response.body?.error };
}

/** `{ live, drafts }`: the stored label of each view, by name. */
async function stored(): Promise<{ live: Record<string, string>; drafts: Record<string, string> }> {
    const rows = (await engine.find('sys_metadata', { where: { type: 'view' } })) as any[];
    const of = (state: string) => Object.fromEntries(rows.filter((r) => r.state === state).map((r) => [r.name, JSON.parse(r.metadata).label]));
    return { live: of('active'), drafts: of('draft') };
}

const view = (name: string, pins: Record<string, unknown> = {}) => ({ type: 'view', name, ...pins });

describe('publish-drafts with `items`', () => {
    it('publishes the named drafts alone, as one commit that holds only them; the next plain publish takes the rest', async () => {
        await save('notes_open', 'Open');
        await save('notes_closed', 'Closed');
        await save('notes_theirs', 'Half done');

        const { status, data } = await publish({ message: 'two of three', items: [view('notes_open'), view('notes_closed')] });

        expect([status, data.outcome, data.published.map((p: any) => p.name).sort()]).toEqual([200, 'published', ['notes_closed', 'notes_open']]);
        expect(await stored()).toEqual({ live: { notes_open: 'Open', notes_closed: 'Closed' }, drafts: { notes_theirs: 'Half done' } });
        const [commit] = (await engine.find('sys_metadata_commit', { where: { id: data.commitId } })) as any[];
        expect(JSON.stringify(commit)).toContain('notes_closed');
        expect(JSON.stringify(commit)).not.toContain('notes_theirs');

        expect((await publish({})).data.published.map((p: any) => p.name)).toEqual(['notes_theirs']);
    });

    it('takes pins that hold, `null` for a name with nothing published', async () => {
        const live = await save('notes_open', 'Open', 'publish');
        const changed = await save('notes_open', 'Still open');
        const added = await save('notes_closed', 'Closed');

        const { data } = await publish({ items: [
            view('notes_open', { draftVersion: changed, parentVersion: live }),
            view('notes_closed', { draftVersion: added, parentVersion: null }),
        ] });

        expect(data.outcome).toBe('published');
        expect(await stored()).toEqual({ live: { notes_open: 'Still open', notes_closed: 'Closed' }, drafts: {} });
    });

    it.each([
        ['the draft changed since', async (pins: Record<string, unknown>) => { await save('notes_open', 'Edited by somebody else'); return pins; }],
        ['the published item changed since', async (pins: Record<string, unknown>) => {
            await save('notes_open', 'Saved by somebody else', 'publish');
            return pins;
        }],
        ['something is published under a name pinned as new', async (pins: Record<string, unknown>) => ({ ...pins, parentVersion: null })],
    ])('refuses the whole batch when %s, and nothing moves', async (_, arrange) => {
        const parentVersion = await save('notes_open', 'Open', 'publish');
        const draftVersion = await save('notes_open', 'Still open');
        await save('notes_closed', 'Closed');
        const pins = await arrange({ draftVersion, parentVersion });
        const before = await stored();

        const { status, data } = await publish({ items: [view('notes_closed'), view('notes_open', pins)] });

        expect([status, data.outcome, data.publishedCount]).toEqual([200, 'refused', 0]);
        expect(data.failed.map((f: any) => [f.name, f.code]).sort()).toEqual([['notes_closed', 'BATCH_ABORTED'], ['notes_open', 'METADATA_CONFLICT']]);
        expect(await stored()).toEqual(before);
    });

    it('refuses the whole batch when a named item holds no draft', async () => {
        await save('notes_open', 'Open');
        const { data } = await publish({ items: [view('notes_open'), view('notes_gone')] });
        expect(data).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0, failed: [{ type: 'view', name: 'notes_gone', code: 'NO_DRAFT' }] });
        expect(await stored()).toEqual({ live: {}, drafts: { notes_open: 'Open' } });
    });

    it.each([
        ['empty', [], 'items'],
        ['no list', 'notes_open', 'items'],
        ['null', null, 'items'],
        ['an entry with no name', [{ type: 'view' }], 'items.0.name'],
        ['an entry with another key', [view('notes_open', { force: true })], 'items.0'],
        ['a name twice, in two spellings of its type', [view('notes_open'), { type: 'views', name: 'notes_open' }], 'items.1'],
    ])('refuses a list that is %s with 400, and publishes nothing', async (_, items, path) => {
        await save('notes_open', 'Open');
        const { status, error } = await publish({ items });
        expect([status, error.code]).toEqual([400, 'VALIDATION_ERROR']);
        expect(error.message).toContain(`first at ${path}:`);
        expect(await stored()).toEqual({ live: {}, drafts: { notes_open: 'Open' } });
    });
});
