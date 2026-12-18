// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41761 — a saved view's Details form, drawn against the schema
 * and form the server serves for `view`.
 *
 * A stored view is a ViewItem (`{ name, object, viewKind, label, config }`).
 * The served form names the list BODY's keys; the served schema, resolved
 * against the stored item, is the envelope. Drawn flat, the body rows were
 * dropped with a "missing from schema" notice. Pinned here:
 *
 *  1. the served pair still reproduces the defect on the plain form (control);
 *  2. the view's Details form draws every row the served form names, with the
 *     stored values, and no "missing from schema" notice;
 *  3. a body row writes into `config`, an envelope row onto the item, and the
 *     body keeps its own copy of an envelope key;
 *  4. issues reach the row that edits their path, reported under that path.
 */

import { useState } from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { z } from 'zod';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { SchemaForm, type SchemaFormIssue } from './SchemaForm';
import { ResourceDetailsForm, detailsBodyFace, type DetailsBodyBinding } from './ResourceDetailsForm';
import { resolveResourceConfig } from './registry';
// The view entry's registration (its `detailsBody`) lives here.
import '../../services/builtinComponents';
// The form reaches these behind dynamic imports (the tool-binding widget, the
// CEL condition builder and its return-type inference); paid here at
// collection, never inside a case's clock.
import '@objectstack/metadata-core';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
// Reached through the registration import above (the expression provider's
// permission evaluator); paid at collection like the three above.
import '@objectstack/formula/eval-permissions';

afterEach(cleanup);

type JsonNode = Record<string, any>;

/** The `/meta/types` derivation's first attempt, which is what `view` is served from. */
const servedSchema = z.toJSONSchema(getMetadataTypeSchema('view') as unknown as z.ZodType, {
  unrepresentable: 'any',
}) as JsonNode;
const servedForm = (METADATA_FORM_REGISTRY as Record<string, any>).view;
const formFields: string[] = servedForm.sections.flatMap((s: any) => s.fields.map((f: any) => f.field));

const storedItem = (): Record<string, unknown> => ({
  name: 'areas_task.area_demo_list',
  object: 'areas_task',
  viewKind: 'list',
  label: 'Area demo list',
  config: {
    label: 'Body label',
    type: 'grid',
    data: { provider: 'object', object: 'areas_task' },
    columns: [{ field: 'title' }, { field: 'status' }],
    sort: [{ field: 'title', order: 'asc' }],
    description: 'Demo list for the areas package',
    searchableFields: ['title'],
  },
});

const MISSING = /declared in form layout but missing from schema/;
const missingRows = () => screen.queryAllByText(MISSING).map((n) => n.textContent ?? '');

const binding = (): DetailsBodyBinding => {
  const b = resolveResourceConfig('view').detailsBody;
  expect(b, 'the view entry declares its details body').toBeDefined();
  return b!;
};

function Harness(props: { issues?: SchemaFormIssue[]; onItem?: (v: Record<string, unknown>) => void; onInline?: (s: ReadonlySet<string>) => void }) {
  const [item, setItem] = useState(storedItem);
  return (
    <ResourceDetailsForm
      body={binding()}
      schema={servedSchema}
      form={servedForm}
      value={item}
      issues={props.issues}
      onInlineIssueFieldsChange={props.onInline}
      onChange={(next) => {
        setItem(next);
        props.onItem?.(next);
      }}
    />
  );
}

describe('saved view Details form against the served view schema (objectstack#41761)', () => {
  it('control: the plain form over the served pair drops the body rows', () => {
    expect(servedSchema.properties, 'the served view schema is a top-level union').toBeUndefined();
    render(<SchemaForm schema={servedSchema} form={servedForm} value={storedItem()} onChange={() => {}} />);
    const missing = missingRows();
    for (const key of ['description', 'type', 'data', 'columns', 'filter', 'sort', 'searchableFields']) {
      expect(missing.some((t) => t.includes(`Field ${key} `)), key).toBe(true);
    }
  });

  it('declares every row the served form names on the face it draws', () => {
    const face = detailsBodyFace(servedSchema, storedItem(), binding());
    expect(face).toBeDefined();
    const declared = Object.keys(face!.schema.properties);
    expect(formFields.filter((f) => !declared.includes(f))).toEqual([]);
    expect(face!.value.label, 'the envelope label is the one drawn').toBe('Area demo list');
  });

  it('draws the body rows with their stored values and no missing-schema notice', () => {
    render(<Harness />);
    expect(missingRows()).toEqual([]);
    expect(screen.getByDisplayValue('areas_task.area_demo_list')).toBeTruthy();
    expect(screen.getByDisplayValue('Area demo list')).toBeTruthy();
    expect(screen.getByDisplayValue('Demo list for the areas package')).toBeTruthy();
  });

  it('writes a body row into config and an envelope row onto the item', () => {
    let last: Record<string, unknown> = {};
    render(<Harness onItem={(v) => (last = v)} />);
    fireEvent.change(screen.getByDisplayValue('Demo list for the areas package'), { target: { value: 'Edited' } });
    const config = last.config as Record<string, unknown>;
    expect(config.description).toBe('Edited');
    expect('description' in last).toBe(false);
    expect(config.columns).toEqual([{ field: 'title' }, { field: 'status' }]);
    expect(last.viewKind).toBe('list');
    expect(last.object).toBe('areas_task');

    fireEvent.change(screen.getByDisplayValue('Area demo list'), { target: { value: 'Renamed' } });
    expect(last.label).toBe('Renamed');
    expect((last.config as Record<string, unknown>).label, 'the body keeps its own label').toBe('Body label');
    expect((last.config as Record<string, unknown>).description).toBe('Edited');
  });

  it('draws an issue on the row that edits its path and reports that path as drawn', () => {
    let drawn: ReadonlySet<string> = new Set();
    render(
      <Harness
        issues={[
          { path: 'config.description', message: 'Description issue here' },
          { path: 'label', message: 'Label issue here' },
          { path: 'viewKind', message: 'Envelope-only issue' },
        ]}
        onInline={(s) => (drawn = s)}
      />,
    );
    expect(screen.getByText('Description issue here')).toBeTruthy();
    expect(screen.getByText('Label issue here')).toBeTruthy();
    expect(screen.queryByText('Envelope-only issue')).toBeNull();
    expect(drawn.has('config.description')).toBe(true);
    expect(drawn.has('label')).toBe(true);
    expect(drawn.has('description')).toBe(false);
    expect(drawn.has('viewKind')).toBe(false);
  });

  it('an item without a body object draws the plain form', () => {
    const { name, label } = storedItem() as { name: string; label: string };
    expect(detailsBodyFace(servedSchema, { name, label }, binding())).toBeUndefined();
  });
});
