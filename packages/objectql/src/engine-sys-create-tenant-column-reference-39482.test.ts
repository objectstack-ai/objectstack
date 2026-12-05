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
 * Where the organization wall HAS judged the write's organization (its seam
 * declares `judgesOrganization`: `isolated`, `group`), the value is the
 * wall's to answer for and this check stands down. Under `group` the wall
 * admits any accessible organization (ADR-0105 D5), including one the
 * caller's read door on `sys_organization` does not return.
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
 * (the shape it has had so far, which was always probed).
 *
 * No wall is composed. The read scope is a stand-in for the caller's read
 * door, installed in every case; it is not a claim about any one posture
 * (the shipped `single` posture strips that row scope). What the wall
 * contributes is stood in by the marker it sets: the insert's seam
 * (`OperationContext.postHookWriteImageCheck.judgesOrganization`) and the
 * preview's verdict (`registerWriteWallVerdict`). The platform operator who
 * crosses the wall is a caller with no active organization whose seam judges
 * no organization; the stand-in read scope serves it every organization, as
 * its Layer 1 bypass would (read from the security plugin, not composed here).
 *
 * ## Pins
 *
 *  - an organization that exists nowhere, and one the caller cannot read,
 *    answer `400 VALIDATION_FAILED` with `reference_not_found` on
 *    `organization_id`, and nothing is stored;
 *  - with no wall seam, the write's preview refuses the same way;
 *  - where the wall's seam judges the organization (`group`), a member
 *    naming another member organization its read door does not return is
 *    stored, and the preview admits it;
 *  - the crossing operator: an organization that exists nowhere is refused,
 *    one its read door returns is stored;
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
/** A platform operator crossing the wall: no active organization. */
const OPERATOR = { userId: 'u_operator' };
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

/** What the organization wall would declare on this write, stood in by the marker it sets. */
type WallStandIn = { posture: 'isolated' | 'group'; judgesOrganization: boolean };

function makeEngine(sysObjects: ReadonlyArray<Record<string, unknown>>, wall?: WallStandIn) {
  const store = makeStoreDriver();
  const engine = new ObjectQL();
  // No wall unless the case stands one in: nothing but this check judges the
  // supplied column.
  engine.setTenancyPostureProvider(() => wall?.posture ?? 'single');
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
      // The crossing operator's Layer 1 bypass reads every one.
      if (!elevated && ctx.context?.userId !== OPERATOR.userId) {
        const scoped = { id: ctx.context?.tenantId ?? '__none__' };
        const ast: any = ctx.ast ?? { object: ctx.object };
        ast.where = ast.where ? { $and: [ast.where, scoped] } : scoped;
        ctx.ast = ast;
      }
    }
    await next();
  });
  if (wall) {
    // The insert's seam, as the wall installs it (`PostHookWriteImageCheck`):
    // the engine reads `judgesOrganization` and runs `evaluate` on the rows.
    engine.registerMiddleware(async (ctx: any, next: () => Promise<void>) => {
      if (ctx.operation === 'insert' && !ctx.context?.isSystem) {
        ctx.postHookWriteImageCheck = { judgesOrganization: wall.judgesOrganization, async evaluate() {} };
      }
      await next();
    });
    // The preview's verdict, as the wall answers it for each admitted row.
    engine.registerWriteWallVerdict(async (_object, _operation, _context, rows) =>
      rows.map(() => ({ admitted: true as const, judgesOrganization: wall.judgesOrganization })));
  }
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

describe.each(CASES.slice(0, 2))('the organization wall and $title', ({ object, row }) => {
  const name = object.name as string;
  const stored = (storeFor: (o: string) => Map<string, Record<string, any>>) => [...storeFor(name).values()];

  it('no wall seam: the preview refuses an organization that exists nowhere, as the write does', async () => {
    const { engine } = makeEngine([object]);

    const result: any = await engine.validate(name, { ...row, organization_id: ORG_NOWHERE }, { mode: 'insert', context: MEMBER_X } as any);

    expect(result.valid).toBe(false);
    expect(result.results[0].errors.map((e: any) => ({ field: e.field, code: e.code })))
      .toEqual([{ field: 'organization_id', code: 'reference_not_found' }]);
  });

  it('group, the wall judged it: a member naming another member organization is stored, not refused', async () => {
    const { engine, organizationReads, storeFor } = makeEngine([object], { posture: 'group', judgesOrganization: true });

    await engine.insert(name, { ...row, organization_id: ORG_Y }, { context: MEMBER_X } as any);

    expect(stored(storeFor)).toHaveLength(1);
    expect(stored(storeFor)[0].organization_id).toBe(ORG_Y);
    // The wall's admitted value is not this check's: no read door was asked.
    expect(organizationReads).toEqual([]);
  });

  it('group, the wall judged it: the preview admits the same row', async () => {
    const { engine } = makeEngine([object], { posture: 'group', judgesOrganization: true });

    const result: any = await engine.validate(name, { ...row, organization_id: ORG_Y }, { mode: 'insert', context: MEMBER_X } as any);

    expect(result.valid).toBe(true);
    expect(result.results[0].errors).toEqual([]);
  });

  it('the crossing operator (a seam that judges no organization): an organization that exists nowhere is refused', async () => {
    const { engine, storeFor } = makeEngine([object], { posture: 'isolated', judgesOrganization: false });

    const err = await refusalOf(() => engine.insert(name, { ...row, organization_id: ORG_NOWHERE }, { context: OPERATOR } as any));

    expect(envelopeOf(err)).toEqual(ORGANIZATION_NOT_FOUND);
    expect(stored(storeFor)).toEqual([]);
  });

  it('the crossing operator: an organization its read door returns is stored', async () => {
    const { engine, storeFor } = makeEngine([object], { posture: 'isolated', judgesOrganization: false });

    await engine.insert(name, { ...row, organization_id: ORG_Y }, { context: OPERATOR } as any);

    expect(stored(storeFor)).toHaveLength(1);
    expect(stored(storeFor)[0].organization_id).toBe(ORG_Y);
  });
});
