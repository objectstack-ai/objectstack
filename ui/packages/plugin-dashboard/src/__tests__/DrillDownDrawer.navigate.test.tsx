/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * `target: 'navigate'`: the drill goes straight to the object's list page when
 * the host provides `DrillNavigationContext.openRecordList`, and stays in the
 * drawer when it doesn't.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { DrillNavigationProvider } from '@object-ui/react';

import { DrillDownDrawer } from '../DrillDownDrawer';
// Registers the renderers at module scope, NOT inside a `beforeAll` — there the
// cold transform is billed to `hookTimeout`, which is why this carried a raised
// timeout. See object-ui/no-dynamic-import-in-test-hook (objectui#3010/#3021).
import '@object-ui/components';

function renderDrawer(
  props: Record<string, any> = {},
  openRecordList?: (object: string, filter?: Record<string, unknown>) => void,
) {
  return render(
    <DrillNavigationProvider value={{ openRecordList }}>
      <DrillDownDrawer
        open
        onClose={props.onClose ?? vi.fn()}
        title="Won × Web"
        objectName="opportunity"
        filter={{ stage: 'won' }}
        dataSource={{ find: async () => ({ data: [] }), getObjectSchema: async () => ({ fields: {} }) }}
        {...props}
      />
    </DrillNavigationProvider>,
  );
}

describe('DrillDownDrawer — navigate target', () => {
  it("target='navigate' opens the list directly and renders no drawer body", async () => {
    const openRecordList = vi.fn();
    const onClose = vi.fn();
    renderDrawer({ target: 'navigate', onClose }, openRecordList);

    await waitFor(() => expect(openRecordList).toHaveBeenCalledWith('opportunity', { stage: 'won' }));
    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('drill-down-body')).toBeNull();
  });

  it("target='navigate' degrades to the drawer when no host handler is available", () => {
    renderDrawer({ target: 'navigate' }, undefined);
    // No navigation possible → still shows the in-place list.
    expect(screen.getByTestId('drill-down-body')).toBeInTheDocument();
  });
});

/**
 * objectstack#30654 — the host's `canOpenRecordList` decides whether a drill
 * has a list destination at all. A drill filter the host's route cannot say
 * exactly (two conditions on one field, an `$in` scope) would open a WIDER
 * list than the drawer, so `target: 'navigate'` stays in the drawer, the same fallback as a host with no
 * `openRecordList`. A host that does not provide the member keeps the old
 * behaviour exactly.
 */
describe('DrillDownDrawer — the host says whether the drill has an exact list (objectstack#30654)', () => {
  function renderWith(
    value: {
      openRecordList?: (object: string, filter?: Record<string, unknown>) => void;
      canOpenRecordList?: (object: string, filter?: Record<string, unknown>) => boolean;
    },
    props: Record<string, any> = {},
  ) {
    return render(
      <DrillNavigationProvider value={value}>
        <DrillDownDrawer
          open
          onClose={props.onClose ?? vi.fn()}
          title="Sent × Paid Invoices"
          objectName="invoice"
          filter={{ $and: [{ status: 'paid' }, { status: 'sent' }] }}
          dataSource={{ find: async () => ({ data: [] }), getObjectSchema: async () => ({ fields: {} }) }}
          {...props}
        />
      </DrillNavigationProvider>,
    );
  }

  it("target='navigate' stays in the drawer when the host answers false, asked with the drill filter", () => {
    const openRecordList = vi.fn();
    const canOpenRecordList = vi.fn(() => false);
    const onClose = vi.fn();
    renderWith({ openRecordList, canOpenRecordList }, { target: 'navigate', onClose });

    expect(screen.getByTestId('drill-down-body')).toBeInTheDocument();
    expect(canOpenRecordList).toHaveBeenCalledWith('invoice', { $and: [{ status: 'paid' }, { status: 'sent' }] });
    expect(openRecordList).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('CONTROL — a host without canOpenRecordList navigates', async () => {
    const openRecordList = vi.fn();
    renderWith({ openRecordList }, { target: 'navigate' });
    await waitFor(() =>
      expect(openRecordList).toHaveBeenCalledWith('invoice', { $and: [{ status: 'paid' }, { status: 'sent' }] }),
    );
  });
});
