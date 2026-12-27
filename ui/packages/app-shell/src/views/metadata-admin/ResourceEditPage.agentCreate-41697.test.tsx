// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41697 — AI Agent → New, on the real page over a REAL
 * `MetadataClient` whose transport is an in-memory server that records every
 * `PUT`. The `/meta/types` entry carries what the live server serves for
 * `agent`: the spec's `agentForm` (localized for zh-CN by the platform's own
 * `metadataForms` pack through `resolveMetadataFormLabels`), the JSON Schema
 * derived from `AgentSchema` (output mode, so defaulted keys are listed as
 * required) and the spec's create seed.
 *
 *  - the Instructions row starts EMPTY, with the served placeholder behind it;
 *    the seed's stand-in English is neither shown nor saved, and a blank one
 *    holds the save;
 *  - the Role row carries no required star (the key is optional, defaulted);
 *  - the create form offers the Skills and Write-back rows before the first
 *    save, and one sitting writes name, instructions, skills and write-back;
 *  - the write-back Object picker lists the served `isSystem` objects after
 *    every other object, under their own heading.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches these through dynamic imports: their first
// load is paid at collection (`check:test-source-alias`).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { z } from 'zod';
import { agentForm } from '@objectstack/spec/ai';
import { getMetadataCreateSeed, getMetadataTypeSchema } from '@objectstack/spec/kernel';
import { resolveMetadataFormLabels } from '@objectstack/spec/system';
import type { TranslationData } from '@objectstack/spec/system';
import { MetadataClient } from '@object-ui/data-objectstack';
// The page's own zh rows live in `@object-ui/i18n`'s `studio` namespace, whose
// `zh` catalogue is fetched on demand. The `useMetadataLocale` mock below has no
// `useStudioCatalogue`, so nothing re-renders the page when it lands: resident
// before any case, or a zh case can stay on the `en` fallback.
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
await loadStudioCatalogue('zh');

type FormsTable = NonNullable<TranslationData['metadataForms']>;
type Locale = 'en-US' | 'zh-CN';

const ZH_PACK = import.meta.glob<Record<string, FormsTable>>(
  '../../../../../../packages/platform-objects/src/apps/translations/zh-CN.metadata-forms.generated.ts',
  { eager: true },
);
const zhTable = Object.values(Object.values(ZH_PACK)[0] ?? {}).find((v) => v && typeof v === 'object') as
  | FormsTable
  | undefined;
if (!zhTable) throw new Error('no zh-CN metadataForms table');

/** The form `/meta/types` serves to a reader in `locale`. */
function servedForm(locale: Locale) {
  if (locale === 'en-US') return agentForm;
  return resolveMetadataFormLabels(agentForm, 'agent', { 'zh-CN': { metadataForms: zhTable! } }, { locale: 'zh-CN' });
}

/** The served spec of a row, by its dot path (`writeBack.object` reaches into the composite). */
function servedRow(locale: Locale, path: string): { label?: string; helpText?: string; placeholder?: string } {
  const [head, sub] = path.split('.');
  for (const section of servedForm(locale).sections ?? []) {
    for (const f of section.fields ?? []) {
      if (typeof f === 'string' || f.field !== head) continue;
      if (!sub) return f as { label?: string; helpText?: string; placeholder?: string };
      const child = (f.fields ?? []).find((c) => typeof c !== 'string' && c.field === sub);
      if (child && typeof child !== 'string') return child as { label?: string; helpText?: string };
    }
  }
  throw new Error(`agent form has no ${path} row`);
}

/** The served label of a section, by name. */
function sectionLabel(locale: Locale, name: string): string {
  const section = (servedForm(locale).sections ?? []).find((s) => s.name === name);
  if (!section) throw new Error(`agent form has no ${name} section`);
  return String(section.label ?? '');
}

const SEED = getMetadataCreateSeed('agent') as Record<string, unknown>;
const SCHEMA = z.toJSONSchema(getMetadataTypeSchema('agent') as z.ZodType, { unrepresentable: 'any' }) as Record<
  string,
  unknown
>;

/**
 * The object list the server serves. Two of the platform's own objects sort
 * ahead of the customer's by name, one after: by name alone the customer's
 * 工单 sits between them.
 */
const OBJECT_LIST = [
  { name: 'aa_oauth_token', label: 'OAuth token', isSystem: true },
  { name: 'ab_session', label: 'Session', isSystem: true },
  { name: 'acme_task', label: 'Task' },
  { name: 'acme_ticket', label: '工单' },
  { name: 'sys_audit_log', label: 'Audit log', isSystem: true },
  { name: 'zz_order', label: 'Order' },
];
const TICKET = {
  name: 'acme_ticket',
  label: '工单',
  fields: {
    subject: { type: 'text', label: 'Ticket subject' },
    ai_summary: { type: 'markdown', label: 'Ticket AI summary' },
  },
};

/**
 * The skill list the server serves (cloud#5879): one the agent's own package
 * holds, one only an undeclared package holds. The Skills picker offers the
 * first and not the second, as the publish door judges them.
 */
const SKILL_LIST = [
  { name: 'ticket_summary', label: 'Ticket summary', instructions: 'x', tools: [], _packageId: 'app.test' },
  { name: 'leave_policy', label: 'Leave policy', instructions: 'x', tools: [], _packageId: 'other.test' },
];

const server = {
  puts: [] as Array<{ type: string; name: string; body: Record<string, unknown> }>,
  /** Every object definition the page read, by name. */
  objectReads: [] as string[],
  /** A host's plan refusal of the agent's save or publish, and the reason it names (`null`: none). */
  refuse: null as null | { at: 'save' | 'publish'; reason: string | null },
};

/** The host's own sentence on a plan refusal: English, whatever the reader's language. */
const PLAN_MESSAGE = 'Customer agents are not available on the Free plan.';

/** The dispatcher's 403 envelope of a plan refusal. */
const planRefusal = (reason: string | null) =>
  json(403, {
    success: false,
    error: { code: 'PERMISSION_DENIED', message: PLAN_MESSAGE, httpStatus: 403, ...(reason ? { details: { reason } } : {}) },
  });

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function serve(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const url = new URL(String(input), 'http://console.test');
  const meta = url.pathname.match(/^\/api\/v1\/meta\/(.+)$/);
  if (!meta) return json(200, []);
  const seg = meta[1]!.split('/').map(decodeURIComponent);
  if (seg[0] === '_drafts') return json(200, { drafts: [] });
  // The platform's own skills (objectstack#41812): this server ships none.
  if (seg[0] === 'skill' && url.searchParams.get('package') === '_platform') return json(200, { items: [] });
  if (seg.length === 1) return json(200, { items: seg[0] === 'object' ? OBJECT_LIST : seg[0] === 'skill' ? SKILL_LIST : [] });
  if (method === 'PUT' && server.refuse?.at === 'save') return planRefusal(server.refuse.reason);
  if (method === 'POST' && seg[2] === 'publish' && server.refuse?.at === 'publish') return planRefusal(server.refuse.reason);
  if (method === 'PUT') {
    server.puts.push({ type: seg[0]!, name: seg[1]!, body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown> });
    return json(200, { success: true, version: 'hmac-sha256:v1', seq: 1, state: 'draft', message: `Saved ${seg[0]}/${seg[1]}` });
  }
  if (method === 'GET' && seg[0] === 'object' && seg[1] === TICKET.name && !url.searchParams.has('state')) {
    server.objectReads.push(TICKET.name);
    return json(200, TICKET);
  }
  return json(404, { error: { code: 'NO_DRAFT', message: 'absent' } });
}

const client = vi.hoisted(() => ({ current: null as unknown }));
const localeFixture = vi.hoisted(() => ({ current: 'en-US' as 'en-US' | 'zh-CN' }));

vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => localeFixture.current,
}));

// The package list the skill picker reads (`GET /packages`): the agent's
// package and one it does not depend on.
vi.mock('../studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageManifests: async () =>
    new Map(
      ['app.test', 'other.test'].map((id) => [id, { id, name: id, writable: true, manifest: { id, type: 'app', version: '1.0.0' } }]),
    ),
}));

vi.mock('./useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./useMetadata')>();
  return {
    ...mod,
    useMetadataClient: () => client.current,
    useMetadataTypes: () => ({
      loading: false,
      error: null,
      entries: [
        {
          type: 'agent',
          name: 'agent',
          label: 'AI Agent',
          allowEnvironmentOverlay: false,
          allowRuntimeCreate: true,
          schema: SCHEMA,
          form: servedForm(localeFixture.current),
          createSeed: getMetadataCreateSeed('agent'),
        },
      ],
    }),
  };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { registerDefaultMetadataSchemas } from './default-schemas';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';

client.current = new MetadataClient({ baseUrl: '', fetch: vi.fn(serve) as unknown as typeof fetch });
registerDefaultMetadataSchemas();

beforeEach(() => {
  // A create whose address names its package, as Setup's list writes it.
  window.history.replaceState(null, '', '/?package=app.test');
  server.puts = [];
  server.objectReads = [];
  server.refuse = null;
  window.localStorage.setItem('metadata-admin:autosave', '0');
});
afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  window.history.replaceState(null, '', '/');
  window.localStorage.removeItem('metadata-admin:autosave');
});

function openNewAgent(locale: Locale) {
  localeFixture.current = locale;
  render(
    <MemoryRouter initialEntries={['/metadata/agent/new']}>
      <Routes>
        <Route path="/metadata/agent/new" element={<MetadataResourceEditPage type="agent" name="" createMode />} />
        <Route path="/metadata/agent/:name" element={<div data-testid="landed" />} />
      </Routes>
    </MemoryRouter>,
  );
}

/** The control of a form row, by its dot path (the form's `mdf-` id, which its label names). */
async function control(path: string): Promise<HTMLElement> {
  return waitFor(
    () => {
      const el = document.getElementById(`mdf-${path}`);
      if (!el) throw new Error(`no control for ${path}`);
      return el;
    },
    { timeout: 8000 },
  );
}

/** Whether the label of a form row draws the required marker. */
function starred(path: string): boolean {
  const label = document.querySelector(`label[for="mdf-${path}"]`);
  if (!label) throw new Error(`no label for ${path}`);
  return label.querySelector('[data-required-marker]') !== null;
}

/** Open a Radix select, once its catalog is loaded, and return its listbox. */
async function openSelect(path: string): Promise<HTMLElement> {
  const trigger = await waitFor(
    () => {
      const el = document.getElementById(`mdf-${path}`);
      if (el?.getAttribute('role') !== 'combobox') throw new Error(`${path} is not a loaded picker yet`);
      return el;
    },
    { timeout: 8000 },
  );
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return screen.findByRole('listbox', {}, { timeout: 8000 });
}

/** Open the searchable object list of a `ref:object` row (objectstack#44757), once its catalog is loaded. */
async function openObjectList(path: string): Promise<HTMLElement> {
  const trigger = await waitFor(
    () => {
      const el = document.getElementById(`mdf-${path}`);
      if (el?.getAttribute('role') !== 'combobox') throw new Error(`${path} is not a loaded picker yet`);
      return el;
    },
    { timeout: 8000 },
  );
  fireEvent.click(trigger);
  return screen.findByRole('listbox', {}, { timeout: 8000 });
}

describe('New AI Agent: one sitting, no stand-in instructions (objectstack#41697)', () => {
  for (const locale of ['en-US', 'zh-CN'] as const) {
    it(`${locale}: Instructions starts empty under the served placeholder; Role carries no required star; Skills and Write-back are on the form`, async () => {
      openNewAgent(locale);
      const instructions = await control('instructions');
      const placeholder = servedRow(locale, 'instructions').placeholder;
      expect(placeholder, 'the served row carries a placeholder').toBeTruthy();
      expect(instructions).toHaveValue('');
      expect(instructions).toHaveAttribute('placeholder', placeholder);
      // The seed's stand-in sentence is not a value anywhere on the page.
      expect(screen.queryByDisplayValue(String(SEED.instructions))).toBeNull();

      // Role is optional (it defaults); Instructions and Name are required (control).
      expect(starred('role')).toBe(false);
      expect(await control('role')).not.toHaveAttribute('aria-required');
      expect(starred('instructions')).toBe(true);
      expect(starred('name')).toBe(true);

      // Skills and Write-back before the first save.
      expect(screen.getByText(sectionLabel(locale, 'capabilities'))).toBeInTheDocument();
      expect(screen.getByText(sectionLabel(locale, 'write_back'))).toBeInTheDocument();
      for (const path of ['skills', 'writeBack.object', 'writeBack.fields']) {
        expect(screen.getByText(servedRow(locale, path).helpText!)).toBeInTheDocument();
      }
      // #41535: the older single-field row is drawn only for an agent that still uses it.
      expect(screen.queryByText(servedRow(locale, 'writeBack.field').helpText!)).toBeNull();
    });
  }

  it('zh-CN: the served placeholder is the pack’s Chinese, not the English source', () => {
    expect(servedRow('zh-CN', 'instructions').placeholder).toBe(zhTable!.agent?.fields?.instructions?.placeholder);
    expect(servedRow('zh-CN', 'instructions').placeholder).not.toBe(servedRow('en-US', 'instructions').placeholder);
  });

  it('the write-back Object picker lists the customer’s objects first and the platform’s own under their own heading', async () => {
    openNewAgent('zh-CN');
    const listbox = await openObjectList('writeBack.object');
    const names = (box: HTMLElement) =>
      within(box)
        .getAllByRole('option')
        .map((o) => o.getAttribute('data-value'));
    expect(names(listbox)).toEqual(['acme_task', 'acme_ticket', 'zz_order', 'aa_oauth_token', 'ab_session', 'sys_audit_log']);
    const system = within(listbox).getByRole('group', { name: '系统对象' });
    expect(names(system)).toEqual(['aa_oauth_token', 'ab_session', 'sys_audit_log']);
    // Still pickable: a system object is a legal write-back target.
    fireEvent.click(within(system).getByText('Session'));
    await waitFor(() => expect(document.getElementById('mdf-writeBack.object')).toHaveTextContent('Session ab_session'));
  });

  it('one sitting writes name, instructions, skills and write-back; the seed’s stand-in text is never sent', async () => {
    openNewAgent('en-US');
    fireEvent.change(await control('label'), { target: { value: 'Ticket Triage' } });
    fireEvent.change(await control('name'), { target: { value: 'ticket_triage' } });
    fireEvent.change(await control('instructions'), { target: { value: 'Summarise the ticket.' } });
    // The Skills picker offers the agent's own skill, not the one only an
    // undeclared package holds (cloud#5879).
    const skillsAdd = await screen.findByRole('combobox', { name: 'Add skill' }, { timeout: 8000 });
    fireEvent.keyDown(skillsAdd, { key: 'ArrowDown' });
    const skillOptions = await screen.findByRole('listbox', {}, { timeout: 8000 });
    expect(within(skillOptions).queryByText('leave_policy')).toBeNull();
    fireEvent.click(within(skillOptions).getByText('ticket_summary'));
    let listbox = await openObjectList('writeBack.object');
    fireEvent.click(within(listbox).getByText('工单'));
    // The Field picker of a Fields row is bound to the picked object once its catalog arrives.
    await waitFor(() => expect(server.objectReads).toContain('acme_ticket'), { timeout: 8000 });
    const fieldsGroup = screen.getByRole('group', { name: /^Fields/ });
    fireEvent.click(within(fieldsGroup).getByRole('button', { name: /^Add( item)?$/ }));
    await waitFor(
      async () => {
        listbox = await openSelect('writeBack.fields.0.field');
        expect(within(listbox).getByText('Ticket AI summary')).toBeInTheDocument();
      },
      { timeout: 8000 },
    );
    fireEvent.click(within(listbox).getByText('Ticket AI summary'));
    // Past the live pass's debounce, so it cannot land after the Save.
    await new Promise((r) => setTimeout(r, 400));
    fireEvent.click(screen.getByTestId('resource-save'));
    await waitFor(() => expect(server.puts.length).toBeGreaterThan(0), { timeout: 8000 });
    const { type, name, body } = server.puts[0]!;
    expect([type, name]).toEqual(['agent', 'ticket_triage']);
    expect(body).toMatchObject({
      name: 'ticket_triage',
      label: 'Ticket Triage',
      instructions: 'Summarise the ticket.',
      skills: ['ticket_summary'],
      writeBack: { object: 'acme_ticket', fields: [{ field: 'ai_summary' }] },
    });
    expect((body as { writeBack?: Record<string, unknown> }).writeBack).not.toHaveProperty('field');
    expect(JSON.stringify(body)).not.toContain(String(SEED.instructions));
  });

  it('a blank Instructions holds the save: no PUT is sent', async () => {
    openNewAgent('en-US');
    fireEvent.change(await control('label'), { target: { value: 'Ticket Triage' } });
    fireEvent.change(await control('name'), { target: { value: 'ticket_triage' } });
    await new Promise((r) => setTimeout(r, 400));
    fireEvent.click(screen.getByTestId('resource-save'));
    const refusal = await screen.findByText(/before saving: a new item is never saved with the placeholder/, {}, { timeout: 8000 });
    expect(refusal.textContent).toContain('nstructions');
    // Give any stray save a chance to land before reading the server's log.
    await new Promise((r) => setTimeout(r, 50));
    expect(server.puts).toEqual([]);
  });
});

describe('New AI Agent: the identifier is suggested from the display name (objectstack#44775)', () => {
  it('zh-CN: the display name comes first, a Chinese one suggests a pinyin identifier, and an identifier typed by hand stays', async () => {
    openNewAgent('zh-CN');
    const label = await control('label');
    const name = await control('name');
    expect(label.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(name).toHaveValue('');

    // The romanizer is loaded on demand, so the suggestion can land a moment later.
    fireEvent.change(label, { target: { value: '工单助手' } });
    await waitFor(async () => expect(await control('name')).toHaveValue('gong_dan_zhushou'), { timeout: 8000 });

    fireEvent.change(await control('name'), { target: { value: 'ticket_helper' } });
    // The romanizer is resident by now, so a suggestion would land with this
    // change itself: nothing is left to wait for.
    fireEvent.change(await control('label'), { target: { value: '客服助手' } });
    expect(await control('label')).toHaveValue('客服助手');
    expect(await control('name')).toHaveValue('ticket_helper');
  });
});

describe("New AI Agent: a host's plan refusal is said in the reader's language", () => {
  /** Fill the required rows and press Save. */
  async function saveNewAgent(locale: Locale) {
    openNewAgent(locale);
    fireEvent.change(await control('label'), { target: { value: 'Ticket Triage' } });
    fireEvent.change(await control('name'), { target: { value: 'ticket_triage' } });
    fireEvent.change(await control('instructions'), { target: { value: 'Summarise the ticket.' } });
    // Past the live pass's debounce, so it cannot land after the Save.
    await new Promise((r) => setTimeout(r, 400));
    fireEvent.click(screen.getByTestId('resource-save'));
  }

  const ZH_SENTENCE = '免费版不含 AI 员工，升级套餐前不能保存或发布。';

  it('zh-CN: a save refused with details.reason free_plan shows the Chinese sentence, not the host\'s English', async () => {
    server.refuse = { at: 'save', reason: 'free_plan' };
    await saveNewAgent('zh-CN');
    expect(await screen.findByText(ZH_SENTENCE, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(PLAN_MESSAGE)).toBeNull();
  });

  it('zh-CN: a publish refused with details.reason free_plan shows the Chinese sentence', async () => {
    server.refuse = { at: 'publish', reason: 'free_plan' };
    await saveNewAgent('zh-CN');
    expect(await screen.findByText(ZH_SENTENCE, {}, { timeout: 8000 })).toBeInTheDocument();
  });

  it('CONTROL: a refusal that names no reason shows the host\'s own message', async () => {
    server.refuse = { at: 'save', reason: null };
    await saveNewAgent('zh-CN');
    expect(await screen.findByText(PLAN_MESSAGE, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(screen.queryByText(ZH_SENTENCE)).toBeNull();
  });
});

describe('New AI Agent at its own address where the plan has no customer agents (objectstack#43141)', () => {
  const UPGRADE = 'https://cloud.example.com/apps/cloud/page/plans';
  async function serveConfig(config: Record<string, unknown>) {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, config)));
    await initRuntimeConfig();
    vi.unstubAllGlobals();
  }

  it('says so above the form, offers the upgrade, and holds Save and the shortcut', async () => {
    await serveConfig({ features: { customerAgents: false }, upgradeUrl: UPGRADE });
    openNewAgent('zh-CN');
    fireEvent.change(await control('label'), { target: { value: 'Ticket Triage' } });
    fireEvent.change(await control('name'), { target: { value: 'ticket_triage' } });
    fireEvent.change(await control('instructions'), { target: { value: 'Summarise the ticket.' } });
    await new Promise((r) => setTimeout(r, 400));
    const notice = within(screen.getByTestId('agent-plan-notice'));
    expect(notice.getByText('免费版不含 AI 员工，升级套餐前不能保存或发布。')).toBeInTheDocument();
    expect(notice.getByText('付费功能')).toBeInTheDocument();
    expect(notice.getByRole('link', { name: '升级套餐' })).toHaveAttribute('href', UPGRADE);
    expect(screen.getByTestId('resource-save')).toBeDisabled();
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await new Promise((r) => setTimeout(r, 100));
    expect(server.puts).toEqual([]);
  });

  it.each([['the plan has them', { customerAgents: true }], ['no key is served', {}]])(
    'CONTROL — %s: no notice, and the shortcut saves',
    async (_case, features) => {
      await serveConfig({ features, upgradeUrl: UPGRADE });
      openNewAgent('en-US');
      fireEvent.change(await control('label'), { target: { value: 'Ticket Triage' } });
      fireEvent.change(await control('name'), { target: { value: 'ticket_triage' } });
      fireEvent.change(await control('instructions'), { target: { value: 'Summarise the ticket.' } });
      await new Promise((r) => setTimeout(r, 400));
      expect(screen.queryByTestId('agent-plan-notice')).toBeNull();
      expect(screen.getByTestId('resource-save')).toBeEnabled();
      fireEvent.keyDown(window, { key: 's', ctrlKey: true });
      await waitFor(() => expect(server.puts.length).toBeGreaterThan(0), { timeout: 8000 });
    },
  );
});
