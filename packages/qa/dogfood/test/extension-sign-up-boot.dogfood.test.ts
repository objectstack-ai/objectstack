// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] What a boot does with an extension that would stop people from
 * signing up (rulings 7942120532 and 7950725563 on #42783): the server starts,
 * people sign up, and the error log names the setting on every boot.
 *
 * On a database without the field's column the field is not loaded. On one that
 * has it, the field and its data stay and only the setting is ignored. That a
 * sign-up fails without this is held by
 * `extension-sign-up-refusal.dogfood.test.ts`, on the same settings.
 */

import { describe, expect, it } from 'vitest';
import {
  APP, cel, databaseFile, index, startServer, SYSTEM, user, useSignUpServers, type Extension, type ServerOptions, type SignUpServer,
} from './extension-sign-up.testkit.js';

useSignUpServers();

async function on<T>(options: ServerOptions, run: (server: SignUpServer) => Promise<T>): Promise<T> {
  const server = await startServer(options);
  try { return await run(server); } finally { await server.stop(); }
}

const about = (lines: readonly string[]): string[] => lines.filter((line) => /^\[ObjectQLPlugin\] (Package '[^']+': )?Extension /.test(line));
const field = (server: SignUpServer, object = 'sys_user', name = 'acme_code'): any =>
  (server.ql.registry.getObject(object) as any).fields[name];
const twoSignUps = async (server: SignUpServer): Promise<number[]> => [await server.signUp('owner'), await server.signUp('second')];
/** A `beforeInsert` hook an app registers in code. */
const fill = (options: { packageId?: string }): ServerOptions['onStart'] => (ql) => {
  ql.registerHook('beforeInsert', async (h: any) => { h.input.data.acme_code = 'filled'; }, { object: 'sys_user', ...options });
};
const rule = (condition: string, name = 'acme_rule') => ({
  validations: [{ type: 'script', name, message: 'Refused by acme', condition: cel(condition) }],
});

/** Everything the sign-in library's tables must still accept: sign-up, sign-in, an administrator's new user and import, a system write. */
async function everyWayIn(server: SignUpServer): Promise<void> {
  expect(await twoSignUps(server)).toEqual([200, 200]);
  // The declared platform owner is an administrator once their address is verified.
  const owner = await server.ql.findOne('sys_user', { where: { email: 'owner@example.com' }, ...SYSTEM });
  await server.ql.update('sys_user', { id: owner!.id, email_verified: true }, SYSTEM);
  const signedIn = await server.signIn('owner');
  expect(signedIn.status).toBe(200);
  const cookie = signedIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const created = await server.auth('admin/create-user', {
    email: 'made@example.com', password: 'S3cure!Passw0rd-42788', name: 'made', role: 'user',
  }, { cookie });
  expect(created.status, await created.clone().text()).toBe(200);
  const imported = await server.route('admin/import-users', {
    format: 'json', passwordPolicy: 'temporary', mode: 'insert', rows: [{ email: 'imported@example.com', name: 'imported' }],
  }, { cookie });
  expect(imported.status, await imported.clone().text()).toBe(200);
  expect(await server.ql.findOne('sys_user', { where: { email: 'imported@example.com' }, ...SYSTEM }), await imported.text()).toBeTruthy();
  expect((await server.ql.find('sys_member', { ...SYSTEM })).length).toBeGreaterThan(0);
}

const REFUSED: Array<[string, Extension[]]> = [
  ['required', user({ required: true })],
  ['required, default current_user', user({ type: 'lookup', reference: 'sys_user', required: true, defaultValue: 'current_user' })],
  ['requiredWhen', user({ requiredWhen: cel("record.role == 'user'") })],
  ['a default below its own min', user({ type: 'number', min: 5, defaultValue: 1 })],
  ['a computed default above its own max', user({ type: 'number', max: 5, defaultValue: cel('3 + 4') })],
  ['storage.notNull', user({ storage: { notNull: true } })],
  ['required and storage.notNull', user({ required: true, storage: { notNull: true } })],
  ['storage.notNull, with a requiredWhen that only some people meet',
    user({ storage: { notNull: true }, requiredWhen: cel("record.email.startsWith('stranger')") })],
  ['unique, constant default', user({ unique: true, defaultValue: 'x' })],
  ['a unique index over a constant default', user({ defaultValue: 'x' }, index(['acme_code']))],
];

describe('a database without the field: it is not loaded (#42788)', () => {
  it.each(REFUSED)('%s', async (_what, extensions) => {
    const file = databaseFile();
    const packages = { [APP]: extensions };
    for (const boot of [1, 2]) {
      await on({ file, packages }, async (server) => {
        expect(field(server)).toBeUndefined();
        expect(await server.driver.listPhysicalColumns('sys_user')).not.toContain('acme_code');
        const lines = about(server.errors);
        expect(lines, `boot ${boot}`).toHaveLength(1);
        expect(lines[0]).toContain("'sys_user'");
        expect(lines[0]).toContain(APP);
        expect(lines[0]).toContain("started without the field 'acme_code'");
        if (boot === 1) await everyWayIn(server);
      });
    }
  }, 60_000);

  it('what reads the field is not loaded with it, and its neighbours are', async () => {
    const extensions: Extension[] = [{
      extend: 'sys_user',
      fields: {
        acme_code: { type: 'text', label: 'Code', required: true },
        acme_team: { type: 'text', label: 'Team', requiredWhen: cel('record.acme_code != null') },
      },
      indexes: [{ name: 'acme_code_ix', fields: ['acme_code'] }, { name: 'acme_team_ix', fields: ['acme_team'] }],
      validations: [
        ...rule("record.acme_code == 'bad'", 'acme_reads_code').validations,
        ...rule("record.acme_team == 'bad'", 'acme_reads_team').validations,
      ],
      place: [{ group: { key: 'acme', label: 'Acme', fields: ['acme_code', 'acme_team'] } }],
    }];
    await on({ packages: { [APP]: extensions } }, async (server) => {
      const object = server.ql.registry.getObject('sys_user') as any;
      expect(object.fields.acme_code).toBeUndefined();
      expect(object.fields.acme_team).toBeDefined();
      expect(object.fields.acme_team.requiredWhen).toBeUndefined();
      expect(object.indexes.map((i: any) => i.name).filter((n?: string) => n?.startsWith('acme'))).toEqual(['acme_team_ix']);
      expect((object.validations ?? []).map((v: any) => v.name).filter((n: string) => n.startsWith('acme'))).toEqual(['acme_reads_team']);
      expect(about(server.errors)).toHaveLength(1);
      await everyWayIn(server);
    });
  }, 60_000);
});

describe('a setting that is not a new field: only it is ignored (#42788)', () => {
  it.each<[string, Extension[], string]>([
    ['a unique index over the platform\'s own column', [{ extend: 'sys_user', ...index(['role']) }], "'role'"],
    ['the platform\'s name, declared again as a number',
      [{ extend: 'sys_user', fields: { name: { type: 'number', label: 'Full name', required: true } } }], "'name'"],
    ['a rule that refuses every new person', user({}, rule('isBlank(record.acme_code)')), "'acme_rule'"],
    ['a rule that cannot be evaluated', [{ extend: 'sys_user', ...rule('record.no_such_field > 3') }], "'acme_rule'"],
  ])('%s', async (_what, extensions, named) => {
    await on({ packages: { [APP]: extensions } }, async (server) => {
      const lines = about(server.errors);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(named);
      expect(lines[0]).toContain(APP);
      if (named === "'name'") expect(field(server, 'sys_user', 'name').label).toBe('Full name');
      await everyWayIn(server);
    });
  }, 60_000);

  it.each(['sys_account', 'sys_session', 'sys_member'])('required on %s', async (object) => {
    const extensions = [{ extend: object, fields: { acme_code: { type: 'text', label: 'Code', required: true } } }];
    await on({ packages: { [APP]: extensions } }, async (server) => {
      expect(about(server.errors)).toHaveLength(1);
      await everyWayIn(server);
    });
  }, 60_000);

  it('required on sys_organization: an organization can be created', async () => {
    const extensions = [{ extend: 'sys_organization', fields: { acme_code: { type: 'text', label: 'Code', required: true } } }];
    await on({ packages: { [APP]: extensions } }, async (server) => {
      expect(about(server.errors)).toHaveLength(1);
      await server.ql.insert('sys_organization', { id: 'org_new', name: 'New', slug: 'new' }, SYSTEM);
      await everyWayIn(server);
    });
  }, 60_000);

  it.each(['sys_account', 'sys_session', 'sys_member'])('a rule that refuses every new row of %s', async (object) => {
    await on({ packages: { [APP]: [{ extend: object, ...rule('previous == null') }] } }, async (server) => {
      const lines = about(server.errors);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(`'${object}'`);
      await everyWayIn(server);
    });
  }, 60_000);

  it('two packages that stop sign-ups only together: the later one\'s rule is ignored', async () => {
    const packages = {
      'com.acme.first': user({ defaultValue: 'a' }),
      'com.acme.second': [{ extend: 'sys_user', ...rule("record.acme_code == 'a'") }],
    };
    await on({ packages }, async (server) => {
      expect(field(server).defaultValue).toBe('a');
      const lines = about(server.errors);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("'com.acme.second'");
      await everyWayIn(server);
    });
  }, 60_000);
});

describe('a rule or a limit that refuses only some people: it is kept, with a warning (#42788)', () => {
  const kept = (server: SignUpServer, named: string): void => {
    expect(about(server.errors)).toEqual([]);
    const lines = about(server.warnings);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(named);
    expect(lines[0]).toContain('so the server keeps it');
  };

  it('only one company\'s addresses may sign up', async () => {
    const packages = { [APP]: [{ extend: 'sys_user', ...rule("record.email != 'owner@example.com' && !record.email.startsWith('acme')") }] };
    await on({ packages }, async (server) => {
      kept(server, "'acme_rule'");
      expect(await server.signUp('owner')).toBe(200);
      expect(await server.signUp('stranger')).not.toBe(200);
      expect(await server.signUp('acme-ann')).toBe(200);
      expect((await server.ql.find('sys_user', { ...SYSTEM })).map((u: any) => u.email).sort())
        .toEqual(['acme-ann@example.com', 'owner@example.com']);
    });
  }, 60_000);

  it('only one address range may start a session', async () => {
    const file = databaseFile();
    await on({ file }, async (server) => { expect(await server.signUp('owner')).toBe(200); });
    const packages = { [APP]: [{ extend: 'sys_session', ...rule("!record.ip_address.startsWith('10.0.')") }] };
    await on({ file, packages }, async (server) => {
      kept(server, "'acme_rule'");
      expect((await server.signIn('owner', '203.0.113.9')).status).not.toBe(200);
      expect((await server.signIn('owner', '10.0.0.7')).status).toBe(200);
    });
  }, 60_000);

  it.each([['com.acme.invites', 'sys_user'], ['com.acme.gate', 'sys_user'], ['com.acme.gate', '*']])('only people the hook of %s on %s lets in may sign up', async (packageId, object) => {
    const packages = {
      'com.acme.invites': [{ extend: 'sys_user', fields: { invite_status: { type: 'text', label: 'Invitation' } } }],
      [APP]: [{ extend: 'sys_user', ...rule("record.invite_status != 'accepted'") }],
    };
    const onStart: ServerOptions['onStart'] = (ql) => {
      ql.registerHook('beforeInsert', async (h: any) => {
        if (h.object !== 'sys_user') return;
        h.input.data.invite_status = h.input.data.email.startsWith('stranger') ? 'none' : 'accepted';
      }, { object, packageId });
    };
    await on({ packages, onStart }, async (server) => {
      kept(server, "'acme_rule'");
      expect(await server.signUp('owner')).toBe(200);
      expect(await server.signUp('stranger')).not.toBe(200);
      expect(await server.signUp('friend')).toBe(200);
    });
  }, 60_000);

  it('a value is required of everyone but one company\'s addresses', async () => {
    await on({ packages: { [APP]: user({ requiredWhen: cel("record.email.startsWith('stranger')") }) } }, async (server) => {
      expect(about(server.errors)).toEqual([]);
      expect(await server.signUp('owner')).toBe(200);
      expect(await server.signUp('stranger')).not.toBe(200);
    });
    await on({ packages: { [APP]: user({ requiredWhen: cel("record.email != 'owner@example.com' && !record.email.startsWith('acme')") }) } }, async (server) => {
      kept(server, "'acme_code'");
      expect(await server.signUp('owner')).toBe(200);
      expect(await server.signUp('stranger')).not.toBe(200);
      expect(await server.signUp('acme-ann')).toBe(200);
    });
  }, 60_000);

  it('the platform\'s name, declared again shorter', async () => {
    const packages = { [APP]: [{ extend: 'sys_user', fields: { name: { type: 'text', label: 'Full name', required: true, maxLength: 6 } } }] };
    await on({ packages }, async (server) => {
      kept(server, "'name'");
      expect(field(server, 'sys_user', 'name').maxLength).toBe(6);
      expect(await server.signUp('owner')).toBe(200);
      expect(await server.signUp('longer-name')).not.toBe(200);
    });
  }, 60_000);
});

describe('a running server where another package is installed, or the same one is loaded again (#42788)', () => {
  it('does not bring back what it ignores', async () => {
    const extensions = [
      { extend: 'sys_user', fields: { name: { type: 'number', label: 'Full name', required: true } }, ...rule('previous == null') },
    ];
    await on({ packages: { [APP]: extensions } }, async (server) => {
      const ignored = (): void => {
        const object = server.ql.registry.getObject('sys_user') as any;
        expect((object.validations ?? []).map((v: any) => v.name)).not.toContain('acme_rule');
        expect(object.fields.name.type).toBe('text');
      };
      ignored();
      expect(about(server.errors)).toHaveLength(2);
      await server.install({ 'com.acme.other': [{ extend: 'sys_user', fields: { acme_team: { type: 'text', label: 'Team' } } }] });
      ignored();
      expect(field(server, 'sys_user', 'acme_team')).toBeDefined();
      await server.install({ [APP]: structuredClone(extensions) });
      ignored();
      expect(about(server.errors)).toHaveLength(2);
      await everyWayIn(server);
    });
  }, 60_000);
});

describe('a database that has the field: it stays, and only the setting is ignored (#42788)', () => {
  /** A database an earlier version left: the extension served as written, and one person with a value. */
  async function upgraded(extensions: Extension[], value: unknown): Promise<string> {
    const file = databaseFile();
    await on({ file, packages: { [APP]: extensions }, asWritten: true }, async ({ ql }) => {
      await ql.insert('sys_user', { id: 'usr_old', name: 'old', email: 'old@example.com', acme_code: value }, SYSTEM);
    });
    return file;
  }

  it.each<[string, Extension[], unknown]>(REFUSED.filter(([what]) => !what.includes('storage.notNull'))
    .map(([what, extensions]) => [what, extensions, what.includes('current_user') ? 'usr_old' : what.includes('min') ? 7 : what.includes('max') ? 2 : 'kept']))(
    '%s', async (_what, extensions, value) => {
      const file = await upgraded(extensions, value);
      for (const boot of [1, 2]) {
        await on({ file, packages: { [APP]: extensions } }, async (server) => {
          const stored = async () => (await server.ql.findOne('sys_user', { where: { id: 'usr_old' }, ...SYSTEM }))?.acme_code;
          expect(field(server)).toBeDefined();
          expect(await stored()).toEqual(value);
          const lines = about(server.errors);
          expect(lines, `boot ${boot}`).toHaveLength(1);
          expect(lines[0]).toContain('its stored data are kept');
          if (boot === 1) {
            await everyWayIn(server);
            const written = typeof value === 'number' ? 5 : value === 'usr_old' ? null : 'changed';
            await server.ql.update('sys_user', { id: 'usr_old', acme_code: written }, SYSTEM);
            expect(await stored()).toEqual(written);
            await server.ql.update('sys_user', { id: 'usr_old', acme_code: value }, SYSTEM);
          }
        });
      }
    }, 60_000);

  it('a NOT NULL column already in the database: the server starts, people sign in, and the log names the command', async () => {
    const extensions = user({ storage: { notNull: true } });
    const file = databaseFile();
    // The hook the package then declared makes the setting work, so the column is created NOT NULL.
    const hooks = [{ name: 'fill', object: 'sys_user', events: ['beforeInsert'] }];
    await on({ file, packages: { [APP]: extensions }, hooks, onStart: fill({ packageId: APP }) }, async (server) => {
      expect(about(server.errors)).toEqual([]);
      expect(about(server.warnings)).toHaveLength(1);
      expect(await server.signUp('owner')).toBe(200);
    });
    await on({ file, packages: { [APP]: extensions } }, async (server) => {
      expect((await server.signIn('owner')).status).toBe(200);
      const lines = about(server.errors);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('`os migrate apply`');
      // The command's own finding and its own fix: after it, people sign up again.
      expect(await server.signUp('second')).not.toBe(200);
      const drift = (await server.driver.detectManagedDrift()).filter((d: any) => d.column === 'acme_code');
      expect(drift.map((d: any) => d.op.type)).toContain('relax_not_null');
      await server.driver.applyMigrationEntries(drift.filter((d: any) => d.op.type === 'relax_not_null'));
      expect(await server.signUp('third')).toBe(200);
    });
  }, 60_000);

  it('a unique index over the platform\'s own column already in the database: the log says to drop it', async () => {
    const extensions = [{ extend: 'sys_user', ...index(['role']) }];
    const file = databaseFile();
    await on({ file, packages: { [APP]: extensions }, asWritten: true }, async (server) => {
      expect(await server.signUp('owner')).toBe(200);
    });
    await on({ file, packages: { [APP]: extensions } }, async (server) => {
      expect((await server.signIn('owner')).status).toBe(200);
      expect(about(server.errors)[0]).toContain('drop it by hand');
      await server.driver.getKnex().raw('DROP INDEX acme_ix');
      expect(await server.signUp('second')).toBe(200);
    });
  }, 60_000);
});

describe('a hook that fills the field (#42788)', () => {
  it.each<[string, { packageId?: string }]>([
    ['naming its package', { packageId: APP }], ['naming no package', {}],
  ])('registered in code, %s: the field is served as written, with a warning', async (_what, options) => {
    await on({ packages: { [APP]: user({ required: true }) }, onStart: fill(options) }, async (server) => {
      expect(field(server).required).toBe(true);
      expect(about(server.errors)).toEqual([]);
      expect(about(server.warnings)).toHaveLength(1);
      await everyWayIn(server);
      expect((await server.ql.find('sys_user', { ...SYSTEM })).map((u: any) => u.acme_code)).toContain('filled');
    });
  }, 60_000);

  it('registered in code, on a field that is also NOT NULL', async () => {
    const packages = { [APP]: user({ required: true, storage: { notNull: true } }) };
    await on({ packages, onStart: fill({ packageId: APP }) }, async (server) => {
      expect(about(server.errors)).toEqual([]);
      await everyWayIn(server);
    });
  }, 60_000);

  it.each<[string, Extension[], string]>([
    ['required, of another package', user({ required: true }), 'com.other'],
    ['storage.notNull, of another package', user({ storage: { notNull: true } }), 'com.other'],
    ['unique with a constant default, of its own package', user({ unique: true, defaultValue: 'x' }), APP],
    ['a default longer than its maxLength, of its own package', user({ maxLength: 8, defaultValue: 'far too long' }), APP],
  ])('the setting is ignored, and the field is there for the hook to write, and stays: %s', async (_what, extensions, packageId) => {
    let n = 0;
    const onStart: ServerOptions['onStart'] = (ql) => {
      ql.registerHook('beforeInsert', async (h: any) => { h.input.data.acme_code = `hook-${n++}`; }, { object: 'sys_user', packageId });
    };
    await on({ packages: { [APP]: extensions }, onStart }, async (server) => {
      expect(about(server.errors)).toHaveLength(1);
      await everyWayIn(server);
      const written = async () => (await server.ql.findOne('sys_user', { where: { email: 'second@example.com' }, ...SYSTEM }))?.acme_code;
      expect(await written()).toMatch(/^hook-/);
      // The field has values now, so it stays when the hook goes.
      server.ql.unregisterHooksByPackage(packageId);
      await server.install({ 'com.acme.other': [{ extend: 'sys_user', fields: { acme_team: { type: 'text', label: 'Team' } } }] });
      expect(await written()).toMatch(/^hook-/);
      expect(await server.signUp('third')).toBe(200);
    });
  }, 60_000);
});

describe('a package registered after start (#42788)', () => {
  it('keeps its field, without the setting', async () => {
    await on({ late: { [APP]: user({ required: true }) } }, async (server) => {
      expect(field(server)).toBeDefined();
      expect(field(server).required).toBeUndefined();
      expect(await server.driver.listPhysicalColumns('sys_user')).toContain('acme_code');
      expect(about(server.errors)).toHaveLength(1);
      await everyWayIn(server);
    });
  }, 60_000);

  it('its rule that refuses every new person is ignored too', async () => {
    await on({ late: { [APP]: [{ extend: 'sys_user', ...rule('previous == null') }] } }, async (server) => {
      expect(about(server.errors)).toHaveLength(1);
      await everyWayIn(server);
    });
  }, 60_000);
});

it('a server with nothing to refuse logs nothing and serves every extension as written', async () => {
  const extensions = user({ required: true, defaultValue: 'x' }, rule("record.acme_code == 'bad'"));
  await on({ packages: { [APP]: extensions } }, async (server) => {
    expect(about(server.errors)).toEqual([]);
    expect(about(server.warnings)).toEqual([]);
    expect(field(server)).toMatchObject({ required: true, defaultValue: 'x' });
    await everyWayIn(server);
  });
}, 60_000);
