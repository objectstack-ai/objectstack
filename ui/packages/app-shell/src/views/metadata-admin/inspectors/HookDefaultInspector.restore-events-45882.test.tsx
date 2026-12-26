// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45882 — a hook may run before and after a recycle-bin restore,
 * so the inspector offers both events, and a tick stores the event's name.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
// The inspector's fields load these on first use; paid here, at collection, not inside a case.
import '@objectstack/metadata-core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { HookEvent } from '@objectstack/spec/data';

const state = vi.hoisted(() => {
  const metadataClient: Record<string, unknown> = { get: vi.fn(async () => undefined), list: vi.fn(async () => []) };
  metadataClient.withPreviewDrafts = () => metadataClient;
  return { metadataClient };
});
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { HookDefaultInspector } from './HookDefaultInspector';

afterEach(cleanup);

describe('HookDefaultInspector — the restore events (objectstack#45882)', () => {
  it.each(['beforeRestore', 'afterRestore'])('offers %s, an event a hook may list', (event) => {
    const onPatch = vi.fn();
    render(
      <HookDefaultInspector
        type="hook"
        name="unique_rule"
        draft={{ name: 'unique_rule', object: 'contact', events: ['beforeInsert'] }}
        onPatch={onPatch}
        readOnly={false}
        locale={'en-US' as never}
      />,
    );
    fireEvent.click(screen.getByLabelText(event));
    expect(onPatch).toHaveBeenCalledWith({ events: ['beforeInsert', event] });
    expect(HookEvent.options).toContain(event);
  });
});
