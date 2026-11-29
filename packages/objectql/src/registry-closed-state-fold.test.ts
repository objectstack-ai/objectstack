// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D1] The registry fold keeps a package's `closedStates` honest
 * (`registry-closed-state-fold.ts`).
 *
 * The object's own parse refuses a declaration whose field is gone, retyped,
 * multi-value or short of a listed option. The served object is a fold of
 * layers the parse never sees together, so the fold holds the same line:
 *
 *  - an extension's redeclaration of a field the declaration names is refused
 *    where it removes, retypes, makes multi-value or narrows it (one test per
 *    case), and the rest of the extension still lands;
 *  - a tenant overlay may add closed values, and may not shorten the
 *    package's list or break a field it names.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';

const OWNER_PKG = 'com.example.billing';
const EXT_PKG = 'com.example.ext';

const STATUS = {
  type: 'select',
  label: 'Status',
  options: [
    { label: 'Draft', value: 'draft' },
    { label: 'Paid', value: 'paid' },
    { label: 'Void', value: 'void' },
  ],
};

const owner = () => ({
  name: 'cs_invoice',
  label: 'Invoice',
  fields: { name: { type: 'text', label: 'Number' }, status: STATUS },
  closedStates: { status: ['paid', 'void'] },
});

function makeDriver() {
  return {
    name: 'com.objectstack.driver.memory.cs-fold',
    version: '1.0.0',
    async connect() {}, async disconnect() {}, async initObjects() {},
    async find() { return []; }, async findOne() { return null; }, async count() { return 0; },
    async create(_o: string, d: unknown) { return d; }, async update(_o: string, d: unknown) { return d; }, async delete() { return false; },
  } as any;
}

let engine: ObjectQL;
async function boot(): Promise<void> {
  engine = new ObjectQL();
  engine.registerDriver(makeDriver(), true);
  await engine.init();
}
afterEach(async () => { try { await engine?.destroy(); } catch { /* noop */ } vi.restoreAllMocks(); });

const served = () => engine.registry.getObject('cs_invoice') as any;

describe('[ADR-0162 D1] an extension cannot break a field the served closedStates names', () => {
  const cases: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    ['retypes it', { type: 'text', label: 'Status' }, 'retypes it as `text`'],
    ['makes it multi-value', { ...STATUS, multiple: true }, 'makes it a multi-value select'],
    ['narrows its options past a listed value', { ...STATUS, options: STATUS.options.slice(0, 2) }, "drops the listed option 'void'"],
    ['leaves it with no inline options', { type: 'select', label: 'Status', picklist: 'other' }, 'leaves it with no inline options'],
  ];
  for (const [label, redeclared, said] of cases) {
    it(`refuses an extension that ${label}, and applies the rest of the extension`, async () => {
      await boot();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      engine.registry.registerObject(owner() as any, OWNER_PKG);
      engine.registry.registerObject({
        name: 'cs_invoice',
        fields: { status: redeclared, memo: { type: 'text', label: 'Memo' } },
      } as any, EXT_PKG, undefined, 'extend');
      const obj = served();
      expect(obj.fields.status).toEqual(STATUS);
      expect(obj.fields.memo?.type).toBe('text');
      expect(obj.closedStates).toEqual({ status: ['paid', 'void'] });
      const lines = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('closedStates'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(said);
      expect(lines[0]).toContain(EXT_PKG);
    });
  }

  it('CONTROL: an extension that adds an option to the named field lands', async () => {
    await boot();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    const wider = { ...STATUS, options: [...STATUS.options, { label: 'Refunded', value: 'refunded' }] };
    engine.registry.registerObject({ name: 'cs_invoice', fields: { status: wider } } as any, EXT_PKG, undefined, 'extend');
    expect(served().fields.status.options.map((o: { value: string }) => o.value)).toEqual(['draft', 'paid', 'void', 'refunded']);
  });

  it('CONTROL: an object no layer declares closedStates on folds as before', async () => {
    await boot();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { closedStates: _none, ...plain } = owner();
    engine.registry.registerObject(plain as any, OWNER_PKG);
    engine.registry.registerObject({ name: 'cs_invoice', fields: { status: { type: 'text', label: 'Status' } } } as any, EXT_PKG, undefined, 'extend');
    expect(served().fields.status.type).toBe('text');
    expect(served().closedStates).toBeUndefined();
  });
});

describe('[ADR-0162 D1] a tenant overlay may add closed values, and may not shorten the package\'s list', () => {
  const overlay = (body: Record<string, unknown>) =>
    engine.registry.registerObject({ ...body, _provenance: 'org' } as any, OWNER_PKG, undefined, 'overlay');

  it('may ADD: an overlay that declares closed values of its own is served with them', async () => {
    await boot();
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    overlay({ ...owner(), closedStates: { status: ['paid', 'void', 'draft'] } });
    expect(served().closedStates).toEqual({ status: ['paid', 'void', 'draft'] });
  });

  it('may add a declaration to a package object that has none', async () => {
    await boot();
    const { closedStates: _none, ...plain } = owner();
    engine.registry.registerObject(plain as any, OWNER_PKG);
    overlay({ ...plain, closedStates: { status: ['void'] } });
    expect(served().closedStates).toEqual({ status: ['void'] });
  });

  it('may not shorten: an overlay that leaves the key out, or lists less, is served the package\'s list', async () => {
    await boot();
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    const { closedStates: _dropped, ...withoutKey } = owner();
    overlay(withoutKey);
    expect(served().closedStates).toEqual({ status: ['paid', 'void'] });
  });

  it('may not shorten by listing fewer values', async () => {
    await boot();
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    overlay({ ...owner(), closedStates: { status: ['paid'] } });
    expect(served().closedStates).toEqual({ status: ['paid', 'void'] });
  });

  it('may not break the named field: an overlay that drops a listed option is served the package\'s field', async () => {
    await boot();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    const { closedStates: _dropped, ...rest } = owner();
    overlay({ ...rest, fields: { ...rest.fields, status: { ...STATUS, options: STATUS.options.slice(0, 2) } } });
    expect(served().fields.status).toEqual(STATUS);
    expect(warn.mock.calls.map((c) => String(c[0])).some((m) => m.includes("drops the listed option 'void'"))).toBe(true);
  });

  it('a value the overlay added for its own version of a restored field is not served', async () => {
    await boot();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    // The overlay drops 'void' and adds 'refunded', and lists 'refunded' as closed.
    const broken = { ...STATUS, options: [...STATUS.options.slice(0, 2), { label: 'Refunded', value: 'refunded' }] };
    overlay({ ...owner(), fields: { ...owner().fields, status: broken }, closedStates: { status: ['paid', 'void', 'refunded'] } });
    expect(served().fields.status).toEqual(STATUS);
    expect(served().closedStates).toEqual({ status: ['paid', 'void'] });
  });

  it('CONTROL: an overlay that only relabels keeps its label and the package\'s list', async () => {
    await boot();
    engine.registry.registerObject(owner() as any, OWNER_PKG);
    overlay({ ...owner(), label: 'Customer invoice' });
    expect(served().label).toBe('Customer invoice');
    expect(served().closedStates).toEqual({ status: ['paid', 'void'] });
  });
});
