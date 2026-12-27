// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { ObjectStackDefinitionSchema } from '../stack.zod';
import { MappingSchema } from './mapping.zod';
import { externalPullTargetRefusal, rereadStretchRefusal, sourcedMappingFindings } from './sourced-mapping';

const mapping = {
  name: 'pull', label: 'Pull', targetObject: 'copy', mode: 'upsert', upsertKey: ['external_id'],
  fieldMapping: [{ source: 'id', target: 'external_id' }],
  connectorSource: { connector: 'shop', action: 'request' },
};
const copy = { name: 'copy', label: 'Copy', managedBy: 'synced', sharingModel: 'public_read', fields: { external_id: { type: 'text', label: 'X' } } };
const judge = (m: unknown, ...objects: Array<{ name: string }>) =>
  sourcedMappingFindings(m, (name) => objects.find((o) => o.name === name) as Record<string, unknown> | undefined);

// Every rule is pinned against the build and the door in
// `packages/lint/src/validate-sourced-mapping.test.ts`. Here: what neither shows.
describe('sourcedMappingFindings (#32062)', () => {
  it('judges only a mapping that names a source, and any shape without throwing', () => {
    for (const m of [undefined, null, 'x', [], {}, { ...mapping, connectorSource: undefined, mode: 'insert' }]) expect(judge(m)).toEqual([]);
    expect(judge({ connectorSource: null }).every((f) => f.kind === 'refused')).toBe(true);
    expect(judge({ ...mapping, fieldMapping: 'x', datasourceSource: 3 }, copy).length).toBeGreaterThan(0);
  });

  it('reads the list form of an object\'s fields', () => {
    const source = { name: 'src', external: { columnMap: { no: 'id' } }, fields: [{ name: 'at', type: 'datetime' }] };
    const pull = {
      ...mapping, connectorSource: undefined, fieldMapping: [...mapping.fieldMapping, { source: 'at', target: 'at' }],
      datasourceSource: { object: 'src', watermark: { field: 'at', start: 'x' }, full: true },
    };
    expect(judge(pull, { ...copy, fields: [{ name: 'at', type: 'datetime' }] } as never, source)).toEqual([]);
  });

  it('refuses `blankKeyFields` too, so a rolled-back version does not get past the parse with it (#44912)', () => {
    expect(judge({ ...mapping, blankKeyFields: ['external_id'] }, copy))
      .toContainEqual(expect.objectContaining({ kind: 'refused', message: expect.stringContaining('takes no `blankKeyFields`') }));
  });

  it('names the package provenance column\'s absence for an external target only', () => {
    expect(externalPullTargetRefusal('copy', copy)).toBeUndefined();
    expect(externalPullTargetRefusal('copy', { ...copy, external: { remoteName: 'c' } })).toContain("another system's database");
  });
});

describe('rereadStretchRefusal (ADR-0153 D2)', () => {
  const block = (watermark: Record<string, unknown>) => ({ watermark: { field: 'at', ...watermark } });
  const kept = (type: string) => ({ field: "target field 'at'", type });

  it('takes the key the type of the position takes, and refuses the other', () => {
    for (const [type, key] of [['datetime', 'rereadSeconds'], ['date', 'rereadSeconds'], ['number', 'rereadAmount'], ['currency', 'rereadAmount'], ['rating', 'rereadAmount']] as const) {
      const other = key === 'rereadSeconds' ? 'rereadAmount' : 'rereadSeconds';
      expect(rereadStretchRefusal('connectorSource', block({ [key]: 5 }), kept(type)), type).toBeUndefined();
      expect(rereadStretchRefusal('connectorSource', block({ [other]: 5 }), kept(type)), type)
        .toMatchObject({ path: ['connectorSource', 'watermark', other], message: expect.stringContaining(`Write ${key}`) });
    }
  });

  // Every type outside the date and numeric ones keeps its position as text.
  it.each(['text', 'select', 'time', 'boolean', 'lookup'])('a %s position takes neither', (type) => {
    for (const key of ['rereadSeconds', 'rereadAmount']) {
      expect(rereadStretchRefusal('connectorSource', block({ [key]: 5 }), kept(type))?.message).toContain('which a pull keeps as text');
    }
  });

  it('judges what it can without the type, and any shape without throwing', () => {
    expect(rereadStretchRefusal('connectorSource', block({ rereadSeconds: 5 }))).toBeUndefined();
    for (const value of [0, -1, 1.5, '5', null, {}]) {
      expect(rereadStretchRefusal('datasourceSource', block({ rereadSeconds: value }))?.message).toContain('is a positive whole number');
    }
    expect(rereadStretchRefusal('connectorSource', block({ rereadSeconds: 5, rereadAmount: 5 }))?.message)
      .toContain('states both rereadSeconds and rereadAmount');
    expect(rereadStretchRefusal('datasourceSource', { ...block({ rereadAmount: 5 }), full: true })?.message).toContain('put it back when you take full: true out');
    for (const shape of [undefined, null, 3, {}, { watermark: null }, block({})]) expect(rereadStretchRefusal('connectorSource', shape)).toBeUndefined();
  });

  it('a caller that cannot see the object says so, and refuses nothing about the type', () => {
    const pull = {
      ...mapping, fieldMapping: [...mapping.fieldMapping, { source: 'at', target: 'at' }],
      connectorSource: { ...mapping.connectorSource, deletePolicy: 'ignore', watermark: { field: 'at', param: 'since', rereadAmount: 5 } },
    };
    expect(judge(pull).map((f) => f.kind)).toEqual(['unresolved']);
    expect(judge(pull, { ...copy, fields: { ...copy.fields, at: { type: 'date' } } } as never).map((f) => [f.kind, f.path.join('.')]))
      .toEqual([['refused', 'connectorSource.watermark.rereadAmount']]);
  });

  it('neither key has a default, and each is a positive whole number at parse', () => {
    const parse = (watermark: Record<string, unknown>) => MappingSchema.safeParse({
      ...mapping, connectorSource: { ...mapping.connectorSource, deletePolicy: 'ignore', watermark: { field: 'at', param: 'since', ...watermark } },
    });
    expect(parse({}).data?.connectorSource?.watermark).toEqual({ field: 'at', param: 'since' });
    expect(parse({ rereadSeconds: 600 }).data?.connectorSource?.watermark).toEqual({ field: 'at', param: 'since', rereadSeconds: 600 });
    for (const key of ['rereadSeconds', 'rereadAmount']) {
      for (const value of [0, -1, 1.5, '5']) expect(parse({ [key]: value }).success, `${key}: ${value}`).toBe(false);
    }
  });
});

describe('a built artifact that carries a new defect still loads', () => {
  // The artifact door parses with this schema (`MetadataPlugin`, `resolveArtifactPackageEntries`), and what it
  // refuses stops the boot of every package of the artifact. So a rule of `sourcedMappingFindings` that the parse
  // did not have before stays out of the parse.
  it.each([
    ['an upsertKey nothing writes', { upsertKey: ['note'] }],
    ['one query parameter for two values', {
      connectorSource: { ...mapping.connectorSource, deletePolicy: 'ignore', watermark: { field: 'at', param: 'p' }, paging: { style: 'page', param: 'p' } },
      fieldMapping: [...mapping.fieldMapping, { source: 'at', target: 'at' }],
    }],
    ['a source that is the target', { connectorSource: undefined, datasourceSource: { object: 'copy', watermark: { field: 'at', start: 'x' }, full: true } }],
    ['an external target', { targetObject: 'elsewhere' }],
    ['a re-read stretch beside full: true', {
      connectorSource: undefined, datasourceSource: { object: 'elsewhere', watermark: { field: 'at', start: 'x', rereadSeconds: 5 }, full: true },
    }],
  ])('%s', (_what, defect) => {
    const m = { ...mapping, ...defect };
    const elsewhere = { ...copy, name: 'elsewhere', external: { remoteName: 'c' } };
    expect(judge(m, copy, elsewhere).some((f) => f.kind === 'refused')).toBe(true);
    const parsed = ObjectStackDefinitionSchema.safeParse({
      manifest: { id: 'com.example.pull', name: 'pull', version: '1.0.0', type: 'app' }, objects: [copy], mappings: [m],
    });
    expect(parsed.error?.issues ?? []).toEqual([]);
  });
});
