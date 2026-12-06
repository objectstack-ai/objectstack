// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The view anchor's create form shows the list layout picker, and no family or
 * form-layout picker (ADR-0159 D7).
 *
 * Until `@objectstack/spec` 19 the create schema carried a `viewKind` picker
 * and gated two layout pickers on it through `visibleWhen` (objectui#12696). A
 * view item is a list now, so the family and the form layout left the schema
 * and the list layout picker is ungated. This renders the REAL registered
 * create schema (not a hand-written mirror), for a fresh draft and for one
 * that still names the retired family: if a form layout picker comes back, or
 * the list one is gated on a family again, these go red.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
// `SchemaForm` reaches `celAuthoring`'s dynamic `@objectstack/lint` import and
// the anchors a dynamic `@object-ui/plugin-detail` one; their first load is
// paid here, at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';
import { SchemaForm } from './SchemaForm';
import { registerBuiltinAnchors } from './anchors';
import { getMetadataResource } from './registry';
import { localizeCreateSchema } from './create-form-locale';

registerBuiltinAnchors();
afterEach(cleanup);

/**
 * The create schema as the create page draws it: its words are the Studio
 * catalogue's, laid on by `localizeCreateSchema` (objectstack#39710), here in
 * English.
 */
function viewCreateSchema(): Record<string, unknown> {
  const schema = getMetadataResource('view')?.createSchema;
  if (!schema) throw new Error('view resource must define createSchema');
  return localizeCreateSchema('view', schema, 'en') as Record<string, unknown>;
}

describe('view create form — the list layout picker only (objectui#12696, ADR-0159 D7)', () => {
  it('a fresh draft shows the list layout picker and no form one', () => {
    render(<SchemaForm schema={viewCreateSchema()} value={{}} onChange={() => {}} />);
    expect(screen.getByText('List layout')).toBeInTheDocument();
    expect(screen.queryByText('Form layout')).not.toBeInTheDocument();
  });

  it('a list draft shows the list layout picker and no form one', () => {
    render(<SchemaForm schema={viewCreateSchema()} value={{ viewKind: 'list' }} onChange={() => {}} />);
    expect(screen.getByText('List layout')).toBeInTheDocument();
    expect(screen.queryByText('Form layout')).not.toBeInTheDocument();
  });

  it('a draft that still names the retired form family shows the list layout picker, and no form one', () => {
    render(<SchemaForm schema={viewCreateSchema()} value={{ viewKind: 'form' }} onChange={() => {}} />);
    expect(screen.getByText('List layout')).toBeInTheDocument();
    expect(screen.queryByText('Form layout')).not.toBeInTheDocument();
  });
});
