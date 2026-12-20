/**
 * objectstack#41496 — a one-image field's re-pick button says "Replace image",
 * not "Add more images".
 *
 * The defect this pins: once an image was chosen, the upload button read
 * `fields.image.addMore` whatever `multiple` said. A single-image field (an
 * action param `type: 'image'` without `multiple`) holds one image, and a new
 * pick REPLACES it (`onChange(imageIds[0])`), so the label promised something
 * the field does not do.
 *
 * Every expected string is a PACK VALUE read from the imported `en` / `zh`
 * packs, never a hand-typed literal; the premise row proves the packs differ
 * so one literal cannot pass both locale legs.
 */

import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { en, zh } from '@object-ui/i18n/locales';
import { ImageField } from './ImageField';
import type { FieldWidgetComponentProps } from './types';

afterEach(() => cleanup());

const ONE = 'data:image/png;base64,iVBORw0KGgo=';

function renderField(value: unknown, language: string, multiple?: boolean) {
  const field = { name: 'logo', type: 'image', ...(multiple === undefined ? {} : { multiple }) } as unknown as
    FieldWidgetComponentProps['field'];
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ImageField field={field} value={value} onChange={() => {}} />
    </I18nProvider>,
  );
  return screen.getByTestId('image-field-upload-button');
}

describe('objectstack#41496 — ImageField re-pick label follows `multiple`', () => {
  it('THE PREMISE — replace and addMore differ, in both packs', () => {
    expect(en.fields.image.replace).not.toBe(en.fields.image.addMore);
    expect(zh.fields.image.replace).not.toBe(zh.fields.image.addMore);
    expect(zh.fields.image.replace).not.toBe(en.fields.image.replace);
  });

  it('THE DEFECT — one image, `multiple` absent: the button offers Replace (en)', () => {
    const button = renderField(ONE, 'en');
    expect(button).toHaveTextContent(en.fields.image.replace);
    expect(button).not.toHaveTextContent(en.fields.image.addMore);
  });

  it('THE DEFECT — one image, `multiple: false`: the button offers Replace (zh)', () => {
    const button = renderField(ONE, 'zh', false);
    expect(button).toHaveTextContent(zh.fields.image.replace);
    expect(button).not.toHaveTextContent(zh.fields.image.addMore);
  });

  it('CONTROL — `multiple: true` with one image keeps Add more', () => {
    const button = renderField([ONE], 'en', true);
    expect(button).toHaveTextContent(en.fields.image.addMore);
    expect(button).not.toHaveTextContent(en.fields.image.replace);
  });

  it('CONTROL — no image yet: the button still says Upload, single or multiple', () => {
    expect(renderField(undefined, 'en')).toHaveTextContent(en.fields.image.upload);
    cleanup();
    expect(renderField(undefined, 'en', true)).toHaveTextContent(en.fields.image.upload);
  });
});
