// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#45707 — "More fields" of the hook inspector draws each setting
 * from the row of the served form, which the server localized. It used to draw
 * the bare schema, whose texts are developer descriptions, English in every
 * language: a Chinese author read "Error handling strategy" under 错误处理.
 */

import { useState } from 'react';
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
import { SchemaForm } from '../SchemaForm';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

afterEach(cleanup);

const SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string', description: 'Hook unique name (snake_case)' },
    description: { type: 'string', description: 'What this hook does and why it exists' },
    onError: { type: 'string', enum: ['abort', 'log'], description: 'Error handling strategy' },
    memoryMb: { type: 'number', description: 'Memory cap of an exported handler' },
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

function renderMoreFields(serverForm: unknown, held: Record<string, unknown> = {}) {
  render(
    <HookDefaultInspector
      type="hook"
      name="note_time"
      draft={{ name: 'note_time', object: '*', events: ['beforeInsert'], ...held }}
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

  it('leaves out the rows drawn above, and a key the served form has no row for', () => {
    renderMoreFields(SERVED_FORM);
    expect(screen.queryByText('钩子的名称')).toBeNull();
    expect(screen.queryByText('Memory cap of an exported handler')).toBeNull();
  });

  it('draws a key the served form has no row for on a hook that holds it', () => {
    renderMoreFields(SERVED_FORM, { memoryMb: 64 });
    expect(screen.getByText('Memory cap of an exported handler')).toBeTruthy();
  });

  it('keeps that row while its box is empty, so a new value can be typed', () => {
    function Host() {
      const [draft, setDraft] = useState<Record<string, unknown>>({
        name: 'note_time', object: '*', events: ['beforeInsert'], memoryMb: 64,
      });
      return (
        <HookDefaultInspector
          type="hook"
          name="note_time"
          draft={draft}
          onPatch={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
          readOnly={false}
          locale={'zh-CN' as never}
          serverSchema={SCHEMA}
          serverForm={SERVED_FORM as never}
        />
      );
    }
    render(<Host />);
    const input = screen.getByDisplayValue('64');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(screen.getByText('Memory cap of an exported handler')).toBeTruthy();
    expect(input.isConnected).toBe(true);
    fireEvent.change(input, { target: { value: '128' } });
    fireEvent.blur(input);
    expect(screen.getByDisplayValue('128')).toBeTruthy();
  });

  it('CONTROL — with no served form the schema is drawn, as before', () => {
    renderMoreFields(undefined);
    expect(screen.getByText('Error handling strategy')).toBeTruthy();
  });
});

describe('HookDefaultInspector — More fields, a row as wide as its served section (objectstack#46635)', () => {
  // The served section has two columns and Description spans both. The inspector
  // draws the rows in one column: a span of two made the grid grow a second,
  // content-wide one, which left about 30 px for every other row.
  it('spans no more columns than the grid it is drawn in has', () => {
    renderMoreFields({
      ...SERVED_FORM,
      sections: [
        SERVED_FORM.sections[0],
        {
          ...SERVED_FORM.sections[1],
          columns: 2,
          fields: [{ field: 'description', label: '描述', colSpan: 2 }, { field: 'onError', label: '错误处理' }],
        },
      ],
    });
    const cell = screen.getByText('描述').closest<HTMLElement>('[style*="grid-column"]')!;
    expect(cell.parentElement!.style.gridTemplateColumns).toContain('repeat(1,');
    expect(cell.style.gridColumn).toBe('span 1');
  });

  it('keeps the span of a row in the two-column section itself', () => {
    render(
      <SchemaForm
        schema={SCHEMA}
        form={{
          type: 'simple',
          sections: [{ columns: 2, fields: [{ field: 'description', label: '描述', colSpan: 2 }, { field: 'onError', label: '错误处理' }] }],
        } as never}
        value={{}}
        onChange={vi.fn()}
      />,
    );
    const cellOf = (label: string) => screen.getByText(label).closest<HTMLElement>('[style*="grid-column"]')!;
    expect(cellOf('描述').parentElement!.style.gridTemplateColumns).toContain('repeat(2,');
    expect(cellOf('描述').style.gridColumn).toBe('span 2');
    expect(cellOf('错误处理').style.gridColumn).toBe('span 1');
  });
});
