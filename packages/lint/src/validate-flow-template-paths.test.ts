// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { flowNodeValueTemplateRefusals } from '@objectstack/spec/automation';
import {
  validateFlowTemplatePaths as validateFlowTemplatePathsUnrecorded,
  FLOW_TEMPLATE_UNKNOWN_FIELD,
  FLOW_TEMPLATE_LOOKUP_TRAVERSAL,
  FLOW_TEMPLATE_FIELD_UNPROVISIONED,
  FLOW_TEMPLATE_LIST_CREATE_RECORD,
} from './validate-flow-template-paths.js';
import { explainRule } from './rule-explanations.js';

// [#22161] Slice 21: every finding of the two ids whose `fix:` line slice 21
// shortened is recorded, and the block at the foot of the file holds each
// recorded `fix:` line to one line of at most 200 characters.
const firedSlice21: Array<{ rule: string; hint: string }> = [];
const validateFlowTemplatePaths: typeof validateFlowTemplatePathsUnrecorded = (...args) => {
  const findings = validateFlowTemplatePathsUnrecorded(...args);
  for (const f of findings) {
    if (f.rule === FLOW_TEMPLATE_LOOKUP_TRAVERSAL || f.rule === FLOW_TEMPLATE_FIELD_UNPROVISIONED) firedSlice21.push(f);
  }
  return findings;
};

type AnyRec = Record<string, unknown>;

/** A crm_lead object with a scalar, a formula, a lookup, and a multi-lookup. */
const LEAD_OBJECT: AnyRec = {
  name: 'crm_lead',
  fields: {
    first_name: { name: 'first_name', type: 'text' },
    last_name: { name: 'last_name', type: 'text' },
    company: { name: 'company', type: 'text' },
    full_name: { name: 'full_name', type: 'formula' },
    crm_account: { name: 'crm_account', type: 'lookup', reference: 'crm_account' },
    target_channels: { name: 'target_channels', type: 'lookup', reference: 'channel', multiple: true },
    payload: { name: 'payload', type: 'json' },
  },
};

/** Build a record-change flow with one notify node carrying the given templates. */
function flowWith(notify: AnyRec, objectName = 'crm_lead'): AnyRec {
  return {
    objects: [LEAD_OBJECT],
    flows: [
      {
        name: 'notify_lead',
        type: 'record_change',
        nodes: [
          { id: 'start', type: 'start', config: { objectName, triggerType: 'record-after-create' } },
          { id: 'n1', type: 'notify', notify },
        ],
      },
    ],
  };
}

describe('validateFlowTemplatePaths', () => {
  it('flags an unknown field in a {{ record.<x> }} template (typo)', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: 'New lead: {{ record.full_naem }}', body: 'x' }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain('full_naem');
  });

  it('flags a lookup cross-object hop {{ record.<lookup>.<field> }}', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: 'From {{ record.crm_account.name }}', body: 'x' }),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
    expect(findings[0].message).toContain('crm_account.name');
  });

  it('does NOT flag a formula field (valid, hydrated since #3445)', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: 'New lead: {{ record.full_name }}', body: '{{ record.company }}' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('does NOT flag a plain scalar field', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: '{{ record.first_name }} {{ record.last_name }}', body: '{{ record.company }}' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('does NOT flag a bare lookup id (no sub-path)', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: 'acct {{ record.crm_account }}', body: 'x' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('does NOT flag a numeric index into a multiple lookup (#1872)', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: 'ch {{ record.target_channels.0 }}', body: 'x' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('does NOT flag a sub-path into a json field', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: '{{ record.payload.foo }}', body: 'x' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('does NOT flag system/audit columns', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: '{{ record.id }} {{ record.created_at }} {{ record.owner }}', body: 'x' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('ignores non-record tokens (flow vars, NOW(), $User)', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: '{{ some_var.field }} {NOW()} {{ $User.Email }}', body: 'x' }),
    );
    expect(findings).toHaveLength(0);
  });

  it('skips a flow whose object is not defined in this stack', () => {
    const findings = validateFlowTemplatePaths({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'external',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'sys_user', triggerType: 'record-after-create' } },
            { id: 'n1', type: 'notify', notify: { title: '{{ record.anything.deep }}', body: 'x' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(0);
  });

  it('skips non-record-triggered flows', () => {
    const findings = validateFlowTemplatePaths({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'manual',
          type: 'screen',
          nodes: [
            { id: 'start', type: 'start', config: {} },
            { id: 'n1', type: 'notify', notify: { title: '{{ record.full_naem }}', body: 'x' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(0);
  });

  it('dedupes a repeated bad reference to one finding per node', () => {
    const findings = validateFlowTemplatePaths(
      flowWith({ title: '{{ record.full_naem }}', body: 'again {{ record.full_naem }}' }),
    );
    expect(findings).toHaveLength(1);
  });

  it('resolves objectName from the typed start block too', () => {
    const findings = validateFlowTemplatePaths({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'typed_start',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', start: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
            { id: 'n1', type: 'notify', notify: { title: '{{ record.crm_account.name }}', body: 'x' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
  });

  it('detects references in freeform config and other node types (http url)', () => {
    const findings = validateFlowTemplatePaths({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'webhook',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
            { id: 'h1', type: 'http', http: { url: 'https://x.test/{{ record.full_naem }}', method: 'GET' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
  });

  it('does NOT flag a lookup traversal when the start config declares expand (#3475)', () => {
    const findings = validateFlowTemplatePaths({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'expand_ok',
          type: 'record_change',
          nodes: [
            {
              id: 'start',
              type: 'start',
              config: { objectName: 'crm_lead', triggerType: 'record-after-create', expand: ['crm_account'] },
            },
            { id: 'n1', type: 'notify', notify: { title: 'From {{ record.crm_account.name }}', body: 'x' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(0);
  });

  it('still flags a lookup traversal NOT covered by the declared expand (#3475)', () => {
    const findings = validateFlowTemplatePaths({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'expand_partial',
          type: 'record_change',
          nodes: [
            {
              id: 'start',
              type: 'start',
              config: { objectName: 'crm_lead', triggerType: 'record-after-create', expand: ['target_channels'] },
            },
            { id: 'n1', type: 'notify', notify: { title: 'From {{ record.crm_account.name }}', body: 'x' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
  });

  it('returns empty when there are no flows', () => {
    expect(validateFlowTemplatePaths({ objects: [LEAD_OBJECT] })).toHaveLength(0);
  });

  // ── a CRUD filter operand is not scanned (#19939) ───────────────────────
  // Each operand of a get_record / update_record / delete_record `filter` is a
  // value slot — a CEL envelope or a literal, rendering no template. A `{…}`
  // token there, a `{{ }}` hole included, is the value-slot judge's refusal at
  // every build door; this rule reports nothing there. (Until #19939 a token
  // there erased its condition, and #3810's refusal made the finding an ERROR.)
  describe('a CRUD filter operand (#19939)', () => {
    /** A record-change flow with one CRUD node carrying the given config. */
    function crudFlow(type: string, config: AnyRec): AnyRec {
      return {
        objects: [LEAD_OBJECT],
        flows: [
          {
            name: 'crud_flow',
            type: 'record_change',
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
              { id: 'c1', type, config },
            ],
          },
        ],
      };
    }

    it.each(['get_record', 'update_record', 'delete_record'])(
      'reports nothing at a %s filter operand — the value-slot judge refuses the hole there',
      (type) => {
        const config = { objectName: 'crm_lead', filter: { company: '{{ record.compnay }}', owner: { $in: ['{{ record.crm_account.name }}'] } } };
        expect(validateFlowTemplatePaths(crudFlow(type, config))).toEqual([]);
        expect(flowNodeValueTemplateRefusals(type, config).map((r) => r.path)).toEqual(['filter.company', 'filter.owner.$in[0]']);
      },
    );

    it('still warns on a bad reference OUTSIDE the filter on the same node', () => {
      const findings = validateFlowTemplatePaths(
        crudFlow('update_record', {
          objectName: 'crm_lead',
          filter: { company: '{{ record.compnay }}' },
          fields: { last_name: '{{ record.compnay }}' },
        }),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('warning');
    });

    it('scans a `filter` key on create_record, which has no filter operands', () => {
      const findings = validateFlowTemplatePaths(
        crudFlow('create_record', { objectName: 'crm_lead', filter: { company: '{{ record.compnay }}' } }),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('warning');
    });

    it('reads no single-brace token — anywhere', () => {
      expect(validateFlowTemplatePaths(flowWith({ title: 'New lead: {record.full_naem}', body: 'x' }))).toEqual([]);
      expect(validateFlowTemplatePaths(
        crudFlow('get_record', { objectName: 'crm_lead', filter: { company: '{record.compnay}' } }),
      )).toEqual([]);
    });
  });
  // ── nested regions (#4380) ─────────────────────────────────────────────
  //
  // The recursive string-leaf scan already saw a nested node's holes through
  // its container's `config`, but judged them against the wrapping container.
  // Walking to the real node restores the location (and, since #19939, the
  // CRUD filter exemption, which a nested CRUD node needs too).
  describe('nested regions', () => {
    const nestedFilterFlow = (container: Record<string, unknown>) => ({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'guarded',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
            { id: 'guard', type: 'try_catch', label: 'Guard', config: container },
          ],
        },
      ],
    });
    const badNoteNode = {
      id: 'note',
      type: 'notify',
      label: 'Note',
      config: { title: 'Budget: {{ record.budget }}' },
    };
    const filterNode = {
      id: 'fetch',
      type: 'get_record',
      label: 'Fetch',
      config: { objectName: 'crm_lead', filter: { company: '{{ record.budget }}' } },
    };

    it('reports a nested hole on the node that carries it', () => {
      const findings = validateFlowTemplatePaths(
        nestedFilterFlow({ try: { nodes: [badNoteNode], edges: [] } }),
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('warning');
      expect(findings[0].path).toBe('flows[0].nodes[1].config.try.nodes[0]');
      expect(findings[0].where).toBe('flow "guarded" try_catch "Guard" › try node "notify"');
    });

    it('reports a nested token once, not also against the container', () => {
      const findings = validateFlowTemplatePaths(
        nestedFilterFlow({ catch: { nodes: [badNoteNode], edges: [] } }),
      );
      expect(findings).toHaveLength(1);
    });

    it('exempts a nested CRUD node\'s filter operands too, not only a top-level one', () => {
      expect(validateFlowTemplatePaths(nestedFilterFlow({ try: { nodes: [filterNode], edges: [] } }))).toEqual([]);
    });

    it('still checks the container node\'s own config', () => {
      const findings = validateFlowTemplatePaths({
        objects: [LEAD_OBJECT],
        flows: [
          {
            name: 'looped',
            type: 'record_change',
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-create' } },
              {
                id: 'each',
                type: 'loop',
                label: 'Each',
                // The loop's OWN collection token is a non-filter position on
                // the container itself — warning, and not swallowed by the
                // region-stripping that prevents double reporting.
                config: { collection: '{{ record.budget }}', body: { nodes: [], edges: [] } },
              },
            ],
          },
        ],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('warning');
      expect(findings[0].path).toBe('flows[0].nodes[1]');
    });
  });

  // ── a template outside a node filter ───────────────────────────────────
  //
  // Both rule ids used to declare a per-position severity (`error` in a CRUD
  // filter, `warning` elsewhere) and a second message for the non-filter half,
  // and that half was unreachable on the shape a real hand-off flow has: `body` is a region slot
  // on `loop`, so the region-stripped view a recursive scan must read deleted
  // `config.body` from EVERY node — including the `http` node whose request
  // payload it is. The `http` executor interpolated its raw config wholesale,
  // so a `{record.<typo>}` there rendered an empty value into an outbound
  // request on every run, silently, at authoring time and at run time alike.
  //
  // [#19939] Since the http `body` became a value slot, no template reaches
  // it: its own judge refuses a `{…}` token and a `{{ }}` hole alike, at every
  // build door. So the hand-off's templated payload rides a text slot here — an
  // `X-Billing-Amount` header, rendered per run with `{{ }}` holes, where an
  // unresolved path still renders a blank — and the pin that the region view
  // keeps an http node's own `config.body` is `flow-walk.test.ts`'s.
  //
  // Four pins, one fixture, matching the four injections the report measured.
  // [#19939] The two filter pins are re-judged: a filter operand is a value
  // slot, and this rule no longer scans one, so whatever the filter's hole
  // names it reports nothing there. `warning` does not move the exit code, so
  // every assertion below reads the findings array, never a pass/fail verdict.
  describe('outside a node filter', () => {
    const CLEAN_FILTER = '{{ record.crm_account }}';
    const CLEAN_PAYLOAD = '{{ record.company }}';

    /** A billing hand-off: a filter-guarded read, then an http POST carrying the amount in a header. */
    const handoff = (filterId: string, payloadAmount: string) => ({
      objects: [LEAD_OBJECT],
      flows: [
        {
          name: 'billing_handoff',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-update' } },
            {
              id: 'fetch',
              type: 'get_record',
              label: 'Fetch account',
              config: { objectName: 'crm_lead', filter: { id: filterId } },
            },
            {
              id: 'post',
              type: 'http',
              label: 'Hand off',
              config: {
                url: 'https://billing.example/handoff',
                method: 'POST',
                headers: { 'X-Billing-Amount': payloadAmount },
              },
            },
          ],
        },
      ],
    });

    it.each(['{{ record.crm_account_nope }}', '{{ record.crm_account.owner_id }}'])(
      'reports nothing at the filter, whose operand %s is a value slot', (filterId) => {
        expect(validateFlowTemplatePaths(handoff(filterId, CLEAN_PAYLOAD))).toEqual([]);
      },
    );

    it('warns on an unknown field in a payload outside any filter', () => {
      const findings = validateFlowTemplatePaths(handoff(CLEAN_FILTER, '{{ record.amount_nope }}'));
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
      expect(findings[0].severity).toBe('warning');
      expect(findings[0].where).toBe('flow "billing_handoff" node "http"');
      expect(findings[0].path).toBe('flows[0].nodes[2]');
      expect(findings[0].message).toContain('empty string');
    });

    it('warns on a lookup traversal in a payload outside any filter', () => {
      const findings = validateFlowTemplatePaths(handoff(CLEAN_FILTER, '{{ record.crm_account.name }}'));
      expect(findings).toHaveLength(1);
      expect(findings[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
      expect(findings[0].severity).toBe('warning');
      expect(findings[0].where).toBe('flow "billing_handoff" node "http"');
      expect(findings[0].message).toContain('empty string');
    });

    it('is silent on the same fixture with both positions authored correctly', () => {
      expect(validateFlowTemplatePaths(handoff(CLEAN_FILTER, CLEAN_PAYLOAD))).toEqual([]);
    });

    it('reports a leaf used in both positions once, from the position it scans', () => {
      const findings = validateFlowTemplatePaths({
        objects: [LEAD_OBJECT],
        flows: [
          {
            name: 'billing_handoff',
            type: 'record_change',
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-update' } },
              {
                id: 'touch',
                type: 'update_record',
                label: 'Touch',
                config: {
                  objectName: 'crm_lead',
                  filter: { company: '{{ record.full_naem }}' },
                  fields: { company: 'echo {{ record.full_naem }}' },
                },
              },
            ],
          },
        ],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('warning');
    });

    it('reports a payload nested in a loop body once, on the node that carries it', () => {
      const findings = validateFlowTemplatePaths({
        objects: [LEAD_OBJECT],
        flows: [
          {
            name: 'billing_handoff',
            type: 'record_change',
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_lead', triggerType: 'record-after-update' } },
              {
                id: 'each',
                type: 'loop',
                label: 'Each',
                config: {
                  collection: { dialect: 'cel', source: 'items' },
                  body: {
                    nodes: [
                      {
                        id: 'post',
                        type: 'http',
                        label: 'Hand off',
                        config: { url: 'https://billing.example/handoff', headers: { 'X-Billing-Amount': '{{ record.amount_nope }}' } },
                      },
                    ],
                    edges: [],
                  },
                },
              },
            ],
          },
        ],
      });
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe('warning');
      expect(findings[0].path).toBe('flows[0].nodes[1].config.body.nodes[0]');
      expect(findings[0].where).toBe('flow "billing_handoff" loop "Each" › body node "http"');
    });
  });
});

describe('validateFlowTemplatePaths — unprovisioned injected anchors (#8340)', () => {
  /** The #8116 fixture shape: an ADR-0015 `external` trigger object. */
  const EXT_OBJECT = (extra: AnyRec = {}): AnyRec => ({
    name: 'ext_customer',
    external: { remoteName: 'customers' },
    fields: { email: { name: 'email', type: 'text' } },
    ...extra,
  });

  /** A record-change flow on the external object, with one node of `type`. */
  function extFlow(type: string, block: AnyRec, object: AnyRec = EXT_OBJECT()): AnyRec {
    return {
      objects: [object],
      flows: [
        {
          name: 'ext_flow',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'ext_customer', triggerType: 'record-after-create' } },
            { id: 'n1', type, config: block },
          ],
        },
      ],
    };
  }
  const only = (findings: ReturnType<typeof validateFlowTemplatePaths>) =>
    findings.filter((f) => f.rule === FLOW_TEMPLATE_FIELD_UNPROVISIONED);

  it('warns on a hole over an unprovisioned anchor, naming the blank-string consequence — the existence rule stays silent', () => {
    const findings = validateFlowTemplatePaths(
      extFlow('notify', { title: 'Owned by {{ record.owner_id }}' }),
    );
    expect(findings.filter((f) => f.rule === FLOW_TEMPLATE_UNKNOWN_FIELD)).toHaveLength(0);
    const warned = only(findings);
    expect(warned).toHaveLength(1);
    // A warning: the provenance question has no closed oracle here (#8116).
    expect(warned[0].severity).toBe('warning');
    expect(warned[0].message).toContain('owner_id');
    expect(warned[0].message).toContain('external object (ADR-0015)');
    expect(warned[0].message).toContain('empty string on every run');
    expect(warned[0].hint).toContain('columnMap');
  });

  it('reports nothing at a CRUD filter operand over the anchor — a value slot (#19939)', () => {
    expect(only(validateFlowTemplatePaths(
      extFlow('get_record', { objectName: 'ext_customer', filter: { email: '{{ record.owner_id }}' } }),
    ))).toEqual([]);
  });

  it('is silent on the local twin — platform storage is real (mutation: drop `external`)', () => {
    const findings = validateFlowTemplatePaths(
      extFlow('notify', { title: '{{ record.owner_id }}' }, EXT_OBJECT({ external: undefined })),
    );
    expect(findings).toEqual([]);
  });

  it('is silent when the author DECLARES the column (#7859)', () => {
    const findings = validateFlowTemplatePaths(
      extFlow('notify', { title: '{{ record.owner_id }}' }, EXT_OBJECT({
        fields: { email: { name: 'email', type: 'text' }, owner_id: { name: 'owner_id', type: 'text' } },
      })),
    );
    expect(only(findings)).toHaveLength(0);
  });

  it('is silent on a declared field of the same external object', () => {
    expect(validateFlowTemplatePaths(extFlow('notify', { title: '{{ record.email }}' }))).toEqual([]);
  });

  it('reports one finding per node for a token repeated in two positions', () => {
    const findings = validateFlowTemplatePaths(
      extFlow('notify', {
        title: '{{ record.owner_id }}',
        message: 'echo {{ record.owner_id }}',
      }),
    );
    expect(only(findings)).toHaveLength(1);
  });
});
// ── variable roots (#17305) ──────────────────────────────────────────────────
//
// The three token-root shapes #17305 measured, transplanted here as FIXTURES.
// ⛔ These pins are about the SHAPES, not about that report's site counts —
// the flows it measured live in a different repository and are not readable
// from here, so nothing below claims a count on them.
//
// | token root                      | kind               | seen before #17305 |
// |---------------------------------|--------------------|--------------------|
// | `{{ caseRecord.owner_id.manager }}` | `get_record` output| no                 |
// | `{{ currentCase.owner_id.manager }}`| `loop` iterator    | no                 |
// | `{{ record.owner_id.manager }}`     | trigger record     | yes                |
//
// Both invisible shapes sit on a `schedule` flow in the report, which is the
// second dimension: the rule skipped a non-record-triggered flow whole. Every
// "flags" pin below therefore fails against the pre-#17305 rule, and every
// "silent" pin passes both before and after — the negative controls.
describe('validateFlowTemplatePaths — variable roots (#17305)', () => {
  const CASE_OBJECT: AnyRec = {
    name: 'crm_case',
    fields: {
      subject: { name: 'subject', type: 'text' },
      status: { name: 'status', type: 'text' },
      owner_id: { name: 'owner_id', type: 'lookup', reference: 'sys_user' },
    },
  };

  /** A `schedule` flow — the kind the rule used to skip whole. */
  const scheduleFlow = (nodes: AnyRec[], extra: AnyRec = {}): AnyRec => ({
    objects: [CASE_OBJECT],
    flows: [
      {
        name: 'case_sla_monitor',
        type: 'schedule',
        nodes: [{ id: 'start', type: 'start', config: { triggerType: 'schedule', cron: '0 * * * *' } }, ...nodes],
        ...extra,
      },
    ],
  });

  /** `get_record` binding ONE record of `crm_case` to `caseRecord`. */
  const FETCH_ONE: AnyRec = {
    id: 'fetch_one',
    type: 'get_record',
    config: { objectName: 'crm_case', filter: { status: 'open' }, outputVariable: 'caseRecord' },
  };

  /** `get_record` binding a LIST of `crm_case` to `staleCases` (limit > 1). */
  const FETCH_MANY: AnyRec = {
    id: 'fetch_many',
    type: 'get_record',
    config: { objectName: 'crm_case', filter: { status: 'open' }, limit: 200, outputVariable: 'staleCases' },
  };

  // ── shape 1: a `get_record` output root ───────────────────────────────────

  it('flags a lookup hop off a get_record output, on a schedule flow', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([
        FETCH_ONE,
        { id: 'escalate', type: 'notify', config: { body: 'Escalating to {{ caseRecord.owner_id.manager }}' } },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].path).toBe('flows[0].nodes[2]');
    expect(findings[0].message).toContain('{{ caseRecord.owner_id.manager }}');
    // The object is named from the BINDING node, not from a trigger there is none of.
    expect(findings[0].message).toContain("'owner_id'");
    expect(findings[0].hint).toContain('{{ caseRecord.owner_id }}');
    // config.expand is the START node's opt-in and must not be prescribed here.
    // [#22161] Slice 21: the line no longer says why; `os explain` does.
    expect(findings[0].hint).not.toContain('config.expand');
    expect(explainRule(FLOW_TEMPLATE_LOOKUP_TRAVERSAL)!.paragraphs.join('\n')).toContain("start node's opt-in");
  });

  it('flags a typo off a get_record output', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([
        FETCH_ONE,
        { id: 'escalate', type: 'notify', config: { body: 'Case {{ caseRecord.subjcet }}' } },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
    expect(findings[0].severity).toBe('warning');
    expect(findings[0].message).toContain("'subjcet' is not a field on object 'crm_case'");
  });

  it('reports nothing for a variable-root hop at a CRUD filter operand — a value slot (#19939)', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([
        FETCH_ONE,
        {
          id: 'close',
          type: 'delete_record',
          config: { objectName: 'crm_case', filter: { owner_id: '{{ caseRecord.owner_id.manager }}' } },
        },
      ]),
    );
    expect(findings).toEqual([]);
  });

  it('resolves a get_record output on a RECORD-TRIGGERED flow too (the root dimension alone)', () => {
    const findings = validateFlowTemplatePaths({
      objects: [CASE_OBJECT],
      flows: [
        {
          name: 'on_case_create',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_case', triggerType: 'record-after-create' } },
            { id: 'fetch_one', type: 'get_record', config: { objectName: 'crm_case', outputVariable: 'peerCase' } },
            { id: 'note', type: 'notify', config: { body: '{{ peerCase.owner_id.manager }}' } },
          ],
        },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('{{ peerCase.owner_id.manager }}');
  });

  // ── shape 2: a `loop` iterator root ───────────────────────────────────────

  it('flags a lookup hop off a loop iterator bound to a multi-record read', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([
        FETCH_MANY,
        {
          id: 'each',
          type: 'loop',
          label: 'Each stale case',
          config: {
            collection: { dialect: 'cel', source: 'staleCases' },
            iteratorVariable: 'currentCase',
            body: {
              nodes: [{ id: 'ping', type: 'notify', config: { body: 'Ping {{ currentCase.owner_id.manager }}' } }],
              edges: [],
            },
          },
        },
      ]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
    expect(findings[0].path).toBe('flows[0].nodes[2].config.body.nodes[0]');
    expect(findings[0].where).toBe('flow "case_sla_monitor" loop "Each stale case" › body node "notify"');
    expect(findings[0].message).toContain('{{ currentCase.owner_id.manager }}');
  });

  // [#19939] RE-JUDGED IN PLACE, twice: this pinned the bare name as "the
  // spelling loop-node.ts falls back to" — the structured loop never read one
  // (the interpolator handed the name back and the node failed) — and then as a
  // pre-#19939 spelling the rule kept reading. Every door refuses both, and
  // since S7 deleted the single-brace dialect's last reader the rule reads
  // neither: such a loop binds no root, so the body is silent.
  it.each([['a lone token', '{staleCases}'], ['a bare name', 'staleCases']])(
    'resolves no root from a pre-#19939 collection spelling, %s', (_label, collection) => {
      const findings = validateFlowTemplatePaths(
        scheduleFlow([
          FETCH_MANY,
          {
            id: 'each',
            type: 'loop',
            config: {
              collection,
              iteratorVariable: 'currentCase',
              body: { nodes: [{ id: 'ping', type: 'notify', config: { body: '{{ currentCase.subjcet }}' } }], edges: [] },
            },
          },
        ]),
      );
      expect(findings).toEqual([]);
    },
  );

  it('is silent on a collection envelope whose source is not a bare variable name (#19939)', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([
        FETCH_MANY,
        {
          id: 'each',
          type: 'loop',
          config: {
            collection: { dialect: 'cel', source: 'staleCases.filter(c, c.priority == 1)' },
            iteratorVariable: 'currentCase',
            body: { nodes: [{ id: 'ping', type: 'notify', config: { body: '{{ currentCase.subjcet }}' } }], edges: [] },
          },
        },
      ]),
    );
    expect(findings).toEqual([]);
  });

  // ── shape 3: the trigger root, unchanged ──────────────────────────────────

  it('still sees the trigger root at the same severity (negative control)', () => {
    const triggered = (block: AnyRec, type = 'notify'): AnyRec => ({
      objects: [CASE_OBJECT],
      flows: [
        {
          name: 'on_case_create',
          type: 'record_change',
          nodes: [
            { id: 'start', type: 'start', config: { objectName: 'crm_case', triggerType: 'record-after-create' } },
            { id: 'n1', type, config: block },
          ],
        },
      ],
    });
    const warned = validateFlowTemplatePaths(triggered({ body: '{{ record.owner_id.manager }}' }));
    expect(warned).toHaveLength(1);
    expect(warned[0].rule).toBe(FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
    expect(warned[0].severity).toBe('warning');
    // [#22161] Slice 21: the trigger root's line prescribes the opt-in; what it
    // does (a re-read as the run's identity) is `os explain`'s.
    expect(warned[0].hint).toContain("to the start node's config.expand");
    expect(explainRule(FLOW_TEMPLATE_LOOKUP_TRAVERSAL)!.paragraphs.join('\n')).toContain("as the run's identity");

    // [#19939] A CRUD filter operand is a value slot: no longer scanned, at any root.
    expect(validateFlowTemplatePaths(
      triggered({ objectName: 'crm_case', filter: { status: '{{ record.owner_id.manager }}' } }, 'update_record'),
    )).toEqual([]);
  });

  it('keeps {record.…} unjudged on a flow with no record trigger', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([{ id: 'note', type: 'notify', config: { body: '{{ record.subjcet }}' } }]),
      ),
    ).toEqual([]);
  });

  // ── the conservatism: an ambiguous root stays silent ──────────────────────

  it('is silent on a valid field read off a variable root (no false positive)', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([FETCH_ONE, { id: 'note', type: 'notify', config: { body: '{{ caseRecord.subject }}' } }]),
      ),
    ).toEqual([]);
  });

  // A `flow.variables` DECLARATION is the slot the binding node fills, not a
  // second writer — and it is the shape the platform's own canon teaches
  // (examples/app-todo declares `tasksToRemind` beside the `get_record` that
  // fills it). Reading it as a collision would make this resolution inert on
  // exactly the flows it was written for.
  it('still resolves the root when the flow DECLARES the variable it binds', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow(
        [FETCH_ONE, { id: 'note', type: 'notify', config: { body: '{{ caseRecord.subjcet }}' } }],
        { variables: [{ name: 'caseRecord', type: 'object', isInput: false, isOutput: false }] },
      ),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
  });

  // [#22110] A text slot reads `{{ }}` holes now; the path inside one is the
  // same reference, and judged the same way — the switch of delimiter must not
  // blind this check on the slots where most references live.
  it('judges a path inside a `{{ }}` hole on a text slot the same way', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([FETCH_ONE, { id: 'note', type: 'notify', config: { title: 'Case {{ caseRecord.subjcet }}' } }]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([FETCH_ONE, { id: 'note', type: 'notify', config: { title: 'Case {{ caseRecord.subject }}' } }]),
      ),
    ).toEqual([]);
  });

  // …and a hole carrying a formatter is judged by its path: before #22110 a text
  // slot had no formatter syntax, so a formatter must not become a place a
  // misspelt field hides.
  it('judges the path of a `{{ path | formatter }}` hole like a bare one', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow([FETCH_ONE, { id: 'note', type: 'notify', config: { title: 'Case {{ caseRecord.subjcet | upper }}' } }]),
    );
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
    expect(findings[0].message).toContain('subjcet');
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([FETCH_ONE, { id: 'note', type: 'notify', config: { title: "Case {{ caseRecord.subject | truncate:'40' }}" } }]),
      ),
    ).toEqual([]);
  });

  // …and so is a bracket-indexed path in a hole (`{{ rows[0].subject }}` is a
  // spelling this card's own docs teach): `[i]` reads as `.i`, the way the
  // engine resolves it, so an index does not hide a misspelt field either.
  it('judges a bracket-indexed path in a `{{ }}` hole like its dotted form', () => {
    const withTags = (title: string): AnyRec => ({
      ...scheduleFlow([FETCH_ONE, { id: 'note', type: 'notify', config: { title } }]),
      objects: [{ ...CASE_OBJECT, fields: { ...(CASE_OBJECT.fields as AnyRec), tags: { name: 'tags', type: 'multiselect' } } }],
    });
    const findings = validateFlowTemplatePaths(withTags('First tag: {{ caseRecord.tagz[0] }}'));
    expect(findings).toHaveLength(1);
    expect(findings[0].rule).toBe(FLOW_TEMPLATE_UNKNOWN_FIELD);
    expect(findings[0].message).toContain('tagz');
    expect(validateFlowTemplatePaths(withTags('First tag: {{ caseRecord.tags[0] | upper }}'))).toEqual([]);
  });

  it('resolves the declared-variable + loop shape examples/app-todo ships', () => {
    const findings = validateFlowTemplatePaths(
      scheduleFlow(
        [
          FETCH_MANY,
          { id: 'loop_cases', type: 'loop', config: { collection: { dialect: 'cel', source: 'staleCases' }, iteratorVariable: 'currentCase' } },
          { id: 'note', type: 'notify', config: { title: '{{ currentCase.subject }}', body: '{{ currentCase.subjcet }}' } },
        ],
        { variables: [{ name: 'staleCases', type: 'record_collection', isInput: false, isOutput: false }] },
      ),
    );
    // The loop body lives in the EDGE graph, not a region slot — the root map
    // is flow-scoped, so a token on a top-level node still resolves.
    expect(findings).toHaveLength(1);
    expect(findings[0].message).toContain('{{ currentCase.subjcet }}');
  });

  it('is silent when an assignment node also writes the name', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([
          FETCH_ONE,
          { id: 'seed', type: 'assignment', config: { assignments: { caseRecord: 'x' } } },
          { id: 'note', type: 'notify', config: { body: '{{ caseRecord.subjcet }}' } },
        ]),
      ),
    ).toEqual([]);
  });

  it('is silent when two get_record nodes bind the name to different objects', () => {
    expect(
      validateFlowTemplatePaths({
        objects: [CASE_OBJECT, { name: 'crm_lead2', fields: { a: { name: 'a', type: 'text' } } }],
        flows: [
          {
            name: 'two_writers',
            type: 'schedule',
            nodes: [
              { id: 'start', type: 'start', config: { triggerType: 'schedule' } },
              { id: 'a', type: 'get_record', config: { objectName: 'crm_case', outputVariable: 'row' } },
              { id: 'b', type: 'get_record', config: { objectName: 'crm_lead2', outputVariable: 'row' } },
              { id: 'note', type: 'notify', config: { body: '{{ row.subjcet }}' } },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('is silent when the name is also a node id', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([
          { id: 'caseRecord', type: 'get_record', config: { objectName: 'crm_case', outputVariable: 'caseRecord' } },
          { id: 'note', type: 'notify', config: { body: '{{ caseRecord.subjcet }}' } },
        ]),
      ),
    ).toEqual([]);
  });

  it('is silent when the name collides with a flattened trigger field', () => {
    expect(
      validateFlowTemplatePaths({
        objects: [CASE_OBJECT],
        flows: [
          {
            name: 'on_case_create',
            type: 'record_change',
            nodes: [
              { id: 'start', type: 'start', config: { objectName: 'crm_case', triggerType: 'record-after-create' } },
              { id: 'fetch', type: 'get_record', config: { objectName: 'crm_case', outputVariable: 'status' } },
              { id: 'note', type: 'notify', config: { body: '{{ status.subjcet }}' } },
            ],
          },
        ],
      }),
    ).toEqual([]);
  });

  it('is silent on an outputVariable bound by a node type other than get_record', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([
          { id: 'ask', type: 'screen', config: { objectName: 'crm_case', outputVariable: 'answer' } },
          { id: 'note', type: 'notify', config: { body: '{{ answer.subjcet }}' } },
        ]),
      ),
    ).toEqual([]);
  });

  it('is silent on a multi-record output read as if it were one record', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([FETCH_MANY, { id: 'note', type: 'notify', config: { body: '{{ staleCases.subjcet }}' } }]),
      ),
    ).toEqual([]);
  });

  it('is silent on a loop whose collection does not resolve to a known list', () => {
    expect(
      validateFlowTemplatePaths(
        scheduleFlow([
          {
            id: 'each',
            type: 'loop',
            config: {
              collection: { dialect: 'cel', source: 'somethingElse' },
              iteratorVariable: 'currentCase',
              body: { nodes: [{ id: 'ping', type: 'notify', config: { body: '{{ currentCase.subjcet }}' } }], edges: [] },
            },
          },
        ]),
      ),
    ).toEqual([]);
  });

  it('leaves the unprovisioned-anchor rule a TRIGGER-root question (documented boundary)', () => {
    const findings = validateFlowTemplatePaths({
      objects: [{ name: 'ext_customer', external: { remoteName: 'customers' }, fields: { email: { name: 'email', type: 'text' } } }],
      flows: [
        {
          name: 'ext_sweep',
          type: 'schedule',
          nodes: [
            { id: 'start', type: 'start', config: { triggerType: 'schedule' } },
            { id: 'fetch', type: 'get_record', config: { objectName: 'ext_customer', outputVariable: 'customer' } },
            { id: 'note', type: 'notify', config: { body: '{{ customer.owner_id }}' } },
          ],
        },
      ],
    });
    expect(findings.filter((f) => f.rule === FLOW_TEMPLATE_FIELD_UNPROVISIONED)).toHaveLength(0);
  });
});

// [#22161] Slice 21: the `fix:` line of `flow-template-lookup-traversal` and
// `flow-template-field-unprovisioned`. One remedy line per root: the trigger
// root's names the start node's `config.expand` opt-in, a variable root's never
// does, and the anchor id prints the shared one-line anchor fix. What the
// opt-in does, why a variable root cannot use it, and how to vouch for or opt
// out of an anchor are each id's `os explain` entry.
describe('[#22161] one-line fix — the flow template ids whose `fix:` line slice 21 shortened', () => {
  it('the trigger root prints the one remedy line', () => {
    const findings = validateFlowTemplatePaths(flowWith({ title: 'From {{ record.crm_account.name }}', body: 'x' }));
    expect(findings.map((f) => f.hint)).toEqual([
      "Add 'crm_account' to the start node's config.expand, or write '{{ record.crm_account }}' (the id) or a " +
        "formula field on 'crm_lead' instead.",
    ]);
  });

  it('the anchor id prints the shared one-line anchor fix', () => {
    const findings = validateFlowTemplatePaths({
      objects: [{ name: 'ext_customer', external: { remoteName: 'customers' }, fields: { email: { name: 'email', type: 'text' } } }],
      flows: [{
        name: 'ext_flow',
        type: 'record_change',
        nodes: [
          { id: 'start', type: 'start', config: { objectName: 'ext_customer', triggerType: 'record-after-create' } },
          { id: 'n1', type: 'notify', config: { title: 'Owned by {{ record.owner_id }}' } },
        ],
      }],
    });
    expect(findings.filter((f) => f.rule === FLOW_TEMPLATE_FIELD_UNPROVISIONED).map((f) => f.hint)).toEqual([
      "If the remote table carries 'owner_id', declare it in ext_customer's own fields (mapped through " +
        'columnMap); otherwise drop the reference or opt the object out of the injection',
    ]);
  });

  it('every `fix:` line the cases in this file fired for those ids is one line of at most 200 characters', () => {
    expect([...new Set(firedSlice21.map((f) => f.rule))].sort()).toEqual(
      [FLOW_TEMPLATE_FIELD_UNPROVISIONED, FLOW_TEMPLATE_LOOKUP_TRAVERSAL].sort(),
    );
    // Coverage control: both roots of the traversal id fired.
    const traversal = firedSlice21.filter((f) => f.rule === FLOW_TEMPLATE_LOOKUP_TRAVERSAL);
    expect(traversal.some((f) => f.hint.startsWith('Add '))).toBe(true);
    expect(traversal.some((f) => f.hint.startsWith('Write '))).toBe(true);
    for (const f of firedSlice21) {
      expect(f.hint, f.rule).not.toContain('\n');
      expect(f.hint.length, `${f.rule}: ${f.hint}`).toBeLessThanOrEqual(200);
      expect(f.hint, f.rule).not.toContain("run's identity");
      expect(f.hint, f.rule).not.toContain('vouch for');
    }
  });

  const MOVED_FROM_HINT: Record<string, readonly string[]> = {
    [FLOW_TEMPLATE_LOOKUP_TRAVERSAL]: ["as the run's identity", "start node's opt-in", 'covers the trigger record alone'],
    [FLOW_TEMPLATE_FIELD_UNPROVISIONED]: ['columnMap', "`ownership: 'none'`", '`systemFields: { audit: false }`'],
  };
  it.each(Object.keys(MOVED_FROM_HINT))('`os explain %s` carries what its `fix:` line no longer says', (rule) => {
    const text = explainRule(rule)!.paragraphs.join('\n');
    for (const fact of MOVED_FROM_HINT[rule]!) expect(text, `${rule} explanation names ${fact}`).toContain(fact);
  });
});

describe('a `create_record` over a list answers no single record', () => {
  const stackWith = (create: AnyRec, message: string, title = 'Done'): AnyRec => ({
    objects: [LEAD_OBJECT],
    flows: [{
      name: 'enroll', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start' },
        { id: 'enroll', type: 'create_record', config: { objectName: 'crm_lead', ...create } },
        { id: 'n1', type: 'notify', config: { title, message } },
      ],
    }],
  });
  const LIST = { collection: { dialect: 'cel', source: 'people' }, fields: { company: 'x' } };
  const fired = (stack: AnyRec) => validateFlowTemplatePaths(stack).filter((f) => f.rule === FLOW_TEMPLATE_LIST_CREATE_RECORD);

  it('refuses a hole that reads the one record, once per hole', () => {
    const findings = fired(stackWith(LIST, '{{ enroll.id }} {{ enroll.id }} {{ enroll.record.company }}'));
    expect(findings.map((f) => f.severity)).toEqual(['error', 'error']);
    expect(findings[0]!.message).toContain("'{{ enroll.id }}'");
    expect(findings[1]!.message).toContain("'{{ enroll.record.company }}'");
    expect(findings[0]!.hint).toContain("'{{ enroll.created }}'");
    expect(findings[0]!.hint.length).toBeLessThanOrEqual(200);
    expect(explainRule(FLOW_TEMPLATE_LIST_CREATE_RECORD)).toBeDefined();
  });

  it('leaves the counts, and the form that creates one record, alone', () => {
    expect(fired(stackWith(LIST, '{{ enroll.created }} of {{ enroll.total }}, {{ enroll.refused }}'))).toEqual([]);
    expect(fired(stackWith({ fields: { company: 'x' } }, '{{ enroll.id }} {{ enroll.record.company }}'))).toEqual([]);
  });

  it('stands down on an id that a flow variable shares', () => {
    const shared = stackWith(LIST, '{{ enroll.id }}');
    (shared.flows as AnyRec[])[0]!.variables = [{ name: 'enroll', type: 'object', isInput: true }];
    expect(fired(shared)).toEqual([]);
  });

  it('reads an item name in that node over a node of the same id', () => {
    const own = { ...LIST, iteratorVariable: 'enroll', fields: { company: { dialect: 'template', source: '{{ enroll.id }}' } } };
    expect(fired(stackWith(own, 'x'))).toEqual([]);
  });
});
