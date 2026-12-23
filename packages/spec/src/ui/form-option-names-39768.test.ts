// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39768] A sort direction in a metadata form names its choices. Every one
 * listed `asc` / `desc`: the rows declared no `options`, so the panel fell back
 * to the schema's raw enum values, which no translation catalog names.
 *
 * Each row below declares exactly the values its key accepts (an option list
 * replaces the schema's enum in the panel, so a missing value could not be
 * picked and an extra one is refused at save), each under a name of its own.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PageSchema } from './page.zod';
import { pageForm } from './page.metadata-form';
import { ReportSchema } from './report.zod';
import { reportForm } from './report.metadata-form';
import { ListViewSchema } from './view.zod';
import { viewForm } from './view.metadata-form';

type Node = Record<string, any>;
interface Row {
  field: string;
  label?: string;
  type?: string;
  fields?: Row[];
  options?: Array<{ value: string; label: string }>;
}

/** The form row at a dotted path. */
function rowAt(form: { sections?: unknown }, path: string): Row | undefined {
  let rows = ((form.sections ?? []) as Array<{ fields?: Row[] }>).flatMap((s) => s.fields ?? []);
  let row: Row | undefined;
  for (const seg of path.split('.')) {
    row = rows.find((r) => typeof r === 'object' && r.field === seg);
    rows = row?.fields ?? [];
  }
  return row;
}

/** The enum values the schema accepts at a dotted path, through lists and unions. */
function acceptedAt(schema: z.ZodType, path: string): string[] {
  const json = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }) as Node;
  const open = (n: Node | undefined): Node[] => {
    const node: Node | undefined = typeof n?.$ref === 'string' ? json.$defs?.[n.$ref.split('/').pop()!] : n;
    if (!node) return [];
    return [node, ...[...(node.anyOf ?? []), ...(node.oneOf ?? [])].flatMap(open), ...open(node.items)];
  };
  let nodes = open(json);
  for (const seg of path.split('.')) nodes = nodes.flatMap((n) => open(n.properties?.[seg]));
  return [...new Set(nodes.flatMap((n) => (n.enum as string[] | undefined) ?? []))].sort();
}

const SELECTS: ReadonlyArray<readonly [string, { sections?: unknown }, z.ZodType, string, string[]]> = [
  ['view', viewForm, ListViewSchema, 'sort.order', ['Ascending', 'Descending']],
  ['page', pageForm, PageSchema, 'interfaceConfig.sort.order', ['Ascending', 'Descending']],
  ['report', reportForm, ReportSchema, 'order.direction', ['Ascending', 'Descending']],
  ['report', reportForm, ReportSchema, 'blocks.order.direction', ['Ascending', 'Descending']],
];

describe('#39768 — a metadata form names the choices of a sort direction', () => {
  it.each(SELECTS)('%s form', (_type, form, schema, path, labels) => {
    const accepted = acceptedAt(schema, path);
    expect(accepted.length, `control: ${path} is an enum in the schema`).toBe(2);
    const options = rowAt(form, path)?.options ?? [];
    expect(options.map((o) => o.value).sort(), path).toEqual(accepted);
    expect(options.map((o) => o.label), path).toEqual(labels);
  });

  it('a report block names its sort inputs as the report itself does', () => {
    const block = rowAt(reportForm, 'blocks.order');
    // The panel reads a row list only off a declared repeater.
    expect(block?.type).toBe('repeater');
    expect(block?.fields).toEqual(rowAt(reportForm, 'order')?.fields);
  });
});
