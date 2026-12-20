// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { templateEngine } from './template-engine';

/**
 * The `date` formatter prints the calendar day a date-only value names,
 * whatever zone the server runs in. A date-only string parses as that day's
 * UTC midnight, so formatting it in the host zone printed the day before on
 * any server west of UTC. Node re-reads `process.env.TZ` when it is assigned,
 * so each case runs under the host zone it names.
 */

function render(source: string, record: Record<string, unknown>, locale = 'en-US'): string {
  const r = templateEngine.evaluate<string>({ dialect: 'template', source }, { record, locale });
  if (!r.ok) throw new Error(r.error.message);
  return r.value;
}

const HOST_ZONES = ['America/New_York', 'America/Los_Angeles', 'UTC', 'Asia/Shanghai'];

describe('template `date` formatter under the server host zone', () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.TZ;
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  });

  for (const zone of HOST_ZONES) {
    it(`prints the date-only value's own day with the host in ${zone}`, () => {
      process.env.TZ = zone;
      expect(render('{{ record.d | date:medium }}', { d: '2026-12-31' })).toBe('Dec 31, 2026');
      expect(render('{{ record.d | date:long }}', { d: '2026-01-01' })).toBe('January 1, 2026');
      expect(render('{{ record.d | date }}', { d: '2026-03-01' })).toBe('3/1/26');
      expect(render('{{ record.d | date:medium }}', { d: '2026-12-31' }, 'zh-CN')).toBe('2026年12月31日');
    });
  }

  it('keeps an instant handed to `date` on its host-local day', () => {
    process.env.TZ = 'America/New_York';
    // 2026-12-31T03:00Z is still Dec 30 in New York: the instant path is unchanged.
    expect(render('{{ record.t | date:medium }}', { t: '2026-12-31T03:00:00Z' })).toBe('Dec 30, 2026');
  });
});
