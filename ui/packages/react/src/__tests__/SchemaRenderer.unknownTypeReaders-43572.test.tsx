/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43572 — a block of an unknown type tells its reader what that
 * reader can use: one sentence to the person using a published page, the
 * details to the person building it.
 *
 * `NODE_ENV` is stubbed to `production` for the published build, and
 * `globalThis.process` is left saying whatever it says, as the Console's
 * `window.process` shim does (`apps/console/index.html`).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import type { DeclaredNode } from '@object-ui/types';
import { undeclaredNode } from '@object-ui/test-support';
import { SchemaRenderer } from '../SchemaRenderer';
import { UnknownComponentPanel } from '../UnknownComponentPanel';
import { PreviewModeProvider } from '../context/PreviewModeContext';

const node = (): DeclaredNode => undeclaredNode({ type: 'object-metirc', properties: { objectName: 'task', secretish: 'raw-config' } });
const text = () => document.body.textContent ?? '';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('a block of an unknown type (objectstack#43572)', () => {
  it('published page: one sentence, no type, no JSON, no alert', () => {
    vi.stubEnv('NODE_ENV', 'production');
    render(<SchemaRenderer schema={node()} />);
    expect(text()).toBe('This part of the page can’t be shown.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('published page: the sentence reads in the language of the page', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    render(
      <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }}>
        <SchemaRenderer schema={node()} />
      </I18nProvider>,
    );
    expect(await screen.findByText('页面的这一部分无法显示。')).toBeInTheDocument();
    expect(text()).toBe('页面的这一部分无法显示。');
  });

  it.each([
    ['de', 'Unbekannter Komponententyp: oBjEcT-44828. Meinten Sie „object-44828“?', 'Plugin konnte nicht geladen werden: chunk gone'],
    ['en', "Unknown component type: oBjEcT-44828 — did you mean 'object-44828'?", 'Failed to load plugin: chunk gone'],
  ])('the builder reads the details in %s, the names in bold (objectstack#44828)', async (language, sentence, failure) => {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <PreviewModeProvider>
          <UnknownComponentPanel
            schema={{ type: 'oBjEcT-44828' }}
            caseSuggestion="object-44828"
            loadError={new Error('chunk gone')}
          />
        </PreviewModeProvider>
      </I18nProvider>,
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(sentence);
    expect(alert).toHaveTextContent(failure);
    expect([...alert.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['oBjEcT-44828', 'object-44828']);
  });

  it('published page: a plugin that failed to load says the same sentence', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    ComponentRegistry.registerLazy('lazy-43572', () => Promise.reject(new Error('internal chunk path')));
    render(<SchemaRenderer schema={undeclaredNode({ type: 'lazy-43572' })} />);
    expect(await screen.findByTestId('component-unavailable')).toBeInTheDocument();
    expect(text()).toBe('This part of the page can’t be shown.');
  });

  it.each([
    ['design or preview surface of a published build', 'production', true],
    ['development build', 'development', false],
  ])('%s: the type and the JSON are there', (_surface, env, preview) => {
    vi.stubEnv('NODE_ENV', env);
    const el = <SchemaRenderer schema={node()} />;
    render(preview ? <PreviewModeProvider>{el}</PreviewModeProvider> : el);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(text()).toContain('Unknown component type: object-metirc');
    // The hint about registering a component in code is the developer's alone.
    expect(text().includes('OBJUI-001')).toBe(env === 'development');
    expect(text()).toContain('"secretish": "raw-config"');
    expect(screen.queryByTestId('component-unavailable')).toBeNull();
  });
});
