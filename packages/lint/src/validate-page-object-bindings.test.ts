// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44031 — a page block whose object is outside the written package's closure,
 * or exists nowhere, is refused at the save door; the command line refuses only
 * what nothing it could not load might hold.
 */
import { describe, expect, it } from 'vitest';
import { composeStacks, defineStack } from '@objectstack/spec';
import { runAuthoringRules } from './authoring-rules.js';
import { resolvePackageClosure, runRuntimeAuthoringRules, type RuntimePackageScope } from './runtime-gate.js';
import {
  PAGE_OBJECT_OUTSIDE_CLOSURE,
  PAGE_OBJECT_UNKNOWN,
  validatePageObjectBindings,
} from './validate-page-object-bindings.js';

type AnyRec = Record<string, any>;

const OWN = 'com.acme.ops';
const DEP = 'com.acme.core';
const STRANGER = 'com.example.showcase';
const SCOPE: RuntimePackageScope = { packageId: OWN, dependencies: [DEP] };

const obj = (name: string, packageId?: string, extra: AnyRec = {}): AnyRec => ({
  name,
  label: name,
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' } },
  ...(packageId === undefined ? {} : { _packageId: packageId }),
  ...extra,
});

const OBJECTS: readonly AnyRec[] = [
  obj('ops_ticket', OWN),
  obj('core_user', DEP),
  obj('showcase_project', STRANGER),
  obj('sys_audit_log', 'com.objectstack.platform'),
  obj('tenant_overlay'),
];

const grid = (objectName: string, extra: AnyRec = {}): AnyRec =>
  ({ type: 'object-grid', properties: { objectName, ...extra } });
const pageOf = (components: AnyRec[], extra: AnyRec = {}): AnyRec =>
  ({ name: 'ops_board', label: 'Board', type: 'app', regions: [{ name: 'main', components }], ...extra });
/** One page write through the runtime gate, into a package when `scope` is given. */
const door = (page: AnyRec, scope?: RuntimePackageScope, objects: readonly AnyRec[] = OBJECTS) =>
  runRuntimeAuthoringRules({ type: 'page', item: page, context: { objects }, ...(scope ? { packageScope: scope } : {}) });
const ours = (findings: readonly AnyRec[]) =>
  findings.filter((f) => f.rule === PAGE_OBJECT_OUTSIDE_CLOSURE || f.rule === PAGE_OBJECT_UNKNOWN);
const AT = 'pages[0].regions[0].components[0]';

describe('the page door under a package closure (#44031)', () => {
  it('refuses a block on an object of a package the written one never declared, and names the fix', () => {
    const { errors, advisories } = door(pageOf([grid('showcase_project')]), SCOPE);

    expect(advisories).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      severity: 'error',
      rule: PAGE_OBJECT_OUTSIDE_CLOSURE,
      where: 'page "ops_board" · object-grid',
    });
    expect(errors[0].path).toMatch(/\.regions\[0\]\.components\[0\]\.properties\.objectName$/);
    expect(errors[0].message).toContain('"showcase_project"');
    expect(errors[0].hint).toContain(OWN);
    expect(errors[0].hint).toContain('`dependencies`');
  });

  it('is the one finding for the block: a wrong sort, column and filter on that object stay quiet', () => {
    const block = grid('showcase_project', {
      columns: ['nope'],
      sort: [{ field: 'priority', order: 'desc' }],
      filter: [{ field: 'nope', operator: 'equals', value: 1 }],
    });

    expect(door(pageOf([block]), SCOPE).errors.map((f) => f.rule)).toEqual([PAGE_OBJECT_OUTSIDE_CLOSURE]);
    // Declared, the object is in the closure and the same block is judged on its fields.
    const declared = door(pageOf([block]), { packageId: OWN, dependencies: [DEP, STRANGER] });
    expect(new Set(declared.errors.map((f) => f.rule))).toEqual(new Set(['page-field-unknown']));
  });

  it.each(['ops_ticket', 'core_user', 'sys_audit_log', 'tenant_overlay'])(
    'admits `%s`: own, declared, platform and package-less objects',
    (name) => expect(door(pageOf([grid(name, { columns: ['name'] })]), SCOPE)).toMatchObject({ errors: [], advisories: [] }),
  );

  it('refuses an object that exists nowhere the same way, under an empty closure too', () => {
    for (const objects of [OBJECTS, []]) {
      expect(ours(door(pageOf([grid('nosuch_obj')]), SCOPE, objects).errors).map((f) => f.rule))
        .toEqual([PAGE_OBJECT_OUTSIDE_CLOSURE]);
    }
  });

  it('names what a customization package may name: its app, and what the app declares', () => {
    const manifests: Record<string, AnyRec> = {
      [`${OWN}.custom`]: { id: `${OWN}.custom`, dependencies: { [OWN]: '^1.0.0' } },
      [OWN]: { id: OWN, dependencies: { [DEP]: '^1.0.0' } },
      [DEP]: { id: DEP },
      [STRANGER]: { id: STRANGER },
    };
    const scope = resolvePackageClosure(`${OWN}.custom`, (id) => (manifests[id] ? { manifest: manifests[id] } : undefined))!;

    for (const name of ['ops_ticket', 'core_user', 'sys_audit_log']) {
      expect(ours(door(pageOf([grid(name)]), scope).errors), name).toEqual([]);
    }
    // No wider than its base: what the app does not declare is refused there too.
    expect(ours(door(pageOf([grid('showcase_project')]), scope).errors)).toHaveLength(1);
  });
});

describe('the page door with no package named (#44031)', () => {
  it('refuses an object that exists nowhere, with the nearest name on the fix line only', () => {
    const { errors, advisories } = door(pageOf([grid('ops_tickets')]));

    expect(advisories).toEqual([]);
    expect(errors.map((f) => [f.rule, f.severity])).toEqual([[PAGE_OBJECT_UNKNOWN, 'error']]);
    expect(errors[0].hint).toContain('"ops_ticket"');
    expect(errors[0].message).not.toContain('"ops_ticket"');
  });

  it('admits every package\'s object, and judges nothing against an empty collection', () => {
    expect(ours(door(pageOf([grid('showcase_project')])).errors)).toEqual([]);
    expect(ours(door(pageOf([grid('nosuch_obj')]), undefined, []).errors)).toEqual([]);
  });
});

// On a record page the Console leaves out a related list and a rail entry whose
// object the deployment does not hold (`pruneUnregisteredRecordPageObjects`,
// #26988), so such a page works and saves. No other page leaves them out.
describe('the two arms the Console leaves out of a record page for an object nobody installed', () => {
  const list = (properties: AnyRec, extra: AnyRec = {}): AnyRec => ({ type: 'record:related_list', properties: { relationshipField: 'name', ...properties }, ...extra });
  const rail = (...names: string[]): AnyRec =>
    ({ type: 'record:reference_rail', properties: { entries: names.map((objectName) => ({ objectName, relationshipField: 'name' })) } });
  const recordPage = (...components: AnyRec[]) => pageOf(components, { type: 'record', object: 'ops_ticket' });
  const WAYS: [string, RuntimePackageScope | undefined][] = [
    ['with a package scope, its dependency not declared', SCOPE],
    ['with a package scope, its dependency declared', { packageId: OWN, dependencies: [DEP, 'com.acme.absent'] }],
    ['with no package named', undefined],
  ];

  it.each(WAYS)('says nothing, %s', (_label, scope) => {
    const page = recordPage(
      list({ objectName: 'absent_quote', columns: ['name'] }),
      list({ objectName: 'ops_ticket' }, { dataSource: { object: 'absent_order' } }),
      rail('absent_invoice', 'absent_order'),
    );
    expect(door(page, scope)).toMatchObject({ errors: [], advisories: [] });
  });

  // The Console leaves the whole list out, its Add picker and parent with it,
  // when EITHER name it binds by is unregistered.
  it.each<[string, AnyRec]>([
    ['its Add picker absent too', list({ objectName: 'absent_quote', add: { picker: { object: 'ghost' } } })],
    ['its Add picker not declared', list({ objectName: 'absent_quote', add: { picker: { object: 'showcase_project' } } })],
    ['its parent absent too', list({ objectName: 'absent_quote', parentDataSource: { object: 'ghost' } })],
    ['its parent not declared', list({ objectName: 'absent_quote', parentDataSource: { object: 'showcase_project' } })],
    ['the absent one in dataSource.object, objectName and picker not declared',
      list({ objectName: 'showcase_project', add: { picker: { object: 'ghost' } } }, { dataSource: { object: 'absent_order' } })],
    ['the absent one in objectName, dataSource.object not declared',
      list({ objectName: 'absent_quote', parentDataSource: { object: 'ghost' } }, { dataSource: { object: 'showcase_project' } })],
  ])('says nothing of any other name of a list it leaves out: %s', (_label, component) => {
    for (const [, scope] of WAYS) expect(door(recordPage(component), scope)).toMatchObject({ errors: [], advisories: [] });
  });

  it.each<[string, (component: AnyRec) => AnyRec]>([
    ['a slotted record page', (component) => ({ name: 'p', label: 'P', type: 'record', object: 'ops_ticket', kind: 'slotted', slots: { details: [component] } })],
    ['a page with no type, a record page by default', (component) => pageOf([component], { type: undefined, object: 'ops_ticket' })],
  ])('says nothing on %s either', (_label, on) => {
    for (const component of [list({ objectName: 'absent_quote', add: { picker: { object: 'ghost' } } }), rail('absent_quote')]) {
      for (const [, scope] of WAYS) expect(ours(door(on(component), scope).errors)).toEqual([]);
    }
  });

  // `RecordDetailView` alone leaves the list out, and it draws the record pages of the record's object only.
  it.each<[string, AnyRec]>([
    ['an app page', { type: 'app' }],
    ['an app page bound to a record', { type: 'app', record: { object: 'ops_ticket' } }],
    ['a home page', { type: 'home' }],
    ['a utility page', { type: 'utility' }],
    ['a list page', { type: 'list', object: 'ops_ticket' }],
    ['a slotted page of another type', { type: 'app', object: 'ops_ticket', kind: 'slotted' }],
    ['a record page bound to no object', { type: 'record' }],
  ])('refuses both arms, and the list\'s other names, on %s', (_label, extra) => {
    const picker = list({ objectName: 'absent_quote', add: { picker: { object: 'ghost' } } });
    for (const [, scope] of WAYS) {
      expect(ours(door(pageOf([picker, rail('absent_invoice')], extra), scope).errors)
        .map((f) => [f.rule, f.path.replace(/^.*\.components/, 'components')])).toEqual([
        'components[0].properties.objectName',
        'components[0].properties.add.picker.object',
        'components[1].properties.entries[0].objectName',
      ].map((path) => [scope ? PAGE_OBJECT_OUTSIDE_CLOSURE : PAGE_OBJECT_UNKNOWN, path]));
    }
  });

  it('refuses both arms on an object that IS installed and not declared', () => {
    expect(ours(door(recordPage(list({ objectName: 'showcase_project' }), rail('showcase_project')), SCOPE).errors)
      .map((f) => [f.rule, f.path.replace(/^.*\.components/, 'components')])).toEqual([
      [PAGE_OBJECT_OUTSIDE_CLOSURE, 'components[0].properties.objectName'],
      [PAGE_OBJECT_OUTSIDE_CLOSURE, 'components[1].properties.entries[0].objectName'],
    ]);
  });

  it.each<[string, AnyRec, string]>([
    ['a grid', grid('ghost'), '.properties.objectName'],
    ['a related list\'s Add picker', list({ objectName: 'ops_ticket', add: { picker: { object: 'ghost' } } }), '.properties.add.picker.object'],
    ['a related list\'s parent', list({ objectName: 'ops_ticket', parentDataSource: { object: 'ghost' } }), '.properties.parentDataSource.object'],
    ['a line panel', { type: 'record:line_items', properties: { childObject: 'ghost' } }, '.properties.childObject'],
  ])('refuses %s on an object nobody installed, with and without a package', (_label, component, key) => {
    for (const [, scope] of WAYS) {
      expect(ours(door(recordPage(component), scope).errors).map((f) => f.path)).toEqual([expect.stringMatching(new RegExp(`${key.replaceAll('.', '\\.')}$`))]);
    }
  });

  it('refuses the page\'s own object on one nobody installed, a list on it beside', () => {
    const page = pageOf([list({ objectName: 'ghost' })], { type: 'record', object: 'ghost' });
    for (const [, scope] of WAYS) expect(ours(door(page, scope).errors).map((f) => f.path)).toEqual([expect.stringMatching(/\.object$/)]);
  });
});

describe('which keys name an object', () => {
  const judge = (page: AnyRec) =>
    validatePageObjectBindings({ objects: OBJECTS, pages: [page] }, { wholeCollection: true }).map((f) => f.path);
  const block = (component: AnyRec) => judge(pageOf([component]));
  const API_SOURCE = { provider: 'api', read: { url: '/api/v1/ops/summary' } };

  it.each<[string, AnyRec, string[]]>([
    ['dataSource.object before the object prop', { ...grid('ops_ticket'), dataSource: { object: 'ghost' } }, ['.dataSource.object']],
    ['a grid\'s data.object before both', { ...grid('ops_ticket', { data: { provider: 'object', object: 'ghost' } }), dataSource: { object: 'ops_ticket' } }, ['.properties.data.object']],
    ['a grid\'s data.object beside static rows it does not read', grid('ops_ticket', { data: { provider: 'object', object: 'ghost' }, staticData: [{ id: '1' }] }), ['.properties.data.object']],
    ['a list-view\'s data.object', { type: 'list-view', properties: { data: { provider: 'object', object: 'ghost' } } }, ['.properties.data.object']],
    ['an element\'s dataSource', { type: 'element:number', dataSource: { object: 'ghost' }, properties: { aggregate: 'count' } }, ['.dataSource.object']],
    ['a related list\'s Add picker', { type: 'record:related_list', properties: { objectName: 'ops_ticket', add: { picker: { object: 'ghost' } } } }, ['.properties.add.picker.object']],
    ['a master-detail line', { type: 'object-master-detail-form', properties: { objectName: 'ops_ticket', details: [{ childObject: 'core_user' }, { childObject: 'ghost' }] } }, ['.properties.details[1].childObject']],
    ['a line panel\'s parent', { type: 'record:line_items', properties: { childObject: 'ops_ticket', parentObject: 'ghost' } }, ['.properties.parentObject']],
    ['a details block with its own binding', { type: 'record:details', dataSource: { object: 'ghost' } }, ['.dataSource.object']],
    ['one object named twice by one block: once', { type: 'object-master-detail-form', properties: { objectName: 'ops_ticket', details: [{ childObject: 'ghost' }, { childObject: 'ghost' }] } }, ['.properties.details[0].childObject']],
    // An API source binds `data` in the block's expressions; the grid still queries the object it names.
    ['a grid that reads an API and names an object too', { ...grid('ghost'), dataSource: API_SOURCE }, ['.properties.objectName']],
    // Quiet.
    ['a component type outside the tables', { type: 'acme:heatmap', properties: { objectName: 'ghost' } }, []],
    ['rows written into the page', grid('ghost', { data: [{ name: 'a' }] }), []],
    ['rows written into the page as a value source', grid('ghost', { data: { provider: 'value', items: [{ name: 'a' }] } }), []],
    ['an element that reads an API', { type: 'element:number', dataSource: API_SOURCE, properties: { field: 'total' } }, []],
    ['a grid that reads an API and names no object', { type: 'object-grid', dataSource: API_SOURCE, properties: { columns: ['total'] } }, []],
    ['a name filled in at render time', grid('{page.object}'), []],
    ['a list-view\'s objectName, which it does not read', { type: 'list-view', properties: { objectName: 'ghost' } }, []],
  ])('%s', (_label, component, keys) => {
    expect(block(component)).toEqual(keys.map((key) => `${AT}${key}`));
  });

  it('reads the page\'s own bindings once, and never repeats them on the blocks that inherit them', () => {
    expect(judge(pageOf(
      [{ type: 'record:highlights', properties: { fields: ['name'] } }, { type: 'record:details' }],
      { type: 'record', object: 'ghost' },
    ))).toEqual(['pages[0].object']);
    expect(judge(pageOf([], { type: 'list', interfaceConfig: { source: 'ghost' } }))).toEqual(['pages[0].interfaceConfig.source']);
    expect(judge(pageOf([], { record: { object: 'ghost' } }))).toEqual(['pages[0].record.object']);
  });

  it('reports one missing object once for the page\'s own keys, at the first that names it, and two objects twice', () => {
    const listPage = (object: string, source: string, components: AnyRec[] = []) =>
      pageOf(components, { type: 'list', object, interfaceConfig: { source } });

    // What Studio writes for a list page: the chosen object at both keys.
    expect(judge(listPage('ghost', 'ghost'))).toEqual(['pages[0].object']);
    expect(judge(pageOf([], { interfaceConfig: { source: 'ghost' }, record: { object: 'ghost' } })))
      .toEqual(['pages[0].interfaceConfig.source']);
    expect(judge(listPage('ghost', 'phantom'))).toEqual(['pages[0].object', 'pages[0].interfaceConfig.source']);
    expect(judge(listPage('ops_ticket', 'ghost'))).toEqual(['pages[0].interfaceConfig.source']);
    // A block that names the same object itself keeps its own finding.
    expect(judge(listPage('ghost', 'ghost', [grid('ghost')]))).toEqual(['pages[0].object', `${AT}.properties.objectName`]);
  });

  it('gives a page of several blocks one finding for each block that is wrong', () => {
    const page = pageOf([
      grid('ghost', { columns: ['a', 'b'] }),
      grid('ops_ticket'),
      { type: 'page:card', properties: { children: [grid('phantom')] } },
    ]);
    expect(judge(page)).toEqual([
      `${AT}.properties.objectName`,
      'pages[0].regions[0].components[2].properties.children[0].properties.objectName',
    ]);
  });
});

describe('the command line (#44031)', () => {
  const stack = (component: AnyRec, manifest: AnyRec = {}, extra: AnyRec = {}): AnyRec => ({
    manifest: { id: OWN, name: 'Ops', version: '1.0.0', ...manifest },
    objects: [obj('ops_ticket')],
    pages: [pageOf([component])],
    ...extra,
  });
  const cli = (s: AnyRec) => ours(runAuthoringRules('validate', { normalized: s, parsed: s }));

  it('refuses an object nothing installed or declared can hold', () => {
    expect(cli(stack(grid('ops_tickets')))).toMatchObject([{ severity: 'error', rule: PAGE_OBJECT_UNKNOWN }]);
  });

  it.each<[string, AnyRec]>([
    ['its own', stack(grid('ops_ticket'))],
    ['a platform object', stack(grid('sys_user'))],
    ['one it extends', stack(grid('showcase_project'), {}, { objectExtensions: [{ extend: 'showcase_project', fields: {} }] })],
  ])('is quiet on %s', (_label, s) => expect(cli(s)).toEqual([]));

  it('says it did not judge, and never fails, where a package it cannot load may hold the object', () => {
    for (const s of [
      stack(grid('core_user'), { dependencies: { [DEP]: '^1.0.0' } }),
      stack(grid('core_user'), {}, { plugins: [{ name: 'com.acme.core-plugin' }] }),
    ]) {
      expect(cli(s).map((f) => f.severity)).toEqual(['info']);
      expect(cli(s)[0].message).toMatch(/com\.acme\.core/);
    }
    // The platform's own plugins hold no object this command does not know.
    expect(cli(stack(grid('core_user'), {}, { plugins: [{ name: 'com.objectstack.connector.rest' }] })).map((f) => f.severity))
      .toEqual(['error']);
  });

  it('still reports a list and a rail entry on an object nothing can hold: the author\'s own stack', () => {
    const entries = [{ objectName: 'ops_tickets' }];
    for (const component of [
      { type: 'record:related_list', properties: { objectName: 'ops_tickets' } },
      { type: 'record:reference_rail', properties: { entries } },
    ]) expect(cli(stack(component))).toMatchObject([{ severity: 'error', rule: PAGE_OBJECT_UNKNOWN }]);
  });

  it('warns on a platform-prefixed name no known package registers', () => {
    expect(cli(stack(grid('sys_approval_process'))).map((f) => f.severity)).toEqual(['warning']);
  });

  describe('an artifact of several packages', () => {
    const pkg = (id: string, prefix: string, dependencies: AnyRec, components: AnyRec[]) => defineStack({
      manifest: { id, name: id, version: '1.0.0', type: 'module', namespace: prefix, dependencies },
      objects: [{ name: `${prefix}_thing`, label: 'Thing', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
      pages: components.length > 0
        ? [{ name: `${prefix}_page`, label: 'Page', type: 'app', regions: [{ name: 'main', components }] }]
        : [],
    } as never);
    /** Both runs `os validate` makes: the whole artifact, then each package. */
    const both = (parts: ReturnType<typeof pkg>[]) => {
      const whole = composeStacks(parts, { manifest: 'preserve' }) as AnyRec;
      return [cli(whole), ...whole.packages.map((entry: AnyRec) => cli({ ...entry.manifest, manifest: entry.manifest, packages: whole.packages }))]
        .flat();
    };
    const base = (deps: AnyRec = {}) => pkg('com.acme.base', 'base', deps, []);

    it('is quiet on a declared sibling\'s object', () => {
      expect(both([base(), pkg('com.acme.ext', 'ext', { 'com.acme.base': '^1.0.0' }, [grid('base_thing')])])).toEqual([]);
    });

    it('warns once on a sibling\'s object the package does not declare, naming its package', () => {
      const findings = both([base(), pkg('com.acme.ext', 'ext', {}, [grid('base_thing')])]);
      expect(findings).toMatchObject([{ severity: 'warning', rule: PAGE_OBJECT_OUTSIDE_CLOSURE }]);
      expect(findings[0].message).toContain('"com.acme.base"');
      expect(findings[0].hint).toContain('`dependencies`');
    });

    it('warns on it too when the package declares a dependency the artifact does not hold', () => {
      const findings = both([base(), pkg('com.acme.ext', 'ext', { 'com.outside.kit': '^1.0.0' }, [grid('base_thing')])]);
      expect(findings).toMatchObject([{ severity: 'warning', rule: PAGE_OBJECT_OUTSIDE_CLOSURE }]);
      expect(findings[0].message).toContain('"com.acme.base"');
      // `--strict` counts a warning and never an information line.
      expect(findings.filter((f) => f.severity !== 'info')).toHaveLength(1);
    });

    it('sends the page to the other package where declaring it back would be a cycle', () => {
      const findings = both([base({ 'com.acme.ext': '^1.0.0' }), pkg('com.acme.ext', 'ext', {}, [grid('base_thing')])]);
      expect(findings.map((f) => f.severity)).toEqual(['warning']);
      expect(findings[0].hint).toContain('move the page into "com.acme.base"');
    });

    it('refuses once an object no package of it holds', () => {
      expect(both([base(), pkg('com.acme.ext', 'ext', {}, [grid('base_thong')])]))
        .toMatchObject([{ severity: 'error', rule: PAGE_OBJECT_UNKNOWN }]);
    });
  });
});
