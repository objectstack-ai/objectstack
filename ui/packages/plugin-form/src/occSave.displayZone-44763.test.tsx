/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44763 — the Save conflict dialog names the other save's time in
 * the display zone, the zone a `datetime` cell on the page behind it renders
 * in. It used to read the browser's clock, hours away from the page's.
 *
 *  - display zone declared: that zone, in a browser of any zone;
 *  - a version with no zone mark: UTC, as the server reads it, never the
 *    browser's local time;
 *  - a version that names no time: no time line.
 *
 * The browser-zone blocks run on the forks pool only, driven by
 * `scripts/__tests__/date-only-zone-pins-10183.test.ts`, which explains why a
 * `TZ` written in the normal run does not move the zone.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { formatDateTime } from '@object-ui/core';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { useOccSave } from './occSave';

const DRIVEN = process.env.OBJECTUI_DATE_ZONE_CHILD === '1';

const WEST = 'America/Los_Angeles';
const EAST = 'Asia/Shanghai';

/** 5:30 pm on March 3rd in the west, 9:30 am on the 4th in the east. */
const INSTANT = '2020-03-04T01:30:00.000Z';
const FACE: Record<string, string> = {
  [WEST]: 'Mar 3, 2020 5:30 pm',
  [EAST]: 'Mar 4, 2020 9:30 am',
};

/** One instant, in each spelling a version arrives in. */
const SHAPES: Array<[string, string]> = [
  ['the wire shape, marked UTC', INSTANT],
  ['no zone mark, a space', '2020-03-04 01:30:00.000'],
  ['no zone mark, a T', '2020-03-04T01:30:00'],
  ['an offset', '2020-03-03T20:30:00-05:00'],
];

/** The zone this worker came with, handed back: the next file may share it. */
const SUITE_TZ = process.env.TZ;

afterEach(() => {
  cleanup();
  if (DRIVEN) process.env.TZ = SUITE_TZ;
});

/** One refused save, whose 409 names `version`. */
function Conflict({ version }: { version: string }) {
  const { saveWithOcc, conflictDialog } = useOccSave();
  // One save, one conflict: the ref keeps a re-render from saving twice.
  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    const refusal = Object.assign(new Error('Record was modified by another user'), {
      code: 'CONCURRENT_UPDATE',
      currentVersion: version,
    });
    void saveWithOcc({
      dataSource: { update: vi.fn().mockRejectedValue(refusal) },
      objectName: 'device',
      recordId: 'r1',
      payload: { name: 'Mine' },
      baseRecord: { updated_at: '2020-03-04T01:00:00.000Z' },
    });
  }, [saveWithOcc]);
  return <>{conflictDialog}</>;
}

const renderConflict = (version: string, timezone?: string) =>
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US', timezone }}>
        <Conflict version={version} />
      </LocalizationProvider>
    </I18nProvider>,
  );

const flat = (text: string | null) => (text ?? '').replace(/\s+/g, ' ');

/** What must hold in a browser of any zone. `browser` is entered per case. */
function displayZoneCases(browser?: string): void {
  describe.each([WEST, EAST])('workspace in %s', (workspace) => {
    it.each(SHAPES)('%s', async (_shape, version) => {
      if (browser) process.env.TZ = browser;
      renderConflict(version, workspace);
      const line = await screen.findByText(/Their save: /);
      await waitFor(() => expect(flat(line.textContent)).toBe(`Their save: ${FACE[workspace]}`));
      // The characters the page's own `datetime` cell draws for that save.
      expect(flat(formatDateTime(INSTANT, { locale: 'en-US', style: 'compact' }))).toBe(FACE[workspace]);
    });
  });
}

describe("the conflict dialog's time in the display zone (objectstack#44763)", () => {
  displayZoneCases();

  it('shows no time for a version that names none', async () => {
    renderConflict('v7', WEST);
    await screen.findByText('Save conflict');
    expect(screen.queryByText(/Their save: /)).toBeNull();
  });
});

describe.runIf(DRIVEN).each([WEST, EAST])("the conflict dialog's time, browser in %s (objectstack#44763)", (browser) => {
  it('rig: the zone really moved', () => {
    process.env.TZ = browser;
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(browser);
  });

  displayZoneCases(browser);

  it.each(SHAPES)('no zone declared: the browser zone, %s', async (_shape, version) => {
    process.env.TZ = browser;
    renderConflict(version);
    const line = await screen.findByText(/Their save: /);
    expect(flat(line.textContent)).toBe(`Their save: ${FACE[browser]}`);
  });
});
