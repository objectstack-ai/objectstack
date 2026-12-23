/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43736 — a page opened in a dialog from a record keeps its header
 * inside the dialog. The host's bar (the record page's top bar, the record
 * drawer's own) holds the record's one header before, during and after.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
// Both are reached through a dynamic import: that load is paid here, during
// collection, and not inside a case's clock.
import '@object-ui/react-runtime';
import '@objectstack/formula/eval-permissions';
import { RecordHeaderBarContext } from '@object-ui/components';
import { ActionProvider, RecordContextProvider, SchemaRenderer } from '@object-ui/react';
import { useActionModal } from '../useActionModal';

afterEach(cleanup);

const LEAD = { id: 'lead-1', name: 'Mira Costa', status: 'contacted' };
const LEAD_SCHEMA = {
  name: 'crm_lead',
  label: 'Lead',
  fields: {
    name: { type: 'text', label: 'Name' },
    status: { type: 'select', label: 'Status', options: [{ value: 'contacted', label: 'Contacted' }] },
  },
};
const GUIDE = {
  type: 'page',
  name: 'call_guide',
  regions: [{ name: 'main', components: [{ type: 'page:header', properties: { title: 'Call guide' } }] }],
};

type Handler = (schema: unknown) => Promise<unknown>;

/** A record under its host's bar, with the modal rendered in the bar's scope as `RecordDetailView` renders it. */
function RecordHost({ preview, onReady }: { preview: boolean; onReady: (h: Handler, close: () => void) => void }) {
  const [titleSlot, setTitleSlot] = React.useState<HTMLElement | null>(null);
  const [actionSlot, setActionSlot] = React.useState<HTMLElement | null>(null);
  const [claimed, setClaimed] = React.useState(false);
  const bar = React.useMemo(
    () => ({ titleSlot, actionSlot, claim: setClaimed, preview }),
    [titleSlot, actionSlot, preview],
  );
  const { modalHandler, modalElement, closeModal } = useActionModal();
  React.useEffect(
    () => onReady(modalHandler, () => closeModal({ success: false })),
    [onReady, modalHandler, closeModal],
  );
  return (
    <>
      <div data-testid="bar" data-claimed={claimed}>
        <span ref={setTitleSlot} />
        <span ref={setActionSlot} />
      </div>
      <RecordHeaderBarContext.Provider value={bar}>
        <ActionProvider>
          <RecordContextProvider objectName="crm_lead" recordId={LEAD.id} data={LEAD} objectSchema={LEAD_SCHEMA}>
            <SchemaRenderer schema={{ type: 'page:header' }} />
            {modalElement}
          </RecordContextProvider>
        </ActionProvider>
      </RecordHeaderBarContext.Provider>
    </>
  );
}

function expectBarHoldsTheRecordAlone() {
  const bar = screen.getByTestId('bar');
  expect(bar.querySelectorAll('[data-record-header-title]')).toHaveLength(1);
  expect(bar).toHaveTextContent('Mira Costa');
  expect(bar).not.toHaveTextContent('Call guide');
  // The host draws its own record crumb once no header holds the bar.
  expect(bar).toHaveAttribute('data-claimed', 'true');
}

describe('useActionModal: a page header stays inside its dialog (objectstack#43736)', () => {
  it.each([
    ['the record page, centred dialog', false, {}],
    ['the record page, full screen', false, { placement: 'fullscreen' }],
    ['the record page, side sheet', false, { placement: 'side' }],
    ['the record page, bottom sheet', false, { placement: 'bottom' }],
    ['the record drawer, centred dialog', true, {}],
  ])('%s', async (_case, preview, descriptor) => {
    let open!: Handler;
    let close!: () => void;
    render(<RecordHost preview={preview} onReady={(h, c) => { open = h; close = c; }} />);
    expectBarHoldsTheRecordAlone();

    await act(async () => {
      void open({ content: GUIDE, title: 'Guide', ...descriptor });
    });
    const dialog = screen.getByRole('dialog');
    expect(await within(dialog).findByRole('heading', { name: 'Call guide' })).toBeInTheDocument();
    expectBarHoldsTheRecordAlone();

    await act(async () => close());
    expectBarHoldsTheRecordAlone();
  });
});
