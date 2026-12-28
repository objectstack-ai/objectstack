// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35901] The registry fold applies each object extension's `place` once,
 * after every contributor's fields are merged: a field it adds lands after
 * the member it names, a group it adds after the group it names, a child list
 * of its package after the tab it names. Two packages at one anchor order by
 * priority, then package name, whatever order they registered in. Uninstalling
 * or disabling the package takes its items off and leaves the owner's order
 * as it was. Where the extended object declares no tab list (no field groups),
 * its automatic arrangement stays and the placement is named once in the log
 * (Sales ruling 7073014077: arm (a)). An item that is not the extension's own
 * is skipped, named.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { SchemaRegistry } from './registry.js';
import { ObjectQL } from './engine.js';
import { PLACEMENT_ARRANGES_DECLARED_ONLY, applyExtensionPlacements } from './registry-extension-placement.js';
import { ObjectExtensionSchema } from '@objectstack/spec/data';

const OWNER_PKG = 'com.vendor.crm';
const EXT_PKG = 'com.acme.contracts';
const OBJ = 'crm_account';

/** The vendor's account: one group whose members come from each field's own `group`. */
function vendorAccount(extra: Record<string, unknown> = {}): any {
  return {
    name: OBJ,
    label: 'Account',
    fields: {
      name: { name: 'name', type: 'text', label: 'Name', group: 'basic' },
      industry: { name: 'industry', type: 'text', label: 'Industry', group: 'basic' },
      phone: { name: 'phone', type: 'text', label: 'Phone', group: 'basic' },
      notes: { name: 'notes', type: 'textarea', label: 'Notes', group: 'more' },
    },
    fieldGroups: [{ key: 'basic', label: 'Basic' }, { key: 'more', label: 'More' }],
    relatedLists: ['crm_contact', 'crm_opportunity'],
    ...extra,
  };
}

const child = (name: string, label: string) => ({
  name,
  label,
  fields: { account_id: { name: 'account_id', type: 'lookup', label: 'Account', reference: OBJ } },
});

function registry(): SchemaRegistry {
  const reg = new SchemaRegistry({ multiTenant: false, searchCompanion: false } as never);
  reg.logLevel = 'silent';
  return reg;
}

function withVendor(account: any = vendorAccount(), reg = registry()): SchemaRegistry {
  reg.registerObject(account, OWNER_PKG, undefined, 'own');
  reg.registerObject(child('crm_contact', 'Contact') as any, OWNER_PKG, undefined, 'own');
  reg.registerObject(child('crm_opportunity', 'Opportunity') as any, OWNER_PKG, undefined, 'own');
  return reg;
}

const TAX_ID = { name: 'tax_id', type: 'text', label: 'Tax ID' };

function extend(reg: SchemaRegistry, place: unknown[], options: { pkg?: string; priority?: number; fields?: Record<string, unknown> } = {}): void {
  reg.registerObject(
    { name: OBJ, fields: options.fields ?? { tax_id: TAX_ID }, place } as any,
    options.pkg ?? EXT_PKG,
    undefined,
    'extend',
    options.priority ?? 200,
  );
}

const served = (reg: SchemaRegistry): any => reg.getObject(OBJ);
const groupFields = (body: any, key: string): unknown => body.fieldGroups.find((g: any) => g.key === key)?.fields;

afterEach(() => vi.restoreAllMocks());

describe('#35901 — a field the extension adds lands where it says', () => {
  it('tax_id after industry: in the group, between industry and phone, its group set', () => {
    const reg = withVendor();
    extend(reg, [{ field: 'tax_id', group: 'basic', after: 'industry' }]);
    const body = served(reg);
    expect(groupFields(body, 'basic')).toEqual(['name', 'industry', 'tax_id', 'phone']);
    expect(body.fields.tax_id.group).toBe('basic');
    // The other group, and the order of the object's fields, are untouched.
    expect(groupFields(body, 'more')).toBeUndefined();
    const authored = new Set(['name', 'industry', 'phone', 'notes', 'tax_id']);
    expect(Object.keys(body.fields).filter((f) => authored.has(f))).toEqual(['name', 'industry', 'phone', 'notes', 'tax_id']);
  });

  it('before an anchor, and with no anchor at the end of the group', () => {
    const reg = withVendor();
    extend(reg, [{ field: 'tax_id', group: 'basic', before: 'name' }]);
    expect(groupFields(served(reg), 'basic')).toEqual(['tax_id', 'name', 'industry', 'phone']);

    const end = withVendor();
    extend(end, [{ field: 'tax_id', group: 'more' }]);
    expect(groupFields(served(end), 'more')).toEqual(['notes', 'tax_id']);
  });

  it('a group that lists its members keeps its list and takes the field in it', () => {
    const account = vendorAccount({ fieldGroups: [{ key: 'basic', label: 'Basic', fields: ['phone', 'name', 'industry'] }, { key: 'more', label: 'More' }] });
    const reg = withVendor(account);
    extend(reg, [{ field: 'tax_id', group: 'basic', after: 'name' }]);
    expect(groupFields(served(reg), 'basic')).toEqual(['phone', 'name', 'tax_id', 'industry']);
  });

  it('an anchor the object no longer has puts the field last in the group, named once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const account = vendorAccount();
    delete account.fields.industry;
    const reg = withVendor(account);
    extend(reg, [{ field: 'tax_id', group: 'basic', after: 'industry' }]);
    expect(groupFields(served(reg), 'basic')).toEqual(['name', 'phone', 'tax_id']);
    served(reg);
    reg.foldObjectExtendersOnto(OBJ, account);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("after 'industry'"));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`from package "${EXT_PKG}"`);
    expect(lines[0]).toContain('placed last in the group');
  });
});

describe('#35901 — a group the extension adds lands where it says', () => {
  it('after basic, holding the fields it lists; a field placed into it joins it', () => {
    const reg = withVendor();
    extend(
      reg,
      [
        { group: { key: 'tax', label: 'Tax', fields: ['tax_region'] }, after: 'basic' },
        { field: 'tax_id', group: 'tax', before: 'tax_region' },
      ],
      { fields: { tax_id: TAX_ID, tax_region: { name: 'tax_region', type: 'text', label: 'Tax region' } } },
    );
    const body = served(reg);
    expect(body.fieldGroups.map((g: any) => g.key)).toEqual(['basic', 'tax', 'more']);
    expect(groupFields(body, 'tax')).toEqual(['tax_id', 'tax_region']);
  });
});

describe('#35901 — a child list of the extension\'s package lands among the tabs', () => {
  const contract = () => child('acme_contract', 'Contract');

  it('relatedLists [contact, opportunity] + contract after opportunity', () => {
    const reg = withVendor();
    reg.registerObject(contract() as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract', after: 'crm_opportunity' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'crm_opportunity', 'acme_contract']);
  });

  it('before a tab, with its own title and columns as the object form', () => {
    const reg = withVendor();
    reg.registerObject(contract() as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract.account_id', before: 'crm_opportunity', label: 'Contracts', columns: ['name'] }]);
    expect(served(reg).relatedLists).toEqual([
      'crm_contact',
      { list: 'acme_contract.account_id', label: 'Contracts', columns: ['name'] },
      'crm_opportunity',
    ]);
  });

  it('with no anchor, at the end of the tabs, before a trailing approvals / stream tab', () => {
    const reg = withVendor(vendorAccount({ relatedLists: ['crm_contact', 'sys_approval_request', 'sys_activity'] }));
    extend(reg, [{ list: 'acme_contract' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'acme_contract', 'sys_approval_request', 'sys_activity']);
  });

  it('[#41411] with no anchor, where the owner\'s list holds \'*\': right before it, first among the remaining lists', () => {
    const reg = withVendor(vendorAccount({ relatedLists: ['crm_contact', '*', 'sys_activity'] }));
    extend(reg, [{ list: 'acme_contract' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'acme_contract', '*', 'sys_activity']);
  });

  it('[#41411] an anchor the list lacks lands at \'*\' too; control: without \'*\' it is the end', () => {
    const star = withVendor(vendorAccount({ relatedLists: ['*', 'crm_contact'] }));
    extend(star, [{ list: 'acme_contract', after: 'crm_missing' }]);
    expect(served(star).relatedLists).toEqual(['acme_contract', '*', 'crm_contact']);
    const plain = withVendor(vendorAccount({ relatedLists: ['crm_contact'] }));
    extend(plain, [{ list: 'acme_contract', after: 'crm_missing' }]);
    expect(served(plain).relatedLists).toEqual(['crm_contact', 'acme_contract']);
  });

  it('the owner already naming the list keeps the owner\'s position', () => {
    const reg = withVendor(vendorAccount({ relatedLists: ['acme_contract', 'crm_contact', 'crm_opportunity'] }));
    extend(reg, [{ list: 'acme_contract', after: 'crm_opportunity' }]);
    expect(served(reg).relatedLists).toEqual(['acme_contract', 'crm_contact', 'crm_opportunity']);
  });
});

describe('#41412 — where the owner names the list, its entry wins and a key it leaves out comes from the placement', () => {
  // Two packages: A (the vendor) owns the account, B (EXT_PKG) owns acme_contract and places it.
  const PLACEMENT = { list: 'acme_contract', after: 'crm_opportunity', label: 'Contracts', columns: ['account_id', 'name'] };
  const withContract = (relatedLists: unknown[]) => {
    const reg = withVendor(vendorAccount({ relatedLists }));
    reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
    extend(reg, [PLACEMENT]);
    return served(reg).relatedLists;
  };

  it('A names the list bare: its position, B\'s label and columns', () => {
    expect(withContract(['acme_contract', 'crm_contact'])).toEqual([
      { list: 'acme_contract', label: 'Contracts', columns: ['account_id', 'name'] },
      'crm_contact',
    ]);
  });

  it('A writes its own columns: A\'s columns win, the label it leaves out is B\'s', () => {
    expect(withContract([{ list: 'acme_contract', columns: ['name'] }, 'crm_contact'])).toEqual([
      { list: 'acme_contract', columns: ['name'], label: 'Contracts' },
      'crm_contact',
    ]);
  });

  it('A writes both: the entry is A\'s alone', () => {
    const own = { list: 'acme_contract', label: 'Agreements', columns: ['name'] };
    expect(withContract([own, 'crm_contact'])).toEqual([own, 'crm_contact']);
  });

  it('A names the list as { list } by the same name: that entry is filled too', () => {
    expect(withContract([{ list: 'acme_contract' }, 'crm_contact'])).toEqual([
      { list: 'acme_contract', label: 'Contracts', columns: ['account_id', 'name'] },
      'crm_contact',
    ]);
  });

  it('[#46178] a placement\'s recordLink fills an entry that writes none, and the entry\'s own wins', () => {
    const link = { recordId: 'owner_id' };
    const withLink = (relatedLists: unknown[]) => {
      const reg = withVendor(vendorAccount({ relatedLists }));
      reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
      extend(reg, [{ list: 'acme_contract', after: 'crm_contact', recordLink: link }]);
      return served(reg).relatedLists;
    };
    expect(withLink(['acme_contract', 'crm_contact'])).toEqual([{ list: 'acme_contract', recordLink: link }, 'crm_contact']);
    const own = { list: 'acme_contract', recordLink: { recordId: 'other_id' } };
    expect(withLink([own, 'crm_contact'])).toEqual([own, 'crm_contact']);
    // Not named by the owner: the placed entry carries it.
    expect(withLink(['crm_contact'])).toEqual(['crm_contact', { list: 'acme_contract', recordLink: link }]);
  });

  it('a placement with no label / columns leaves A\'s entry as written (control)', () => {
    const reg = withVendor(vendorAccount({ relatedLists: ['acme_contract', 'crm_contact'] }));
    reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract', after: 'crm_contact' }]);
    expect(served(reg).relatedLists).toEqual(['acme_contract', 'crm_contact']);
  });

  it('a body that already carries the filled entry folds to itself', () => {
    const reg = withVendor(vendorAccount({ relatedLists: ['acme_contract', 'crm_contact'] }));
    reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
    extend(reg, [PLACEMENT]);
    const body = served(reg);
    expect((reg.foldObjectExtendersOnto(OBJ, structuredClone(body)) as any).relatedLists).toEqual(body.relatedLists);
  });
});

describe('#41412 — an entry that only covers the placed list keeps its own display, named', () => {
  // Fill only on the same name: a covering entry draws other lists too (the bare
  // child) or is only part of the placed one (a relationship of the child).
  const coverNote = (list: string, covering: string): string =>
    `[Registry] An extension of object "${OBJ}" from package "${EXT_PKG}" places list '${list}' (place[0]), ` +
    `which keeps the position "${OBJ}" gives it: its \`relatedLists\` names it as ${covering}, so this entry's ` +
    '`label` / `columns` are not applied.';
  const lines = (warn: { mock: { calls: unknown[][] } }): string[] => warn.mock.calls.map((c) => String(c[0]));
  const twoLookups = {
    name: 'acme_contract',
    label: 'Contract',
    fields: {
      a: { name: 'a', type: 'lookup', label: 'Account A', reference: OBJ },
      b: { name: 'b', type: 'lookup', label: 'Account B', reference: OBJ },
    },
  };

  it('A writes the bare child, B places child.field: A\'s bare entry is untouched, the note names it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor(vendorAccount({ relatedLists: ['acme_contract', 'crm_contact'] }));
    reg.registerObject(twoLookups as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract.a', label: 'Contracts (A)', columns: ['a'] }]);
    expect(served(reg).relatedLists).toEqual(['acme_contract', 'crm_contact']);
    expect(lines(warn)).toContain(coverNote('acme_contract.a', "'acme_contract'"));
  });

  it('A writes two relationships of the child, B places the bare child: neither entry is filled, both named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const own = [{ list: 'acme_contract.a', columns: ['a'] }, 'acme_contract.b', 'crm_contact'];
    const reg = withVendor(vendorAccount({ relatedLists: own }));
    reg.registerObject(twoLookups as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract', label: 'Contracts', columns: ['b'] }]);
    expect(served(reg).relatedLists).toEqual(own);
    expect(lines(warn)).toContain(coverNote('acme_contract', "'acme_contract.a', 'acme_contract.b'"));
  });

  it('[#46178] a covering entry\'s recordLink is not taken from the placement, and the note names it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor(vendorAccount({ relatedLists: ['acme_contract', 'crm_contact'] }));
    reg.registerObject(twoLookups as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract.a', recordLink: { recordId: 'b' } }]);
    expect(served(reg).relatedLists).toEqual(['acme_contract', 'crm_contact']);
    expect(lines(warn)).toContain(coverNote('acme_contract.a', "'acme_contract'").replace('`label` / `columns`', '`label` / `columns` / `recordLink`'));
  });

  it('a covering entry and a placement with no label / columns: untouched and not named (control)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor(vendorAccount({ relatedLists: ['acme_contract', 'crm_contact'] }));
    reg.registerObject(twoLookups as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract.a', after: 'crm_contact' }]);
    expect(served(reg).relatedLists).toEqual(['acme_contract', 'crm_contact']);
    expect(lines(warn).some((l) => l.includes("places list 'acme_contract.a'"))).toBe(false);
  });
});

describe('#35901 — several packages at one anchor order by priority, then package name', () => {
  const A = 'com.alpha.ext';
  const B = 'com.beta.ext';
  const place = (reg: SchemaRegistry, pkg: string, list: string, priority: number) => {
    reg.registerObject(child(list, list) as any, pkg, undefined, 'own');
    extend(reg, [{ list, after: 'crm_contact' }], { pkg, priority, fields: {} });
  };

  it.each([
    ['alpha first', [A, B]],
    ['beta first', [B, A]],
  ])('equal priority: package name decides (%s)', (_label, order) => {
    const reg = withVendor();
    for (const pkg of order) place(reg, pkg, pkg === A ? 'alpha_list' : 'beta_list', 200);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'alpha_list', 'beta_list', 'crm_opportunity']);
  });

  it('lower priority first, whatever the names', () => {
    const reg = withVendor();
    place(reg, A, 'alpha_list', 300);
    place(reg, B, 'beta_list', 210);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'beta_list', 'alpha_list', 'crm_opportunity']);
  });
});

describe('#35901 — uninstalling or disabling the package leaves the owner\'s order as it was', () => {
  const placeAll = (reg: SchemaRegistry) => {
    reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
    extend(reg, [
      { field: 'tax_id', group: 'basic', after: 'industry' },
      { group: { key: 'tax', label: 'Tax' }, after: 'basic' },
      { list: 'acme_contract', after: 'crm_contact' },
    ]);
  };

  it('uninstall: the items go, the owner\'s groups and tabs are as before', () => {
    const before = withVendor();
    const ownerOnly = served(before);
    const reg = withVendor();
    placeAll(reg);
    expect(served(reg).relatedLists).toContain('acme_contract');
    reg.unregisterObjectsByPackage(EXT_PKG);
    const after = served(reg);
    expect(after.relatedLists).toEqual(ownerOnly.relatedLists);
    expect(after.fieldGroups).toEqual(ownerOnly.fieldGroups);
    expect(after.fields.tax_id).toBeUndefined();
  });

  it('disable: the served object carries none of the placements', () => {
    const reg = withVendor();
    reg.installPackage({ id: EXT_PKG, name: EXT_PKG, version: '1.0.0', type: 'app', namespace: 'acme' } as never, 'code');
    placeAll(reg);
    reg.disablePackage(EXT_PKG);
    const body = served(reg);
    expect(body.relatedLists).toEqual(['crm_contact', 'crm_opportunity']);
    expect(body.fieldGroups.map((g: any) => g.key)).toEqual(['basic', 'more']);
    expect(groupFields(body, 'basic')).toBeUndefined();
  });

  it('a body that already carries the placements folds to itself', () => {
    const reg = withVendor();
    placeAll(reg);
    const body = served(reg);
    const refolded = reg.foldObjectExtendersOnto(OBJ, structuredClone(body)) as any;
    expect(refolded.relatedLists).toEqual(body.relatedLists);
    expect(refolded.fieldGroups).toEqual(body.fieldGroups);
  });
});

describe('#35901 — arm (a): where the object declares no arrangement, it stays, and the log says so', () => {
  it('pins the ruled arm', () => {
    expect(PLACEMENT_ARRANGES_DECLARED_ONLY).toBe(true);
  });

  it('[#41412] no relatedLists: no tab list is made, label / columns not applied, the note names the parent\'s [\'*\'] as the remedy', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const account = vendorAccount();
    delete account.relatedLists;
    const reg = withVendor(account);
    reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
    extend(reg, [{ list: 'acme_contract', after: 'crm_opportunity', label: 'Contracts', columns: ['account_id'] }]);
    expect(served(reg).relatedLists).toBeUndefined();
    const line = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("places list 'acme_contract'"));
    expect(line).toBe(
      `[Registry] An extension of object "${OBJ}" from package "${EXT_PKG}" places list 'acme_contract' (place[0]), ` +
      `which is not applied: "${OBJ}" declares no \`relatedLists\`, so its tabs keep the automatic order and the list ` +
      'shows there, and this entry\'s `label` / `columns` are not applied either. It applies, with them, once ' +
      `"${OBJ}" declares \`relatedLists\`: \`['*']\` keeps every other list in the automatic order and places this ` +
      'one first among them.',
    );
    expect(line).not.toContain('relatedListTitle');
  });

  it('no fieldGroups: no group is made, the field keeps its place among the fields, both named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const account = vendorAccount();
    delete account.fieldGroups;
    const reg = withVendor(account);
    extend(reg, [{ field: 'tax_id', group: 'basic', after: 'industry' }, { group: { key: 'tax', label: 'Tax' } }]);
    const body = served(reg);
    expect(body.fieldGroups).toBeUndefined();
    expect(body.fields.tax_id).toEqual(TAX_ID);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('declares no `fieldGroups`'));
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.includes('`tax_id`'))).toContain("after 'industry'");
  });
});

describe('#35901 — an extension places only its own items', () => {
  it('a list whose object another package owns is not placed, named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor(vendorAccount({ relatedLists: ['crm_contact'] }));
    extend(reg, [{ list: 'crm_opportunity', after: 'crm_contact' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(`package "${OWNER_PKG}"'s, not a child object this package defines`);
  });

  it('a group placing a list whose object another package owns is not added, named; the owner\'s tab stays', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ group: { key: 'deals', label: 'Deals', relatedList: 'crm_opportunity' }, after: 'basic' }]);
    const body = served(reg);
    expect(body.fieldGroups).toEqual(vendorAccount().fieldGroups);
    expect(body.relatedLists).toEqual(['crm_contact', 'crm_opportunity']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
      `adds field group 'deals' (place[0]) placing list 'crm_opportunity', whose object 'crm_opportunity' is package "${OWNER_PKG}"'s`,
    );
  });

  it('a group placing its own package\'s list, or a list not registered (yet), is added (control)', () => {
    const reg = withVendor();
    reg.registerObject(child('acme_contract', 'Contract') as any, EXT_PKG, undefined, 'own');
    extend(reg, [
      { group: { key: 'contracts', label: 'Contracts', relatedList: 'acme_contract' }, after: 'basic' },
      { group: { key: 'later', label: 'Later', relatedList: 'acme_later' }, after: 'contracts' },
    ]);
    expect(served(reg).fieldGroups.map((g: any) => g.key)).toEqual(['basic', 'contracts', 'later', 'more']);
  });

  it('a group listing a field the extension does not add takes only its own, named; the owner\'s field stays', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ group: { key: 'tax', label: 'Tax', fields: ['tax_id', 'industry'] }, after: 'basic' }]);
    const body = served(reg);
    expect(groupFields(body, 'tax')).toEqual(['tax_id']);
    expect(body.fields.industry.group).toBe('basic');
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
      "adds field group 'tax' (place[0]) listing `industry`, which this extension does not add",
    );
  });

  it('a child not registered (yet) is no verdict: the list is placed', () => {
    const reg = withVendor();
    extend(reg, [{ list: 'acme_later', after: 'crm_contact' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'acme_later', 'crm_opportunity']);
  });

  it('a group key the object declares is not added again, and a foreign field is not moved', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ group: { key: 'basic', label: 'Mine' } }, { field: 'industry', group: 'more' }]);
    const body = served(reg);
    expect(body.fieldGroups).toEqual(vendorAccount().fieldGroups);
    expect(body.fields.industry.group).toBe('basic');
    const text = warn.mock.calls.map((c) => String(c[0])).join('\n');
    expect(text).toContain("which is a group \"crm_account\" declares itself");
    expect(text).toContain('`industry` (place[1]), which is not a field this extension adds');
  });
});

describe('#35901 — a field is owned by where it comes from, not by its presence in a body (L2 S2)', () => {
  it('an owner field the extension redeclares for its display is not moved by its placement, named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ field: 'industry', group: 'basic', after: 'phone' }], {
      fields: { tax_id: TAX_ID, industry: { name: 'industry', type: 'text', label: 'Sector', group: 'basic' } },
    });
    const body = served(reg);
    expect(groupFields(body, 'basic')).toBeUndefined();
    expect(body.fieldGroups).toEqual(vendorAccount().fieldGroups);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain(
      '`industry` (place[0]), which is not a field this extension adds',
    );
  });

  it('a field two extensions declare is the one folded first\'s: the later one cannot place it', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const region = { name: 'region', type: 'text', label: 'Region' };
    const reg = withVendor();
    extend(reg, [], { pkg: 'com.acme.first', priority: 100, fields: { region } });
    extend(reg, [{ field: 'region', group: 'basic', after: 'name' }], { pkg: 'com.acme.second', priority: 200, fields: { region } });
    expect(groupFields(served(reg), 'basic')).toBeUndefined();
    expect(served(reg).fields.region.group).toBeUndefined();
  });

  it('a placed group\'s fields keep only the extension\'s own, a redeclared owner field left out', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ group: { key: 'tax', label: 'Tax', fields: ['tax_id', 'industry'] }, after: 'basic' }], {
      fields: { tax_id: TAX_ID, industry: { name: 'industry', type: 'text', label: 'Sector', group: 'basic' } },
    });
    expect(groupFields(served(reg), 'tax')).toEqual(['tax_id']);
  });
});

describe('#35901 — an anchor another placement brings is found whatever the order (L2 S3)', () => {
  it('a list anchored on a list the same extension places after it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ list: 'acme_a', after: 'acme_b' }, { list: 'acme_b', after: 'crm_contact' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'acme_b', 'acme_a', 'crm_opportunity']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a lower-priority package anchored on a higher-priority package\'s group', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ group: { key: 'audit', label: 'Audit' }, after: 'tax' }], { pkg: 'com.acme.audit', priority: 100, fields: {} });
    extend(reg, [{ group: { key: 'tax', label: 'Tax' }, after: 'basic' }], { pkg: 'com.acme.tax', priority: 200, fields: {} });
    expect(served(reg).fieldGroups.map((g: any) => g.key)).toEqual(['basic', 'tax', 'audit', 'more']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a field anchored on a field the same extension places later in the entry list', () => {
    const reg = withVendor();
    extend(
      reg,
      [{ field: 'tax_region', group: 'basic', after: 'tax_id' }, { field: 'tax_id', group: 'basic', after: 'industry' }],
      { fields: { tax_id: TAX_ID, tax_region: { name: 'tax_region', type: 'text', label: 'Tax region' } } },
    );
    expect(groupFields(served(reg), 'basic')).toEqual(['name', 'industry', 'tax_id', 'tax_region', 'phone']);
  });

  it('an anchor nobody brings still goes to the end and is named (control)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    extend(reg, [{ list: 'acme_a', after: 'acme_nowhere' }]);
    expect(served(reg).relatedLists).toEqual(['crm_contact', 'crm_opportunity', 'acme_a']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain("places list 'acme_a' after 'acme_nowhere'");
  });
});

describe('#35901 — the stored object_extension door (parse only) is held by the merge too (L2 S1)', () => {
  it('a parsed extension whose group places the owner\'s list is not added, named', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const reg = withVendor();
    const parsed = ObjectExtensionSchema.parse({
      extend: OBJ,
      place: [{ group: { key: 'deals', label: 'Deals', relatedList: 'crm_opportunity' }, after: 'basic' }],
    });
    reg.registerObjectExtension(parsed as never, EXT_PKG);
    const body = served(reg);
    expect(body.fieldGroups).toEqual(vendorAccount().fieldGroups);
    expect(body.relatedLists).toEqual(['crm_contact', 'crm_opportunity']);
    expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain("placing list 'crm_opportunity'");
  });
});

describe('#35901 — the manifest loop carries place onto the extension def', () => {
  it('a package\'s objectExtensions entry places its field through ObjectQL.registerApp', () => {
    const ql = new ObjectQL();
    (ql.registry as SchemaRegistry).logLevel = 'silent';
    ql.registerApp({ id: OWNER_PKG, name: 'CRM', version: '1.0.0', objects: [vendorAccount()] });
    ql.registerApp({
      id: EXT_PKG,
      name: 'Contracts',
      version: '1.0.0',
      objectExtensions: [{ extend: OBJ, fields: { tax_id: TAX_ID }, place: [{ field: 'tax_id', group: 'basic', after: 'industry' }] }],
    });
    expect(groupFields(ql.registry.getObject(OBJ), 'basic')).toEqual(['name', 'industry', 'tax_id', 'phone']);
    expect((ql.registry as SchemaRegistry).getObjectExtensionsOf(EXT_PKG)[0].place).toEqual([
      { field: 'tax_id', group: 'basic', after: 'industry' },
    ]);
  });
});

describe('#35901 — applyExtensionPlacements is pure and returns the object by reference when nothing applies', () => {
  it('no placements: same reference, no notes', () => {
    const object = vendorAccount();
    const out = applyExtensionPlacements(object, [], { objectName: OBJ, ownerGroupKeys: new Set(), childPackageOf: () => undefined, lookupPackageOf: () => undefined });
    expect(out.object).toBe(object);
    expect(out.notes).toEqual([]);
  });
});
