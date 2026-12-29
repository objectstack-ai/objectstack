/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `locale-tag` — a notification template's language as a pick-or-type input
 * (objectstack#39660, analysis 7408971705 (3), ruling E on #30527).
 *
 * What the face promises, each pinned below:
 *
 *  - it suggests the languages the Localization settings page serves, each
 *    by its own name beside its tag, the organization's language first;
 *  - it still commits any typed tag, up to the field's `maxLength`, with the
 *    typed row after every listed option;
 *  - it is never a closed select and fills nothing in: an empty value stays
 *    empty, and a stored tag the list does not hold is shown as written;
 *  - a reader the settings page refuses (it is gated) gets the plain text box,
 *    with no notice.
 *
 * The page is reached through the host's fetch on `SchemaRendererContext`,
 * stubbed here with the page's own success envelope.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererProvider } from '@object-ui/react';
import { ComponentRegistry } from '@object-ui/core';
import { LocaleTagField } from '../LocaleTagField';
import { LOCALIZATION_SETTINGS_URL, localeSuggestionsOf } from '../localeSuggestions';
import { registerAllFields } from '../../index';

/** The page's answer: the served `locale` options, and the organization's language in effect. */
function page(organization: string | null = 'zh-CN') {
  return {
    success: true,
    data: {
      manifest: {
        namespace: 'localization',
        specifiers: [
          { type: 'group', id: 'region', label: 'Region' },
          { type: 'select', key: 'timezone', options: [{ value: 'UTC', label: 'UTC' }] },
          {
            type: 'select',
            key: 'locale',
            options: [
              { value: 'en', label: 'English' },
              { value: 'zh-CN', label: '简体中文' },
              { value: 'ja-JP', label: '日本語' },
            ],
          },
        ],
      },
      values: { timezone: { value: 'UTC', source: 'default' }, locale: { value: organization, source: 'tenant' } },
    },
  };
}

function door(answer: () => Promise<Response>) {
  return vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => answer());
}

const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });
const refused = async () =>
  new Response(JSON.stringify({ success: false, error: { code: 'SETTINGS_FORBIDDEN' } }), { status: 403 });

const FIELD = { name: 'locale', type: 'text', label: 'Locale', maxLength: 16, defaultValue: 'en' };

function mount({
  apiFetch,
  value = '',
  onChange = vi.fn(),
  readonly = false,
}: {
  apiFetch?: ReturnType<typeof door>;
  value?: string;
  onChange?: any;
  readonly?: boolean;
}) {
  render(
    <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
      <LocaleTagField value={value} onChange={onChange} readonly={readonly} field={FIELD as any} id="f-locale" />
    </SchemaRendererProvider>,
  );
  return { onChange };
}

function optionTexts(): string[] {
  return within(screen.getByRole('listbox'))
    .getAllByRole('option')
    .map((option) => option.textContent ?? '');
}

afterEach(() => cleanup());

describe('the record form reaches the face through `field:locale-tag` (objectstack#39660)', () => {
  it('is registered and lists the served languages', async () => {
    registerAllFields();
    const Widget = ComponentRegistry.get('field:locale-tag');
    expect(Widget).toBeDefined();

    render(
      <SchemaRendererProvider dataSource={null} apiFetch={door(ok(page()))}>
        <React.Suspense fallback={null}>
          {React.createElement(Widget!, { value: '', onChange: vi.fn(), field: FIELD })}
        </React.Suspense>
      </SchemaRendererProvider>,
    );
    fireEvent.click(await screen.findByTestId('locale-tag'));
    expect(optionTexts()[0]).toBe('简体中文 (zh-CN)');
  });
});

describe('locale-tag — the suggestions', () => {
  it('reads the Localization page once through the host fetch, the organization’s language first', async () => {
    const apiFetch = door(ok(page('zh-CN')));
    mount({ apiFetch });

    fireEvent.click(await screen.findByTestId('locale-tag'));
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(String(apiFetch.mock.calls[0][0])).toBe(LOCALIZATION_SETTINGS_URL);
    // Each language by its own name beside its tag; the rest in the page's order.
    expect(optionTexts()).toEqual(['简体中文 (zh-CN)', 'English (en)', '日本語 (ja-JP)']);
  });

  it('stores the picked tag, never its name', async () => {
    const { onChange } = mount({ apiFetch: door(ok(page())) });

    fireEvent.click(await screen.findByTestId('locale-tag'));
    fireEvent.click(screen.getByRole('option', { name: '日本語 (ja-JP)' }));
    expect(onChange).toHaveBeenCalledWith('ja-JP');
  });

  it('fills nothing in: an empty value stays empty, not the organization’s language', async () => {
    const { onChange } = mount({ apiFetch: door(ok(page('zh-CN'))) });

    const trigger = await screen.findByTestId('locale-tag');
    expect(trigger).toHaveTextContent('Select');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shares one request between two fields on the page', async () => {
    const apiFetch = door(ok(page()));
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={apiFetch}>
        <LocaleTagField value="" onChange={vi.fn()} field={FIELD as any} />
        <LocaleTagField value="" onChange={vi.fn()} field={FIELD as any} />
      </SchemaRendererProvider>,
    );
    expect(await screen.findAllByTestId('locale-tag')).toHaveLength(2);
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });
});

describe('locale-tag — any tag the field accepts, typed', () => {
  it('commits a typed tag the list does not hold, from a row after every listed option', async () => {
    const { onChange } = mount({ apiFetch: door(ok(page())) });

    fireEvent.click(await screen.findByTestId('locale-tag'));
    fireEvent.change(screen.getByTestId('locale-tag-search'), { target: { value: ' fr-CA ' } });
    expect(optionTexts()).toEqual(['Use "fr-CA"']);
    fireEvent.click(screen.getByTestId('locale-tag-use-typed'));
    expect(onChange).toHaveBeenCalledWith('fr-CA');
  });

  it('ranks a listed match above the typed row', async () => {
    mount({ apiFetch: door(ok(page())) });

    fireEvent.click(await screen.findByTestId('locale-tag'));
    fireEvent.change(screen.getByTestId('locale-tag-search'), { target: { value: 'zh' } });
    expect(optionTexts()).toEqual(['简体中文 (zh-CN)', 'Use "zh"']);
  });

  it('caps the typed text at the field’s maxLength', async () => {
    mount({ apiFetch: door(ok(page())) });

    fireEvent.click(await screen.findByTestId('locale-tag'));
    expect(screen.getByTestId('locale-tag-search')).toHaveAttribute('maxlength', '16');
  });

  it('keeps a stored tag the list does not hold, shown as written', async () => {
    const { onChange } = mount({ apiFetch: door(ok(page())), value: 'pt-BR' });

    const trigger = await screen.findByTestId('locale-tag');
    expect(trigger).toHaveTextContent('pt-BR');
    fireEvent.click(trigger);
    expect(optionTexts()).toEqual(['pt-BR', '简体中文 (zh-CN)', 'English (en)', '日本語 (ja-JP)']);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('locale-tag — no list is the plain text box', () => {
  it('a reader the settings page refuses gets the text box, with no notice', async () => {
    const { onChange } = mount({ apiFetch: door(refused), value: 'en' });

    const box = await screen.findByTestId('locale-tag-input');
    expect(box).not.toBeDisabled();
    expect(box).toHaveValue('en');
    expect(box).toHaveAttribute('maxlength', '16');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(box, { target: { value: 'de' } });
    expect(onChange).toHaveBeenCalledWith('de');
  });

  it('a host with no fetch gets the text box', () => {
    mount({ value: 'en' });
    expect(screen.getByTestId('locale-tag-input')).toHaveValue('en');
  });

  it('an answer that is not the page’s shape gets the text box', async () => {
    mount({ apiFetch: door(ok({ success: true, data: { values: {} } })), value: 'en' });
    expect(await screen.findByTestId('locale-tag-input')).not.toBeDisabled();
  });
});

describe('locale-tag — read-only', () => {
  it('shows a listed tag by its name beside it, and another tag as written', async () => {
    mount({ apiFetch: door(ok(page())), value: 'ja-JP', readonly: true });
    expect(await screen.findByText('日本語 (ja-JP)')).toBeInTheDocument();
    cleanup();
    mount({ apiFetch: door(ok(page())), value: 'pt-BR', readonly: true });
    expect(screen.getByTestId('locale-tag')).toHaveTextContent('pt-BR');
  });
});

describe('localeSuggestionsOf — reading the page', () => {
  it('leaves the page’s order alone when the language in effect is not among the options', () => {
    expect(localeSuggestionsOf(page('fr').data).map((s) => s.value)).toEqual(['en', 'zh-CN', 'ja-JP']);
    expect(localeSuggestionsOf(page(null).data).some((s) => s.organization)).toBe(false);
  });

  it('refuses an answer without the locale options', () => {
    expect(() => localeSuggestionsOf({ manifest: { specifiers: [] }, values: {} })).toThrow(/locale options/);
    expect(() => localeSuggestionsOf(undefined)).toThrow(/manifest/);
  });
});

// objectstack#40303 — `sys_user.locale` is optional and unset means "the
// deployment default", so the picker must be able to take a set tag back to
// unset; the plain text box it replaced could be emptied.
describe('locale-tag — Clear takes an optional field back to unset (objectstack#40303)', () => {
  function mountField(field: Record<string, unknown>, value: string) {
    const onChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={null} apiFetch={door(ok(page()))}>
        <LocaleTagField value={value} onChange={onChange} field={field as any} id="f-locale" />
      </SchemaRendererProvider>,
    );
    return { onChange };
  }
  const OPTIONAL = { name: 'locale', type: 'text', label: 'Locale', maxLength: 35 };

  it('an optional field holding a tag offers Clear, which commits null', async () => {
    const { onChange } = mountField(OPTIONAL, 'ja-JP');

    fireEvent.click(await screen.findByTestId('locale-tag'));
    const clear = screen.getByTestId('locale-tag-clear');
    expect(clear).toHaveTextContent('Clear');
    fireEvent.click(clear);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('Clear is not a row of the list: the typed row stays last', async () => {
    mountField(OPTIONAL, 'ja-JP');

    fireEvent.click(await screen.findByTestId('locale-tag'));
    fireEvent.change(screen.getByTestId('locale-tag-search'), { target: { value: 'zh' } });
    expect(optionTexts()).toEqual(['简体中文 (zh-CN)', 'Use "zh"']);
  });

  it('an empty optional field offers no Clear', async () => {
    mountField(OPTIONAL, '');

    fireEvent.click(await screen.findByTestId('locale-tag'));
    expect(screen.queryByTestId('locale-tag-clear')).toBeNull();
  });

  it('a required field never offers Clear', async () => {
    mountField({ ...OPTIONAL, required: true }, 'ja-JP');

    fireEvent.click(await screen.findByTestId('locale-tag'));
    expect(screen.queryByTestId('locale-tag-clear')).toBeNull();
  });
});
