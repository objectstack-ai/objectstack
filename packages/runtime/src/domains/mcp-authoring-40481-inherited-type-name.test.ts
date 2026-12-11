// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40481] The MCP single-item doors answer a type spelled like an inherited
 * object property (`constructor`, `toString`, `__proto__`) exactly as they
 * answer an unknown word (`fieldz`).
 *
 * `get_metadata_item` and `delete_metadata_draft` reach the protocol's
 * single-item read and delete, which folded the type through a bare index of
 * the manifest collection maps. Those maps are ordinary objects, so the index
 * answered an inherited member, the store refused it as a filter value and
 * the tool answered a store outage where `fieldz` is answered as unknown.
 * The fold is now by own key, and each case reads `fieldz` at the same door
 * first and then reads the inherited name against it.
 *
 * Every case runs the real metadata protocol over a SQLite file.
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

let cleanup: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanup.reverse()) c();
  cleanup = [];
});

async function realProtocol(): Promise<OpenAuthoringProtocol> {
  const dir = mkdtempSync(join(tmpdir(), 'os-40481-'));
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


/** The control: a name in no spelling map, no registry and no store. */
const CONTROL = 'fieldz';
/** Names every plain object inherits. */
const INHERITED = ['constructor', 'toString', '__proto__'];

/** The answer with the type word itself taken out, so two types' answers compare. */
const shape = (answer: { isError: boolean; body: unknown }, type: string) =>
  JSON.parse(JSON.stringify(answer).split(type).join('TYPE'));

describe('[#40481] the MCP single-item doors answer an inherited member type name as they answer `fieldz`', () => {
  it.each(INHERITED)('get_metadata_item with type %s answers what `fieldz` answers', async (type) => {
    const call = door(await realProtocol());
    const control = await call('get_metadata_item', { type: CONTROL, name: FLOW });
    // The control is the ADR-0112 unknown-item refusal, so a control that broke cannot carry the comparison.
    expect(control.isError).toBe(true);
    expect(control.body.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
    const answer = await call('get_metadata_item', { type, name: FLOW });
    expect(shape(answer, type)).toEqual(shape(control, CONTROL));
    expect(JSON.stringify(answer.body)).not.toMatch(/could not be read|unreachable|unavailable/i);
  });

  it.each(INHERITED)('delete_metadata_draft with type %s answers what `fieldz` answers', async (type) => {
    const call = door(await realProtocol());
    const control = await call('delete_metadata_draft', { type: CONTROL, name: FLOW, package: PKG });
    // The control is not an error and names the draft; no draft of an unknown type exists, so nothing is removed.
    expect(control.isError).toBe(false);
    expect(control.body.discarded).toMatchObject({ type: CONTROL, name: FLOW, package: PKG });
    const answer = await call('delete_metadata_draft', { type, name: FLOW, package: PKG });
    expect(shape(answer, type)).toEqual(shape(control, CONTROL));
    expect(JSON.stringify(answer.body)).not.toMatch(/could not be read|unreachable|unavailable|rejected the delete/i);
  });
});
