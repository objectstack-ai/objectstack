/**
 * From 640 to 767 px the phone's page bar names the list, so the page's own
 * row, where it holds the name alone, is not drawn there (objectstack#46632).
 * happy-dom lays nothing out: the case reads the breakpoint class.
 */
import '@objectstack/formula/eval-permissions';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ObjectViewPageHeader } from '../objectViewPageHeader';

const row = (hosted: boolean) => {
  const props = { objectDef: { name: 'task', label: 'Task' }, objectPluralLabel: () => 'Tasks', t: (key: string) => key, actions: {}, foldedHeaderActions: undefined } as any;
  const { container } = render(<MemoryRouter><ObjectViewPageHeader {...props} hosted={hosted} /></MemoryRouter>);
  expect(container.querySelector('h1')).toHaveTextContent('Tasks');
  return container.firstElementChild!;
};

describe('the list page names its object once (objectstack#46632)', () => {
  it('draws a row that holds the name alone from 768 px up', () => {
    expect(row(true)).toHaveClass('hidden', 'md:block');
    expect(row(true)).not.toHaveClass('sm:block');
  });

  it('keeps a row that holds the page\'s acts from 640 px up', () => {
    expect(row(false)).toHaveClass('hidden', 'sm:block');
  });
});
