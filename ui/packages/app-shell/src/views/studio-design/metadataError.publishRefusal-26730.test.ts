// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#26730 — a refused publish, read in the designer's words.
 *
 * A package publish answers each draft that did not go live in `failed[]`,
 * and each failure's `issues` are the runtime authoring gate's findings: their
 * path is rooted at the gate's snapshot entry (`objects.NAME.…`, `flows[0].…`)
 * and their message is the publish rules' own prose, written for the command
 * line. The card's measured case was a summary field without
 * `summaryOperations`, whose message quotes the engine's source. The reader
 * places each failure on the input it names, as a refused save is placed, and
 * keeps the server's text, verbatim, under Details.
 */

import { describe, expect, it } from 'vitest';
import { formatMetadataError } from '@object-ui/data-objectstack';
import {
  BATCH_ABORTED_CODE,
  causalPublishFailures,
  publishRefusal,
  type PublishFailure,
} from './metadataError';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { t, tFormat } from '../metadata-admin/i18n';

/** The functional-completeness rule's message for a summary field with no operations, as the gate sends it. */
const ENGINE_TEXT =
  "A `summary` field with no `summaryOperations` reads 0/null everywhere: the engine's summary index skips it " +
  '(`engine.ts` — `if (!d.summaryOperations) continue`)';

const INVOICE = {
  name: 'invoice',
  label: 'Invoice',
  fields: {
    number: { name: 'number', label: 'Number', type: 'text' },
    total: { name: 'total', label: 'Line total', type: 'summary' },
  },
};

const rollupRefused: PublishFailure = {
  type: 'object',
  name: 'invoice',
  error: 'object/invoice failed the authoring gate',
  code: 'invalid_metadata',
  issues: [{ path: 'objects.invoice.fields.total.summaryOperations', message: ENGINE_TEXT }],
};

describe('a refused publish reads in the designer\'s words (objectstack#26730)', () => {
  it('names the field and its input, with no engine text, and keeps the raw line under Details', () => {
    const refusal = publishRefusal(rollupRefused, 'object', INVOICE, 'en');
    expect(refusal.message).toBe(
      tFormat('engine.studio.refusal.publishWhere', 'en', {
        where: tFormat('engine.studio.refusal.field', 'en', { field: 'Line total' }),
      }),
    );
    expect(refusal.message).not.toMatch(/engine\.ts|summaryOperations|objects\.|`/);
    expect(refusal.target).toEqual({ kind: 'field', id: 'total' });
    expect(refusal.input).toBe(t('designer.field.summary.object', 'en'));
    expect(refusal.detail).toBe(formatMetadataError({ issues: rollupRefused.issues }));
    expect(refusal.detail).toContain(ENGINE_TEXT);
  });

  it('a flow failure, rooted at `flows[0]`, names the step and its input', () => {
    const flow = {
      name: 'approval',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'tell', type: 'notify', label: 'Notify approver', config: {} },
      ],
    };
    const refusal = publishRefusal(
      {
        type: 'flows',
        name: 'approval',
        error: 'flow/approval failed the authoring gate',
        issues: [{ path: 'flows[0].nodes[1].config.title', message: 'Invalid input: expected string, received undefined' }],
      },
      'flow',
      flow,
      'en',
    );
    // The designer has its own words for this message, so it joins the sentence.
    expect(refusal.message).toBe(
      tFormat('engine.studio.refusal.publishIssue', 'en', {
        where: tFormat('engine.studio.refusal.stepInput', 'en', { input: 'Title', step: 'Notify approver' }),
        problem: t('engine.validation.expectedStringUndefined', 'en'),
      }),
    );
    expect(refusal.target).toEqual({ kind: 'node', id: 'tell' });
    expect(refusal.input).toBe('Title');
  });

  it('a dashboard widget and a report input are placed as their pillar opens them', () => {
    const widget = publishRefusal(
      {
        type: 'dashboard',
        name: 'ops',
        error: 'dashboard/ops failed the authoring gate',
        issues: [{ path: 'dashboards[0].widgets[0].title', message: ENGINE_TEXT }],
      },
      'dashboard',
      { name: 'ops', widgets: [{ id: 'w_open', title: 'Open tickets', type: 'metric' }] },
      'en',
    );
    expect(widget.target).toEqual({ kind: 'widget', id: 'w_open' });
    expect(widget.input).toBe(t('engine.inspector.widget.title', 'en'));

    const report = publishRefusal(
      {
        type: 'report',
        name: 'by_owner',
        error: 'report/by_owner failed the authoring gate',
        issues: [{ path: 'reports[0].dataset', message: ENGINE_TEXT }],
      },
      'report',
      { name: 'by_owner' },
      'en',
    );
    // A report has no canvas selection: the target is its own properties.
    expect(report.target).toBeNull();
    expect(report.input).toBe(t('engine.inspector.report.dataset', 'en'));
  });

  it('without the draft it judged, nothing is placed and Details keep every line', () => {
    const refusal = publishRefusal(rollupRefused, 'object', null, 'en');
    expect(refusal.message).toBe(t('engine.studio.refusal.publishUnlocated', 'en'));
    expect(refusal.target).toBeUndefined();
    expect(refusal.detail).toContain(ENGINE_TEXT);
  });

  it('a failure with no issues reads as its text', () => {
    const refusal = publishRefusal(
      { type: 'object', name: 'visit', error: 'sharingModel is not set', code: 'SECURITY_OWD_UNSET' },
      'object',
      null,
      'en',
    );
    expect(refusal).toEqual({
      message: tFormat('engine.studio.refusal.publishPlain', 'en', { reason: 'sharingModel is not set' }),
    });
  });

  it('reads in the designer locale', async () => {
    await loadStudioCatalogue('zh');
    const refusal = publishRefusal(rollupRefused, 'object', INVOICE, 'zh');
    expect(refusal.message).toBe(
      tFormat('engine.studio.refusal.publishWhere', 'zh', {
        where: tFormat('engine.studio.refusal.field', 'zh', { field: 'Line total' }),
      }),
    );
    expect(refusal.message).toMatch(/^未发布/);
  });
});

describe('only the causal failures are kept (ADR-0067 D2)', () => {
  const aborted = (name: string): PublishFailure => ({
    type: 'object',
    name,
    error: 'rolled back with the batch',
    code: BATCH_ABORTED_CODE,
  });

  it('a rolled-back batch keeps the causal item, never its siblings', () => {
    expect(causalPublishFailures([aborted('visit'), rollupRefused, aborted('ticket')])).toEqual([rollupRefused]);
  });

  it('a batch with every element aborted keeps the first, which stands for it', () => {
    expect(causalPublishFailures([aborted('visit'), aborted('ticket')])).toEqual([aborted('visit')]);
  });
});

describe('a refused dataset publish is placed on its measure or dimension (objectstack#30064)', () => {
  /** The measured refusal: `sum` over a formula field, as the authoring gate answers it. */
  const formulaMeasureRefused: PublishFailure = {
    type: 'dataset',
    name: 'opportunity_metrics',
    error: 'dataset/opportunity_metrics failed author-time validation: 1 issue',
    code: 'INVALID_METADATA',
    issues: [
      {
        path: 'datasets.opportunity_metrics.measures[1].aggregate',
        message:
          'aggregate "sum" over field "expected_revenue" (`formula` on object "crm_opportunity") is refused by the ' +
          'aggregate × field-type table: the number would depend on the SQL dialect',
      },
    ],
  };
  const DATASET = {
    name: 'opportunity_metrics',
    object: 'crm_opportunity',
    dimensions: [{ name: 'stage', field: 'stage', type: 'string' }],
    measures: [
      { name: 'opp_count', label: 'Opportunities', aggregate: 'count' },
      { name: 'total_amount', label: 'Total Amount', aggregate: 'sum', field: 'expected_revenue' },
    ],
  };

  it('names the measure and the designer’s input, and keeps the engine text under Details', async () => {
    await loadStudioCatalogue('zh');
    const refusal = publishRefusal(formulaMeasureRefused, 'dataset', DATASET, 'zh');
    const input = t('engine.inspector.dataset.aggregate', 'zh');
    expect(refusal.message).toBe(
      tFormat('engine.studio.refusal.publishWhere', 'zh', {
        where: tFormat('engine.studio.refusal.datasetMeasureInput', 'zh', { member: 'Total Amount', input }),
      }),
    );
    expect(refusal.message).not.toMatch(/expected_revenue|formula|datasets\./);
    expect(refusal.target).toBeNull();
    expect(refusal.input).toBe(input);
    expect(refusal.detail).toBe(formatMetadataError({ message: formulaMeasureRefused.error, issues: formulaMeasureRefused.issues }));
  });

  it('a dimension with no label is named by its name; a path under no member is left unplaced', () => {
    const dimension = publishRefusal(
      { ...formulaMeasureRefused, issues: [{ path: 'datasets.opportunity_metrics.dimensions[0]', message: 'x' }] },
      'dataset',
      DATASET,
      'en',
    );
    expect(dimension.message).toBe(
      tFormat('engine.studio.refusal.publishWhere', 'en', {
        where: tFormat('engine.studio.refusal.datasetDimension', 'en', { member: 'stage' }),
      }),
    );
    const unplaced = publishRefusal(
      { ...formulaMeasureRefused, issues: [{ path: 'datasets.opportunity_metrics.object', message: 'x' }] },
      'dataset',
      DATASET,
      'en',
    );
    expect(unplaced.message).toBe(t('engine.studio.refusal.publishUnlocated', 'en'));
  });
});

describe('a refused rule is placed on the rule (objectstack#42818)', () => {
  const REASON = 'reads a formula field the database cannot filter on';
  const refusedAt = (type: string, name: string, path: string): PublishFailure => ({
    type, name, error: 'refused', issues: [{ path, message: REASON, code: 'rule-id' }],
  });
  const SET = { name: 'sales', rowLevelSecurity: [{ name: 'hot_deals', object: 'deal', using: 'record.dbl > 5' }, { using: 'x' }] };

  it.each(['permissions[0].rowLevelSecurity[0].using', 'rowLevelSecurity.0.using'])('a permission set, %s', (path) => {
    const refusal = publishRefusal(refusedAt('permission', 'sales', path), 'permission', SET, 'en');
    expect(refusal.message).toBe(
      tFormat('engine.studio.refusal.publishWhere', 'en', {
        where: tFormat('engine.studio.refusal.policyClause', 'en', { policy: 'hot_deals', clause: t('perm.rls.using', 'en') }),
      }),
    );
    expect(refusal.target).toEqual({ kind: 'policy', id: '0' });
    expect(refusal.detail).toContain(REASON);
  });

  it('a policy with no name is named by its row, and a finding on no clause names the policy alone', () => {
    const refusal = publishRefusal(refusedAt('permission', 'sales', 'permissions[0].rowLevelSecurity[1]'), 'permission', SET, 'en');
    expect(refusal.message).toContain(tFormat('engine.studio.refusal.policy', 'en', { policy: '2' }));
  });

  it.each([
    ['object', 'objects[0].validations[0].condition'],
    ['object_extension', 'objectExtensions[0].validations[0].condition'],
  ])('a validation rule of an %s, by its label', (type, path) => {
    const body = { name: 'order', validations: [{ name: 'cap', label: 'Amount cap', condition: 'record.amount > 1' }] };
    const refusal = publishRefusal(refusedAt(type, 'order', path), type, body, 'en');
    expect(refusal.message).toBe(
      tFormat('engine.studio.refusal.publishWhere', 'en', {
        where: tFormat('engine.studio.refusal.rule', 'en', { rule: 'Amount cap' }),
      }),
    );
    expect(refusal.target).toEqual({ kind: 'rule', id: 'cap' });
  });
});

describe('an object of another package is told by the rule and read off the body (objectstack#44714)', () => {
  /** The gate's prose names other objects on purpose: nothing may read it. */
  const PROSE = 'binds object "prose_object", which is outside package "prose.package"\'s closure';
  const outside = (path: string, rule: string) => ({ path, rule, message: PROSE });
  const sentence = tFormat('engine.studio.refusal.publishPlain', 'en', { reason: t('engine.studio.refusal.outsidePackage', 'en') });
  const PKG = 'com.acme.repairs';

  it.each([
    ['view', 'views[0].config.data.object', 'list-view-object-outside-closure', { name: 'v', viewKind: 'list', config: { data: { provider: 'object', object: 'crm_customer' } } }],
    ['page', 'pages[0].regions[0].components[1].properties.object', 'page-object-outside-closure', { name: 'v', regions: [{ components: [{}, { properties: { object: 'crm_customer' } }] }] }],
    // objectstack#46731 — the target of a field: a lookup's, on an object, and a roll-up's, on an extension.
    ['object', 'objects.v.fields.site.reference', 'field-target-outside-closure', { name: 'v', fields: { site: { type: 'lookup', reference: 'crm_customer' } } }],
    ['object_extension', 'objectExtensions[0].fields.n.summaryOperations.object', 'field-target-outside-closure', { extend: 'sys_user', fields: { n: { type: 'summary', summaryOperations: { object: 'crm_customer', function: 'count' } } } }],
  ])('a %s', (type, path, rule, body) => {
    const issues = [outside(path, rule)];
    const refusal = publishRefusal({ type, name: 'v', error: 'refused', issues }, type, body, 'en', PKG);
    expect(refusal).toEqual({
      message: sentence,
      detail: formatMetadataError({ issues }),
      outside: { packageId: PKG, objects: ['crm_customer'] },
    });
    expect(refusal.detail).toContain(PROSE);
  });

  it('names each object once, and counts only the other issues', () => {
    const page = { name: 'p', object: 'crm_deal', regions: [{ components: [{ properties: { object: 'crm_deal' } }, { properties: { object: 'hr_leave' } }] }] };
    const issues = [
      { path: 'pages[0].label', message: 'Too long' },
      outside('pages[0].object', 'page-object-outside-closure'),
      outside('pages[0].regions[0].components[0].properties.object', 'page-object-outside-closure'),
      outside('pages[0].regions[0].components[1].properties.object', 'page-object-outside-closure'),
    ];
    const refusal = publishRefusal({ type: 'page', name: 'p', error: 'refused', issues }, 'page', page, 'en', PKG);
    expect(refusal.outside?.objects).toEqual(['crm_deal', 'hr_leave']);
    expect(refusal.message).toBe(`${sentence} ${tFormat('engine.studio.refusal.more', 'en', { count: 1 })}`);
  });

  it('with no body or no package it says so and offers no way out it cannot name', () => {
    const failure = { type: 'view', name: 'v', error: 'refused', issues: [outside('views[0].object', 'list-view-object-outside-closure')] };
    for (const refusal of [publishRefusal(failure, 'view', null, 'en', PKG), publishRefusal(failure, 'view', { name: 'v', object: 'a' }, 'en')]) {
      expect(refusal.message).toBe(sentence);
      expect(refusal.outside).toBeUndefined();
    }
  });

  it('another rule with the same prose stays as it was', () => {
    const failure = { type: 'view', name: 'v', error: 'refused', issues: [outside('views[0].object', 'list-view-object-unknown')] };
    expect(publishRefusal(failure, 'view', { name: 'v', object: 'a' }, 'en', PKG).message).toBe(
      t('engine.studio.refusal.publishUnlocated', 'en'),
    );
  });
});
