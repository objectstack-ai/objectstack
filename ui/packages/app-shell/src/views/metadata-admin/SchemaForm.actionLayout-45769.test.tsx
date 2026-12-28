// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45769 — the Action layout rows of an object's Details form, over
 * the object form and the object schema the server serves: taking the last name
 * away stores no empty list, a stored one is shown with a way back, and names
 * under More alone are stored with the empty button list the schema requires.
 */

import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { z } from 'zod';
import { ObjectSchema, objectForm } from '@objectstack/spec/data';
// SchemaForm reaches these through dynamic imports; their first load is paid
// here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { SchemaForm, type FormFieldSpec, type SchemaFormIssue } from './SchemaForm';
import { actionLayoutAtRest } from './actionLayoutArm';
import { t } from './i18n';

afterEach(cleanup);

const row = (objectForm.sections ?? [])
  .flatMap((s) => (s.fields ?? []) as Array<string | FormFieldSpec>)
  .find((f) => typeof f === 'object' && f.field === 'actionLayout') as FormFieldSpec;
const served = z.toJSONSchema(ObjectSchema as unknown as z.ZodType, { unrepresentable: 'any', io: 'output' }) as Record<string, any>;
const schema = { type: 'object', properties: { actionLayout: served.properties.actionLayout }, $defs: served.$defs };

let draft: Record<string, unknown>;
function Harness({ initial, issues, readOnly }: { initial: Record<string, unknown>; issues?: SchemaFormIssue[]; readOnly?: boolean }) {
  const [value, setValue] = React.useState(initial);
  React.useEffect(() => { draft = value; }, [value]);
  return (
    <SchemaForm
      schema={schema}
      form={{ type: 'simple', sections: [{ label: 'Advanced', fields: [row] }] }}
      value={value}
      onChange={setValue}
      issues={issues}
      readOnly={readOnly}
    />
  );
}

const box = (arm: string, key: 'pinned' | 'more') => document.getElementById(`mdf-actionLayout.${arm}.${key}`) as HTMLInputElement;
const add = (arm: string, key: 'pinned' | 'more', name: string) => {
  fireEvent.change(box(arm, key), { target: { value: name } });
  fireEvent.keyDown(box(arm, key), { key: 'Enter' });
};
const takeAway = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name: t('engine.form.removeNamed', 'en-US').replace('{name}', name) }));
/** Whether the object schema takes the draft's layout, as the server's save does. */
const canBeSaved = () => (ObjectSchema as unknown as z.ZodObject).shape.actionLayout.safeParse(draft.actionLayout).success;

describe('Action layout, taking a name back (objectstack#45769)', () => {
  it.each(['list', 'record', 'selection'])('%s: a name added and taken away leaves nothing stored', (arm) => {
    render(<Harness initial={{ name: 'job' }} />);
    add(arm, 'pinned', 'approve_job');
    expect(draft).toEqual({ name: 'job', actionLayout: { [arm]: { pinned: ['approve_job'] } } });
    takeAway('approve_job');
    expect(draft).toEqual({ name: 'job' });

    add(arm, 'more', 'approve_job');
    takeAway('approve_job');
    expect(draft).toEqual({ name: 'job' });
  });

  it('one arm goes back to unset and the other arms stay', () => {
    render(<Harness initial={{ actionLayout: { list: { pinned: ['add_job'] }, record: { pinned: ['approve_job'] } } }} />);
    takeAway('approve_job');
    expect(draft).toEqual({ actionLayout: { list: { pinned: ['add_job'] } } });
  });

  it('the last button taken away beside More names is told, not hidden', () => {
    render(<Harness initial={{ actionLayout: { record: { pinned: ['approve_job'], more: ['close_job'] } } }} />);
    expect(screen.queryByTestId('action-layout-no-buttons')).toBeNull();
    takeAway('approve_job');
    expect(draft).toEqual({ actionLayout: { record: { pinned: [], more: ['close_job'] } } });
    expect(screen.getByTestId('action-layout-no-buttons')).toHaveTextContent(t('engine.form.actionLayoutNoButtons', 'en-US'));
  });
});

describe('Action layout, a stored empty list (objectstack#45769)', () => {
  it.each(['list', 'record', 'selection'])('%s: shown, kept while untouched, and one press brings it back to unset', (arm) => {
    render(<Harness initial={{ name: 'job', actionLayout: { [arm]: { pinned: [] } } }} />);
    const notice = screen.getByTestId('action-layout-no-buttons');
    expect(draft).toEqual({ name: 'job', actionLayout: { [arm]: { pinned: [] } } });
    fireEvent.click(within(notice).getByRole('button', { name: t('engine.form.actionLayoutReset', 'en-US') }));
    expect(draft).toEqual({ name: 'job' });
    expect(screen.queryByTestId('action-layout-no-buttons')).toBeNull();
  });

  it('read-only: said, with nothing to press', () => {
    render(<Harness initial={{ actionLayout: { record: { pinned: [] } } }} readOnly />);
    expect(within(screen.getByTestId('action-layout-no-buttons')).queryByRole('button')).toBeNull();
  });

  it('an arm that was never set says nothing', () => {
    render(<Harness initial={{ actionLayout: {} }} />);
    expect(screen.queryByTestId('action-layout-no-buttons')).toBeNull();
  });
});

describe('Action layout, names under More alone (objectstack#45769)', () => {
  it.each(['list', 'record', 'selection'])('%s: written with an empty button list, so it can be saved, and said', (arm) => {
    render(<Harness initial={{ name: 'job' }} />);
    add(arm, 'more', 'approve_job');
    expect(draft).toEqual({ name: 'job', actionLayout: { [arm]: { pinned: [], more: ['approve_job'] } } });
    expect(canBeSaved()).toBe(true);
    const notice = screen.getByTestId('action-layout-no-buttons');
    expect(notice).toHaveTextContent(t('engine.form.actionLayoutNoButtons', 'en-US'));
    fireEvent.click(within(notice).getByRole('button', { name: t('engine.form.actionLayoutReset', 'en-US') }));
    expect(draft).toEqual({ name: 'job' });
  });

  it('a button named afterwards is stored beside them, and the note goes', () => {
    render(<Harness initial={{}} />);
    add('record', 'more', 'close_job');
    add('record', 'pinned', 'approve_job');
    expect(draft).toEqual({ actionLayout: { record: { pinned: ['approve_job'], more: ['close_job'] } } });
    expect(screen.queryByTestId('action-layout-no-buttons')).toBeNull();
  });

  it('a refusal under an arm keeps its own words', () => {
    const issue = { path: 'actionLayout.record.pinned.0', message: '`Approve` is not an action name.' };
    render(<Harness initial={{ actionLayout: { record: { pinned: ['Approve'] } } }} issues={[issue]} />);
    expect(screen.getByTestId('schema-form-issue')).toHaveTextContent('is not an action name');
  });
});

describe('an emptied list outside Action layout is stored as written (objectstack#45769)', () => {
  it('the rule reads the path', () => {
    const empty = { formats: [] };
    expect(actionLayoutAtRest('exportOptions', empty)).toBe(empty);
    expect(actionLayoutAtRest('timeSegments', { bands: [] })).toEqual({ bands: [] });
    expect(actionLayoutAtRest('pagination', {})).toEqual({});
    expect(actionLayoutAtRest('actionLayout.record', { pinned: [] })).toBeUndefined();
    const more = { more: ['approve_job'] };
    expect(actionLayoutAtRest('exportOptions', more)).toBe(more);
  });
});
