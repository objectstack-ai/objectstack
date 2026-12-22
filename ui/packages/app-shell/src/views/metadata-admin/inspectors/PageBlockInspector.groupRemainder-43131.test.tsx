// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43131 — the block designer has no control for a section's
 * `group`, so a stored `{ group: '*' }` (the rest of the object's fields) is a
 * row it must carry through: every edit of the block around it commits the row
 * as it was stored, and the committed page still parses.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { ComponentPropsMap, PageSchema } from '@objectstack/spec/ui';
// Loaded at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

// The inspector's field pickers fetch on mount; answered here so nothing
// escapes to the network (the stub of the sibling suites, objectui#4697).
const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]), withPreviewDrafts() { return this; } },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { PageBlockInspector } from './PageBlockInspector';

afterEach(cleanup);

const SECTIONS = [{ name: 'contact', label: 'Contact info', fields: ['first_name'] }, { group: '*' }];

function renderInspector() {
  const onPatch = vi.fn();
  render(
    <PageBlockInspector
      type="page"
      name="contact_record"
      draft={PageSchema.parse({
        name: 'contact_record',
        label: 'Contact',
        type: 'record',
        object: 'contact',
        template: 'default',
        regions: [{ name: 'main', components: [{ type: 'record:details', id: 'b1', properties: { sections: SECTIONS } }] }],
      }) as unknown as Record<string, unknown>}
      selection={{ kind: 'block', id: 'regions[0].components[0]' }}
      onPatch={onPatch}
      onClearSelection={() => {}}
      readOnly={false}
      locale={'en-US' as never}
    />,
  );
  return () => (onPatch.mock.calls.at(-1)![0] as any).regions[0].components[0].properties.sections as unknown[];
}

describe("PageBlockInspector keeps a stored { group: '*' } section", () => {
  it('when another section is edited', () => {
    const committed = renderInspector();
    fireEvent.change(screen.getByDisplayValue('Contact info'), { target: { value: 'Contact' } });
    expect(committed()).toEqual([{ ...SECTIONS[0], label: 'Contact' }, { group: '*' }]);
    expect(ComponentPropsMap['record:details'].safeParse({ sections: committed() }).success).toBe(true);
  });

  it('when a section before it is removed', () => {
    const committed = renderInspector();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove item' })[0]);
    expect(committed()).toEqual([{ group: '*' }]);
  });
});
