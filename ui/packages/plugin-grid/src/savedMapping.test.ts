import { describe, it, expect } from 'vitest';
import {
  asSavedMapping, buildSourceRows, summarizeSavedMapping, savedMappingToDisplayIndexMap,
  savedMappingCoverage, savedMappingRequestHeaders,
  type SavedMapping,
} from './savedMapping';

const M: SavedMapping = {
  name: 'inquiry_feed',
  label: 'Inquiry feed',
  targetObject: 'inquiry',
  sourceFormat: 'csv',
  fieldMapping: [
    { source: 'Full Name', target: 'name' },
    { source: 'Channel', target: 'source', transform: 'map', params: { valueMap: { Web: 'website' } } },
    { source: ['City', 'Street'], target: 'address', transform: 'join', params: { separator: ', ' } },
    { source: 'ignored', target: 'tier', transform: 'constant', params: { value: 'gold' } },
  ],
  mode: 'upsert',
  upsertKey: ['email'],
};

describe('asSavedMapping', () => {
  it('accepts a well-formed mapping and rejects junk', () => {
    expect(asSavedMapping(M)).toBe(M);
    const lines = { ...M, children: [{ targetObject: 'line', fieldMapping: [] }] }; // it brings lines (objectstack#44963)
    expect(asSavedMapping(lines)).toBe(lines);
    expect(asSavedMapping({ ...M, children: [{ targetObject: 'line' }] })).toBeNull();
    expect(asSavedMapping({ ...M, children: [] })).toBeNull();
    expect(asSavedMapping({ name: 'x' })).toBeNull();
    expect(asSavedMapping({ name: 'x', targetObject: 'o' })).toBeNull(); // no fieldMapping
    expect(asSavedMapping(null)).toBeNull();
    expect(asSavedMapping('nope')).toBeNull();
  });
});

describe('buildSourceRows', () => {
  it('keys rows by SOURCE header (all columns, raw), applying corrections', () => {
    const headers = ['Full Name', 'Channel', 'Junk'];
    const rows = [['Ada', 'Web', 'drop'], ['Bob', 'Ref', 'drop2']];
    const corrections = { 1: { 1: 'Referral' } }; // row 1, col 1 fixed
    expect(buildSourceRows(headers, rows, corrections)).toEqual([
      { 'Full Name': 'Ada', Channel: 'Web', Junk: 'drop' },
      { 'Full Name': 'Bob', Channel: 'Referral', Junk: 'drop2' },
    ]);
  });

  it('skips blank header columns', () => {
    expect(buildSourceRows(['A', ''], [['1', '2']], {})).toEqual([{ A: '1' }]);
  });
});

describe('summarizeSavedMapping', () => {
  it('renders source → target (transform) per entry, joining arrays', () => {
    expect(summarizeSavedMapping(M)).toEqual([
      { source: 'Full Name', target: 'name', transform: '' },
      { source: 'Channel', target: 'source', transform: 'map' },
      { source: 'City + Street', target: 'address', transform: 'join' },
      { source: 'ignored', target: 'tier', transform: 'constant' },
    ]);
  });
});

describe('savedMappingToDisplayIndexMap', () => {
  it('maps single-source rename/transform entries to column indices, case-insensitively', () => {
    const headers = ['full name', 'CHANNEL', 'extra'];
    // 'Full Name'→name (idx 0), 'Channel'→source (idx 1); join/constant omitted.
    expect(savedMappingToDisplayIndexMap(M, headers)).toEqual({ 0: 'name', 1: 'source' });
  });

  it('omits entries whose source header is absent from the file', () => {
    expect(savedMappingToDisplayIndexMap(M, ['nothing'])).toEqual({});
  });
});

describe('savedMappingRequestHeaders', () => {
  it('spells each column the mapping reads as the mapping does, and keeps the others', () => {
    expect(savedMappingRequestHeaders(M, ['full name', 'CHANNEL ', 'city', 'Extra', 'ignored']))
      .toEqual(['Full Name', 'Channel', 'City', 'Extra', 'ignored']);
  });

  it('prefers the exact spelling, wherever the column stands', () => {
    expect(savedMappingRequestHeaders(M, ['Full Name', 'full name'])).toEqual(['Full Name', 'full name']);
    expect(savedMappingToDisplayIndexMap(M, ['Full Name', 'full name'])).toEqual({ 0: 'name' });
  });

  it('gives a column to one source only, and never one that is another source’s own', () => {
    const two = (...sources: string[]): SavedMapping => ({
      ...M, fieldMapping: sources.map((source, i) => ({ source, target: `f${i}` })),
    });
    expect(savedMappingRequestHeaders(two('Name', 'name'), ['name'])).toEqual(['name']);
    expect(savedMappingCoverage(two('Name', 'name'), ['name']).missing).toEqual(['Name']);
    expect(savedMappingCoverage(two('Name', 'NAME'), ['name']).missing).toEqual(['NAME']);
  });
});

describe('a header the import template marked as required (objectstack#44464)', () => {
  const of = (...sources: string[]): SavedMapping => ({
    ...M, fieldMapping: sources.map((source, i) => ({ source, target: `f${i}` })),
  });

  it('is the mapping’s column of the name without the mark, in any letter case, and travels under that name', () => {
    expect(savedMappingRequestHeaders(of('Code', '名称', 'brand'), ['Code *', '名称 *', 'Brand *'])).toEqual(['Code', '名称', 'brand']);
    expect(savedMappingCoverage(of('Code'), ['Code *'])).toEqual({ missing: [], lostTargets: new Set(), readsFile: true });
    expect(savedMappingToDisplayIndexMap(of('Code'), ['Extra', 'Code *'])).toEqual({ 1: 'f0' });
  });

  it('gives way to the name without the mark, wherever the column stands', () => {
    expect(savedMappingRequestHeaders(of('Code'), ['Code *', 'Code'])).toEqual(['Code *', 'Code']);
    expect(savedMappingRequestHeaders(of('Code'), ['code', 'Code *'])).toEqual(['Code', 'Code *']);
  });

  it('stays the column of a source that itself ends in the mark', () => {
    expect(savedMappingRequestHeaders(of('Code *'), ['Code *'])).toEqual(['Code *']);
    expect(savedMappingCoverage(of('Code', 'Code *'), ['Code *']).missing).toEqual(['Code']);
    // One column, two sources that could read it: the closer spelling has it.
    expect(savedMappingRequestHeaders(of('Code', 'CODE *'), ['Code *'])).toEqual(['CODE *']);
    expect(savedMappingCoverage(of('Code', 'CODE *'), ['Code *']).missing).toEqual(['Code']);
  });
});

describe('savedMappingCoverage', () => {
  const lost = (c: ReturnType<typeof savedMappingCoverage>) => [...c.lostTargets];

  it('names what the file lacks; a constant needs no column', () => {
    const c = savedMappingCoverage(M, ['full name']);
    expect(c.missing).toEqual(['Channel', 'City', 'Street']);
    expect(lost(c)).toEqual(['source', 'address']);
    expect(c.readsFile).toBe(true);
    expect(savedMappingCoverage(M, ['Subject']).readsFile).toBe(false);
  });

  it('a join loses its target only when every column it lists is missing', () => {
    const c = savedMappingCoverage(M, ['Full Name', 'Channel', 'Street']);
    expect(c.missing).toEqual(['City']);
    expect(lost(c)).toEqual([]);
  });

  it('a compound field is lost only with all its mapped parts', () => {
    const parts: SavedMapping = {
      ...M, fieldMapping: [{ source: 'Street', target: 'address.street' }, { source: 'City', target: 'address.city' }],
    };
    expect(lost(savedMappingCoverage(parts, ['City']))).toEqual([]);
    expect(lost(savedMappingCoverage(parts, ['Other']))).toEqual(['address']);
  });

  it('the last entry writing a target decides, as on the server', () => {
    const twice = (...sources: string[]): SavedMapping => ({
      ...M, fieldMapping: sources.map((source) => ({ source, target: 'name' })),
    });
    expect(lost(savedMappingCoverage(twice('A', 'B'), ['B']))).toEqual([]);
    expect(lost(savedMappingCoverage(twice('A', 'B'), ['A']))).toEqual(['name']);
  });

  it('asks no column of a field the import fills itself', () => {
    const c = savedMappingCoverage(M, ['Channel', 'City', 'Street'], new Set(['name']));
    expect(c.missing).toEqual([]);
    expect(lost(c)).toEqual([]);
  });
});
