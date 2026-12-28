// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import {
  ORGANIZATION_UNIT_CODE_PATTERN,
  STANDARD_UNITS,
  STANDARD_UNIT_NAMES,
  STANDARD_UNIT_SYMBOLS,
  standardUnitName,
  UNIT_DIMENSIONS,
  UNIT_DIMENSION_BASE_CODES,
  type StandardUnit,
} from './standard-units';
import { ValueDomainSchema } from '../shared/value-domain.zod';

/**
 * ADR-0158 U1, U2 and U3's namespace, with the membership its Open item 1
 * settles. The table is closed, so its membership is pinned by name: a code
 * added or dropped is an amendment of the ADR, and this list moves with it.
 */
const has = (code: string): boolean => Object.prototype.hasOwnProperty.call(STANDARD_UNITS, code);
const orgCode = new RegExp(ORGANIZATION_UNIT_CODE_PATTERN);

describe('STANDARD_UNITS — the closed standard unit table (ADR-0158 U1)', () => {
  it('holds exactly the settled membership, per dimension', () => {
    const byDimension: Record<string, string[]> = {};
    for (const [code, unit] of Object.entries(STANDARD_UNITS)) (byDimension[unit.dimension] ??= []).push(code);
    for (const codes of Object.values(byDimension)) codes.sort();
    expect(byDimension).toEqual({
      mass: ['GRM', 'KGM', 'LBR', 'MGM', 'ONZ', 'TNE'],
      length: ['CMT', 'FOT', 'INH', 'KMT', 'MMT', 'MTR', 'YRD'],
      area: ['CMK', 'FTK', 'MMK', 'MTK'],
      volume: ['GLL', 'LTR', 'MLT', 'MTQ'],
      time: ['DAY', 'HUR', 'MIN', 'SEC', 'WEE'],
      count: ['DZN', 'H87', 'PR'],
      package: ['XBE', 'XBG', 'XBO', 'XBX', 'XCR', 'XCS', 'XCT', 'XDR', 'XPK', 'XPX', 'XRO', 'XSA'],
    });
    expect(Object.keys(STANDARD_UNITS)).toHaveLength(41);
  });

  it('admits the piece as H87 and refuses its near-synonyms C62 and EA (U2)', () => {
    expect(STANDARD_UNITS.H87).toEqual({ dimension: 'count', ratio: '1' });
    expect(has('C62')).toBe(false);
    expect(has('EA')).toBe(false);
  });

  it('leaves out the deprecated hectare and the inexact month and year', () => {
    for (const code of ['HAR', 'MON', 'ANN']) expect(has(code), code).toBe(false);
  });

  it('is closed: a lowercase spelling, an unknown code and an inherited name are not members', () => {
    for (const code of ['kgm', 'Kgm', 'ZZZ', 'constructor', 'toString', '__proto__']) expect(has(code), code).toBe(false);
    expect(Object.isFrozen(STANDARD_UNITS)).toBe(true);
  });

  it('keys every code in exact uppercase, at most three letters or digits (the Recommendation 20 code shape)', () => {
    for (const code of Object.keys(STANDARD_UNITS)) expect(code, code).toMatch(/^[A-Z0-9]{2,3}$/);
  });

  it('is not a value domain: the 2026-09-02 vocabulary keeps its three members', () => {
    expect([...ValueDomainSchema.options].sort()).toEqual(['iana_time_zone', 'iso_3166_alpha2', 'iso_4217_currency']);
  });
});

describe('dimensions and ratios (ADR-0158 Open item 1)', () => {
  const ratioDimensions = UNIT_DIMENSIONS.filter((d) => d !== 'package');

  it('names seven dimensions, and a base unit for each but package', () => {
    expect([...UNIT_DIMENSIONS]).toEqual(['mass', 'length', 'area', 'volume', 'time', 'count', 'package']);
    expect(Object.keys(UNIT_DIMENSION_BASE_CODES).sort()).toEqual([...ratioDimensions].sort());
    expect(UNIT_DIMENSION_BASE_CODES).toEqual({
      mass: 'KGM', length: 'MTR', area: 'MTK', volume: 'MTQ', time: 'SEC', count: 'H87',
    });
  });

  it('gives every base unit its own dimension and the ratio 1', () => {
    for (const [dimension, code] of Object.entries(UNIT_DIMENSION_BASE_CODES)) {
      expect(STANDARD_UNITS[code], code).toEqual({ dimension, ratio: '1' });
    }
  });

  it('carries a ratio on every ratio dimension and none on a package code', () => {
    for (const [code, unit] of Object.entries(STANDARD_UNITS) as Array<[string, StandardUnit & { ratio?: unknown }]>) {
      if (unit.dimension === 'package') {
        expect(code, code).toMatch(/^X/);
        expect('ratio' in unit, code).toBe(false);
      } else {
        expect(typeof unit.ratio, code).toBe('string');
      }
    }
  });

  it('spells every ratio as a positive decimal string, at most 12 places, no trailing zero — never a float', () => {
    for (const [code, unit] of Object.entries(STANDARD_UNITS)) {
      if (unit.dimension === 'package') continue;
      expect(unit.ratio, code).toMatch(/^(?:0|[1-9][0-9]*)(?:\.[0-9]{0,11}[1-9])?$/);
      expect(Number(unit.ratio) > 0, code).toBe(true);
    }
  });

  it('holds the exact definitions where Recommendation 20 prints a rounded factor', () => {
    // 1/16 of the 1959 pound, and 231 cubic inches of the 1959 inch, by exact
    // decimal arithmetic. Recommendation 20 prints 2.834 952 × 10⁻² kg and
    // 3.785 412 × 10⁻³ m³.
    expect(STANDARD_UNITS.LBR).toEqual({ dimension: 'mass', ratio: '0.45359237' });
    expect(STANDARD_UNITS.ONZ).toEqual({ dimension: 'mass', ratio: '0.028349523125' });
    expect(STANDARD_UNITS.INH).toEqual({ dimension: 'length', ratio: '0.0254' });
    expect(STANDARD_UNITS.GLL).toEqual({ dimension: 'volume', ratio: '0.003785411784' });
  });
});

describe('ORGANIZATION_UNIT_CODE_PATTERN — the organization code namespace (ADR-0158 U3)', () => {
  it('admits a code of at least four characters, or one containing an underscore', () => {
    for (const code of ['BOX12', 'JIN1', 'BAG_25KG', 'A_B', 'AB_', 'A_', 'P_1', '1234', 'X'.repeat(32)]) {
      expect(orgCode.test(code), code).toBe(true);
    }
  });

  it('refuses a short code with no underscore, a lowercase or spaced code, and an over-long one', () => {
    for (const code of ['KGM', 'XBX', 'AB', 'A', '', 'jin1', 'Box12', 'BAG 25', 'BAG-25', '_ABC', '__', 'X'.repeat(33)]) {
      expect(orgCode.test(code), code).toBe(false);
    }
  });

  it('can never match a standard code, so an organization code never collides with one', () => {
    for (const code of Object.keys(STANDARD_UNITS)) expect(orgCode.test(code), code).toBe(false);
  });
});

describe('STANDARD_UNIT_NAMES — the English base name of every standard code (ADR-0158 L2, 2A)', () => {
  it('names exactly the codes of STANDARD_UNITS, in the same order', () => {
    expect(Object.keys(STANDARD_UNIT_NAMES)).toEqual(Object.keys(STANDARD_UNITS));
  });

  it('gives every code a non-empty, trimmed, lowercase English name, and no two codes one name', () => {
    const names = Object.values(STANDARD_UNIT_NAMES);
    for (const [code, name] of Object.entries(STANDARD_UNIT_NAMES)) {
      expect(name, code).toMatch(/^\S(?:.*\S)?$/);
      expect(name, code).toBe(name.replace(/^US /, 'US ').toLowerCase().replace(/^us /, 'US '));
    }
    expect(new Set(names).size).toBe(names.length);
  });

  it('is frozen, so no reader can rename a unit at runtime', () => {
    expect(Object.isFrozen(STANDARD_UNIT_NAMES)).toBe(true);
  });

  it('answers by own property in exact uppercase, as standardUnitOf does', () => {
    expect(standardUnitName('KGM')).toBe('kilogram');
    expect(standardUnitName('H87')).toBe('piece');
    expect(standardUnitName('kgm')).toBeUndefined();
    expect(standardUnitName(' KGM')).toBeUndefined();
    expect(standardUnitName('toString')).toBeUndefined();
    expect(standardUnitName('BOX_12')).toBeUndefined();
    expect(standardUnitName(undefined)).toBeUndefined();
  });
});

describe('STANDARD_UNIT_SYMBOLS — the published symbols an import cell is read by (#44370)', () => {
  const entries = Object.entries(STANDARD_UNIT_SYMBOLS);
  // The form the import compares in: `m2` is `m²`.
  const compared = (symbol: string): string => symbol.normalize('NFKC');

  it('holds published symbols only: none for a package, the piece, the pair or the week', () => {
    const without = Object.keys(STANDARD_UNITS).filter((code) => STANDARD_UNIT_SYMBOLS[code] === undefined);
    expect(without.filter((code) => STANDARD_UNITS[code].dimension !== 'package')).toEqual(['WEE', 'H87', 'PR']);
    expect(entries.every(([code]) => has(code))).toBe(true);
    expect(entries.every(([, symbols]) => symbols.length > 0)).toBe(true);
  });

  it('no symbol belongs to two codes', () => {
    const all = entries.flatMap(([, symbols]) => symbols.map(compared));
    expect(new Set(all).size).toBe(all.length);
  });

  it('no symbol is another unit\'s code, or another unit\'s name', () => {
    for (const [code, symbols] of entries) {
      for (const symbol of symbols.map(compared)) {
        expect(has(symbol) && symbol !== code, symbol).toBe(false);
        expect(orgCode.test(symbol), symbol).toBe(false);
        const named = Object.keys(STANDARD_UNIT_NAMES).filter((c) => STANDARD_UNIT_NAMES[c].toLowerCase() === symbol.toLowerCase());
        expect(named.filter((c) => c !== code), symbol).toEqual([]);
      }
    }
  });
});
