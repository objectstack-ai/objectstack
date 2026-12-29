// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#46271: the list of the apps' sharing rules says that a rule shares only within the record's company. */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { registerBuiltinAnchors } from './anchors';
import { resolveResourceConfig } from './registry';
// What the cell loads lazily, paid at collection (check:test-source-alias).
import './sharedWithCell';
// The source's own dynamic import, paid at collection (check:test-source-alias).
import '@object-ui/plugin-detail';

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

afterEach(cleanup);
registerBuiltinAnchors();

describe('the Shared with cell of a declared sharing rule', () => {
  it.each([
    [{ type: 'position', value: 'manager', withinRecordCompany: true }, "position: manager (only within the record's company)"],
    [{ type: 'position', value: 'manager' }, 'position: manager'],
    [{ type: 'position', value: 'manager', withinRecordCompany: false }, 'position: manager'],
    [undefined, '—'],
  ])('%j reads as "%s"', async (sharedWith, text) => {
    const render_ = resolveResourceConfig('sharing_rule').listCells?.sharedWith?.render;
    render(<p data-testid="cell">{render_?.(sharedWith, {})}</p>);
    expect(await screen.findByText(text)).toBe(screen.getByTestId('cell'));
  });
});
