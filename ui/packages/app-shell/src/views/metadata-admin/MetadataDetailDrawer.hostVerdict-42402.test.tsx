// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The drawer forwards the hosting page's write verdict to the embedded item
 * editor (objectstack#42402, row 3).
 *
 * An embedded item (a validation rule in `object.validations`) is saved by a
 * PUT of its parent, so whether it can be saved is the parent's answer, which
 * only the hosting page has read. The drawer is the hop between the two.
 *
 * The Radix `Sheet` does not settle under this project's light DOM setup
 * (`EmbeddedItemEditor.preview.test.tsx` says how that was measured), so it is
 * replaced by plain elements here, and both editors are stand-ins that record
 * the props they were given.
 */

import '@testing-library/jest-dom/vitest';
// The source this file reaches loads these lazily: paid here, at collection,
// never inside a clocked case (`pnpm check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const seen = vi.hoisted(() => ({
  embedded: [] as Array<Record<string, unknown>>,
  page: [] as Array<Record<string, unknown>>,
}));

vi.mock('@object-ui/components', async (importOriginal) => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    ...(await importOriginal<typeof import('@object-ui/components')>()),
    Sheet: ({ open, children }: { open: boolean; children?: React.ReactNode }) =>
      open ? <div>{children}</div> : null,
    SheetContent: Pass,
    SheetHeader: Pass,
    SheetTitle: Pass,
    SheetDescription: Pass,
  };
});

vi.mock('./EmbeddedItemEditor', () => ({
  EmbeddedItemEditor: (props: Record<string, unknown>) => {
    seen.embedded.push(props);
    return <div data-testid="embedded-editor" />;
  },
}));

vi.mock('./ResourceEditPage', () => ({
  MetadataResourceEditPage: (props: Record<string, unknown>) => {
    seen.page.push(props);
    return <div data-testid="resource-page" />;
  },
}));

import { MetadataDetailDrawer } from './MetadataDetailDrawer';
import type { RelatedTarget } from './RelatedPanel';

afterEach(() => {
  cleanup();
  seen.embedded = [];
  seen.page = [];
});

const RULE_TARGET = {
  kind: 'embedded',
  parentType: 'object',
  parentName: 'showcase_project',
  embeddedPath: 'validations',
  itemName: 'end_after_start',
  editAs: 'validation',
  groupLabel: 'Validations',
  raw: { name: 'end_after_start', type: 'script' },
} as unknown as RelatedTarget;

function open(target: RelatedTarget, verdict: { parentReadOnly?: boolean; parentReadOnlyReason?: string }) {
  render(
    <MemoryRouter>
      <MetadataDetailDrawer
        target={target}
        onClose={() => {}}
        parentContext={{ type: 'object', name: 'showcase_project' }}
        {...verdict}
      />
    </MemoryRouter>,
  );
}

describe('the drawer hands the parent\'s write verdict to the embedded editor (objectstack#42402)', () => {
  it('forwards a read-only verdict and its reason', () => {
    open(RULE_TARGET, { parentReadOnly: true, parentReadOnlyReason: 'Locked by its package.' });
    const props = seen.embedded.at(-1)!;
    expect(props.readOnly).toBe(true);
    expect(props.readOnlyReason).toBe('Locked by its package.');
  });

  it('control: a writable parent reaches the editor as writable', () => {
    open(RULE_TARGET, { parentReadOnly: false });
    expect(seen.embedded.at(-1)!.readOnly).toBe(false);
  });

  it('a related metadata item keeps its own page, which reads its own verdict', () => {
    open(
      { kind: 'metadata', type: 'view', name: 'project_list' } as unknown as RelatedTarget,
      { parentReadOnly: true, parentReadOnlyReason: 'Locked by its package.' },
    );
    expect(seen.page).not.toHaveLength(0);
    expect(seen.page.at(-1)!).not.toHaveProperty('readOnly');
    expect(seen.embedded).toHaveLength(0);
  });
});
