// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A non-system create of a `sys_` object that SUPPLIES the platform tenant
 * column (`organization_id`, injected as `TENANT_SCOPE_FIELD_DEF`) has that
 * value checked as a reference, like any other lookup the caller names.
 *
 * The column is `readonly`, and `assertReferencesResolve` skips a `readonly`
 * field on the ground that the readonly strip has already removed a caller's
 * value. On a create of a `sys_` object (and of a platform-internal
 * `managedBy` bucket) the strip does not run (`staticReadonlyInsertSubject`
 * answers nothing there), so the value is stored as sent. Before this pin the
 * probe was skipped as well, and a caller the write wall does not judge (the
 * `single` posture, or a caller the wall lets cross) could store a
 * `sys_queue` or `sys_assignment_rule` row under an organization id that
 * names no organization.
 *
 * ## The rig
 *
 * A store-backed driver that stamps the write's organization when the row
 * carries none (the SQL driver's insert stamp), and a read scope on
 * `sys_organization` shaped like its shipped `defaultRowScope`
 * (`id == current_user.organization_id`): a non-system caller reads only its
 * own active organization. `sys_queue` is shaped as plugin-sharing ships it;
 * `sys_assignment_rule` twice: with the column injected (the shape the
 * assignment-rule stamp change gives it) and with its own declared lookup
 * (the shape it has had so far, which was always probed). No wall is
 * composed: the `single` posture, where nothing else judges the column.
 *
 * ## Pins
 *
 *  - an organization that exists nowhere, and one the caller cannot read,
 *    answer `400 VALIDATION_FAILED` with `reference_not_found` on
 *    `organization_id`, and nothing is stored;
 *  CONTROLS: the caller's own organization saves; a create naming no
 *  organization saves under the stamped one; a system write is left alone;
 *  an update's supplied value is still taken by the update strip, never
 *  judged; a `beforeInsert` hook's own value is the platform's, never judged;
 *  an app object's supplied value is still taken by the create strip, never
 *  judged.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { resolveThrownHttpError } from '@objectstack/types';
import { ObjectQL } from './engine.js';

const ORG_X = 'org_x_acme';
const ORG_Y = 'org_y_globex';
const ORG_NOWHERE = 'org_does_not_exist';

/** A non-system member whose active organization is X. */
const MEMBER_X = { userId: 'u_x', tenantId: ORG_X };
/** Seed replay, package install, boot provisioning. */
const SYSTEM = { isSystem: true, userId: 'u_x', tenantId: ORG_X };

/** The organization table: its rows belong to no organization. */
const SYS_ORGANIZATION = {
  name: 'sys_organization',
  label: 'Organization',
  tenancy: { enabled: false },
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' },
  },
};

/** As plugin-sharing ships it: no own `organization_id`, so the platform's is injected. */
const SYS_QUEUE = {
  name: 'sys_queue',
  label: 'Queue',
  managedBy: 'config',
  fields: {
    label: { name: 'label', label: 'Display Label', type: 'text', required: true },
    name: { name: 'name', label: 'API Name', type: 'text', required: true },
  },
};

/** With the column injected: the shape the assignment-rule stamp change gives it. */
const SYS_ASSIGNMENT_RULE_INJECTED = {
  name: 'sys_assignment_rule',
  label: 'Assignment Rule',
  managedBy: 'config',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text', required: true },
    object_name: { name: 'object_name', label: 'Object', type: 'text', required: true },
  },
};

/** With its own declared lookup: the shape it has had so far, probed all along. */
const SYS_ASSIGNMENT_RULE_DECLARED = {
  ...SYS_ASSIGNMENT_RULE_INJECTED,
  fields: {
    organization_id: {
      name: 'organization_id', label: 'Organization', type: 'lookup', reference: 'sys_organization', required: true,
    },
    ...SYS_ASSIGNMENT_RULE_INJECTED.fields,
  },
};

/** An app object: the create strip judges its injected tenant column. */
const APP_TICKET = {
  name: 'stc_ticket',
  label: 'Ticket',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' },
  },
};

/** A store-backed driver: what is stored is what a later read answers. */
function makeStoreDriver() {
  const stores = new Map<string, Map<string, Record<string, any>>>();
  const storeFor = (o: string) => {
    let s = stores.get(o);
    if (!s) { s = new Map(); stores.set(o, s); }
    return s;
  };
  const matches = (row: any, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    return Object.entries(where).every(([k, v]: [string, any]) => {
      if (k === '$and') return (v as any[]).every((w) => matches(row, w));
      if (k.startsWith('$')) throw new Error(`store driver: unsupported combinator ${k}`);
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        return Object.entries(v).every(([op, target]) => {
          if (op === '$eq') return row?.[k] === target;
          if (op === '$in') return Array.isArray(target) && target.includes(row?.[k]);
          throw new Error(`store driver: unsupported operator ${op}`);
        });
      }
      return row?.[k] === v;
    });
  };
  let n = 0;
  const driver: any = {
    name: 'stc-store', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; },
    async syncSchema() {},
    async find(o: string, ast: any) {
      const hits = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? hits.slice(0, ast.limit) : hits).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any) {
      for (const r of storeFor(o).values()) if (matches(r, ast?.where)) return { ...r };
      return null;
    },
    async create(o: string, data: Record<string, unknown>, options: any) {
      n += 1;
      const id = (data.id as string) ?? `rec_${n}`;
      // The insert stamp: the write's organization fills a row that names none.
      const tenant = options?.tenantId;
      const row = {
        ...data,
        ...((data.organization_id === undefined || data.organization_id === null) && tenant ? { organization_id: tenant } : {}),
        id,
      };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async update(o: string, id: string, data: Record<string, unknown>) {
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async updateMany(o: string, ast: any, data: Record<string, unknown>) {
      const hits = Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where));
      for (const r of hits) storeFor(o).set(r.id, { ...r, ...data, id: r.id });
      return hits.length;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) {
      return Array.from(storeFor(o).values()).filter((r) => matches(r, ast?.where)).length;
    },
  };
  return { driver, storeFor };
}

/** Every read of the organization table, with whether it ran elevated. */
type OrganizationRead = { operation: string; elevated: boolean };

function makeEngine(sysObjects: ReadonlyArray<Record<string, unknown>>) {
  const store = makeStoreDriver();
  const engine = new ObjectQL();
  // [ADR-0131 D8] `single`: no organization wall, so nothing but this check
  // judges the supplied column.
  engine.setTenancyPostureProvider(() => 'single');
  engine.registerDriver(store.driver, true);
  engine.registerApp({
    id: 'stc',
    name: 'Supplied tenant column',
    objects: [SYS_ORGANIZATION, ...sysObjects, APP_TICKET],
  } as any);
  const organizationReads: OrganizationRead[] = [];
  engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
    if (ctx.object === 'sys_organization' && ['find', 'findOne'].includes(ctx.operation)) {
      const elevated = ctx.context?.isSystem === true;
      organizationReads.push({ operation: ctx.operation, elevated });
      // `sys_organization_self`: a non-system caller reads its active organization only.
      if (!elevated) {
        const scoped = { id: ctx.context?.tenantId ?? '__none__' };
        const ast: any = ctx.ast ?? { object: ctx.object };
        ast.where = ast.where ? { $and: [ast.where, scoped] } : scoped;
        ctx.ast = ast;
      }
    }
    await next();
  });
  const orgs = store.storeFor('sys_organization');
  orgs.set(ORG_X, { id: ORG_X, name: 'Acme' });
  orgs.set(ORG_Y, { id: ORG_Y, name: 'Globex' });
  return { engine, organizationReads, ...store };
}

type Envelope = { status: number; code: string; fields: Array<{ field: string; code: string }> };

/** The refusal as every HTTP door reads it (ADR-0112), plus its field codes. */
function envelopeOf(err: unknown): Envelope {
  const thrown = resolveThrownHttpError(err);
  const fields = ((err as any)?.fields ?? []).map((f: any) => ({ field: f.field, code: f.code }));
  return { status: thrown.status, code: thrown.code, fields };
}

async function refusalOf(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error('expected the write to be refused, but it succeeded');
}

const ORGANIZATION_NOT_FOUND: Envelope = {
  status: 400, code: 'VALIDATION_FAILED', fields: [{ field: 'organization_id', code: 'reference_not_found' }],
};

const CASES = [
  { title: 'sys_queue', object: SYS_QUEUE, row: { label: 'After sales', name: 'after_sales' } },
  {
    title: 'sys_assignment_rule (column injected)',
    object: SYS_ASSIGNMENT_RULE_INJECTED,
    row: { name: 'route_cases', object_name: 'case' },
  },
  {
    title: 'sys_assignment_rule (column declared)',
    object: SYS_ASSIGNMENT_RULE_DECLARED,
    row: { name: 'route_cases', object_name: 'case' },
  },
] as const;

describe.each(CASES)('a non-system create of $title that names an organization', ({ object, row }) => {
  const name = object.name as string;
  let engine: ObjectQL;
  let organizationReads: OrganizationRead[];
  let storeFor: (o: string) => Map<string, Record<string, any>>;

  beforeEach(() => {
    ({ engine, organizationReads, storeFor } = makeEngine([object]));
  });

  const stored = () => [...storeFor(name).values()];
  const create = (organization: unknown, context: Record<string, unknown> = MEMBER_X) => engine.insert(
    name,
    organization === undefined ? { ...row } : { ...row, organization_id: organization },
    { context } as any,
  );

  it('premise: the organization column is a readonly tenant column, or the object\'s own lookup', () => {
    const def = (engine.registry.getObject(name) as any)?.fields?.organization_id;
    expect(def).toMatchObject({ type: 'lookup', reference: 'sys_organization' });
  });

  it('an organization that exists nowhere is refused, and nothing is stored', async () => {
    const err = await refusalOf(() => create(ORG_NOWHERE));

    expect(envelopeOf(err)).toEqual(ORGANIZATION_NOT_FOUND);
    expect(stored()).toEqual([]);
  });

  it('an organization the caller cannot read answers exactly what one that exists nowhere answers', async () => {
    const unreadable = await refusalOf(() => create(ORG_Y));
    const nowhere = await refusalOf(() => create(ORG_NOWHERE));

    expect(envelopeOf(unreadable)).toEqual(ORGANIZATION_NOT_FOUND);
    expect(envelopeOf(unreadable)).toEqual(envelopeOf(nowhere));
    const sentence = (err: unknown, id: string) => String((err as Error).message).split(id).join('ID');
    expect(sentence(unreadable, ORG_Y)).toBe(sentence(nowhere, ORG_NOWHERE));
    expect(stored()).toEqual([]);
    // The caller's read door was asked, under the caller's own context.
    expect(organizationReads.some((r) => !r.elevated)).toBe(true);
  });

  it('control: the caller\'s own organization saves', async () => {
    await create(ORG_X);

    expect(stored()).toHaveLength(1);
    expect(stored()[0].organization_id).toBe(ORG_X);
  });

  it('control: a system write naming an organization that exists nowhere is left alone', async () => {
    await create(ORG_NOWHERE, SYSTEM);

    expect(stored()).toHaveLength(1);
    expect(stored()[0].organization_id).toBe(ORG_NOWHERE);
    expect(organizationReads).toEqual([]);
  });
});

describe.each(CASES.slice(0, 2))('the platform tenant column of $title, where this check does not judge it', ({ object, row }) => {
  const name = object.name as string;
  let engine: ObjectQL;
  let organizationReads: OrganizationRead[];
  let storeFor: (o: string) => Map<string, Record<string, any>>;

  beforeEach(() => {
    ({ engine, organizationReads, storeFor } = makeEngine([object]));
  });

  const stored = () => [...storeFor(name).values()];

  it('premise: the column is the platform\'s readonly tenant column', () => {
    const def = (engine.registry.getObject(name) as any)?.fields?.organization_id;
    expect(def).toMatchObject({ type: 'lookup', reference: 'sys_organization', readonly: true });
  });

  it('control: a create naming no organization saves under the write\'s own organization', async () => {
    await engine.insert(name, { ...row }, { context: MEMBER_X } as any);

    expect(stored()).toHaveLength(1);
    expect(stored()[0].organization_id).toBe(ORG_X);
    expect(organizationReads).toEqual([]);
  });

  it('control: an update\'s supplied value is taken by the update strip, never judged', async () => {
    storeFor(name).set('k1', { id: 'k1', ...row, organization_id: ORG_X });

    await engine.update(name, { organization_id: ORG_NOWHERE }, { where: { id: 'k1' }, context: MEMBER_X } as any);

    expect(storeFor(name).get('k1')?.organization_id).toBe(ORG_X);
    expect(organizationReads).toEqual([]);
  });

  it('control: a value a beforeInsert hook wrote over the caller\'s is the platform\'s, never judged', async () => {
    engine.registerHook('beforeInsert', async (ctx: any) => {
      ctx.input.data.organization_id = ORG_NOWHERE;
    }, { object: name });

    await engine.insert(name, { ...row, organization_id: ORG_X }, { context: MEMBER_X } as any);

    expect(stored()).toHaveLength(1);
    expect(stored()[0].organization_id).toBe(ORG_NOWHERE);
  });
});

describe('control: an app object\'s supplied tenant column is still the create strip\'s', () => {
  it('the strip takes the value, the write\'s organization is stamped, and nothing is judged', async () => {
    const { engine, organizationReads, storeFor } = makeEngine([]);

    await engine.insert(APP_TICKET.name, { title: 't', organization_id: ORG_NOWHERE }, { context: MEMBER_X } as any);

    const rows = [...storeFor(APP_TICKET.name).values()];
    expect(rows).toHaveLength(1);
    expect(rows[0].organization_id).toBe(ORG_X);
    expect(organizationReads).toEqual([]);
  });
});
