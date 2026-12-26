// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { GetRecordConfigSchema } from '@objectstack/spec/automation';

import {
  validateFlowReadSorts,
  FLOW_READ_SORT_FIELD_UNKNOWN,
  FLOW_READ_SORT_FIELD_UNPROVISIONED,
  FLOW_READ_SORT_FIELD_UNSORTABLE,
  type FlowReadSortFinding,
} from './validate-flow-read-sorts.js';
import { explainRule } from './rule-explanations.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';

type AnyRec = Record<string, unknown>;

const LINE = {
  name: 'quote_line',
  label: 'Quote line',
  fields: {
    line_no: { type: 'number' },
    title: { type: 'text' },
    product: { type: 'lookup', reference: 'product' },
    total: { type: 'formula', formula: 'price * quantity' },
    line_count: { type: 'summary' },
    code: { type: 'autonumber' },
    internal_rank: { type: 'number', sortable: false },
  },
};
const PRODUCT = { name: 'product', fields: { name: { type: 'text' } } };

/** An ADR-0015 external object: injected columns resolve, and nothing stores them. */
const WH_ORDER = {
  name: 'wh_order',
  label: 'Warehouse order',
  datasource: 'warehouse',
  external: { remoteName: 'fact_orders' },
  fields: { order_id: { type: 'text' }, amount: { type: 'currency' } },
};

const readNode = (sort: unknown, objectName: unknown = 'quote_line'): AnyRec => ({
  id: 'lines', type: 'get_record', label: 'Lines', config: { objectName, limit: 50, sort },
});

const stackWith = (nodes: unknown[], objects: unknown[] = [LINE, PRODUCT], over: AnyRec = {}): AnyRec => ({
  objects,
  flows: [{ name: 'print_quote', type: 'autolaunched', nodes: [{ id: 'start', type: 'start' }, ...nodes], edges: [] }],
  ...over,
});

const by = (field: string, order = 'asc') => [{ field, order }];

/** Every finding fired in this file, for the one-line pin at its end. */
const fired: FlowReadSortFinding[] = [];
function check(stack: AnyRec): FlowReadSortFinding[] {
  const findings = validateFlowReadSorts(stack);
  fired.push(...findings);
  return findings;
}
const rulesOf = (findings: ReadonlyArray<{ rule: string }>) => findings.map((f) => f.rule);

describe('validateFlowReadSorts — a get_record node\'s sort names a field the read can be ordered by', () => {
  it('refuses a name the object does not have, at the entry, with the near miss', () => {
    const findings = check(stackWith([readNode([{ field: 'title', order: 'asc' }, { field: 'line_noo', order: 'desc' }])]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'error',
      rule: FLOW_READ_SORT_FIELD_UNKNOWN,
      where: 'flow "print_quote" › node "Lines"',
      path: 'flows[0].nodes[1].config.sort[1].field',
    });
    expect(findings[0].message).toContain("'line_noo', which is not a field of object 'quote_line'");
    expect(findings[0].hint).toContain('Did you mean "line_no"?');
  });

  it('suggests an injected column too', () => {
    expect(check(stackWith([readNode(by('create_at'))]))[0].hint).toContain('Did you mean "created_at"?');
  });

  it('leaves an entry that is not one field name to the config contract, which refuses it', () => {
    for (const field of ['product.name', 'nope.name', '', ' line_no', 'Line_No']) {
      expect(check(stackWith([readNode(by(field))])), field).toEqual([]);
      expect(GetRecordConfigSchema.safeParse({ objectName: 'quote_line', sort: by(field) }).success, field).toBe(false);
    }
  });

  it('refuses a formula field, which no column stores', () => {
    const findings = check(stackWith([readNode(by('total'))]));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ severity: 'error', rule: FLOW_READ_SORT_FIELD_UNSORTABLE });
    expect(findings[0].message).toContain('INVALID_SORT');
  });

  it('is silent on a stored field: authored, computed and stored, injected, `id`, and one a list may not offer', () => {
    for (const field of ['line_no', 'title', 'product', 'line_count', 'code', 'created_at', 'id', 'internal_rank']) {
      expect(check(stackWith([readNode(by(field))])), field).toEqual([]);
    }
  });

  it('reports a node nested in a region, naming the region', () => {
    const guarded = { id: 'guard', type: 'try_catch', label: 'Guard', config: { try: { nodes: [readNode(by('nope'))], edges: [] } } };
    const [finding] = check(stackWith([guarded]));
    expect(finding.path).toBe('flows[0].nodes[1].config.try.nodes[0].config.sort[0].field');
    expect(finding.where).toBe('flow "print_quote" › try_catch "Guard" › try › node "Lines"');
  });

  it('judges the object as served: a field an extension adds is a field, and one two packages tie on is not typed', () => {
    const extended = (extensions: unknown[]) => ({ objectExtensions: extensions });
    const add = (type: string) => ({ extend: 'quote_line', fields: { position: { type } } });
    expect(check(stackWith([readNode(by('position'))], undefined, extended([add('number')])))).toEqual([]);
    expect(rulesOf(check(stackWith([readNode(by('position'))], undefined, extended([add('formula')])))))
      .toEqual([FLOW_READ_SORT_FIELD_UNSORTABLE]);
    const shipped = (label: string) => ({ manifest: { objectExtensions: [{ extend: 'quote_line', priority: 200, fields: { position: { type: 'formula', label } } }] } });
    expect(check(stackWith([readNode(by('position'))], undefined, { packages: [shipped('A'), shipped('B')] }))).toEqual([]);
  });

  it('is silent where the object is not knowable: templated, another package\'s, or without a field map', () => {
    expect(check(stackWith([readNode(by('nope'), '{target}')]))).toEqual([]);
    expect(check(stackWith([readNode(by('nope'), 'other_package_object')]))).toEqual([]);
    const introspected = { name: 'remote_table', external: { remoteName: 't' } };
    expect(check(stackWith([readNode(by('nope'), 'remote_table')], [introspected]))).toEqual([]);
    // …nor made knowable by an extension that adds one field to it.
    const over = { objectExtensions: [{ extend: 'remote_table', fields: { position: { type: 'number' } } }] };
    expect(check(stackWith([readNode(by('nope'), 'remote_table')], [introspected], over))).toEqual([]);
  });

  it('leaves the shape to the config contract, and reads no other node\'s `sort`', () => {
    for (const sort of [undefined, 'nope', [], [null], ['nope'], [{ order: 'asc' }], [{ field: 5 }], [{ field: '' }]]) {
      expect(check(stackWith([readNode(sort)])), JSON.stringify(sort)).toEqual([]);
    }
    expect(check(stackWith([{ ...readNode(by('nope')), type: 'http' }]))).toEqual([]);
    expect(validateFlowReadSorts({})).toEqual([]);
    expect(validateFlowReadSorts({ flows: [null, { nodes: [null, { type: 'get_record' }] }] } as AnyRec)).toEqual([]);
  });

  it('warns, and does not refuse, on an injected column an external object has no storage for', () => {
    const flowsOver = stackWith([readNode(by('created_at', 'desc'), 'wh_order')], [WH_ORDER]);
    const findings = check(flowsOver);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'warning',
      rule: FLOW_READ_SORT_FIELD_UNPROVISIONED,
      userTextParams: { flow: 'print_quote', node: 'Lines', field: 'created_at', object: 'Warehouse order' },
    });
    // An author-declared column of that name is one the author vouches for.
    const vouched = { ...WH_ORDER, fields: { ...WH_ORDER.fields, created_at: { type: 'datetime' } } };
    expect(check(stackWith([readNode(by('created_at'), 'wh_order')], [vouched]))).toEqual([]);
    expect(check(stackWith([readNode(by('amount'), 'wh_order')], [WH_ORDER]))).toEqual([]);
  });
});

describe('the flow publish door refuses the save', () => {
  const publish = (sort: unknown) => {
    const item = {
      name: 'print_quote', label: 'Print quote', type: 'autolaunched', status: 'active', runAs: 'system',
      nodes: [{ id: 'start', type: 'start', label: 'Start' }, readNode(sort), { id: 'end', type: 'end', label: 'End' }],
      edges: [{ id: 'e1', source: 'start', target: 'lines' }, { id: 'e2', source: 'lines', target: 'end' }],
    };
    return runRuntimeAuthoringRules({ type: 'flow', item, context: { objects: [LINE, PRODUCT] } });
  };

  it('an unknown sort field is an error of the write; a known one is not', () => {
    expect(rulesOf(publish(by('line_noo')).errors)).toContain(FLOW_READ_SORT_FIELD_UNKNOWN);
    expect(rulesOf(publish(by('line_no')).errors)).not.toContain(FLOW_READ_SORT_FIELD_UNKNOWN);
  });
});

describe('the findings\' own shape', () => {
  it('every verdict and fix fired above is one line of at most 200 characters, and each id has an `os explain` entry', () => {
    const ids = [FLOW_READ_SORT_FIELD_UNKNOWN, FLOW_READ_SORT_FIELD_UNPROVISIONED, FLOW_READ_SORT_FIELD_UNSORTABLE];
    expect([...new Set(rulesOf(fired))].sort()).toEqual([...ids].sort());
    for (const f of fired) {
      for (const text of [f.message, f.hint]) {
        expect(text).not.toContain('\n');
        expect(text.length, text).toBeLessThanOrEqual(200);
      }
    }
    for (const id of ids) expect(explainRule(id), id).toBeDefined();
  });
});
