/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The action modal's bounded wide sizes keep the shared viewport gutter
 * (objectui#12603).
 *
 * A `type: 'modal'` action with a page target and no size opens at `xl`
 * (`resolveModalTarget`), the centred dialog's `sm:max-w-5xl`. Before
 * objectui#12603 that dialog ran edge to edge in every window between `sm`
 * and 1024px. `lg` and `xl` now also read `DIALOG_VIEWPORT_GUTTER`, so the
 * dialog keeps 1rem either side from `sm` up and is as wide as before above
 * its max width plus 2rem.
 *
 * CONTROLs: `full` keeps its own `95vw` and reads no gutter; `default` never
 * reaches the edge at or above `sm` and reads none either; a `side` placement
 * is a sheet, edge-anchored by design, and is unchanged.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
// First loads paid here, during collection, and not inside a case's clock.
import '@objectstack/formula/eval-permissions';
import { DIALOG_VIEWPORT_GUTTER } from '@object-ui/components';
import { I18nProvider } from '@object-ui/i18n';
import { useActionModal } from '../useActionModal';

afterEach(cleanup);

type Handler = (schema: unknown) => Promise<unknown>;

function Harness({ onReady }: { onReady: (h: Handler) => void }) {
  const { modalHandler, modalElement } = useActionModal();
  React.useEffect(() => onReady(modalHandler), [onReady, modalHandler]);
  return <>{modalElement}</>;
}

async function open(descriptor: Record<string, unknown>, language = 'en'): Promise<string[]> {
  let handler: Handler | null = null;
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <Harness onReady={(h) => { handler = h; }} />
    </I18nProvider>,
  );
  await act(async () => {
    void handler!({ title: 'Quick view', content: { type: 'box' }, ...descriptor });
  });
  const surface = screen.getByRole('dialog');
  return (surface.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

describe('useActionModal: the wide sizes keep the shared viewport gutter (objectui#12603)', () => {
  it('xl, the size a page target with no size opens at, reads the gutter beside its cap', async () => {
    const classes = await open({ size: 'xl' });
    expect(classes).toContain('sm:max-w-5xl');
    expect(classes).toContain(DIALOG_VIEWPORT_GUTTER);
  });

  it('lg reads the same gutter', async () => {
    const classes = await open({ size: 'lg' });
    expect(classes).toContain('sm:max-w-2xl');
    expect(classes).toContain(DIALOG_VIEWPORT_GUTTER);
  });

  it('CONTROL: full keeps its own 95vw and default reads no gutter', async () => {
    const full = await open({ size: 'full' });
    expect(full).toContain('sm:max-w-[95vw]');
    expect(full).toContain('sm:w-full');
    expect(full).not.toContain(DIALOG_VIEWPORT_GUTTER);
    cleanup();
    const plain = await open({});
    expect(plain).not.toContain(DIALOG_VIEWPORT_GUTTER);
  });

  it('CONTROL: a side placement is a sheet and reads no gutter', async () => {
    const classes = await open({ size: 'xl', placement: 'side' });
    expect(classes).toContain('sm:max-w-3xl');
    expect(classes).not.toContain(DIALOG_VIEWPORT_GUTTER);
  });
});

describe('the side a sheet opens from (objectstack#45420)', () => {
  // `SheetContent`'s `right` is the end of the page (`end-0`), `left` its start (`start-0`).
  it.each([
    ['en', undefined, 'end-0'],
    ['en', 'right', 'end-0'],
    ['en', 'left', 'start-0'],
    ['ar', undefined, 'end-0'],
    // A side the action names stays that side: in Arabic the right is the start.
    ['ar', 'right', 'start-0'],
    ['ar', 'left', 'end-0'],
  ])('%s, side %s: %s', async (language, side, expected) => {
    expect(await open({ placement: 'side', side }, language)).toContain(expected);
  });
});
