// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup's assignment-rule form: the condition built from the fields of the rule's own
 * object, in the real record form, and what each save sends.
 */

import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { loadSetupAccessCatalogue } from '@object-ui/i18n/namespaces/setup-access';
import type enWords from '@object-ui/i18n/namespaces/setup-access/en';
import { registerAllFields } from '@object-ui/fields';
import { ObjectForm } from '@object-ui/plugin-form';
import { MePermissionsProvider } from '@object-ui/permissions';
import { SchemaRendererProvider } from '@object-ui/react';
// Paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/formula/eval-permissions';

const served = vi.hoisted(() => {
  const objects: Record<string, unknown> = {
    crm_case: {
      name: 'crm_case',
      fields: {
        subject: { type: 'text', label: 'Subject' },
        priority: { type: 'select', label: 'Priority', options: [{ value: 'high', label: 'High' }, { value: 'low', label: 'Low' }] },
      },
    },
    crm_lead: { name: 'crm_lead', fields: { subject: { type: 'text', label: 'Subject' }, rating: { type: 'text', label: 'Rating' } } },
  };
  const client = {
    get: vi.fn(async (_type: string, name: string) => {
      if (name === 'crm_down') throw new Error('503');
      return objects[name];
    }),
    list: vi.fn(async () => [] as unknown[]),
    withPreviewDrafts() { return client; },
  };
  return { client };
});
vi.mock('../../../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => served.client,
}));

import '../register';
// What the registration loads lazily, paid at collection.
import '../RecordConditionField';

registerAllFields();

const RULE = {
  name: 'sys_assignment_rule',
  label: 'Assignment Rule',
  fields: {
    object_name: { type: 'text', label: 'Object' },
    criteria: { type: 'textarea', label: 'Condition', widget: 'record-condition' },
    strategy: { type: 'text', label: 'Pick a Member' },
    load: { type: 'textarea', label: 'Open Work', widget: 'record-condition' },
  },
};

const EVERYTHING = {
  authenticated: true as const, userId: 'u1', tenantId: null, positions: [], permissionSets: ['admin'], fields: {}, systemPermissions: [],
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
};

function open(record: Record<string, unknown>, mode: 'edit' | 'view' = 'edit', language = 'en') {
  const row = { id: 'r1', ...record };
  const dataSource = {
    getObjectSchema: vi.fn(async () => RULE),
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => ({ ...row })),
    create: vi.fn(),
    update: vi.fn(async (_object: string, _id: string, data: Record<string, unknown>) => ({ ...row, ...data })),
  };
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter>
        <MePermissionsProvider initialPermissions={EVERYTHING as never}>
          <SchemaRendererProvider dataSource={dataSource as never}>
            <ObjectForm
              schema={{ type: 'object-form', objectName: RULE.name, mode, submitText: 'Save', recordId: 'r1' } as never}
              dataSource={dataSource as never}
            />
          </SchemaRendererProvider>
        </MePermissionsProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return dataSource;
}

const condition = async (name = 'criteria') => {
  await waitFor(() => expect(document.querySelector(`[data-field="${name}"]`)).not.toBeNull());
  return document.querySelector(`[data-field="${name}"]`) as HTMLElement;
};

afterEach(cleanup);

const HIGH = "record.priority == 'high'";
/** Set membership has no row in the builder, so this text opens in the expression editor. */
const LIST = "record.priority in ['high', 'low']";

async function save(): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save' })); });
}

async function choose(control: HTMLElement, option: RegExp): Promise<void> {
  await act(async () => { fireEvent.keyDown(control, { key: 'ArrowDown' }); });
  const row = await screen.findByRole('option', { name: option });
  await act(async () => { fireEvent.keyDown(row, { key: 'Enter' }); });
}

/** The field list is searched by typing: it opens by a click, and a click picks. */
async function chooseField(control: HTMLElement, option: RegExp): Promise<void> {
  await act(async () => { fireEvent.click(control); });
  const row = await screen.findByRole('option', { name: option });
  await act(async () => { fireEvent.click(row); });
}

async function changeObject(name: string): Promise<void> {
  const input = document.querySelector('[data-field="object_name"] input') as HTMLInputElement;
  await act(async () => { fireEvent.change(input, { target: { value: name } }); });
}

const rows = async () => {
  const field = await condition();
  await waitFor(() => expect(within(field).getAllByRole('combobox').length).toBeGreaterThan(0));
  return within(field).getAllByRole('combobox');
};

describe("Setup's assignment-rule form: the condition", () => {
  it('is built from the fields of the rule’s object and stored as an expression', async () => {
    const source = open({ object_name: 'crm_case' });
    fireEvent.click(await within(await condition()).findByRole('button', { name: /Add condition/ }));
    await chooseField((await rows())[0], /Priority/);
    await choose(await within(await condition()).findByTestId('condition-option-value'), /High/);
    await save();
    await waitFor(() => expect(source.update).toHaveBeenCalled());
    expect(source.update.mock.calls[0][2]).toMatchObject({ criteria: HIGH });
  });

  it('opens a stored condition as rows, and a save that touched something else leaves it as it was', async () => {
    const source = open({ object_name: 'crm_case', criteria: HIGH });
    expect((await rows())[0]).toHaveTextContent('Priority');
    await waitFor(async () => expect(within(await condition()).getByTestId('condition-option-value')).toHaveTextContent('High'));
    await changeObject('crm_case ');
    await changeObject('crm_case');
    await save();
    for (const [, , sent] of source.update.mock.calls) expect(sent.criteria ?? HIGH).toBe(HIGH);
  });

  it('opens a condition the rows cannot show as its own text', async () => {
    open({ object_name: 'crm_case', criteria: LIST });
    const field = await condition();
    expect(await within(field).findByDisplayValue(LIST)).toBeInTheDocument();
    expect(within(field).queryByTestId('record-condition-missing-fields')).toBeNull();
  });

  it('on another object keeps the condition, names what that object lacks and offers its fields', async () => {
    const source = open({ object_name: 'crm_case', criteria: HIGH });
    await rows();
    await changeObject('crm_lead');
    const field = await condition();
    await waitFor(() => expect(within(field).getByTestId('record-condition-missing-fields')).toHaveTextContent('priority'));
    await save();
    await waitFor(() => expect(source.update).toHaveBeenCalled());
    const sent = source.update.mock.calls[0][2];
    expect(sent.object_name).toBe('crm_lead');
    expect(sent.criteria ?? HIGH).toBe(HIGH);

    await act(async () => { fireEvent.keyDown((await rows())[0], { key: 'ArrowDown' }); });
    expect(await screen.findByRole('option', { name: /Rating/ })).toBeInTheDocument();
  });

  it.each(['crm_down', 'crm_gone'])('says nothing about fields it could not read (%s)', async (object) => {
    open({ object_name: object, criteria: HIGH });
    await rows();
    await waitFor(() => expect(served.client.get).toHaveBeenCalledWith('object', object));
    expect(within(await condition()).queryByTestId('record-condition-missing-fields')).toBeNull();
    expect(await condition()).toHaveTextContent(HIGH);
  });

  it('asks for the object first, and still shows a stored condition', async () => {
    open({ criteria: HIGH });
    const field = await condition();
    expect(await within(field).findByText('Choose an object first.')).toBeInTheDocument();
    expect(field).toHaveTextContent(HIGH);
    expect(within(field).queryByRole('button', { name: /Add condition/ })).toBeNull();
  });

  it('cannot be changed where the record is only shown', async () => {
    open({ object_name: 'crm_case', criteria: HIGH }, 'view');
    for (const control of await rows()) expect(control).toBeDisabled();
    expect(await condition()).toHaveTextContent(HIGH);
  });

  it('reads as plain text where the host asks for the value alone', () => {
    const Widget = ComponentRegistry.get('field:record-condition') as React.ComponentType<Record<string, unknown>>;
    const { container } = render(<Widget value={HIGH} readonly field={{ name: 'criteria', type: 'textarea' }} onChange={() => {}} />);
    expect(container).toHaveTextContent(HIGH);
    expect(within(container).queryByRole('button')).toBeNull();
  });

  it('is kept by the Console build, which drops an import this package does not list', () => {
    const manifest = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../package.json');
    expect(JSON.parse(readFileSync(manifest, 'utf8')).sideEffects).toEqual(expect.arrayContaining([
      './dist/views/setup/assignment-rule-form/register.js',
      './src/views/setup/assignment-rule-form/register.tsx',
    ]));
  });
});

describe("the condition's words", () => {
  const wordsIn = async (language: string) =>
    ((await loadSetupAccessCatalogue(language)) as unknown as typeof enWords).setupAccess.assignmentRule.condition;
  /** Latin text that is no word of a language: stored text and the expression language's name. */
  const SPELLED = /record\.\w+|CEL|'[^']*'|\b(?:in|record|subject|priority|(?:High|Low)?(?:high|low)|High|Low|Subject|Priority)\b/g;
  const said = (element: Element): string => {
    const named = [element, ...element.querySelectorAll('*')].flatMap((e) => [e.getAttribute('aria-label'), e.getAttribute('placeholder')]);
    const texts: string[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (!walker.currentNode.parentElement?.closest('style')) texts.push(walker.currentNode.textContent ?? '');
    return [...texts, ...named].filter(Boolean).join(' | ');
  };
  /** The builder itself: the label above it is the server's. */
  const builder = async () => within(await condition()).findByRole('group');
  const english = (element: Element): string[] => said(element).replace(SPELLED, '').match(/[A-Za-z]{2,}[\w.]*/g) ?? [];

  it.each(['ja', 'ar', 'ru'] as const)('follow the console language in the rows and their lists (%s)', async (language) => {
    const words = await wordsIn(language);
    open({ object_name: 'crm_case', criteria: "record.priority == 'High' && record.subject == 'a'" }, 'edit', language);
    const field = await builder();
    expect(await within(field).findByTestId('condition-option-literal-warning')).toBeInTheDocument();
    expect(english(field)).toEqual([]);

    // Two fields, two operators, one join and one option: every list, opened.
    for (let i = 0; i < (await rows()).length; i += 1) {
      const control = (await rows())[i];
      await act(async () => { fireEvent.click(control); });
      if (!screen.queryByRole('listbox')) await act(async () => { fireEvent.keyDown(control, { key: 'ArrowDown' }); });
      const list = await screen.findByRole('listbox');
      expect(english(list)).toEqual([]);
      const search = list.ownerDocument.querySelector('[cmdk-input]');
      if (search) {
        expect(search).toHaveAttribute('placeholder', words.searchFields);
        await act(async () => { fireEvent.change(search, { target: { value: 'zzz' } }); });
        expect(screen.getByText(words.noMatch)).toBeInTheDocument();
      }
      await act(async () => { fireEvent.keyDown(search ?? list, { key: 'Escape' }); });
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    }
  });

  it.each(['ja', 'ar', 'ru'] as const)('follow it in the expression editor too, a refusal included (%s)', async (language) => {
    const words = await wordsIn(language);
    open({ object_name: 'crm_case', criteria: LIST }, 'edit', language);
    const field = await builder();
    const box = await within(field).findByDisplayValue(LIST);
    await within(field).findByText(words.celValid);
    expect(english(field)).toEqual([]);
    for (const [text, sentence] of [
      ["record.priorty in ['high']", words.celUnknownFieldOn],
      ["priority in ['high']", words.celBareName],
      ["nosuch(record.subject)", words.celUnknownFunction],
    ]) {
      await act(async () => { fireEvent.change(box, { target: { value: text } }); });
      const [longest] = sentence.split(/\{\{\w+\}\}/).sort((a, b) => b.length - a.length);
      await waitFor(() => expect(field.textContent).toContain(longest));
      expect(field.textContent).not.toMatch(/\{\w+\}|engine\.|setupAccess/);
    }
  });

  it.each(['ja', 'ar', 'ru', 'de'] as const)('follow it in the advice for an optional read (%s)', async (language) => {
    const words = await wordsIn(language);
    open({ object_name: 'crm_case', criteria: LIST }, 'edit', language);
    const field = await builder();
    const box = await within(field).findByDisplayValue(LIST);
    for (const [text, sentences, spellings] of [
      ['record.?priority > 1', [words.celOptionalRead, words.celOptionalGuard, words.celOptionalDefault], ['has(record.priority) && record.priority != null && (…)', 'coalesce(record.?priority.orValue(null), <default>)']],
      ['record.?priority == null', [words.celOptionalRead, words.celOptionalNullTest], ['(!has(record.priority) || record.priority == null)']],
    ] as const) {
      await act(async () => { fireEvent.change(box, { target: { value: text } }); });
      for (const sentence of sentences) {
        const [longest] = sentence.split(/\{\{\w+\}\}/).sort((a, b) => b.length - a.length);
        await waitFor(() => expect(field.textContent).toContain(longest));
      }
      for (const spelling of spellings) expect(field.textContent).toContain(spelling);
      expect(field.textContent).not.toMatch(/[{}]|engine\.|setupAccess|no such overload/);
    }
  });

  it.each(['ja', 'ar', 'ru'] as const)('follow it in the list the expression editor suggests from (%s)', async (language) => {
    const words = await wordsIn(language);
    open({ object_name: 'crm_case', criteria: LIST }, 'edit', language);
    const box = await within(await builder()).findByDisplayValue(LIST);
    const tags = async (text: string) => {
      await act(async () => { fireEvent.change(box, { target: { value: text, selectionStart: text.length, selectionEnd: text.length } }); });
      const list = await screen.findByRole('listbox', { name: words.celSuggestions });
      return [...new Set(within(list).getAllByRole('option').map((row) => row.lastElementChild?.textContent))];
    };
    expect(await tags('r')).toEqual([words.celScope, words.celFunction]);
    expect(await tags('record.')).toEqual([words.celField]);
  });

  it.each([
    ['least_loaded', 'required'],
    ['round_robin', 'none'],
  ] as const)('say what an empty "Open Work" means under %s, and an empty "Condition" still takes every record', async (strategy, key) => {
    const words = await wordsIn('ja');
    open({ object_name: 'crm_case', strategy }, 'edit', 'ja');
    expect(await within(await condition('load')).findByText(words[key])).toBeInTheDocument();
    expect(await within(await condition()).findByText(words.always)).toBeInTheDocument();
  });

  it('cover every word the builder and its expression editor read', () => {
    const read = (file: string) => readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..', file), 'utf8');
    const asked = ['metadata-admin/inspectors/ConditionBuilder.tsx', 'metadata-admin/inspectors/OptionValueField.tsx', 'metadata-admin/CelPredicateField.tsx', 'metadata-admin/celAuthoring.ts', 'metadata-admin/celRefusalWords.ts']
      .flatMap((file) => read(file).match(/'(?:engine|perm)\.[\w.]+'/g) ?? []);
    const mapped = read('setup/assignment-rule-form/RecordConditionField.tsx');
    /** Not said at this mount: prior values, change operators, the field picker, the result type, the test run, Studio's own cells. */
    const ELSEWHERE = /previousField|op\.(?:becomes|changed)|flowVariable|perm\.cel\.(?:insertField|searchFields|noMatchingFields|type)|inspector\.optionValue\.|engine\.(?:celTest|flowSim)\./;
    expect([...new Set(asked)].filter((key) => !ELSEWHERE.test(key) && !mapped.includes(key))).toEqual([]);
  });

  it('keep every hole of a refusal for the expression editor to fill', async () => {
    const source = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../RecordConditionField.tsx'), 'utf8');
    const kept = new Set([.../HOLES[\s\S]*?\[([\s\S]*?)\]/.exec(source)![1].matchAll(/'(\w+)'/g)].map(([, hole]) => hole));
    for (const language of ['en', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es', 'pt-BR', 'ru', 'ar'] as const) {
      const words = await wordsIn(language);
      const holes = (word: string) => [...word.matchAll(/\{\{(\w+)\}\}/g)].map(([, hole]) => hole);
      expect(new Set(holes(words.celOptionalUnresolved)), language).toEqual(new Set(['unresolvedReference']));
      expect(holes(words.celOptionalFilter), language).toEqual(['filterComparison']);
    }
    for (const [key, word] of Object.entries(await wordsIn('en'))) {
      if (!key.startsWith('cel')) continue;
      for (const [, hole] of word.matchAll(/\{\{(\w+)\}\}/g)) expect(kept, key).toContain(hole);
    }
  });
});
