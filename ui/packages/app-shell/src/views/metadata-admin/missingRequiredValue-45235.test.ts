// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45235 — a required value left empty reads as required, whatever
 * its type; a value of the wrong type keeps the sentence that names both types.
 *
 * The issues are the live schemas' own, through the door every create and edit
 * form uses (`validateMetadataDraft` → `translateSchemaIssue`), and the publish
 * refusal reads the same table from the message alone.
 */

import { describe, expect, it } from 'vitest';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
// First loads of the validator's dynamic imports, paid at collection
// (`check:test-source-alias`).
import '@object-ui/core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/spec/system';
import '@objectstack/spec/ui';
import '@objectstack/spec/automation';
import '@objectstack/spec/security';
import { t, tFormat, translateSchemaIssue, translateValidationMessage } from './i18n';
import { missingValueDetail } from './missingValueDetail';
import { validateMetadataDraft } from './clientValidation';
import { flowSaveRefusal, publishRefusal } from '../studio-design/metadataError';

await loadStudioCatalogue('zh');

const LOCALES = ['zh-CN', 'en-US'] as const;

/** What the form shows at `path` for `draft`, one line per issue there. */
async function shownAt(type: string, draft: unknown, path: string, locale: string): Promise<string[]> {
  const { issues } = await validateMetadataDraft(type, draft);
  return issues.filter((i) => i.path === path).map((i) => translateSchemaIssue(i, locale));
}

describe.each(LOCALES)('a required value left empty (objectstack#45235, %s)', (locale) => {
  const required = t('engine.validation.fieldRequired', locale);

  // One row per way the schema reports a value that is not there.
  it.each([
    ['an object', 'job', { name: 'nightly' }, 'schedule'],
    ['a list', 'flow', { name: 'f', label: 'F', type: 'api', edges: [] }, 'nodes'],
    ['a record', 'permission', { name: 'p' }, 'objects'],
    ['a choice', 'flow', { name: 'f', label: 'F', nodes: [], edges: [] }, 'type'],
    ['a value with several shapes', 'report', { name: 'r' }, 'label'],
    ['a fixed value', 'sharing_rule', { name: 's', object: 'account' }, 'type'],
  ])('%s: the field says it is required', async (_what, type, draft, path) => {
    expect(await shownAt(type, draft, path, locale)).toEqual([required]);
  });

  it('a missing text keeps its own sentence', async () => {
    expect(await shownAt('job', {}, 'name', locale)).toEqual([t('engine.validation.expectedStringUndefined', locale)]);
  });

  it('CONTROL: a value of the wrong type keeps the sentence that names both types', async () => {
    expect(await shownAt('job', { name: 'nightly', schedule: 'daily' }, 'schedule', locale)).toEqual([
      tFormat('engine.validation.expectedType', locale, { expected: 'object', received: 'string' }),
    ]);
  });

  it('CONTROL: a choice that is not offered keeps the sentence that lists the choices', async () => {
    const [line] = await shownAt('flow', { name: 'f', label: 'F', type: 'nope', nodes: [], edges: [] }, 'type', locale);
    expect(line).toContain('"autolaunched"');
    expect(line).not.toBe(required);
  });

  // The server names the code, and only the body that was sent says the value is missing.
  it.each([
    ['a choice', 'invalid_value', 'Invalid option: expected one of "a"|"b"'],
    ['a value with several shapes', 'invalid_union', 'Invalid input'],
  ])('a refused save and a refused publish of %s left empty', (_what, code, message) => {
    const flow = (config: Record<string, unknown>) => ({
      name: 'approval',
      nodes: [{ id: 'tell', type: 'notify', label: 'Notify approver', config }],
    });
    const issues = [{ path: 'nodes.0.config.title', message, code }];
    const saved = (config: Record<string, unknown>) =>
      flowSaveRefusal(Object.assign(new Error('refused'), { status: 422, issues }), flow(config), locale).message;
    const published = (config: Record<string, unknown>) =>
      publishRefusal({ type: 'flow', name: 'approval', error: 'refused', issues }, 'flow', flow(config), locale).message;

    expect(saved({})).toContain(required);
    expect(published({})).toContain(required);
    // CONTROL: a value is there, so it is the value that is wrong.
    expect(saved({ title: 5 })).not.toContain(required);
    expect(published({ title: 5 })).not.toContain(required);
  });

  it('a refusal read from its message alone, and the publish refusal, say the same', () => {
    const message = 'Invalid input: expected array, received undefined';
    expect(translateValidationMessage(message, locale)).toBe(required);
    const flow = { name: 'approval', nodes: [{ id: 'tell', type: 'notify', label: 'Notify approver', config: {} }] };
    const refusal = publishRefusal(
      {
        type: 'flow',
        name: 'approval',
        error: 'refused',
        issues: [{ path: 'nodes.0.config.recipients', message }],
      },
      'flow',
      flow,
      locale,
    );
    expect(refusal.message).toContain(required);
    expect(refusal.message).not.toContain('undefined');
  });
});

describe('what is read as a missing value (objectstack#45235)', () => {
  const union = { code: 'invalid_union', message: 'Invalid input' };

  it('only a value absent from a parent that is there', () => {
    expect(missingValueDetail(union, { config: {} }, ['config', 'title'])).toEqual({ code: 'invalid_union', missing: true });
    expect(missingValueDetail(union, { config: { title: null } }, ['config', 'title'])).toBeUndefined();
    expect(missingValueDetail(union, {}, ['config', 'title'])).toBeUndefined();
    expect(missingValueDetail(union, {}, [])).toBeUndefined();
  });

  it('never replaces a sentence the schema wrote itself', () => {
    const issue = { code: 'invalid_union', message: 'Pick the object this rule protects.' };
    expect(missingValueDetail(issue, {}, ['object'])).toBeUndefined();
  });
});
