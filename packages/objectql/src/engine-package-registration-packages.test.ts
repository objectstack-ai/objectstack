// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `ObjectQL.convertPackageBodyForward` over an app of several packages whose
 * WRAPPER declares no protocol range: the body the marketplace serves, `id`,
 * `name`, `version` and `packages`, with the range on each
 * `packages[i].manifest`.
 *
 * Each package converts under its own range, and the judge that follows is the
 * real one (`resolveArtifactPackageEntries`, as the `manifest` service reads
 * an artifact at rest). A key retired before a package was authored is still
 * refused in that package.
 */

import { describe, it, expect } from 'vitest';
import { resolveArtifactPackageEntries } from '@objectstack/core';
import { ObjectQL } from './engine.js';

type Bag = Record<string, any>;

const COLUMNS_CONVERSION = 'field-related-list-columns-to-parent';
/** A floor no retirement postdates, on any runtime this suite runs on. */
const AUTHORED_TODAY = '>=99.0.0';

/** Two objects, the child with a relationship that still states the retired `relatedListColumns`. */
const pkg = (key: string, protocol?: string, over: Bag = {}): Bag => ({
  manifest: {
    id: `com.acme.${key}`,
    name: key,
    version: '1.0.0',
    type: 'app',
    ...(protocol === undefined ? {} : { engines: { protocol } }),
    objects: [
      { name: `${key}_order`, label: 'Order', fields: { name: { type: 'text', label: 'Name' } } },
      {
        name: `${key}_line`,
        label: 'Order Line',
        fields: {
          name: { type: 'text', label: 'Name' },
          qty: { type: 'number', label: 'Qty' },
          order: { type: 'master_detail', label: 'Order', reference: `${key}_order`, relatedListColumns: ['qty', 'name'] },
        },
      },
    ],
    ...over,
  },
});
const wrapper = (packages: unknown, over: Bag = {}): Bag => ({
  id: 'com.acme.suite', name: 'suite', version: '1.0.0', type: 'app', packages, ...over,
});
const relationship = (entry: Bag): Bag => {
  const line = entry.manifest.objects.find((o: Bag) => o.name.endsWith('_line'));
  return line.fields.order;
};

function engine() {
  const ql = new ObjectQL();
  const warnings: string[] = [];
  (ql as unknown as { logger: { warn: (line: unknown) => void } }).logger.warn = (line: unknown) => { warnings.push(String(line)); };
  return { warnings, convert: (body: unknown) => ql.convertPackageBodyForward(body) as Bag };
}
const judge = (artifact: unknown): { code?: string; status?: number; message: string } | undefined => {
  try {
    resolveArtifactPackageEntries(artifact, { posture: 'at-rest' });
    return undefined;
  } catch (e) {
    return e as { code: string; status: number; message: string };
  }
};
/** The entry parse refuses `packages[index]` for the retired key. */
const expectRetiredKeyRefused = (artifact: unknown, index: number) => {
  const refusal = judge(artifact);
  expect({ code: refusal?.code, status: refusal?.status }).toEqual({ code: 'INVALID_ARTIFACT_PACKAGE_ENTRY', status: 422 });
  expect(refusal!.message).toContain(`packages[${index}]`);
  expect(refusal!.message).toContain('relatedListColumns');
};

describe('an app of several packages whose wrapper declares no range', () => {
  it('converts every package that declares a range, and the at-rest read then accepts the app', () => {
    const { convert, warnings } = engine();
    const body = wrapper([pkg('sales', '^19.0.0-next.2'), pkg('service', '>=17.7.0')]);
    const stored = structuredClone(body);
    expectRetiredKeyRefused(body, 0);

    const converted = convert(body);

    expect(judge(converted)).toBeUndefined();
    for (const entry of converted.packages) expect(relationship(entry)).not.toHaveProperty('relatedListColumns');
    // The wrapper gains no range of its own.
    expect(converted).not.toHaveProperty('engines');
    // Copy-on-write: the stored body is as it was.
    expect(body).toEqual(stored);

    // One line per package and conversion, with that package's id and floor,
    // located from the wrapper.
    const lines = warnings.filter((w) => w.includes(`conversion '${COLUMNS_CONVERSION}'`));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("package 'com.acme.sales'");
    expect(lines[0]).toContain('protocol floor 19.0.0 ');
    expect(lines[0]).toContain('first at packages[0].manifest.');
    expect(lines[1]).toContain("package 'com.acme.service'");
    expect(lines[1]).toContain('protocol floor 17.7.0 ');
    expect(lines[1]).toContain('first at packages[1].manifest.');

    // Converted again, as a package or in the wrapper: nothing to do, nothing said.
    expect(convert(converted)).toBe(converted);
    expect(convert(converted.packages[0].manifest)).toBe(converted.packages[0].manifest);
    convert(structuredClone(stored));
    expect(warnings.filter((w) => w.includes(`conversion '${COLUMNS_CONVERSION}'`))).toHaveLength(2);
  });

  it('a package converts to the same body as the same package registered on its own', () => {
    const entry = pkg('sales', '^19.0.0');
    expect(engine().convert(wrapper([pkg('service', '^19.0.0'), entry])).packages[1].manifest)
      .toEqual(engine().convert(entry.manifest));
  });

  it('a package authored after the retirement is not converted beside one that is, and is still refused', () => {
    const { convert, warnings } = engine();
    const body = wrapper([pkg('sales', '^19.0.0'), pkg('service', AUTHORED_TODAY)]);

    const converted = convert(body);

    expect(relationship(converted.packages[0])).not.toHaveProperty('relatedListColumns');
    expect(converted.packages[1]).toBe(body.packages[1]);
    expectRetiredKeyRefused(converted, 1);
    expect(warnings.some((w) => w.includes("package 'com.acme.service'"))).toBe(false);
  });

  it('a package with no range is not converted beside one that has it, as on its own', () => {
    const { convert } = engine();
    const body = wrapper([pkg('sales', '^19.0.0'), pkg('service')]);

    const converted = convert(body);

    expect(relationship(converted.packages[0])).not.toHaveProperty('relatedListColumns');
    expect(converted.packages[1]).toBe(body.packages[1]);
    expect(convert(body.packages[1].manifest)).toBe(body.packages[1].manifest);
    expectRetiredKeyRefused(converted, 1);
  });

  it('a body built in code, no package of which declares a range, comes back by reference', () => {
    const { convert, warnings } = engine();
    const body = wrapper([pkg('sales'), pkg('service')]);
    expect(convert(body)).toBe(body);
    expect(warnings).toEqual([]);
  });

  it('converts what is read from a package\'s manifest half, which only the definition root reaches', () => {
    const body = wrapper([
      pkg('sales', '>=17.7.0', { objects: [], permissions: ['system.user.read'] }),
    ]);
    const converted = engine().convert(body);
    expect(converted.packages[0].manifest).not.toHaveProperty('permissions');
    expect(judge(converted)).toBeUndefined();
  });

  it('leaves what is not a package entry, and a range that is not a string, to the entry parse', () => {
    const { convert } = engine();
    const misfits = [null, 'x', { ref: 'x' }, { manifest: null }, { manifest: { id: 'a', engines: { protocol: 19 } } }];
    for (const misfit of misfits) {
      const body = wrapper([misfit]);
      expect(convert(body)).toBe(body);
      expect(judge(body)).toMatchObject({ code: 'INVALID_ARTIFACT_PACKAGE_ENTRY', status: 422 });
    }
    const notAList = wrapper('x');
    expect(convert(notAList)).toBe(notAList);
  });
});

describe('a related list whose parent another package of the app defines keeps its columns', () => {
  const COLUMNS = ['qty', 'name'];
  /** `sales` defines the parent; `billing` the child, with the retired key on its relationship. */
  const sales = (protocol: string, order: Bag = {}) => pkg('sales', protocol, {
    objects: [{ name: 'sales_order', label: 'Order', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } }, ...order }],
  });
  const billing = (protocol: string, over: Bag = {}) => pkg('billing', protocol, {
    dependencies: { 'com.acme.sales': '^1.0.0' },
    objects: [
      { name: 'billing_note', label: 'Note', fields: { order: { type: 'lookup', label: 'Order', reference: 'sales_order' } } },
      {
        name: 'billing_invoice', label: 'Invoice',
        fields: {
          name: { type: 'text', label: 'Name' }, qty: { type: 'number', label: 'Qty' },
          order: { type: 'master_detail', label: 'Order', reference: 'sales_order', relatedListColumns: COLUMNS },
        },
      },
    ],
    ...over,
  });
  /** The parent's `relatedLists` as the registry serves it after the real conversion, read and registration. */
  function served(body: Bag): { relatedLists: unknown; warnings: string[]; converted: Bag } {
    const ql = new ObjectQL();
    const warnings: string[] = [];
    (ql as unknown as { logger: { warn: (line: unknown) => void } }).logger.warn = (line: unknown) => { warnings.push(String(line)); };
    const stored = structuredClone(body);
    const converted = ql.convertPackageBodyForward(body) as Bag;
    expect(body).toEqual(stored);
    expect(ql.convertPackageBodyForward(converted)).toBe(converted);
    for (const entry of resolveArtifactPackageEntries(converted, { posture: 'at-rest' })) ql.registerApp(entry.manifest as Bag);
    return { relatedLists: (ql.registry.getObject('sales_order') as Bag).relatedLists, warnings, converted };
  }

  it('under a parent that declares relatedLists, with an entry for the list and without', () => {
    expect(served(wrapper([billing('^19.0.0'), sales('^19.0.0', { relatedLists: ['billing_invoice', 'sys_activity'] })])).relatedLists)
      .toEqual([{ list: 'billing_invoice', columns: COLUMNS }, 'sys_activity']);
    expect(served(wrapper([billing('^19.0.0'), sales('^19.0.0', { relatedLists: [{ list: 'billing_invoice', columns: ['name'] }] })])).relatedLists)
      .toEqual([{ list: 'billing_invoice', columns: ['name'] }]);
    expect(served(wrapper([billing('^19.0.0'), sales('^19.0.0', { relatedLists: ['billing_note', 'sys_activity'] })])).relatedLists)
      .toEqual(['billing_note', { list: 'billing_invoice', columns: COLUMNS }, 'sys_activity']);
  });

  it('under a parent that declares none, in the place the page drew the list; the same with one range on the wrapper', () => {
    const expected = ['billing_note', { list: 'billing_invoice', columns: COLUMNS }, '*'];
    const each = served(wrapper([billing('^19.0.0'), sales('>=17.7.0')]));
    expect(each.relatedLists).toEqual(expected);
    // Each package reports what was written in it, once.
    const lines = each.warnings.filter((w) => w.includes(`conversion '${COLUMNS_CONVERSION}'`));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("package 'com.acme.billing' registered with declared protocol floor 19.0.0 ");
    expect(lines[0]).toContain('converted 1 site(s) forward (first at packages[0].manifest.objectExtensions[0].place)');
    expect(lines[1]).toContain("package 'com.acme.sales' registered with declared protocol floor 17.7.0 ");
    expect(lines[1]).toContain('converted 1 site(s) forward (first at packages[1].manifest.objects[0].relatedLists)');
    expect(served(wrapper([billing('^19.0.0'), sales('^19.0.0')], { engines: { protocol: '^19.0.0' } })).relatedLists).toEqual(expected);
  });

  it('a parent package authored after the retirement is not rewritten: what it declares takes the columns, and none stays none', () => {
    const declared = wrapper([sales(AUTHORED_TODAY, { relatedLists: ['*'] }), billing('^19.0.0')]);
    const withList = served(declared);
    expect(withList.converted.packages[0]).toBe(declared.packages[0]);
    expect(withList.relatedLists).toEqual([{ list: 'billing_invoice', columns: COLUMNS }, '*']);

    const undeclared = wrapper([sales(AUTHORED_TODAY), billing('^19.0.0')]);
    const without = served(undeclared);
    expect(without.converted.packages[0]).toBe(undeclared.packages[0]);
    expect(without.relatedLists).toBeUndefined();
    // The columns wait on the placement for the parent to declare its lists.
    expect(without.converted.packages[1].manifest.objectExtensions).toEqual([{ extend: 'sales_order', place: [{ list: 'billing_invoice', columns: COLUMNS }] }]);
  });

  describe('a table that a group of the parent places with no tab', () => {
    const GROUPS = { relatedLists: ['billing_note'], fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'billing_invoice' }] };
    const ofBilling = (warnings: string[]) => warnings.filter((w) => w.includes("package 'com.acme.billing'") && w.includes(COLUMNS_CONVERSION));

    it('keeps the columns on the group where the parent package converts too, by either door', () => {
      for (const over of [{}, { engines: { protocol: '^19.0.0' } }]) {
        const { converted, relatedLists } = served(wrapper([billing('^19.0.0'), sales('^19.0.0', GROUPS)], over));
        expect(relatedLists).toEqual(['billing_note']);
        expect(converted.packages[1].manifest.objects[0].fieldGroups).toEqual([{ ...GROUPS.fieldGroups[0], tableColumns: COLUMNS }]);
      }
    });

    it('under a parent package that is not rewritten, the child package is told what was removed and what to write', () => {
      const body = wrapper([billing('^19.0.0'), sales(AUTHORED_TODAY, GROUPS)]);
      const { converted, warnings } = served(body);
      expect(converted.packages[1]).toBe(body.packages[1]);
      expect(relationship({ manifest: { objects: [{ name: 'x_line', fields: converted.packages[0].manifest.objects[1].fields }] } })).not.toHaveProperty('relatedListColumns');
      const lines = ofBilling(warnings);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('packages[0].manifest.objects[1].fields.order.relatedListColumns');
      expect(lines[0]).toContain(JSON.stringify(COLUMNS));
      expect(lines[0]).toContain("tableColumns on the field group 'lines' of 'sales_order'");
    });
  });

  it('reads the packages as the earlier conversions leave them, by either door', () => {
    const child = (name: string, fk: Bag = {}) => ({
      name, label: name, fields: { name: { type: 'text', label: 'Name' }, order: { type: 'master_detail', label: 'Order', reference: 'sales_order', ...fk } },
    });
    const parent = { name: 'sales_order', label: 'Order', fields: { name: { type: 'text', label: 'Name' } } };
    for (const [own, over] of [['^19.0.0', {}], [undefined, { engines: { protocol: '^19.0.0' } }]] as const) {
      // 'primary' becomes a field group of the parent, and the page draws a list a group places first.
      const primary = pkg('sales', own, { objects: [parent, child('sales_note'), child('sales_line', { relatedList: 'primary' })] });
      const { relatedLists, converted } = served(wrapper([{ manifest: { ...billing('^19.0.0').manifest, ...(own ? {} : { engines: undefined }) } }, primary], over));
      expect(converted.packages[1].manifest.objects[0].fieldGroups).toMatchObject([{ relatedList: 'sales_line.order' }]);
      expect(relatedLists).toEqual(['sales_line', 'sales_note', 'billing_note', { list: 'billing_invoice', columns: COLUMNS }, '*']);
    }
  });

  it('a column a 17.0 body states as an object is folded to its name before it moves', () => {
    const old = billing('>=17.0.0');
    old.manifest.objects[1].fields.order.relatedListColumns = [{ field: 'qty' }, 'name'];
    expect(served(wrapper([old, sales('>=17.0.0')])).relatedLists).toEqual(['billing_note', { list: 'billing_invoice', columns: COLUMNS }, '*']);
  });

  it('a child package authored after the retirement is still refused beside an older parent', () => {
    const body = wrapper([sales('^19.0.0'), billing(AUTHORED_TODAY)]);
    const converted = engine().convert(body);
    expect(converted.packages[1]).toBe(body.packages[1]);
    expectRetiredKeyRefused(converted, 1);
  });

  it('a parent no package of the app defines: the columns are deleted, as for the package on its own', () => {
    const converted = engine().convert(wrapper([billing('^19.0.0'), pkg('service', '^19.0.0')]));
    expect(converted.packages[0].manifest).toEqual(engine().convert(billing('^19.0.0').manifest));
    expect(converted.packages[0].manifest).not.toHaveProperty('objectExtensions');
  });
});

describe('CONTROL: a wrapper that declares a range decides for every package in it', () => {
  it('a package with no range converts under the wrapper\'s', () => {
    const converted = engine().convert(wrapper([pkg('sales')], { engines: { protocol: '^19.0.0' } }));
    expect(relationship(converted.packages[0])).not.toHaveProperty('relatedListColumns');
    expect(judge(converted)).toBeUndefined();
  });

  it('and a wrapper authored after the retirement converts none', () => {
    const body = wrapper([pkg('sales', '^19.0.0')], { engines: { protocol: AUTHORED_TODAY } });
    expect(engine().convert(body)).toBe(body);
  });
});
