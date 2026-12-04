// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D6, card ② "Done when"] The anonymous form doors read a form over
 * BOTH metadata types — the `form` item and the three old `view` shapes, the
 * latter through ONE projection — and a withdrawal in either type, in any
 * layer, closes the form in both (narrowing only, in both directions).
 *
 * Every pin runs the REAL protocol over a real `ObjectQL` engine and a real
 * SQL store (as `public-form-withdrawal-effective-read.test.ts` does): the
 * base ships through `registerApp`, the pair and the dependent package are
 * installed through the package door, and their rows are written through the
 * draft save and the per-item publish. A row the save door refuses today (a
 * dependent package's row under a base's name; a `view` override over a base
 * that authors the name as a `form` item) is a row stored before that gate:
 * the gate's verdict is held at `not_concerned` for that one write.
 *
 * Each pin asserts the refusal's status and `code` on BOTH doors and that no
 * record was written. The ablation each pin names was run by hand (remove the
 * named read, watch the pin turn red, restore) and is recorded on the PR.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation, applyStoredFormsOf, listStoredFormsOf, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import {
  SysMetadataAuditObject,
  SysMetadataCommitObject,
  SysMetadataHistoryObject,
  SysMetadataObject,
  hashSpec,
} from '@objectstack/metadata-core';
import { readFileSync } from 'node:fs';
import { thrownAnswerOf } from '@objectstack/types';
import { RestServer } from './rest-server';

const BASE = 'com.example.forms37086';
const PAIR = `${BASE}.custom`;
const DEPENDENT = 'com.default.acme-forms37086';
const OBJECT = 'ftt_inquiry';
const NAME = `${OBJECT}.contact`;
const SLUG = 'contact-37086';
const OTHER_SLUG = 'elsewhere-37086';

const sharing = (open: boolean, slug = SLUG) => ({ enabled: true, allowAnonymous: open, publicLink: `/forms/${slug}` });
const body = (open: boolean | null, slug = SLUG) => ({
  type: 'simple',
  sections: [{ fields: ['name', 'email'] }],
  ...(open === null ? {} : { sharing: sharing(open, slug) }),
});

/** An authored `form` item at {@link NAME}. */
const formItem = (open: boolean | null, extra: Record<string, unknown> = {}, slug = SLUG) => ({
  name: NAME, object: OBJECT, label: 'Contact us', ...body(open, slug), ...extra,
});
/** An old-shape `viewKind: 'form'` item at {@link NAME}. */
const viewItem = (open: boolean | null, extra: Record<string, unknown> = {}, slug = SLUG) => ({
  name: NAME, object: OBJECT, viewKind: 'form', label: 'Contact us',
  config: { ...body(open, slug), data: { provider: 'object', object: OBJECT } },
  ...extra,
});
/** An old-shape container whose `formViews.contact` expands to {@link NAME}. */
const container = (open: boolean | null) => ({
  object: OBJECT,
  formViews: { contact: { ...body(open), data: { provider: 'object', object: OBJECT } } },
});
const overrides = { overrides: { package: BASE, basedOn: '1.0.0' } };

const INQUIRY = {
  name: OBJECT,
  label: 'Inquiry',
  fields: {
    name: { name: 'name', type: 'text' as const, label: 'Name' },
    email: { name: 'email', type: 'text' as const, label: 'Email' },
  },
};

/** An object the pair itself ships ({@link pairShipsNote}), and the pair's form of it. */
const NOTE_OBJECT = 'ftt_note';
const NOTE_FORM = `${NOTE_OBJECT}.contact`;
const NOTE_SLUG = 'note-37086';
const NOTE = { name: NOTE_OBJECT, label: 'Note', fields: INQUIRY.fields };
const noteForm = (open: boolean | null) => ({ name: NOTE_FORM, object: NOTE_OBJECT, label: 'Note', ...body(open, NOTE_SLUG) });
/** A stored container `intake` on `object`: a list, and `formViews.contact` switched off on `slug`. */
const intakeContainer = (object: string, slug = SLUG) => ({
  name: 'intake', object,
  list: { type: 'grid', columns: ['name', 'email'], data: { provider: 'object', object } },
  formViews: { contact: { ...body(false, slug), data: { provider: 'object', object } } },
});
/** The base's container whose `formViews['intake.contact']` is served as `OBJECT.intake.contact`. */
const intakeMemberContainer = (open: boolean | null) => ({
  object: OBJECT,
  formViews: { 'intake.contact': { ...body(open), data: { provider: 'object', object: OBJECT } } },
});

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

/**
 * A store that cannot roll a transaction back: a `SqlDriver` that declares
 * `supports.transactionsUnsupported`, the shape the remote Turso transport
 * takes (as `rest-batch-no-rollback-driver.test.ts` builds it). `ObjectQL`
 * then runs a transaction's callback with no transaction, and
 * `engineCanRollBack` answers no.
 */
class NoRollbackSqlDriver extends SqlDriver {
  override get supports() {
    return { ...super.supports, transactionsUnsupported: true };
  }
}

async function boot(ships: { forms?: unknown[]; views?: unknown[]; objects?: unknown[] }, opts: { i18n?: unknown; canRollBack?: boolean } = {}) {
  const driverOptions = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any;
  const driver = opts.canRollBack === false ? new NoRollbackSqlDriver(driverOptions) : new SqlDriver(driverOptions);
  const engine = new ObjectQL();
  engine.registerDriver(driver, true);
  await engine.init();
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    engine.registry.registerObject(o as any, 'test-package');
  }
  engine.registerApp({
    id: BASE,
    name: 'forms37086',
    version: '1.0.0',
    namespace: 'ftt',
    objects: [INQUIRY, ...(ships.objects ?? [])],
    ...(ships.forms ? { forms: ships.forms } : {}),
    ...(ships.views ? { views: ships.views } : {}),
  } as any);
  await engine.syncSchemas();
  const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
  const rest = new RestServer(
    mockServer() as any, protocol, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    // i18nServiceProvider — the 14th constructor argument.
    opts.i18n !== undefined ? async () => opts.i18n as any : undefined,
  );
  rest.registerRoutes();
  const route = (method: string, path: string) => {
    const found = rest.getRoutes().find((r: any) => r.method === method && r.path === path);
    expect(found, `${method} ${path} is registered`).toBeDefined();
    return found!;
  };
  const resolve = route('GET', '/api/v1/forms/:slug');
  const submit = route('POST', '/api/v1/forms/:slug/submit');
  const get = async (slug = SLUG, headers: Record<string, string> = {}): Promise<Answer> => {
    const res = makeRes();
    await resolve.handler({ params: { slug }, query: {}, headers } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const post = async (slug = SLUG): Promise<Answer> => {
    const res = makeRes();
    await submit.handler({ params: { slug }, body: { name: 'Ada', email: 'ada@example.test' }, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const records = async () => ((await engine.find(OBJECT, {}, { context: { isSystem: true } })) as unknown[]).length;
  const install = async (id: string) => protocol.installPackage({
    manifest: {
      id, name: id.split('.').join('-'), version: '0.1.0', type: 'app',
      ...(id === PAIR ? { namespace: 'ftt_custom', dependencies: { [BASE]: '^1' } } : { dependencies: { [BASE]: '*' } }),
    },
  });
  const saveInto = async (type: 'view' | 'form', packageId: string | undefined, item: Record<string, unknown>, name = NAME) => {
    await protocol.saveMetaItem({ type, name, item, mode: 'draft', ...(packageId ? { packageId } : {}) });
    await protocol.publishMetaItem({ type, name, ...(packageId ? { packageId } : {}) });
  };
  /** A write the override gate refuses today, stored as a pre-gate save left it. */
  const saveBeforeTheGate = async (type: 'view' | 'form', packageId: string | undefined, item: Record<string, unknown>, name = NAME) => {
    protocol.overrideWriteVerdict = () => ({ verdict: 'not_concerned' });
    try {
      await saveInto(type, packageId, item, name);
    } finally {
      delete protocol.overrideWriteVerdict;
    }
  };
  /** A stored row as it exists at rest, written past every door (a body no door admits). */
  const seedRow = async (type: string, name: string, packageId: string | null, item: Record<string, unknown>) => {
    const now = new Date().toISOString();
    await engine.insert('sys_metadata', {
      id: `seed_${type}_${name}_${packageId ?? 'unbound'}`, type, name,
      package_id: packageId, state: 'active', metadata: JSON.stringify(item), checksum: hashSpec(item, type),
      version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } });
  };
  /**
   * A stored row as an 18 save left it, its history version included: written
   * by the store's own put, past the save door that refuses the old shapes on
   * 19 (ADR-0159 D7). The undo pins restore the version it records.
   */
  const seedSavedRow = async (type: string, name: string, packageId: string, item: Record<string, unknown>) => {
    await protocol.getOverlayRepo().put({ type, name }, item, { parentVersion: null, actor: null, packageId });
  };
  /** `GET /api/v1/meta/:type/:name` as `caller` (`systemPermissions`), or anonymous-free when `caller` is omitted. */
  const meta = async (type: string, name: string, caller?: { systemPermissions: string[] }, headers: Record<string, string> = {}): Promise<Answer> => {
    (rest as any).resolveExecCtx = async () => (caller ? { userId: 'u_reader', ...caller } : undefined);
    const item = route('GET', '/api/v1/meta/:type/:name');
    const res = makeRes();
    await item.handler({ method: 'GET', path: `/api/v1/meta/${type}/${name}`, params: { type, name }, query: {}, body: {}, headers } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  /** `GET /api/v1/meta/:type` as a caller who holds no capability. */
  const metaList = async (type: string): Promise<Answer> => {
    (rest as any).resolveExecCtx = async () => ({ userId: 'u_reader', systemPermissions: [] });
    const list = route('GET', '/api/v1/meta/:type');
    const res = makeRes();
    await list.handler({ method: 'GET', path: `/api/v1/meta/${type}`, params: { type }, query: {}, body: {}, headers: {} } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  return { engine, protocol, rest, get, post, records, install, saveInto, saveBeforeTheGate, seedRow, seedSavedRow, meta, metaList };
}

type Booted = Awaited<ReturnType<typeof boot>>;

/**
 * Registers {@link NOTE} as an object the pair ships: a container the pair
 * stores on it is on its own package's object, so its members are served as
 * `OBJECT.KEY`, the names a `form` item can take.
 */
async function pairShipsNote(b: Booted) {
  b.engine.registry.registerObject(NOTE as any, PAIR);
  await b.engine.syncSchemas();
}
const answered = (a: Answer) => [a.status, a.body?.code];

/** Both doors refuse with `404 FORM_NOT_FOUND`, and nothing was written. */
async function closedOnBothDoors(b: Booted, slug = SLUG) {
  const before = await b.records();
  expect(answered(await b.get(slug))).toEqual([404, 'FORM_NOT_FOUND']);
  expect(answered(await b.post(slug))).toEqual([404, 'FORM_NOT_FOUND']);
  expect(await b.records()).toBe(before);
}

/**
 * Both doors match the form: the resolve door serves it, and the submit door
 * gets past the match (the tenancy intake rule, which runs after the match,
 * answers for this bare fixture — ADR-0159 D6 rule 8).
 */
async function openOnBothDoors(b: Booted, slug = SLUG) {
  const served = await b.get(slug);
  expect(served.status, JSON.stringify(served.body)).toBe(200);
  expect(answered(await b.post(slug))).not.toEqual([404, 'FORM_NOT_FOUND']);
}

describe('[ADR-0159 D6] the form doors read both types: a withdrawal in either closes the form in both', () => {
  const engines: ObjectQL[] = [];
  const savedWritable = process.env.OS_METADATA_WRITABLE;
  beforeAll(() => {
    delete process.env.OS_METADATA_WRITABLE;
    // Pin 6 reads the boot report off console.error, so the REST log level is declared (check:rest-log-spy-declared).
    vi.stubEnv('OS_REST_LOG', 'info');
  });
  beforeEach(() => {
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
    else process.env.OS_METADATA_WRITABLE = savedWritable;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };

  it('CONTROL: an authored `form` item open in the base is served on both doors', async () => {
    const b = await booted({ forms: [formItem(true)] });
    const forms = ((await b.protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.name === NAME);
    expect(forms.map((f) => [f._packageId, f.sharing?.allowAnonymous])).toEqual([[BASE, true]]);
    await openOnBothDoors(b);
  });

  it('an old-shape form open in the base\'s code is read as no `form` item, and its doors answer 404 (ADR-0159 D7)', async () => {
    const b = await booted({ views: [container(true)] });
    // [ADR-0159 D7] On 19 the projection serves no content: the old shape in
    // booted code is served as no `form` item, and no door serves it.
    const forms = ((await b.protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.name === NAME);
    expect(forms).toEqual([]);
    await closedOnBothDoors(b);
  });

  it('pin 1 — withdrawn by a `view` override in `.custom`, open as an authored `form` item: closed three ways over (ablate together: the closed reading of a served old-shape row, the `form` half and the `view` half of the layer; any two of them alone leave it closed, and pin 3 carries the `view` half alone)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    // [ADR-0159 D7] The `view` override is a stored old-shape row: no door admits the shape on 19.
    await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
    await closedOnBothDoors(b);
  });

  it('pin 2 — the mirror on 19: a `form` override switched off over a base whose old-shape item serves no form stays closed (the `form` half is carried red by pin 5 for `form`, "narrowing only, the 19 twin" and "pin 2b, the 19 twin"; this pin stays green without it)', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem(false, overrides));
    await closedOnBothDoors(b);
  });

  it('pin 3 — withdrawn in a container\'s `formViews` entry, open as a `form` item named for the expansion (ablate: the projection step)', async () => {
    // One package authors both: an old-shape container whose `formViews.contact`
    // withdraws the form, and an open `form` item under the name that entry
    // expands to. The authored item shadows the projection for what is SERVED;
    // it never removes the withdrawal (rule 5).
    const b = await booted({ forms: [formItem(true)], views: [container(false)] });
    await closedOnBothDoors(b);
  });

  it('pin 4 — withdrawn in a body of the same name whose link names another slug: closed at the open definition\'s address (ablate: the whole-item match)', async () => {
    // The open definition is the base's old-shape form at SLUG; the effective
    // lists serve it alone. A dependent package's row of the same name keeps
    // its link on ANOTHER slug, switched off: the body of the name withdraws
    // the form, whatever slug it points at (rule 6).
    // [ADR-0159 D7] The open definition is the base's `form` item (the form its
    // code ships on 19); the dependent's row is a stored old-shape row.
    const b = await booted({ forms: [formItem(true)] });
    await b.install(DEPENDENT);
    await b.seedRow('view', NAME, DEPENDENT, viewItem(false, {}, OTHER_SLUG));
    const effective = ((await b.protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.name === NAME);
    expect(effective.map((f) => [f._packageId, f.sharing?.publicLink, f.sharing?.allowAnonymous])).toEqual([[BASE, `/forms/${SLUG}`, true]]);
    await closedOnBothDoors(b);
  });

  it.each(['form', 'view'] as const)('pin 5 — a per-package-layer withdrawal in `%s` closes the form (ablate: getMetaItemsPerPackage for that type)', async (type) => {
    // The base ships the name in the withdrawing row's own type, so the
    // effective list of that type serves the base's document alone and the
    // dependent's row sits in the per-package layer only.
    // [ADR-0159 D7] On 19 the base ships the form as a `form` item in both
    // cases; the dependent's `view` row is a stored old-shape row.
    const b = await booted({ forms: [formItem(true)] });
    await b.install(DEPENDENT);
    if (type === 'form') await b.seedRow('form', NAME, DEPENDENT, formItem(false));
    else await b.seedRow('view', NAME, DEPENDENT, viewItem(false));
    // The premise, for `view`: the effective read serves the base's open
    // form alone, and the withdrawing row sits in the per-package layer only.
    // (A dependent's `form` row under the base's name is sealed at the write
    // door; at rest the effective `form` read itself serves its withdrawal.)
    if (type === 'view') {
      const effective = ((await b.protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.name === NAME);
      expect(effective.map((f) => f.sharing?.allowAnonymous)).toEqual([true]);
    }
    await closedOnBothDoors(b);
  });

  it('pin 6 — an unreadable old-shape body closes the links it names, and says so once at error (ablate: rule 7)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    // A `viewKind: 'form'` item with no `config`: no door admits it, so it is a row at rest.
    await b.seedRow('view', `${OBJECT}.broken`, null, { name: `${OBJECT}.broken`, viewKind: 'form', sharing: sharing(true) });
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { lines.push(a.map(String).join(' ')); });
    try {
      const unreadable = await b.protocol.getUnreadableFormBodies();
      expect(unreadable.map((u: any) => [u.name, u.links])).toEqual([[`${OBJECT}.broken`, [SLUG]]]);
      await b.protocol.getUnreadableFormBodies();
    } finally {
      spy.mockRestore();
    }
    const said = lines.filter((l) => l.includes(`${OBJECT}.broken`));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(SLUG);
    // [ADR-0159 D7-c, card ⑤a item 3] …and names the read-only ceremony that lists the rows holding the major.
    expect(said[0]).toContain('`os migrate stored-forms`');
    await closedOnBothDoors(b);
  });

  it('pin 7 — replacement across the types: a `view` override with no link over an open authored `form` item closes the address (ablate: the cross-type resolution of D5)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await b.seedRow('view', NAME, PAIR, viewItem(null, overrides));
    await closedOnBothDoors(b);
  });

  it('pin 7, twin — a package-less `view` row with no link over an open authored `form` item closes the address', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.seedRow('view', NAME, null, viewItem(null));
    await closedOnBothDoors(b);
  });

  it('narrowing only: a form the base\'s old shape withdraws stays closed under an open `form` override', async () => {
    const b = await booted({ views: [container(false)] });
    await closedOnBothDoors(b);
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem(true, overrides));
    await closedOnBothDoors(b);
  });

  it('narrowing only, the 19 twin: a form the base\'s `form` item withdraws stays closed under an open `form` override (ablate: the `form` half)', async () => {
    const b = await booted({ forms: [formItem(false)] });
    await closedOnBothDoors(b);
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem(true, overrides));
    // The premise: the effective read serves the pair's open override at the
    // base's address, so the base's own document alone keeps the form closed.
    const served = ((await b.protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.name === NAME);
    expect(served.map((f) => [f._packageId, f.sharing?.allowAnonymous])).toEqual([[BASE, true]]);
    await closedOnBothDoors(b);
  });
});

describe('[ADR-0159 ruled question 3 = A] a `form` left open on an address another form holds is refused', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const SECOND = `${OBJECT}.second`;

  it('refuses a second open form on a held address with 409 FORM_ADDRESS_TAKEN, naming both forms', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    const err = await b.protocol.saveMetaItem({ type: 'form', name: SECOND, packageId: PAIR, mode: 'draft', item: { ...formItem(true), name: SECOND } })
      .then(() => undefined, (e: any) => e);
    expect(err).toMatchObject({ code: 'FORM_ADDRESS_TAKEN', status: 409 });
    expect(String(err.message)).toContain(NAME);
    expect(String(err.message)).toContain(SECOND);
  });

  it('a switched-off form that keeps its link still holds the address', async () => {
    const b = await booted({ forms: [formItem(false)] });
    await b.install(PAIR);
    await expect(b.protocol.saveMetaItem({ type: 'form', name: SECOND, packageId: PAIR, mode: 'draft', item: { ...formItem(true), name: SECOND } }))
      .rejects.toMatchObject({ code: 'FORM_ADDRESS_TAKEN', status: 409 });
  });

  it('CONTROL: a save that leaves the form closed is never refused', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await expect(b.saveInto('form', PAIR, { ...formItem(false), name: SECOND }, SECOND)).resolves.toBeUndefined();
  });
});

describe('[ADR-0159 D5] the `form` writes: the old-shape row goes with the save; a list of the name stays', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  /** The pair's ACTIVE stored `view` rows of the name, read off the store itself. */
  const storedViews = async (b: Booted, name = NAME) => {
    const rows = (await b.engine.find('sys_metadata', { where: { type: 'view', name, package_id: PAIR, state: 'active' } }, { context: { isSystem: true } })) as any[];
    return rows.map((r) => (typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata));
  };

  it('a `form` save at a package removes that package\'s old-shape row of the name, in the same write', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    // [ADR-0159 D7] The pair's old-shape row is stored as an 18 save left it.
    await b.seedRow('view', NAME, PAIR, viewItem(true, { ...overrides, label: 'Old shape' }));
    expect((await storedViews(b)).length).toBe(1);
    await b.saveInto('form', PAIR, formItem(true, { ...overrides, label: 'New type' }));
    expect(await storedViews(b)).toEqual([]);
    const served = await b.get();
    expect(served.status, JSON.stringify(served.body)).toBe(200);
    expect(JSON.stringify(served.body)).toContain('New type');
  });

  it('a `form` write leaves a list row of the same name untouched', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    const list = { name: NAME, object: OBJECT, viewKind: 'list', label: 'A list', config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } };
    await b.saveBeforeTheGate('view', PAIR, list);
    await b.saveInto('form', PAIR, formItem(true, overrides));
    expect((await storedViews(b)).map((v) => v.viewKind)).toEqual(['list']);
  });
});

describe('[ADR-0159 D5] a package-less list at the name a read-only package authors as a `form` is refused', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const list = { name: NAME, object: OBJECT, viewKind: 'list', label: 'A list', config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } };

  it('refuses the save of a list item with 400 VALIDATION_ERROR, naming the package', async () => {
    const b = await booted({ forms: [formItem(true)] });
    const err = await b.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', item: list }).then(() => undefined, (e: any) => e);
    expect(err).toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    expect(String(err.message)).toContain(BASE);
  });

  it('refuses a container whose expansion writes a list at the name', async () => {
    const b = await booted({ forms: [{ ...formItem(true), name: `${OBJECT}.all`, sharing: undefined }] });
    // A package-less container on the package's object expands under its own
    // name: its bare `list` is `<object>.<container name>`, here the form's.
    const listContainer = { name: 'all', object: OBJECT, list: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } };
    await expect(b.protocol.saveMetaItem({ type: 'view', name: 'all', mode: 'draft', item: listContainer }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('refuses the publish of a list draft saved before the gate', async () => {
    const b = await booted({ forms: [formItem(true)] });
    // [#38174] The package-less draft a pre-gate save left is seeded straight
    // into the store: a package-less create is refused (ADR-0070 D1).
    const now = new Date().toISOString();
    await b.engine.insert('sys_metadata', {
      id: `seed_view_${NAME}_draft_unbound`, type: 'view', name: NAME,
      package_id: null, state: 'draft', metadata: JSON.stringify(list), checksum: hashSpec(list, 'view'),
      version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } });
    await expect(b.protocol.publishMetaItem({ type: 'view', name: NAME }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('CONTROL: a form-carrying view at the name is not a list, and the same list in an app of the environment\'s own is admitted', async () => {
    const b = await booted({ forms: [formItem(true)] });
    const err = await b.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', item: viewItem(true) }).then(() => undefined, (e: any) => e);
    expect(err?.code).not.toBe('VALIDATION_ERROR');
    await b.install(DEPENDENT);
    const other = await b.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', packageId: DEPENDENT, item: list }).then(() => undefined, (e: any) => e);
    expect(other?.code).not.toBe('VALIDATION_ERROR');
  });
});

describe('[ADR-0159 D7-b, measure first] does a write door admit a declared override that carries no form at a form\'s name?', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  const listOverride = { name: NAME, object: OBJECT, viewKind: 'list', ...overrides, config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } };
  const measure = async (ships: { forms?: unknown[]; views?: unknown[] }) => {
    const b = await boot(ships);
    engines.push(b.engine);
    await b.install(PAIR);
    const outcome = await b.saveInto('view', PAIR, listOverride).then(() => 'admitted', (e: any) => `${e.status} ${e.code}`);
    return { b, outcome };
  };

  it('over a base that authors the name as a `form` item: refused, 403 NOT_OVERRIDABLE (the base ships no `view` there)', async () => {
    expect((await measure({ forms: [formItem(true)] })).outcome).toBe('403 NOT_OVERRIDABLE');
  });

  it('over a base that ships the form as an old shape: ADMITTED, and the stored list closes the base\'s address (D7-b, rule 11)', async () => {
    const { b, outcome } = await measure({ views: [container(true)] });
    expect(outcome).toBe('admitted');
    await closedOnBothDoors(b);
  });
});

/** The pair's (or `packageId`'s) ACTIVE stored rows of `type` at `name`, as the store holds them: metadata bytes and checksum. */
async function rawRows(b: Booted, type: string, name: string, packageId: string | null) {
  const rows = (await b.engine.find('sys_metadata', { where: { type, name, state: 'active' } }, { context: { isSystem: true } })) as any[];
  return rows
    .filter((r) => (r.package_id ?? null) === packageId)
    .map((r) => ({ metadata: typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata), checksum: r.checksum }));
}

/** The newest version the history holds for `(type, name)` at `packageId`. */
async function newestVersion(b: Booted, type: string, name: string): Promise<number> {
  const history: any = await b.protocol.historyMetaItem({ type, name });
  return Math.max(...(history.events as any[]).map((e) => Number(e.version)).filter((v) => Number.isFinite(v)));
}

const LIST = { name: NAME, object: OBJECT, viewKind: 'list', label: 'A list', config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } };
/** A container on {@link OBJECT} whose bare `list` expands to `<object>.<container name>`. */
const listContainer = (name: string) => ({ name, object: OBJECT, list: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } });

describe('[ADR-0159 D6, D5] the `form` half of the layer, served rows only, and the closed reading', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const servedAt = async (b: Booted) => ((await b.protocol.getMetaItems({ type: 'form' })).items as any[])
    .filter((f) => f?.name === NAME)
    .map((f) => [f._packageId ?? null, f.sharing?.allowAnonymous ?? null]);

  it('pin 2b — the `form` half alone: the base authors the form switched off with its link kept, and a dependent\'s old-shape row of the name stands open on that link (ablate: the `form` half of the layer)', async () => {
    const b = await booted({ forms: [formItem(false)] });
    await b.install(DEPENDENT);
    await b.seedRow('view', NAME, DEPENDENT, viewItem(true));
    // The premise: the only body that withdraws the name is the base's `form`
    // item: no `view` body does. [ADR-0159 D7] On 19 the projection serves no
    // content, so the open old shape is no served `form` candidate, and the
    // served `view` list holds lists only.
    expect(await servedAt(b)).toEqual([[BASE, false]]);
    const views = ((await b.protocol.getMetaItems({ type: 'view' })).items as any[]).filter((v) => v?.name === NAME);
    expect(views).toEqual([]);
    await closedOnBothDoors(b);
  });

  it('pin 2b, the 19 twin — the `form` half alone: the base authors the form switched off with its link kept, and a dependent\'s stored `form` row of the name stands open on that link (ablate: the `form` half of the layer)', async () => {
    // [ADR-0159 D7] The original pin's open row is an old shape, which serves
    // no form on 19; here the dependent's open row is a stored `form` row, so
    // the base's `form` item is the only body that withdraws the name.
    const b = await booted({ forms: [formItem(false)] });
    await b.install(DEPENDENT);
    await b.seedRow('form', NAME, DEPENDENT, formItem(true));
    const views = ((await b.protocol.getMetaItems({ type: 'view' })).items as any[]).filter((v) => v?.name === NAME);
    expect(views).toEqual([]);
    await closedOnBothDoors(b);
  });

  it('pin 2b, twin — a package-less old-shape row open over the base\'s switched-off `form` item: the base\'s own document still withdraws it', async () => {
    const b = await booted({ forms: [formItem(false)] });
    await b.seedRow('view', NAME, null, viewItem(true));
    await closedOnBothDoors(b);
  });

  it('served rows only — a writable package\'s own list beside a package-less open old shape of the name: 404 before and after (ablate: project every stored `view` row)', async () => {
    const b = await booted({});
    await b.install(DEPENDENT);
    await b.saveInto('view', DEPENDENT, LIST);
    await b.seedRow('view', NAME, null, viewItem(true));
    await closedOnBothDoors(b);
  });

  it('served rows only, at the address — a read-only package\'s open `form` item under a package-less row whose form has no link: 404 before and after a list of the name is saved beside it (ablate: take the served rows from the effective `view` list)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.seedRow('view', NAME, null, viewItem(null));
    await closedOnBothDoors(b);
    await b.install(DEPENDENT);
    await b.saveInto('view', DEPENDENT, LIST);
    await b.install(PAIR);
    await b.saveInto('view', PAIR, LIST);
    await closedOnBothDoors(b);
  });

  it('the closed reading — a stored package-less list at the name keeps both doors at 404 at the package\'s address (ablate: fall through to the package\'s source `form` item)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await openOnBothDoors(b);
    await b.seedRow('view', NAME, null, LIST);
    await closedOnBothDoors(b);
  });

  it('the closed reading — so does a stored package-less container whose expansion writes a list at the name', async () => {
    const ALL = `${OBJECT}.all`;
    const b = await booted({ forms: [{ ...formItem(true), name: ALL }] });
    await openOnBothDoors(b);
    await b.seedRow('view', 'all', null, listContainer('all'));
    await closedOnBothDoors(b);
  });
});

describe('[ADR-0159 D5, card ② item 5] the bound: a package-less list at the form\'s name is refused, the saves beside it are admitted', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const ALL = `${OBJECT}.all`;
  const refused = async (p: Promise<unknown>) => {
    const err: any = await p.then(() => undefined, (e: any) => e);
    expect(err, 'refused').toBeDefined();
    expect([err.status, err.code]).toEqual([400, 'VALIDATION_ERROR']);
  };

  it('refused where the base\'s pair cannot be ensured too; the list saved into an app of the environment\'s own and into the pair as its own item saves; after all of them the doors serve the package\'s form (ablate: the bound; the expansion half)', async () => {
    const b = await booted({ forms: [formItem(true), { ...formItem(true, {}, OTHER_SLUG), name: ALL }] });
    await refused(b.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', item: LIST }));
    await refused(b.protocol.saveMetaItem({ type: 'view', name: 'all', mode: 'draft', item: listContainer('all') }));
    // Another package holds the namespace the pair would take: the ensure door refuses to form it.
    await b.protocol.installPackage({ manifest: { id: 'com.default.squatter37086', name: 'squatter', version: '0.1.0', type: 'app', namespace: 'ftt_custom' } });
    const ensured = await b.protocol.ensureCustomizationPackage({ basePackageId: BASE }).then(() => 'ensured', (e: any) => e.status);
    expect(ensured).not.toBe('ensured');
    await refused(b.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', item: LIST }));
    await refused(b.protocol.saveMetaItem({ type: 'view', name: 'all', mode: 'draft', item: listContainer('all') }));
    expect(await rawRows(b, 'view', NAME, null)).toEqual([]);
    expect(await rawRows(b, 'view', 'all', null)).toEqual([]);
    await openOnBothDoors(b);
    await openOnBothDoors(b, OTHER_SLUG);
  });

  it('…and with the pair ensurable: the list into an app of the environment\'s own and into the pair as its own item saves, and the doors still serve the package\'s form', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(DEPENDENT);
    await expect(b.saveInto('view', DEPENDENT, LIST)).resolves.toBeUndefined();
    await b.install(PAIR);
    await expect(b.saveInto('view', PAIR, LIST)).resolves.toBeUndefined();
    await refused(b.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', item: LIST }));
    await openOnBothDoors(b);
  });
});

describe('[ADR-0159 D5, D6 rule 9, card ② items 2, 5 and 7] the `form` write doors', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const SECOND = `${OBJECT}.second`;
  const THIRD = `${OBJECT}.third`;
  const failure = (p: Promise<unknown>) => p.then(() => undefined, (e: any) => e);

  it('rule 9 — an organization-scoped `form` save is refused under every posture (here over a base whose old shape serves no form), as is the `view` save over a withdrawn `form` item: nothing is written, and both doors stay closed', async () => {
    // A form withdrawn in `form`, an organization-scoped `view` save that would leave it open…
    const a = await booted({ forms: [formItem(false)] });
    const viewErr = await failure(a.protocol.saveMetaItem({ type: 'view', name: NAME, mode: 'draft', item: viewItem(true), organizationId: 'org_a' } as any));
    expect([viewErr?.status, viewErr?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
    // …and the mirror: withdrawn in an old shape, an organization-scoped `form` save.
    const b = await booted({ views: [container(false)] });
    const formErr = await failure(b.protocol.saveMetaItem({ type: 'form', name: NAME, mode: 'draft', item: formItem(true), organizationId: 'org_a' } as any));
    expect([formErr?.status, formErr?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
    expect(await rawRows(a, 'view', NAME, null)).toEqual([]);
    expect((await b.engine.find('sys_metadata', { where: { type: 'form' } }, { context: { isSystem: true } }) as any[]).length).toBe(0);
    await closedOnBothDoors(a);
    await closedOnBothDoors(b);
  });

  it('a `form` override of a name the base ships in neither type is refused `declared_package_ships_no_such_item` (ablate: the projection half of the gate\'s "ships" read; the CONTROL below is then refused)', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    const verdicts: any[] = [];
    const real = b.protocol.overrideWriteVerdict.bind(b.protocol);
    b.protocol.overrideWriteVerdict = (...a: any[]) => { const v = real(...a); verdicts.push(v); return v; };
    const NOWHERE = `${OBJECT}.nowhere`;
    const err = await failure(b.protocol.saveMetaItem({ type: 'form', name: NOWHERE, packageId: PAIR, mode: 'draft', item: { ...formItem(null, overrides), name: NOWHERE } }));
    expect([err?.status, err?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
    expect(verdicts.map((v) => v.rule)).toContain('declared_package_ships_no_such_item');
    // CONTROL: the same override of the name the base ships as an old shape is admitted.
    verdicts.length = 0;
    await expect(b.saveInto('form', PAIR, formItem(false, overrides))).resolves.toBeUndefined();
    expect(verdicts.map((v) => v.verdict)).toContain('admit');
    await closedOnBothDoors(b);
  });

  it('an old-shape `view` write on a taken slug is refused for its shape, never as a taken address, and nothing is stored (ADR-0159 D7)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(DEPENDENT);
    // [ADR-0159 D7] On 19 the `view` door admits no form: the write is refused
    // by the spec check, not by the address check a `form` write meets.
    const err = await failure(b.protocol.saveMetaItem({ type: 'view', name: SECOND, packageId: DEPENDENT, mode: 'draft', item: viewItem(true, { name: SECOND }, SLUG) }));
    expect([err?.status, err?.code]).toEqual([422, 'INVALID_METADATA']);
    expect(await rawRows(b, 'view', SECOND, DEPENDENT)).toEqual([]);
  });

  it('publish — a `form` draft left open on an address another form took after the draft was saved is refused 409 FORM_ADDRESS_TAKEN, naming both forms, and nothing is promoted', async () => {
    const b = await booted({});
    await b.install(PAIR);
    await b.protocol.saveMetaItem({ type: 'form', name: SECOND, packageId: PAIR, mode: 'draft', item: { ...formItem(true), name: SECOND } });
    await b.saveInto('form', PAIR, { ...formItem(true), name: THIRD }, THIRD);
    const err = await failure(b.protocol.publishMetaItem({ type: 'form', name: SECOND, packageId: PAIR }));
    expect([err?.status, err?.code]).toEqual([409, 'FORM_ADDRESS_TAKEN']);
    expect(String(err.message)).toContain(SECOND);
    expect(String(err.message)).toContain(THIRD);
    expect(await rawRows(b, 'form', SECOND, PAIR)).toEqual([]);
  });

  it('publish CONTROL — the same draft, its address free, is promoted', async () => {
    const b = await booted({});
    await b.install(PAIR);
    await b.protocol.saveMetaItem({ type: 'form', name: SECOND, packageId: PAIR, mode: 'draft', item: { ...formItem(true), name: SECOND } });
    await expect(b.protocol.publishMetaItem({ type: 'form', name: SECOND, packageId: PAIR })).resolves.toBeDefined();
    expect((await rawRows(b, 'form', SECOND, PAIR)).length).toBe(1);
    await openOnBothDoors(b);
  });

  it('restore — a rollback to a version open on an address another form holds now is refused 409 FORM_ADDRESS_TAKEN, and the row stays as it is; CONTROL: the address free, it is restored', async () => {
    const run = async (holderTakesIt: boolean) => {
      const b = await booted({});
      await b.install(PAIR);
      await b.saveInto('form', PAIR, { ...formItem(true), name: SECOND }, SECOND);
      const openVersion = await newestVersion(b, 'form', SECOND);
      await b.saveInto('form', PAIR, { ...formItem(null), name: SECOND }, SECOND);
      if (holderTakesIt) await b.saveInto('form', PAIR, { ...formItem(true), name: THIRD }, THIRD);
      const before = await rawRows(b, 'form', SECOND, PAIR);
      const outcome = await b.protocol.rollbackMetaItem({ type: 'form', name: SECOND, toVersion: openVersion })
        .then(() => 'restored', (e: any) => e);
      return { b, outcome, before };
    };
    const taken = await run(true);
    expect([taken.outcome?.status, taken.outcome?.code]).toEqual([409, 'FORM_ADDRESS_TAKEN']);
    expect(String(taken.outcome.message)).toContain(THIRD);
    expect(await rawRows(taken.b, 'form', SECOND, PAIR)).toEqual(taken.before);
    const free = await run(false);
    expect(free.outcome).toBe('restored');
    await openOnBothDoors(free.b);
  });
});

describe('[ADR-0159 D5] a `form` save, reset and delete: the old-shape row of the address goes in the same transaction, a list of the name stays byte-equal', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const failure = (p: Promise<unknown>) => p.then(() => undefined, (e: any) => e);

  it('a list row of the name stays byte-equal across the `form` draft save, its publish and its reset (ablate: the form-content test of the old-shape row removal)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await b.saveInto('view', PAIR, LIST);
    const list = await rawRows(b, 'view', NAME, PAIR);
    expect(list.length).toBe(1);
    await b.protocol.saveMetaItem({ type: 'form', name: NAME, packageId: PAIR, mode: 'draft', item: formItem(false, overrides) });
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(list);
    await b.protocol.publishMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(list);
    const reset: any = await b.protocol.deleteMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(reset.success).toBe(true);
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(list);
  });

  it('…and across the `form` delete of an override whose base ships the form as an old shape', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    await b.saveBeforeTheGate('view', PAIR, LIST);
    const list = await rawRows(b, 'view', NAME, PAIR);
    await b.saveInto('form', PAIR, formItem(false, overrides));
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(list);
    await b.protocol.deleteMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(list);
  });

  it('a `form` reset at the pair removes the pair\'s old-shape row of the name', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem(false, overrides));
    await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
    expect((await rawRows(b, 'view', NAME, PAIR)).length).toBe(1);
    await b.protocol.deleteMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    await openOnBothDoors(b);
  });

  it('a `form` delete at the pair removes the pair\'s old-shape row of the name', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem(false, overrides));
    await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
    expect((await rawRows(b, 'view', NAME, PAIR)).length).toBe(1);
    await b.protocol.deleteMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    await openOnBothDoors(b);
  });

  it('a stored container is re-saved without the member the `form` write names, its lists byte-equal', async () => {
    const b = await booted({});
    await b.install(PAIR);
    await pairShipsNote(b);
    await b.seedRow('view', 'intake', PAIR, intakeContainer(NOTE_OBJECT, NOTE_SLUG));
    const [before] = await rawRows(b, 'view', 'intake', PAIR);
    expect(JSON.parse(before.metadata).formViews?.contact).toBeDefined();
    await b.saveInto('form', PAIR, noteForm(false), NOTE_FORM);
    const [after] = await rawRows(b, 'view', 'intake', PAIR);
    expect(after).toBeDefined();
    const was = JSON.parse(before.metadata);
    const now = JSON.parse(after.metadata);
    expect(now.formViews).toBeUndefined();
    expect(JSON.stringify(now.list)).toBe(JSON.stringify(was.list));
  });

  it('a `form` write removes only the old-shape row that carries that form: a stored container whose member is served under another name stays as it was across the save, the publish and the reset, and the address stays closed (ablate: the `form` read\'s naming in the old-shape row removal)', async () => {
    const b = await booted({ views: [intakeMemberContainer(true)] });
    await b.install(PAIR);
    // Stored before the gate: on the base's object the pair's `formViews.contact`
    // is served as `OBJECT.intake.contact`, switched off over the base's form of
    // that name.
    await b.seedRow('view', 'intake', PAIR, intakeContainer(OBJECT));
    await closedOnBothDoors(b);
    const before = await rawRows(b, 'view', 'intake', PAIR);
    expect(before.length).toBe(1);
    // A form of another name, the one the member's key spells under the object alone.
    await b.protocol.saveMetaItem({ type: 'form', name: NAME, packageId: PAIR, mode: 'draft', item: formItem(false, {}, OTHER_SLUG) });
    expect(await rawRows(b, 'view', 'intake', PAIR)).toEqual(before);
    await b.protocol.publishMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(await rawRows(b, 'view', 'intake', PAIR)).toEqual(before);
    await closedOnBothDoors(b);
    await closedOnBothDoors(b, OTHER_SLUG);
    const reset: any = await b.protocol.deleteMetaItem({ type: 'form', name: NAME, packageId: PAIR });
    expect(reset.success).toBe(true);
    expect(await rawRows(b, 'view', 'intake', PAIR)).toEqual(before);
    await closedOnBothDoors(b);
  });

  it('CONTROL: the `form` write of the name a stored container\'s member is served under re-saves the container without it, and the form is served as written', async () => {
    const b = await booted({});
    await b.install(PAIR);
    await pairShipsNote(b);
    await b.seedRow('view', 'intake', PAIR, intakeContainer(NOTE_OBJECT, NOTE_SLUG));
    await closedOnBothDoors(b, NOTE_SLUG);
    await b.saveInto('form', PAIR, noteForm(true), NOTE_FORM);
    const [after] = await rawRows(b, 'view', 'intake', PAIR);
    expect(JSON.parse(after.metadata).formViews).toBeUndefined();
    await openOnBothDoors(b, NOTE_SLUG);
  });

  it('a `form` write that fails leaves both rows as they were', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await b.seedRow('view', NAME, PAIR, viewItem(true, overrides));
    const view = await rawRows(b, 'view', NAME, PAIR);
    await b.protocol.saveMetaItem({ type: 'form', name: NAME, packageId: PAIR, mode: 'draft', item: formItem(false, overrides) });
    // The old-shape row's removal, the second write of the transaction, fails.
    const realRepo = b.protocol.getOverlayRepo.bind(b.protocol);
    b.protocol.getOverlayRepo = (...a: any[]) => {
      const repo = realRepo(...a);
      return new Proxy(repo, {
        get(target, prop, receiver) {
          if (prop === 'delete') {
            return async (ref: any, ...rest: any[]) => {
              if (ref?.type === 'view') throw new Error('the old-shape removal failed');
              return target.delete(ref, ...rest);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
    let err: any;
    try {
      err = await failure(b.protocol.publishMetaItem({ type: 'form', name: NAME, packageId: PAIR }));
    } finally {
      b.protocol.getOverlayRepo = realRepo;
    }
    expect(String(err?.message)).toContain('the old-shape removal failed');
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(view);
  });
});

describe('[ADR-0159 card ② item 2, D5, ADR-0029 D9.2a] the `/meta/form` read: its audience, one definition per address, the override\'s own text', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }, opts: { i18n?: unknown } = {}): Promise<Booted> => {
    const b = await boot(ships, opts);
    engines.push(b.engine);
    return b;
  };
  const CAP = 'ftt.legal_desk';
  const holder = { systemPermissions: [CAP] };
  const stranger = { systemPermissions: [] as string[] };
  // The first served `view` read in a worker loads `@objectstack/lint` cold
  // (metadata-diagnostics.ts attaches its lint warnings lazily, the cause
  // meta-qualified-item-route.test.ts records): ~1s of this file's first such
  // read on an idle box, past 5s on a loaded CI runner. It is a one-off load of
  // the worker, not part of the read a test below asserts on, so the load is
  // taken here, once, and each test's budget is for its own reads.
  beforeAll(async () => {
    const b = await booted({});
    // A stored list: the served by-name `view` read serves lists only on 19 (ADR-0159 D7).
    await b.seedRow('view', NAME, null, LIST);
    expect((await b.meta('view', NAME, holder)).status).toBe(200);
  });

  it('a stored old-shape item of the form\'s name, gated by an audience, is served on neither `/api/v1/meta/view/NAME` nor `/api/v1/meta/form/NAME`, to a stranger or to its holder (ADR-0159 D7)', async () => {
    // A view item's own audience gate travels with the form it projects. On
    // this tree only a row at rest carries one on a form (the `view` write
    // door refuses an item-level `requiredPermissions`, and a form body
    // declares none), so the row is seeded as stored.
    const b = await booted({});
    await b.seedRow('view', NAME, null, viewItem(true, { requiredPermissions: [CAP] }));
    // [ADR-0159 D7] On 19 the served `view` read holds lists only and the
    // projection serves no content: the stored item is served on neither read,
    // and the stranger learns no more than the holder.
    const code = (a: Answer) => a.body?.error?.code ?? a.body?.code;
    for (const caller of [stranger, holder]) {
      const view = await b.meta('view', NAME, caller);
      const form = await b.meta('form', NAME, caller);
      expect([view.status, code(view)], JSON.stringify(view.body)).toEqual([404, 'RESOURCE_NOT_FOUND']);
      expect([form.status, code(form)]).toEqual([view.status, code(view)]);
      expect(JSON.stringify(view.body)).not.toContain('Contact us');
      expect(JSON.stringify(form.body)).not.toContain('Contact us');
    }
  });

  it('one definition per address: a package-less stored `form` row over a base that ships the form as an old shape is listed once, at the base\'s address, with the row\'s body (D5 served-row order)', async () => {
    const b = await booted({ views: [container(true)] });
    await b.seedRow('form', NAME, null, formItem(false, { label: 'Package-less row' }));
    const listed = ((await b.protocol.getMetaItems({ type: 'form' })).items as any[]).filter((f) => f?.name === NAME);
    expect(listed.map((f) => [f._packageId, f.label, f._formDefinedIn ?? null])).toEqual([[BASE, 'Package-less row', null]]);
    const byName: any = await b.protocol.getMetaItem({ type: 'form', name: NAME });
    expect(byName.item?.label).toBe('Package-less row');
    // Fail-closed as before: the row switches the form off.
    await closedOnBothDoors(b);
  });

  it('an override\'s own changed text outranks the base\'s catalog on `/meta/form` and on the public door; text it kept is translated (ablate: the `form` row of PACKAGED_BASE_ACCESSORS)', async () => {
    const BUNDLE: Record<string, any> = {
      en: {},
      de: { forms: { [NAME]: { title: 'Kontaktieren Sie uns' } } },
    };
    const i18n = { getLocales: () => ['en', 'de'], getTranslations: (l: string) => BUNDLE[l], getDefaultLocale: () => 'en' };
    const de = { 'accept-language': 'de' };
    const b = await booted({ forms: [formItem(true, { title: 'Contact us' })] }, { i18n });
    // CONTROL: the base's own title is translated.
    expect((await b.get(SLUG, de)).body?.form?.title).toBe('Kontaktieren Sie uns');
    await b.install(PAIR);
    await b.saveInto('form', PAIR, formItem(true, { ...overrides, title: 'Write to us' }));
    const door = await b.get(SLUG, de);
    expect(door.status, JSON.stringify(door.body)).toBe(200);
    expect(door.body?.form?.title).toBe('Write to us');
    const read = await b.meta('form', NAME, stranger, de);
    expect(read.status, JSON.stringify(read.body)).toBe(200);
    expect(JSON.stringify(read.body)).toContain('Write to us');
    expect(JSON.stringify(read.body)).not.toContain('Kontaktieren Sie uns');
    // An override that keeps the base's title is served the translation.
    await b.saveInto('form', PAIR, formItem(true, { ...overrides, title: 'Contact us' }));
    expect((await b.get(SLUG, de)).body?.form?.title).toBe('Kontaktieren Sie uns');
  });
});

/**
 * [ADR-0159 D5, card ② "Done when"] What the old shapes serve, held byte-equal
 * with a fixture TAKEN BEFORE the `form` type: `form-old-shape-before.json` was
 * written by these same fixtures run against the tree under this change (the
 * rename-only head `cb854ea4d`, which serves no `form` type), and is never
 * regenerated from this tree.
 */
const BEFORE: Record<string, Answer> = JSON.parse(readFileSync(new URL('./form-old-shape-before.json', import.meta.url), 'utf8'));
/**
 * An answer as the wire carries it: a JSON round trip (an `undefined` member is
 * not on the wire), with each `changedAt` stamp written as `TIME` — the clock
 * a row was saved at is the one value two runs cannot share. The keys stay:
 * which items carry a stamp is part of the answer.
 */
const wire = (answer: unknown): unknown => JSON.parse(JSON.stringify(answer), function (key, value) {
  return key !== 'changedAt' || value === null || typeof value !== 'object'
    ? value
    : Object.fromEntries(Object.keys(value).map((name) => [name, 'TIME']));
});
const LEAD = { name: 'ftt_lead', label: 'Lead', fields: { name: { name: 'name', type: 'text' as const, label: 'Name' }, email: { name: 'email', type: 'text' as const, label: 'Email' } } };
/** The three old shapes: a container's `form`, a `formViews` entry, and (stored) a `viewKind: 'form'` item. */
const threeShapes = () => ({
  views: [{
    object: OBJECT,
    form: { type: 'simple', sections: [{ fields: ['name'] }], sharing: sharing(true, 'whole-37086'), data: { provider: 'object', object: OBJECT } },
    formViews: { contact: { ...body(true), data: { provider: 'object', object: OBJECT } } },
  }],
});
const STANDALONE = `${OBJECT}.standalone`;
/** A container on {@link OBJECT} whose `formViews` entry binds ANOTHER object through `data.object`. */
const otherObjectForm = () => ({
  objects: [LEAD],
  views: [{ object: OBJECT, formViews: { contact: { ...body(true), data: { provider: 'object', object: 'ftt_lead' } } } }],
});

describe('[ADR-0159 D5] the old shapes answer what they answered before the type (fixture taken before the change)', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });

  it('a stack that authors the three old shapes: `GET /api/v1/meta/view` serves the fixture\'s lists only, and no form is served as a `form` item (ADR-0159 D7)', async () => {
    const b = await boot(threeShapes());
    engines.push(b.engine);
    // [ADR-0159 D7] The standalone item is a stored old-shape row: no door admits the shape on 19.
    await b.seedRow('view', STANDALONE, null, { ...viewItem(true, {}, 'standalone-37086'), name: STANDALONE });
    const list = await b.metaList('view');
    // [ADR-0159 D7] On 19 the served `view` list holds lists only: the
    // fixture's answer with its form items (all three of them) left out.
    const fixture = BEFORE['meta-view-list'];
    const fixtureForms = (fixture.body.items as any[]).filter((v) => v?.viewKind === 'form');
    expect(fixtureForms.map((v) => v.name).sort()).toEqual([NAME, `${OBJECT}.form`, STANDALONE].sort());
    expect(wire(list)).toEqual({ status: fixture.status, body: { type: fixture.body.type, items: (fixture.body.items as any[]).filter((v) => v?.viewKind !== 'form') } });
    // …and the projection serves no content: none of them is a `form` item.
    expect((await b.protocol.getMetaItems({ type: 'form' })).items).toEqual([]);
  });

  it('an old-shape form in the base\'s code whose `data.object` differs from its container\'s object is served on neither door (ADR-0159 D7)', async () => {
    const b = await boot(otherObjectForm());
    engines.push(b.engine);
    // [ADR-0159 D7] On 19 the projection serves no content: the fixture's
    // 200 resolve is not served, and nothing is written.
    await closedOnBothDoors(b);
  });
});

describe('[ADR-0159 D5, ADR-0067 D2 and D3] the undo of a `form` publish puts back the old-shape row the publish removed', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const SECOND = `${OBJECT}.second`;
  const NEW_SLUG = 'renamed-37086';
  /**
   * The base ships the form in an old-shape container, open on {@link SLUG}; the pair
   * stores its own old-shape row of the name with the form switched off.
   */
  const pairWithItsOwnOldShapeRow = async (canRollBack: boolean): Promise<Booted> => {
    const b = await boot({ forms: [formItem(true)] }, { canRollBack });
    engines.push(b.engine);
    expect(engineCanRollBackOf(b)).toBe(canRollBack);
    await b.install(PAIR);
    await b.seedSavedRow('view', NAME, PAIR, viewItem(false, overrides));
    await closedOnBothDoors(b);
    return b;
  };
  const engineCanRollBackOf = (b: Booted) => (b.protocol as any).engine?.getDriverByName?.((b.protocol as any).engine?.getDefaultDriverName?.())?.supports?.transactionsUnsupported !== true;
  /** Two `form` drafts in the pair: the form of the name on {@link NEW_SLUG}, and a second form on `secondSlug`. */
  const twoFormDrafts = async (b: Booted, secondSlug: string) => {
    await b.protocol.saveMetaItem({ type: 'form', name: NAME, packageId: PAIR, mode: 'draft', item: formItem(true, overrides, NEW_SLUG) });
    await b.protocol.saveMetaItem({ type: 'form', name: SECOND, packageId: PAIR, mode: 'draft', item: { ...formItem(true, {}, secondSlug), name: SECOND } });
  };

  it('a package publish refused part-way on an engine that cannot roll back leaves the old-shape row as it was (ablate: the restore of the removed rows in the undo)', async () => {
    const b = await pairWithItsOwnOldShapeRow(false);
    const before = await rawRows(b, 'view', NAME, PAIR);
    expect(before.length).toBe(1);
    // Both drafts take the same new link: each passes the judging pass, and the
    // second is refused once the first holds the link, after its promotion.
    await twoFormDrafts(b, NEW_SLUG);
    const answer: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
    expect(answer.success).toBe(false);
    expect(answer.failed.map((f: any) => [f.name, f.code])).toContainEqual([SECOND, 'FORM_ADDRESS_TAKEN']);
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual(before);
    await closedOnBothDoors(b);
    await closedOnBothDoors(b, NEW_SLUG);
  });

  it('CONTROL: the same package publish with the second form on another link is published, and the form\'s promotion removes the old-shape row', async () => {
    const b = await pairWithItsOwnOldShapeRow(false);
    await twoFormDrafts(b, OTHER_SLUG);
    const answer: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
    expect(answer.success, JSON.stringify(answer.failed)).toBe(true);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    expect((await rawRows(b, 'form', NAME, PAIR)).length).toBe(1);
    await openOnBothDoors(b, NEW_SLUG);
  });

  for (const canRollBack of [false, true]) {
    it(`a commit revert puts back the old-shape row the commit's \`form\` publish removed, at its version (${canRollBack ? 'an engine that can roll back' : 'an engine that cannot roll back'}; ablate: the removed rows in the commit plan)`, async () => {
      const b = await pairWithItsOwnOldShapeRow(canRollBack);
      const before = await rawRows(b, 'view', NAME, PAIR);
      await b.protocol.saveMetaItem({ type: 'form', name: NAME, packageId: PAIR, mode: 'draft', item: formItem(false, overrides) });
      const published: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
      expect(published.success, JSON.stringify(published.failed)).toBe(true);
      expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
      const reverted: any = await b.protocol.revertCommit({ commitId: published.commitId, packageId: PAIR });
      expect(reverted.failed).toEqual([]);
      expect(reverted.reverted).toEqual(expect.arrayContaining([
        { type: 'form', name: NAME, action: 'removed' },
        { type: 'view', name: NAME, action: 'restored' },
      ]));
      expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
      expect((await rawRows(b, 'view', NAME, PAIR)).map((r) => r.metadata)).toEqual(before.map((r) => r.metadata));
      await closedOnBothDoors(b);
    });
  }

  /**
   * The pair's own old-shape row of a form, switched off, and the pair's `form`
   * of that name: an item of the name over the base's open container, or a
   * container `intake` on the pair's own object whose member is served under
   * the form's name.
   */
  const OLD_SHAPE_KINDS = [
    {
      kind: 'an item-shaped row', row: NAME, form: NAME, slug: SLUG, canRollBack: true, ownObject: false,
      item: () => viewItem(false, overrides), formBody: () => formItem(false, overrides),
    },
    {
      kind: 'a re-saved container', row: 'intake', form: NOTE_FORM, slug: NOTE_SLUG, canRollBack: false, ownObject: true,
      item: () => intakeContainer(NOTE_OBJECT, NOTE_SLUG), formBody: () => noteForm(false),
    },
  ] as const;
  /** The pair over the base's open container, its own old-shape row of `kind` stored, and the form switched off published from a package draft. */
  const publishedOverTheOldShape = async (shape: (typeof OLD_SHAPE_KINDS)[number]) => {
    const b = await boot({ forms: [formItem(true)] }, { canRollBack: shape.canRollBack });
    engines.push(b.engine);
    expect(engineCanRollBackOf(b)).toBe(shape.canRollBack);
    await b.install(PAIR);
    if (shape.ownObject) await pairShipsNote(b);
    await b.seedSavedRow('view', shape.row, PAIR, shape.item());
    await closedOnBothDoors(b, shape.slug);
    const before = await rawRows(b, 'view', shape.row, PAIR);
    expect(before.length).toBe(1);
    await b.protocol.saveMetaItem({ type: 'form', name: shape.form, packageId: PAIR, mode: 'draft', item: shape.formBody() });
    const published: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
    expect(published.success, JSON.stringify(published.failed)).toBe(true);
    expect((await rawRows(b, 'view', shape.row, PAIR)).map((r) => r.metadata)).not.toEqual(before.map((r) => r.metadata));
    await closedOnBothDoors(b, shape.slug);
    return { b, before, published };
  };
  /** Runs `fn` while the store refuses to restore any `view` version. */
  const withViewRestoreRefused = async <T,>(b: Booted, fn: () => Promise<T>): Promise<T> => {
    const realRepo = b.protocol.getOverlayRepo.bind(b.protocol);
    b.protocol.getOverlayRepo = (...a: any[]) => {
      const repo = realRepo(...a);
      return new Proxy(repo, {
        get(target, prop, receiver) {
          if (prop === 'restoreVersion') {
            return async (ref: any, ...rest: any[]) => {
              if (ref?.type === 'view') throw new Error('the store refused the view restore');
              return target.restoreVersion(ref, ...rest);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    };
    try {
      return await fn();
    } finally {
      b.protocol.getOverlayRepo = realRepo;
    }
  };

  for (const shape of OLD_SHAPE_KINDS) {
    it(`a commit revert that cannot put back ${shape.kind} its \`form\` publish edited keeps the form as published and lists it in failed[] (ablate: the form item waits for the edited view rows)`, async () => {
      const { b, published } = await publishedOverTheOldShape(shape);
      const formAfterPublish = await rawRows(b, 'form', shape.form, PAIR);
      const viewAfterPublish = await rawRows(b, 'view', shape.row, PAIR);
      expect(formAfterPublish.length).toBe(1);
      const reverted: any = await withViewRestoreRefused(b, () => b.protocol.revertCommit({ commitId: published.commitId, packageId: PAIR }));
      expect(reverted.success).toBe(false);
      expect(reverted.failed.map((f: any) => [f.type, f.name])).toEqual([['view', shape.row], ['form', shape.form]]);
      expect(reverted.reverted).toEqual([]);
      expect(await rawRows(b, 'form', shape.form, PAIR)).toEqual(formAfterPublish);
      expect(await rawRows(b, 'view', shape.row, PAIR)).toEqual(viewAfterPublish);
      await closedOnBothDoors(b, shape.slug);
    });

    it(`CONTROL: the same revert with the store restoring puts back ${shape.kind} and removes the form`, async () => {
      const { b, before, published } = await publishedOverTheOldShape(shape);
      const reverted: any = await b.protocol.revertCommit({ commitId: published.commitId, packageId: PAIR });
      expect(reverted.failed).toEqual([]);
      expect(reverted.reverted).toEqual([
        { type: 'view', name: shape.row, action: 'restored' },
        { type: 'form', name: shape.form, action: 'removed' },
      ]);
      expect(await rawRows(b, 'form', shape.form, PAIR)).toEqual([]);
      expect((await rawRows(b, 'view', shape.row, PAIR)).map((r) => r.metadata)).toEqual(before.map((r) => r.metadata));
      await closedOnBothDoors(b, shape.slug);
    });
  }

  it('CONTROL: the revert of a `form` publish that removed no old-shape row removes the form and restores nothing else', async () => {
    const b = await boot({ forms: [formItem(true)] }, { canRollBack: false });
    engines.push(b.engine);
    await b.install(PAIR);
    await b.protocol.saveMetaItem({ type: 'form', name: NAME, packageId: PAIR, mode: 'draft', item: formItem(false, overrides) });
    const published: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
    expect(published.success, JSON.stringify(published.failed)).toBe(true);
    await closedOnBothDoors(b);
    const reverted: any = await b.protocol.revertCommit({ commitId: published.commitId, packageId: PAIR });
    expect(reverted.reverted).toEqual([{ type: 'form', name: NAME, action: 'removed' }]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    await openOnBothDoors(b);
  });
});

describe('[ADR-0067 D2] a package publish refused part-way on an engine that can roll back leaves nothing of the batch served', () => {
  const engines: ObjectQL[] = [];
  beforeAll(() => {
    // The overlay read cache ON, at its shipped default bound: after a refused
    // batch the doors answer only committed state.
    vi.stubEnv('OS_METADATA_OVERLAY_CACHE_TTL_MS', '30000');
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const SECOND = `${OBJECT}.second`;
  const NEW_SLUG = 'renamed-37086-rb';
  /**
   * An engine that CAN roll back. The base ships the form in an old-shape
   * container, open on {@link SLUG}; the pair stores its own old-shape row of
   * the name with the form switched off.
   */
  const pairOverTheBase = async (): Promise<Booted> => {
    const b = await boot({ forms: [formItem(true)] });
    engines.push(b.engine);
    await b.install(PAIR);
    await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
    await closedOnBothDoors(b);
    return b;
  };
  /** What the store and the meta doors answer for the name, compared before and after the publish. */
  const standing = async (b: Booted) => ({
    view: await rawRows(b, 'view', NAME, PAIR),
    form: await rawRows(b, 'form', NAME, PAIR),
    metaView: await b.meta('view', NAME),
    metaForm: await b.meta('form', NAME),
  });

  const THIRD = `${OBJECT}.third`;
  /** A `form` draft in the pair: `name` open on `slug`. */
  const draft = (b: Booted, name: string, slug: string) => b.protocol.saveMetaItem({
    type: 'form', name, packageId: PAIR, mode: 'draft',
    item: name === NAME ? formItem(true, overrides, slug) : { ...formItem(true, {}, slug), name },
  });
  const variants = [
    {
      // The first form opens a new link; the second, saved on the same link
      // while it was free, is refused once the first holds it.
      intent: 'a new public link', slug: NEW_SLUG,
      others: [SECOND],
      refused: [[NAME, 'BATCH_ABORTED'], [SECOND, 'FORM_ADDRESS_TAKEN']],
    },
    {
      // The first form opens the address the pair's switched-off row holds;
      // the batch is refused later, at a third form, once the second holds
      // the link they were both saved on.
      intent: 'the address the pair\'s switched-off row holds', slug: SLUG,
      others: [SECOND, THIRD],
      refused: [[NAME, 'BATCH_ABORTED'], [SECOND, 'BATCH_ABORTED'], [THIRD, 'FORM_ADDRESS_TAKEN']],
    },
  ] as const;

  for (const { intent, slug, others, refused } of variants) {
    it(`refused part-way, a batch whose first form opens ${intent} leaves both doors at 404 there and the meta reads unchanged`, async () => {
      const b = await pairOverTheBase();
      await draft(b, NAME, slug);
      for (const name of others) await draft(b, name, NEW_SLUG);
      const before = await standing(b);
      const answer: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
      expect(answer.success).toBe(false);
      expect(answer.failed.map((f: any) => [f.name, f.code])).toEqual(refused);
      await closedOnBothDoors(b, slug);
      expect(await standing(b)).toEqual(before);
    });

    it(`CONTROL: the first form published alone opens ${intent} on both doors`, async () => {
      const b = await pairOverTheBase();
      await draft(b, NAME, slug);
      const answer: any = await b.protocol.publishPackageDrafts({ packageId: PAIR });
      expect(answer.success, JSON.stringify(answer.failed)).toBe(true);
      await openOnBothDoors(b, slug);
    });
  }
});

describe('[#38626] `409 FORM_ADDRESS_TAKEN` carries the holding form as data on both doors', () => {
  const engines: ObjectQL[] = [];
  afterAll(async () => {
    for (const engine of engines) await engine.destroy().catch(() => {});
  });
  const SECOND = `${OBJECT}.second`;

  it('RestServer\'s PUT answers `details.holder`; the dispatcher\'s resolver answers the same thrown refusal with it', async () => {
    const b = await boot({ forms: [formItem(true)] });
    engines.push(b.engine);
    await b.install(PAIR);
    // RestServer's door: the registered `PUT /meta/:type/:name` handler, as an authoring caller.
    (b.rest as any).resolveExecCtx = async () => ({ userId: 'u_author', isSystem: true });
    const put = b.rest.getRoutes().find((r: any) => r.method === 'PUT' && r.path === '/api/v1/meta/:type/:name')!;
    const res = makeRes();
    await put.handler({
      method: 'PUT', path: `/api/v1/meta/form/${SECOND}`, params: { type: 'form', name: SECOND },
      query: { package: PAIR, mode: 'draft' }, body: { ...formItem(true), name: SECOND }, headers: {},
    } as any, res);
    expect([res._status, res._json?.code]).toEqual([409, 'FORM_ADDRESS_TAKEN']);
    expect(res._json?.details?.holder).toEqual({ name: NAME, packageId: BASE });
    // The dispatcher's door: the same refusal, thrown by the real save, through the resolver it answers with.
    const thrown = await b.protocol.saveMetaItem({ type: 'form', name: SECOND, packageId: PAIR, mode: 'draft', item: { ...formItem(true), name: SECOND } })
      .then(() => undefined, (e: unknown) => e);
    const answer = thrownAnswerOf(thrown, 500);
    expect([answer.status, answer.code]).toEqual([409, 'FORM_ADDRESS_TAKEN']);
    expect(answer.details?.holder).toEqual({ name: NAME, packageId: BASE });
  });
});

/**
 * [ADR-0159 D7, card ⑤a "Done when"; ruling records 7142585849, 7250977204,
 * 7249158572 and 7265816895] The stored-form ceremony's write half
 * (`applyStoredFormsOf`, the `--apply` the major's upgrade command calls),
 * through BOTH doors before and after the run: the move, the fold and the
 * removal change what no door answers, except a form the report names newly
 * closed. Each pin asserts status, `code` and that no record was written
 * (`closedOnBothDoors`). The ablation each pin names was run by hand and is
 * recorded on the PR.
 */
describe('[ADR-0159 D7] the stored-form ceremony\'s --apply through both doors', () => {
  const engines: ObjectQL[] = [];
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
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const apply = (b: Booted): Promise<any> => applyStoredFormsOf(b.protocol, { actor: null });
  /** Every stored row, as the store holds it: the bytes a refused run must leave. */
  const allRows = async (b: Booted) => JSON.stringify(((await b.engine.find('sys_metadata', {}, { context: { isSystem: true } })) as any[])
    .map((r) => [r.type, r.name, r.package_id ?? null, r.state, typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata), r.checksum])
    .sort((a, c) => JSON.stringify(a).localeCompare(JSON.stringify(c))));
  const activeBodies = async (b: Booted, type: string, name: string, packageId: string | null) =>
    (await rawRows(b, type, name, packageId)).map((r) => JSON.parse(r.metadata));

  /** The record-form slot: a container's default `form`, served as `OBJECT.form`. */
  const DFORM = `${OBJECT}.form`;
  const fields = { type: 'simple', sections: [{ fields: ['name', 'email'] }] };
  const switchedOff = { enabled: false, allowAnonymous: true, publicLink: `/forms/${SLUG}` };
  const baseDefaultForm = (sharingBlock: Record<string, unknown> | null) => ({ object: OBJECT, form: { ...fields, ...(sharingBlock ? { sharing: sharingBlock } : {}) } });
  const slotItem = (sharingBlock: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
    name: DFORM, object: OBJECT, viewKind: 'form', isDefault: true, label: 'In the slot',
    config: { ...fields, data: { provider: 'object', object: OBJECT }, ...(sharingBlock ? { sharing: sharingBlock } : {}) },
    ...extra,
  });

  for (const listers of [0, 1, 2] as const) {
    it(`a package-less form at the environment's own address: with ${listers} package(s) shipping a list of the name, both doors answer 404 before --apply (the stored old-shape overlay closes its address, ADR-0159 D7), it moves into the environment, and both doors serve it after (ablate: read the environment's own address only at the environment)`, async () => {
      const b = await booted({});
      for (let i = 0; i < listers; i++) {
        b.engine.registerApp({
          id: `com.example.lister37111n${i}`, name: `lister37111n${i}`, version: '1.0.0', namespace: `lsn${i}`,
          views: [{ object: OBJECT, listViews: { contact: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } } }],
        } as any);
      }
      await b.engine.syncSchemas();
      await b.seedRow('view', NAME, null, viewItem(true));
      const doors = async () => [answered(await b.get()), answered(await b.post())];
      // [ADR-0159 D6 rules 10 and 11, D7] On 19 the stored old-shape overlay of
      // the name serves no content and closes the address.
      expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], [404, 'FORM_NOT_FOUND']]);
      const result = await apply(b);
      expect(result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address, f.outcome, f.destination?.kind])).toEqual([
        [{ kind: 'environment' }, 'move', 'environment_form'],
      ]);
      expect(result).toMatchObject({ applied: true });
      expect(result.written.map((w: any) => [w.form, w.row.type, w.row.packageId ?? null])).toEqual([[NAME, 'form', null]]);
      const after = await doors();
      expect(after[0]![0]).toBe(200);
      expect(after[1]![0]).not.toBe(404);
    });
  }

  it('③ a pair held as booted code: its own old-shape row moves into the pair\'s own `form` row, the pair door is not asked, and both doors answer 404 before --apply and serve the form after it (ADR-0159 D7) (ablate: read the pair from the address kind)', async () => {
    const b = await booted({});
    b.engine.registerApp({ id: PAIR, name: 'forms37086custom', version: '1.0.0', namespace: 'ftt_custom', dependencies: { [BASE]: '^1.0.0' } } as any);
    await b.engine.syncSchemas();
    await b.seedRow('view', NAME, PAIR, viewItem(true));
    const doors = async () => [answered(await b.get()), answered(await b.post())];
    // [ADR-0159 D7] A stored old-shape row is served as no form until the ceremony moves it.
    expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], [404, 'FORM_NOT_FOUND']]);
    const result = await apply(b);
    expect(result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address, f.outcome, f.destination])).toEqual([
      [{ kind: 'base', packageId: PAIR }, 'move', { kind: 'pair_form', base: BASE, pair: PAIR }],
    ]);
    expect(result).toMatchObject({ applied: true, pairsEnsured: [] });
    expect(result.written.map((w: any) => [w.row.type, w.row.packageId])).toEqual([['form', PAIR]]);
    expect(await activeBodies(b, 'form', NAME, PAIR)).toEqual([expect.not.objectContaining({ overrides: expect.anything() })]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    const after = await doors();
    expect(after[0]![0]).toBe(200);
    expect(after[1]![0]).not.toBe(404);
  });

  it('③ a pair held as booted code that ships the name itself: its own old-shape row over the pair\'s own form moves into the pair\'s own `form` row, the pair door is not asked, and both doors answer the same before and after (ablate: the pair read from the address kind where the pair ships the name)', async () => {
    const b = await booted({});
    b.engine.registerApp({ id: PAIR, name: 'forms37086custom', version: '1.0.0', namespace: 'ftt_custom', dependencies: { [BASE]: '^1.0.0' }, views: [container(true)] } as any);
    await b.engine.syncSchemas();
    // The pair's stored row withdraws the form its own code ships open.
    await b.seedRow('view', NAME, PAIR, viewItem(false));
    const doors = async () => [answered(await b.get()), answered(await b.post())];
    const answers = await doors();
    expect(answers[0]![0]).not.toBe(200);
    const result = await apply(b);
    expect(result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address, f.outcome, f.destination])).toEqual([
      [{ kind: 'base', packageId: PAIR }, 'move', { kind: 'pair_form', base: BASE, pair: PAIR }],
    ]);
    expect(result).toMatchObject({ applied: true, pairsEnsured: [] });
    expect(result.written.map((w: any) => [w.row.type, w.row.packageId])).toEqual([['form', PAIR]]);
    expect(await activeBodies(b, 'form', NAME, PAIR)).toEqual([expect.not.objectContaining({ overrides: expect.anything() })]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    expect(await doors()).toEqual(answers);
  });

  it('step 7 of ruling record 7265816895, one slot, one row, on a store that enforces it: the store refuses a second active row in a pair\'s slot; with the pair\'s own `form` row beside a row planned into that pair, the census holds both, --apply writes nothing, and the slot keeps its one row byte-equal (ablate: the hold of a pair slot two plans claim)', async () => {
    const b = await booted({});
    await (b.protocol as any).ensureOverlayIndex();
    await b.install(PAIR);
    await b.seedRow('form', NAME, PAIR, formItem(true));
    const now = new Date().toISOString();
    await expect(b.engine.insert('sys_metadata', {
      id: 'second_in_slot', type: 'form', name: NAME, package_id: PAIR, state: 'active', metadata: JSON.stringify(formItem(false)),
      checksum: hashSpec(formItem(false), 'form'), version: 1, created_at: now, updated_at: now,
    }, { context: { isSystem: true } })).rejects.toThrow(/unique/i);
    await b.seedRow('view', NAME, BASE, viewItem(false));
    const slot = await rawRows(b, 'form', NAME, PAIR);
    expect(slot).toHaveLength(1);
    const before = await allRows(b);
    const doors = async () => [answered(await b.get()), answered(await b.post())];
    const answers = await doors();
    const result = await apply(b);
    const plans = result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address, f.outcome, f.cause ?? null]);
    expect(plans).toHaveLength(2);
    expect(plans).toEqual(expect.arrayContaining([
      [{ kind: 'base', packageId: BASE }, 'hold', 'app_author'],
      [{ kind: 'package', packageId: PAIR }, 'hold', 'app_author'],
    ]));
    expect(result).toMatchObject({ applied: false, written: [], removed: [], rowsChanged: [], pairsEnsured: [] });
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual(slot);
    expect(await allRows(b)).toBe(before);
    expect(await doors()).toEqual(answers);
  });

  describe('on a database that cannot roll back a transaction, --apply is refused before anything is written', () => {
    const bootedNoRollBack = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
      const b = await boot(ships, { canRollBack: false });
      engines.push(b.engine);
      expect((b.protocol as any).engine.getDriverByName((b.protocol as any).engine.getDefaultDriverName())?.supports?.transactionsUnsupported).toBe(true);
      return b;
    };

    it('a row the census moves: the refusal names the driver and what to do, no pair is ensured, every stored row byte-equal, and both doors answer the same before and after (ablate: the refusal of --apply on an engine that cannot roll back)', async () => {
      const b = await bootedNoRollBack({});
      await b.seedRow('view', NAME, BASE, viewItem(true));
      const census = await listStoredFormsOf(b.protocol);
      expect(census.forms.filter((f: any) => f.form === NAME).map((f: any) => f.outcome)).toEqual(['move']);
      expect(census.precheck.canSwitch).toBe(true);
      const doors = async () => [answered(await b.get()), answered(await b.post())];
      const before = await allRows(b);
      const answers = await doors();
      const driver = (b.protocol as any).engine.getDefaultDriverName();
      const refused = await apply(b).then(() => undefined, (error: unknown) => error as Error);
      expect(refused).toBeInstanceOf(Error);
      expect(refused!.message).toContain(`'${driver}' cannot roll back`);
      expect(refused!.message).toContain('Nothing was written');
      expect(refused!.message).toContain('supports transactions');
      expect(refused!.message).toContain('os migrate stored-forms');
      expect((b.engine as any).registry?.getPackage?.(PAIR)).toBeFalsy();
      expect(await allRows(b)).toBe(before);
      expect(await doors()).toEqual(answers);
    });

    it('CONTROL: a run with nothing to write or take is not refused there', async () => {
      const b = await bootedNoRollBack({ forms: [formItem(true)] });
      const result = await apply(b);
      expect(result).toMatchObject({ applied: true, written: [], removed: [], rowsChanged: [], pairsEnsured: [] });
    });
  });

  it('the switched-off form in a record-form slot, the stored twin: moved with its switch, not listed for removal, closed before and after (ablate: judge "public" by `sharing.enabled === true`)', async () => {
    const b = await booted({ views: [baseDefaultForm(sharing(true))] });
    await b.install(PAIR);
    await b.seedRow('view', DFORM, PAIR, slotItem(switchedOff, overrides));
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.applied).toBe(true);
    expect(result.removed).toEqual([]);
    expect(result.written.map((w: any) => [w.form, w.row.type, w.row.packageId])).toEqual([[DFORM, 'form', PAIR]]);
    expect(await activeBodies(b, 'form', DFORM, PAIR)).toEqual([expect.objectContaining({ sharing: switchedOff, overrides: overrides.overrides })]);
    await closedOnBothDoors(b);
  });

  it('the switched-off form in a record-form slot, the stored twin over a base whose `form` item in the slot declares no link: the row\'s own switched-off link alone keeps it a public form; moved with its switch, not listed for removal, closed before and after (ablate: judge "public" by `sharing.enabled === true`)', async () => {
    // The existing twin's base declares a link in the slot, which classes the
    // row as public on its own. Here the base's item declares none, so the
    // only thing that keeps the row out of removal is its own link, kept with
    // the switch off (D7-a: a link switched off is still a link).
    const b = await booted({ forms: [{ name: DFORM, object: OBJECT, label: 'In the slot', ...fields }] });
    await b.install(PAIR);
    await b.seedRow('view', DFORM, PAIR, slotItem(switchedOff, overrides));
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.applied).toBe(true);
    expect(result.removed).toEqual([]);
    expect(result.written.map((w: any) => [w.form, w.row.type, w.row.packageId])).toEqual([[DFORM, 'form', PAIR]]);
    expect(await activeBodies(b, 'form', DFORM, PAIR)).toEqual([expect.objectContaining({ sharing: switchedOff, overrides: overrides.overrides })]);
    await closedOnBothDoors(b);
  });

  for (const shape of ['a `.custom` override', 'a package-less row'] as const) {
    it(`its twin, the link-less row over an open base, as ${shape}: a \`form\` row with no link, never listed for removal, closed before and after (ablate: class the row by its own body alone)`, async () => {
      const b = await booted({ views: [baseDefaultForm(sharing(true))] });
      if (shape === 'a `.custom` override') {
        await b.install(PAIR);
        await b.seedRow('view', DFORM, PAIR, slotItem(null, overrides));
      } else {
        await b.seedRow('view', DFORM, null, slotItem(null));
      }
      await closedOnBothDoors(b);
      const census = (await apply(b)).census;
      expect(census.forms.filter((f: any) => f.form === DFORM).map((f: any) => f.outcome)).toEqual(['move']);
      const [moved] = await activeBodies(b, 'form', DFORM, PAIR);
      expect(moved).toBeDefined();
      expect(moved.sharing).toBeUndefined();
      await closedOnBothDoors(b);
    });
  }

  for (const shape of ['a `.custom` switch-only override', 'a member of a stored container'] as const) {
    it(`the ceremony keeps a withdrawal closed: withdrawn by ${shape}, the form answers 404 after it, the moved row carries the stored body without the read's provenance, and a second run finds nothing (ablate: the provenance strip; the emptied container's deletion)`, async () => {
      const b = await booted({ views: [container(true)] });
      if (shape === 'a `.custom` switch-only override') {
        await b.install(PAIR);
        await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
      } else {
        await b.seedRow('view', OBJECT, null, { name: OBJECT, ...container(false) });
      }
      await closedOnBothDoors(b);
      expect((await apply(b)).applied).toBe(true);
      expect(await rawRows(b, 'view', shape === 'a member of a stored container' ? OBJECT : NAME, shape === 'a member of a stored container' ? null : PAIR)).toEqual([]);
      // The moved row carries the withdrawal as stored, and none of the provenance the read's expansion wears from the base.
      const [moved] = await activeBodies(b, 'form', NAME, PAIR);
      expect(moved).toMatchObject({ sharing: sharing(false), overrides: overrides.overrides });
      for (const key of ['_packageId', '_packageVersion', '_provenance']) expect(moved).not.toHaveProperty(key);
      await closedOnBothDoors(b);
      // Idempotent: nothing of the emptied container is left to hold the next run.
      expect(await apply(b)).toMatchObject({ applied: true, written: [], removed: [], rowsChanged: [] });
      await closedOnBothDoors(b);
    });
  }

  it('a `.custom` view override that withdraws a form the base ships as a `form` item: moved into the pair as that form\'s declared override, written as the pair\'s own row and not as an edit of the shipped item, closed before and after (ablate: judge the declared override\'s write as an override of the shipped item)', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.install(PAIR);
    await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.written.map((w: any) => [w.form, w.row.type, w.row.packageId, w.destination.kind])).toEqual([[NAME, 'form', PAIR, 'pair_override']]);
    expect(await activeBodies(b, 'form', NAME, PAIR)).toEqual([expect.objectContaining({ sharing: sharing(false), overrides: overrides.overrides })]);
    expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
    await closedOnBothDoors(b);
  });

  it('the fold keeps the served body and only narrows: an open override in the pair beside a package-less row that withdraws the form is closed before and after, and the destination keeps its link with the switch off (ablate: the carry of the folded row\'s switch)', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    await b.seedRow('view', NAME, PAIR, viewItem(true, overrides));
    await b.seedRow('view', NAME, null, viewItem(false));
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.written).toEqual([expect.objectContaining({ form: NAME, switchedOff: SLUG })]);
    expect(await activeBodies(b, 'form', NAME, PAIR)).toEqual([expect.objectContaining({ sharing: expect.objectContaining({ publicLink: `/forms/${SLUG}`, enabled: false }) })]);
    expect(await rawRows(b, 'view', NAME, null)).toEqual([]);
    await closedOnBothDoors(b);
  });

  it('the fold: a link-less row bound to the read-only base, over its open form, beside an open package-less row, is closed before and after, and the pair\'s override has no link (ablate: take the package-less row first)', async () => {
    const b = await booted({ views: [container(true)] });
    await b.seedRow('view', NAME, BASE, viewItem(null));
    await b.seedRow('view', NAME, null, viewItem(true));
    await closedOnBothDoors(b);
    expect((await apply(b)).applied).toBe(true);
    const [moved] = await activeBodies(b, 'form', NAME, PAIR);
    expect(moved).toMatchObject({ overrides: overrides.overrides });
    expect(moved.sharing).toBeUndefined();
    await closedOnBothDoors(b);
  });

  it('the fold, the writable-base twin: a writable package\'s own open row beside a package-less row that withdraws the form is closed before (the stored old-shape overlay of the name closes the address, ADR-0159 D7) and after, and the report names it newly closed (ablate: the report\'s line for a newly closed form)', async () => {
    const b = await booted({});
    await b.install(DEPENDENT);
    await b.seedRow('view', NAME, DEPENDENT, viewItem(true));
    await b.seedRow('view', NAME, null, viewItem(false));
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.census.forms.filter((f: any) => f.form === NAME)).toEqual([expect.objectContaining({
      address: { kind: 'package', packageId: DEPENDENT }, outcome: 'move', newlyClosed: true,
    })]);
    await closedOnBothDoors(b);
  });

  it('the fold, a writable package\'s list ahead of a package-less form row: closed before and after, no `form` row of the name, the list byte-equal, the row left in place and not holding (ablate: fold the package-less row into the package\'s own `form` row)', async () => {
    const b = await booted({});
    await b.install(DEPENDENT);
    await b.saveInto('view', DEPENDENT, LIST);
    await b.seedRow('view', NAME, null, viewItem(true));
    const list = await rawRows(b, 'view', NAME, DEPENDENT);
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.census.precheck.canSwitch).toBe(true);
    expect(result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.outcome, f.reason])).toEqual([['left_in_place', 'served_no_form']]);
    expect(await rawRows(b, 'form', NAME, DEPENDENT)).toEqual([]);
    expect(await rawRows(b, 'view', NAME, DEPENDENT)).toEqual(list);
    expect(await rawRows(b, 'view', NAME, null)).toHaveLength(1);
    await closedOnBothDoors(b);
  });

  it('the fold, a no-form row ahead of a form row: a list bound to the base, over its open form, beside an open package-less form row, is closed before and after, the pair holds no row of the name (ablate: find the served row among form rows only)', async () => {
    // [ADR-0159 D7] The base's open form is the `form` item its code ships on 19:
    // open until the stored rows are written beside it.
    const b = await booted({ forms: [formItem(true)] });
    await openOnBothDoors(b);
    await b.seedRow('view', NAME, BASE, LIST);
    await b.seedRow('view', NAME, null, viewItem(true));
    const before = await allRows(b);
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.census.precheck.canSwitch).toBe(true);
    // Left in place because the served row is the list, not because no door serves the form.
    expect(result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.outcome, f.reason])).toEqual([['left_in_place', 'served_no_form']]);
    expect(await rawRows(b, 'form', NAME, PAIR)).toEqual([]);
    expect(await allRows(b)).toBe(before);
    await closedOnBothDoors(b);
  });

  it('the retired form and its successor on one address: both rows are moved as written, not through the `form` save door, the successor answers 404 before (the stored old-shape overlay closes its address, ADR-0159 D7) and is served after, and the report names the pair (ablate: move the rows through the `form` save door)', async () => {
    const b = await booted({});
    const RETIRED = `${OBJECT}.retired`;
    await b.seedRow('view', RETIRED, null, { ...viewItem(false), name: RETIRED, label: 'Retired' });
    await b.seedRow('view', NAME, null, viewItem(true));
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.census.sharedSlugs).toEqual([{ slug: SLUG, forms: [RETIRED, NAME].sort() }]);
    expect(result.written.map((w: any) => [w.form, w.row.type, w.row.packageId ?? null]).sort()).toEqual([[NAME, 'form', null], [RETIRED, 'form', null]].sort());
    expect(await rawRows(b, 'view', NAME, null)).toEqual([]);
    expect(await rawRows(b, 'view', RETIRED, null)).toEqual([]);
    await openOnBothDoors(b);
    expect((await b.get()).body).toMatchObject({ slug: SLUG, label: 'Contact us' });
  });

  it('all or nothing: with a row that holds the upgrade stored beside movable rows, --apply writes nothing, every stored row byte-equal, and both doors answer the same before and after (ablate: move what can be moved and report the rest)', async () => {
    const b = await booted({ views: [container(true)] });
    await b.install(PAIR);
    await b.seedRow('view', NAME, PAIR, viewItem(false, overrides));
    const BROKEN = `${OBJECT}.broken`;
    await b.seedRow('view', BROKEN, null, { name: BROKEN, viewKind: 'form', sharing: sharing(true) });
    const before = await allRows(b);
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result).toMatchObject({ applied: false, written: [], removed: [], rowsChanged: [], pairsEnsured: [] });
    expect(result.census.precheck.holds).toEqual([expect.objectContaining({ cause: 'unreadable' })]);
    expect(await allRows(b)).toBe(before);
    await closedOnBothDoors(b);
  });

  it('internal record forms are removed, and only those: an unlinked default form in a stored container with a list goes, the container is re-saved with its list byte-equal, the report carries its body (ablate: the base half of the internal test)', async () => {
    // [ADR-0159 D7] The open contact form ships as a `form` item; the base's container keeps its unlinked default `form`.
    const b = await booted({ forms: [formItem(true)], views: [{ object: OBJECT, form: fields }] });
    const LIST_BODY = { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } };
    await b.seedRow('view', OBJECT, null, { name: OBJECT, object: OBJECT, list: LIST_BODY, form: { ...fields, label: 'Edited' } });
    await openOnBothDoors(b);
    const result = await apply(b);
    expect(result.removed).toEqual([expect.objectContaining({ form: DFORM, object: OBJECT, body: expect.objectContaining({ label: 'Edited' }) })]);
    const [kept] = await activeBodies(b, 'view', OBJECT, null);
    expect(kept).toEqual({ name: OBJECT, object: OBJECT, list: LIST_BODY });
    await openOnBothDoors(b);
  });

  it('the pair\'s own item (ruling 7250977204): a row bound to a read-only package that ships no form of the name moves into the pair declaring no `overrides`, and the public address answers 404 before --apply and serves the form after it (ADR-0159 D7)', async () => {
    const b = await booted({});
    await b.seedRow('view', NAME, BASE, viewItem(true));
    // [ADR-0159 D7] A stored old-shape row is served as no form until the ceremony moves it.
    expect(answered(await b.get())).toEqual([404, 'FORM_NOT_FOUND']);
    const result = await apply(b);
    expect(result.written).toEqual([expect.objectContaining({ destination: { kind: 'pair_form', base: BASE, pair: PAIR } })]);
    const [moved] = await activeBodies(b, 'form', NAME, PAIR);
    expect(moved).toBeDefined();
    expect(moved).not.toHaveProperty('overrides');
    const after = await b.get();
    expect(after.status, JSON.stringify(after.body)).toBe(200);
    expect(after.body).toMatchObject({ slug: SLUG, label: 'Contact us' });
  });

  it('the census and the run agree where the store seals the destination: the pair\'s own item for a row bound to a read-only package that ships no form of the name, where another package ships the name as a `form` item, holds the upgrade in the census, and --apply writes nothing (ablate: the census read of the store\'s seal)', async () => {
    const b = await booted({});
    const SHIPPER = 'com.example.shipper37111';
    b.engine.registerApp({
      id: SHIPPER, name: 'shipper37111', version: '1.0.0', type: 'app', namespace: 'fts',
      dependencies: { [BASE]: '^1.0.0' },
      forms: [formItem(true, {}, OTHER_SLUG)],
    } as any);
    await b.engine.syncSchemas();
    await b.seedRow('view', NAME, BASE, viewItem(true));
    const doors = async () => [answered(await b.get()), answered(await b.post()), answered(await b.get(OTHER_SLUG))];
    const before = await allRows(b);
    const answers = await doors();
    const census = await listStoredFormsOf(b.protocol);
    const plans = census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address, f.outcome, (f as any).cause ?? null]);
    expect(plans).toEqual([[{ kind: 'base', packageId: BASE }, 'hold', 'app_author']]);
    expect(census.precheck.canSwitch).toBe(false);
    expect(census.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ name: NAME, packageId: BASE }), cause: 'app_author' })]);
    expect(census.precheck.holds[0]!.refusal).toContain(`'${SHIPPER}'`);
    const result = await apply(b);
    expect(result).toMatchObject({ applied: false, written: [], removed: [], rowsChanged: [], pairsEnsured: [] });
    expect(await allRows(b)).toBe(before);
    expect(await doors()).toEqual(answers);
  });

  it('the census and the run agree where the store seals a kept row the run writes: a `form` row kept in a package the environment writes, carrying the withdrawal of an old-shape row folded into it, where another package ships the name as a `form` item, holds the upgrade in the census, and --apply writes nothing (ablate: the census read of the store\'s seal for a kept row)', async () => {
    const b = await booted({});
    await b.install(DEPENDENT);
    const SHIPPER = 'com.example.shipper37111';
    b.engine.registerApp({
      id: SHIPPER, name: 'shipper37111', version: '1.0.0', type: 'app', namespace: 'fts',
      dependencies: { [BASE]: '^1.0.0' },
      forms: [formItem(true, {}, OTHER_SLUG)],
    } as any);
    await b.engine.syncSchemas();
    await b.seedRow('form', NAME, DEPENDENT, formItem(true));
    await b.seedRow('view', NAME, DEPENDENT, viewItem(false));
    const before = await allRows(b);
    const census = await listStoredFormsOf(b.protocol);
    const plans = census.forms.filter((f: any) => f.form === NAME && f.address.packageId === DEPENDENT).map((f: any) => [f.outcome, (f as any).cause ?? null]);
    expect(plans).toEqual([['hold', 'app_author']]);
    expect(census.precheck.canSwitch).toBe(false);
    expect(census.precheck.holds.map((h: any) => h.refusal).join('\n')).toContain(`'${SHIPPER}'`);
    const result = await apply(b);
    expect(result).toMatchObject({ applied: false, written: [], removed: [], rowsChanged: [], pairsEnsured: [] });
    expect(await allRows(b)).toBe(before);
  });

  it('a form no door serves today is left in place by the upgrade: the row stays as stored, nothing is written, and both doors answer 404 before --apply and after it (ablate: the census read of the form served today)', async () => {
    const b = await booted({});
    b.engine.registerApp({
      id: 'com.example.lister37111', name: 'lister37111', version: '1.0.0', namespace: 'lst',
      views: [{ object: OBJECT, listViews: { contact: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } } }],
    } as any);
    await b.engine.syncSchemas();
    await b.seedRow('view', NAME, BASE, viewItem(true));
    const before = await allRows(b);
    const doors = async () => [answered(await b.get()), answered(await b.post())];
    expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], [404, 'FORM_NOT_FOUND']]);
    const result = await apply(b);
    expect(result.census.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address, f.outcome, f.reason])).toEqual([
      [{ kind: 'base', packageId: BASE }, 'left_in_place', 'served_by_no_door'],
    ]);
    expect(result).toMatchObject({ applied: true, written: [], removed: [], rowsChanged: [] });
    expect(await allRows(b)).toBe(before);
    expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], [404, 'FORM_NOT_FOUND']]);
  });

  for (const [shape, pkg, extra] of [
    ['bound to a package the environment writes', DEPENDENT, {}],
    ['the pair\'s own row', PAIR, {}],
    ['the pair\'s declared override of a base that ships no form of the name', PAIR, overrides],
  ] as const) {
    it(`a form no door serves today is left in place by the upgrade, whatever package its row is bound to: ${shape} (ablate: the census read of the form served today, at the address each plan is made at)`, async () => {
      const b = await booted({});
      await b.install(pkg);
      b.engine.registerApp({
        id: 'com.example.lister37111', name: 'lister37111', version: '1.0.0', namespace: 'lst',
        views: [{ object: OBJECT, listViews: { contact: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } } } }],
      } as any);
      await b.engine.syncSchemas();
      await b.seedRow('view', NAME, pkg, viewItem(true, extra));
      const before = await allRows(b);
      const doors = async () => [answered(await b.get()), answered(await b.post())];
      expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], [404, 'FORM_NOT_FOUND']]);
      const result = await apply(b);
      const plans = result.census.forms.filter((f: any) => f.form === NAME);
      expect(plans.length).toBeGreaterThan(0);
      expect(plans.map((f: any) => [f.outcome, f.reason])).toEqual(plans.map(() => ['left_in_place', 'served_by_no_door']));
      expect(result.written.filter((w: any) => w.form === NAME)).toEqual([]);
      expect(await allRows(b)).toBe(before);
      expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], [404, 'FORM_NOT_FOUND']]);
    });
  }

  for (const [shape, overrideOpen, boundOpen] of [
    ['the pair\'s override withdraws the form, the bound row is open', false, true],
    ['the pair\'s override is open, the bound row withdraws the form (read today: closed, the withdrawal carried)', true, false],
  ] as const) {
    it(`M3 through both doors: no package ships the name, a row bound to the read-only base beside the pair's declared override of it; ${shape}: one \`form\` row in the pair, the override's body kept, and both doors answer as before (ablate: plan the pair's override at the pair's own address)`, async () => {
      const b = await booted({});
      await b.install(PAIR);
      await b.seedRow('view', NAME, PAIR, viewItem(overrideOpen, overrides));
      await b.seedRow('view', NAME, BASE, viewItem(boundOpen));
      await closedOnBothDoors(b);
      const result = await apply(b);
      expect(result.applied).toBe(true);
      expect(result.written.map((w: any) => [w.form, w.row.type, w.row.packageId])).toEqual([[NAME, 'form', PAIR]]);
      const [kept] = await activeBodies(b, 'form', NAME, PAIR);
      // The override's body is the one kept; a withdrawal the bound row carried narrows it to switched off.
      expect(kept.sharing).toEqual(overrideOpen ? { ...sharing(true), enabled: false } : sharing(false));
      expect(await rawRows(b, 'view', NAME, BASE)).toEqual([]);
      expect(await rawRows(b, 'view', NAME, PAIR)).toEqual([]);
      await closedOnBothDoors(b);
    });
  }

  for (const open of [false, true]) {
    it(`a row the read serves at another address than the package it is bound to (ruling record 7254350842): a module ships the form on its own object, the row bound to its App is ${open ? 'open' : 'switched off'}; it moves into the pair as the module's declared override, and both doors answer 404 before --apply and as the moved row says after it (ADR-0159 D7) (ablate: plan the row at the package it is bound to)`, async () => {
      const b = await booted({});
      const MODULE = `${BASE}.desk`;
      const TICKET = 'ftt_ticket';
      const TICKET_FORM = `${TICKET}.contact`;
      const TICKET_SLUG = 'ticket-37111';
      const data = { provider: 'object', object: TICKET };
      // The base as an App, as an installed App's manifest states it: its module's App.
      b.engine.registerApp({ id: BASE, name: 'forms37086', version: '1.0.0', type: 'app', namespace: 'ftt', objects: [INQUIRY] } as any);
      b.engine.registerApp({
        id: MODULE, name: 'forms37086-desk', version: '1.1.0', type: 'module', namespace: 'ftt',
        dependencies: { [BASE]: '^1.0.0' },
        objects: [{ ...INQUIRY, name: TICKET, label: 'Ticket' }],
        views: [{ object: TICKET, formViews: { contact: { ...body(true, TICKET_SLUG), data } } }],
      } as any);
      await b.engine.syncSchemas();
      await b.seedRow('view', TICKET_FORM, BASE, { name: TICKET_FORM, object: TICKET, viewKind: 'form', label: 'Stored', config: { ...body(open, TICKET_SLUG), data } });
      const doors = async () => [answered(await b.get(TICKET_SLUG)), (await b.get(TICKET_SLUG)).body?.label ?? null];
      // [ADR-0159 D7] A stored old-shape row is served as no form until the ceremony moves it.
      expect(await doors()).toEqual([[404, 'FORM_NOT_FOUND'], null]);
      const result = await apply(b);
      expect(result.census.forms.filter((f: any) => f.form === TICKET_FORM).map((f: any) => [f.address.packageId, f.outcome, f.destination?.kind])).toEqual([[MODULE, 'move', 'pair_override']]);
      const [moved] = await activeBodies(b, 'form', TICKET_FORM, PAIR);
      expect(moved).toMatchObject({ overrides: { package: MODULE } });
      expect(await rawRows(b, 'view', TICKET_FORM, BASE)).toEqual([]);
      expect(await doors()).toEqual(open ? [[200, undefined], 'Stored'] : [[404, 'FORM_NOT_FOUND'], null]);
      if (open) expect(answered(await b.post(TICKET_SLUG))).not.toEqual([404, 'FORM_NOT_FOUND']);
      else expect(answered(await b.post(TICKET_SLUG))).toEqual([404, 'FORM_NOT_FOUND']);
    });
  }
});

/**
 * [ADR-0159 D7] From protocol 19 a stored row is read under the name its
 * package's form is served under: at both doors, in the replacement check and
 * in the stored-forms census, so the ceremony lands the row's withdrawal on
 * that form. A row whose package cannot be told apart reads closed at every
 * package that ships the name. Each pin asserts status, `code` and that no
 * record was written (`closedOnBothDoors`), before `--apply` and after it.
 * The ablation (the reading removed from `expandUnderOwnName`) is recorded on
 * the PR.
 */
describe('[ADR-0159 D7] a stored row is read under the name its package\'s form is served under on protocol 19', () => {
  const engines: ObjectQL[] = [];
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
  const booted = async (ships: { forms?: unknown[]; views?: unknown[] }): Promise<Booted> => {
    const b = await boot(ships);
    engines.push(b.engine);
    return b;
  };
  const OTHER = 'com.example.other37112';
  const OTHER_PAIR = `${OTHER}.custom`;
  const list = { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } };
  /** The stored row: the container an 18 package shipped its form in, the form switched off with its link kept. */
  const storedRow = (extra: Record<string, unknown> = {}) => ({ name: OBJECT, ...container(false), ...extra });
  const apply = (b: Booted): Promise<any> => applyStoredFormsOf(b.protocol, { actor: null });
  const written = (result: any) => result.written.map((w: any) => [w.form, w.row.type, w.row.packageId, w.destination.kind]);
  /** The served `form` items of {@link NAME}: the package each is served at, and its anonymous switch. */
  const servedForms = async (b: Booted) => ((await b.protocol.getMetaItems({ type: 'form' })).items as any[])
    .filter((f) => f.name === NAME)
    .map((f) => [f._packageId ?? null, f.sharing?.allowAnonymous ?? null]);
  const withdrawalIn = async (b: Booted, pair: string) =>
    (await rawRows(b, 'form', NAME, pair)).map((r) => JSON.parse(r.metadata).sharing);

  it('CONTROL: with no stored row, the package\'s `form` item is open on both doors', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await openOnBothDoors(b);
  });

  it('the row closes its package\'s form: both doors answer 404 before --apply, the ceremony moves the withdrawal into the pair as that form\'s declared override, both doors answer 404 after it, and a second run finds nothing', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.seedRow('view', OBJECT, null, storedRow());
    await closedOnBothDoors(b);
    expect(await servedForms(b)).toEqual([]);
    const census = await listStoredFormsOf(b.protocol);
    expect(census.forms.map((f: any) => [f.form, f.outcome])).toEqual([[NAME, 'move']]);
    const result = await apply(b);
    expect(result.applied).toBe(true);
    expect(written(result)).toEqual([[NAME, 'form', PAIR, 'pair_override']]);
    expect(await withdrawalIn(b, PAIR)).toEqual([sharing(false)]);
    expect(await rawRows(b, 'view', OBJECT, null)).toEqual([]);
    expect(await servedForms(b)).toEqual([[BASE, false]]);
    await closedOnBothDoors(b);
    expect(await apply(b)).toMatchObject({ applied: true, written: [], removed: [], rowsChanged: [] });
    await closedOnBothDoors(b);
  });

  it('a row whose package cannot be told apart reads closed: two packages ship the form, both doors answer 404 before --apply, the ceremony closes the form in each, and both doors answer 404 after it', async () => {
    const b = await booted({ forms: [formItem(true)] });
    b.engine.registerApp({ id: OTHER, name: 'other37112', version: '1.0.0', namespace: 'fto', objects: [], forms: [formItem(true)] } as any);
    await b.engine.syncSchemas();
    expect((await servedForms(b)).sort()).toEqual([[BASE, true], [OTHER, true]].sort());
    await openOnBothDoors(b);
    await b.seedRow('view', OBJECT, null, storedRow());
    await closedOnBothDoors(b);
    const result = await apply(b);
    expect(result.applied).toBe(true);
    expect(written(result).sort()).toEqual([[NAME, 'form', PAIR, 'pair_override'], [NAME, 'form', OTHER_PAIR, 'pair_override']].sort());
    expect(await withdrawalIn(b, PAIR)).toEqual([sharing(false)]);
    expect(await withdrawalIn(b, OTHER_PAIR)).toEqual([sharing(false)]);
    expect((await servedForms(b)).sort()).toEqual([[BASE, false], [OTHER, false]].sort());
    await closedOnBothDoors(b);
  });

  it('the row\'s list keeps the name it had, and the row stays for it: only the form is read under its package\'s name', async () => {
    const b = await booted({ forms: [formItem(true)] });
    await b.seedRow('view', OBJECT, null, storedRow({ list }));
    const lists = async () => ((await b.protocol.getMetaItems({ type: 'view' })).items as any[]).map((v) => [v.name, v._packageId ?? null]);
    expect(await lists()).toEqual([[`${OBJECT}.${OBJECT}`, null]]);
    await closedOnBothDoors(b);
    expect(written(await apply(b))).toEqual([[NAME, 'form', PAIR, 'pair_override']]);
    expect(await lists()).toEqual([[`${OBJECT}.${OBJECT}`, null]]);
    await closedOnBothDoors(b);
  });

  it('CONTROL: the same row over a package that still ships a view of its name is closed before and after --apply', async () => {
    const b = await booted({ forms: [formItem(true)], views: [{ name: OBJECT, object: OBJECT, list }] });
    await b.seedRow('view', OBJECT, null, storedRow({ list }));
    await closedOnBothDoors(b);
    expect(written(await apply(b))).toEqual([[NAME, 'form', PAIR, 'pair_override']]);
    await closedOnBothDoors(b);
  });
});
