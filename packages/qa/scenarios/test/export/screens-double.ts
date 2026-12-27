// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The screen checks' half of a browser session, for the exporter's tests: every page opens, every form is sent. */

import type { ScreenSession } from '../../src/export/screen-checks.js';
import type { CaptureScreenshots } from '../../src/export/screenshots.js';

export const SCREENS_PASS = [{ check: 'screen-open:app.entry', pass: true }];

/** A screenshot step that shoots nothing and whose screens pass: an export whose shots a test does not read. */
export const noShots: CaptureScreenshots = async () => ({ shots: [], skipped: [], screens: SCREENS_PASS });

export function openScreens(over: Partial<ScreenSession> = {}): ScreenSession {
  return {
    read: async () => ({ status: 200, notFound: [], errors: [], empty: false, text: 'a page' }),
    tiles: async () => [],
    create: async () => ({ problems: [], messages: [] }),
    ...over,
  };
}
