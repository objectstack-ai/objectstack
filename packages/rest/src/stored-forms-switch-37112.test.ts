// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7, card ⑤b #37112] The protocol-19 switch, `os migrate protocol
 * --to 19 --apply`, through BOTH public doors: census → ceremony → census
 * again → the switch only on a re-run census that can switch with nothing left
 * to move or remove (the sequencing ruling, record 7142585849 item 2: convert
 * first, then switch, all or nothing).
 *
 * The command composes a deployment and calls exactly this sequence
 * (`listStoredFormsOf`, `applyStoredFormsOf`, `listStoredFormsOf`); these pins
 * run it over the REAL protocol on a real `ObjectQL` engine and SQL store (the
 * harness of `public-form-two-type-withdrawal.test.ts`), and read the doors
 * before and after:
 *
 *  - every STOPPING class refuses the switch with every stored row byte-equal,
 *    no pair ensured, and both doors answering as before;
 *  - a kind the rulings do not count (an old-shape draft, a row left in place)
 *    does not stop it;
 *  - a deployment that can switch is switched, the re-run census verifies it,
 *    and both doors answer as before — a withdrawn form stays closed.
 *
 * Each pin records the doors' "before" reading; the ablation it names is the
 * change to the sequence that turns it red.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
  ObjectStackProtocolImplementation,
  applyStoredFormsOf,
  listStoredFormsOf,
  resetEnvWritableMetadataTypes,
} from '@objectstack/metadata-protocol';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
  hashSpec,
} from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const BASE = 'com.example.forms37112';
const PAIR = `${BASE}.custom`;
const OBJECT = 'fsw_inquiry';
const NAME = `${OBJECT}.contact`;
const SLUG = 'contact-37112';
const ACTOR = 'os migrate protocol';

const sharing = (open: boolean) => ({ enabled: true, allowAnonymous: open, publicLink: `/forms/${SLUG}` });
const body = (open: boolean | null) => ({
  type: 'simple',
  sections: [{ fields: ['name', 'email'] }],
  ...(open === null ? {} : { sharing: sharing(open) }),
});
const formItem = (open: boolean | null, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, label: 'Contact us', ...body(open), ...extra,
});
const viewItem = (open: boolean | null, extra: Record<string, unknown> = {}) => ({
  name: NAME, object: OBJECT, viewKind: 'form', label: 'Contact us',
  config: { ...body(open), data: { provider: 'object', object: OBJECT } },
  ...extra,
});
const container = (open: boolean | null) => ({
  object: OBJECT,
  formViews: { contact: { ...body(open), data: { provider: 'object', object: OBJECT } } },
});
/** The record-form slot: a container's default `form`, served as `OBJECT.form`. */
const DFORM = `${OBJECT}.form`;

const INQUIRY = {
  name: OBJECT,
  label: 'Inquiry',
  fields: {
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    email: { name: 'email', type: 'text' as const, label: 'Email' },
  },
};

function mockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    header: () => res,
    setHeader: () => res,
    send: (b: unknown) => { res._json = b; return res; },
    write: () => true,
    end: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (b: unknown) => { res._json = b; return res; },
  };
  return res;
}

interface Answer { status: number; body: any }

const engines: ObjectQL[] = [];

async function boot(ships: { forms?: unknown[]; views?: unknown[] }) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any);
  const engine = new ObjectQL();
  engines.push(engine);
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any, 'test-package');
  }
  engine.registerApp({
    id: BASE, name: 'forms37112', version: '1.0.0', namespace: 'fsw', objects: [INQUIRY],
    ...(ships.forms ? { forms: ships.forms } : {}),
    ...(ships.views ? { views: ships.views } : {}),
  } as any);
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  const rest = new RestServer(mockServer() as any, protocol, { api: { requireAuth: false } } as any);
  rest.registerRoutes();
  const route = (method: string, path: string) => rest.getRoutes().find((r: any) => r.method === method && r.path === path)!;
  const resolve = route('GET', '/api/v1/forms/:slug');
  const submit = route('POST', '/api/v1/forms/:slug/submit');
  const get = async (): Promise<Answer> => {
    const res = makeRes();
    await resolve.handler({ params: { slug: SLUG }, query: {}, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const post = async (): Promise<Answer> => {
    const res = makeRes();
    await submit.handler({ params: { slug: SLUG }, body: { name: 'Ada', email: 'ada@example.test' }, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const records = async () => ((await engine.find(OBJECT, {}, { context: { isSystem: true } })) as unknown[]).length;
  const install = async (id: string) => protocol.installPackage({
    manifest: { id, name: id.split('.').join('-'), version: '0.1.0', type: 'app', namespace: 'fsw_custom', dependencies: { [BASE]: '^1' } },
  });
  /** A stored row as it exists at rest, written past every door. */
  const seedRow = async (type: string, name: string, packageId: string | null, item: Record<string, unknown>, state = 'active') => {
    const now = new Date().toISOString();
    await engine.insert('sys_metadata', {
      id: `seed_${type}_${name}_${packageId ?? 'unbound'}_${state}`, type, name,
      package_id: packageId, state, metadata: JSON.stringify(item), checksum: hashSpec(item, type),
      version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } });
  };
  return { engine, protocol, get, post, records, install, seedRow };
}

type Booted = Awaited<ReturnType<typeof boot>>;

/** Both doors' answers — status and `code` — and the record count either left behind. */
async function doors(b: Booted) {
  const before = await b.records();
  const get = await b.get();
  const post = await b.post();
  const wrote = (await b.records()) - before;
  return { get: [get.status, get.body?.code ?? null], post: [post.status, post.body?.code ?? null], wrote };
}

/** Every stored row, as the store holds it: the bytes a refused switch must leave. */
async function allRows(b: Booted) {
  return JSON.stringify(((await b.engine.find('sys_metadata', {}, { context: { isSystem: true } })) as any[])
    .map((r) => [r.type, r.name, r.package_id ?? null, r.state, typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata), r.checksum])
    .sort((a, c) => JSON.stringify(a).localeCompare(JSON.stringify(c))));
}

/**
 * The switch as `os migrate protocol --to 19 --apply` runs it: the census, the
 * ceremony only where it can switch, the census again, and the verdict.
 */
async function runSwitch(b: Booted) {
  const before = await listStoredFormsOf(b.protocol);
  // [ADR-0159 D2] A body the `form` schema refuses refuses the command before the ceremony, as a hold does.
  if (!before.precheck.canSwitch || (before.bodyRefusals ?? []).length > 0) {
    return { switched: false as const, before, ceremony: undefined, after: undefined };
  }
  const ceremony = await applyStoredFormsOf(b.protocol, { actor: ACTOR });
  if (!ceremony.applied) return { switched: false as const, before, ceremony, after: undefined };
  const after = await listStoredFormsOf(b.protocol);
  const { canSwitch, counts } = after.precheck;
  const verified = canSwitch && counts.move === 0 && counts.remove === 0 && counts.hold === 0 && (after.bodyRefusals ?? []).length === 0;
  return { switched: verified, before, ceremony, after };
}

const CLOSED = { get: [404, 'FORM_NOT_FOUND'], post: [404, 'FORM_NOT_FOUND'], wrote: 0 };

describe('#37112 the protocol-19 switch through both doors', () => {
  const savedWritable = process.env.OS_METADATA_WRITABLE;
  beforeAll(() => { delete process.env.OS_METADATA_WRITABLE; });
  beforeEach(() => {
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
  });
  afterAll(async () => {
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
    else process.env.OS_METADATA_WRITABLE = savedWritable;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  describe('⛔ a stopping class refuses the switch: no row, no pair, no door changes', () => {
    // Ablation: run the ceremony whatever the precheck answers → the
    // contested slot is written over and the rows differ.
    it('a slot two plans claim (app_author): the pair\'s own `form` row beside a row planned into the pair', async () => {
      const b = await boot({});
      await (b.protocol as any).ensureOverlayIndex();
      await b.install(PAIR);
      await b.seedRow('form', NAME, PAIR, formItem(true));
      await b.seedRow('view', NAME, BASE, viewItem(false));
      const rows = await allRows(b);
      const before = await doors(b);
      // The "before" reading: both doors answer 404.
      expect(before).toEqual(CLOSED);
      const run = await runSwitch(b);
      expect(run.switched).toBe(false);
      expect(run.before.precheck.canSwitch).toBe(false);
      expect(run.before.precheck.holds.map((h) => h.cause)).toEqual(expect.arrayContaining(['app_author']));
      expect(run.ceremony).toBeUndefined();
      expect(await allRows(b)).toBe(rows);
      const after = await doors(b);
      expect({ get: after.get, post: after.post }).toEqual({ get: before.get, post: before.post });
    });

    // Ablation: count an unreadable body as nothing to move → the switch is
    // recorded over a row whose links are closed only by its unreadability.
    it('a stored body the projection cannot read', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await b.seedRow('view', NAME, BASE, { name: NAME, object: OBJECT, viewKind: 'form', config: 'not-a-form', sharing: sharing(false) });
      const rows = await allRows(b);
      const before = await doors(b);
      // The "before" reading (D6 rule 7): an unreadable body closes its links.
      expect(before).toEqual(CLOSED);
      const run = await runSwitch(b);
      expect(run.switched).toBe(false);
      expect(run.before.unreadable.length).toBeGreaterThan(0);
      expect(run.before.precheck.canSwitch).toBe(false);
      expect(await allRows(b)).toBe(rows);
      expect(await doors(b)).toEqual(CLOSED);
    });
  });

  describe('a kind the rulings do not count does not stop the switch', () => {
    // Ablation: count a draft as a hold → the switch is refused.
    it('an old-shape draft row: neither moved nor deleted, and the switch is recorded', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await b.seedRow('view', NAME, BASE, viewItem(false), 'draft');
      const before = await doors(b);
      expect(before.get[0]).toBe(200);
      const run = await runSwitch(b);
      expect(run.before.drafts.length).toBe(1);
      expect(run.switched).toBe(true);
      const after = await doors(b);
      expect({ get: after.get, post: after.post }).toEqual({ get: before.get, post: before.post });
    });
  });

  describe('a deployment that can switch is switched, and both doors answer as before', () => {
    // Ablation: skip the ceremony and record the switch → the re-run census
    // still plans the move, and the verdict is false.
    it('⛔ a stored withdrawal over a base\'s open form moves, and the form stays closed', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await b.seedRow('view', NAME, BASE, viewItem(false));
      const before = await doors(b);
      // The "before" reading: the stored switch-off closes the base's form.
      expect(before).toEqual(CLOSED);
      const run = await runSwitch(b);
      expect(run.before.forms.filter((f) => f.form === NAME).map((f) => f.outcome)).toEqual(['move']);
      expect(run.before.bodyRefusals).toEqual([]);
      expect(run.ceremony?.applied).toBe(true);
      expect(run.switched).toBe(true);
      expect(run.after?.forms.filter((f) => f.form === NAME).map((f) => f.outcome)).toEqual(['keep']);
      expect(await doors(b)).toEqual(CLOSED);
    });

    // [ADR-0159 D2] An 18.x Studio save of a container stores each form with
    // `data: { provider: 'object', object }`, which a `form` item refuses by name.
    // Ablation: write the projected body as it is → `data` stored, the census names
    // the body and the run refuses before it writes.
    it('⛔ a stored container\'s form moves as a `form` row without the old `data` binding, and the form stays closed', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await b.seedRow('view', OBJECT, BASE, { name: OBJECT, ...container(false) });
      expect(await doors(b)).toEqual(CLOSED);
      const run = await runSwitch(b);
      expect(run.before.forms.filter((f) => f.form === NAME).map((f) => f.outcome)).toEqual(['move']);
      expect(run.before.bodyRefusals).toEqual([]);
      expect(run.switched).toBe(true);
      expect(run.ceremony!.written.map((w) => w.row)).toEqual([expect.objectContaining({ type: 'form', name: NAME })]);
      const rows = (await b.engine.find('sys_metadata', { where: { type: 'form', name: NAME }, context: { isSystem: true } })) as any[];
      expect(rows).toHaveLength(1);
      const stored = typeof rows[0].metadata === 'string' ? JSON.parse(rows[0].metadata) : rows[0].metadata;
      expect(stored).not.toHaveProperty('data');
      expect(stored).toMatchObject({ name: NAME, object: OBJECT });
      expect(run.after?.bodyRefusals).toEqual([]);
      expect(await doors(b)).toEqual(CLOSED);
    });

    it('an internal record form is removed, and nothing a door answers changes', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await b.seedRow('view', DFORM, BASE, { name: DFORM, object: OBJECT, viewKind: 'form', isDefault: true, config: { ...body(null), data: { provider: 'object', object: OBJECT } } });
      const before = await doors(b);
      expect(before.get[0]).toBe(200);
      const run = await runSwitch(b);
      expect(run.before.forms.filter((f) => f.form === DFORM).map((f) => f.outcome)).toEqual(['remove']);
      expect(run.switched).toBe(true);
      const after = await doors(b);
      expect({ get: after.get, post: after.post }).toEqual({ get: before.get, post: before.post });
    });

    it('a second run finds nothing to move: the switch is idempotent', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await b.seedRow('view', NAME, BASE, viewItem(false));
      expect((await runSwitch(b)).switched).toBe(true);
      const rows = await allRows(b);
      const again = await runSwitch(b);
      expect(again.switched).toBe(true);
      expect(again.ceremony?.written).toEqual([]);
      expect(await allRows(b)).toBe(rows);
    });
  });

  // [ADR-0159 D5, D6 rule 11, D7; rulings of record 7136809727 and 7142585849]
  // The card's pin, verbatim: "the precheck does not hold the two ruled kinds,
  // and their addresses stay closed". A row that carries no form, and a form
  // row left behind such a row, are left as stored: the precheck counts
  // neither, the switch is recorded with every stored row byte-equal, and both
  // doors answer 404 at the address before it and after it.
  describe('the precheck does not hold the two ruled kinds, and their addresses stay closed', () => {
    const WRITABLE = 'com.default.acme-forms37112';
    const LIST = { name: NAME, object: OBJECT, viewKind: 'list', label: 'A list', config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } };
    /** A package the environment writes, which depends on {@link BASE} and takes a namespace of its own. */
    const installWritable = (b: Booted) => b.protocol.installPackage({
      manifest: { id: WRITABLE, name: 'acme-forms37112', version: '0.1.0', type: 'app', namespace: 'fsw_acme', dependencies: { [BASE]: '^1' } },
    });
    /** Another package holds the namespace {@link BASE}'s pair would take: the pair cannot be ensured. */
    const squatPairNamespace = async (b: Booted) => {
      await b.protocol.installPackage({ manifest: { id: 'com.default.squatter37112', name: 'squatter', version: '0.1.0', type: 'app', namespace: 'fsw_custom' } });
      const ensured = await b.protocol.ensureCustomizationPackage({ basePackageId: BASE }).then(() => 'ensured', (e: any) => e?.status ?? 'refused');
      expect(ensured).not.toBe('ensured');
    };

    const KINDS = [
      {
        kind: 'a row that carries no form over a linked base, bound to the read-only base',
        ships: { forms: [formItem(true)] },
        seed: async (b: Booted) => { await b.seedRow('view', NAME, BASE, LIST); },
      },
      {
        kind: 'a row that carries no form over a linked base, bound to no package',
        ships: { forms: [formItem(true)] },
        seed: async (b: Booted) => { await b.seedRow('view', NAME, null, LIST); },
      },
      {
        kind: 'a row that carries no form over a linked base, in the base\'s declared override',
        ships: { forms: [formItem(true)] },
        seed: async (b: Booted) => {
          await b.install(PAIR);
          await b.seedRow('view', NAME, PAIR, { ...LIST, overrides: { package: BASE, basedOn: '1.0.0' } });
        },
      },
      {
        kind: 'a package-less form row behind a writable package\'s list',
        ships: {},
        seed: async (b: Booted) => {
          await installWritable(b);
          await b.seedRow('view', NAME, WRITABLE, LIST);
          await b.seedRow('view', NAME, null, viewItem(true));
        },
      },
      {
        kind: 'a form row left behind a no-form row bound to a read-only base',
        ships: { forms: [formItem(true)] },
        seed: async (b: Booted) => {
          await b.seedRow('view', NAME, BASE, LIST);
          await b.seedRow('view', NAME, null, viewItem(true));
        },
      },
    ] as const;

    // Ablation: the kept replacement check serves the package's source item
    // under a stored row that carries no form → the base's address answers 200.
    it.each(KINDS)('$kind: not counted, the switch is recorded with every stored row byte-equal, and both doors answer 404 before and after', async ({ ships, seed }) => {
      const b = await boot(ships as { forms?: unknown[] });
      await seed(b);
      const rows = await allRows(b);
      // The "before" reading: the address is closed.
      expect(await doors(b)).toEqual(CLOSED);
      const run = await runSwitch(b);
      expect(run.before.precheck.canSwitch).toBe(true);
      expect(run.before.precheck.holds).toEqual([]);
      expect(run.before.precheck.counts).toMatchObject({ move: 0, remove: 0, hold: 0 });
      expect(run.switched).toBe(true);
      expect(run.ceremony?.written).toEqual([]);
      expect(await allRows(b)).toBe(rows);
      expect(await doors(b)).toEqual(CLOSED);
    });

    // The fourth fixture, for the address: "not counted" is asked per package
    // address. Ablation: ask it by name → the row passed over at the writable
    // package's address is passed over at the base's too, and the switch is
    // recorded over a row the read-only base's address is closed by.
    it('⛔ a package-less row passed over at a writable package\'s address and served at a read-only base\'s address whose pair cannot be ensured still stops the switch', async () => {
      const b = await boot({ forms: [formItem(true)] });
      await installWritable(b);
      await squatPairNamespace(b);
      await b.seedRow('view', NAME, WRITABLE, LIST);
      await b.seedRow('view', NAME, null, viewItem(false));
      const rows = await allRows(b);
      const before = await doors(b);
      // The "before" reading: the package-less switch-off closes the base's form.
      expect(before).toEqual(CLOSED);
      const run = await runSwitch(b);
      expect(run.switched).toBe(false);
      expect(run.before.precheck.canSwitch).toBe(false);
      expect(run.before.precheck.holds.map((h) => h.base)).toEqual([BASE]);
      const plans = run.before.forms.filter((f) => f.form === NAME).map((f) => [(f.address as { packageId?: string }).packageId ?? null, f.outcome]);
      expect(plans).toEqual(expect.arrayContaining([[WRITABLE, 'left_in_place'], [BASE, 'hold']]));
      expect(run.ceremony).toBeUndefined();
      expect(await allRows(b)).toBe(rows);
      expect(await doors(b)).toEqual(CLOSED);
    });
  });

  // [ADR-0159 D6 rules 10 and 11, D7] A stored old-shape container is a stored
  // old-shape row like any other: its form members are read wherever a stored
  // form is read, before the switch and after it.
  describe('a stored container\'s form members are read as stored forms', () => {
    it('⛔ a switched-off form member of a stored container keeps the base\'s open `form` item closed on both doors', async () => {
      const b = await boot({ forms: [formItem(true)] });
      expect((await doors(b)).get[0]).toBe(200);
      await b.seedRow('view', OBJECT, BASE, { name: OBJECT, ...container(false) });
      expect(await doors(b)).toEqual(CLOSED);
    });

    it('⛔ a container stored under a name apart from its object serves its member under a name the form schema refuses: the census names it and the ceremony writes nothing', async () => {
      // A package-less container on a packaged object expands under its own name, `OBJECT.CONTAINER.KEY`
      // (the runtime door's own-name arm): ADR-0159 D3 refuses that name, and ruled question 2 renames no form.
      const MEMBER = `${OBJECT}.intake.contact`;
      const b = await boot({});
      await b.seedRow('view', 'intake', null, { name: 'intake', ...container(true) });
      const rows = await allRows(b);
      const census = await listStoredFormsOf(b.protocol);
      expect(census.forms.filter((f) => f.form === MEMBER).map((f) => f.outcome)).toEqual(['move']);
      expect(census.bodyRefusals).toEqual([expect.objectContaining({ form: MEMBER, outcome: 'move', writes: true, path: 'name' })]);
      // The library refuses too, whoever calls it. Ablation: drop the guard → the row is written, served invalid.
      await expect(applyStoredFormsOf(b.protocol, { actor: ACTOR })).rejects.toThrow(MEMBER);
      expect(await allRows(b)).toBe(rows);
      expect((await runSwitch(b)).switched).toBe(false);
    });

    it('⛔ a container bound to an installed package that does not own its object is the same class: named, and nothing is written', async () => {
      const OTHER = 'com.example.other37112';
      const MEMBER = `${OBJECT}.other_quick.contact`;
      const b = await boot({});
      await b.install(OTHER);
      await b.seedRow('view', 'other_quick', OTHER, { name: 'other_quick', ...container(true) });
      const rows = await allRows(b);
      const census = await listStoredFormsOf(b.protocol);
      expect(census.bodyRefusals).toEqual([expect.objectContaining({ form: MEMBER, writes: true, path: 'name' })]);
      expect(census.bodyRefusals![0]!.action).toContain(`DELETE /api/v1/meta/view/other_quick?package=${OTHER})`);
      expect((await runSwitch(b)).switched).toBe(false);
      expect(await allRows(b)).toBe(rows);
    });

    it('⛔ such a container that also serves a list view: the action keeps the list (saves the container again without its forms) and never says to delete it', async () => {
      const OTHER = 'com.example.other37112';
      const b = await boot({});
      await b.install(OTHER);
      await b.seedRow('view', 'other_quick', OTHER, { name: 'other_quick', listViews: { all: { type: 'grid', columns: ['name'] } }, ...container(true) });
      const rows = await allRows(b);
      const census = await listStoredFormsOf(b.protocol);
      expect(census.bodyRefusals).toEqual([expect.objectContaining({ form: `${OBJECT}.other_quick.contact`, path: 'name' })]);
      const action = census.bodyRefusals![0]!.action;
      expect(action).not.toContain('DELETE ');
      expect(action).toContain(`PUT /api/v1/meta/view/other_quick?package=${OTHER} `);
      expect((await runSwitch(b)).switched).toBe(false);
      expect(await allRows(b)).toBe(rows);
    });
  });
});
