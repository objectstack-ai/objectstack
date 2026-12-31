/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47387 — a create form opens a REQUIRED text field drawn as a
 * language tag (`widget: 'locale-tag'`) that declares no default on the
 * organization's language. The rule reads the field's declaration, not the
 * object. An optional one (blank means "use the default") is never seeded; the
 * author's `defaultValue` and the caller's record win; an unknown language, as
 * from a server older than the key, seeds nothing.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { LocalizationProvider, type LocalizationValue } from '@object-ui/i18n';
import { registerAllFields } from '@object-ui/fields';
import { schemaDefaultValues, seedCreateValues } from '../schemaDefaults';
import { ModalForm } from '../ModalForm';
import { ObjectForm } from '../ObjectForm';
// The loader `field:locale-tag` lazily imports, so the form's `React.lazy` resolves at once.
import '../../../fields/src/widgets/LocaleTagField';

registerAllFields();
afterEach(cleanup);

// The shape of a notification template's `locale`, plus an optional one shaped
// like a user's and a required text field that is no language tag.
const TEMPLATE = {
  name: 'locale_template',
  fields: {
    subject: { type: 'text', label: 'Subject', required: true },
    locale: { type: 'text', label: 'Language', required: true, maxLength: 16, widget: 'locale-tag' },
    reader_locale: { type: 'text', label: 'Reader language', required: false, widget: 'locale-tag' },
  },
};

describe('create-form seeding of a required language field (objectstack#47387)', () => {
  it('pre-fills the required language field with the organization language, and only that field', () => {
    expect(schemaDefaultValues(TEMPLATE, { homeLocale: 'zh-CN' })).toEqual({ locale: 'zh-CN' });
  });

  it('seeds nothing while the organization language is unknown', () => {
    expect(schemaDefaultValues(TEMPLATE, { homeLocale: undefined })).toEqual({});
    expect(schemaDefaultValues(TEMPLATE)).toEqual({});
  });

  it("the author's defaultValue wins", () => {
    const schema = { fields: { ...TEMPLATE.fields, locale: { ...TEMPLATE.fields.locale, defaultValue: 'en' } } };
    expect(schemaDefaultValues(schema, { homeLocale: 'zh-CN' }).locale).toBe('en');
  });

  it("the caller's record wins", () => {
    expect(seedCreateValues(TEMPLATE, { locale: 'de' }, { homeLocale: 'zh-CN' }).locale).toBe('de');
  });
});

describe('the create form opens on the organization language (objectstack#47387)', () => {
  const ds = { getObjectSchema: async () => TEMPLATE, create: async (_o: string, d: unknown) => d };
  // No settings door in this test, so the language field is its plain text box.
  const box = (name: string) => document.querySelector(`[data-field="${name}"] input`) as HTMLInputElement | null;

  for (const host of ['modal', 'inline'] as const) {
    const open = (value: LocalizationValue) => {
      const base = { type: 'object-form', objectName: 'locale_template', mode: 'create' } as any;
      const form = host === 'modal'
        ? <ModalForm schema={{ ...base, formType: 'modal', open: true }} dataSource={ds as any} />
        : <ObjectForm schema={base} dataSource={ds as any} />;
      render(<LocalizationProvider value={value}>{form}</LocalizationProvider>);
    };

    it(`${host}: the language field holds the organization's language, not the viewer's`, async () => {
      open({ locale: 'en-US', organizationLocale: 'zh-CN' });
      await waitFor(() => expect(box('locale')?.value).toBe('zh-CN'), { timeout: 5000 });
      expect(box('reader_locale')?.value ?? '').toBe('');
    });

    it(`${host}: a server that names no organization language leaves it empty`, async () => {
      open({ locale: 'en-US' });
      await waitFor(() => expect(box('locale')).not.toBeNull(), { timeout: 5000 });
      expect(box('locale')?.value).toBe('');
    });
  }
});
