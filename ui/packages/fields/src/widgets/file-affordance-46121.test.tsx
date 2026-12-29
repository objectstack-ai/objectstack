/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#46121 — where a file value's link leads when it is opened as a link. */
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

const { state } = vi.hoisted(() => ({ state: { restricted: undefined as boolean | undefined } }));
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return { ...actual, usePermissions: () => ({ ...actual.usePermissions(), fileDownloadsRestricted: state.restricted }) };
});

import { FileValueAffordance } from './file-affordance';
import { FilePreviewHostContext } from './filePreviewHost';

const URL = '/api/v1/storage/files/f1';
function link(marked: boolean) {
  render(
    <FilePreviewHostContext.Provider value={{ marked, pageHref: (file) => `/files/${file.id}` }}>
      <FileValueAffordance view={{ id: 'f1', name: 'a.pdf', url: URL } as never} fallback="-" />
    </FilePreviewHostContext.Provider>,
  );
  return screen.getByRole('link', { name: 'a.pdf' });
}
beforeEach(() => {
  state.restricted = undefined;
});

describe('FileValueAffordance — the link (objectstack#46121)', () => {
  it('leads to the file itself where nothing restricts or marks it', () => {
    expect(link(false)).toHaveAttribute('href', URL);
  });
  it('leads to the host\'s page on a marked screen', () => {
    expect(link(true)).toHaveAttribute('href', '/files/f1');
  });
  it('leads to the host\'s page where downloads are restricted', () => {
    state.restricted = true;
    expect(link(false)).toHaveAttribute('href', '/files/f1');
  });
});
