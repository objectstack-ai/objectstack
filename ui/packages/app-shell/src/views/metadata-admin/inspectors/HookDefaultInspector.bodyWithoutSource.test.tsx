// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Handler source is served to authors. A reader who is not one is served a
 * hook's `body` without its `source`. The inspector then says, in the action
 * preview's own sentence, that the hook runs an inline script body; it never
 * draws an empty code box, which reads as a hook without code.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
// The inspector's fields load these on first use; paid here, at collection, not inside a case.
import '@objectstack/metadata-core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

const state = vi.hoisted(() => {
  const metadataClient: Record<string, unknown> = { get: vi.fn(async () => undefined), list: vi.fn(async () => []) };
  metadataClient.withPreviewDrafts = () => metadataClient;
  return { metadataClient };
});
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { t } from '../i18n';
import { HookDefaultInspector } from './HookDefaultInspector';

afterEach(cleanup);

function mount(body: unknown, readOnly: boolean) {
  render(
    <HookDefaultInspector
      type="hook"
      name="guard_total"
      draft={{ name: 'guard_total', object: 'invoice', events: ['beforeInsert'], ...(body === undefined ? {} : { body }) }}
      onPatch={vi.fn()}
      readOnly={readOnly}
      locale={'en-US' as never}
    />,
  );
}

const SENTENCE = t('engine.actionPreview.handler.scriptBody', 'en-US');

describe('HookDefaultInspector: a body served without its source', () => {
  it('says the hook runs an inline script body, in the action preview’s sentence, and draws no code box', () => {
    mount({ language: 'js', capabilities: ['log'] }, true);
    expect(screen.getByTestId('hook-body-without-source').textContent).toBe(SENTENCE);
    expect(screen.queryByTestId('hook-body-source')).toBeNull();
  });

  it('an expression body served without its source reads the same', () => {
    mount({ language: 'expression' }, true);
    expect(screen.getByTestId('hook-body-without-source').textContent).toBe(SENTENCE);
    expect(screen.queryByTestId('hook-body-source')).toBeNull();
  });

  it('control: with its source, a reader who cannot edit is shown the code, read-only', () => {
    mount({ language: 'js', source: 'return;' }, true);
    const box = screen.getByTestId('hook-body-source') as HTMLTextAreaElement;
    expect(box.value).toBe('return;');
    expect(box.disabled).toBe(true);
    expect(screen.queryByTestId('hook-body-without-source')).toBeNull();
  });

  it('control: an author who has not written the code yet is given the empty code box', () => {
    mount({ language: 'js' }, false);
    expect((screen.getByTestId('hook-body-source') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByTestId('hook-body-without-source')).toBeNull();
  });

  it('control: a hook with no body is given the code box, whoever reads it', () => {
    mount(undefined, true);
    expect(screen.getByTestId('hook-body-source')).toBeTruthy();
    expect(screen.queryByTestId('hook-body-without-source')).toBeNull();
  });
});
