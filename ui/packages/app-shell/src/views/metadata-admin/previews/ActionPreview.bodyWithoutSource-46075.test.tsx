// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46075: handler source is served to authors. A reader who is
 * not one is served a script action's `body` without its `source`. The
 * preview's "On click" sentence then still says the action runs an inline
 * script body, and never "No handler bound yet."; it shows no source excerpt.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

import { t } from '../i18n';
import { ActionPreview } from './ActionPreview';

afterEach(cleanup);

const norm = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

function mount(draft: Record<string, unknown>) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <ActionPreview type="action" name={String(draft.name ?? '')} draft={draft} locale="en-US" />
    </I18nProvider>,
  );
}

/** The "On click" sentence. */
const handlerText = (): string => norm(document.body.querySelector('div.text-blue-950.font-mono')?.textContent);

describe('ActionPreview: a script body served without its source (objectstack#46075)', () => {
  it('says the action runs an inline script body, and shows no source excerpt', () => {
    mount({ name: 'settle', label: 'Settle', type: 'script', body: { language: 'js', capabilities: ['api.read'] } });
    expect(handlerText()).toBe(t('engine.actionPreview.handler.scriptBody', 'en-US'));
    expect(document.body.querySelector('pre')).toBeNull();
  });

  it('control: with its source, the same sentence and the excerpt', () => {
    mount({ name: 'settle', label: 'Settle', type: 'script', body: { language: 'js', source: 'return { ok: true };' } });
    expect(handlerText()).toBe(t('engine.actionPreview.handler.scriptBody', 'en-US'));
    expect(norm(document.body.querySelector('pre')?.textContent)).toBe('return { ok: true };');
  });

  it('control: a script action with neither a body nor a target still has no handler', () => {
    mount({ name: 'settle', label: 'Settle', type: 'script' });
    expect(handlerText()).toBe(t('engine.actionPreview.handler.none', 'en-US'));
  });

  it('control: a body on another type does not stand for a handler', () => {
    mount({ name: 'open', label: 'Open', type: 'url', body: { language: 'js' } });
    expect(handlerText()).toBe(t('engine.actionPreview.handler.none', 'en-US'));
  });
});
