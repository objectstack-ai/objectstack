/**
 * objectstack#39475 — a grid over an object offers Export unasked. The dev
 * row-action page composes three object grids to pin row actions only, so the
 * node it builds declares `exportOptions: { formats: [] }` and none of them
 * draws an Export entry. The rows are read first, so the absence is of drawn
 * grids.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { DevRowActions } from './DevRowActions';

describe('DevRowActions.exportOff-39475', () => {
  it('none of the dev page grids draws an Export entry', () => {
    render(<DevRowActions />);
    expect(screen.getByTestId('grid-default')).toHaveTextContent('hotcrm-fix-verify');
    expect(screen.getByTestId('grid-wide')).toHaveTextContent('hotcrm-fix-verify');
    expect(screen.queryAllByRole('button', { name: /^export$/i })).toHaveLength(0);
  });
});
