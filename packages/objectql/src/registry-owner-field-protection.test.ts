// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D10] What protects an owner's field is the owner's: the registry
 * fold keeps it under an extension that declares the field again, on every
 * object read, and lets an extension add a protection the owner does not
 * declare. The data doors' half is
 * `packages/qa/dogfood/test/extension-keeps-owner-field-protection.dogfood.test.ts`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { ObjectExtensionSchema } from '@objectstack/spec/data';
import { SchemaRegistry } from './registry.js';

const OWNER_PKG = 'com.vendor.hr';
const EXT_PKG = 'com.acme.hr-labels';
const OTHER_PKG = 'com.globex.hr-labels';
const OBJ = 'hr_person';

type FieldBody = Record<string, unknown>;

function registryWith(owner: FieldBody, extensions: Array<{ pkg: string; field: FieldBody; priority?: number }>, order: 'owner-first' | 'extension-first' = 'owner-first') {
  const reg = new SchemaRegistry({ multiTenant: false, searchCompanion: false } as never);
  reg.logLevel = 'silent';
  const own = () => reg.registerObject(ownerBody(owner), OWNER_PKG, undefined, 'own');
  if (order === 'owner-first') own();
  for (const { pkg, field, priority } of extensions) {
    reg.registerObject({ name: OBJ, fields: { value: field } } as never, pkg, undefined, 'extend', priority ?? 200);
  }
  if (order === 'extension-first') own();
  return reg;
}

const ownerBody = (field: FieldBody): never =>
  ({ name: OBJ, label: 'Person', fields: { name: { type: 'text', label: 'Name' }, value: { type: 'text', label: 'Value', ...field } } }) as never;

const served = (owner: FieldBody, field: FieldBody, order?: 'owner-first' | 'extension-first'): FieldBody => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  return (registryWith(owner, [{ pkg: EXT_PKG, field }], order).getObject(OBJ) as any).fields.value;
};

const RELABEL = { type: 'text', label: 'Relabelled' };

afterEach(() => { vi.restoreAllMocks(); });

describe('[ADR-0146 D10] an extension that declares an owner\'s field again keeps what protects it', () => {
  const PROTECTIONS: Array<[key: string, owner: FieldBody]> = [
    ['internal', { internal: true }],
    ['hidden', { hidden: true }],
    ['readonly', { readonly: true }],
    ['readonlyWhen', { readonlyWhen: "record.name == 'done'" }],
    ['readonlyWhen', { readonlyWhen: { dialect: 'cel', source: "record.name == 'done'" } }],
    ['requiredPermissions', { requiredPermissions: ['read_value'] }],
    ['maskingRule', { maskingRule: 'phone' }],
    ['type', { type: 'secret' }],
    ['type', { type: 'password' }],
  ];
  for (const [key, owner] of PROTECTIONS) {
    for (const order of ['owner-first', 'extension-first'] as const) {
      it(`${key} (${JSON.stringify(owner)}), ${order}: kept, and the relabel is served`, () => {
        expect(served(owner, RELABEL, order)).toEqual({ ...RELABEL, ...owner });
      });
    }
  }

  it('a declaration that says the opposite reads as one that says nothing', () => {
    const owner = { internal: true, hidden: true, readonly: true, requiredPermissions: ['read_value'], maskingRule: 'phone' };
    const opposite = { ...RELABEL, internal: false, hidden: false, readonly: false, requiredPermissions: [], maskingRule: null };
    expect(served(owner, opposite)).toEqual({ ...RELABEL, ...owner });
  });

  it('the parsed form of an extension, with the defaults the parse writes, keeps them too', () => {
    const parsed = ObjectExtensionSchema.parse({ extend: OBJ, fields: { value: RELABEL } });
    const field = parsed.fields!.value as FieldBody;
    expect(field).toMatchObject({ hidden: false, readonly: false });
    expect(served({ hidden: true, readonly: true }, field)).toMatchObject({ label: 'Relabelled', hidden: true, readonly: true });
  });

  it('every object read answers it: the served object, the list, the code layer and a body folded from elsewhere', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = registryWith({ internal: true }, [{ pkg: EXT_PKG, field: RELABEL }]);
    const bodies = [
      reg.getObject(OBJ),
      reg.getAllObjects().find((o) => o.name === OBJ),
      reg.getArtifactItem('object', OBJ),
      reg.getStorageObject(OBJ),
      reg.foldObjectExtendersOnto(OBJ, ownerBody({ internal: true })),
      // A stored body from before the owner declared the field.
      reg.foldObjectExtendersOnto(OBJ, { name: OBJ, fields: { name: { type: 'text' } } }),
    ] as any[];
    for (const body of bodies) expect(body.fields.value).toMatchObject({ label: 'Relabelled', internal: true });
  });

  it('two extensions: the last one is served, and it keeps the owner\'s', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = registryWith({ internal: true }, [
      { pkg: OTHER_PKG, field: { type: 'text', label: 'Last' }, priority: 300 },
      { pkg: EXT_PKG, field: RELABEL },
    ]);
    expect((reg.getObject(OBJ) as any).fields.value).toEqual({ type: 'text', label: 'Last', internal: true });
  });
});

describe('[ADR-0146 D10] the owner\'s `readonlyWhen` stands', () => {
  const OWNERS = "record.name == 'done'";

  it('over a condition of the extension\'s own', () => {
    expect(served({ readonlyWhen: OWNERS }, { ...RELABEL, readonlyWhen: 'false' })).toEqual({ ...RELABEL, readonlyWhen: OWNERS });
  });

  it('beside `readonly: true` of the extension\'s own, which is stricter', () => {
    expect(served({ readonlyWhen: OWNERS }, { ...RELABEL, readonly: true })).toEqual({ ...RELABEL, readonly: true, readonlyWhen: OWNERS });
  });
});

describe('[ADR-0146 D10] `requiredPermissions` and `maskingRule` are one gate, and the owner\'s', () => {
  it('capabilities an extension asks for are added to the owner\'s, never in their place', () => {
    expect(served({ requiredPermissions: ['a', 'b'] }, { ...RELABEL, requiredPermissions: ['b', 'c'] }).requiredPermissions).toEqual(['a', 'b', 'c']);
    expect(served({ requiredPermissions: ['a'] }, { ...RELABEL, requiredPermissions: ['a', 'c'] }).requiredPermissions).toEqual(['a', 'c']);
  });

  it('the owner\'s masking rule stands over the extension\'s', () => {
    expect(served({ maskingRule: 'phone' }, { ...RELABEL, maskingRule: 'name' }).maskingRule).toBe('phone');
  });

  it('a masked field takes no capability that would lift the mask', () => {
    expect(served({ maskingRule: 'phone' }, { ...RELABEL, requiredPermissions: ['held'] })).toEqual({ ...RELABEL, maskingRule: 'phone' });
  });

  it('a field that needs a capability takes no mask to serve in its place', () => {
    expect(served({ requiredPermissions: ['a'] }, { ...RELABEL, maskingRule: 'name' })).toEqual({ ...RELABEL, requiredPermissions: ['a'] });
  });
});

describe('[ADR-0146 D10] what an extension still decides', () => {
  it('it may add any protection the owner does not declare', () => {
    const added = { type: 'secret', label: 'Relabelled', internal: true, hidden: true, readonly: true, requiredPermissions: ['a'], maskingRule: 'phone' };
    expect(served({}, added)).toEqual(added);
  });

  it('it may add a read-only condition to a field its owner leaves writable', () => {
    const added = { ...RELABEL, readonlyWhen: "record.name == 'done'" };
    expect(served({}, added)).toEqual(added);
    expect(served({ readonly: false }, added)).toEqual(added);
  });

  it('every other key is served as it declares it, the type of an unprotected field among them', () => {
    const takeover = { type: 'number', label: 'Relabelled', required: true, defaultValue: 3 };
    expect(served({ maxLength: 40, description: 'Owner text' }, takeover)).toEqual(takeover);
  });

  it('a field it adds itself is its own', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = registryWith({}, []);
    const extra = (pkg: string, field: FieldBody, priority: number) =>
      reg.registerObject({ name: OBJ, fields: { extra: field } } as never, pkg, undefined, 'extend', priority);
    extra(EXT_PKG, { type: 'text', label: 'One', readonly: true }, 200);
    extra(OTHER_PKG, { type: 'text', label: 'Two' }, 300);
    expect((reg.getObject(OBJ) as any).fields.extra).toEqual({ type: 'text', label: 'Two' });
  });
});

describe('[ADR-0146 D10] the fold names what it kept', () => {
  const lines = (warn: { mock: { calls: unknown[][] } }) =>
    warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('is declared in `fields` by'));

  it('one line per redeclaration, naming each key kept from the owner', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = registryWith({ type: 'secret', readonly: true, internal: true }, [{ pkg: EXT_PKG, field: { ...RELABEL, readonly: true } }]);
    for (let i = 0; i < 3; i += 1) { reg.invalidateAll(); reg.getObject(OBJ); }
    expect(lines(warn)).toHaveLength(1);
    expect(lines(warn)[0]).toContain('with the owner\'s `internal`, `type` kept');
  });

  it('nothing is named kept where the extension kept it itself, or the owner protects nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    registryWith({ internal: true }, [{ pkg: EXT_PKG, field: { ...RELABEL, internal: true } }]).getObject(OBJ);
    registryWith({}, [{ pkg: EXT_PKG, field: RELABEL }]).getObject(OBJ);
    expect(lines(warn)).toHaveLength(2);
    for (const line of lines(warn)) expect(line).not.toContain(' kept');
  });
});
