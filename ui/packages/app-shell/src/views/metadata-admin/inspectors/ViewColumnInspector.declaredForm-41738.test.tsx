// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41738 — the view column inspector renders the `columns` row the
 * view authoring form declares, in the Studio's language.
 *
 * The inspector drew the `ListColumn` JSONSchema with no form, so a zh-CN
 * author read every column input by its English schema title (Width (px),
 * Alignment, Prefix …) with the schema's English `.describe()` prose under it,
 * and the declared `prefix` composite with its translated leaves was drawn by
 * no Studio surface. Pins:
 *
 *  1. the declaration the inspector reads: the `prefix` row is a composite
 *     whose two children carry a declared label and help, and whose Display
 *     options are exactly `ColumnPrefixSchema`'s enum;
 *  2. the inspector's form is that row's children, every one of them, so a
 *     row added to the declaration reaches the panel;
 *  3. under zh-CN the panel shows the overlay's labels, no English row label
 *     and no schema description; the prefix composite draws its zh leaves;
 *  4. CONTROL — under en the same rows keep the spec's English labels, and the
 *     schema's prose stays off the panel there too (a column is a repeater
 *     row: curated help only).
 */

import '@testing-library/jest-dom/vitest';
// The column inspector's SchemaForm reaches these dynamic imports; their first
// load is paid at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import * as React from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { z } from 'zod';
import { I18nProvider } from '@object-ui/i18n';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { ColumnPrefixSchema, viewForm } from '@objectstack/spec/ui';

// The inspector renders FieldsListEditor, whose `useObjectFields` reaches for
// the shared metadata client. The variant below binds no object so the hook
// short-circuits; stub the client so no case can reach the network.
const state = vi.hoisted(() => ({
  metadataClient: { get: vi.fn(async () => undefined), list: vi.fn(async () => [] as unknown[]) },
}));
vi.mock('../useMetadata', () => ({
  useMetadataClient: () => state.metadataClient,
}));

import { ViewColumnInspector, getListColumnForm } from './ViewColumnInspector';
import { getListColumnSchema } from '../view-schema';

beforeAll(async () => {
  await loadStudioCatalogue('zh');
});
afterEach(cleanup);

type Field = { field: string; label?: string; helpText?: string; type?: string; options?: Array<{ value: unknown }>; fields?: Field[] };

/** The `columns` row of the spec's view form, as declared. */
function declaredColumnsRow(): Field {
  for (const section of viewForm.sections ?? []) {
    for (const f of (section.fields ?? []) as Array<string | Field>) {
      if (typeof f !== 'string' && f.field === 'columns') return f;
    }
  }
  throw new Error('viewForm declares no columns row');
}

/** Every `description` keyword in a JSON schema, at any depth. */
function schemaDescriptions(node: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => schemaDescriptions(n, out));
  else if (node && typeof node === 'object') {
    for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'description' && typeof val === 'string') out.add(val);
      else schemaDescriptions(val, out);
    }
  }
  return out;
}

const COLUMN = { field: 'name', width: 120, align: 'left', prefix: { field: 'status', type: 'badge' } };

function mount(language: 'zh' | 'en') {
  return render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <ViewColumnInspector
        type="view"
        name="tasks"
        draft={{ name: 'tasks', label: 'Tasks', list: { type: 'grid', columns: [COLUMN] } }}
        selection={{ kind: 'column', id: 'list.columns[0]' } as never}
        onPatch={() => {}}
        onClearSelection={() => {}}
        onSelectionChange={() => {}}
        readOnly={false}
        locale={(language === 'zh' ? 'zh-CN' : 'en-US') as never}
      />
    </I18nProvider>,
  );
}

/** The row labels of the inspector's spec form (identity rows excluded). */
const DETAIL_ROWS = ['width', 'align', 'hidden', 'sortable', 'resizable', 'wrap', 'type', 'pinned', 'summary', 'prefix', 'link', 'action'];

describe('#41738 — the column prefix declaration the inspector reads', () => {
  it('prefix is a composite whose two children carry a declared label and help', () => {
    const prefix = declaredColumnsRow().fields?.find((f) => f.field === 'prefix');
    expect(prefix?.type).toBe('composite');
    expect(prefix?.fields?.map((f) => f.field)).toEqual(['field', 'type']);
    for (const child of prefix?.fields ?? []) {
      expect(child.label, `prefix.${child.field} label`).toMatch(/\S/);
      expect(child.helpText, `prefix.${child.field} helpText`).toMatch(/\S/);
    }
  });

  it('prefix Display options are exactly ColumnPrefixSchema’s enum', () => {
    const declared = declaredColumnsRow().fields?.find((f) => f.field === 'prefix')?.fields?.find((f) => f.field === 'type');
    const schema = z.toJSONSchema(ColumnPrefixSchema, { io: 'input', unrepresentable: 'any' }) as unknown as {
      properties: { type: { enum: string[] } };
    };
    expect(schema.properties.type.enum.length).toBeGreaterThan(0);
    expect((declared?.options ?? []).map((o) => o.value)).toEqual(schema.properties.type.enum);
  });

  it('the inspector’s form is every declared child of the columns row', () => {
    const declared = (declaredColumnsRow().fields ?? []).map((f) => f.field);
    for (const locale of ['zh-CN', 'en-US']) {
      const fields = (getListColumnForm(locale)?.sections ?? []).flatMap((s) =>
        ((s.fields ?? []) as Array<string | Field>).map((f) => (typeof f === 'string' ? f : f.field)),
      );
      expect(fields, locale).toEqual(declared);
    }
    expect(declared).toEqual(expect.arrayContaining(DETAIL_ROWS));
  });
});

describe('#41738 — the column inspector reads in the Studio’s language', () => {
  const englishLabels = () => {
    const children = declaredColumnsRow().fields ?? [];
    return [
      ...children.filter((f) => DETAIL_ROWS.includes(f.field)).map((f) => f.label!),
      ...(children.find((f) => f.field === 'prefix')?.fields ?? []).map((f) => f.label!),
    ];
  };

  it('zh-CN: overlay labels and the prefix leaves; no English row label, no schema description', async () => {
    const { container } = mount('zh');
    await screen.findByText('宽度（像素）');
    for (const label of ['对齐方式', '隐藏', '可排序', '可调整大小', '自动换行', '渲染器类型', '固定', '汇总', '前缀', '显示方式', '主链接', '点击操作']) {
      expect(screen.getByText(label), label).toBeInTheDocument();
    }
    // The prefix composite's two children, with their translated help.
    expect(screen.getByText('其值显示在单元格值之前的字段。')).toBeInTheDocument();
    expect(screen.getByText('将值显示为徽标或纯文本。')).toBeInTheDocument();
    // The stored Display value is named by the overlay's option name.
    expect(screen.getByText('徽标')).toBeInTheDocument();

    const labels = Array.from(container.querySelectorAll('label')).map((l) => l.textContent?.trim() ?? '');
    for (const english of englishLabels()) {
      expect(labels, `English row label "${english}"`).not.toContain(english);
    }
    const text = container.textContent ?? '';
    for (const prose of schemaDescriptions(getListColumnSchema())) {
      expect(text, `schema description "${prose}"`).not.toContain(prose);
    }
  });

  it('CONTROL — en: the spec’s English labels, and still no schema description', async () => {
    const { container } = mount('en');
    await screen.findByText('Width (px)');
    expect(screen.getByText('Display')).toBeInTheDocument();
    expect(screen.getByText('Show the value as a badge or as plain text.')).toBeInTheDocument();
    const text = container.textContent ?? '';
    for (const prose of schemaDescriptions(getListColumnSchema())) {
      expect(text, `schema description "${prose}"`).not.toContain(prose);
    }
  });
});
