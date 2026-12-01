// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from 18` — the per-site lines the protocol-19 form move
 * owes (ADR-0159 D7 / D8, #37112).
 *
 * The chain carries a conversion's applied edits and never its TODO channel,
 * so the semantic entries `view-forms-move-to-form-type` and
 * `translation-form-tails-move-to-forms` would promise lines no run printed.
 * {@link formMoveSites} asks the two conversions over the stack entering the
 * 19 hop; these pins hold that every case the claim names gets its line, that
 * a run not crossing into 19 gets none, and that the human report prints them
 * after the applied edits and before the semantic notices.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectStackDefinitionSchema } from '@objectstack/spec';
import { applyMetaMigrations } from '@objectstack/spec/migrations';
// The source reach pays its first loads during collection, never inside a
// case's clocked window (check-test-source-alias, "The source reach").
import '@objectstack/metadata-protocol';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/service-automation';
import '@objectstack/service-storage';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/service-settings';
import '@objectstack/cloud-connection';

import { applyMetaMigrationsToPackages, formMoveSites, printMigrationReport } from './meta.js';

const SECTIONS = [{ fields: [{ field: 'subject' }] }];

const stack18 = () => ({
  views: [
    {
      object: 'fms_case',
      list: { type: 'grid', columns: ['subject'] },
      formViews: {
        // A disagreeing binding: left in place.
        other: { type: 'simple', data: { provider: 'object', object: 'fms_other' }, sections: SECTIONS },
        // A public form: moved.
        web: { type: 'simple', sharing: { enabled: true, publicLink: '/forms/fms-web' }, sections: SECTIONS },
      },
    },
    // A link-less override in a record-form slot: moved, and listed for `os validate`.
    {
      name: 'fms_case.create',
      object: 'fms_case',
      viewKind: 'form',
      overrides: { package: 'com.example.base', basedOn: '1.0.0' },
      config: { type: 'simple', sections: SECTIONS },
    },
  ],
  translations: [
    {
      'zh-CN': {
        objects: {
          fms_case: {
            _views: {
              // A moved form's label stays under `_views`: listed.
              web: { label: '网页', title: '网页表单' },
              // A list's label is never listed.
              default: { label: '全部' },
            },
          },
        },
        // A tail `forms` holds with another wording: left in place.
        forms: { 'fms_case.web': { title: '另一个标题' } },
      },
    },
  ],
});

describe('formMoveSites', () => {
  it('lists every site the move left or owes, over the stack entering the 19 hop', () => {
    const sites = formMoveSites(stack18(), 18, 19);
    expect(sites.map((s) => [s.conversionId, s.path])).toEqual([
      ['view-forms-to-form-items', 'views[0].formViews.other'],
      ['view-forms-to-form-items', 'views[1]'],
      ['translation-view-form-tails-to-forms', 'translations[0].zh-CN.objects.fms_case._views.web.title'],
      ['translation-view-form-tails-to-forms', 'translations[0].zh-CN.objects.fms_case._views.web.label'],
    ]);
    expect(sites[0]!.reason).toContain('ADR-0159 D3');
    expect(sites[1]!.reason).toContain('os validate');
    expect(sites[3]!.reason).toContain("forms['fms_case.web'].label");
  });

  it('reads the same sites from below 18: the chain is replayed up to the 19 hop first', () => {
    expect(formMoveSites(stack18(), 17, 19).map((s) => s.path)).toEqual(formMoveSites(stack18(), 18, 19).map((s) => s.path));
  });

  it('lists nothing for a run that does not cross into 19', () => {
    expect(formMoveSites(stack18(), 17, 18)).toEqual([]);
    expect(formMoveSites(stack18(), 19, 19)).toEqual([]);
  });

  it('reads each `packages[].manifest` body of an assembled stack, under its own prefix', () => {
    const assembled = { packages: [{ manifest: stack18() }] };
    expect(formMoveSites(assembled, 18, 19)[0]!.path).toBe('packages[0].manifest.views[0].formViews.other');
  });

  it('lists nothing over a stack the move converts whole', () => {
    const clean = { views: [{ object: 'fms_case', formViews: { web: { type: 'simple', sharing: { enabled: true, publicLink: '/forms/fms-web' }, sections: SECTIONS } } }] };
    expect(formMoveSites(clean, 18, 19)).toEqual([]);
    expect(applyMetaMigrations(clean, 18, 19).stack.forms).toHaveLength(1);
  });
});

describe('the human report prints the sites after the applied edits and before the semantic notices', () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
  });
  afterEach(() => vi.restoreAllMocks());

  it('②b sits between ② and ③', () => {
    const normalized = stack18() as Record<string, unknown>;
    const result = applyMetaMigrationsToPackages(normalized, 18, 19);
    const parsed = ObjectStackDefinitionSchema.safeParse(result.stack);
    printMigrationReport({
      result,
      normalized,
      schemaValid: parsed.success,
      refusals: parsed.success ? [] : parsed.error.issues,
      dataMigrations: [],
      step: false,
      all: false,
      elapsed: '0ms',
      formMoveSites: formMoveSites(normalized, 18, 19),
    });
    const text = lines.join('\n');
    const sites = text.indexOf('site(s) the protocol-19 form move left for you');
    const applied = text.indexOf('forms[name=fms_case.create]');
    const manual = text.indexOf('manual change(s) require your judgment');
    expect(sites).toBeGreaterThan(-1);
    expect(applied).toBeGreaterThan(-1);
    expect(applied).toBeLessThan(sites);
    expect(sites).toBeLessThan(manual);
    expect(text).toContain('views[0].formViews.other');
  });
});
