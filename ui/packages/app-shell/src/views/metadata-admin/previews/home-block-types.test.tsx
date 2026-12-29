// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home in the page editor (objectstack#46560): its blocks are
 * drawn by the home alone, so the canvas names each one, and "Add block" gives
 * back the ones the page lost.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { WORKBENCH_HOME_BLOCK_TYPES } from '../../../console/workbench/workbenchHomeBlocks';
import { t } from '../i18n';
import { PageBlockCanvas } from './PageBlockCanvas';
import { PagePreview } from './PagePreview';
import { HOME_BLOCK_META, offeredHomeBlocks } from './home-block-types';
// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

afterEach(cleanup);

const home = (...types: string[]) => ({
  name: 'workbench_home',
  type: 'home',
  regions: [{ name: 'main', components: types.map((type) => ({ type, properties: {} })) }],
});

describe('the workbench home in the page editor', () => {
  it('knows exactly the blocks the home draws, each with a name', () => {
    expect(Object.keys(HOME_BLOCK_META).sort()).toEqual([...WORKBENCH_HOME_BLOCK_TYPES].sort());
    for (const { labelKey } of Object.values(HOME_BLOCK_META)) {
      expect(t(labelKey, 'en')).not.toBe(labelKey);
    }
  });

  it('offers the missing home blocks on the home, and none on another page', () => {
    expect(offeredHomeBlocks(home(...WORKBENCH_HOME_BLOCK_TYPES))).toEqual([]);
    expect(offeredHomeBlocks(home('workbench:greeting'))).not.toContain('workbench:greeting');
    expect(offeredHomeBlocks({ name: 'workbench_home', regions: [] })).toHaveLength(WORKBENCH_HOME_BLOCK_TYPES.length);
    expect(offeredHomeBlocks({ name: 'other', regions: [{ name: 'main', components: [{ type: 'page:card' }] }] })).toEqual([]);
  });

  it('names a home block on the canvas and adds a missing one back', () => {
    const onPatch = vi.fn();
    render(<PageBlockCanvas draft={home('workbench:greeting') as never} onPatch={onPatch} locale="en" />);
    expect(screen.getByTestId('home-block-card')).toHaveTextContent('Greeting');
    expect(screen.queryByText(/Unknown component type/)).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Add block' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /workbench:tasks/ }));
    expect(onPatch.mock.calls[0][0].regions[0].components.map((c: { type: string }) => c.type)).toEqual([
      'workbench:greeting',
      'workbench:tasks',
    ]);
  });

  it('shows the same cards where the page is only read', () => {
    render(<PagePreview type="page" name="workbench_home" draft={home('workbench:activity') as never} locale="en" />);
    expect(screen.getByTestId('home-block-card')).toHaveTextContent('Activity feed');
    expect(screen.queryByRole('button', { name: 'Add block' })).not.toBeInTheDocument();
  });
});
