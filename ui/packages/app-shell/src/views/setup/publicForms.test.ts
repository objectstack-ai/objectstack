// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import {
  PublicFormSwitchRefusal,
  baseShipsFormOff,
  isAddressTakenRefusal,
  markShippedOff,
  overrideHoldsOnlySwitch,
  publicAddressHolderOf,
  publicFormRowOf,
  publicFormRowsOf,
  switchPublicForm,
} from './publicForms';

/**
 * objectstack#36444 — Setup → Public forms: which forms are listed and on, and
 * where a switch is saved (a writable package, or an installed app's
 * customization package, ADR-0146).
 */

const sharing = (enabled: boolean, extra: Record<string, unknown> = {}) => ({
  enabled,
  allowAnonymous: true,
  publicLink: 'contact-us',
  ...extra,
});

/** A served `form` item (ADR-0159): its body at the top level. */
const formItem = (overrides: Record<string, unknown> = {}, enabled = true) => ({
  name: 'web_to_lead',
  object: 'crm_lead',
  label: 'Contact us',
  _packageId: 'crm',
  title: 'Contact us',
  sharing: sharing(enabled),
  sections: [],
  ...overrides,
});
/** The same form as the effective read projects an app's old view shape (ADR-0159 D5). */
const projectedItem = (overrides: Record<string, unknown> = {}, enabled = true) =>
  formItem({ data: { provider: 'object', object: 'crm_lead' }, _formDefinedIn: 'view', ...overrides }, enabled);

describe('publicFormRowOf', () => {
  it('lists a form open to anonymous intake as on', () => {
    expect(publicFormRowOf(formItem())).toEqual({
      name: 'web_to_lead',
      title: 'Contact us',
      object: 'crm_lead',
      slug: 'contact-us',
      on: true,
      packageId: 'crm',
    });
  });

  it('keeps a switched-off form listed, as off', () => {
    expect(publicFormRowOf(formItem({}, false))).toMatchObject({ name: 'web_to_lead', on: false, slug: 'contact-us' });
  });

  it('does not list an internal form: not anonymous, or no address', () => {
    const notAnonymous = formItem({ sharing: { enabled: true, allowAnonymous: false, publicLink: 'x' } });
    const noLink = formItem({ sharing: { enabled: true, allowAnonymous: true } });
    const noSharing = formItem({ sharing: undefined });
    expect(publicFormRowOf(notAnonymous)).toBeNull();
    expect(publicFormRowOf(noLink)).toBeNull();
    expect(publicFormRowOf(noSharing)).toBeNull();
  });

  it('lists a form an app still ships as an old view shape, as the effective read projects it', () => {
    expect(publicFormRowOf(projectedItem())).toEqual(publicFormRowOf(formItem()));
  });

  it('does not list an item with no name, or nothing', () => {
    expect(publicFormRowOf(formItem({ name: '' }))).toBeNull();
    expect(publicFormRowOf(null)).toBeNull();
  });

  it('names a form by its served label, else its title, else its first section, else its name; a package-less item has none', () => {
    expect(publicFormRowOf(formItem({ label: undefined }))?.title).toBe('Contact us');
    const sectioned = { title: undefined, sections: [{ name: 'contact_us', label: 'Get in touch', fields: [] }] };
    expect(publicFormRowOf(formItem({ label: undefined, ...sectioned }))?.title).toBe('Get in touch');
    expect(publicFormRowOf(formItem({ label: '', title: undefined }))?.title).toBe('web_to_lead');
    expect(publicFormRowOf(formItem({ name: 'crm_lead.web_to_lead', label: '', title: undefined }))?.title).toBe(
      'web_to_lead',
    );
    expect(publicFormRowOf(formItem({ _packageId: undefined }))?.packageId).toBeNull();
  });
});

describe('publicFormRowsOf', () => {
  it('reads `{ items }` or a bare array, drops internal forms and sorts by the name shown', () => {
    const b = formItem({ name: 'b_form', label: 'Beta' });
    const a = formItem({ name: 'a_form', label: 'Alpha' });
    const list = formItem({ name: 'all', sharing: undefined });
    expect(publicFormRowsOf({ items: [b, list, a] }).map((r) => r.name)).toEqual(['a_form', 'b_form']);
    expect(publicFormRowsOf([b, a]).map((r) => r.name)).toEqual(['a_form', 'b_form']);
    expect(publicFormRowsOf(undefined)).toEqual([]);
  });
});

describe('[#37087] publicAddressHolderOf: the other form that holds an address', () => {
  /** The form being switched on: `web_to_lead` of `crm`, at `contact-us`, switched off. */
  const row = publicFormRowOf(formItem({}, false))!;
  /** Another form whose public link names the same address. */
  const other = (overrides: Record<string, unknown> = {}, enabled = true) =>
    formItem({ name: 'crm_lead.newsletter', label: 'Newsletter signup', title: 'Newsletter signup', ...overrides }, enabled);

  it('names the other form whose public link names the address, by the name the list shows it under', () => {
    expect(publicAddressHolderOf({ items: [formItem({}, false), other()] }, row)).toEqual({
      name: 'crm_lead.newsletter',
      title: 'Newsletter signup',
      packageId: 'crm',
    });
    // A bare array answer reads the same.
    expect(publicAddressHolderOf([other(), formItem({}, false)], row)?.name).toBe('crm_lead.newsletter');
  });

  it('a form holds its address switched off, and when it was never anonymous: the server counts both', () => {
    expect(publicAddressHolderOf([formItem({}, false), other({}, false)], row)?.name).toBe('crm_lead.newsletter');
    const internal = other({ sharing: { enabled: true, allowAnonymous: false, publicLink: '/forms/contact-us' } });
    // Not a public form, so Setup does not list it; it holds the address all the same.
    expect(publicFormRowOf(internal)).toBeNull();
    expect(publicAddressHolderOf([formItem({}, false), internal], row)?.name).toBe('crm_lead.newsletter');
  });

  it('reads a public link as the routes do: `/forms/x`, `forms/x` and `x` are one address', () => {
    for (const publicLink of ['/forms/contact-us', 'forms/contact-us', 'contact-us']) {
      const holder = other({ sharing: { enabled: true, allowAnonymous: true, publicLink } });
      expect(publicAddressHolderOf([holder], row)?.name, publicLink).toBe('crm_lead.newsletter');
    }
  });

  it('the form itself is not another form: its own item, the app\'s document it overrides, and an override of it', () => {
    // Its own item alone: nobody else holds the address.
    expect(publicAddressHolderOf([formItem({}, false)], row)).toBeNull();
    // The row is the override an environment saved over the app's form: the app's own document is the same form.
    const override = formItem({ _packageId: 'crm.custom', overrides: { package: 'crm', basedOn: '3.0.0' } }, false);
    const overrideRow = publicFormRowOf(override)!;
    expect(overrideRow.packageId).toBe('crm.custom');
    expect(publicAddressHolderOf([override, formItem()], overrideRow)).toBeNull();
    // The row is the app's form: an override of it is the same form.
    expect(publicAddressHolderOf([formItem({}, false), override], row)).toBeNull();
    // CONTROL: beside those, a third form at the address is still named.
    expect(publicAddressHolderOf([override, formItem(), other()], overrideRow)?.name).toBe('crm_lead.newsletter');
  });

  it('a form of the same name in an unrelated package is another form', () => {
    const twin = formItem({ _packageId: 'hr', label: 'HR contact' });
    expect(publicAddressHolderOf([formItem({}, false), twin], row)).toEqual({ name: 'web_to_lead', title: 'HR contact', packageId: 'hr' });
  });

  it('a row bound to no package stands for every item of its name, as the server judges a package-less write', () => {
    const loose = publicFormRowOf(formItem({ _packageId: undefined }, false))!;
    expect(loose.packageId).toBeNull();
    expect(publicAddressHolderOf([formItem({ _packageId: undefined }, false), formItem()], loose)).toBeNull();
    expect(publicAddressHolderOf([formItem({ _packageId: undefined }, false), other()], loose)?.name).toBe('crm_lead.newsletter');
  });

  it('answers null when no other form holds the address, and for an answer that is not a list', () => {
    const elsewhere = other({ sharing: { enabled: true, allowAnonymous: true, publicLink: 'newsletter' } });
    expect(publicAddressHolderOf([formItem({}, false), elsewhere], row)).toBeNull();
    expect(publicAddressHolderOf(undefined, row)).toBeNull();
    expect(publicAddressHolderOf({ items: 'nope' }, row)).toBeNull();
    expect(publicAddressHolderOf([null, 'x', { name: '' }, { sharing: { publicLink: 'contact-us' } }], row)).toBeNull();
  });
});

describe('[#37087] isAddressTakenRefusal', () => {
  it('is the server\'s 409 FORM_ADDRESS_TAKEN, by either status key', () => {
    expect(isAddressTakenRefusal(Object.assign(new Error('taken'), { status: 409, code: 'FORM_ADDRESS_TAKEN' }))).toBe(true);
    expect(isAddressTakenRefusal({ statusCode: 409, code: 'FORM_ADDRESS_TAKEN' })).toBe(true);
  });

  it('is not a pending-draft conflict, another status with the code, or no error at all', () => {
    expect(isAddressTakenRefusal({ status: 409, code: 'METADATA_CONFLICT' })).toBe(false);
    expect(isAddressTakenRefusal({ status: 400, code: 'FORM_ADDRESS_TAKEN' })).toBe(false);
    expect(isAddressTakenRefusal({ status: 409 })).toBe(false);
    expect(isAddressTakenRefusal(undefined)).toBe(false);
  });
});

describe('overrideHoldsOnlySwitch', () => {
  const base = formItem();
  it('is true when the override differs from the base only by the switch, its declaration and the decorations', () => {
    const override = { ...formItem({}, false), _layer: 'custom', overrides: { package: 'crm', basedOn: '3.0.0' } };
    expect(overrideHoldsOnlySwitch(override, base)).toBe(true);
  });
  it('[#37087] is true over an old-shape base: its projection\'s `data` binding and marker are not design', () => {
    const override = { ...stripped(formItem({}, false)), overrides: { package: 'crm', basedOn: '3.0.0' } };
    expect(overrideHoldsOnlySwitch(override, projectedItem())).toBe(true);
  });
  it('is false when the override also changes the design', () => {
    const override = {
      ...formItem({ label: 'Talk to us' }, false),
      overrides: { package: 'crm', basedOn: '3.0.0' },
    };
    expect(overrideHoldsOnlySwitch(override, base)).toBe(false);
  });
});

const listed = (entries: Record<string, { writable: boolean; version?: string }>) => ({
  listPackages: vi.fn(async () =>
    new Map(Object.entries(entries).map(([id, e]) => [id, { writable: e.writable, manifest: { id, version: e.version } } as any])),
  ),
  ensureCustomization: vi.fn(async (base: string) => ({ packageId: `${base}.custom`, writable: true })),
});

const clientOf = (layered: (name: string, packageId?: string) => { code?: unknown; effective?: unknown; draft?: unknown }) => ({
  layered: vi.fn(async (_type: string, name: string, options?: { packageId?: string }) => layered(name, options?.packageId)),
  save: vi.fn(async () => ({})),
  publish: vi.fn(async () => ({})),
  reset: vi.fn(async () => ({})),
});

const row = { name: 'web_to_lead', packageId: 'crm', object: 'crm_lead' };
const stripped = (doc: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(doc).filter(([k]) => !k.startsWith('_')));

describe('switchPublicForm', () => {
  it('saves and publishes the switch in a writable package, changing nothing else', async () => {
    const doc = formItem();
    const client = clientOf(() => ({ code: doc, effective: doc }));
    const invalidateViewKeys = vi.fn();
    const out = await switchPublicForm(row, false, client, { dataSource: { invalidateViewKeys } as any }, listed({ crm: { writable: true } }));
    expect(out).toBe('published');
    expect(client.save).toHaveBeenCalledTimes(1);
    const [type, name, body, options] = client.save.mock.calls[0] as unknown as [string, string, any, any];
    expect([type, name]).toEqual(['form', 'web_to_lead']);
    expect(options).toMatchObject({ mode: 'draft', ifNoneMatch: '*', packageId: 'crm' });
    expect(body).toEqual({ ...stripped(doc), sharing: sharing(false) });
    expect(client.publish).toHaveBeenCalledWith('form', 'web_to_lead', { packageId: 'crm' });
    expect(client.layered).toHaveBeenCalledWith('form', 'web_to_lead', { packageId: 'crm' });
    expect(invalidateViewKeys).toHaveBeenCalledWith('crm_lead', 'web_to_lead');
  });

  it('switches an installed app\'s form off as an override in its customization package, never in the app', async () => {
    const doc = formItem();
    const client = clientOf((_n, pkg) => (pkg === 'crm' ? { code: doc, effective: doc } : { code: null, effective: null }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' } });
    const out = await switchPublicForm(row, false, client, {}, doors);
    expect(out).toBe('published');
    expect(doors.ensureCustomization).toHaveBeenCalledWith('crm');
    const [, , body, options] = client.save.mock.calls[0] as unknown as [string, string, any, any];
    expect(options).toMatchObject({ packageId: 'crm.custom' });
    expect(body.overrides).toEqual({ package: 'crm', basedOn: '3.0.0' });
    expect(body.sharing).toEqual(sharing(false));
    expect(body._packageId).toBeUndefined();
    expect(client.publish).toHaveBeenCalledWith('form', 'web_to_lead', { packageId: 'crm.custom' });
    expect(client.reset).not.toHaveBeenCalled();
  });

  it('reads the base when the listed pair does not hold the form yet', async () => {
    const doc = formItem();
    const client = clientOf((_n, pkg) => (pkg === 'crm' ? { code: doc, effective: doc } : { code: null, effective: null }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    await switchPublicForm(row, false, client, {}, doors);
    expect(client.layered).toHaveBeenNthCalledWith(1, 'form', 'web_to_lead', { packageId: 'crm.custom' });
    expect(client.layered).toHaveBeenNthCalledWith(2, 'form', 'web_to_lead', { packageId: 'crm' });
    const [, , body] = client.save.mock.calls[0] as unknown as [string, string, any];
    expect(body.sharing).toEqual(sharing(false));
  });

  it('switching back on restores the app\'s own form when the override held nothing but the switch', async () => {
    const base = formItem();
    const override = { ...stripped(formItem({}, false)), overrides: { package: 'crm', basedOn: '3.0.0' }, _packageId: 'crm.custom' };
    const client = clientOf(() => ({ code: base, effective: override, draft: null }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    const invalidateViewKeys = vi.fn();
    const out = await switchPublicForm(row, true, client, { dataSource: { invalidateViewKeys } as any }, doors);
    expect(out).toBe('restored');
    expect(client.reset).toHaveBeenCalledTimes(1);
    expect(client.reset).toHaveBeenCalledWith('form', 'web_to_lead', { packageId: 'crm.custom' });
    expect(client.save).not.toHaveBeenCalled();
    expect(invalidateViewKeys).toHaveBeenCalledWith('crm_lead', 'web_to_lead');
  });

  it('switching back on keeps an override that also carries design changes, with the switch on', async () => {
    const base = formItem();
    const override = { ...stripped(formItem({ label: 'Talk to us' }, false)), overrides: { package: 'crm', basedOn: '3.0.0' } };
    const client = clientOf(() => ({ code: base, effective: override }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    const out = await switchPublicForm(row, true, client, {}, doors);
    expect(out).toBe('published');
    expect(client.reset).not.toHaveBeenCalled();
    const [, , body, options] = client.save.mock.calls[0] as unknown as [string, string, any, any];
    expect(options).toMatchObject({ packageId: 'crm.custom' });
    expect(body.label).toBe('Talk to us');
    expect(body.sharing).toEqual(sharing(true));
    expect(body.overrides).toEqual({ package: 'crm', basedOn: '3.0.0' });
  });

  it('after an app upgrade, switching back on says the form stays on the earlier version its override was taken from', async () => {
    // Switched off at 2.0.0 (a switch-only copy of the 2.0.0 form); the app is now 3.0.0 with a changed form.
    const base = formItem({ label: 'Contact sales' });
    const override = { ...stripped(formItem({}, false)), overrides: { package: 'crm', basedOn: '2.0.0' } };
    const client = clientOf(() => ({ code: base, effective: override }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    const out = await switchPublicForm(row, true, client, {}, doors);
    expect(out).toEqual({ kind: 'earlier-version', basedOn: '2.0.0' });
    expect(client.reset).not.toHaveBeenCalled();
    const [, , body] = client.save.mock.calls[0] as unknown as [string, string, any];
    expect(body.sharing).toEqual(sharing(true));
    // The override keeps the version it declared: re-basing is a person's call.
    expect(body.overrides).toEqual({ package: 'crm', basedOn: '2.0.0' });
  });

  it('after an app upgrade that left the form as it was, switching back on restores the app\'s own form', async () => {
    const base = formItem();
    const override = { ...stripped(formItem({}, false)), overrides: { package: 'crm', basedOn: '2.0.0' } };
    const client = clientOf(() => ({ code: base, effective: override, draft: null }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    await expect(switchPublicForm(row, true, client, {}, doors)).resolves.toBe('restored');
    expect(client.save).not.toHaveBeenCalled();
  });

  describe('a form the installed app ships switched off', () => {
    const shippedOff = {
      'enabled: false': formItem({}, false),
      'no enabled': formItem({ sharing: { allowAnonymous: true, publicLink: 'contact-us' } }),
      'enabled: false, as an old shape': projectedItem({}, false),
    };
    const doors = () => listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });

    for (const [how, base] of Object.entries(shippedOff)) {
      it(`(${how}) is never switched on: nothing is written, and the refusal says the app ships it off`, async () => {
        expect(baseShipsFormOff(base)).toBe(true);
        // No override yet: the list serves the app's own document.
        const fresh = clientOf(() => ({ code: base, effective: base }));
        const freshDoors = doors();
        await expect(switchPublicForm(row, true, fresh, {}, freshDoors)).rejects.toMatchObject({
          name: 'PublicFormSwitchRefusal',
          reason: 'shipped-off',
        });
        // An override that switches it on already (saved before this page knew better): still refused.
        const override = { ...stripped(formItem()), overrides: { package: 'crm', basedOn: '3.0.0' } };
        const overridden = clientOf(() => ({ code: base, effective: override }));
        await expect(switchPublicForm(row, true, overridden, {}, doors())).rejects.toMatchObject({ reason: 'shipped-off' });
        for (const c of [fresh, overridden]) {
          expect(c.save).not.toHaveBeenCalled();
          expect(c.reset).not.toHaveBeenCalled();
        }
        expect(freshDoors.ensureCustomization).not.toHaveBeenCalled();
      });

      it(`(${how}) is listed, never as on, even when an override switches it on`, async () => {
        const override = { ...stripped(formItem()), overrides: { package: 'crm', basedOn: '3.0.0' } };
        const client = clientOf(() => ({ code: base, effective: override }));
        const listedDoors = doors();
        const served = publicFormRowOf({ ...override, _packageId: 'crm' })!;
        expect(served.on).toBe(true);
        const [marked] = await markShippedOff([served], client, listedDoors);
        expect(marked).toMatchObject({ name: 'web_to_lead', on: false, shippedOff: true });
      });
    }

    it('(allowAnonymous: false) the routes\' own rule: an app that ships the form closed to anonymous visitors withdraws it, even once an override opens it', async () => {
      const base = formItem({ sharing: sharing(true, { allowAnonymous: false }) });
      const override = { ...stripped(formItem()), overrides: { package: 'crm', basedOn: '3.0.0' } };
      expect(baseShipsFormOff(base)).toBe(true);
      // The served override reads on, by the candidates rule alone.
      const served = publicFormRowOf({ ...override, _packageId: 'crm' })!;
      expect(served.on).toBe(true);
      const client = clientOf(() => ({ code: base, effective: override }));
      const [marked] = await markShippedOff([served], client, doors());
      expect(marked).toMatchObject({ on: false, shippedOff: true });
      await expect(switchPublicForm(row, true, client, {}, doors())).rejects.toMatchObject({ reason: 'shipped-off' });
      expect(client.save).not.toHaveBeenCalled();
    });

    it('does not read a form whose app\'s document cannot be read as on', async () => {
      const client = clientOf(() => {
        throw new Error('503');
      });
      const served = publicFormRowOf(formItem())!;
      const [marked] = await markShippedOff([served], client, doors());
      expect(marked).toMatchObject({ on: false, unknown: true });
      expect(marked.shippedOff).toBeUndefined();
    });

    it('[#37087] does not read a form as on when the read answers no document of the app\'s own', async () => {
      const client = clientOf(() => ({ code: null, effective: formItem() }));
      const [marked] = await markShippedOff([publicFormRowOf(formItem())!], client, doors());
      expect(marked).toMatchObject({ on: false, unknown: true });
      // …and switching it on writes nothing.
      await expect(switchPublicForm(row, true, client, {}, doors())).rejects.toMatchObject({ reason: 'load-failed' });
      expect(client.save).not.toHaveBeenCalled();
    });

    it('[#37087] withdraws by the form\'s name whatever slug the served override declares (ADR-0159 D6 rule 6)', async () => {
      const base = formItem({}, false);
      const elsewhere = { ...stripped(formItem({ sharing: sharing(true, { publicLink: 'elsewhere' }) })), overrides: { package: 'crm', basedOn: '3.0.0' } };
      const client = clientOf(() => ({ code: base, effective: elsewhere }));
      const [marked] = await markShippedOff([publicFormRowOf({ ...elsewhere, _packageId: 'crm' })!], client, doors());
      expect(marked).toMatchObject({ on: false, shippedOff: true });
    });

    it('leaves a form the app ships on, a writable package\'s form and a form with no package as listed', async () => {
      const on = formItem();
      expect(baseShipsFormOff(on)).toBe(false);
      const client = clientOf((name) => ({ code: name === 'own' ? formItem({}, false) : on, effective: on }));
      const listedDoors = listed({ crm: { writable: false, version: '3.0.0' }, mine: { writable: true } });
      const rows = [
        publicFormRowOf(on)!,
        { ...publicFormRowOf(formItem({}, false))!, name: 'own', packageId: 'mine' },
        { ...publicFormRowOf(on)!, name: 'loose', packageId: null },
      ];
      const marked = await markShippedOff(rows, client, listedDoors);
      expect(marked).toEqual(rows);
      // The package list is read once for the whole page, and only an installed app's form is read.
      expect(listedDoors.listPackages).toHaveBeenCalledTimes(1);
      expect(client.layered).toHaveBeenCalledTimes(1);
    });
  });

  it('writes nothing over a draft pending in the pair: neither the restore nor a save', async () => {
    const base = formItem();
    const override = { ...stripped(formItem({}, false)), overrides: { package: 'crm', basedOn: '3.0.0' } };
    const client = clientOf(() => ({ code: base, effective: override, draft: { ...override, label: 'WIP' } }));
    const doors = listed({ crm: { writable: false, version: '3.0.0' }, 'crm.custom': { writable: true, version: '0.0.0' } });
    await expect(switchPublicForm(row, true, client, {}, doors)).resolves.toBe('pending-draft');
    expect(client.reset).not.toHaveBeenCalled();
    expect(client.save).not.toHaveBeenCalled();
  });

  it('answers a pending draft the server refuses the save over, publishing nothing', async () => {
    const doc = formItem();
    const client = clientOf(() => ({ code: doc, effective: doc }));
    client.save.mockRejectedValueOnce(Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' }));
    await expect(switchPublicForm(row, false, client, {}, listed({ crm: { writable: true } }))).resolves.toBe('pending-draft');
    expect(client.publish).not.toHaveBeenCalled();
  });

  it('refuses, writing nothing, when the package is not listed, the form cannot be read, or no version can be declared', async () => {
    const doc = formItem();
    const ok = clientOf(() => ({ code: doc, effective: doc }));
    await expect(switchPublicForm(row, false, ok, {}, listed({}))).rejects.toMatchObject({
      name: 'PublicFormSwitchRefusal',
      reason: 'no-package',
    });

    const unreadable = clientOf(() => ({ code: null, effective: null }));
    await expect(switchPublicForm(row, false, unreadable, {}, listed({ crm: { writable: true } }))).rejects.toBeInstanceOf(
      PublicFormSwitchRefusal,
    );

    const noVersion = listed({ crm: { writable: false } });
    await expect(switchPublicForm(row, false, ok, {}, noVersion)).rejects.toMatchObject({ reason: 'no-version' });
    expect(noVersion.ensureCustomization).not.toHaveBeenCalled();
    for (const c of [ok, unreadable]) expect(c.save).not.toHaveBeenCalled();
  });

  it('[#37087] saves an old shape\'s switch as a `form` item: no `data`, no projection marker', async () => {
    const doc = projectedItem();
    const client = clientOf(() => ({ code: doc, effective: doc }));
    await switchPublicForm(row, false, client, {}, listed({ crm: { writable: true } }));
    const [type, , body] = client.save.mock.calls[0] as unknown as [string, string, any];
    expect(type).toBe('form');
    expect(body).toEqual({ ...stripped(formItem()), sharing: sharing(false) });
    expect('data' in body).toBe(false);
  });

  it('saves a form that names no package where it lives', async () => {
    const doc = formItem({ _packageId: undefined });
    const client = clientOf(() => ({ code: doc, effective: doc }));
    const out = await switchPublicForm({ ...row, packageId: null }, false, client, {}, listed({}));
    expect(out).toBe('published');
    expect(client.layered).toHaveBeenCalledWith('form', 'web_to_lead', {});
    const [, , , options] = client.save.mock.calls[0] as unknown as [string, string, any, any];
    expect(options).toEqual({ mode: 'draft', ifNoneMatch: '*' });
  });
});
