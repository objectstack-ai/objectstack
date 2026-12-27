// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39710 — the console's own create forms read in the reader's
 * language.
 *
 * Studio → 页面 → 新建 rendered the page `createSchema` (`./anchors.ts`) with its
 * English titles and help lines and the raw page types (`list` / `record` /
 * `home` / `app` / `utility`), while the same page's edit form read 类型
 * 「应用页」. The words now live in the Studio catalogue and reach the flat form
 * through `./create-form-locale.ts` and `./flat-row-field-spec.ts`.
 *
 * Two pins:
 *  1. COVERAGE — every field of every registered create form has its name and
 *     help line in `en` and `zh`, and every select option a name in both; a zh
 *     name is never the raw value. A create form added later without its rows
 *     fails here, not in front of an admin.
 *  2. RENDER — the page create form, drawn by `SchemaForm` as the create page
 *     draws it, reads in zh under zh and in English under en, and names the
 *     page types as the edit form does.
 */

import '@testing-library/jest-dom/vitest';
// The anchors reach a dynamic `@object-ui/plugin-detail` import; its first
// load is paid at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-detail';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { SchemaForm } from './SchemaForm';
import { registerBuiltinAnchors } from './anchors';
import { listMetadataResources, resolveResourceConfig } from './registry';
import { createFormKey, createFormOptionValues, localizeCreateSchema, SHARED_OPTION_NAMES } from './create-form-locale';
import { tOptional } from './i18n';
import { ZH_CN_SPEC_FORMS } from './metadata-form-zh-cn';

registerBuiltinAnchors();
beforeAll(async () => {
  await loadStudioCatalogue('zh');
});
afterEach(cleanup);

type Prop = Record<string, unknown>;

/** Selects whose values are protocol words, the same in every language. */
const PROTOCOL_WORDS = new Set(['webhook.method']);

const createForms = () =>
  listMetadataResources()
    .filter((c) => c.createSchema)
    .map((c) => [c.type, (c.createSchema!.properties ?? {}) as Record<string, Prop>] as const);

describe('every create form has its words in en and zh (objectstack#39710)', () => {
  it('the console registers create forms to check', () => {
    expect(createForms().map(([type]) => type).sort()).toEqual(['action', 'hook', 'page', 'seed', 'view', 'webhook']);
  });

  it.each(createForms())('%s: each field has a name and a help line in both languages', (type, props) => {
    const missing = Object.keys(props).flatMap((field) =>
      (['label', 'help'] as const).flatMap((leaf) =>
        (['en', 'zh-CN'] as const)
          .filter((locale) => !tOptional(createFormKey(type, field, leaf), locale))
          .map((locale) => `${locale} ${createFormKey(type, field, leaf)}`),
      ),
    );
    expect(missing).toEqual([]);
  });

  it.each(createForms())('%s: each select option is named in both languages, never by its raw value in zh', (type, props) => {
    const wrong: string[] = [];
    for (const [field, prop] of Object.entries(props)) {
      const shared = SHARED_OPTION_NAMES[`${type}.${field}`];
      for (const value of createFormOptionValues(prop)) {
        for (const locale of ['en', 'zh-CN'] as const) {
          const name = shared ? shared(value, locale) : tOptional(createFormKey(type, field, `option.${value}`), locale);
          if (!name) wrong.push(`${locale} ${type}.${field}.${value}: no name`);
          else if (locale === 'zh-CN' && name === value && !PROTOCOL_WORDS.has(`${type}.${field}`)) wrong.push(`zh ${type}.${field}.${value}: raw value`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('the page types read the edit form’s own names, so the two cannot disagree', () => {
    const editNames = ZH_CN_SPEC_FORMS.page!.fields!.type!.options as Record<string, string>;
    for (const value of ['list', 'record', 'home', 'app', 'utility']) {
      expect(SHARED_OPTION_NAMES['page.type'](value, 'zh-CN')).toBe(editNames[value]);
    }
  });

  it('the localized copy keeps the English words on the schema and carries the reader’s on `formField`', () => {
    const page = resolveResourceConfig('page');
    const zh = localizeCreateSchema('page', page.createSchema!, 'zh-CN').properties as Record<string, Prop>;
    expect(zh.object.title).toBe('Object');
    expect(zh.object.formField).toMatchObject({ label: '对象' });
    expect(zh.kind.formField).toMatchObject({
      label: '模式',
      options: [
        { value: 'full', label: '完整' },
        { value: 'slotted', label: '插槽式' },
      ],
    });
    // The shape the create page writes through is untouched.
    expect(zh.type.enum).toEqual(page.createSchema!.properties && (page.createSchema!.properties as Record<string, Prop>).type.enum);
    expect(zh.object.widget).toBe('ref:object');
  });
});

function renderPageCreateForm(language: 'en' | 'zh') {
  const page = resolveResourceConfig('page');
  const locale = language === 'zh' ? 'zh-CN' : 'en';
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <SchemaForm
        schema={localizeCreateSchema('page', page.createSchema!, locale)}
        value={{ type: 'app', kind: 'full' }}
        createMode
        onChange={() => {}}
        hiddenFields={[]}
        fieldOrder={page.createFields}
      />
    </I18nProvider>,
  );
}

describe('Studio → 页面 → 新建 under zh reads in zh (objectstack#39710)', () => {
  it('field names and help lines are the zh rows; no English help line is on screen', async () => {
    renderPageCreateForm('zh');
    await waitFor(() => expect(screen.getByText('对象')).toBeInTheDocument());
    expect(screen.getByText('模式')).toBeInTheDocument();
    expect(screen.getByText('展示给用户的页面标题。')).toBeInTheDocument();
    for (const english of ['Object', 'Kind', 'Human-readable page title.', 'Page key (snake_case).']) {
      expect(screen.queryByText(english)).toBeNull();
    }
  });

  it('the page type select names the chosen type as the edit form does: 「应用页」, not `app`', async () => {
    renderPageCreateForm('zh');
    const trigger = await waitFor(() => document.getElementById('mdf-type') as HTMLElement);
    expect(trigger).toHaveTextContent('应用页');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const listbox = await screen.findByRole('listbox');
    const names = within(listbox).getAllByRole('option').map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(['列表 / 界面页', '记录页', '首页', '应用页', '工具面板']));
    expect(names).not.toContain('app');
  });

  it('the kind select names its modes: 「完整」, not `full`', async () => {
    renderPageCreateForm('zh');
    const trigger = await waitFor(() => document.getElementById('mdf-kind') as HTMLElement);
    expect(trigger).toHaveTextContent('完整');
  });

  it('CONTROL: under en the form reads in English, the page types by name', async () => {
    renderPageCreateForm('en');
    await waitFor(() => expect(screen.getByText('Object')).toBeInTheDocument());
    expect(screen.getByText('Human-readable page title.')).toBeInTheDocument();
    expect(document.getElementById('mdf-type')).toHaveTextContent('App page');
  });
});
