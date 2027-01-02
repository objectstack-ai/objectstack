// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46124] A boot of installed apps with no project beside them: what its
 * database holds that nothing declares, and the words of the refusals. The
 * commands' own runs over a real install ledger are
 * `commands/migrate/installs-only.integration.test.ts` and the last cases of
 * `commands/migrate/value-shapes.installed-apps.integration.test.ts`; pinned
 * here is what those cannot stage: a database that cannot be asked, and each
 * way a run can load no app object.
 */

import { describe, expect, it } from 'vitest';
import {
  dataInUseUnseen,
  engineWithinReach,
  measureInstalledAppsAlone,
  namedNotRead,
  refuseWithoutAppObjects,
  externalNames,
  unexaminedFields,
  verifiedRunIncomplete,
  verifiedRunRecordedOver,
  verifiedRunRefusal,
  withUnexaminedNamed,
  type InstalledAppsAlone,
  type ObjectOutOfReach,
} from './installed-packages-reading.js';
// Pay the first transform of these dist-resolved workspace deps at MODULE LOAD: the
// source under test reaches them through dynamic `import()`s (`scripts/check-test-source-alias.mjs`).
import '@objectstack/cloud-connection';
import '@objectstack/metadata-core';
import '@objectstack/metadata-protocol';
import '@objectstack/runtime';
import '@objectstack/service-datasource';
import '@objectstack/spec/system';

const APP = { id: 'com.example.crm', version: '1.0.0' };
const UNREAD = { file: 'com.example.old.json', id: 'com.example.old', version: '2.0.0', reason: 'incompatible_protocol', message: 'built for another protocol major' };
const reading = (read: unknown[], notRead: unknown[] = []) => ({ installedPackages: { reading: { ledger: '/ledger', read, notRead } } });
const NO_PROJECT = { servedBoot: { mirrored: false, reason: 'nothing-to-compose' } };
/** No file of the ledger is broken; what each case sets is the rest. */
const ALONE = { undeclared: [] as string[], unread: null, studioObjects: false, brokenRecords: [] as string[], outOfReach: [] as ObjectOutOfReach[] };
const kernel = { getService: () => ({ registry: { getAllObjects: () => [], getObjectContributors: () => [] } }) };

const messageOf = (composition: unknown, loaded: string[] = ['sys_user']): string | null => {
  try { refuseWithoutAppObjects(composition as never, loaded, 'walk'); return null; } catch (error) { return (error as Error).message; }
};

describe('measureInstalledAppsAlone', () => {
  it('asks nothing where a project was composed, or no app is installed', async () => {
    const driver = { execute: () => { throw new Error('asked'); } };
    expect(await measureInstalledAppsAlone({ composition: reading([APP]) as never, driver, kernel })).toBeNull();
    expect(await measureInstalledAppsAlone({ composition: { ...NO_PROJECT, ...reading([]) } as never, driver, kernel })).toBeNull();
  });

  it.each([
    ['a package of the install record under an id of its own', 'crm_lead', { packageId: 'com.example.crm.module', ownership: 'own', definition: { _provenance: 'package' } }, false],
    ['an object row bound to no package', 'crm_lead', { packageId: 'sys_metadata', ownership: 'own', definition: { _provenance: 'org' } }, true],
    ['an object row bound to the installed app', 'crm_lead', { packageId: APP.id, ownership: 'overlay', definition: { _provenance: 'org' } }, true],
    ['a stored extension of the app\'s object', 'crm_lead', { packageId: `${APP.id}.custom`, ownership: 'extend', definition: { _provenance: 'org' } }, false],
    ['an object row of the platform\'s', 'sys_user', { packageId: 'sys_metadata', ownership: 'overlay', definition: { _provenance: 'org' } }, false],
  ])('tells an object made in Studio by its stored row: %s', async (_label, name, layer, studioObjects) => {
    const registry = { getAllObjects: () => [{ name }], getObjectContributors: () => [layer] };
    const alone = await measureInstalledAppsAlone({ composition: { ...NO_PROJECT, ...reading([APP]) } as never, driver: {}, kernel: { getService: () => ({ registry }) } });
    expect(alone?.studioObjects).toBe(studioObjects);
  });

  it('a database that cannot be asked is unread, and a full --apply is refused over it', async () => {
    const composition = { ...NO_PROJECT, ...reading([APP]) };
    const alone = await measureInstalledAppsAlone({ composition: composition as never, driver: {}, kernel });
    expect(alone).toMatchObject({ undeclared: [], unread: expect.any(String) });
    const measured = { ...composition, installedAppsAlone: alone } as never;
    expect(verifiedRunRefusal(measured, 'x', null, 'Nothing was written.')).toMatchObject({
      error: 'tables_not_declared',
      message: expect.stringContaining('Refused: the tables of this database could not be listed ('),
    });
    // Nothing is known of any table, so the one way out is the one that does not speak of them.
    const message = verifiedRunRefusal(measured, 'x', null, 'Nothing was written.')?.message ?? '';
    expect(message).toContain('project\'s root');
    expect(message).not.toMatch(/install it again|back the tables up/);
    expect(verifiedRunIncomplete(measured, 'No violation found', null)).toMatchObject({
      error: 'tables_not_declared', refused: '--apply is refused while the tables of this database cannot be listed.',
    });
  });
});

describe('the answers over tables that nothing declares', () => {
  const over = (studioObjects: boolean) => ({
    ...NO_PROJECT, ...reading([APP]), installedAppsAlone: { ...ALONE, undeclared: ['gone_a', 'gone_b'], studioObjects },
  }) as never;

  it('refuse a full --apply, the safest way out first', () => {
    const message = verifiedRunRefusal(over(false), 'x', null, 'Nothing was written.')?.message ?? '';
    expect(message).toContain('2 table(s) of this database hold rows and are declared by nothing here (gone_a, gone_b)');
    const order = ['project\'s root', 'install it again', 'back the tables up and remove them'].map((words) => message.indexOf(words));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(message).not.toMatch(/DROP|DELETE/);
  });

  it('do not refuse it where an object made in Studio is loaded, and never read as a clean pass', () => {
    expect(verifiedRunRefusal(over(true), 'x', null, 'Nothing was written.')).toBeNull();
    const incomplete = verifiedRunIncomplete(over(true), 'No violation found', null);
    expect(incomplete).toMatchObject({ error: 'tables_not_declared', refused: expect.stringContaining('record NO verified run') });
    expect(verifiedRunRecordedOver(over(true), 'The flag was recorded.')).toBeNull();
    expect(dataInUseUnseen(over(true))).toMatch(/^2 table\(s\) .*\(gone_a, gone_b\)\. They were NOT examined, so this is no verified run\./);
    // Refused before it writes: the refusal is that run's answer.
    expect(dataInUseUnseen(over(false))).toBeNull();
  });

  it('are absent when every table is declared', () => {
    const all = { ...NO_PROJECT, ...reading([APP]), installedAppsAlone: ALONE } as never;
    expect(verifiedRunRefusal(all, 'x', null, 'Nothing was written.')).toBeNull();
    expect(verifiedRunIncomplete(all, 'No violation found', null)).toBeNull();
    expect(verifiedRunRecordedOver(all, 'The flag was recorded.')).toBeNull();
  });
});

describe('the answers over an installed app that could not be read, with no project', () => {
  const over = (studioObjects: boolean, brokenRecords: string[] = []) => ({
    ...NO_PROJECT, ...reading([], [UNREAD]), installedAppsAlone: { ...ALONE, studioObjects, brokenRecords },
  }) as never;
  const refusal = (composition: never) => verifiedRunRefusal(composition, 'x', null, 'Nothing was written.');

  it('refuse a full --apply where no object made in Studio is loaded', () => {
    expect(refusal(over(false))?.error).toBe('installed_packages_not_read');
  });

  it('do not refuse it where one is, and never read as a clean pass', () => {
    expect(refusal(over(true))).toBeNull();
    expect(verifiedRunIncomplete(over(true), 'No violation found', null)).toMatchObject({
      error: 'installed_packages_not_read', refused: expect.stringContaining('record NO verified run'),
    });
    expect(dataInUseUnseen(over(true))).toMatch(/^1 installed package\(s\) could not be read \(com\.example\.old@2\.0\.0\)\. They were NOT examined/);
  });

  it('refuse it there too over a record that cannot be read at all', () => {
    expect(refusal(over(true, [UNREAD.file]))?.error).toBe('installed_packages_not_read');
    expect(verifiedRunIncomplete(over(true, [UNREAD.file]), 'No violation found', null)?.refused).toContain('--apply is refused until');
  });
});

describe('the answers of a boot with a project', () => {
  const FAR = { object: 'crm_far', package: APP.id, datasource: 'far' };
  const over = (more: object, notRead: unknown[] = []) => ({ ...reading([APP], notRead), installedAppsAlone: { ...ALONE, ...more } }) as never;
  const refusal = (composition: never) => verifiedRunRefusal(composition, 'x', null, 'Nothing was written.');

  it('over a leftover table: recorded, named, and no claim whose it is', () => {
    const left = over({ undeclared: ['gone_a'] });
    expect(refusal(left)).toBeNull();
    expect(dataInUseUnseen(left)).toBeNull();
    expect(verifiedRunRecordedOver(left, 'The flag was recorded.'))
      .toMatch(/^The flag was recorded\. But 1 table\(s\) .*\(gone_a\)\. They were NOT examined\. This run cannot know/);
    expect(verifiedRunIncomplete(left, 'No violation found', null)).toMatchObject({
      error: 'tables_not_declared', refused: '--apply is not refused over this, and records the verified run.',
    });
  });

  it('over an object whose datasource could not be connected: not refused, and no verified run', () => {
    const far = over({ outOfReach: [FAR], undeclared: ['gone_a'] });
    expect(refusal(far)).toBeNull();
    // The leftover table beside it does not close the gate, so it is not said here.
    expect(dataInUseUnseen(far)).toMatch(/^1 object\(s\) are kept in a datasource that could not be connected here \(crm_far of com\.example\.crm in 'far'\)\. They were NOT examined/);
    expect(dataInUseUnseen(far)).not.toContain('gone_a');
    expect(verifiedRunIncomplete(far, 'No violation found', null)).toMatchObject({
      error: 'installed_packages_not_read', refused: expect.stringContaining('record NO verified run'),
    });
  });

  it('over a datasource made in Setup: no advice to make it reachable', () => {
    const made = { ...FAR, object: 'crm_made', datasource: 'made' };
    const setup = "Made in Setup: 'made'. This command does not connect a datasource made in Setup, even when its database is up";
    const alone = dataInUseUnseen(over({ outOfReach: [made], madeInSetup: ['made'] }));
    expect(alone).toContain(setup);
    expect(alone).not.toContain('reachable from where this runs');
    expect(alone).not.toContain('run this again');
    const both = dataInUseUnseen(over({ outOfReach: [FAR, made], madeInSetup: ['made'] }));
    expect(both).toContain(`Make each other datasource named here reachable from where this runs. Then run this again. ${setup}`);
  });

  // [#47949] The two commands that record a verified run connect those, so each has a reason.
  it('over a datasource made in Setup that a run tried to connect: the reason, and what to do', () => {
    const made = { ...FAR, object: 'crm_made', datasource: 'made' };
    const said = dataInUseUnseen(over({ outOfReach: [made], madeInSetup: [], setupNotConnected: new Map([['made', 'connection refused.'], ['idle', 'not asked about']]) }));
    expect(said).toContain("reachable from where this runs. Made in Setup, and not connected here: 'made' (connection refused). Then run this again. ");
    expect(said).toContain("schemaMode 'external'");
    expect(said).not.toContain('idle');
  });

  it('a narrowed run names both an object that could not be reached and an external one', () => {
    const both = over({ outOfReach: [FAR], external: [{ ...FAR, object: 'crm_remote', datasource: 'remote' }] });
    expect(namedNotRead(both, ['crm_far', 'crm_remote'])).toMatch(/\(crm_far of .*\), and 1 object\(s\) are kept in an external datasource.*\(crm_remote of /);
    expect(namedNotRead(both, ['crm_lead'])).toBeNull();
  });

  it('over an external object alone: nothing is refused, incomplete or unseen', () => {
    const external = over({ external: [FAR] });
    expect(refusal(external)).toBeNull();
    expect(dataInUseUnseen(external)).toBeNull();
    expect(verifiedRunIncomplete(external, 'No violation found', null)).toBeNull();
    expect(unexaminedFields(external)).toEqual({ externalObjects: [FAR] });
    expect(externalNames(external)).toEqual(['crm_far']);
  });

  it('over an app that could not be read: refused, as before', () => {
    expect(refusal(over({}, [UNREAD]))?.error).toBe('installed_packages_not_read');
    expect(dataInUseUnseen(over({ outOfReach: [FAR] }, [UNREAD]))).toBeNull();
    // An object made in Studio keeps the run open without a project alone.
    const studio = over({ studioObjects: true }, [UNREAD]);
    expect(refusal(studio)?.error).toBe('installed_packages_not_read');
    expect(dataInUseUnseen(studio)).toBeNull();
    expect(verifiedRunIncomplete(studio, 'No violation found', null)?.refused).toContain('--apply is refused until');
  });
});

describe('withUnexaminedNamed', () => {
  const stack = (composition: object, service: object = { registry: { getAllObjects: () => [] } }) => (
    { composition: composition as never as { installedAppsAlone?: { outOfReach: unknown; unread: unknown } }, driver: {}, kernel: { getService: () => service }, shutdown: async () => {} });

  const all = async () => ['own_near', 'own_far', 'own_bound', 'own_text', 'own_remote'];

  it('measures a boot with a project, and one with neither a project nor an app', async () => {
    for (const composition of [reading([APP]), { ...NO_PROJECT, ...reading([]) }]) {
      expect((await withUnexaminedNamed(stack(composition) as never, all) as ReturnType<typeof stack>).composition.installedAppsAlone).toMatchObject({ unread: expect.any(String) });
    }
  });

  it('asks nothing where the host config could not be loaded, or where the boot has measured', async () => {
    const unloadable = stack({ ...reading([APP]), hostConfigPath: '/p/objectstack.config.ts', hostConfigLoaded: false });
    await withUnexaminedNamed(unloadable as never, all);
    expect(unloadable.composition.installedAppsAlone).toBeUndefined();
    const measured = stack({ ...reading([APP]), installedAppsAlone: ALONE });
    await withUnexaminedNamed(measured as never, all);
    expect(measured.composition.installedAppsAlone).toBe(ALONE);
  });

  it('names the project\'s own object too, when no driver serves the datasource it is bound to', async () => {
    const service = {
      registry: { getAllObjects: () => [{ name: 'own_near' }, { name: 'own_far' }, { name: 'own_bound' }], getObjectOwner: () => ({ packageId: 'com.example.own' }) },
      resolveEffectiveDatasource: (name: string) => (name === 'own_near' ? undefined : 'far'),
      getDriverForObject: (name: string) => (name === 'own_far' ? undefined : {}),
    };
    const booted = stack(reading([]), service);
    await withUnexaminedNamed(booted as never, all);
    expect(booted.composition.installedAppsAlone?.outOfReach).toEqual([{ object: 'own_far', package: 'com.example.own', datasource: 'far' }]);
  });

  it('leaves out an object the command checks nothing of, and sets one of an external datasource apart', async () => {
    const mode: Record<string, string | undefined> = { remote_ds: 'external', checked_ds: 'validate-only', plain_ds: undefined, typo_ds: 'externel' };
    // The block of the object says nothing: `own_typo` and `own_plain` carry one, `own_bare` does not.
    const own: Record<string, { datasource: string; external?: object }> = {
      own_bare: { datasource: 'remote_ds' }, own_checked: { datasource: 'checked_ds', external: {} }, own_far: { datasource: 'plain_ds' },
      own_plain: { datasource: 'plain_ds', external: {} }, own_remote: { datasource: 'remote_ds', external: {} },
      own_text: { datasource: 'plain_ds' }, own_typo: { datasource: 'typo_ds', external: {} },
    };
    const service = {
      registry: {
        getAllObjects: () => Object.entries(own).map(([name, body]) => ({ name, ...body })), getObjectOwner: () => ({ packageId: 'com.example.own' }),
      },
      listDatasourceDefs: () => Object.entries(mode).map(([name, schemaMode]) => ({ name, ...(schemaMode ? { schemaMode } : {}) })),
      resolveEffectiveDatasource: (name: string) => own[name]?.datasource, getDriverForObject: () => undefined,
    };
    const names = (objects: readonly ObjectOutOfReach[] = []) => objects.map(({ object }) => object);
    const named = async (composition: object, options?: { fileFields: boolean }) => {
      const covered = async () => Object.keys(own).filter((name) => name !== 'own_text' && name !== 'own_bare');
      const { composition: { installedAppsAlone } } = await withUnexaminedNamed(stack(composition, service) as never, covered, options) as { composition: { installedAppsAlone: InstalledAppsAlone } };
      return { far: names(installedAppsAlone.outOfReach), external: names(installedAppsAlone.external), files: installedAppsAlone.externalWithFiles };
    };
    const external = ['own_bare', 'own_checked', 'own_remote'];
    expect(await named(reading([]))).toEqual({ far: ['own_far', 'own_plain', 'own_typo'], external, files: undefined });
    expect((await named(reading([]), { fileFields: true })).files).toEqual(['own_checked', 'own_remote']);
    Object.assign(service.registry, { getObjectContributors: () => [{ ownership: 'own', definition: { _provenance: 'org' } }] });
    expect(await named({ ...NO_PROJECT, ...reading([APP]) })).toMatchObject({ far: ['own_far', 'own_plain', 'own_typo'], external });
    Object.assign(service.registry, { getObjectContributors: () => [] });
    // The installed apps alone: --apply is refused over each that is down, so the dry run names each.
    expect(await named({ ...NO_PROJECT, ...reading([APP]) })).toMatchObject({ far: ['own_far', 'own_plain', 'own_text', 'own_typo'], external });
    // The commands that record nothing answer as they did: an external object is one that could not be connected.
    const other = await measureInstalledAppsAlone({ composition: { ...NO_PROJECT, ...reading([APP]) } as never, driver: {}, kernel: { getService: () => service } });
    expect(names(other?.outOfReach)).toEqual(Object.keys(own));
    expect(other?.external).toBeUndefined();
  });

  it.each<{ why: string; rows: Array<[string, string, unknown]>; legacy?: string[]; tried?: boolean; inCode?: boolean; unanswered?: boolean; far: boolean }>([
    { why: 'external', rows: [['1', 'made', { schemaMode: 'external' }]], far: false },
    { why: 'external, with a verdict that its connect failed', rows: [['1', 'made', { schemaMode: 'external' }]], tried: true, far: false },
    { why: 'the platform\'s own, beside a legacy organization\'s external row', rows: [['1', 'made', {}], ['2', 'made', { schemaMode: 'external' }]], legacy: ['2'], far: true },
    { why: 'external, where no one can say which rows are a legacy organization\'s', rows: [['1', 'made', { schemaMode: 'external' }]], unanswered: true, far: true },
    { why: 'external, under a definition in code of the same name', rows: [['1', 'made', { schemaMode: 'external' }]], inCode: true, far: true },
    { why: 'a row that does not parse', rows: [['1', 'made', '{']], far: true },
  ])('a datasource stored as $why', async ({ rows, legacy = [], tried, inCode, unanswered, far }) => {
    const driver = unanswered ? { dialectName: 'sqlite' } : {
      dialectName: 'sqlite',
      execute: async (sql: string) => (sql.includes('pragma_table_info') ? (legacy.length > 0 ? [{ column_name: 'organization_id' }, { column_name: 'id' }] : [{ column_name: 'id' }])
        : legacy.map((id) => ({ id, organization_id: 'org1' }))),
    };
    const services: Record<string, unknown> = {
      objectql: {
        registry: { getAllObjects: () => [{ name: 'own_far' }], getObjectOwner: () => ({ packageId: 'com.example.own' }) },
        listDatasourceDefs: () => (inCode ? [{ name: 'made', schemaMode: 'managed' }] : []),
        resolveEffectiveDatasource: () => 'made', getDriverForObject: (name: string) => (name === 'sys_metadata' ? driver : undefined),
        find: async () => rows.map(([id, name, metadata]) => ({ id, name, metadata: typeof metadata === 'string' ? metadata : JSON.stringify(metadata) })),
      },
      'datasource-connection': { getConnectionState: () => (tried ? { status: 'failed' } : undefined) },
    };
    const booted = { ...stack(reading([])), kernel: { getService: (name: string) => services[name] } };
    await withUnexaminedNamed(booted as never, async () => ['own_far']);
    const alone = (booted.composition as unknown as { installedAppsAlone: InstalledAppsAlone }).installedAppsAlone;
    expect({ far: alone.outOfReach.length, external: alone.external?.length ?? 0 }).toEqual(far ? { far: 1, external: 0 } : { far: 0, external: 1 });
    expect(alone.madeInSetup).toEqual(tried ? [] : ['made']);
  });
});

describe('engineWithinReach', () => {
  class Engine {
    #rows = [{ id: '1' }];
    getConfigs() { return { crm_lead: {}, crm_far: {} }; }
    async find(_object: string) { return this.#rows; }
    count() { return this.#rows.length; }
  }
  const alone = (outOfReach: ObjectOutOfReach[], external: ObjectOutOfReach[] = []) => ({ ...NO_PROJECT, ...reading([APP]), installedAppsAlone: { ...ALONE, outOfReach, external } }) as never;

  const FAR = [{ object: 'crm_far', package: APP.id, datasource: 'far' }];
  it.each([['could not be reached', alone(FAR)], ['are external', alone([], FAR)]])('leaves out the objects that %s, and nothing else', async (_case, composition) => {
    const view = engineWithinReach(new Engine(), composition);
    expect(Object.keys(view.getConfigs())).toEqual(['crm_lead']);
    expect(await view.find('crm_far')).toEqual([]);
    expect(await view.find('crm_lead')).toHaveLength(1);
    expect(view.count()).toBe(1);
  });

  it('is the engine itself where every object is within reach', () => {
    const engine = new Engine();
    expect(engineWithinReach(engine, alone([]))).toBe(engine);
    expect(engineWithinReach(engine, reading([APP]) as never)).toBe(engine);
  });
});

describe('refuseWithoutAppObjects', () => {
  it('passes a run that loaded an app object', () => {
    expect(messageOf({ ...NO_PROJECT, ...reading([APP]) }, ['sys_user', 'crm_lead'])).toBeNull();
  });

  it.each([
    ['a config that does not load', { hostConfigPath: '/p/objectstack.config.ts', hostConfigLoaded: false }, 'The host config /p/objectstack.config.ts could not be loaded'],
    ['no project and no installed app', { ...NO_PROJECT, ...reading([]) }, 'and no app is installed in /ledger'],
    ['no project and an app that cannot be read', { ...NO_PROJECT, ...reading([], [UNREAD]) }, '1 installed package(s) could not be read (com.example.old@2.0.0)'],
    ['a project with no object', { servedBoot: { mirrored: true }, ...reading([]) }, 'If the compiled artifact is missing or out of date, run "os build"'],
  ])('says what is missing: %s', (_name, composition, words) => {
    const message = messageOf(composition);
    expect(message).toMatch(/^No app objects are loaded, so the walk would examine nothing\. /);
    expect(message).toContain(words);
  });
});
