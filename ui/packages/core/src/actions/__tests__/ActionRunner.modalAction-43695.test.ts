/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43695 — the modal handler is handed the action beside its
 * target. The target is a bare page name, which two installed packages may
 * both ship; the action says which of them it belongs to.
 */

import { describe, expect, it, vi } from 'vitest';
import { ActionRunner, type ModalHandler } from '../ActionRunner';

describe('ActionRunner — a modal action reaches the modal handler (objectstack#43695)', () => {
  it('hands over the action with the package it was served from', async () => {
    const handler = vi.fn<ModalHandler>(async () => ({ success: true }));
    const runner = new ActionRunner({});
    runner.setModalHandler(handler);
    const action = { name: 'print', type: 'modal', target: 'document', _packageId: 'com.acme.sales' };
    await runner.execute(action);
    expect(handler).toHaveBeenCalledTimes(1);
    const [schema, , handed] = handler.mock.calls[0];
    expect(schema).toBe('document');
    expect(handed).toMatchObject(action);
  });

  it('still serves a handler that takes the target and the context alone', async () => {
    const runner = new ActionRunner({ record: { id: 'r1' } });
    runner.setModalHandler(async (schema, context) => ({ success: true, data: { schema, id: context.record?.id } }));
    expect(await runner.execute({ type: 'modal', target: 'document' })).toMatchObject({
      success: true,
      data: { schema: 'document', id: 'r1' },
    });
  });
});
