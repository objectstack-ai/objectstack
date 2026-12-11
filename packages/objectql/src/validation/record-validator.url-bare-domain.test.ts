// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `url` field accepts a bare domain: `acme.example` is stored as
 * `https://acme.example` on every engine write door.
 *
 * The record validator's url arm accepts `scheme://…`, `/…`, `data:` and
 * `blob:` and nothing scheme-less, so a customer typing a company website the
 * way people write one (`acme.example`, `www.acme.example`) was refused
 * `invalid_url` on every door — form, inline cell, REST, MCP and import. The
 * maintainer's ruling (option A) normalises on write with `https://`: the
 * write-door rewrite (`normalizeNumericStringValues`) applies the spec's one
 * rule, `normalizeUrlFieldValue`, which the Console's `UrlField` applies on blur
 * too. The url arm itself is unchanged: every value it accepted before is
 * written as sent, and a value still not a URL after the rule is refused as
 * before.
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeNumericStringValues,
  validateInsertValues,
  validateRecord,
  ValidationError,
} from './record-validator.js';
import { ObjectQL } from '../engine.js';

const schema = { fields: { website: { type: 'url' } } };

/** The card's table: written → stored. */
const PREFIXED: ReadonlyArray<readonly [string, string]> = [
  ['acme.example', 'https://acme.example'],
  ['www.acme.example', 'https://www.acme.example'],
  ['www.acme.example/path', 'https://www.acme.example/path'],
  [' acme.example ', 'https://acme.example'],
];

/** A URL pasted with surrounding whitespace: written trimmed. */
const TRIMMED: ReadonlyArray<readonly [string, string]> = [
  ['  https://acme.example  ', 'https://acme.example'],
  [' /api/v1/storage/files/1\n', '/api/v1/storage/files/1'],
];

/** Every shape the url arm accepted before: written exactly as sent. */
const UNCHANGED: readonly string[] = [
  'https://acme.example',
  'ftp://x',
  '/api/v1/storage/files/1',
  '//cdn.example/a.png',
  'data:image/png;base64,iVBORw0KGgo',
  'blob:https://app.example/8f3c',
];

/** Still not a URL after the rule: written as sent and refused `invalid_url`. */
const REFUSED: readonly string[] = ['not a url', 'javascript:alert(1)', 'notaurl', '3.14', ' https://acme.example/a b '];

function errorsOf(data: Record<string, unknown>) {
  try {
    validateRecord(schema as any, data, 'insert');
  } catch (e) {
    if (e instanceof ValidationError) return { code: e.code, fields: e.fields.map((f) => [f.field, f.code]) };
    throw e;
  }
  return null;
}

describe('url bare domain — the write-door rewrite', () => {
  for (const [written, stored] of [...PREFIXED, ...TRIMMED]) {
    it(`${JSON.stringify(written)} is written as ${JSON.stringify(stored)}, which the url arm accepts`, () => {
      const out = normalizeNumericStringValues(schema, { website: written });
      expect(out.website).toBe(stored);
      expect(errorsOf(out)).toBeNull();
    });
  }

  // The control: without the door's rule the url arm refuses the same value,
  // so the green above is the rule's, not a widened validator's.
  it('control — the url arm alone still refuses the bare domain and the untrimmed URL', () => {
    for (const [written] of [...PREFIXED, ...TRIMMED]) {
      expect(errorsOf({ website: written }), written).toEqual({
        code: 'VALIDATION_FAILED',
        fields: [['website', 'invalid_url']],
      });
    }
  });

  for (const value of UNCHANGED) {
    it(`${JSON.stringify(value)} is written as sent and still accepted`, () => {
      const row = { website: value };
      expect(normalizeNumericStringValues(schema, row)).toBe(row);
      expect(errorsOf(row)).toBeNull();
    });
  }

  for (const value of REFUSED) {
    it(`${JSON.stringify(value)} is written as sent and still refused invalid_url`, () => {
      const row = { website: value };
      expect(normalizeNumericStringValues(schema, row)).toBe(row);
      expect(errorsOf(row)).toEqual({ code: 'VALIDATION_FAILED', fields: [['website', 'invalid_url']] });
    });
  }

  it('a bare domain on a text field is the text arm\'s: left as sent', () => {
    const row = { note: 'acme.example' };
    expect(normalizeNumericStringValues({ fields: { note: { type: 'text' } } }, row)).toBe(row);
  });

  it('the seed/authoring verdict (`validateInsertValues`) accepts what the load stores', () => {
    expect(() => validateInsertValues(schema, { website: 'acme.example' })).not.toThrow();
    expect(() => validateInsertValues(schema, { website: 'not a url' })).toThrow(ValidationError);
  });
});

describe('url bare domain — every engine write door stores the https:// form', () => {
  async function boot() {
    const engine = new ObjectQL();
    const writes: Record<string, unknown>[] = [];
    const rows = new Map<string, Record<string, unknown>>([['rec_1', { id: 'rec_1', website: null }]]);
    engine.registerDriver({
      name: 'recording', version: '0.0.0', supports: {},
      async connect() {}, async disconnect() {}, async checkHealth() { return true; },
      async execute() { return null; },
      async find() { return Array.from(rows.values()); },
      async findOne(_o: string, ast: any) { return rows.get(ast?.where?.id) ?? null; },
      async create(_o: string, data: Record<string, unknown>) { writes.push(data); return { ...data, id: 'x' }; },
      async update(_o: string, id: string, data: Record<string, unknown>) { writes.push(data); return { ...data, id }; },
      async updateMany(_o: unknown, _a: unknown, data: Record<string, unknown>) { writes.push(data); return 0; },
      async delete() { return true; }, async count() { return rows.size; },
      async bulkCreate(_o: string, data: Record<string, unknown>[]) { writes.push(...data); return data.map((d, i) => ({ ...d, id: `b${i}` })); },
      async bulkUpdate() { return []; }, async bulkDelete() {},
      async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
      async commit() {}, async rollback() {},
    } as any, true);
    await engine.init();
    engine.registry.registerObject({
      name: 'company_40630', label: 'Company',
      fields: {
        id: { name: 'id', label: 'ID', type: 'text', primaryKey: true },
        website: { name: 'website', label: 'Website', type: 'url' },
      },
    } as any);
    return { engine, writes };
  }

  it('insert, insertMany, update by id and update by predicate', async () => {
    const { engine, writes } = await boot();
    await engine.insert('company_40630', { website: 'acme.example' } as any);
    await engine.insert('company_40630', [{ website: 'www.acme.example/path' }, { website: '/api/v1/storage/files/1' }] as any);
    await engine.update('company_40630', { website: 'acme.example' } as any, { where: { id: 'rec_1' } } as any);
    await engine.update('company_40630', { website: 'ftp://x' } as any, { multi: true } as any);
    expect(writes.map((w) => w.website)).toEqual([
      'https://acme.example',
      'https://www.acme.example/path',
      '/api/v1/storage/files/1',
      'https://acme.example',
      'ftp://x',
    ]);
  });

  it('the dry run (`validate`) answers what the write does', async () => {
    const { engine } = await boot();
    const ok = await engine.validate('company_40630', { website: 'acme.example' });
    expect(ok.valid).toBe(true);
    const bad = await engine.validate('company_40630', { website: 'javascript:alert(1)' });
    expect(bad.valid).toBe(false);
  });

  it('a value still not a URL is refused invalid_url and never reaches the driver', async () => {
    const { engine, writes } = await boot();
    for (const website of REFUSED) {
      const err: any = await engine.insert('company_40630', { website } as any).then(() => null, (e) => e);
      expect(err, website).toBeInstanceOf(ValidationError);
      expect(err.code, website).toBe('VALIDATION_FAILED');
      expect(err.fields.map((f: any) => [f.field, f.code]), website).toEqual([['website', 'invalid_url']]);
    }
    expect(writes).toEqual([]);
  });
});
