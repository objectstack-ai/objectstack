// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44830 — the declared book form over stored values its boxes
 * cannot write.
 *
 * Pins:
 *  - a group whose `pages` hold a node (`{ doc, label }`, `{ href, label }`)
 *    opens, shows the list whole and keeps it, read-only included;
 *  - names are tags, and an emptied list leaves the group, so its name pattern
 *    counts again;
 *  - an audience or an `include` stored as an object keeps its own box and is
 *    not rewritten by an edit beside it.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@object-ui/plugin-detail';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from './SchemaForm';

afterEach(cleanup);

type Json = Record<string, any>;
const SCHEMA = z.toJSONSchema(getMetadataTypeSchema('book')!, { unrepresentable: 'any' });

/** The form over a draft it owns; the result reads what a save would send. */
function mount(group: Json, book: Json = {}, readOnly = false) {
  let draft: Json = { name: 'guide', label: 'Guide', groups: [{ key: 'start', label: 'Start', ...group }], ...book };
  function Host() {
    const [value, setValue] = React.useState(draft);
    draft = value;
    return (
      <SchemaForm schema={SCHEMA as never} form={METADATA_FORM_REGISTRY.book as never} value={value} readOnly={readOnly} onChange={(v) => setValue(v as Json)} />
    );
  }
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: /^#1 — Start/ }));
  return () => JSON.parse(JSON.stringify(draft)) as Json;
}

const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the book form over stored values (objectstack#44830)', () => {
  it.each([
    ['a node after a name', ['---', { doc: 'crm_intro', label: 'Read me' }], false],
    ['a node before a name', [{ doc: 'crm_intro', label: 'Read me' }, 'crm_setup'], false],
    ['a node, read-only', ['crm_setup', { href: 'https://example.com', label: 'Site' }], true],
  ])('⭐ %s: the group opens and its list is shown whole', (_name, pages, readOnly) => {
    const draft = mount({ pages }, {}, readOnly);
    expect(JSON.parse((screen.getByLabelText(/^Pages in this order/) as HTMLTextAreaElement).value)).toEqual(pages);
    if (!readOnly) type(/^Address/, 'handbook');
    expect(draft().groups[0].pages).toEqual(pages);
  });

  it('⭐ a list of nodes only is one row per node, and an edit keeps the rest', () => {
    const draft = mount({ pages: [{ doc: 'crm_intro', label: 'Read me' }] });
    fireEvent.click(screen.getByRole('button', { name: /^#1 — crm_intro/ }));
    fireEvent.change(screen.getByDisplayValue('Read me'), { target: { value: 'Start here' } });
    expect(draft().groups[0].pages).toEqual([{ doc: 'crm_intro', label: 'Start here' }]);
  });

  it('⭐ names are tags, and an emptied list leaves the group', () => {
    const draft = mount({ include: 'crm_guide_*' });
    const box = screen.getByLabelText(/^Pages in this order/);
    fireEvent.change(box, { target: { value: 'crm_intro' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(draft().groups[0].pages).toEqual(['crm_intro']);
    fireEvent.click(screen.getByRole('button', { name: /crm_intro/ }));
    expect(draft().groups[0]).toEqual({ key: 'start', label: 'Start', include: 'crm_guide_*' });
  });

  it('a list of plain names that holds an object is shown whole, never as text', () => {
    const schema = { type: 'object', properties: { tags: { type: 'array', items: { type: 'string' } } } };
    const tags = ['howto', { name: 'x' }];
    render(<SchemaForm schema={schema as never} form={{ sections: [{ fields: [{ field: 'tags', widget: 'string-tags' }] }] } as never} value={{ tags }} onChange={() => {}} />);
    expect(JSON.parse((screen.getByRole('textbox') as HTMLTextAreaElement).value)).toEqual(tags);
  });

  it('an audience and an include stored as objects are kept', () => {
    const stored = { audience: { permissionSet: 'crm_admin' } };
    const draft = mount({ include: { tag: 'howto' } }, stored);
    expect(screen.getByDisplayValue('crm_admin')).toBeInTheDocument();
    expect(screen.getByDisplayValue('howto')).toBeInTheDocument();
    type(/^Address/, 'handbook');
    expect(draft()).toMatchObject({ ...stored, slug: 'handbook', groups: [{ include: { tag: 'howto' } }] });
  });
});
