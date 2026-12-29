/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43962 — a dialog that starts with a record header opens with no
 * tip showing, and the first Escape closes it.
 *
 * A dialog focuses its first control when it opens. In a record header that is
 * the copy-id button (or another control of the title chip), whose tip opened
 * on that focus, over the title, and took the first Escape.
 *
 * Controls: the same button still shows its tip when a person tabs to it, in a
 * dialog and on a page, and a form's first field still takes the first focus.
 */

import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
import { RecordTitleChip, type RecordTitleChipProps } from '../custom/RecordTitleChip';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '../ui/dialog';
// Registers `page:header` and the overlays at module scope.
import '../renderers/layout/containers';
import '../renderers/overlay';

afterEach(cleanup);

const LEAD = { id: 'lead-1', name: 'Mira Costa' };
const LEAD_SCHEMA = { name: 'crm_lead', label: 'Lead', fields: { name: { type: 'text', label: 'Name' } } };

function DialogHost({ children }: { children: React.ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger>Open guide</DialogTrigger>
      <DialogContent>
        <DialogTitle>Guide</DialogTitle>
        <DialogDescription>How to call</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

const FIRST_CONTROLS: [string, Partial<RecordTitleChipProps>, () => HTMLElement][] = [
  ['the copy-id button', { resourceId: 'lead-1' }, () => screen.getByRole('button', { name: /copy/i })],
  ['the favourite star', { onToggleFavorite: () => {} }, () => screen.getByRole('button', { name: /favorite/i })],
  [
    'the star of a record starred in another app',
    { onToggleFavorite: () => {}, favoriteElsewhere: { appLabel: 'Sales', onOpen: () => {}, onRemove: () => {} } },
    () => screen.getByRole('button', { name: /Sales/ }),
  ],
  [
    'the object label with a note',
    { objectLabel: 'Lead', objectLabelNote: 'Managed elsewhere' },
    () => document.querySelector<HTMLElement>('[data-object-label-note]')!,
  ],
];

describe('a dialog that starts with a record title (objectstack#43962)', () => {
  it.each(FIRST_CONTROLS)('%s takes the first focus, shows no tip, and one Escape closes the dialog', async (_name, props, control) => {
    const user = userEvent.setup();
    render(<DialogHost><RecordTitleChip title="Mira Costa" {...props} /></DialogHost>);

    await user.click(screen.getByRole('button', { name: 'Open guide' }));
    await waitFor(() => expect(control()).toHaveFocus());
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opened from the keyboard, it shows no tip either', async () => {
    const user = userEvent.setup();
    render(<DialogHost><RecordTitleChip title="Mira Costa" resourceId="lead-1" /></DialogHost>);
    await user.tab();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(FIRST_CONTROLS[0][2]()).toHaveFocus());
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it.each(FIRST_CONTROLS)('CONTROL — %s shows its tip when a person tabs to it in the dialog', async (_name, props, control) => {
    const user = userEvent.setup();
    render(
      <DialogHost>
        <RecordTitleChip title="Mira Costa" {...props} />
        <button type="button">Next</button>
      </DialogHost>,
    );
    await user.click(screen.getByRole('button', { name: 'Open guide' }));
    await waitFor(() => expect(control()).toHaveFocus());
    await user.tab();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveFocus();
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.tab({ shift: true });
    expect(control()).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toBeInTheDocument();
  });

  it('CONTROL — on a page, outside any dialog, tabbing to the button shows its tip', async () => {
    const user = userEvent.setup();
    render(<RecordTitleChip title="Mira Costa" resourceId="lead-1" />);
    await user.tab();
    expect(await screen.findByRole('tooltip')).toBeInTheDocument();
  });

  it('CONTROL — a field that comes first still takes the first focus', async () => {
    const user = userEvent.setup();
    render(
      <DialogHost>
        <input aria-label="Name" />
        <RecordTitleChip title="Mira Costa" resourceId="lead-1" />
      </DialogHost>,
    );
    await user.click(screen.getByRole('button', { name: 'Open guide' }));
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus());
  });

  it.each(['dialog', 'alert-dialog', 'sheet', 'drawer'])('an authored %s with a record header opens with no tip', async (type) => {
    const user = userEvent.setup();
    const Overlay = ComponentRegistry.get(type)!;
    const onOpenChange = vi.fn();
    render(
      <ActionProvider>
        <RecordContextProvider objectName="crm_lead" recordId={LEAD.id} data={LEAD} objectSchema={LEAD_SCHEMA}>
          <Overlay
            schema={{ type, title: 'Guide', defaultOpen: true, content: [{ type: 'page:header' }] }}
            onOpenChange={onOpenChange}
          />
        </RecordContextProvider>
      </ActionProvider>,
    );
    const surface = await screen.findByRole(type === 'alert-dialog' ? 'alertdialog' : 'dialog');
    await waitFor(() => expect(surface).toHaveTextContent('Mira Costa'));
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).toBeNull();

    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });
});
