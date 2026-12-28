// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44676 — a text block's written side can be taken away again.
 *
 * A text block without `align` starts on the side its reader reads from; a
 * written side stays, in Arabic too (objectstack#45247). The Align list
 * offered only the three sides, so an author who had picked one could not go
 * back to the first state. Its first entry removes the key: the contract has no
 * empty value.
 */

// The source loads these on demand; loading them here keeps that out of a test's time limit.
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PageSchema } from '@objectstack/spec/ui';
import { PageBlockInspector } from './PageBlockInspector';
import type { MetadataInspectorProps } from '../inspector-registry';

vi.mock('../previews/useObjectFields', () => ({
  useObjectFields: () => ({ fields: [], loading: false, error: null }),
}));
// No object catalog: the Object picker falls back to its labelled text box.
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => ({ get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) }),
}));

afterEach(cleanup);

const BLOCK_PATH = 'regions[0].components[0]';

/** Author a page the way a user does, parse it with the spec, and hand the RESULT to the inspector. */
function pageDraft(block: Record<string, unknown>): Record<string, unknown> {
  return PageSchema.parse({
    name: 'home',
    label: 'Home',
    type: 'home',
    template: 'default',
    regions: [{ name: 'main', components: [{ id: 'b1', ...block }] }],
  }) as unknown as Record<string, unknown>;
}

function renderInspector(draft: Record<string, unknown>): Mock<MetadataInspectorProps['onPatch']> {
  const onPatch: Mock<MetadataInspectorProps['onPatch']> = vi.fn();
  render(
    <PageBlockInspector
      type="page"
      name="home"
      draft={draft}
      selection={{ kind: 'block', id: BLOCK_PATH }}
      onPatch={onPatch}
      onClearSelection={() => {}}
      readOnly={false}
      locale="en-US"
    />,
  );
  return onPatch;
}

/** The block as the inspector last wrote it (the patch is shallow: `{ regions }`). */
const committedBlock = (onPatch: Mock<MetadataInspectorProps['onPatch']>): Record<string, unknown> =>
  (onPatch.mock.calls.at(-1)![0] as { regions: Array<{ components: Array<Record<string, unknown>> }> }).regions[0]
    .components[0];

function pick(option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: 'Align' }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

const text = (properties: Record<string, unknown>) =>
  pageDraft({ type: 'element:text', properties: { content: 'Hello', ...properties } });

describe('the alignment of a text block (objectstack#44676)', () => {
  it('reads "Default" when no side is written', () => {
    renderInspector(text({}));
    expect(screen.getByRole('combobox', { name: 'Align' }).textContent).toBe('Default');
  });

  it('"Default" takes the written side away, and the page still parses', () => {
    const onPatch = renderInspector(text({ align: 'left' }));
    pick('Default');
    const block = JSON.parse(JSON.stringify(committedBlock(onPatch)));
    expect(block.properties).toEqual({ content: 'Hello' });
    expect(() => pageDraft(block)).not.toThrow();
  });

  it('control: a side is written as picked', () => {
    const onPatch = renderInspector(text({}));
    pick('Right');
    expect(committedBlock(onPatch).properties).toEqual({ content: 'Hello', align: 'right' });
  });
});
