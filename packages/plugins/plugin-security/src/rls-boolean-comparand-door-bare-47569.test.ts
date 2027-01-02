// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47569] A row-level policy may name a yes/no field alone (`active`,
 * `!record.active`). The read shows, and the write check admits, exactly what the
 * comparison written out does, an empty value included. A condition on any other
 * field, and one on a field whose type is not known, still matches no row.
 *
 * Driven through the real engine, the real plugin and `SqlDriver`, as a member
 * whose permission set holds one policy with the predicate as `using` and as
 * `check`.
 *
 * The SQLite cell always runs. The PostgreSQL and MySQL cells run where
 * `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` is set and are named skips
 * otherwise; CI's permission live cells set both. Each owns one schema (PostgreSQL) or database (MySQL), created
 * before and dropped after.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from './security-plugin.js';
import { RLSCompiler, RLS_DENY_FILTER, type RlsFieldGuard } from './rls-compiler.js';
import { defaultPermissionSets } from './objects/default-permission-sets.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYS_CTX = { isSystem: true, userId: 'usr_system' };
const MEMBER_DEFAULT = defaultPermissionSets.find((p) => p.name === 'member_default')!;
const SPACE = `rls_bare_boolean_${process.pid}_${Date.now().toString(36)}`;
const DEAL = 'qa_bare_boolean';

/** `yes_2` is active with a score of 2; `empty_empty` holds neither value. */
const ACTIVE = { yes: true, no: false, empty: null } as const;
const SCORE = { 1: 1, 2: 2, empty: null } as const;
const ROWS = Object.entries(ACTIVE).flatMap(([a, active]) =>
  Object.entries(SCORE).map(([s, score]) => ({ id: `${a}_${s}`, active, starred: active, score })));
const where = (test: (row: (typeof ROWS)[number]) => boolean) => ROWS.filter(test).map((row) => row.id).sort();

/** predicate, the rows it is true for, and the same test written out. */
const CASES: ReadonlyArray<readonly [predicate: string, rows: string[], written: string]> = [
  ['active', where((r) => r.active === true), 'active == true'],
  ['record.active', where((r) => r.active === true), 'record.active == true'],
  ['!record.active', where((r) => r.active === false), 'record.active == false'],
  ['!!active', where((r) => r.active === true), 'active == true'],
  ['record.starred', where((r) => r.active === true), 'record.starred == true'],
  ['!record.starred', where((r) => r.active === false), 'record.starred == false'],
  ['active && score > 1', ['yes_2'], 'active == true && score > 1'],
  ['!active && score > 1', ['no_2'], 'active == false && score > 1'],
  ['active || score > 1', where((r) => r.active === true || r.score === 2), 'active == true || score > 1'],
  ['!active || score > 1', where((r) => r.active === false || r.score === 2), 'active == false || score > 1'],
  ['!(active || score > 1)', ['no_1'], 'active == false && score <= 1'],
  // Here the score alone may decide: a score of 1 makes the pair false whatever `active` holds.
  ['!(active && score > 1)', where((r) => r.active === false || r.score === 1), 'active == false || score <= 1'],
  ['active && owner_name == current_user.id', [], 'active == true && owner_name == current_user.id'],
];
/** The older spellings, beside the rows they always matched. */
const UNCHANGED: ReadonlyArray<readonly [predicate: string, rows: string[]]> = [
  ['active != true', where((r) => r.active !== true)],
  ['!(active == true)', where((r) => r.active !== true)],
  ['active == null', where((r) => r.active === null)],
];
const REFUSED = [
  'title', '!score', 'ghost', 'account', 'record.account.active', 'active && record.account.active', 'active || title',
];

interface Cell {
  readonly id: string;
  readonly url?: string;
  readonly config: (url: string) => Record<string, unknown>;
  readonly create?: string;
  readonly drop?: string;
}
const inDatabase = (url: string, database: string) => {
  const target = new URL(url);
  target.pathname = `/${database}`;
  return target.toString();
};
const CELLS: Cell[] = [
  { id: 'sqlite', url: ':memory:', config: (filename) => ({ client: 'better-sqlite3', connection: { filename }, useNullAsDefault: true }) },
  {
    id: 'postgres',
    url: process.env.OS_TEST_POSTGRES_URL,
    config: (connection) => ({ client: 'pg', connection, searchPath: [SPACE] }),
    create: `CREATE SCHEMA ${SPACE}`,
    drop: `DROP SCHEMA IF EXISTS ${SPACE} CASCADE`,
  },
  {
    id: 'mysql',
    url: process.env.OS_TEST_MYSQL_URL,
    config: (url) => ({ client: 'mysql2', connection: inDatabase(url, SPACE) }),
    create: `CREATE DATABASE ${SPACE}`,
    drop: `DROP DATABASE IF EXISTS ${SPACE}`,
  },
];

/** One statement on the server itself, outside the test's own schema or database. */
async function onServer(cell: Cell, statement: string | undefined): Promise<void> {
  if (!statement) return;
  const server = new SqlDriver({ client: cell.id === 'mysql' ? 'mysql2' : 'pg', connection: cell.url } as never);
  try {
    await server.execute(statement);
  } finally {
    await server.disconnect();
  }
}

/** One permission set per predicate, whose only policy uses it for the rows and for the writes. */
const setName = (predicate: string) =>
  `qa_${[...predicate].map((c) => (/[a-z0-9]/.test(c) ? c : `_${c.charCodeAt(0)}_`)).join('')}`;
const SETS = [
  ...CASES.flatMap(([predicate, , written]) => [predicate, written]),
  ...UNCHANGED.map(([predicate]) => predicate),
  ...REFUSED,
].filter((predicate, i, all) => all.indexOf(predicate) === i).map((predicate) => PermissionSetSchema.parse({
  name: setName(predicate),
  objects: { [DEAL]: { allowRead: true, allowCreate: true, allowEdit: true } },
  rowLevelSecurity: [{ name: 'bare_boolean', object: DEAL, operation: 'all', using: predicate, check: predicate }],
}));

async function boot(config: Record<string, unknown>) {
  const driver = new SqlDriver(config as never);
  const engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.objectstack.qa.bare-boolean',
    name: 'Bare boolean',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [
      {
        name: DEAL,
        label: 'Deal',
        sharingModel: 'public_read_write',
        fields: {
          title: { name: 'title', type: 'text' },
          active: { name: 'active', type: 'boolean' },
          starred: { name: 'starred', type: 'toggle' },
          score: { name: 'score', type: 'number' },
          owner_name: { name: 'owner_name', type: 'text' },
          account: { name: 'account', type: 'lookup', reference: 'qa_bare_boolean_account' },
        },
      },
      {
        name: 'qa_bare_boolean_account',
        label: 'Account',
        fields: { active: { name: 'active', type: 'boolean' } },
      },
    ],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  const listeners: Array<(event: { type: string; name: string; state: string }) => void> = [];
  const services: Record<string, unknown> = {
    protocol: { onMetadataMutation: (listener: (typeof listeners)[number]) => { listeners.push(listener); return () => undefined; } },
    manifest: { register: vi.fn() },
    objectql: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER_DEFAULT, ...SETS].find((s) => s.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_DEFAULT, ...SETS],
    },
  };
  const ctx = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerService: vi.fn(),
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const plugin = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await plugin.init(ctx as never);
  await plugin.start(ctx as never);
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);
  for (const row of ROWS) await engine.insert(DEAL, { ...row, title: 'Seed' }, { context: SYS_CTX } as never);

  const caller = (predicate: string) => ({
    userId: 'usr_member', positions: ['qa_pos'], permissions: [setName(predicate)], posture: 'MEMBER',
  });
  /** The rows the member's read shows. */
  const shown = async (predicate: string): Promise<string[]> =>
    ((await engine.find(DEAL, { where: { title: 'Seed' }, context: caller(predicate) } as never)) as Array<{ id: string }>)
      .map((row) => row.id).sort();
  let seq = 0;
  /** What the member's insert of these values answers: `admitted`, or the refusal's code. */
  const write = (predicate: string, values: Record<string, unknown>) =>
    engine.insert(DEAL, { id: `w${++seq}`, title: 'Written', ...values }, { context: caller(predicate) } as never)
      .then(() => 'admitted', (e: unknown) => (e as { code?: string }).code);
  /** The rows of {@link ROWS} whose values the member may write; an empty value is left out of the insert. */
  const admitted = async (predicate: string): Promise<string[]> => {
    const out: string[] = [];
    for (const row of ROWS) {
      const { id, ...values } = row;
      const verdict = await write(predicate, Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)));
      if (verdict === 'admitted') out.push(id);
      else expect(verdict, `${predicate} on ${id}`).toBe('PERMISSION_DENIED');
    }
    return out.sort();
  };
  /** Says that the object changed, as a publish does. */
  const published = () => listeners.forEach((listener) => listener({ type: 'object', name: DEAL, state: 'active' }));
  return { engine, shown, write, admitted, published };
}

for (const cell of CELLS) {
  describe.skipIf(!cell.url)(`[#47569] a row-level policy on a yes/no field alone · ${cell.id}`, () => {
    let t: Awaited<ReturnType<typeof boot>>;
    beforeAll(async () => {
      await onServer(cell, cell.create);
      t = await boot(cell.config(cell.url!));
    }, 120_000);
    afterAll(async () => {
      await t?.engine.destroy();
      await onServer(cell, cell.drop);
    });

    it.each(CASES)('%s: the read and the write check answer as the comparison written out', async (predicate, rows, written) => {
      for (const spelling of [predicate, written]) {
        expect(await t.shown(spelling), `read: ${spelling}`).toEqual(rows);
        expect(await t.admitted(spelling), `write: ${spelling}`).toEqual(rows);
      }
    });

    it.each(UNCHANGED)('%s matches the rows it matched', async (predicate, rows) => {
      expect(await t.shown(predicate)).toEqual(rows);
      expect(await t.admitted(predicate)).toEqual(rows);
    });

    it.each(REFUSED)('%s shows no row and admits no write', async (predicate) => {
      expect(await t.shown(predicate)).toEqual([]);
      expect(await t.admitted(predicate)).toEqual([]);
    });
  });
}

describe('[#47569] what the compiler knows of the field', () => {
  const guard = (fields: Record<string, string>): RlsFieldGuard => ({
    declared: new Set(['id', ...Object.keys(fields)]),
    number: new Map(Object.entries(fields).map(([name, type]) => [name, { type }])),
  });
  const policy = { name: 'p', object: DEAL, operation: 'all', using: 'active', check: '!active' } as never;
  const both = (fieldGuard: RlsFieldGuard | undefined) => {
    const compiler = new RLSCompiler();
    return [compiler.compileFilter([policy], {} as never, 'using', fieldGuard), compiler.compileFilter([policy], {} as never, 'check', fieldGuard)];
  };

  it('a yes/no field compiles for the rows and for the writes', () => {
    expect(both(guard({ active: 'boolean' }))).toEqual([{ active: true }, { active: false }]);
  });

  it.each([
    ['changed to a text field', guard({ active: 'text' })],
    ['retired', guard({ title: 'text' })],
    ['on an object that is not registered yet', undefined],
    ['on an object whose column types were not read', { declared: new Set(['id', 'active']) }],
  ])('a field %s gives no row and no write', (_, fieldGuard) => {
    expect(both(fieldGuard)).toEqual([RLS_DENY_FILTER, RLS_DENY_FILTER]);
  });

  it('a dropped policy on a bare field says so, and one whose caller value is missing keeps its own reason', () => {
    const warn = vi.fn();
    const compiler = new RLSCompiler();
    compiler.setLogger({ warn } as never);
    const run = (using: string) => {
      warn.mockClear();
      compiler.compileFilter([{ ...(policy as object), using } as never], {} as never, 'using', guard({ active: 'boolean', title: 'text' }));
      return warn.mock.calls.map(([message]) => String(message));
    };
    expect(run('title')).toEqual([expect.stringContaining('"title" is a "text" field, not a yes/no field')]);
    expect(run('active && title == current_user.nope')).toEqual([expect.stringContaining('unresolved-variable')]);
  });

  it('the row condition of a field permission takes it too', () => {
    const compiler = new RLSCompiler();
    expect(compiler.compileRowPredicate('!active', {} as never, guard({ active: 'boolean' })).filter).toEqual({ active: false });
    expect(compiler.compileRowPredicate('!active', {} as never, guard({ active: 'text' })).filter).toBeNull();
  });
});

describe('[#47569] a field that changes while the server runs', () => {
  it('follows the type the object declares now', async () => {
    const t = await boot(CELLS[0].config(':memory:'));
    try {
      expect(await t.shown('active')).toEqual(where((r) => r.active === true));
      expect(await t.write('active || score > 1', { score: 2 })).toBe('admitted');
      const schema = t.engine.getSchema(DEAL) as { fields: Record<string, unknown> };
      const { active: _, ...others } = schema.fields;
      for (const fields of [{ ...others, active: { name: 'active', type: 'text' } }, others]) {
        t.engine.registry.registerObject({ ...schema, fields } as never, 'com.objectstack.qa.bare-boolean');
        t.published();
        expect(await t.shown('active')).toEqual([]);
        // The score alone would admit it, but a predicate that no longer compiles admits nothing.
        expect(await t.shown('active || score > 1')).toEqual([]);
        expect(await t.write('active || score > 1', { score: 2 })).toBe('PERMISSION_DENIED');
      }
    } finally {
      await t.engine.destroy();
    }
  });
});
