// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38982] `get_metadata_item` without `state` answers the `version` a
 * following `save_metadata_draft` takes as `ifMatch`. The protocol's
 * `previewDrafts` read, which serves a pending draft in place of the published
 * item, answers no `version` (no single lifecycle's token describes it), so an
 * agent that read an item that way and then saved it guessed `ifMatch` and was
 * refused. The door now answers the token of the lifecycle it served: the
 * draft's when the answer says `draft: true`, the published item's otherwise.
 *
 * Every case runs the real metadata protocol over a SQLite file: each token is
 * one a read answered, and each save is the protocol's own judgement of it.
 * No token is built by hand.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject,
  SysMetadataHistoryObject,
  SysMetadataAuditObject,
  SysMetadataCommitObject,
} from '@objectstack/metadata-core';
import {
  createOpenAuthoringRegistry,
  type OpenAuthoringProtocol,
  type OpenAuthoringReadGateSources,
  type OpenAuthoringWriter,
} from './mcp-authoring.js';

const CONTEXT = { door: 'mcp' as const, principal: { userId: 'u1' }, environmentId: 'env_1' };
const PKG = 'com.example.crm_studio';
const FLOW = 'crm_opportunity_followup';

const AUTHOR_READ_GATE: OpenAuthoringReadGateSources = (protocol) => ({
  resolveCaller: async () => ({ userId: 'u1', systemPermissions: ['manage_metadata'], mayWriteItem: true }),
  resolveSecurityService: async () => undefined,
  listMetaItems: (type) => protocol.getMetaItems?.({ type }),
  serviceProbe: () => null,
  navPruneLogged: new Set<string>(),
});

const WRITER: OpenAuthoringWriter = {
  userTextLocales: ['en-US'],
  writeVerdict: async () => ({ allowed: true }),
  itemSaveRefusal: async () => undefined,
};

/** A record-triggered flow on the opportunity, labelled so each save differs. */
const flow = (label: string) => ({
  name: FLOW,
  label,
  type: 'record_change',
  nodes: [
    { id: 'start', type: 'start', label: 'Start', config: { objectName: 'crm_opportunity', triggerType: 'record-after-create' } },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [{ id: 'e1', source: 'start', target: 'end' }],
});

let cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.reverse()) c();
  cleanup = [];
});

async function realProtocol(): Promise<OpenAuthoringProtocol> {
  const dir = mkdtempSync(join(tmpdir(), 'os-38982-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  const platform = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
  await driver.initObjects(platform);
  const engine = new ObjectQL();
  engine.registerDriver(driver as any, true);
  await engine.init();
  for (const o of platform) engine.registry.registerObject(o, '@objectstack/platform-objects');
  engine.registry.registerObject({
    name: 'crm_opportunity',
    label: 'Opportunity',
    sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' } },
  } as any, 'com.example.crm');
  engine.registry.installPackage({ id: 'com.example.crm', name: 'CRM', version: '1.0.0', type: 'app', scope: 'project' } as any, 'code' as never);
  engine.registry.installPackage({ id: PKG, name: 'CRM Studio', version: '1.0.0', type: 'app' } as any, 'authored');
  cleanup.push(() => { void engine.destroy(); });
  return new ObjectStackProtocolImplementation(engine as any) as unknown as OpenAuthoringProtocol;
}

function door(protocol: OpenAuthoringProtocol) {
  const registry = createOpenAuthoringRegistry({
    admitted: true,
    userId: 'u1',
    getProtocol: async () => protocol,
    readGate: AUTHOR_READ_GATE,
    writer: WRITER,
    logger: { warn: () => {} },
  });
  return async (toolName: string, input: Record<string, unknown>) => {
    const result = await registry.execute({ toolCallId: `t-${toolName}`, toolName, input }, CONTEXT);
    return { isError: result.isError === true, body: JSON.parse(result.output.value) };
  };
}

/** The item published at `PKG`, with no pending draft. */
async function published(protocol: OpenAuthoringProtocol, label = 'Published') {
  await protocol.saveMetaItem!({ type: 'flow', name: FLOW, item: flow(label), packageId: PKG, mode: 'publish', actor: 'u1' } as any);
}

const save = (call: ReturnType<typeof door>, label: string, ifMatch: unknown) =>
  call('save_metadata_draft', { type: 'flow', name: FLOW, item: flow(label), package: PKG, ifMatch });

describe('[#38982] get_metadata_item without state answers the version a following save takes', () => {
  it('no pending draft: it answers the published item\'s version, the one a state: active read answers, and a save pinned to it is written', async () => {
    const protocol = await realProtocol();
    await published(protocol);
    const call = door(protocol);

    const read = await call('get_metadata_item', { type: 'flow', name: FLOW });
    expect(read.isError, JSON.stringify(read.body)).toBe(false);
    expect(read.body.draft).toBe(false);
    expect(typeof read.body.version).toBe('string');
    const active = await call('get_metadata_item', { type: 'flow', name: FLOW, state: 'active' });
    expect(read.body.version).toBe(active.body.version);
    // The answer's key order is unchanged: the version rides ahead of the item.
    expect(Object.keys(read.body)).toEqual(['type', 'name', 'draft', 'version', 'item']);

    const saved = await save(call, 'First edit', read.body.version);
    expect(saved.isError, JSON.stringify(saved.body)).toBe(false);
    expect(saved.body.saved).toMatchObject({ state: 'draft', version: expect.any(String) });
  });

  it('a pending draft: it answers the draft\'s version, the one a state: draft read answers, and a save pinned to it is written', async () => {
    const protocol = await realProtocol();
    await published(protocol);
    const call = door(protocol);
    const activeVersion = (await call('get_metadata_item', { type: 'flow', name: FLOW })).body.version;
    expect((await save(call, 'First edit', activeVersion)).isError).toBe(false);

    const read = await call('get_metadata_item', { type: 'flow', name: FLOW });
    expect(read.isError, JSON.stringify(read.body)).toBe(false);
    expect(read.body.draft).toBe(true);
    expect(read.body.item.label).toBe('First edit');
    const pending = await call('get_metadata_item', { type: 'flow', name: FLOW, state: 'draft' });
    expect(read.body.version).toBe(pending.body.version);
    expect(read.body.version).not.toBe(activeVersion);

    // The control: the published item's version is not the token this save
    // takes once a draft is pending (the card's 409).
    const stale = await save(call, 'Second edit', activeVersion);
    expect(stale.isError).toBe(true);
    expect(stale.body.error).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });

    const saved = await save(call, 'Second edit', read.body.version);
    expect(saved.isError, JSON.stringify(saved.body)).toBe(false);
    expect((await call('get_metadata_item', { type: 'flow', name: FLOW, state: 'draft' })).body.item.label).toBe('Second edit');
  });

  it('an item that was never published: the first draft\'s version, and a save pinned to it is written', async () => {
    const protocol = await realProtocol();
    const call = door(protocol);
    expect((await call('save_metadata_draft', { type: 'flow', name: FLOW, item: flow('Draft only'), package: PKG })).isError).toBe(false);

    const read = await call('get_metadata_item', { type: 'flow', name: FLOW });
    expect(read.body.draft).toBe(true);
    expect(typeof read.body.version).toBe('string');
    const saved = await save(call, 'Draft edited', read.body.version);
    expect(saved.isError, JSON.stringify(saved.body)).toBe(false);
  });
});

describe('[#38982] a change while the item is read never answers a token newer than what was served', () => {
  /**
   * The real protocol, with `change` run once on the served read
   * (`previewDrafts`), before it reads: a writer that lands between the
   * door's token reads and the served read.
   */
  function racing(protocol: OpenAuthoringProtocol, change: () => Promise<unknown>): OpenAuthoringProtocol {
    let fired = false;
    return new Proxy(protocol, {
      get(target, key, receiver) {
        const value = Reflect.get(target, key, receiver);
        if (key !== 'getMetaItem' || typeof value !== 'function') return typeof value === 'function' ? value.bind(target) : value;
        return async (request: { previewDrafts?: boolean }) => {
          if (request.previewDrafts && !fired) {
            fired = true;
            await change();
          }
          return value.call(target, request);
        };
      },
    });
  }

  it('the draft saved again in between: the token answered is the older draft\'s, and a save pinned to it is refused, never written over the newer draft', async () => {
    const protocol = await realProtocol();
    await published(protocol);
    const direct = door(protocol);
    const activeVersion = (await direct('get_metadata_item', { type: 'flow', name: FLOW })).body.version;
    expect((await save(direct, 'First edit', activeVersion)).isError).toBe(false);
    const firstDraftVersion = (await direct('get_metadata_item', { type: 'flow', name: FLOW, state: 'draft' })).body.version;

    const call = door(racing(protocol, async () => {
      expect((await save(direct, 'Someone else', firstDraftVersion)).isError).toBe(false);
    }));
    const read = await call('get_metadata_item', { type: 'flow', name: FLOW });
    expect(read.body.draft).toBe(true);
    expect(read.body.item.label).toBe('Someone else');
    expect(read.body.version).toBe(firstDraftVersion);

    const refused = await save(direct, 'Mine', read.body.version);
    expect(refused.body.error).toMatchObject({ code: 'METADATA_CONFLICT', status: 409 });
    expect((await direct('get_metadata_item', { type: 'flow', name: FLOW, state: 'draft' })).body.item.label).toBe('Someone else');
  });

  it('the draft discarded in between: the published item is served with no version, since the token read was the draft\'s', async () => {
    const protocol = await realProtocol();
    await published(protocol);
    const direct = door(protocol);
    const activeVersion = (await direct('get_metadata_item', { type: 'flow', name: FLOW })).body.version;
    expect((await save(direct, 'First edit', activeVersion)).isError).toBe(false);

    const call = door(racing(protocol, async () => {
      expect((await direct('delete_metadata_draft', { type: 'flow', name: FLOW, package: PKG })).isError).toBe(false);
    }));
    const read = await call('get_metadata_item', { type: 'flow', name: FLOW });
    expect(read.isError, JSON.stringify(read.body)).toBe(false);
    expect(read.body.draft).toBe(false);
    expect('version' in read.body).toBe(false);
  });

  it('a first draft saved in between: the draft is served with no version, since the token read was the published item\'s', async () => {
    const protocol = await realProtocol();
    await published(protocol);
    const direct = door(protocol);
    const activeVersion = (await direct('get_metadata_item', { type: 'flow', name: FLOW, state: 'active' })).body.version;

    const call = door(racing(protocol, async () => {
      expect((await save(direct, 'Someone else', activeVersion)).isError).toBe(false);
    }));
    const read = await call('get_metadata_item', { type: 'flow', name: FLOW });
    expect(read.isError, JSON.stringify(read.body)).toBe(false);
    expect(read.body.draft).toBe(true);
    expect('version' in read.body).toBe(false);
  });
});
