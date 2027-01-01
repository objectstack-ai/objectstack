// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47693 — the columns of Setup's logs name what they store: a
 * notification's topic and channel, and the people of an approval action's
 * note. Each case goes through the cell a declared widget resolves to.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MetadataCtx, SchemaRendererProvider, type MetadataContextValue } from '@object-ui/react';
import { I18nProvider, createI18n } from '@object-ui/i18n';
import { getCellRenderer, resolveCellRendererType } from '@object-ui/fields';
// Imported at module scope so the lazy factories resolve at once.
import '../SetupLogCellFaces';
import { ApprovalNoteCell, NotificationChannelCell, NotificationTopicCell } from '../widget-ref-cell-renderers';
import { ApprovalActionTimeline } from '../../approval-progress/ApprovalActionTimeline.js';
import { DetailSection } from '@object-ui/plugin-detail';
import { parseEscalationNote } from '../../approval-progress/approvalNotes';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const USERS: Record<string, { id: string; name?: string }> = {
  u_amy: { id: 'u_amy', name: 'Amy Chen' },
  u_bob: { id: 'u_bob', name: 'Bob Li' },
  u_nameless: { id: 'u_nameless' },
};

function source() {
  return {
    find: vi.fn(async (_object: string, params: any) => ({
      data: (params?.$filter?.id?.$in ?? []).flatMap((id: string) => USERS[id] ?? []),
    })),
  };
}

const store = {
  apps: [], objects: [], dashboards: [], reports: [], pages: [],
  loading: false, error: null,
  refresh: async () => {}, invalidate: () => {},
  ensureType: vi.fn(async (type: string) => (type === 'position' ? [{ name: 'finance_lead', label: 'Finance Lead' }] : [])),
  getItem: async () => null,
  getItemsByType: () => [],
} as unknown as MetadataContextValue;

interface Row { value: unknown; action?: string }

function draw(widget: string, type: string, rows: Row[], language: 'en' | 'zh-CN' = 'en', ds: unknown = source()) {
  const Cell = getCellRenderer(resolveCellRendererType({ type, widget }));
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: language, detectBrowserLanguage: false })}>
      <MetadataCtx.Provider value={store}>
        <SchemaRendererProvider dataSource={ds as any}>
          {rows.map((row, i) => (
            <div key={i} data-testid={`cell-${i}`}>
              <Cell
                value={row.value}
                field={{ name: 'f', type } as any}
                dependentValues={row.action === undefined ? undefined : { action: row.action }}
              />
            </div>
          ))}
        </SchemaRendererProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
}

const cell = (i: number) => screen.getByTestId(`cell-${i}`);
const tooltip = (i: number) => cell(i).querySelector('[title]')?.getAttribute('title');

describe('the keys', () => {
  it('a declared widget resolves to its face, over the type each is declared on', () => {
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'notification-topic' }))).toBe(NotificationTopicCell);
    expect(getCellRenderer(resolveCellRendererType({ type: 'text', widget: 'notification-channel' }))).toBe(NotificationChannelCell);
    expect(getCellRenderer(resolveCellRendererType({ type: 'textarea', widget: 'approval-note' }))).toBe(ApprovalNoteCell);
  });
});

describe('notification-topic', () => {
  const answer = (status = 200) => {
    const mock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ data: { topics: [
        { value: '*', wildcard: true },
        { value: 'approval.ooo_skipped', label: '审批已转交代理人' },
        { value: 'app.unnamed' },
      ] } }),
      { status },
    ));
    vi.stubGlobal('fetch', mock);
    return mock;
  };

  it("reads as the sender's name for it, asked once in the reader's language, the stored topic in the tooltip", async () => {
    const mock = answer();
    draw('notification-topic', 'text', [{ value: 'approval.ooo_skipped' }, { value: 'legacy.gone' }, { value: 'app.unnamed' }, { value: '*' }], 'zh-CN');
    await waitFor(() => expect(cell(0)).toHaveTextContent(/^审批已转交代理人$/));
    expect(tooltip(0)).toBe('审批已转交代理人 (approval.ooo_skipped)');
    // A topic nothing names stays what is stored, muted.
    for (const [i, stored] of [[1, 'legacy.gone'], [2, 'app.unnamed']] as const) {
      expect(cell(i)).toHaveTextContent(stored);
      expect(cell(i).querySelector('[data-slot="unresolved-reference"]')).not.toBeNull();
    }
    expect(cell(3)).toHaveTextContent('全部主题（*）');
    expect(mock).toHaveBeenCalledTimes(1);
    expect(String(mock.mock.calls[0][0])).toMatch(/\/api\/v1\/messaging\/preference-options$/);
    expect(new Headers(mock.mock.calls[0][1]?.headers).get('accept-language')).toMatch(/^zh/);
  });

  it('CONTROL: a list the reader may not read calls no live topic unknown', async () => {
    const mock = answer(403);
    draw('notification-topic', 'text', [{ value: 'approval.ooo_skipped' }]);
    await waitFor(() => expect(mock).toHaveBeenCalled());
    await waitFor(() => expect(cell(0)).toHaveTextContent('approval.ooo_skipped'));
    expect(cell(0).querySelector('[data-slot="unresolved-reference"]')).toBeNull();
  });
});

describe('notification-channel', () => {
  it("reads as the channel's name; a plugin's own channel as its id", async () => {
    draw('notification-channel', 'text', [{ value: 'inbox' }, { value: 'carrier_pigeon' }, { value: '*' }], 'zh-CN');
    await waitFor(() => expect(tooltip(0)).toBe('站内 (inbox)'));
    expect(cell(0)).toHaveTextContent(/^站内$/);
    expect(cell(1)).toHaveTextContent('carrier_pigeon');
    expect(cell(2)).toHaveTextContent('全部渠道（*）');
  });
});

describe('approval-note', () => {
  it('names both people of an out-of-office hand-over and keeps the reason, in one read', async () => {
    const ds = source();
    draw('approval-note', 'textarea', [
      { action: 'ooo_substitute', value: 'u_amy → u_bob — 休假' },
      { action: 'ooo_substitute', value: 'u_bob → u_amy' },
    ], 'zh-CN', ds);
    await waitFor(() => expect(cell(0)).toHaveTextContent('从 Amy Chen 转给 Bob Li — 休假'));
    expect(cell(1)).toHaveTextContent('从 Bob Li 转给 Amy Chen');
    expect(tooltip(0)).not.toContain('u_amy');
    expect(ds.find).toHaveBeenCalledTimes(1);
  });

  it('a person gone, or whose name the reader may not read, is an unknown person; the stored note is in the tooltip', async () => {
    draw('approval-note', 'textarea', [
      { action: 'ooo_substitute', value: 'u_amy → u_gone' },
      { action: 'ooo_substitute', value: 'u_nameless → u_bob' },
    ], 'zh-CN');
    await waitFor(() => expect(cell(0)).toHaveTextContent('从 Amy Chen 转给未知人员'));
    await waitFor(() => expect(cell(1)).toHaveTextContent('从未知人员转给 Bob Li'));
    expect(tooltip(0)).toBe('从 Amy Chen 转给未知人员 (u_amy → u_gone)');
  });

  it('says what an SLA escalation does, and to whom by name', async () => {
    draw('approval-note', 'textarea', [
      { action: 'escalate', value: 'reassign → u_bob' },
      { action: 'escalate', value: 'reassign → finance_lead' },
      { action: 'escalate', value: 'reassign → position:finance_lead' },
      { action: 'escalate', value: 'notify → u_amy' },
      { action: 'escalate', value: 'notify' },
      { action: 'escalate', value: 'auto_approve' },
      { action: 'escalate', value: 'auto_reject' },
      { action: 'escalate', value: 'reassign → lee@example.com' },
      { action: 'escalate', value: 'reassign → u_gone — not applied: nobody holds it.' },
      { action: 'escalate', value: 'reassign → position:gone' },
    ], 'zh-CN');
    const said = [
      '转给 Bob Li', '转给 Finance Lead', '转给 Finance Lead', '提醒审批人和 Amy Chen', '提醒审批人', '自动通过', '自动拒绝',
      '转给 lee@example.com', '转给未知的人员或岗位 — not applied: nobody holds it.', '转给未知的人员或岗位',
    ];
    for (const [i, text] of said.entries()) await waitFor(() => expect(cell(i).textContent).toBe(text));
  });

  it('CONTROL: what a person wrote draws as written, also where it looks like a stored note', async () => {
    draw('approval-note', 'textarea', [
      { action: 'approve', value: 'u_amy → u_bob' },
      { action: 'comment', value: 'notify' },
      { value: 'u_amy → u_bob' },
      { action: 'escalate', value: 'SLA escalated by hand' },
    ]);
    await waitFor(() => expect(cell(0)).toHaveTextContent('u_amy → u_bob'));
    expect(cell(1)).toHaveTextContent(/^notify$/);
    expect(cell(2)).toHaveTextContent('u_amy → u_bob');
    expect(cell(3)).toHaveTextContent('SLA escalated by hand');
  });
});

describe('approval-note on a record page', () => {
  const onRecordPage = (row: Record<string, unknown>) => render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'zh-CN', detectBrowserLanguage: false })}>
      <MetadataCtx.Provider value={store}>
        <SchemaRendererProvider dataSource={source() as any}>
          <DetailSection
            section={{ title: 'Action', fields: [{ name: 'comment', label: 'Comment', type: 'textarea', widget: 'approval-note' }] } as any}
            data={row}
          />
        </SchemaRendererProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );
  const drawn = (start: string) => screen.getByText((_, el) => el?.children.length === 0 && !!el.textContent?.startsWith(start));

  it('shows all the lines a person wrote', async () => {
    const written = '金额不对。\n请按合同第三条重新计算，\n再提交一次。';
    onRecordPage({ action: 'reject', comment: written });
    await waitFor(() => expect(drawn('金额不对').textContent).toBe(written));
    expect(drawn('金额不对')).toHaveClass('whitespace-pre-wrap');
    expect(drawn('金额不对')).not.toHaveClass('truncate');
  });

  it('shows a hand-over and an escalation in full, their explanation included', async () => {
    onRecordPage({ action: 'escalate', comment: 'reassign → u_bob — not applied: nobody can act. The approvers were kept.' });
    await waitFor(() => expect(drawn('转给 Bob Li').textContent).toBe('转给 Bob Li — not applied: nobody can act. The approvers were kept.'));
    expect(drawn('转给 Bob Li')).toHaveClass('whitespace-pre-wrap');
    cleanup();
    onRecordPage({ action: 'ooo_substitute', comment: 'u_amy → u_bob — 休假' });
    await waitFor(() => expect(drawn('从 Amy Chen 转给 Bob Li')).toHaveClass('whitespace-pre-wrap'));
  });

  it('CONTROL: a list cell stays one line', async () => {
    draw('approval-note', 'textarea', [{ action: 'reject', value: '第一行\n第二行' }], 'zh-CN');
    await waitFor(() => expect(cell(0).querySelector('.truncate')).not.toBeNull());
  });
});

describe("an escalation on a request's timeline", () => {
  const timeline = (comment: string) => render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'zh-CN', detectBrowserLanguage: false })}>
      <MetadataCtx.Provider value={store}>
        <SchemaRendererProvider dataSource={source() as any}>
          <ApprovalActionTimeline
            actions={[{ id: 'a1', request_id: 'r1', action: 'escalate', actor_id: 'system:sla', comment, created_at: '2026-12-14T08:00:00Z' }]}
          />
        </SchemaRendererProvider>
      </MetadataCtx.Provider>
    </I18nProvider>,
  );

  it("names the person, with the server's sentence as the row's note", async () => {
    timeline('reassign → u_bob — not applied: nobody can act.');
    await waitFor(() => expect(screen.getByTestId('escalation-does').textContent).toBe('转给 Bob Li'));
    expect(screen.getByRole('listitem').textContent).toContain('"not applied: nobody can act."');
    expect(screen.getByRole('listitem').textContent).not.toContain('u_bob');
  });

  it('CONTROL: a note of another shape shows as written', () => {
    timeline('handled by phone');
    expect(screen.getByText('"handled by phone"')).toBeInTheDocument();
  });
});

describe('parseEscalationNote', () => {
  it('reads the three parts, and no other kind or shape', () => {
    expect(parseEscalationNote({ action: 'escalate', comment: 'reassign → u_bob — not applied: gone — kept' }))
      .toEqual({ does: 'reassign', target: 'u_bob', detail: 'not applied: gone — kept' });
    expect(parseEscalationNote({ action: 'escalate', comment: 'notify' })).toEqual({ does: 'notify', target: null, detail: null });
    expect(parseEscalationNote({ action: 'escalate', comment: 'notify the team' })).toBeNull();
    expect(parseEscalationNote({ action: 'reassign', comment: 'notify' })).toBeNull();
  });
});
