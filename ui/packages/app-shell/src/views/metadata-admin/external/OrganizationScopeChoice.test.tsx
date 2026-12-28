// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44402 — the choice of whose rows an imported table holds: asked
 * only where organizations are kept apart, with nothing preselected, and the
 * import may be sent only once the answer is complete.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import type { RemoteTable } from '@objectstack/spec/contracts';

const state = vi.hoisted(() => ({ posture: undefined as string | undefined }));
vi.mock('../../../hooks/useTenancyPosture.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => state.posture,
}));

import { OrganizationScopeChoice, useOrganizationScope } from './OrganizationScopeChoice';

function Host({ columns, tables = [] }: { columns?: string[]; tables?: RemoteTable[] }) {
  const scope = useOrganizationScope();
  return (
    <>
      <OrganizationScopeChoice state={scope} columns={columns} tables={tables} />
      <output data-testid="answer">{JSON.stringify({ ready: scope.ready, sends: scope.organizationScope ?? null })}</output>
    </>
  );
}

const mount = (columns?: string[], tables?: RemoteTable[]) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <Host columns={columns} tables={tables} />
    </I18nProvider>,
  );
const answer = () => JSON.parse(screen.getByTestId('answer').textContent!);
const pick = (label: RegExp) => fireEvent.click(screen.getByRole('radio', { name: label }));

beforeEach(() => {
  state.posture = 'isolated';
});
afterEach(cleanup);

describe('OrganizationScopeChoice', () => {
  it.each(['single', undefined])('asks nothing, and sends nothing, under posture %s', (posture) => {
    state.posture = posture;
    mount();
    expect(screen.queryByTestId('organization-scope-choice')).toBeNull();
    expect(answer()).toEqual({ ready: true, sends: null });
  });

  it.each(['isolated', 'group'])('is asked under posture %s, with nothing preselected', (posture) => {
    state.posture = posture;
    mount();
    for (const radio of screen.getAllByRole('radio')) expect(radio.getAttribute('aria-checked')).toBe('false');
    expect(answer()).toEqual({ ready: false, sends: null });
  });

  it('sends the shared answer as soon as it is picked', () => {
    mount();
    pick(/^Shared/);
    expect(answer()).toEqual({ ready: true, sends: 'shared' });
  });

  it('names the tables that have their own organization column once "Shared" is picked, and still sends it', () => {
    mount(undefined, [
      { schema: 'dbo', name: 'customers', columnCount: 3, organizationColumn: 'organization_id' },
      { name: 'countries', columnCount: 2 },
    ]);
    expect(screen.queryByText(/own organization column/)).toBeNull();
    pick(/^Shared/);
    expect(screen.getByText(/own organization column/).textContent).toContain(': dbo.customers (organization_id).');
    expect(answer()).toEqual({ ready: true, sends: 'shared' });
    pick(/^Separate/);
    expect(screen.queryByText(/own organization column/)).toBeNull();
  });

  it('waits for the column, and sends the typed name without the spaces around it', () => {
    mount();
    pick(/^Separate/);
    expect(answer()).toEqual({ ready: false, sends: null });
    const input = screen.getByLabelText('Column that holds the organization ID');
    fireEvent.change(input, { target: { value: '  ' } });
    expect(answer()).toEqual({ ready: false, sends: null });
    fireEvent.change(input, { target: { value: ' org_ref ' } });
    expect(answer()).toEqual({ ready: true, sends: { column: 'org_ref' } });
  });

  it('offers the table\'s own columns when they are known', async () => {
    mount(['id', 'org_ref']);
    pick(/^Separate/);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    const options = await screen.findAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['id', 'org_ref']);
    fireEvent.keyDown(options[1]!, { key: 'Enter' });
    expect(answer()).toEqual({ ready: true, sends: { column: 'org_ref' } });
  });
});
