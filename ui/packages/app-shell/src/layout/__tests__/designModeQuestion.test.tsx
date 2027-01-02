// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0171 D5 — a commit of the design mode may ask the administrator which
 * side counts where somebody else changed the same place: the bar draws the
 * question while the save waits, and its answer reaches the commit. When the
 * dialog cannot be loaded, nothing is decided for the administrator. What the
 * change says once it is saved is not said where theirs was taken.
 */

import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const dialog = vi.hoisted(() => ({ loads: true }));
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));
vi.mock('../../views/metadata-admin/liveMerge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../views/metadata-admin/liveMerge')>();
  return {
    ...actual,
    loadLiveMergeDialog: (language: string) => (dialog.loads ? actual.loadLiveMergeDialog(language) : Promise.reject(new Error('offline'))),
  };
});

// What the question's dialog reaches is loaded at collection, not inside a case's window.
import '@objectstack/metadata-core';
import '../../views/metadata-admin/LiveClashDialog';
import { DesignModeBar } from '../DesignModeBar';
import { DesignModeProvider, useDesignModeChange, useDesignModeController } from '../designMode';
import type { ClashAnswer } from '../../views/metadata-admin/liveMerge';

const answers: ClashAnswer[] = [];
let mode: ReturnType<typeof useDesignModeController>;
function Editor() {
  const { stage } = useDesignModeChange<string>('page/home');
  return (
    <button
      type="button"
      onClick={() =>
        stage('edit', async (_value, ask) => {
          answers.push(await ask({ type: 'page', name: 'home', ours: { label: 'Home' }, theirs: { label: 'Start' } }));
        }, { savedNote: 'Everyone now sees Home.' })
      }
    >
      edit
    </button>
  );
}
function Shell() {
  const held = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  const { enter } = held;
  React.useEffect(() => {
    mode = held;
  });
  React.useEffect(() => {
    enter();
  }, [enter]);
  return (
    <DesignModeProvider value={held}>
      {held.active && <DesignModeBar mode={held} />}
      <Editor />
    </DesignModeProvider>
  );
}
async function editAndSave() {
  render(<Shell />);
  fireEvent.click(screen.getByText('edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('design-mode-save'));
  });
}

afterEach(() => {
  cleanup();
  answers.length = 0;
  dialog.loads = true;
  toasts.success.mockClear();
});

describe('what a save of the design mode asks (ADR-0171 D5)', () => {
  it('is drawn on the bar while the save waits, and the answer reaches the commit', async () => {
    await editAndSave();
    await waitFor(() => expect(screen.getByTestId('live-clash-places')).toHaveTextContent('Yours: Home'), { timeout: 8000 });
    expect(mode.saving).toBe(true);
    expect(answers).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByTestId('live-clash-theirs'));
    });
    expect(answers).toEqual(['theirs']);
    expect(mode.active).toBe(false);
    expect(screen.queryByTestId('live-clash-dialog')).toBeNull();
    expect(toasts.success).not.toHaveBeenCalled();
  });

  it('says what the change changed where the author\'s own side is kept', async () => {
    await editAndSave();
    await act(async () => {
      fireEvent.click(await screen.findByTestId('live-clash-ours', undefined, { timeout: 8000 }));
    });
    expect(answers).toEqual(['ours']);
    expect(toasts.success.mock.calls).toEqual([['Everyone now sees Home.']]);
  });

  it('is left undecided when its dialog cannot be loaded', async () => {
    dialog.loads = false;
    await editAndSave();
    expect(answers).toEqual(['cancel']);
  });
});
