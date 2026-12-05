// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39470 — a base field's label typed outside the source language
 * (or over a translation the author was shown) is that language's translation
 * in the base's pair, never the field's own label: the package's translation
 * is what that language reads, so a patched label changed nothing there.
 */

// The source loads this lazily; pay that load at collection, not inside a case's clocked window.
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, renderHook, act } from '@testing-library/react';
import { I18nProvider, createI18n } from '@object-ui/i18n';

vi.mock('../useMetadata', () => ({
  useMetadataClient: () => ({
    list: vi.fn().mockResolvedValue([]),
    listDrafts: vi.fn().mockResolvedValue([]),
  }),
}));

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));

import { ObjectFieldInspector } from './ObjectFieldInspector';
import { BaseFieldDisplayPatchContext } from '../../studio-design/StudioCustomizeControls';
import {
  FieldDisplayTranslationContext,
  fieldTranslationName,
  useFieldDisplayTranslationBuffer,
  useRoutedOptionLabels,
  withFieldTranslations,
  writeFieldTranslations,
  type FieldDisplayTranslationSink,
  type FieldEditLanguage,
} from './fieldDisplayTranslation';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

afterEach(cleanup);

const OBJECT = {
  name: 'crm_opportunity',
  fields: {
    lead_source: {
      type: 'select',
      label: 'Lead Source',
      options: [
        { value: 'web', label: 'Web' },
        { value: 'referral', label: 'Referral' },
      ],
    },
  },
};

/** The bundle a package ships for zh-CN, as `transformSpecTranslations` flattens it. */
const ZH_BUNDLE = {
  crm: {
    fields: { crm_opportunity: { lead_source: '线索来源' } },
    fieldOptions: { crm_opportunity: { lead_source: { web: '网站' } } },
  },
};

function i18nFor(language: string, bundle: Record<string, unknown>) {
  return createI18n({ defaultLanguage: language, detectBrowserLanguage: false, resources: { [language]: bundle } });
}

function sinkOf(language: FieldEditLanguage | null) {
  const stage = vi.fn<FieldDisplayTranslationSink['stage']>();
  return { language, pending: {}, stage } satisfies FieldDisplayTranslationSink;
}

function renderInspector({
  language = 'zh-CN',
  bundle = ZH_BUNDLE as Record<string, unknown>,
  sink,
  patchOnly = true,
}: {
  language?: string;
  bundle?: Record<string, unknown>;
  sink: FieldDisplayTranslationSink | null;
  patchOnly?: boolean;
}) {
  const onPatch = vi.fn();
  render(
    <I18nProvider instance={i18nFor(language, bundle)}>
      <FieldDisplayTranslationContext.Provider value={sink}>
        <BaseFieldDisplayPatchContext.Provider value={patchOnly}>
          <ObjectFieldInspector
            type="object"
            name="crm_opportunity"
            draft={OBJECT}
            selection={{ kind: 'field', id: 'lead_source' }}
            onPatch={onPatch}
            onClearSelection={vi.fn()}
            onSelectionChange={vi.fn()}
            readOnly={false}
            locale="zh-CN"
          />
        </BaseFieldDisplayPatchContext.Provider>
      </FieldDisplayTranslationContext.Provider>
    </I18nProvider>,
  );
  return { onPatch };
}

const labelInput = () => screen.getByTestId('field-label-input') as HTMLInputElement;

describe('ObjectFieldInspector — a translated base field label is the pair translation (objectstack#39470)', () => {
  it('without a host buffer, a zh-CN label is written to the field and the package translation still wins', () => {
    // The defect as measured: the field's own label is patched, while every
    // surface resolves the label through the bundle, which still reads 线索来源.
    const { onPatch } = renderInspector({ sink: null });
    expect(labelInput().value).toBe('Lead Source');
    fireEvent.change(labelInput(), { target: { value: '客户来源' } });
    expect(onPatch).toHaveBeenCalledTimes(1);
    expect((onPatch.mock.calls[0][0].fields as Record<string, { label?: string }>).lead_source.label).toBe('客户来源');
    expect(screen.getByTestId('field-label-translation-hint').textContent).toContain('线索来源');
  });

  it('in zh-CN the input shows what zh-CN reads, and a rename is staged as the zh-CN translation', () => {
    const sink = sinkOf({ locale: 'zh-CN', source: false });
    const { onPatch } = renderInspector({ sink });
    expect(labelInput().value).toBe('线索来源');
    expect(screen.getByTestId('field-label-translated-in').textContent).toContain('中文');
    expect(screen.queryByTestId('field-label-translation-hint')).toBeNull();

    fireEvent.change(labelInput(), { target: { value: '客户来源' } });

    expect(sink.stage).toHaveBeenCalledWith('crm_opportunity', 'lead_source', { label: '客户来源' });
    // The field's own label, which every other language reads, is not written.
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('an emptied input drops the pair text, so the package translation shows again', () => {
    const sink = sinkOf({ locale: 'zh-CN', source: false });
    renderInspector({ sink });
    fireEvent.change(labelInput(), { target: { value: '' } });
    expect(sink.stage).toHaveBeenCalledWith('crm_opportunity', 'lead_source', { label: null });
  });

  it('shows a staged rename back in the input', () => {
    const sink: FieldDisplayTranslationSink = {
      ...sinkOf({ locale: 'zh-CN', source: false }),
      pending: { crm_opportunity: { lead_source: { label: '客户来源' } } },
    };
    renderInspector({ sink });
    expect(labelInput().value).toBe('客户来源');
  });

  it('in the source language with no translation shown, the field label is written as before', () => {
    const sink = sinkOf({ locale: 'en', source: true });
    const { onPatch } = renderInspector({ language: 'en', bundle: { crm: { fields: { crm_opportunity: { other: 'x' } } } }, sink });
    expect(labelInput().value).toBe('Lead Source');
    fireEvent.change(labelInput(), { target: { value: 'Source' } });
    expect(sink.stage).not.toHaveBeenCalled();
    expect((onPatch.mock.calls[0][0].fields as Record<string, { label?: string }>).lead_source.label).toBe('Source');
  });

  it('in the source language over a translation the author is shown, the edit is that translation', () => {
    const sink = sinkOf({ locale: 'en', source: true });
    const { onPatch } = renderInspector({
      language: 'en',
      bundle: { crm: { fields: { crm_opportunity: { lead_source: 'Lead origin' } } } },
      sink,
    });
    expect(labelInput().value).toBe('Lead origin');
    fireEvent.change(labelInput(), { target: { value: 'Source' } });
    expect(sink.stage).toHaveBeenCalledWith('crm_opportunity', 'lead_source', { label: 'Source' });
    expect(onPatch).not.toHaveBeenCalled();
  });

  it('a field of the object’s own package (not display-patch mode) is never routed', () => {
    const sink = sinkOf({ locale: 'zh-CN', source: false });
    const { onPatch } = renderInspector({ sink, patchOnly: false });
    expect(labelInput().value).toBe('Lead Source');
    fireEvent.change(labelInput(), { target: { value: '客户来源' } });
    expect(sink.stage).not.toHaveBeenCalled();
    expect(onPatch).toHaveBeenCalledTimes(1);
  });
});

type Row = { kind: 'option'; option: { value: string; label: string } };
const ROWS: Row[] = [
  { kind: 'option', option: { value: 'web', label: 'Web' } },
  { kind: 'option', option: { value: 'referral', label: 'Referral' } },
];

describe('useRoutedOptionLabels (objectstack#39470)', () => {
  function wrapperFor(sink: FieldDisplayTranslationSink | null) {
    const instance = i18nFor('zh-CN', ZH_BUNDLE);
    return ({ children }: { children: React.ReactNode }) => (
      <I18nProvider instance={instance}>
        <FieldDisplayTranslationContext.Provider value={sink}>{children}</FieldDisplayTranslationContext.Provider>
      </I18nProvider>
    );
  }

  it('shows each option as zh-CN reads it and stages only the changed label', () => {
    const sink = sinkOf({ locale: 'zh-CN', source: false });
    const { result } = renderHook(
      () => useRoutedOptionLabels({ active: true, objectName: 'crm_opportunity', fieldName: 'lead_source', rows: ROWS }),
      { wrapper: wrapperFor(sink) },
    );
    const routed = result.current!;
    expect(routed.rows.map((r) => r.option.label)).toEqual(['网站', 'Referral']);
    routed.onChange([
      { kind: 'option', option: { value: 'web', label: '官网' } },
      { kind: 'option', option: { value: 'referral', label: 'Referral' } },
    ]);
    expect(sink.stage).toHaveBeenCalledWith('crm_opportunity', 'lead_source', { options: { web: '官网' } });
  });

  it('is not routed without a host buffer', () => {
    const { result } = renderHook(
      () => useRoutedOptionLabels({ active: true, objectName: 'crm_opportunity', fieldName: 'lead_source', rows: ROWS }),
      { wrapper: wrapperFor(null) },
    );
    expect(result.current).toBeNull();
  });
});

describe('the pair translation write (objectstack#39470)', () => {
  it('names one item per object and language', () => {
    expect(fieldTranslationName('crm_opportunity', 'zh-CN')).toBe('crm_opportunity_fields_zh_cn');
  });

  it('sets and drops labels and option labels, keeping everything else the item holds', () => {
    const stored = {
      locale: 'zh-CN',
      objects: {
        crm_account: { fields: { name: { label: '客户名称' } } },
        crm_opportunity: { label: '商机', fields: { lead_source: { label: '旧名', options: { web: '网站' } }, amount: { label: '金额' } } },
      },
    };
    const next = withFieldTranslations(stored, 'crm_opportunity', {
      lead_source: { label: '客户来源', options: { web: null, referral: '推荐' } },
      amount: { label: null },
    });
    expect(next).toEqual({
      locale: 'zh-CN',
      objects: {
        crm_account: { fields: { name: { label: '客户名称' } } },
        crm_opportunity: { label: '商机', fields: { lead_source: { label: '客户来源', options: { referral: '推荐' } } } },
      },
    });
  });

  function clientDouble(layered: unknown = { effective: null, code: null, overlay: null }) {
    return {
      layered: vi.fn().mockResolvedValue(layered),
      save: vi.fn().mockResolvedValue({ draftVersion: 'd1' }),
      publish: vi.fn().mockResolvedValue({}),
      reset: vi.fn().mockResolvedValue({}),
    };
  }

  it('writes the item into the pair with the first-write pin and publishes it there', async () => {
    const client = clientDouble();
    await writeFieldTranslations(
      { objectName: 'crm_opportunity', locale: 'zh-CN', fields: { lead_source: { label: '客户来源' } } },
      'com.hotcrm.custom',
      { pendingDraft: 'pending' },
      { client },
    );
    expect(client.layered).toHaveBeenCalledWith('translation', 'crm_opportunity_fields_zh_cn', { packageId: 'com.hotcrm.custom' });
    const [type, name, body, opts] = client.save.mock.calls[0];
    expect([type, name]).toEqual(['translation', 'crm_opportunity_fields_zh_cn']);
    expect(body).toEqual({
      name: 'crm_opportunity_fields_zh_cn',
      locale: 'zh-CN',
      objects: { crm_opportunity: { fields: { lead_source: { label: '客户来源' } } } },
    });
    // The pair, never the base: reinstalling the base rewrites only the base.
    expect(opts).toMatchObject({ mode: 'draft', packageId: 'com.hotcrm.custom', ifNoneMatch: '*' });
    expect(client.publish).toHaveBeenCalledWith(
      'translation',
      'crm_opportunity_fields_zh_cn',
      expect.objectContaining({ packageId: 'com.hotcrm.custom', ifNoneMatch: '*' }),
    );
  });

  it('a refused publish discards the draft it wrote and says why', async () => {
    const client = clientDouble();
    client.publish.mockRejectedValue(new Error('refused'));
    await expect(
      writeFieldTranslations(
        { objectName: 'crm_opportunity', locale: 'zh-CN', fields: { lead_source: { label: '客户来源' } } },
        'com.hotcrm.custom',
        { pendingDraft: 'pending' },
        { client },
      ),
    ).rejects.toThrow('refused');
    expect(client.reset).toHaveBeenCalledWith(
      'translation',
      'crm_opportunity_fields_zh_cn',
      expect.objectContaining({ state: 'draft', packageId: 'com.hotcrm.custom' }),
    );
  });

  it('a deployment whose languages cannot be read routes nothing', async () => {
    const readLocales = vi.fn().mockResolvedValue(null);
    const instance = i18nFor('zh-CN', ZH_BUNDLE);
    const wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider instance={instance}>{children}</I18nProvider>;
    const { result } = renderHook(
      () =>
        useFieldDisplayTranslationBuffer({
          active: true,
          label: 'Opportunity',
          order: 2,
          pairFor: vi.fn(),
          client: clientDouble(),
          locale: 'zh-CN',
          readLocales,
        }),
      { wrapper },
    );
    await vi.waitFor(() => expect(readLocales).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.sink.language).toBeNull();
  });

  it('the buffer stages by language, writes into the pair on Save, and Cancel drops it', async () => {
    const client = clientDouble();
    const pairFor = vi.fn().mockResolvedValue('com.hotcrm.custom');
    const readLocales = vi.fn().mockResolvedValue({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' });
    const instance = i18nFor('zh-CN', ZH_BUNDLE);
    const wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider instance={instance}>{children}</I18nProvider>;
    const { result } = renderHook(
      () => useFieldDisplayTranslationBuffer({ active: true, label: 'Opportunity', order: 2, pairFor, client, locale: 'zh-CN', readLocales }),
      { wrapper },
    );
    await vi.waitFor(() => expect(result.current.sink.language).toEqual({ locale: 'zh-CN', source: false }));
    act(() => result.current.sink.stage('crm_opportunity', 'lead_source', { label: '客户来源' }));
    expect(result.current.dirty).toBe(true);
    act(() => result.current.cancel());
    expect(result.current.dirty).toBe(false);

    act(() => result.current.sink.stage('crm_opportunity', 'lead_source', { label: '客户来源' }));
    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.save();
    });
    expect(outcome).toEqual({ kind: 'saved' });
    expect(client.save.mock.calls[0][1]).toBe('crm_opportunity_fields_zh_cn');
    expect(client.save.mock.calls[0][3]).toMatchObject({ packageId: 'com.hotcrm.custom' });
    expect(result.current.dirty).toBe(false);
  });
});
