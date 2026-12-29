// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47039 (ADR-0171) — a script that `os push` made from a function
 * is shown read-only with the file that holds the function, in each editor of a
 * script; any other script is edited as before.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { bundledScriptHeader } from '@objectstack/spec/data';
// The inspectors' fields load these on first use; paid here, at collection, not inside a case.
import '@objectstack/metadata-core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

const state = vi.hoisted(() => {
  const metadataClient: Record<string, unknown> = { get: vi.fn(async () => undefined), list: vi.fn(async () => []) };
  metadataClient.withPreviewDrafts = () => metadataClient;
  return { metadataClient };
});
vi.mock('./useMetadata', () => ({ useMetadataClient: () => state.metadataClient }));
vi.mock('./useMonacoFallback', () => ({ useMonacoFallback: () => ['unavailable', () => undefined] }));

import { tFormat } from './i18n';
import { CodeWidget } from './widgets';
import { ActionDefaultInspector } from './inspectors/ActionDefaultInspector';
import { HookDefaultInspector } from './inspectors/HookDefaultInspector';

afterEach(cleanup);

const ORIGIN = { file: 'logic/rules.ts', name: 'checkDays' };
const MADE = `${bundledScriptHeader(ORIGIN)}\nreturn 1;`;
const onPatch = vi.fn();
const base = { onPatch, readOnly: false, locale: 'en-US' as never };
const body = (source: string) => ({ language: 'js', source, capabilities: [] });

const EDITORS: Array<[string, (source: string) => React.ReactElement]> = [
  ['the hook inspector', (source) => <HookDefaultInspector {...base} type="hook" name="h" draft={{ name: 'h', object: 'o', events: ['beforeInsert'], body: body(source) }} />],
  ['the action inspector', (source) => <ActionDefaultInspector {...base} type="action" name="a" draft={{ name: 'a', label: 'A', type: 'script', body: body(source) }} />],
  ['the code field of a form', (source) => <CodeWidget schema={{ type: 'string' }} value={source} onChange={onPatch} />],
];

describe.each(EDITORS)('%s', (_name, editor) => {
  const box = (source: string): HTMLTextAreaElement => {
    render(editor(source));
    return screen.getAllByRole<HTMLTextAreaElement>('textbox').find((el) => el.value === source)!;
  };

  it('shows a script made by a push read-only, with its file', () => {
    expect(box(MADE).readOnly).toBe(true);
    expect(screen.getByTestId('bundled-script-note').textContent).toBe(tFormat('engine.form.bundledScript', 'en-US', ORIGIN));
  });

  it('control: edits a script written in the environment', () => {
    onPatch.mockClear();
    const el = box('return 1;');
    expect(el.readOnly).toBe(false);
    expect(screen.queryByTestId('bundled-script-note')).toBeNull();
    fireEvent.change(el, { target: { value: 'return 2;' } });
    expect(onPatch).toHaveBeenCalled();
  });
});
