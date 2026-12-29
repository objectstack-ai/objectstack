/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11253 — a stored `radio` with no options, which this page carries
 * through unedited, holds every save from it, and the page names the field.
 *
 * `radio` is outside the Field Designer's vocabulary, so `MetadataFieldsPage`
 * re-emits a stored one verbatim on every save (objectui#8060). Since the object
 * write guard holds a choice field with no option source (the objectui half of
 * the ruling on objectstack#20827), such a field now holds EVERY save from this
 * page, including an edit to an unrelated field. The remedy is not on this page:
 * the carried-through section already points the author to metadata-admin.
 *
 * Driven like the census suite beside it: the REAL page, a REAL
 * `MetadataClient` over a fetch double, and the captured PUTs. `FieldDesigner`
 * is the only double, a prop recorder, so the read / partition / merge / save
 * chain and the door guard all run for real. The control is the same page with
 * the radio carrying one option, observed to save.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MetadataClient } from '@object-ui/data-objectstack';
import type { DesignerFieldDefinition } from '@object-ui/types';

interface RecordedDesignerProps {
  fields: DesignerFieldDefinition[];
  onFieldsChange?: (fields: DesignerFieldDefinition[]) => void;
}

let designerProps: RecordedDesignerProps | null = null;

vi.mock('./FieldDesigner', () => ({
  FieldDesigner: (props: RecordedDesignerProps) => {
    designerProps = props;
    return null;
  },
}));

import { MetadataFieldsPage } from './MetadataFieldsPage';

/**
 * objectstack#30786 — the page takes its edit base off the layered read
 * (`GET …/layers`, `overlay ?? code`), not the served item read, so this double
 * answers that read: the item it used to serve becomes the `code` layer (and
 * `effective`), beside the same envelope carriers.
 */
function servedAsLayers({ item, ...carriers }: { item: unknown } & Record<string, unknown>) {
  return { ...carriers, code: item, overlay: null, effective: item };
}

let puts: Array<{ url: string; body: { fields: Record<string, Record<string, unknown>> } }> = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function realClient(fields: Record<string, Record<string, unknown>>): MetadataClient {
  const body = { name: 'showcase_project', label: 'Project', fields: { name: { type: 'text', label: 'Name' }, ...fields } };
  return new MetadataClient({
    baseUrl: 'http://localhost:3000',
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if ((init?.method ?? 'GET').toUpperCase() === 'PUT') {
        puts.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
        return json({ success: true, name: 'showcase_project' });
      }
      if (/\/meta\/object\/showcase_project\/layers(\?|$)/.test(url)) {
        return json(servedAsLayers({ type: 'object', name: 'showcase_project', item: body }));
      }
      return json({ items: [] });
    }) as unknown as typeof fetch,
  });
}

// The page's first load makes this file's first `layered()` read, and the first
// one in a file also loads the answer schemas, the `@objectstack/spec/api`
// graph, through `import()`. Make it once here, at module scope, so no case
// pays for that load inside `waitFor`'s 1 s (ui/AGENTS.md 测试纪律).
await realClient({}).layered('object', 'showcase_project');

/** Mount the page over a stored object, then relabel ONLY the unrelated `name` field. */
async function relabelUnrelatedField(stored: Record<string, Record<string, unknown>>): Promise<void> {
  render(<MetadataFieldsPage objectName="showcase_project" client={realClient(stored)} />);
  await waitFor(() => expect(designerProps).not.toBeNull());
  const next = designerProps!.fields.map((f) => (f.name === 'name' ? { ...f, label: 'Renamed by the author' } : f));
  await act(async () => {
    designerProps!.onFieldsChange!(next);
  });
}

beforeEach(() => {
  puts = [];
  designerProps = null;
});

afterEach(() => {
  cleanup();
  designerProps = null;
});

describe('MetadataFieldsPage — a stored option-less radio holds the save (objectui#11253)', () => {
  it('holds an unrelated edit, names the field, and the page points to metadata-admin', async () => {
    await relabelUnrelatedField({ vote: { type: 'radio', label: 'Vote' } });

    const banner = await screen.findByTestId('metadata-fields-page-error');
    expect(banner).toHaveTextContent(/`vote` is a `radio` with no options/);
    expect(puts).toEqual([]);
    // The field is carried through unedited here, and the only remedy is where
    // the page's own carried-through section already sends the author.
    expect(screen.getByTestId('metadata-fields-page-preserved-vote')).toBeTruthy();
    expect(screen.getByTestId('metadata-fields-page-preserved')).toHaveTextContent(/Use metadata-admin to change them/);
  });

  it('CONTROL — the same radio with one option saves, carried through with its option', async () => {
    await relabelUnrelatedField({ vote: { type: 'radio', label: 'Vote', options: [{ label: 'Yes', value: 'yes' }] } });

    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0].body.fields.vote).toEqual({ type: 'radio', label: 'Vote', options: [{ label: 'Yes', value: 'yes' }] });
    expect(puts[0].body.fields.name).toEqual(expect.objectContaining({ label: 'Renamed by the author' }));
    expect(screen.queryByTestId('metadata-fields-page-error')).toBeNull();
  });
});
