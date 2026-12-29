// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44101 — about one record, "check a person's access" says in one
 * sentence which company the record belongs to and why the person can or cannot.
 *
 * `explainCompanies.fixture.json` holds the reports the server answered. It is
 * a byte-identical copy of `explain-names-company-44101.recorded.json`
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
import { accessOverviewFormatter } from './accessOverviewCopy.js';
import { loadServedVocabulary, servedWords, type ServedVocabulary } from '../__tests__/accessVocabularyServed.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RECORDED = JSON.parse(readFileSync(join(HERE, 'explainCompanies.fixture.json'), 'utf8')) as Record<string, ExplainDecision>;

const held = vi.hoisted(() => {
  const explain = vi.fn();
  const find = vi.fn(async () => ({ data: [{ id: 'u_li', name: 'Li', email: 'li@example.com' }] }));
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

const SETS: Record<string, string> = { enc_sales_manager: 'Sales manager', enc_finance: 'Finance', enc_viewer: 'Auditor' };
const setLabel = (name: string) => SETS[name] ?? name;

let tables: ServedVocabulary;
beforeAll(async () => {
  tables = await loadServedVocabulary();
});
afterEach(cleanup);

const saidOf = (d: ExplainDecision, person: string, locale = 'en') => explainAnswerOf(d, {
  c: accessOverviewFormatter(locale, servedWords(tables, locale)),
  person, objectLabel: 'Quote', operation: d.operation as ExplainDialogOperation, positionLabel: (name) => name, setLabel, endDay: () => null,
});
/** The last line: about one record it is the sentence with the company. */
const lastOf = (key: string, locale?: string) => {
  const [who = ''] = key.split(' ');
  return saidOf(RECORDED[key]!, who[0]!.toUpperCase() + who.slice(1), locale).lines.at(-1);
};

describe('the record\'s company and the reason, in one sentence', () => {
  it('the recorded reports are reports of the contract', () => {
    for (const [key, d] of Object.entries(RECORDED)) expect(ExplainDecisionSchema.safeParse(d).success, key).toBe(true);
  });

  it('⭐ every recorded reason, in English', () => {
    expect(Object.fromEntries(Object.keys(RECORDED).map((key) => [key, lastOf(key)]))).toEqual({
      'zhang read quote east': 'The record belongs to East; Zhang owns it.',
      'li read quote east': 'The record belongs to East; the people of its company may view it by default, Li among them.',
      'li update quote east': 'The record belongs to East; nothing lets Li edit it.',
      'chen read customer': 'The record belongs to East; everyone may view it by default.',
      'chen update customer': 'The record belongs to East; the companies that count for Chen: "South", and nothing else lets them edit it.',
      'chen read contact': 'The record belongs to East; it follows another record, and that record decides who can view it.',
      'chen read quote east': 'The record belongs to East; the companies that count for Chen: "South", and nothing else lets them view it.',
      'mei update quote south': 'The record belongs to South; the company scope of permission set "Sales manager" covers it.',
      'fiona read quote east': 'The record belongs to East; the scope of permission set "Finance" covers every record.',
      'vera read quote east': 'The record belongs to East; permission set "Auditor" gives View All.',
      'ola read quote east': 'The record belongs to East; no company counts for Ola, and nothing else lets them view it.',
      'chen read quote east, shared': 'The record belongs to East; it is shared with Chen.',
      'ola read quote east, by a rule': 'The record belongs to East; sharing rule "Quotes to Ola" opens it to Ola.',
      'mei update quote south, by a rule within the company': 'The record belongs to South; sharing rule "Quotes to managers" opens it to Mei, within the record\'s company.',
      'li read quote early': 'The record names no company; nothing lets Li view it.',
    });
  });

  it('⭐ the own company and the company scope of a permission set read apart, in Chinese too', () => {
    expect(lastOf('li read quote east', 'zh-CN')).toBe('这条记录属于 East；按默认，本公司的人能查看，Li 是其中之一。');
    expect(lastOf('mei update quote south', 'zh-CN')).toBe('这条记录属于 South；权限集「Sales manager」的「本公司」范围包含它。');
    expect(lastOf('chen read quote east', 'zh-CN')).toBe('这条记录属于 East；对 Chen 算数的是「South」，也没有别的途径让这个人查看它。');
  });

  it('the reasons no recorded report has', () => {
    const base = RECORDED['ola read quote east, by a rule']!;
    const because = (reason: NonNullable<ExplainDecision['companies']>['reason']) =>
      saidOf({ ...base, companies: { ...base.companies!, reason } }, 'Ola').lines.at(-1)!.split('; ')[1];
    expect(because({ kind: 'approval' })).toBe('an approval of it is waiting for Ola.');
    expect(because({ kind: 'queue' })).toBe('Ola is a member of the queue it waits in.');
    expect(because({ kind: 'scope', scope: 'unit', permissionSets: ['enc_finance'] })).toBe('the record scope of permission set "Finance" reaches it.');
  });

  it('⭐ a report without companies, without a reason or with a name the reader may not see reads as it did', () => {
    const refused = RECORDED['chen read quote east']!;
    const allowed = RECORDED['li read quote east']!;
    const without = ({ companies: _companies, ...rest }: ExplainDecision): ExplainDecision => rest;
    const today = { allowed: false, headline: 'Cannot view this record.', lines: ['This record is outside the records of "Quote" that Chen can view.'] };
    expect(saidOf(without(refused), 'Chen')).toEqual(today);
    const { reason: _reason, ...facts } = refused.companies!;
    expect(saidOf({ ...refused, companies: facts }, 'Chen')).toEqual(today);
    expect(saidOf({ ...refused, companies: { ...refused.companies!, record: { id: 'enc_east', name: null } } }, 'Chen')).toEqual(today);
    const hidden = refused.companies!.counted.map((way) => ({ ...way, companies: way.companies.map(({ id }) => ({ id, name: null })) }));
    expect(saidOf({ ...refused, companies: { ...refused.companies!, counted: hidden } }, 'Chen')).toEqual(today);
    expect(saidOf(without(allowed), 'Li').lines).toEqual(saidOf(allowed, 'Li').lines.slice(0, -1));
  });

  it('⭐ the dialog draws the sentence under the verdict', async () => {
    held.explain.mockResolvedValue(RECORDED['li update quote east']);
    render(<ExplainAccessDialog open onOpenChange={() => {}} objects={[{ name: 'enc_quote', label: 'Quote', app: 'CRM' }]} positionLabel={(name) => name} setLabel={setLabel} />);
    await screen.findByRole('option', { name: 'Li' });
    fireEvent.change(screen.getByTestId('explain-access-person'), { target: { value: 'u_li' } });
    fireEvent.change(screen.getByTestId('explain-access-object'), { target: { value: 'enc_quote' } });
    fireEvent.change(screen.getByTestId('explain-access-record'), { target: { value: 'q1' } });
    fireEvent.keyDown(screen.getByTestId('explain-access-record'), { key: 'Enter' });
    expect(await screen.findByText('The record belongs to East; nothing lets Li edit it.')).toBeInTheDocument();
    expect(screen.getAllByTestId('explain-access-line')).toHaveLength(1);
    expect(held.explain).toHaveBeenLastCalledWith({ object: 'enc_quote', operation: 'update', userId: 'u_li', recordId: 'q1' });
  });
});
