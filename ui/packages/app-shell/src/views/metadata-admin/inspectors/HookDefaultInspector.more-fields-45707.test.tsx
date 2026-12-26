// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45707 — "More fields" of the hook inspector draws each setting
 * from the row of the served form, which the server localized. It used to draw
 * the bare schema, whose texts are developer descriptions, English in every
 * language: a Chinese author read "Error handling strategy" under 错误处理.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
// The inspector's fields load these on first use; paid here, at collection, not inside a case.
import '@objectstack/metadata-core';
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';

const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { t } from '../i18n';
import { HookDefaultInspector } from './HookDefaultInspector';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

afterEach(cleanup);

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Hook unique name (snake_case)' },
    description: { type: 'string', description: 'What this hook does and why it exists' },
    onError: { type: 'string', enum: ['abort', 'log'], description: 'Error handling strategy' },
    tags: { type: 'string', description: 'A key the form has no row for' },
  },
};

const SERVED_FORM = {
  type: 'simple',
  sections: [
    { label: '基础信息', fields: [{ field: 'name', label: '名称', helpText: '钩子的名称' }] },
    {
      label: '高级',
      fields: [
        { field: 'description', label: '描述', helpText: '写明钩子做什么。' },
        { field: 'onError', label: '错误处理', helpText: '钩子出错时怎么办。' },
      ],
    },
  ],
};

function renderMoreFields(serverForm: unknown) {
  render(
    <HookDefaultInspector
      type="hook"
      name="note_time"
      draft={{ name: 'note_time', object: '*', events: ['beforeInsert'] }}
      onPatch={vi.fn()}
      readOnly={false}
      locale={'zh-CN' as never}
      serverSchema={SCHEMA}
      serverForm={serverForm as never}
    />,
  );
  const heading = screen.queryByText(t('engine.inspector.moreFields', 'zh-CN'));
  const summary = heading?.closest('summary');
  if (summary) fireEvent.click(summary);
}

describe('HookDefaultInspector — More fields (objectstack#45707)', () => {
  it('shows the served row’s name and help, not the schema’s text', () => {
    renderMoreFields(SERVED_FORM);
    expect(screen.getByText('写明钩子做什么。')).toBeTruthy();
    expect(screen.getByText('钩子出错时怎么办。')).toBeTruthy();
    expect(screen.queryByText('Error handling strategy')).toBeNull();
    expect(screen.queryByText('What this hook does and why it exists')).toBeNull();
  });

  it('keeps a key the served form has no row for, and hides the ones drawn above', () => {
    renderMoreFields(SERVED_FORM);
    expect(screen.getByText('A key the form has no row for')).toBeTruthy();
    expect(screen.queryByText('钩子的名称')).toBeNull();
  });

  it('CONTROL — with no served form the schema is drawn, as before', () => {
    renderMoreFields(undefined);
    expect(screen.getByText('Error handling strategy')).toBeTruthy();
  });
});
