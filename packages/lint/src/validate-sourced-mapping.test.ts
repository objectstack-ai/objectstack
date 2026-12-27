// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32062] One function judges a mapping that names a source, for the build
 * and for the metadata door. The table below is the pin that holds the two
 * together: each case is run through `defineStack` AND through the runtime
 * gate, and the two must refuse it in the same sentence, or both let it by.
 */

import { describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';

import { runRuntimeAuthoringRules } from './runtime-gate.js';
import {
  SOURCED_MAPPING_DELETIONS_UNMARKED,
  SOURCED_MAPPING_NOT_EXACT,
  SOURCED_MAPPING_OVERRIDE_NOT_PULLED,
  SOURCED_MAPPING_REFUSED,
  SOURCED_MAPPING_RUN_REFUSED,
  validateSourcedMapping,
} from './validate-sourced-mapping.js';

type Rec = Record<string, unknown>;

const target = (name: string, more: Rec = {}) => ({
  name, label: name, sharingModel: 'public_read_write', managedBy: 'synced',
  fields: {
    external_id: { type: 'text', label: 'External' }, src_at: { type: 'datetime', label: 'At' }, note: { type: 'text', label: 'Note' },
  },
  ...more,
});
const federated = (name: string, more: Rec = {}, fields: Rec = {}) => ({
  name, label: name, datasource: 'erp', sharingModel: 'public_read_write', tenancy: { enabled: false },
  external: { remoteName: 'orders', columnMap: { order_no: 'id' } },
  fields: {
    id: { type: 'text', label: 'Id' }, updated_at: { type: 'datetime', label: 'Updated' }, title: { type: 'text', label: 'Title' },
    ver: { type: 'number', label: 'Ver', scale: 0 }, seq: { type: 'number', label: 'Seq', scale: 0, precision: 15 }, ratio: { type: 'number', label: 'Ratio' }, ...fields,
  },
  ...more,
});
const objects = [
  target('sm_copy'), federated('sm_ext', { managedBy: 'synced' }, { external_id: { type: 'text', label: 'X' }, src_at: { type: 'datetime', label: 'At' } }),
  target('sm_plain', { managedBy: undefined }), target('sm_bare', { systemFields: false }),
  federated('sm_src'), federated('sm_nokey', { external: { remoteName: 'orders' } }),
  federated('sm_numkey', {}, { id: { type: 'number', label: 'Id', scale: 0 } }),
  federated('sm_fraction', {}, { id: { type: 'number', label: 'Id' } }),
  federated('sm_widekey', {}, { id: { type: 'number', label: 'Id', scale: 0, precision: 18 } }),
  federated('sm_datekey', {}, { id: { type: 'date', label: 'Id' } }),
  target('sm_vercopy', { fields: { external_id: { type: 'text', label: 'X' }, src_ver: { type: 'number', label: 'V', scale: 0 } } }),
];
const entries = [{ source: 'id', target: 'external_id' }, { source: 'updated_at', target: 'src_at' }];
const base = { name: 'sm_pull', label: 'Pull', targetObject: 'sm_copy', mode: 'upsert', upsertKey: ['external_id'], fieldMapping: entries };
const connector = (more: Rec = {}, source: Rec = {}) => ({
  ...base, connectorSource: { connector: 'shop', action: 'request', recordsPath: 'body.orders', ...source }, ...more,
});
const datasource = (more: Rec = {}, source: Rec = {}) => ({
  ...base,
  datasourceSource: { object: 'sm_src', watermark: { field: 'updated_at', start: '2026-01-01T00:00:00Z' }, full: true, ...source },
  ...more,
});
const watermark = { field: 'updated_at', param: 'since' };
const stamped = { field: 'updated_at', start: '2026-01-01T00:00:00Z' };

const build = (mapping: Rec, stackObjects: unknown[] = objects): string => {
  try {
    defineStack({
      manifest: { id: 'com.example.sm', name: 'sm', version: '1.0.0', type: 'app', namespace: 'sm' },
      datasources: [{ name: 'erp', label: 'ERP', driver: 'sqlite', config: {}, schemaMode: 'external', external: {} }],
      objects: stackObjects,
      mappings: [mapping],
    } as never);
    return '';
  } catch (err) {
    return (err as Error).message;
  }
};
const door = (item: Rec, stackObjects: unknown[] = objects, packageScope?: { packageId: string; dependencies: string[] }) => {
  const { errors, advisories } = runRuntimeAuthoringRules({ type: 'mapping', item, context: { objects: stackObjects }, ...(packageScope ? { packageScope } : {}) });
  return { errors, advisories };
};

/** Refused by both, in one sentence. The second value is a piece of it. */
const REFUSED: Array<[string, Rec, RegExp]> = [
  ['a target that is not synced, from a connector', connector({ targetObject: 'sm_plain' }), /is not managedBy: 'synced' \(it is unset\)/],
  ['a target that is not synced, from a datasource', datasource({ targetObject: 'sm_plain' }), /is not managedBy: 'synced'/],
  ['a target in another system\'s database, from a connector', connector({ targetObject: 'sm_ext' }), /is an external object/],
  ['a target in another system\'s database, from a datasource', datasource({ targetObject: 'sm_ext' }), /is an external object/],
  ['mode insert', connector({ mode: 'insert' }), /must write in `mode: 'upsert'`/],
  ['no upsertKey', connector({ upsertKey: [] }), /needs `upsertKey`/],
  ['an incremental source that could mark nothing', connector({}, { watermark }), /would mark nothing/],
  ['one query parameter for two values', connector({}, { watermark, deletePolicy: 'ignore', paging: { style: 'page', param: 'since' } }), /are both 'since'/],
  ['an upsertKey nothing writes', connector({ upsertKey: ['note'] }), /upsertKey 'note', but no fieldMapping entry writes it/],
  ['an upsertKey on the column spelled from the key', connector({ upsertKey: ['external_id', '_sync_external_id'] }), /upsertKey '_sync_external_id', but no .* would be written\. Name the field the source's key is copied onto\./],
  ['an upsertKey on a pull\'s column the target has not', connector({ targetObject: 'sm_bare', upsertKey: ['external_id', '_sync_source'] }, { deletePolicy: 'ignore' }), /upsertKey '_sync_source', but no fieldMapping entry writes it/],
  ['a javascript transform', connector({ fieldMapping: [...entries, { source: 'x', target: 'note', transform: 'javascript' }] }), /transform 'javascript'/],
  ['a source that is the target', datasource({ targetObject: 'sm_src' }), /reads the object it writes/],
  ['a source object that is not federated', datasource({}, { object: 'sm_plain' }), /is not federated/],
  ['a source with no key', datasource({}, { object: 'sm_nokey' }), /source_key_missing/],
  ['a watermark that is no field', datasource({}, { watermark: { field: 'nope', start: 'x' } }), /is not a field of the source object/],
  ['a text watermark', datasource({}, { watermark: { field: 'title', start: 'x' } }), /cannot be halved on/],
  ['a number watermark that is no integer', datasource({}, { watermark: { field: 'ratio', start: 0 } }), /does not declare scale: 0/],
  ['a watermark nothing copies', datasource({ fieldMapping: [entries[0]] }), /watermark_field_unmapped/],
  ['a stretch in seconds and as an amount', connector({}, { watermark: { ...watermark, rereadSeconds: 60, rereadAmount: 60 }, deletePolicy: 'ignore' }), /connectorSource\.watermark states both/],
  ['an amount on a date-time, from a connector', connector({}, { watermark: { ...watermark, rereadAmount: 60 }, deletePolicy: 'ignore' }), /target field 'src_at', of type 'datetime'\. Write rereadSeconds/],
  ['a stretch on a text position', connector({ fieldMapping: [...entries, { source: 'ver', target: 'note' }] }, { watermark: { field: 'ver', param: 'since', rereadAmount: 60 }, deletePolicy: 'ignore' }), /target field 'note', of type 'text', which a pull keeps as text/],
  ['an amount on a date-time, from a datasource', datasource({}, { full: undefined, deletePolicy: 'ignore', watermark: { ...stamped, rereadAmount: 60 } }), /source field 'updated_at', of type 'datetime'\. Write rereadSeconds/],
  ['seconds on a number', datasource({ targetObject: 'sm_vercopy', fieldMapping: [entries[0], { source: 'seq', target: 'src_ver' }] }, { full: undefined, deletePolicy: 'ignore', watermark: { field: 'seq', start: 0, rereadSeconds: 60 } }), /source field 'seq', of type 'number'\. Write rereadAmount/],
  ['a stretch beside full: true', datasource({}, { watermark: { ...stamped, rereadSeconds: 60 } }), /datasourceSource\.watermark\.rereadSeconds moves nothing beside full: true/],
];

describe('the build and the door refuse one mapping in one sentence', () => {
  it('premise: a well-formed pull of either source passes both', () => {
    for (const mapping of [
      connector(), datasource(),
      connector({}, { watermark: { ...watermark, rereadSeconds: 600 }, deletePolicy: 'ignore' }),
      datasource({}, { full: undefined, deletePolicy: 'ignore', watermark: { ...stamped, rereadSeconds: 600 } }),
      datasource({ targetObject: 'sm_vercopy', fieldMapping: [entries[0], { source: 'seq', target: 'src_ver' }] },
        { full: undefined, deletePolicy: 'ignore', watermark: { field: 'seq', start: 0, rereadAmount: 600 } }),
    ]) {
      expect(build(mapping)).toBe('');
      expect(door(mapping)).toEqual({ errors: [], advisories: [] });
    }
  });

  it.each(REFUSED)('%s', (_case, mapping, sentence) => {
    const refusals = door(mapping).errors.filter((f) => f.rule === SOURCED_MAPPING_REFUSED);
    const said = refusals.find((f) => sentence.test(f.message));
    expect(said, JSON.stringify(refusals)).toBeDefined();
    expect(build(mapping)).toContain(said!.message);
  });
});

describe('what the door says and does not refuse', () => {
  const NOTICES: Array<[string, Rec, RegExp]> = [
    ['a connector watermark nothing copies', connector({ fieldMapping: [entries[0]] }, { watermark, deletePolicy: 'ignore' }), /every run is refused/],
    ['an entry that writes a provenance column', connector({ fieldMapping: [...entries, { source: 'x', target: '_sync_source' }] }), /writes '_sync_source'/],
    ['a target with no provenance columns under a mark', connector({ targetObject: 'sm_bare' }), /carries no sync-in provenance columns/],
  ];
  it.each(NOTICES)('%s: a warning at the door, accepted by the build', (_case, mapping, sentence) => {
    expect(build(mapping)).toBe('');
    const verdict = door(mapping);
    expect(verdict.errors).toEqual([]);
    expect(verdict.advisories).toEqual([expect.objectContaining({ rule: SOURCED_MAPPING_RUN_REFUSED, message: expect.stringMatching(sentence) })]);
  });

  const verEntries = [entries[0], { source: 'ver', target: 'src_ver' }];
  it.each<[string, Rec, RegExp]>([
    ['a number key of no precision', datasource({}, { object: 'sm_numkey' }), /source_key_not_exact/],
    ['a number key of no scale', datasource({}, { object: 'sm_fraction' }), /source_key_not_exact/],
    ['a number key too wide', datasource({}, { object: 'sm_widekey' }), /source_key_not_exact/],
    ['a key of a type that is no key', datasource({}, { object: 'sm_datekey' }), /source_key_not_exact/],
    ['an integer watermark of no precision', datasource({ targetObject: 'sm_vercopy', fieldMapping: verEntries }, { watermark: { field: 'ver', start: 0 } }), /watermark_not_exact/],
  ])('%s: the build refuses, the door saves and warns', (_case, mapping, sentence) => {
    expect(build(mapping)).toMatch(sentence);
    expect(validateSourcedMapping({ objects, mappings: [mapping] })).toEqual([
      expect.objectContaining({ severity: 'error', rule: SOURCED_MAPPING_REFUSED, message: expect.stringMatching(sentence) }),
    ]);
    const verdict = door(mapping);
    expect(verdict.errors).toEqual([]);
    expect(verdict.advisories).toEqual([expect.objectContaining({ rule: SOURCED_MAPPING_NOT_EXACT, message: expect.stringMatching(sentence) })]);
  });

  it('an inexact key beside a refusal: the refusal stands, and the advisory does not say the mapping is saved', () => {
    const verdict = door(datasource({ upsertKey: ['note'] }, { object: 'sm_numkey' }));
    expect(verdict.errors).toEqual([expect.objectContaining({ rule: SOURCED_MAPPING_REFUSED })]);
    expect(verdict.advisories).toEqual([expect.objectContaining({ rule: SOURCED_MAPPING_NOT_EXACT, message: expect.not.stringContaining('is saved') })]);
  });

  it.each([
    ['target', connector({ targetObject: 'sm_absent' }), 'targetObject'],
    ['source', datasource({}, { object: 'sm_absent' }), 'datasourceSource.object'],
  ])('a %s object nobody has yet: the build refuses, the door warns', (_which, mapping, path) => {
    expect(build(mapping)).toMatch(/'sm_absent'.* which is not defined in objects/);
    const verdict = door(mapping);
    expect(verdict.errors).toEqual([]);
    expect(verdict.advisories).toEqual([expect.objectContaining({
      rule: SOURCED_MAPPING_RUN_REFUSED, message: expect.stringContaining('until that object exists'), path: expect.stringContaining(path),
    })]);
  });

  it('an object outside the package names the dependency to declare', () => {
    const verdict = door(connector({ targetObject: 'sm_absent' }), objects, { packageId: 'com.example.sm', dependencies: [] });
    expect(verdict.errors).toEqual([]);
    expect(verdict.advisories).toEqual([expect.objectContaining({ hint: expect.stringContaining('`dependencies`') })]);
  });

  it('a host that serves no object at all judges no name', () => {
    expect(door(connector(), [])).toEqual({ errors: [], advisories: [] });
  });

  it('a customization of a packaged mapping is told what still reads the packaged one', () => {
    const item = { ...connector(), overrides: { package: 'com.example.sm', basedOn: '1.0.0' } };
    expect(door(item)).toEqual({ errors: [], advisories: [expect.objectContaining({ rule: SOURCED_MAPPING_OVERRIDE_NOT_PULLED })] });
    expect(validateSourcedMapping({ objects, mappings: [item] })).toEqual([]);
  });
});

describe('the edges', () => {
  it('a fieldMapping target that is no field is refused for a mapping with a source only', () => {
    const fieldMapping = [...entries, { source: 'x', target: 'nope' }];
    expect(door(connector({ fieldMapping })).errors).toEqual([expect.objectContaining({ rule: 'mapping-target-field-unknown' })]);
    expect(door({ ...base, fieldMapping })).toEqual({ errors: [], advisories: [] });
  });

  it('a column the pull fills itself may be part of the upsertKey, and a delete mark is told it marks nothing', () => {
    for (const own of [['_sync_source'], ['_sync_source', '_sync_source_package'], ['_sync_pulled_at'], ['_sync_run_id']]) {
      for (const mapping of [connector, datasource]) {
        const keyed = mapping({ upsertKey: ['external_id', ...own] });
        expect(build(keyed)).toBe('');
        expect(door(keyed)).toEqual({
          errors: [],
          advisories: [expect.objectContaining({ rule: SOURCED_MAPPING_DELETIONS_UNMARKED, message: expect.stringContaining(`matches rows on '${own[0]}'`) })],
        });
        const ignoring = mapping({ upsertKey: ['external_id', ...own] }, { deletePolicy: 'ignore' });
        expect(build(ignoring)).toBe('');
        expect(door(ignoring)).toEqual({ errors: [], advisories: [] });
      }
    }
  });

  it('a part of a compound field writes the field an upsertKey names', () => {
    const withAddress = [target('sm_copy', { fields: { address: { type: 'address', label: 'A' }, external_id: { type: 'text', label: 'X' } } })];
    const mapping = connector({ upsertKey: ['address'], fieldMapping: [{ source: 'street', target: 'address.street' }] });
    expect(door(mapping, withAddress)).toEqual({ errors: [], advisories: [] });
  });

  it('a stack with no object is still judged on what the mapping alone decides', () => {
    expect(build(connector({ upsertKey: ['note'] }), [])).toMatch(/no fieldMapping entry writes it/);
    expect(build(connector(), [])).toBe('');
  });
});
