// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { bundledScriptHeader } from '@objectstack/spec/data';
import { t } from '../i18n';
import { FlowScriptBodyField } from './FlowScriptBodyField';

afterEach(cleanup);

const mount = (value: unknown, disabled = false) => {
  const onCommit = vi.fn();
  render(<FlowScriptBodyField label="Script" value={value} onCommit={onCommit} disabled={disabled} locale="en-US" />);
  return onCommit;
};
const type = (text: string) => fireEvent.change(screen.getByLabelText('Script'), { target: { value: text } });

describe('FlowScriptBodyField (objectstack#47329)', () => {
  it('the first text makes a sandboxed JS body, and an emptied box takes the body off the step', () => {
    const first = mount(undefined);
    expect(screen.queryByTestId('flow-script-capabilities')).toBeNull();
    type('return 1;');
    expect(first).toHaveBeenLastCalledWith({ language: 'js', source: 'return 1;' });
    cleanup();

    const stored = mount({ language: 'js', source: 'return 1;', capabilities: ['log'], timeoutMs: 100 });
    type('return 2;');
    expect(stored).toHaveBeenLastCalledWith({ language: 'js', source: 'return 2;', capabilities: ['log'], timeoutMs: 100 });
    type('');
    expect(stored).toHaveBeenLastCalledWith(undefined);
  });

  it('offers `log` and `crypto.uuid`, and flags a stored grant a step cannot have', () => {
    const commit = mount({ language: 'js', source: 'return 1;', capabilities: ['api.read'] });
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    expect(screen.getByTestId('flow-script-capabilities').textContent).toContain(t('engine.inspector.flowNode.script.capabilityNotForStep', 'en-US'));
    expect(screen.getByTestId('flow-script-capabilities').textContent).not.toContain('email.send');
    fireEvent.click(screen.getByLabelText(/api\.read/));
    expect(commit).toHaveBeenLastCalledWith({ language: 'js', source: 'return 1;', capabilities: [] });
  });

  it('a script made from a project file starts locked, under the note that names the file', () => {
    mount({ language: 'js', source: `${bundledScriptHeader({ file: 'logic/days.ts', name: 'countDays' })}\nreturn 1;` });
    expect(screen.getByTestId('bundled-script-note').textContent).toContain('logic/days.ts');
    expect((screen.getByLabelText('Script') as HTMLTextAreaElement).readOnly).toBe(true);
  });

  it('a reader who is served no source is told that the step runs a script, and is shown no empty box', () => {
    mount({ language: 'js', capabilities: [] }, true);
    expect(screen.getByTestId('flow-script-without-source').textContent).toBe(t('engine.inspector.flowNode.script.withoutSource', 'en-US'));
    expect(screen.queryByTestId('flow-script-source')).toBeNull();
  });
});
