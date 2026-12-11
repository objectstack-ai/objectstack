// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#10202 — the read-only picklist page.
 *
 * Ruling 6006062645 item (c): name, label, options with labels, extensions with
 * their owning package; no create, edit or delete. The inputs below are the
 * shapes the runtime serves, measured on objectstack `main`:
 *
 *   - `GET /meta/picklist/NAME` → the owning list: `name`, `label`,
 *     `description`, its own `options`, `_packageId` — and NOT the extensions;
 *   - `GET /meta/package` → one row per installed package whose `manifest`
 *     carries its `picklistExtensions` as authored (`{ extend, options }`).
 */

import '@testing-library/jest-dom/vitest';
// Paid at collection: the source under test reaches a dynamic import of it (check:test-source-alias).
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

type Row = Record<string, unknown>;

/** The served list, as `GET /meta/picklist/showcase_priority_tier` answered. */
const SERVED_LIST: Row = {
  name: 'showcase_priority_tier',
  label: 'Priority Tier',
  description: 'Shared tier list',
  options: [
    { label: 'Gold', value: 'gold', color: '#d4af37' },
    { label: 'Silver', value: 'silver' },
    { label: 'Bronze', value: 'bronze' },
  ],
  _packageId: 'com.example.showcase',
  _packageVersion: '0.1.0',
  _provenance: 'package',
};

/** Package rows, in the shape `GET /meta/package` serves (reduced to the keys read here). */
const PACKAGES: Row[] = [
  {
    enabled: true,
    status: 'installed',
    manifest: {
      id: 'com.example.showcase',
      name: 'ObjectStack Showcase',
      picklists: [{ name: 'showcase_priority_tier' }],
      picklistExtensions: [],
    },
  },
  {
    enabled: true,
    status: 'installed',
    manifest: {
      id: 'com.acme.addon',
      name: 'Acme Add-on',
      picklistExtensions: [
        { extend: 'showcase_priority_tier', options: [{ label: 'Platinum', value: 'platinum' }] },
        { extend: 'some_other_list', options: [{ label: 'Elsewhere', value: 'elsewhere' }] },
      ],
    },
  },
  { enabled: true, status: 'installed', manifest: { id: 'com.objectstack.setup', name: 'Setup' } },
];

const packages = vi.hoisted(() => ({ answer: null as null | (() => Promise<unknown[]>) }));
/** objectstack#39536 — the pair's `picklist_extension` doors and the ensure door, recorded. */
const pairDoors = vi.hoisted(() => ({
  stored: null as unknown,
  get: null as unknown as Mock<(...args: unknown[]) => Promise<unknown>>,
  save: null as unknown as Mock<(...args: unknown[]) => Promise<unknown>>,
  publish: null as unknown as Mock<(...args: unknown[]) => Promise<unknown>>,
  reset: null as unknown as Mock<(...args: unknown[]) => Promise<unknown>>,
  ensure: null as unknown as Mock<(...args: unknown[]) => Promise<unknown>>,
}));

vi.mock('../useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../useMetadata')>();
  const client = {
    list: async (type: string) => (type === 'package' && packages.answer ? packages.answer() : []),
    get: (...args: unknown[]) => pairDoors.get(...args),
    save: (...args: unknown[]) => pairDoors.save(...args),
    publish: (...args: unknown[]) => pairDoors.publish(...args),
    reset: (...args: unknown[]) => pairDoors.reset(...args),
  };
  return { ...mod, useMetadataClient: () => client };
});

vi.mock('../../studio-design/packages-io.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../studio-design/packages-io.js')>();
  return { ...mod, ensureCustomizationPackage: (...args: unknown[]) => pairDoors.ensure(...args) };
});

import { I18nProvider, createI18n } from '@object-ui/i18n';
import { PicklistPreview } from './PicklistPreview';
import { extensionsOf } from './picklist-extensions';
import { registerBuiltinPreviews } from './index';
import { getMetadataPreview } from '../preview-registry';

beforeEach(() => {
  packages.answer = async () => PACKAGES.map((p) => JSON.parse(JSON.stringify(p)) as Row);
  pairDoors.stored = null;
  pairDoors.get = vi.fn(async () => pairDoors.stored);
  pairDoors.save = vi.fn(async () => ({ success: true, version: 'd1' }));
  pairDoors.publish = vi.fn(async () => ({ success: true }));
  pairDoors.reset = vi.fn(async () => ({ success: true }));
  pairDoors.ensure = vi.fn(async () => ({
    basePackageId: 'com.example.showcase',
    packageId: 'com.example.showcase.custom',
    namespace: 'showcase_custom',
    created: false,
    writable: true,
  }));
});
afterEach(cleanup);

function renderPreview(draft: Row = SERVED_LIST) {
  return render(<PicklistPreview type="picklist" name="showcase_priority_tier" draft={draft} locale="en-US" />);
}

describe('PicklistPreview — the read-only picklist page (objectui#10202)', () => {
  it('is the registered preview for the `picklist` kind', () => {
    registerBuiltinPreviews();
    expect(getMetadataPreview('picklist')).toBe(PicklistPreview);
  });

  it('shows the name, label, description, owning package and each option with its label', async () => {
    renderPreview();
    expect(screen.getByText('Priority Tier')).toBeInTheDocument();
    expect(screen.getByText('showcase_priority_tier')).toBeInTheDocument();
    expect(screen.getByText('Shared tier list')).toBeInTheDocument();
    expect(screen.getByText('com.example.showcase')).toBeInTheDocument();
    const options = screen.getByRole('region', { name: 'Options' });
    for (const [label, value] of [['Gold', 'gold'], ['Silver', 'silver'], ['Bronze', 'bronze']]) {
      const row = within(options).getByText(label).closest('tr')!;
      expect(row).toHaveTextContent(value);
    }
    await screen.findAllByTestId('picklist-extension');
  });

  it('shows each extension under the package that declares it, and only those that extend THIS list', async () => {
    renderPreview();
    const ext = await screen.findAllByTestId('picklist-extension');
    expect(ext).toHaveLength(1);
    expect(ext[0]).toHaveTextContent('Added by Acme Add-on (com.acme.addon)');
    expect(ext[0]).toHaveTextContent('Platinum');
    expect(ext[0]).toHaveTextContent('platinum');
    expect(screen.queryByText('Elsewhere')).toBeNull();
  });

  it('offers no create, edit or delete of the list\'s own options: the one control is Add option', async () => {
    const { container } = renderPreview();
    await screen.findAllByTestId('picklist-extension');
    const controls = container.querySelectorAll('button, input, textarea, select, a, [role="button"]');
    expect([...controls].map((c) => c.textContent?.trim())).toEqual(['Add option']);
    const options = screen.getByRole('region', { name: 'Options' });
    expect(options.querySelectorAll('button, input, textarea, select, a')).toHaveLength(0);
  });

  it('a list with no owning package offers no add, and says it is read-only', async () => {
    const { container } = renderPreview({ ...SERVED_LIST, _packageId: undefined });
    await screen.findAllByTestId('picklist-extension');
    expect(container.querySelectorAll('button, input, textarea, select, a, [role="button"]')).toHaveLength(0);
    expect(screen.getByText(/Read-only: a picklist is owned by the package that declares it/)).toBeInTheDocument();
  });

  it('says so when no package extends the list', async () => {
    packages.answer = async () => [PACKAGES[0], PACKAGES[2]];
    renderPreview();
    expect(await screen.findByText('No package extends this picklist.')).toBeInTheDocument();
  });

  it('a failed package read says the extensions are unknown — never that there are none', async () => {
    packages.answer = async () => {
      throw new Error('HTTP 503');
    };
    renderPreview();
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('the extensions of this picklist are unknown');
    expect(notice).toHaveTextContent('HTTP 503');
    expect(screen.queryByText('No package extends this picklist.')).toBeNull();
  });

  it('extensionsOf reads the wrapped `{ item }` row shape too, and ignores rows without a manifest id', () => {
    const rows = extensionsOf('showcase_priority_tier', [
      { item: PACKAGES[1] },
      { manifest: { picklistExtensions: [{ extend: 'showcase_priority_tier', options: [{ label: 'X', value: 'x' }] }] } },
      null,
      'junk',
    ]);
    expect(rows).toEqual([
      { packageId: 'com.acme.addon', packageName: 'Acme Add-on', options: [{ label: 'Platinum', value: 'platinum' }] },
    ]);
  });
});

/**
 * objectstack#39536 (ruling 7406020670, term 3) — 「添加选项」 on the list's
 * extensions section, and the notices that point at it.
 */
describe('PicklistPreview — 添加选项 (objectstack#39536)', () => {
  const PAIR_ROW: Row = { enabled: true, status: 'installed', manifest: { id: 'com.example.showcase.custom', name: 'showcase-custom' } };

  async function openForm() {
    renderPreview();
    await screen.findAllByTestId('picklist-extension');
    fireEvent.click(screen.getByRole('button', { name: 'Add option' }));
    const form = screen.getByRole('form', { name: 'Add option' });
    return {
      form,
      label: within(form).getByLabelText('Label'),
      value: within(form).getByLabelText('Value'),
      submit: within(form).getByRole('button', { name: 'Add' }),
    };
  }

  it('the page notice says a value is added under Extensions and must end in __c', async () => {
    renderPreview();
    await screen.findAllByTestId('picklist-extension');
    const { t } = await import('../i18n');
    const notice = screen.getByText(t('engine.picklistPreview.readOnlyAddBelow', 'en-US'));
    expect(notice.textContent).toContain(t('engine.picklistPreview.addOption', 'en-US'));
    expect(notice.textContent).toContain('__c');
  });

  it('a value without __c is refused in the form: said at once, and nothing is sent', async () => {
    const f = await openForm();
    fireEvent.change(f.label, { target: { value: 'Trade show' } });
    fireEvent.change(f.value, { target: { value: 'trade_show' } });
    expect(screen.getByTestId('picklist-add-option-problem')).toHaveTextContent('trade_show__c');
    expect(f.submit).toBeDisabled();
    fireEvent.submit(f.form);
    expect(pairDoors.ensure).not.toHaveBeenCalled();
    expect(pairDoors.save).not.toHaveBeenCalled();
  });

  it('a valid value is saved into the pair as its picklist_extension item, published, and shown under the pair', async () => {
    const f = await openForm();
    fireEvent.change(f.label, { target: { value: 'Trade show' } });
    fireEvent.change(f.value, { target: { value: 'trade_show__c' } });
    fireEvent.click(f.submit);

    const pair = await screen.findByTestId('picklist-extension-pair');
    expect(pairDoors.ensure).toHaveBeenCalledWith('com.example.showcase');
    expect(pairDoors.save).toHaveBeenCalledWith(
      'picklist_extension',
      'showcase_priority_tier',
      { extend: 'showcase_priority_tier', options: [{ label: 'Trade show', value: 'trade_show__c' }] },
      { mode: 'draft', packageId: 'com.example.showcase.custom', ifNoneMatch: '*' },
    );
    expect(pairDoors.publish).toHaveBeenCalledWith('picklist_extension', 'showcase_priority_tier', {
      packageId: 'com.example.showcase.custom',
      draftVersion: 'd1',
    });
    expect(pair).toHaveTextContent('com.example.showcase.custom');
    expect(within(pair).getByText('Trade show').closest('tr')).toHaveTextContent('trade_show__c');
    expect(screen.queryByRole('form', { name: 'Add option' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('trade_show__c');
  });

  it('a refusal the server sends is shown as it was sent, and the form stays open with its input', async () => {
    const sentence = "Picklist extension 'showcase_priority_tier': the value 'gold__c' is already offered by the list.";
    pairDoors.save = vi.fn(async () => {
      throw Object.assign(new Error(sentence), { status: 400, code: 'VALIDATION_ERROR' });
    });
    const f = await openForm();
    fireEvent.change(f.label, { target: { value: 'Gold' } });
    fireEvent.change(f.value, { target: { value: 'gold__c' } });
    fireEvent.click(f.submit);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(sentence);
    expect(pairDoors.publish).not.toHaveBeenCalled();
    expect(within(screen.getByRole('form', { name: 'Add option' })).getByLabelText('Value')).toHaveValue('gold__c');
    expect(screen.queryByTestId('picklist-extension-pair')).toBeNull();
  });

  it('the values the customer\'s pair already stores are read from its item and shown under the pair', async () => {
    packages.answer = async () => [...PACKAGES, PAIR_ROW].map((p) => JSON.parse(JSON.stringify(p)) as Row);
    pairDoors.stored = {
      extend: 'showcase_priority_tier',
      options: [{ label: 'Webinar', value: 'webinar__c' }],
      _packageId: 'com.example.showcase.custom',
    };
    renderPreview();
    const pair = await screen.findByTestId('picklist-extension-pair');
    expect(pairDoors.get).toHaveBeenCalledWith('picklist_extension', 'showcase_priority_tier', {
      packageId: 'com.example.showcase.custom',
    });
    expect(within(pair).getByText('Webinar').closest('tr')).toHaveTextContent('webinar__c');
  });
});

/**
 * objectstack#39472 — the page shows the list's SOURCE text (what the package
 * declares) and, where the reader's bundle translates it, the translation
 * beside it: the list's label (`picklists.NAME.label`) and each option's
 * label (`picklists.NAME.options.VALUE`), an option another package adds
 * included (its translation is keyed under the list it extends), a value
 * containing dots included. Read from the console's own resolver, so the
 * words are the ones the console shows readers.
 */
describe('PicklistPreview — the reader\'s translation beside the source (objectstack#39472)', () => {
  const PAIR_ROW: Row = { enabled: true, status: 'installed', manifest: { id: 'com.example.showcase.custom', name: 'showcase-custom' } };
  const DOTTED_LIST: Row = {
    ...SERVED_LIST,
    options: [...(SERVED_LIST.options as Row[]), { label: 'Silver Plus', value: 'silver.plus' }],
  };

  function renderIn(picklists: Record<string, unknown> | null, draft: Row = DOTTED_LIST) {
    const instance = createI18n({
      defaultLanguage: 'zh-CN',
      detectBrowserLanguage: false,
      resources: { 'zh-CN': picklists ? { showcase: { picklists } } : {} },
    });
    return render(
      <I18nProvider instance={instance}>
        <PicklistPreview type="picklist" name="showcase_priority_tier" draft={draft} locale="en-US" />
      </I18nProvider>,
    );
  }
  const TRANSLATED = {
    showcase_priority_tier: {
      label: '优先级',
      options: { gold: '金牌', 'silver.plus': '银牌加', platinum: '铂金', webinar__c: '网络研讨会', bronze: 'Bronze' },
    },
  };
  const translationIn = (row: HTMLElement) => within(row).queryByTestId('picklist-option-translation');

  it('draws the translated list label beside the source label, which stays as declared', async () => {
    renderIn(TRANSLATED);
    expect(screen.getByText('Priority Tier')).toBeInTheDocument();
    const beside = screen.getByTestId('picklist-label-translation');
    expect(beside).toHaveTextContent('优先级');
    expect(beside).toHaveAccessibleName(/优先级/);
    // The translation takes the source label's size, never the row's larger base size.
    expect(screen.getByTestId('picklist-label')).toContainElement(beside);
    expect(screen.getByTestId('picklist-label')).toHaveTextContent('Priority Tier');
    await screen.findAllByTestId('picklist-extension');
  });

  it('draws each option\'s translation beside its source label, a dotted value included', async () => {
    renderIn(TRANSLATED);
    const options = screen.getByRole('region', { name: 'Options' });
    const row = (label: string) => within(options).getByText(label).closest('tr')! as HTMLElement;
    expect(translationIn(row('Gold'))).toHaveTextContent('金牌');
    expect(translationIn(row('Silver Plus'))).toHaveTextContent('银牌加');
    // No translation, and a translation equal to the source: nothing beside.
    expect(translationIn(row('Silver'))).toBeNull();
    expect(translationIn(row('Bronze'))).toBeNull();
    await screen.findAllByTestId('picklist-extension');
  });

  it('an option another package adds, and one the customer\'s pair stores, show their translation too', async () => {
    packages.answer = async () => [...PACKAGES, PAIR_ROW].map((p) => JSON.parse(JSON.stringify(p)) as Row);
    pairDoors.stored = {
      extend: 'showcase_priority_tier',
      options: [{ label: 'Webinar', value: 'webinar__c' }],
      _packageId: 'com.example.showcase.custom',
    };
    renderIn(TRANSLATED);
    const [ext] = await screen.findAllByTestId('picklist-extension');
    expect(translationIn(within(ext).getByText('Platinum').closest('tr')! as HTMLElement)).toHaveTextContent('铂金');
    const pair = await screen.findByTestId('picklist-extension-pair');
    expect(translationIn(within(pair).getByText('Webinar').closest('tr')! as HTMLElement)).toHaveTextContent('网络研讨会');
  });

  it('CONTROL: a bundle with no translation for the list draws nothing beside the source', async () => {
    renderIn({ some_other_list: { label: '别的', options: { gold: '别的金牌' } } });
    await screen.findAllByTestId('picklist-extension');
    expect(screen.queryByTestId('picklist-label-translation')).toBeNull();
    expect(screen.queryByTestId('picklist-option-translation')).toBeNull();
    expect(screen.getByText('Gold')).toBeInTheDocument();
  });
});

/**
 * `picklists.NAME.description` — the list's description, what it enumerates,
 * drawn beside the source description the way the label is: the source stays
 * as declared, the reader's translation follows it, and nothing is drawn where
 * the bundle has none or it equals the source.
 */
describe('PicklistPreview — the translated description beside the source', () => {
  function renderIn(picklists: Record<string, unknown> | null, draft: Row = SERVED_LIST) {
    const instance = createI18n({
      defaultLanguage: 'zh-CN',
      detectBrowserLanguage: false,
      resources: { 'zh-CN': picklists ? { showcase: { picklists } } : {} },
    });
    return render(
      <I18nProvider instance={instance}>
        <PicklistPreview type="picklist" name="showcase_priority_tier" draft={draft} locale="en-US" />
      </I18nProvider>,
    );
  }

  it('draws the translated description beside the source description, which stays as declared', async () => {
    renderIn({ showcase_priority_tier: { label: '优先级', description: '共享的等级列表', options: {} } });
    const description = screen.getByTestId('picklist-description');
    expect(description).toHaveTextContent('Shared tier list');
    const beside = screen.getByTestId('picklist-description-translation');
    expect(beside).toHaveTextContent('共享的等级列表');
    expect(beside).toHaveAccessibleName(/共享的等级列表/);
    expect(description).toContainElement(beside);
    await screen.findAllByTestId('picklist-extension');
  });

  it('a description only the bundle carries is drawn, since the served list carries it', async () => {
    const { description: _omitted, ...undescribed } = SERVED_LIST;
    renderIn({ showcase_priority_tier: { description: '共享的等级列表', options: {} } }, undescribed);
    expect(screen.getByTestId('picklist-description-translation')).toHaveTextContent('共享的等级列表');
    await screen.findAllByTestId('picklist-extension');
  });

  it('CONTROL: no translated description, or one equal to the source, draws nothing beside it', async () => {
    renderIn({ showcase_priority_tier: { label: '优先级', options: {} } });
    expect(screen.getByTestId('picklist-description')).toHaveTextContent('Shared tier list');
    expect(screen.queryByTestId('picklist-description-translation')).toBeNull();
    // The label's translation is still drawn: the two leaves are read separately.
    expect(screen.getByTestId('picklist-label-translation')).toHaveTextContent('优先级');
    cleanup();
    renderIn({ showcase_priority_tier: { description: 'Shared tier list', options: {} } });
    expect(screen.queryByTestId('picklist-description-translation')).toBeNull();
    await screen.findAllByTestId('picklist-extension');
  });
});
