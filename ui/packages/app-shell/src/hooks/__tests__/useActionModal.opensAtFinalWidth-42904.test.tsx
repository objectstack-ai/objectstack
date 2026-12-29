/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42904 — a create or edit an action opens is at its final width
 * from the first paint. The hook holds the object's definition and hands it to
 * the dialog, which used to open narrow and widen when the form's own schema
 * read answered. That read is held open here until the test releases it.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { useActionModal } from '../useActionModal';

// Loaded here, at collection, so no timed case pays for the first load.
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-form';

registerAllFields();
afterEach(cleanup);

const EIGHT = {
  name: 'case',
  label: 'Case',
  fields: Object.fromEntries(['name', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((n) => [n, { type: 'text', label: n }])),
};

const metadata: any = {
  apps: [], objects: [EIGHT], dashboards: [], reports: [], pages: [],
  loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
  getTypeStatus: () => 'ready',
};

type Handler = (schema: unknown) => Promise<unknown>;

function Harness({ dataSource, onReady }: { dataSource: unknown; onReady: (h: Handler) => void }) {
  const { modalHandler, modalElement } = useActionModal(dataSource);
  React.useEffect(() => onReady(modalHandler), [onReady, modalHandler]);
  return <>{modalElement}</>;
}

describe('an action-opened record dialog opens at its final width (objectstack#42904)', () => {
  it.each([
    ['a create', { objectName: 'case', mode: 'create' }],
    ['an edit', { objectName: 'case', mode: 'edit', recordId: 'c1' }],
  ])('%s of eight fields', async (_label, descriptor) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const dataSource = {
      getObjectSchema: async () => { await held; return EIGHT; },
      find: async () => ({ data: [], total: 0 }),
      findOne: async () => ({ id: 'c1', name: 'One' }),
    };
    let handler: Handler | null = null;
    render(
      <MetadataCtx.Provider value={metadata}>
        <Harness dataSource={dataSource} onReady={(h) => { handler = h; }} />
      </MetadataCtx.Provider>,
    );
    await act(async () => { void handler!(descriptor); });

    const opening = await screen.findByRole('dialog');
    expect(opening.querySelector('[name="name"]')).toBeNull();
    expect(opening.className).toContain('sm:max-w-5xl');

    await act(async () => { release(); });
    await waitFor(() => expect(opening.querySelector('[name="name"]')).not.toBeNull());
    expect(opening.className).toContain('sm:max-w-5xl');
  });
});
