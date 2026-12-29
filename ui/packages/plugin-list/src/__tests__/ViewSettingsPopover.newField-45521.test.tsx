/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45521 — creating a field from "Add column": the level ends with
 * a fixed row only where the host passes one, the host's form opens in place,
 * and the table's own "+" opens the same level.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { I18nProvider, useObjectTranslation } from '@object-ui/i18n';
import { ViewSettingsPopover, type ViewSettingsFieldCreation } from '../components/ViewSettingsPopover';

afterEach(cleanup);

function Harness({ fieldCreation }: { fieldCreation?: ViewSettingsFieldCreation }) {
  const { t } = useObjectTranslation();
  const [from, setFrom] = React.useState<{ button: HTMLElement } | null>(null);
  return (
    <>
      <button type="button" data-testid="table-end" onClick={(event) => setFrom({ button: event.currentTarget })}>+</button>
      <ViewSettingsPopover
        t={t as (key: string, opts?: any) => string}
        allFields={[{ name: 'name', label: 'Name' }]}
        showHideFields
        hiddenFields={new Set()}
        updateHiddenFields={() => {}}
        fieldCreation={fieldCreation}
        addColumnFrom={from}
        onAddColumnFromClose={() => setFrom(null)}
      />
    </>
  );
}

const creation = (onStart: () => boolean): ViewSettingsFieldCreation => ({
  label: 'New field',
  note: 'For everyone',
  onStart,
  renderForm: ({ close }) => <button type="button" data-testid="host-form" onClick={close}>form</button>,
});

function mount(fieldCreation?: ViewSettingsFieldCreation) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <Harness fieldCreation={fieldCreation} />
    </I18nProvider>,
  );
}

function openAddColumn() {
  fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
  fireEvent.click(screen.getByText('Add column'));
}

describe('objectstack#45521 — "New field" in "Add column"', () => {
  it('is not there for a reader the host offers it to not', () => {
    mount();
    openAddColumn();
    expect(screen.getByTestId('options-page-fields')).toBeInTheDocument();
    expect(screen.queryByTestId('options-new-field')).toBeNull();
  });

  it('is the last row, says it is for everyone, and opens the form in place; its back control returns to the columns', () => {
    const onStart = vi.fn(() => true);
    mount(creation(onStart));
    openAddColumn();
    const row = screen.getByTestId('options-new-field');
    expect(row).toHaveTextContent('New fieldFor everyone');
    fireEvent.click(row);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('options-page-new-field')).toContainElement(screen.getByTestId('host-form'));
    fireEvent.click(screen.getByTestId('options-back'));
    expect(screen.getByTestId('options-new-field')).toBeInTheDocument();
  });

  it('stays on the columns when the host does not start', () => {
    mount(creation(() => false));
    openAddColumn();
    fireEvent.click(screen.getByTestId('options-new-field'));
    expect(screen.queryByTestId('host-form')).toBeNull();
    expect(screen.getByTestId('options-new-field')).toBeInTheDocument();
  });

  it('opens on the columns from the table\'s own "+", which has the focus again once the form closes it', async () => {
    mount(creation(() => true));
    fireEvent.click(screen.getByTestId('table-end'));
    fireEvent.click(await screen.findByTestId('options-new-field'));
    fireEvent.click(screen.getByTestId('host-form'));
    await waitFor(() => expect(screen.queryByTestId('view-settings-content')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('table-end')).toHaveFocus());
    // The trigger opens the panel on its first level, as before.
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    expect(screen.getByTestId('options-menu')).toBeInTheDocument();
  });
});
