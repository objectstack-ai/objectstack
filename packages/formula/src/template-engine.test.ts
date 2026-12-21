import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { templateEngine } from './template-engine';

describe('templateEngine', () => {
  it('substitutes simple paths', () => {
    const r = templateEngine.evaluate(
      { dialect: 'template', source: 'Hi {{record.name}}!' },
      { record: { name: 'Lisa' } },
    );
    expect(r).toEqual({ ok: true, value: 'Hi Lisa!' });
  });

  it('renders nested paths', () => {
    const r = templateEngine.evaluate(
      { dialect: 'template', source: '{{record.account.name}} ({{record.account.tier}})' },
      { record: { account: { name: 'Acme', tier: 'gold' } } },
    );
    expect(r).toEqual({ ok: true, value: 'Acme (gold)' });
  });

  it('renders empty for missing paths', () => {
    const r = templateEngine.evaluate(
      { dialect: 'template', source: 'X={{record.missing}}Y' },
      { record: {} },
    );
    expect(r).toEqual({ ok: true, value: 'X=Y' });
  });

  it('exposes os.user / os.org / os.env', () => {
    const r = templateEngine.evaluate(
      { dialect: 'template', source: '{{os.user.id}}@{{os.org.id}}' },
      { user: { id: 'u1' }, org: { id: 'o1' } },
    );
    expect(r).toEqual({ ok: true, value: 'u1@o1' });
  });

  it('rejects unbalanced delimiters', () => {
    const r = templateEngine.compile('Hi {{name');
    expect(r.ok).toBe(false);
  });

  it('refuses non-template dialect', () => {
    const r = templateEngine.evaluate(
      { dialect: 'cel', source: '1' } as never,
      {},
    );
    expect(r.ok).toBe(false);
  });

  // #22110 — a host scope's `$`-named variable (a flow's engine-set `$error`)
  // is a path like any other: the hole compiles, resolves, and an unbound one
  // renders nothing.
  it('reads a `$`-named variable as a path', () => {
    const r = templateEngine.evaluate(
      { dialect: 'template', source: 'Failed: {{ $error.message }}' },
      { extra: { $error: { nodeId: 'n1', message: 'boom' } } },
    );
    expect(r).toEqual({ ok: true, value: 'Failed: boom' });
    expect(templateEngine.compile('{{ $runId }}').ok).toBe(true);
    expect(templateEngine.evaluate({ dialect: 'template', source: '[{{ $nope.x }}]' }, {})).toEqual({ ok: true, value: '[]' });
  });

  it('handles bracket notation', () => {
    const r = templateEngine.evaluate(
      { dialect: 'template', source: '{{record.tags[0]}}' },
      { record: { tags: ['hot', 'cold'] } },
    );
    expect(r).toEqual({ ok: true, value: 'hot' });
  });
});

// The formatter locale rides the context's reserved `locale` channel, never a
// root (#26232). Expected strings come from `Intl` itself, so a newer ICU in CI
// cannot drift them.
describe('templateEngine — formatter locale channel', () => {
  const source = '{{ amount | number:2 }} · {{ due | date:long }} · {{ locale }}';
  const roots = { amount: 1234567.5, due: '2031-05-06T12:00:00Z' };
  const due = new Date('2031-05-06T12:00:00Z');
  const expected = (tag: string, printed = '') =>
    `${new Intl.NumberFormat(tag, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(1234567.5)} · ` +
    `${new Intl.DateTimeFormat(tag, { dateStyle: 'long' }).format(due)} · ${printed}`;
  const render = (ctx: Parameters<typeof templateEngine.evaluate>[1]) =>
    templateEngine.evaluate<string>({ dialect: 'template', source }, ctx);

  it('formats in the locale the context names', () => {
    expect(render({ extra: roots, locale: 'de-DE' })).toEqual({ ok: true, value: expected('de-DE') });
    expect(expected('de-DE')).not.toBe(expected('en-US'));
  });

  it('a root named `locale` is a value a hole prints, not the formatter locale', () => {
    expect(render({ extra: { ...roots, locale: 'de-DE' } })).toEqual({
      ok: true,
      value: expected('en-US', 'de-DE'),
    });
    expect(render({ extra: { ...roots, locale: 'de-DE' }, locale: 'fr-FR' })).toEqual({
      ok: true,
      value: expected('fr-FR', 'de-DE'),
    });
  });

  it('no locale, or an empty one, renders en-US as before', () => {
    expect(render({ extra: roots })).toEqual({ ok: true, value: expected('en-US') });
    expect(render({ extra: roots, locale: '' })).toEqual({ ok: true, value: expected('en-US') });
  });
});

/**
 * The `date` formatter prints the calendar day a date-only value names,
 * whatever zone the server runs in. A date-only string parses as that day's
 * UTC midnight, so formatting it in the host zone printed the day before on
 * any server west of UTC. Node re-reads `process.env.TZ` when it is assigned,
 * so each case runs under the host zone it names.
 */

function renderIn(source: string, record: Record<string, unknown>, locale = 'en-US'): string {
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
      expect(renderIn('{{ record.d | date:medium }}', { d: '2026-12-31' })).toBe('Dec 31, 2026');
      expect(renderIn('{{ record.d | date:long }}', { d: '2026-01-01' })).toBe('January 1, 2026');
      expect(renderIn('{{ record.d | date }}', { d: '2026-03-01' })).toBe('3/1/26');
      expect(renderIn('{{ record.d | date:medium }}', { d: '2026-12-31' }, 'zh-CN')).toBe('2026年12月31日');
    });
  }

  it('keeps an instant handed to `date` on its host-local day', () => {
    process.env.TZ = 'America/New_York';
    // 2026-12-31T03:00Z is still Dec 30 in New York: the instant path is unchanged.
    expect(renderIn('{{ record.t | date:medium }}', { t: '2026-12-31T03:00:00Z' })).toBe('Dec 30, 2026');
  });
});
