// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47959 — about one record, "check a person's access" says in one
 * sentence what lets the person reach it, in an organization with one company
 * and for a reader who asks about themselves too.
 *
 * `explainReason.fixture.json` holds the reports the server answered. It is a
 * byte-identical copy of `explain-says-why-47971.recorded.json`
 * (`@objectstack/dogfood`), which that package's test asks for over HTTP and
 * holds equal to the answers; the two change together.
 */

import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ExplainDecisionSchema, type ExplainDecision } from '@objectstack/spec/security';
import { builtInLocales } from '@object-ui/i18n/locales';
import { accessOverviewFormatter, type AccessOverviewC } from './accessOverviewCopy.js';
import { loadServedVocabulary, servedWords, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RECORDED = JSON.parse(readFileSync(join(HERE, 'explainReason.fixture.json'), 'utf8')) as Record<string, ExplainDecision>;

const held = vi.hoisted(() => {
  const explain = vi.fn();
  const find = vi.fn(async () => ({ data: [{ id: 'u_ola', name: 'Ola', email: 'ola@example.com' }, { id: 'u_admin', name: 'Ada', email: 'ada@example.com' }] }));
  return { explain, find, adapter: { find, getClient: () => ({ security: { explain } }) } };
});
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => held.adapter,
  useMetadata: () => ({ objects: [] }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u_admin' }, activeOrganization: null }),
}));

import { ExplainAccessDialog, explainAnswerOf, type ExplainDialogOperation } from './ExplainAccessDialog';

type Reason = NonNullable<ExplainDecision['reason']>;

const SETS: Record<string, string> = { esw_viewer: 'Auditor', esw_org: 'Finance', esw_company: 'Sales manager', esw_unit: 'Unit lead' };
const setLabel = (name: string) => SETS[name] ?? name;

let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
});
afterEach(cleanup);

const saidOf = (d: ExplainDecision, { person = 'Ola', locale = 'en', self = false } = {}) => explainAnswerOf(d, {
  c: accessOverviewFormatter(locale, servedWords(tables, locale)),
  person, self, objectLabel: 'Deal', operation: d.operation as ExplainDialogOperation, positionLabel: (name) => name, setLabel, endDay: () => null,
});
const personOf = (key: string) => key[0]!.toUpperCase() + key.slice(1, key.indexOf(' '));
const without = ({ reason: _reason, ...rest }: ExplainDecision): ExplainDecision => rest;
/** What the reason adds to the answer: nothing, or one line at its end. */
function added(d: ExplainDecision, how: Parameters<typeof saidOf>[1] = {}): string | null {
  const [said, plain] = [saidOf(d, how), saidOf(without(d), how)];
  expect({ ...said, lines: said.lines.slice(0, plain.lines.length) }).toEqual(plain);
  expect(said.lines.length - plain.lines.length).toBeLessThan(2);
  return said.lines[plain.lines.length] ?? null;
}

const BY_RULE = RECORDED['ola read deal']!;
const because = (reason: unknown, how?: Parameters<typeof saidOf>[1], more: Partial<ExplainDecision> = {}) =>
  added({ ...BY_RULE, ...more, reason: reason as Reason }, how);

describe('why a person can open one record, in one sentence', () => {
  it('the recorded reports are reports of the contract, and none names companies', () => {
    for (const [key, d] of Object.entries(RECORDED)) {
      expect(ExplainDecisionSchema.safeParse(d).success, key).toBe(true);
      expect(d.companies, key).toBeUndefined();
    }
  });

  it('⭐ every recorded reason, in English; a refused record keeps its answer', () => {
    expect(Object.fromEntries(Object.entries(RECORDED).map(([key, d]) => [key, added(d, { person: personOf(key) })]))).toEqual({
      'zhang read deal': 'Why they can view this record: Zhang owns it.',
      'li read deal': 'Why they can view this record: it is shared with Li.',
      'ola read deal': 'Why they can view this record: sharing rule "Deals to Ola" opens it to Ola.',
      'kim read queued': 'Why they can view this record: Kim is a member of the queue it waits in.',
      'vera read deal': 'Why they can view this record: permission set "Auditor" gives View All.',
      'otto read deal': 'Why they can view this record: the scope of permission set "Finance" covers every record.',
      'cora read deal': 'Why they can view this record: the company scope of permission set "Sales manager" covers it.',
      'uma read deal': 'Why they can view this record: the record scope of permission set "Unit lead" reaches it.',
      'zhang read line': 'Why they can view this record: it follows another record, and that record decides who can view it.',
      'ann read claim': 'Why they can view this record: an approval of it is waiting for Ann.',
      'nick read news': 'Why they can view this record: everyone may view it by default.',
      'nick read deal': null,
    });
  });

  it('⭐ in Chinese, by the labels', () => {
    const zh = (key: string) => added(RECORDED[key]!, { person: personOf(key), locale: 'zh-CN' });
    expect(zh('ola read deal')).toBe('为什么能查看这条记录：共享规则「Deals to Ola」把它开放给 Ola。');
    expect(zh('li read deal')).toBe('为什么能查看这条记录：它共享给了 Li。');
    expect(zh('zhang read deal')).toBe('为什么能查看这条记录：负责人是 Zhang。');
    expect(zh('kim read queued')).toBe('为什么能查看这条记录：Kim 是它所在队列的成员。');
  });

  it('the reasons no recorded report has', () => {
    expect(because({ kind: 'default_own_company' })).toBe('Why they can view this record: the people of its company may view it by default, Ola among them.');
    expect(because({ kind: 'scope', oneOf: true, permissionSets: ['esw_unit', 'esw_org'] })).toBe(
      'Why they can view this record: the record scope of at least one of these permission sets reaches it: "Unit lead", "Finance".',
    );
    expect(because({ kind: 'sharing_rule', rule: { name: 'esw_rule', label: 'Deals', withinRecordCompany: true } })).toBe(
      'Why they can view this record: sharing rule "Deals" opens it to Ola, within the record\'s company.',
    );
    expect(because({ kind: 'view_all', permissionSets: ['esw_viewer'] }, {}, { operation: 'update' })).toBe(
      'Why they can edit this record: permission set "Auditor" gives Modify All.',
    );
    // The right to export is granted by itself: the reason is why the record can be viewed.
    expect(because({ kind: 'share' }, {}, { operation: 'export' })).toBe('Why they can view this record: it is shared with Ola.');
  });

  it('⭐ a rule without a label is never named by its API name, and a kind this page does not know has a sentence', () => {
    expect(because({ kind: 'sharing_rule', rule: { name: 'esw_rule' } })).toBe('Why they can view this record: a sharing rule opens it to Ola.');
    expect(because({ kind: 'sharing_rule' })).toBe('Why they can view this record: a sharing rule opens it to Ola.');
    expect(because({ kind: 'by_moonlight' })).toBe('Why they can view this record: another access setting opens it to Ola.');
    // It would be false of a record that does not open.
    expect(because({ kind: 'by_moonlight' }, {}, { record: { recordId: 'deal', visible: false, decidedBy: 'sharing' } })).toBeNull();
  });

  it('⭐ a reader who asks about themselves is told "you"', () => {
    const you = (reason: unknown, locale = 'en') => because(reason, { person: 'Ada', self: true, locale });
    expect(you({ kind: 'owner' })).toBe('Why you can view this record: you own it.');
    expect(you(BY_RULE.reason)).toBe('Why you can view this record: sharing rule "Deals to Ola" opens it to you.');
    expect(you({ kind: 'view_all', permissionSets: ['esw_viewer'] })).toBe('Why you can view this record: permission set "Auditor" gives View All.');
    expect(you({ kind: 'owner' }, 'zh-CN')).toBe('为什么能查看这条记录：你是负责人。');
    expect(you(BY_RULE.reason, 'zh-CN')).toBe('为什么能查看这条记录：共享规则「Deals to Ola」把它开放给你。');
  });

  it('⭐ in each language, every sentence is whole, for another person and for the reader', () => {
    const rule = { name: 'esw_rule', label: 'Deals' };
    const reasons = [
      { kind: 'owner' }, { kind: 'default_own_company' }, { kind: 'share' }, { kind: 'sharing_rule', rule },
      { kind: 'sharing_rule', rule: { ...rule, withinRecordCompany: true } }, { kind: 'sharing_rule', rule: { name: 'esw_rule' } },
      { kind: 'approval' }, { kind: 'queue' }, { kind: 'by_moonlight' },
    ];
    const languages = Object.keys(builtInLocales) as Array<keyof typeof builtInLocales>;
    expect(languages.length).toBeGreaterThan(10);
    for (const language of languages) {
      const catalogue = builtInLocales[language].setupAccess.accessOverview as unknown as Record<string, unknown>;
      const word = (key: string) => key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], catalogue) as string;
      const c = ((key: string, values: Record<string, string> = {}) => word(key).replace(/\{\{(\w+)\}\}/g, (all, name: string) => values[name] ?? all)) as AccessOverviewC;
      for (const self of [false, true]) {
        const said = reasons.map((reason) => explainAnswerOf({ ...BY_RULE, reason: reason as Reason }, {
          c, person: 'Chen', self, objectLabel: 'Deal', operation: 'read', positionLabel: (name) => name, setLabel, endDay: () => null,
        }).lines.at(-1)!);
        expect(new Set(said).size, language).toBe(reasons.length);
        for (const line of said) {
          expect(line, language).not.toMatch(/\{\{|esw_rule|by_moonlight|undefined/);
          expect(line.includes('Chen'), `${language}: ${line}`).toBe(!self);
        }
      }
    }
  });

  it('⭐ the company sentence carries the same reason, so it is said alone; where it cannot be said, the reason is', () => {
    const companies: NonNullable<ExplainDecision['companies']> = { record: { id: 'east', name: 'East' }, counted: [], reason: BY_RULE.reason };
    const last = (d: ExplainDecision) => saidOf(d).lines.slice(1);
    expect(last({ ...BY_RULE, companies })).toEqual(['The record belongs to East; sharing rule "Deals to Ola" opens it to Ola.']);
    expect(last({ ...BY_RULE, companies: { ...companies, record: { id: 'east', name: null } } })).toEqual([
      'Why they can view this record: sharing rule "Deals to Ola" opens it to Ola.',
    ]);
  });

  it('⭐ the dialog draws it under the source, and says "you" of the reader alone', async () => {
    held.explain.mockResolvedValue(BY_RULE);
    render(<ExplainAccessDialog open onOpenChange={() => {}} objects={[{ name: 'esw_deal', label: 'Deal', app: 'CRM' }]} positionLabel={(name) => name} setLabel={setLabel} />);
    await screen.findByRole('option', { name: 'Ola' });
    fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'esw_deal' } });
    fireEvent.change(screen.getByTestId('explain-access-operation'), { target: { value: 'read' } });
    fireEvent.change(screen.getByTestId('explain-access-record'), { target: { value: 'deal' } });
    fireEvent.keyDown(screen.getByTestId('explain-access-record'), { key: 'Enter' });
    expect(await screen.findByText('Why you can view this record: sharing rule "Deals to Ola" opens it to you.')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('explain-access-person'), { target: { value: 'u_ola' } });
    expect(await screen.findByText('Why they can view this record: sharing rule "Deals to Ola" opens it to Ola.')).toBeInTheDocument();
    expect(screen.getAllByTestId('explain-access-line')).toHaveLength(2);
  });
});
