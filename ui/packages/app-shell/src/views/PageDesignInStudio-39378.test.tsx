// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * 「Design this page in Studio」 (objectstack#39378): under the design mode a
 * custom page offers its Studio item; the offer is absent outside the mode and
 * for a caller the Studio gate refuses; with a change staged it asks the
 * mode's own leave question first.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => String(o?.defaultValue ?? k),
    language: 'en',
  }),
}));

import { DesignModeProvider, useDesignModeChange, useDesignModeController } from '../layout/designMode';
import { PageDesignInStudio } from './PageDesignInStudio';

const STUDIO = '/studio/com.acme/metadata/page/my_work';

function Stager() {
  const change = useDesignModeChange<string>('menu');
  return <button type="button" onClick={() => change.stage('x', async () => {})}>stage</button>;
}

function Shell({ studioPath = STUDIO }: { studioPath?: string | null }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      <button type="button" onClick={mode.enter}>enter</button>
      <Stager />
      <PageDesignInStudio studioPath={studioPath} />
      <Where />
    </DesignModeProvider>
  );
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

const mount = (studioPath?: string | null) =>
  render(<MemoryRouter initialEntries={['/apps/crm/page/my_work']}><Shell studioPath={studioPath} /></MemoryRouter>);
const offer = () => screen.queryByTestId('design-mode-page-in-studio-open');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a custom page in design mode (objectstack#39378)', () => {
  it('offers the Studio item only while the mode is on', () => {
    mount();
    expect(offer()).toBeNull();
    fireEvent.click(screen.getByText('enter'));
    expect(offer()).toHaveTextContent('Design this page in Studio');
  });

  it('is absent when the Studio gate answers null', () => {
    mount(null);
    fireEvent.click(screen.getByText('enter'));
    expect(offer()).toBeNull();
  });

  it('opens the Studio item at once with nothing staged', () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    mount();
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(offer()!);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByTestId('where')).toHaveTextContent(STUDIO);
  });

  it('asks the mode\'s leave question first when something is staged, and stays on Cancel', async () => {
    const confirm = vi.fn((_m?: string) => false);
    vi.stubGlobal('confirm', confirm);
    mount();
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage'));
    await act(async () => {});
    fireEvent.click(offer()!);
    expect(confirm).toHaveBeenCalledWith('Leave Design mode? Your unsaved changes will be lost.');
    expect(screen.getByTestId('where')).toHaveTextContent('/apps/crm/page/my_work');

    confirm.mockReturnValue(true);
    fireEvent.click(offer()!);
    expect(screen.getByTestId('where')).toHaveTextContent(STUDIO);
  });
});
