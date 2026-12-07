// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The platform stage moved from the account menu to the help menu
 * (objectstack#39902), still driven by the served stage: the product name and
 * its Preview / Beta chip while the platform is pre-GA, nothing at GA.
 */

import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const stage = vi.hoisted(() => ({ value: 'preview' as string }));

vi.mock('../../runtime-config.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPlatformStage: () => stage.value,
  getProductName: () => 'ObjectOS',
}));

vi.mock('../../providers/AdapterProvider.js', () => ({ useAdapter: () => null }));

import { HelpMenu } from '../HelpMenu';

function openHelpMenu(): HTMLElement {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <HelpMenu inApp={false} triggerTestId="help" />
      </MemoryRouter>
    </I18nProvider>,
  );
  fireEvent.keyDown(screen.getByTestId('help'), { key: 'Enter' });
  return screen.getByRole('menu');
}

beforeEach(() => {
  stage.value = 'preview';
});

describe('the help menu carries the platform stage (objectstack#39902)', () => {
  it.each([
    ['preview', 'Preview'],
    ['beta', 'Beta'],
  ])('at %s: the product name and its chip, after About', (value, chip) => {
    stage.value = value;
    const menu = openHelpMenu();
    const row = within(menu).getByTestId('help-menu-stage');
    expect(row).toHaveTextContent('ObjectOS');
    expect(row).toHaveTextContent(chip);
    const about = within(menu).getByTestId('action:about:open');
    expect(about.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('at GA: no stage row', () => {
    stage.value = 'ga';
    const menu = openHelpMenu();
    expect(within(menu).queryByTestId('help-menu-stage')).toBeNull();
    // CONTROL: the menu drew.
    expect(within(menu).getByTestId('action:about:open')).toBeInTheDocument();
  });
});
