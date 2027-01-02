// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** `notify.withinRecordCompany` counts beside positions alone (ADR-0117 D6). */

import { describe, expect, it } from 'vitest';
import { NotifyConfigSchema } from './io-node-config.zod.js';

const cel = (source: string) => ({ dialect: 'cel' as const, source });
const judge = (config: Record<string, unknown>) => {
  const result = NotifyConfigSchema.safeParse({ title: 'A deal', ...config });
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('notify.withinRecordCompany', () => {
  it.each([
    ['one position', 'position:sales_manager'],
    ['a list of positions', ['position:sales_manager', ' position: sales_head ']],
    ['an expression, judged by the run', cel('record.tell')],
    ['a position beside an expression', ['position:sales_manager', cel('record.tell')]],
  ])('is accepted beside %s', (_name, recipients) => {
    expect(judge({ recipients, withinRecordCompany: true })).toEqual([]);
    expect(judge({ recipients, withinRecordCompany: false })).toEqual([]);
  });

  it.each([
    ['a user id', 'usr_1', '`usr_1`'],
    ['a team in a list', ['position:sales_manager', 'team:t1'], '`team:t1`'],
    ['a position without a name', 'position:', '`position:`'],
    ['the members of the organization', 'org:members', '`org:members`'],
  ])('is refused beside %s, and `false` is not', (_name, recipients, named) => {
    const issues = judge({ recipients, withinRecordCompany: true });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain('withinRecordCompany: ');
    expect(issues[0]).toContain(named);
    expect(judge({ recipients, withinRecordCompany: false })).toEqual([]);
    expect(judge({ recipients })).toEqual([]);
  });

  it('is refused beside an email-field recipient', () => {
    const config = { recipients: { emailField: 'contact' }, channels: 'email' };
    expect(judge(config)).toEqual([]);
    expect(judge({ ...config, withinRecordCompany: true })).toEqual([expect.stringContaining('an email-field recipient')]);
  });

  it('takes a boolean and nothing else', () => {
    expect(judge({ recipients: 'position:sales_manager', withinRecordCompany: 'true' })).toHaveLength(1);
  });
});
