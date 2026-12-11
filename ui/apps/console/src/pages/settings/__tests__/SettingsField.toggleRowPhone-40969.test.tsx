/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A Modified toggle row keeps its switch on a phone (objectstack#40969).
 *
 * At 390 px the row's header — label, Modified badge, the default hint and
 * Reset — was one nowrap line wider than the screen, and the text column it
 * sat in could not shrink below it, so the switch beside it was pushed past
 * the edge. jsdom draws no layout, so the pin is the flex contract that keeps
 * the switch on screen, read off the DOM the renderer draws:
 *
 *   - the header wraps (`flex-wrap`), so its narrowest width is one badge,
 *     not the whole line;
 *   - the text column may shrink (`min-w-0`) and takes the width left over
 *     (`flex-1`);
 *   - the switch's own box never shrinks (`shrink-0`) and stands apart from
 *     the text (`gap-*` on the row), the desktop spacing the card asked for.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';

import { SettingsField } from '../SettingsField';
import type { ResolvedSettingValue, Specifier } from '../types';

afterEach(cleanup);

const TOGGLE: Specifier = {
  type: 'toggle',
  key: 'auto_generate_names',
  label: 'Auto-generate API names from labels when building objects',
  description: 'When on, the builder derives each API name from the label you type.',
};

/** A global value over the default, on the page that writes global: Modified. */
const MODIFIED: ResolvedSettingValue = {
  value: false,
  source: 'global',
  locked: false,
  cascadeChain: [
    { scope: 'global', value: false, effective: true },
    { scope: 'default', value: true },
  ],
};

function tokens(el: Element | null): string[] {
  return (el?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

function renderModifiedToggle() {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <SettingsField
        spec={TOGGLE}
        resolved={MODIFIED}
        value={false}
        onChange={() => {}}
        onReset={() => {}}
        writeScope="global"
        describeDefault={(v) => (v ? 'On' : 'Off')}
      />
    </I18nProvider>,
  );
}

describe('a Modified toggle row on a phone (objectstack#40969)', () => {
  it('draws the Modified state the row is about', () => {
    renderModifiedToggle();
    // The fixture is the failing shape: label plus badge plus Reset.
    expect(screen.getByRole('button', { name: /reset/i })).toBeInTheDocument();
    expect(screen.getByRole('switch')).toBeInTheDocument();
  });

  it('wraps the header instead of holding it to one line', () => {
    renderModifiedToggle();
    const header = screen.getByText(TOGGLE.label as string).closest('label')?.parentElement ?? null;
    expect(tokens(header)).toContain('flex-wrap');
  });

  it('lets the text column shrink and keeps the switch at its own width, apart from the text', () => {
    const { container } = renderModifiedToggle();
    const row = container.querySelector('[data-settings-key="auto_generate_names"]');
    const text = screen.getByTestId('settings-toggle-text');
    const control = screen.getByTestId('settings-toggle-control');

    expect(text.parentElement).toBe(row);
    expect(control.parentElement).toBe(row);
    expect(tokens(text)).toEqual(expect.arrayContaining(['min-w-0', 'flex-1']));
    expect(tokens(control)).toContain('shrink-0');
    expect(control).toContainElement(screen.getByRole('switch'));
    expect(tokens(row).some((c) => /^gap-(x-)?\d/.test(c))).toBe(true);
  });
});
