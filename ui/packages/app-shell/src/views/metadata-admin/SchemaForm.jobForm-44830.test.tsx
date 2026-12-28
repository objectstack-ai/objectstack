// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44830 — the declared job form, drawn over the served job schema.
 *
 * A job's `schedule` is a union on `type`, and a union node declares no
 * `properties` of its own. The rows of a composite over one had no schema, so
 * the interval box was a JSON editor. The cron expression is a slot that takes
 * text or the `{ dialect, source }` envelope, and drew its own text box over an
 * envelope as a structured value.
 *
 * Pins:
 *  - `type` is a choice of the three members, and picks the rows shown;
 *  - the interval is a number box and writes a number;
 *  - a stored cron envelope shows as its text, an edit keeps the `dialect`, and
 *    text typed into an empty box is written as the bare text;
 *  - a value left from another member keeps its own control;
 *  - two members that share a `type` offer the key that tells them apart;
 *  - the retry box greys in no default it would refuse;
 *  - a retry block with no retry count, left with a switch in its default
 *    position, is taken out of the job;
 *  - a job without code offers no box for code, and a job with code shows its
 *    script read-only and asks for no import;
 *  - a stored job's handler can be cleared, which gives the import back;
 *  - an empty choice prompts in the session's language;
 *  - New lists `pull`, without which the save door refuses the job;
 *  - CONTROL: a composite over a plain object reads its rows as before.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@object-ui/plugin-detail';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { z } from 'zod';
import { I18nProvider } from '@object-ui/i18n';
import { getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { METADATA_FORM_REGISTRY } from '@objectstack/spec/system';

import { SchemaForm } from './SchemaForm';
import { registerBuiltinAnchors } from './anchors';
import { getMetadataResource } from './registry';

afterEach(cleanup);

type Json = Record<string, unknown>;

/**
 * What the server serves for a job: the OUTPUT derivation, where the cron
 * expression's text arm is an empty node wearing the erased-authoring mark
 * (`markErasedAuthoringInput` in metadata-protocol, which this package cannot
 * import; `SchemaForm.erasedArmMark-9830.test.tsx` holds the reader's side).
 */
function servedJobSchema(): Json {
  const schema = z.toJSONSchema(getMetadataTypeSchema('job')!, { unrepresentable: 'any' }) as Json;
  const { schedule } = schema.properties as { schedule: { anyOf?: Json[]; oneOf?: Json[] } };
  const cron = (schedule.anyOf ?? schedule.oneOf)!
    .map((member) => member.properties as Record<string, { const?: unknown; anyOf?: Json[] }>)
    .find((properties) => properties.type!.const === 'cron')!;
  const textArm = cron.expression!.anyOf!.find((arm) => Object.keys(arm).length === 0)!;
  textArm['x-objectstack-erased-authoring-input'] = { version: 1, type: 'string' };
  return schema;
}

const SCHEMA = servedJobSchema();

function renderJob(value: Json) {
  const onChange = vi.fn();
  render(
    <SchemaForm
      schema={SCHEMA as never}
      form={METADATA_FORM_REGISTRY.job as never}
      value={value}
      onChange={onChange}
    />,
  );
  return () => onChange.mock.calls.at(-1)![0] as Json & { schedule: Json };
}

describe('the job form over the served schema (objectstack#44830)', () => {
  it('⭐ no choice made: the schedule asks how the job repeats, and nothing else', () => {
    renderJob({ name: 'nightly' });
    expect(screen.getByText('Repeats')).toBeInTheDocument();
    for (const label of ['Cron expression', 'Interval (ms)', 'Run at']) {
      expect(screen.queryByLabelText(new RegExp(`^${label.replace(/[()]/g, '\\$&')}`))).toBeNull();
    }
  });

  it('⭐ the interval is a number box and writes a number', () => {
    const written = renderJob({ name: 'nightly', schedule: { type: 'interval', intervalMs: 60000 } });
    const box = screen.getByLabelText(/^Interval \(ms\)/);
    expect(box).toHaveAttribute('type', 'number');
    expect(box).toHaveValue(60000);
    fireEvent.change(box, { target: { value: '3600000' } });
    expect(written().schedule).toEqual({ type: 'interval', intervalMs: 3600000 });
  });

  it('⭐ a stored cron envelope shows as its text, and an edit keeps its dialect', () => {
    const written = renderJob({
      name: 'nightly',
      schedule: { type: 'cron', expression: { dialect: 'cron', source: '0 2 * * *' } },
    });
    const box = screen.getByLabelText(/^Cron expression/);
    expect(box.tagName).toBe('INPUT');
    expect(box).toHaveValue('0 2 * * *');
    fireEvent.change(box, { target: { value: '0 3 * * *' } });
    expect(written().schedule.expression).toEqual({ dialect: 'cron', source: '0 3 * * *' });
  });

  it('text typed into an empty cron box is written as text', () => {
    const written = renderJob({ name: 'nightly', schedule: { type: 'cron' } });
    fireEvent.change(screen.getByLabelText(/^Cron expression/), { target: { value: '0 2 * * *' } });
    expect(written().schedule).toEqual({ type: 'cron', expression: '0 2 * * *' });
  });

  it('a value left from another choice is still shown, in its own control', () => {
    renderJob({ name: 'nightly', schedule: { type: 'once', at: '2030-01-31T02:00:00Z', intervalMs: 60000 } });
    expect(screen.getByLabelText(/^Interval \(ms\)/)).toHaveAttribute('type', 'number');
    expect(screen.getByLabelText(/^Run at/)).toHaveValue('2030-01-31T02:00:00Z');
  });

  it('two members that share a type offer the key that tells them apart', () => {
    const member = (type: string, grant: string | undefined, own: string) => ({
      type: 'object',
      properties: {
        type: { type: 'string', const: type },
        ...(grant ? { grant: { type: 'string', const: grant } } : {}),
        [own]: { type: 'number' },
      },
      required: ['type'],
    });
    const schema = {
      type: 'object',
      properties: {
        auth: { anyOf: [member('oauth2', 'code', 'a'), member('oauth2', 'client', 'b'), member('none', undefined, 'c')] },
      },
    };
    const fields = ['type', 'grant', 'a', 'b'].map((field) => ({ field, label: `Row ${field}` }));
    render(
      <SchemaForm
        schema={schema as never}
        form={{ type: 'simple', sections: [{ label: 'S', fields: [{ field: 'auth', type: 'composite', fields }] }] } as never}
        value={{ auth: { type: 'oauth2', grant: 'client', b: 4 } }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText(/^Row type/)).toHaveAttribute('role', 'combobox');
    expect(screen.getByLabelText(/^Row grant/)).toHaveAttribute('role', 'combobox');
    expect(screen.getByLabelText(/^Row b/)).toHaveValue(4);
    expect(screen.getByLabelText(/^Row a/)).toHaveAttribute('type', 'number');
  });

  it('a default outside the box\'s own bounds is not shown as the value in force', () => {
    renderJob({ name: 'nightly', schedule: { type: 'cron' }, retryPolicy: {} });
    fireEvent.click(screen.getByText('Time limit and retries'));
    expect(screen.getByLabelText(/^Number of retries/)).not.toHaveAttribute('placeholder');
    // CONTROL: a default the box accepts still greys in.
    expect(screen.getByLabelText(/^First wait/)).toHaveAttribute('placeholder', '1000');
  });

  it('⭐ a switch turned on and off again leaves no retry block behind', () => {
    const written = renderJob({ name: 'nightly', schedule: { type: 'cron' }, retryPolicy: { jitter: true } });
    fireEvent.click(screen.getByText('Time limit and retries'));
    fireEvent.click(screen.getByLabelText(/^Vary the wait/));
    expect(written()).toEqual({ name: 'nightly', schedule: { type: 'cron' } });
  });

  it('⭐ clearing the number of retries clears the block, unless it holds another answer', () => {
    const block = (retryPolicy: Json) => {
      const written = renderJob({ name: 'nightly', schedule: { type: 'cron' }, retryPolicy });
      fireEvent.click(screen.getByText('Time limit and retries'));
      fireEvent.change(screen.getByLabelText(/^Number of retries/), { target: { value: '' } });
      cleanup();
      return written().retryPolicy;
    };
    expect(block({ maxRetries: 3 })).toBeUndefined();
    expect(block({ maxRetries: 3, jitter: false })).toBeUndefined();
    expect(block({ maxRetries: 3, jitter: true })).toEqual({ jitter: true });
    // A number equal to its default may be half typed.
    expect(block({ maxRetries: 3, backoffMs: 1000 })).toEqual({ backoffMs: 1000 });
  });

  it('⭐ a job without code offers no box for code', () => {
    renderJob({ name: 'nightly', schedule: { type: 'cron' } });
    expect(screen.queryByText('Code from a package')).toBeNull();
    expect(screen.getByLabelText(/^Mapping/)).toBeInTheDocument();
  });

  it('⭐ a job with a script shows it read-only and asks for no import', () => {
    renderJob({ name: 'nightly', schedule: { type: 'cron' }, body: { language: 'js', source: 'return 1;', memoryMb: 64 } });
    fireEvent.click(screen.getByText('Code from a package'));
    expect(screen.getByLabelText(/^Memory limit/)).toHaveValue(64);
    expect(screen.getByLabelText(/^Memory limit/)).toHaveAttribute('readonly');
    expect(screen.queryByText('Data to import')).toBeNull();
    expect(screen.getByLabelText(/^Organization/)).toBeInTheDocument();
    expect(screen.queryByText('Handler')).toBeNull();
  });

  it('⭐ a stored job that names a handler can be turned into an import', () => {
    const stored = { name: 'nightly', schedule: { type: 'cron' }, handler: 'sync_orders' };
    const written = renderJob(stored);
    expect(screen.queryByLabelText(/^Mapping/)).toBeNull();
    fireEvent.click(screen.getByText('Code from a package'));
    fireEvent.change(screen.getByLabelText(/^Handler/), { target: { value: '' } });
    expect(written()).toEqual({ name: 'nightly', schedule: { type: 'cron' } });
    cleanup();
    renderJob(written());
    expect(screen.getByLabelText(/^Mapping/)).toBeInTheDocument();
    expect(screen.queryByText('Code from a package')).toBeNull();
  });

  it.each([
    ['ja', '選択…'],
    ['de', 'Auswählen…'],
    ['zh-CN', '请选择…'],
  ])('%s: an empty choice prompts in the session language', async (language, prompt) => {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <SchemaForm schema={SCHEMA as never} form={METADATA_FORM_REGISTRY.job as never} value={{}} onChange={vi.fn()} />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('combobox')[0]).toHaveTextContent(prompt));
  });

  it('CONTROL: a composite over a plain object reads its rows as before', () => {
    renderJob({ name: 'nightly', schedule: { type: 'cron' }, pull: { mapping: 'orders_import' } });
    expect(screen.getByLabelText(/^Mapping/)).toHaveValue('orders_import');
  });

  it('⭐ New asks for the import a job needs to be saved', () => {
    registerBuiltinAnchors();
    const { createFields } = getMetadataResource('job')!;
    expect(createFields).toContain('pull');
    expect(createFields).toContain('schedule');
    // Every key it lists is one the schema declares.
    expect(Object.keys(SCHEMA.properties as Json)).toEqual(expect.arrayContaining(createFields!));
  });
});
