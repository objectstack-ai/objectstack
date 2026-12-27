// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `POST /api/v1/share-links` answers a malformed request `400
 * VALIDATION_FAILED`, naming the key, and mints nothing.
 *
 * An `emailAllowlist` sent as a string, a `label` that is too long or an
 * object, and a `recordId` sent as an object each answered `500 INTERNAL
 * "Failed to create link"`: the first threw inside the service, the others were
 * refused by the engine's record validator at the insert, which the door can
 * only read as a fault of its own.
 *
 * Real `ObjectQL` + `SqlDriver` (better-sqlite3 `:memory:`) and the mounted
 * route, because the record validator is where three of the four failed. The
 * accepted half pins that what was minted before still is.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { SysShareLink } from './objects/sys-share-link.object.js';
import { registerShareLinkRoutes } from './share-link-routes.js';
import { ShareLinkService } from './share-link-service.js';

const DEAL = {
  name: 'link_shape_deal', label: 'Deal', sharingModel: 'private',
  publicSharing: { enabled: true, allowedAudiences: ['link_only', 'email'] },
  fields: { stage: { type: 'text', label: 'Stage' }, owner_id: { type: 'text', label: 'Owner' } },
};
const SYSTEM = { isSystem: true, positions: [], permissions: [] } as never;
const CALLER = { userId: 'u1', tenantId: 'org_a', positions: [], permissions: [] };

const longest = SysShareLink.fields.label.maxLength as number;

let driver: SqlDriver;
let ql: ObjectQL;
let post: (body: Record<string, unknown>) => Promise<{ status: number; body: any }>;

beforeEach(async () => {
  driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
  ql = new ObjectQL();
  ql.registerDriver(driver as never, true);
  await ql.init();
  for (const object of [DEAL, SysShareLink]) {
    ql.registerObject(object as never);
    await ql.syncObjectSchema(object.name);
  }
  await ql.insert(DEAL.name, { id: 'd1', stage: 'won', owner_id: 'u1', organization_id: 'org_a' }, { context: SYSTEM });

  const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
  const mount = (verb: string) => (path: string, handler: never) => { routes.set(`${verb} ${path}`, handler); };
  const http = Object.fromEntries(['get', 'post', 'put', 'patch', 'delete'].map((verb) => [verb, mount(verb)]));
  registerShareLinkRoutes(http as never, new ShareLinkService({ engine: ql as never }), ql as never, {
    contextFromRequest: () => CALLER as never,
  });
  post = async (body) => {
    const answer = { status: 200, body: undefined as any };
    const res = {
      status(code: number) { answer.status = code; return res; },
      header() { return res; },
      json(value: unknown) { answer.body = value; },
    };
    await routes.get('post /api/v1/share-links')!(
      { method: 'POST', headers: {}, query: {}, params: {}, body: { object: DEAL.name, recordId: 'd1', ...body } },
      res,
    );
    return answer;
  };
});
afterEach(() => driver.disconnect());

const minted = () => ql.find('sys_share_link', { context: SYSTEM } as never) as Promise<Array<Record<string, unknown>>>;

describe('share-link create refuses a malformed request with 400, and mints nothing', () => {
  it.each<[string, string, Record<string, unknown>]>([
    ['emailAllowlist', 'one address as a string', { audience: 'email', emailAllowlist: 'a@example.com' }],
    ['emailAllowlist', 'a string on a link that needs none', { emailAllowlist: 'a@example.com' }],
    ['emailAllowlist', 'an object', { audience: 'email', emailAllowlist: { a: 'a@example.com' } }],
    ['emailAllowlist', 'an object on a link that needs none', { emailAllowlist: { a: 'a@example.com' } }],
    ['emailAllowlist', 'a number', { emailAllowlist: 7 }],
    ['emailAllowlist', 'a boolean', { emailAllowlist: true }],
    ['emailAllowlist', 'an entry that is not a string', { audience: 'email', emailAllowlist: ['a@example.com', 1] }],
    ['label', 'one character too long', { label: 'x'.repeat(longest + 1) }],
    ['label', 'an object', { label: { text: 'Q3' } }],
    ['recordId', 'an operator object', { recordId: { $ne: null } }],
    ['recordId', 'an array', { recordId: ['d1'] }],
  ])('%s: %s', async (key, _case, body) => {
    const { status, body: answer } = await post(body);
    expect({ status, code: answer?.error?.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
    expect(answer.error.message).toContain(key);
    expect(await minted()).toEqual([]);
  });

  it('says how long a label may be', async () => {
    const { body } = await post({ label: 'x'.repeat(longest + 1) });
    expect(body.error.message).toContain(String(longest));
  });

  it('an object that does not allow link sharing is still told that first', async () => {
    ql.registerObject({ ...DEAL, name: 'link_shape_closed', publicSharing: undefined } as never);
    const { status, body } = await post({ object: 'link_shape_closed', recordId: { $ne: null }, label: {} });
    expect({ status, code: body.error.code }).toEqual({ status: 422, code: 'SHARING_NOT_ENABLED' });
  });
});

describe('share-link create accepts what it accepted', () => {
  it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
    ['neither key', {}, { label: null, email_allowlist: null }],
    ['a label of the longest length', { label: 'x'.repeat(longest) }, { label: 'x'.repeat(longest) }],
    ['null keys', { label: null, emailAllowlist: null }, { label: null, email_allowlist: null }],
    ['an empty list', { emailAllowlist: [] }, { email_allowlist: null }],
    ['addresses, trimmed and lowercased', { audience: 'email', emailAllowlist: [' A@Example.com ', 'b@example.com'] },
      { audience: 'email', email_allowlist: ['a@example.com', 'b@example.com'] }],
    ['a label sent as a number, stored as its text', { label: 2026 }, { label: '2026' }],
  ])('%s', async (_case, body, stored) => {
    const { status } = await post(body);
    expect(status).toBe(201);
    expect(await minted()).toEqual([expect.objectContaining({ record_id: 'd1', ...stored })]);
  });
});
