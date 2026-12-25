import { describe, expect, it } from 'vitest';
import { findings, judge, steady, type Owner } from '../../e2e/live/helpers/screen-language';

/**
 * The rules of the Chinese walk (objectstack#44898) without a browser: what is
 * a finding, and what is let through. `e2e/live/language-walk.spec.ts` opens the
 * pages, once a night.
 */
const rule = (text: string, owner: Owner = 'interface') => judge({ text, owner });

describe('what a Chinese screen may not show', () => {
  it.each([
    ['Merchant', 'english'],
    ['Search locations…', 'english'],
    ['Cannot delete this record', 'english'],
    ['保存失败：You do not have access', 'english'],
    ['权限说明（sys_attachment）', 'internal'],
    ['record_change', 'internal'],
    ['3f2b8c1e-0d4a-4c55-9a51-7be0c2f1d9aa', 'internal'],
    ['q7Rk2mZp9XbT4wLs', 'internal'],
    ['qRkmZpXbTwLsHvNcJyGdFaUeOiKtMrBs', 'internal'],
  ])('%s', (text, expected) => expect(rule(text)).toBe(expected));

  it.each([
    '新建记录',
    'API',
    'USD 1,200',
    '用 Slack 发送',
    'Google Cloud Console',
    '通过 REST API 读取',
    'https://example.com/a_b_c',
    'you@example.com',
    '点分隔的 snake_case（如 auth.password_reset）',
  ])('lets through: %s', (text) => expect(rule(text)).toBeNull());

  it('a product name does not carry the words beside it', () => {
    expect(rule('Connect Slack')).toBe('english');
  });
});

describe('whose text it is', () => {
  it('a value may be English, but not a bare machine name or id', () => {
    expect(rule('Audit current IA', 'value')).toBeNull();
    expect(rule('ran showcase_task_completed twice', 'value')).toBeNull();
    expect(rule('showcase_task_completed', 'value')).toBe('internal');
    // A generated id that drew no digit, as about one in fifteen does.
    expect(findings([{ text: 'qRkmZpXbTwLsHvNc', owner: 'value', frame: false }])).toEqual([{ rule: 'internal', text: '<id>' }]);
  });

  it('code is let through', () => {
    expect(rule('showcase_task', 'code')).toBeNull();
  });

  it('the name of a user is let through anywhere', () => {
    const texts = [{ text: 'Mei Phone (demo)', owner: 'interface', frame: false }] as const;
    expect(findings(texts)).toHaveLength(1);
    expect(findings(texts, new Set(['Mei Phone (demo)']))).toEqual([]);
  });
});

describe('a finding reads the same on every run', () => {
  it('ids and numbers are replaced, a long text is cut, and one text is one finding', () => {
    expect(steady({ text: 'Run 41 of q7Rk2mZp9XbT4wLs', owner: 'interface' })).toBe('Run # of <id>');
    expect(steady({ text: 'a word '.repeat(100), owner: 'interface' })).toHaveLength(161);
    const text = (n: number) => ({ text: `${n} items selected`, owner: 'interface', frame: false }) as const;
    expect(findings([text(3), text(12)])).toEqual([{ rule: 'english', text: '# items selected' }]);
  });
});
