/**
 * objectstack#42428 — `page:header` draws the record's name from the row a
 * list showed for it (`RecordContextValue.provisionalData`) while the record's
 * own read is out, marked provisional (`data-record-provisional`,
 * `aria-busy`); the loaded record replaces it and the mark goes. The header's
 * actions keep reading the loaded record only.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
// Registers `page:header` (its module registers on import).
import '../renderers/layout/containers';

function PageHeader({ schema }: { schema: any }) {
  const Component = ComponentRegistry.get('page:header');
  if (!Component) throw new Error('page:header not registered');
  // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered component (stable), not one created during render
  return <Component schema={schema} />;
}

const objectSchema = {
  name: 'account',
  label: 'Account',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' } },
};

const header = (props: { data?: any; provisionalData?: any }) => (
  <ActionProvider>
    <RecordContextProvider
      objectName="account"
      recordId="A1"
      data={props.data}
      provisionalData={props.provisionalData}
      objectSchema={objectSchema}
    >
      <PageHeader schema={{ type: 'page:header' }} />
    </RecordContextProvider>
  </ActionProvider>
);

describe('page:header — the list row names the record while it loads (#42428)', () => {
  it('draws the row\'s name at once, marked provisional', () => {
    const { container } = render(header({ provisionalData: { id: 'A1', name: 'Acme Corporation' } }));
    expect(screen.getByText('Acme Corporation')).toBeTruthy();
    const marked = container.querySelector('[data-record-provisional]');
    expect(marked).not.toBeNull();
    expect(marked!.getAttribute('aria-busy')).toBe('true');
  });

  it('the loaded record replaces the row and the mark goes', () => {
    const { container, rerender } = render(header({ provisionalData: { id: 'A1', name: 'Acme Corporation' } }));
    rerender(header({ data: { id: 'A1', name: 'Acme Corp (renamed)' }, provisionalData: null }));
    expect(screen.getByText('Acme Corp (renamed)')).toBeTruthy();
    expect(screen.queryByText('Acme Corporation')).toBeNull();
    expect(container.querySelector('[data-record-provisional]')).toBeNull();
  });

  it('a loaded record outranks a row handed beside it, unmarked', () => {
    const { container } = render(header({ data: { id: 'A1', name: 'Loaded' }, provisionalData: { id: 'A1', name: 'From list' } }));
    expect(screen.getByText('Loaded')).toBeTruthy();
    expect(screen.queryByText('From list')).toBeNull();
    expect(container.querySelector('[data-record-provisional]')).toBeNull();
  });

  it('CONTROL: with neither, no name and no mark', () => {
    const { container } = render(header({}));
    expect(screen.queryByText('Acme Corporation')).toBeNull();
    expect(container.querySelector('[data-record-provisional]')).toBeNull();
  });
});
