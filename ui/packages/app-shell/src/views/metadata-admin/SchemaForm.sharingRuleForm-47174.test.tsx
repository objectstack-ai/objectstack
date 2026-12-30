// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47174 — the declared sharing rule form, drawn over the served
 * schema.
 *
 * Studio drew the type from its JSON Schema, whose texts are English in every
 * language. Pins:
 *  - the choices the form offers are the ones the schema takes, so a recipient
 *    type added to the schema alone turns this red;
 *  - each of the two rows that belong to one recipient type is drawn for that
 *    type only, and a value left over from another type stays in sight;
 *  - no text of the schema is drawn.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@object-ui/plugin-detail';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen } from '@testing-library/react';
import { z } from 'zod';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from './SchemaForm';

afterEach(cleanup);

type Json = Record<string, unknown>;
interface Row { field: string; fields?: Row[]; options?: Array<{ value: string }> }
interface Node { enum?: string[]; const?: string; properties?: Record<string, Node> }

const SCHEMA = z.toJSONSchema(getMetadataTypeSchema('sharing_rule')!, { unrepresentable: 'any', io: 'input' }) as Node;
const ROWS = METADATA_FORM_REGISTRY.sharing_rule.sections!.flatMap((s) => s.fields) as unknown as Row[];
const RULE = { name: 'large_deals', type: 'criteria', object: 'deal', condition: 'record.amount > 1000', accessLevel: 'read' };

const REACH = /^Business unit reach/;
const COMPANY = /^Only within the record's company/;

const renderRule = (sharedWith: Json) =>
  render(
    <SchemaForm schema={SCHEMA as never} form={METADATA_FORM_REGISTRY.sharing_rule as never} value={{ ...RULE, sharedWith }} onChange={vi.fn()} />,
  );

describe('the sharing rule form over the served schema (objectstack#47174)', () => {
  it.each(['type', 'accessLevel', 'sharedWith.type', 'sharedWith.expandAs'])('the choices of `%s` are those the schema takes', (path) => {
    let rows = ROWS;
    let row: Row | undefined;
    let node: Node | undefined = SCHEMA;
    for (const key of path.split('.')) {
      row = rows.find((r) => r.field === key);
      rows = row?.fields ?? [];
      node = node?.properties?.[key];
    }
    const taken = node?.enum ?? [node?.const];
    expect(row?.options?.map((o) => o.value).sort()).toEqual([...taken].sort());
  });

  it('⭐ a position is asked about the company, and not about a business unit', () => {
    renderRule({ type: 'position', value: 'sales_rep' });
    expect(screen.getByText(COMPANY)).toBeInTheDocument();
    expect(screen.queryByText(REACH)).toBeNull();
  });

  it('⭐ a field on the record is asked about the business unit, and not about the company', () => {
    renderRule({ type: 'field', value: 'owning_unit' });
    expect(screen.getByText(REACH)).toBeInTheDocument();
    expect(screen.queryByText(COMPANY)).toBeNull();
  });

  it('a team is asked neither', () => {
    renderRule({ type: 'team', value: 'support' });
    expect(screen.queryByText(REACH)).toBeNull();
    expect(screen.queryByText(COMPANY)).toBeNull();
  });

  it('a value left over from another recipient type stays in sight', () => {
    renderRule({ type: 'team', value: 'support', expandAs: 'business_unit' });
    expect(screen.getByText(REACH)).toBeInTheDocument();
  });

  it('draws the words of the form, and none of the schema', () => {
    const { container } = renderRule({ type: 'field', value: 'owning_unit' });
    expect(container).toHaveTextContent('Only records that meet this condition are shared.');
    for (const text of ['Target Object Name', 'Administrative notes', 'Human-readable label', 'The recipient principal', "Only with `type: 'field'`"]) {
      expect(container).not.toHaveTextContent(text);
    }
  });
});
