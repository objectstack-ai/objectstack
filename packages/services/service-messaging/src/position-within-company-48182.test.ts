// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `position:NAME` audience kept within one company: the holders the audience
 * names today, less those the `position-company-holders` reading does not
 * answer for that company. Who covers a company is that reading's own subject
 * (`@objectstack/plugin-sharing`); here is what the audience does with it.
 */

import { describe, expect, it } from 'vitest';
import type { IPositionCompanyHoldersService } from '@objectstack/spec/contracts';
import { MessagingService } from './messaging-service.js';

const ORG = 'org_a';
/** ann covers east, bea covers south, cleo both; dora left the organization, eli is banned. */
const HOLDERS = ['ann', 'bea', 'cleo', 'dora', 'eli'];
const BY_COMPANY: Record<string, string[]> = { east: ['ann', 'cleo', 'dora', 'eli', 'zoe'], south: ['bea', 'cleo'], '': ['cleo'] };

const companies: IPositionCompanyHoldersService['readHolders'] = async () => ({
  anybody: new Set(HOLDERS),
  of: (company) => new Set(BY_COMPANY[String(company ?? '')] ?? []),
});

function world(readHolders?: IPositionCompanyHoldersService['readHolders']) {
  const warnings: string[] = [];
  const asked: unknown[] = [];
  const reached: string[] = [];
  const rows: Record<string, Array<Record<string, unknown>>> = {
    sys_user_position: HOLDERS.map((user_id) => ({ user_id, position: 'manager' })),
    sys_member: ['ann', 'bea', 'cleo', 'eli', 'zoe'].map((user_id) => ({ user_id, organization_id: ORG, role: 'member' })),
    sys_user: [...HOLDERS, 'zoe'].map((id) => ({ id, ...(id === 'eli' ? { banned: true } : {}) })),
  };
  const data = {
    async find(object: string, query: { where?: Record<string, any>; offset?: number }) {
      if (query.offset) return [];
      const among = (query.where?.user_id ?? query.where?.id)?.$in as string[] | undefined;
      const level = query.where?.role;
      return (rows[object] ?? []).filter((row) => level === undefined
        && (!among || among.includes(String(row.user_id ?? row.id)))
        && (query.where?.position === undefined || row.position === query.where.position));
    },
    async findOne() { return null; },
    async insert(_object: string, row: Record<string, unknown>) { return { id: 'evt_1', ...row }; },
  };
  const log = { info() {}, debug() {}, error() {}, warn: (message: unknown) => { warnings.push(String(message)); } };
  const service = new MessagingService({
    logger: log as any,
    getData: () => data as any,
    getPositionCompanyHolders: () => readHolders && {
      readHolders: async (...args) => { asked.push(args); return readHolders(...args); },
    },
  });
  service.registerChannel({
    id: 'inbox',
    async send(_ctx: unknown, delivery: any) { reached.push(String(delivery.recipient)); return { ok: true }; },
  } as any);
  const emit = async (audience: string | string[], company?: string | null) => {
    reached.length = 0;
    const result = await service.emit({
      topic: 't', audience, payload: { title: 'x' }, organizationId: ORG,
      ...(company === undefined ? {} : { positionsWithinCompany: { company } }),
    });
    expect(result.delivered).toBe(reached.length);
    return [...reached].sort();
  };
  return { emit, warnings, asked };
}

describe('position:NAME within one company', () => {
  it('reaches the holders of that company, and of today\'s rules only: no former member, nobody banned, nobody who is no holder', async () => {
    const { emit, asked } = world(companies);
    expect(await emit('position:manager', 'east')).toEqual(['ann', 'cleo']);
    expect(await emit('position:manager', 'south')).toEqual(['bea', 'cleo']);
    expect(await emit('position:manager', null)).toEqual(['cleo']);
    expect(asked).toEqual([['manager', ORG], ['manager', ORG], ['manager', ORG]]);
  });

  it('leaves every other recipient alone, and asks nothing when no company is given', async () => {
    const { emit, asked } = world(companies);
    expect(await emit(['position:manager', 'user:bea'], 'east')).toEqual(['ann', 'bea', 'cleo']);
    asked.length = 0;
    expect(await emit('position:manager')).toEqual(['ann', 'bea', 'cleo']);
    expect(asked).toEqual([]);
  });

  it('reaches every holder in an organization with fewer than two companies', async () => {
    const { emit, warnings } = world(async () => null);
    expect(await emit('position:manager', 'east')).toEqual(['ann', 'bea', 'cleo']);
    expect(warnings.filter((w) => w.includes('company'))).toEqual([]);
  });

  it('reaches nobody, and says why, when no service answers, the read fails, or the company has no holder', async () => {
    const without = world();
    expect(await without.emit('position:manager', 'east')).toEqual([]);
    expect(without.warnings.join('\n')).toContain('@objectstack/plugin-sharing');
    const failing = world(async () => { throw new Error('store down'); });
    expect(await failing.emit('position:manager', 'east')).toEqual([]);
    expect(failing.warnings.join('\n')).toMatch(/in which company could not be read \(store down\)/);
    const none = world(companies);
    expect(await none.emit('position:manager', 'west')).toEqual([]);
    expect(none.warnings.join('\n')).toMatch(/none of the \d holder\(s\) of position 'manager' has a post that covers company 'west'/);
  });
});
