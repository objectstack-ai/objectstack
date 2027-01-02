import { describe, it, expect } from 'vitest';
import { HookSchema, HookTextSchema } from './hook.zod';
import {
  HOOK_TEXT_KEY_PATTERN,
  HOOK_TEXT_MESSAGE_HOLE_REFUSED,
  hookTextKeysAskedIn,
  hookTextsWithoutRunnableCode,
  undeclaredHookTextAtRun,
  undeclaredHookTextKeyAtSave,
} from './hook-refusal-codes';
import { hookTextMessageKey } from '../system/i18n-resolver';
import { TranslationDataSchema } from '../system/translation.zod';

// #34374 (ruling 6913660232 option B, parameter 7): a hook declares the
// sentences it writes into records, `texts: { <key>: { message, params? } }`,
// and asks for one by key with `ctx.text(key, params)`; the runtime answers it
// in the organization's language.

const base = { name: 'lead_follow_up', object: 'crm_lead', events: ['afterUpdate' as const] };
const body = (source: string) => ({ language: 'js' as const, source });
const ASKS = "const s = await ctx.text('follow_up_subject', { lead: ctx.input.name });";

describe('Hook.texts — the declared texts', () => {
  it('accepts snake_case keys with a message and the params its holes name', () => {
    const parsed = HookSchema.parse({
      ...base,
      body: body(ASKS),
      texts: { follow_up_subject: { message: 'Follow up with qualified lead: {{ lead }}', params: ['lead'] } },
    });
    expect(parsed.texts?.follow_up_subject).toEqual({ message: 'Follow up with qualified lead: {{ lead }}', params: ['lead'] });
  });

  it('is optional — a hook that declares no texts is unchanged', () => {
    expect(HookSchema.parse({ ...base, body: body('return;') }).texts).toBeUndefined();
  });

  it('refuses a key that is not snake_case, at the key', () => {
    expect(HOOK_TEXT_KEY_PATTERN.test('follow_up_subject')).toBe(true);
    const r = HookSchema.safeParse({ ...base, body: body('return;'), texts: { FollowUp: { message: 'x' } } });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.path[0] === 'texts')).toBe(true);
  });

  it('refuses a {{ }} hole in a message whose entry declares no params; CONTROL: declared params allow it', () => {
    const r = HookTextSchema.safeParse({ message: 'Follow up with {{ lead }}' });
    expect(r.success).toBe(false);
    expect(r.error!.issues.find((i) => i.path.join('.') === 'message')!.message).toBe(HOOK_TEXT_MESSAGE_HOLE_REFUSED);
    expect(HookTextSchema.safeParse({ message: 'Follow up with {{ lead }}', params: ['lead'] }).success).toBe(true);
  });

  it('refuses a hole over a name the entry does not declare, and a param declared twice', () => {
    const hole = HookTextSchema.safeParse({ message: 'Follow up with {{ account }}', params: ['lead'] });
    expect(hole.success).toBe(false);
    expect(hole.error!.issues.some((i) => i.path.join('.') === 'message')).toBe(true);
    const twice = HookTextSchema.safeParse({ message: 'Follow up with {{ lead }}', params: ['lead', 'lead'] });
    expect(twice.success).toBe(false);
    expect(twice.error!.issues.some((i) => i.path.join('.') === 'params.1')).toBe(true);
  });

  it('renames a near-miss spelling of message onto the declared key, loudly', () => {
    const r = HookTextSchema.safeParse({ text: 'Follow up' });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error!.issues)).toMatch(/message/);
  });

  it('refuses texts on a hook whose code cannot ask for one (an expression body, or neither body nor handler)', () => {
    for (const rest of [{ body: { language: 'expression' as const, source: 'true' } }, {}]) {
      const r = HookSchema.safeParse({ ...base, ...rest, texts: { follow_up_subject: { message: 'x' } } });
      expect(r.success).toBe(false);
      const issue = r.error!.issues.find((i) => i.path.join('.') === 'texts')!;
      expect(issue.message).toBe(hookTextsWithoutRunnableCode('body' in rest ? 'expression' : undefined));
    }
  });

  it('accepts texts on a hook with an in-process handler (the build lowers it to a js body)', () => {
    expect(HookSchema.safeParse({ ...base, handler: 'leadFollowUp', texts: { follow_up_subject: { message: 'x' } } }).success).toBe(true);
  });
});

describe('Hook.texts — a key the source asks for literally is refused at save when undeclared', () => {
  const texts = { follow_up_subject: { message: 'Follow up', params: ['lead'] } };

  it('refuses a literal ctx.text key that texts does not declare, at body.source', () => {
    const r = HookSchema.safeParse({ ...base, body: body("await ctx.text('follow_up_title');"), texts });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'body.source')!;
    expect(issue.message).toBe(undeclaredHookTextKeyAtSave('follow_up_title', ['follow_up_subject'], 'body.source'));
  });

  it('reads an inline handler\'s own source, at handler', () => {
    const handler = async (ctx: any) => { await ctx.text('follow_up_title'); };
    const r = HookSchema.safeParse({ ...base, handler, texts });
    expect(r.success).toBe(false);
    expect(r.error!.issues.some((i) => i.path.join('.') === 'handler')).toBe(true);
  });

  it('CONTROL: a declared key, a key in a comment or a longer string, and a computed key all pass the save', () => {
    const source = [
      ASKS,
      "// await ctx.text('not_declared')",
      "const note = \"ctx.text('not_declared') is how\";",
      'const k = pick(); await ctx.text(k);',
    ].join('\n');
    expect(HookSchema.safeParse({ ...base, body: body(source), texts }).success).toBe(true);
    expect(hookTextKeysAskedIn(source)).toEqual(['follow_up_subject']);
  });

  // The optional-call shape is a literal ask too: strict TypeScript reaches for
  // it once `HookContext.text` is optional.
  const SHAPES = [
    ['ctx.text?.(', (k: string) => `ctx.text?.('${k}')`],
    ['await ctx.text?.(', (k: string) => `await ctx.text?.('${k}', { lead: ctx.input.name })`],
  ] as const;

  it.each(SHAPES)('refuses an undeclared key asked for as %s at save, with the same sentence', (_shape, ask) => {
    const r = HookSchema.safeParse({ ...base, body: body(`const s = ${ask('follow_up_title')};`), texts });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'body.source')!;
    expect(issue.message).toBe(undeclaredHookTextKeyAtSave('follow_up_title', ['follow_up_subject'], 'body.source'));
  });

  it.each(SHAPES)('CONTROL: a declared key asked for as %s, and a computed key in that shape, pass the save', (_shape, ask) => {
    const computed = ask('follow_up_subject').replace("'follow_up_subject'", 'k');
    const source = `${ask('follow_up_subject')};\nconst k = pick(); ${computed};`;
    expect(HookSchema.safeParse({ ...base, body: body(source), texts }).success).toBe(true);
    expect(hookTextKeysAskedIn(source)).toEqual(['follow_up_subject']);
  });

  it('reads the optional call with whitespace or a line break around the operator', () => {
    expect(hookTextKeysAskedIn("ctx.text ?. ('a_key'); ctx.text\n  ?.('b_key');")).toEqual(['a_key', 'b_key']);
  });

  it('refuses an inline handler asking ctx.text?.() for an undeclared key, at handler (the strict-TypeScript case)', () => {
    const handler = async (ctx: any) => { await ctx.text?.('follow_up_title'); };
    const r = HookSchema.safeParse({ ...base, handler, texts });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'handler')!;
    expect(issue.message).toBe(undeclaredHookTextKeyAtSave('follow_up_title', ['follow_up_subject'], 'handler'));
  });

  it('does not read a non-null ctx.text!() — TypeScript only: a handler reaches the save with the `!` erased, and a js body holding it never compiles', () => {
    expect(hookTextKeysAskedIn("ctx.text!('a_key');")).toEqual([]);
  });

  it('a hook that declares no texts is not read for ctx.text calls (the run-time fault names it)', () => {
    expect(HookSchema.safeParse({ ...base, body: body("await ctx.text('anything');") }).success).toBe(true);
    expect(undeclaredHookTextAtRun('lead_follow_up', 'anything', [])).toMatch(/hook 'lead_follow_up' asked for text 'anything'.*declared: none/);
  });
});

// A key is literal only when its closing quote ends the argument: `,` or `)`
// follows, after optional whitespace. Anything else after the quote (`+`, a
// member access) makes the argument a computed key, which the run-time refusal
// decides; a template with a `${}` hole is never a literal at all.
describe('Hook.texts — a literal ask ends at its closing quote; a key built from a literal is computed', () => {
  const texts = { follow_up_subject: { message: 'Follow up', params: ['lead'] } };

  const LITERAL = [
    ['a lone argument', "await ctx.text('follow_up');"],
    ['a first argument', "await ctx.text('follow_up', { lead: ctx.input.name });"],
    ['whitespace before the comma', "await ctx.text('follow_up' , { lead: ctx.input.name });"],
    ['a line break before the close', "await ctx.text(\n  'follow_up'\n);"],
    ['a comment before the close', "await ctx.text('follow_up' /* the task subject */);"],
    ['a backtick with no hole', 'await ctx.text(`follow_up`);'],
    ['the optional call', "await ctx.text?.('follow_up', { lead: ctx.input.name });"],
  ] as const;

  it.each(LITERAL)('lit: refuses an undeclared literal key asked for as %s, at body.source', (_shape, source) => {
    expect(hookTextKeysAskedIn(source)).toEqual(['follow_up']);
    const r = HookSchema.safeParse({ ...base, body: body(source), texts });
    expect(r.success).toBe(false);
    const issue = r.error!.issues.find((i) => i.path.join('.') === 'body.source')!;
    expect(issue.message).toBe(undeclaredHookTextKeyAtSave('follow_up', ['follow_up_subject'], 'body.source'));
  });

  const COMPUTED = [
    ['a concatenation', "await ctx.text('follow_up' + suffix);"],
    ['a concatenation on the next line', "await ctx.text('follow_up'\n  + suffix, { lead: ctx.input.name });"],
    ['a concatenation in the optional call', "await ctx.text?.('follow_up' + suffix);"],
    ['a backtick concatenation', 'await ctx.text(`follow_up` + suffix);'],
    ['a member access', "await ctx.text('follow_up'.concat(suffix));"],
    ['a template hole', 'await ctx.text(`follow_up_${suffix}`);'],
    ['a template hole in the optional call', 'await ctx.text?.(`follow_up_${suffix}`, { lead: ctx.input.name });'],
  ] as const;

  it.each(COMPUTED)('dark: passes the save for a key built from a literal by %s (the run-time refusal decides it)', (_shape, source) => {
    expect(hookTextKeysAskedIn(source)).toEqual([]);
    expect(HookSchema.safeParse({ ...base, body: body(`const suffix = '_subject';\n${source}`), texts }).success).toBe(true);
  });

  it('dark: an inline handler building its key by concatenation passes the save, at handler', () => {
    const handler = async (ctx: any) => { const suffix = '_subject'; await ctx.text?.('follow_up' + suffix); };
    expect(HookSchema.safeParse({ ...base, handler, texts }).success).toBe(true);
  });

  it('CONTROL: a literal ask beside a computed one in the same body is still refused, once', () => {
    const source = "await ctx.text('follow_up' + suffix);\nawait ctx.text('follow_up');";
    expect(hookTextKeysAskedIn(source)).toEqual(['follow_up']);
    const r = HookSchema.safeParse({ ...base, body: body(source), texts });
    expect(r.success).toBe(false);
    expect(r.error!.issues.filter((i) => i.path.join('.') === 'body.source')).toHaveLength(1);
  });
});

describe('hooks.<hook>.texts.<key>.message — the translation face', () => {
  it('spells the key the runtime reads', () => {
    expect(hookTextMessageKey('lead_follow_up', 'follow_up_subject')).toBe('hooks.lead_follow_up.texts.follow_up_subject.message');
  });

  it('accepts a translated text under the hook, and refuses an undeclared key in the entry', () => {
    expect(TranslationDataSchema.safeParse({
      hooks: { lead_follow_up: { texts: { follow_up_subject: { message: '跟进已认定线索：{{ lead }}' } } } },
    }).success).toBe(true);
    expect(TranslationDataSchema.safeParse({
      hooks: { lead_follow_up: { texts: { follow_up_subject: { message: 'x', status: 400 } } } },
    }).success).toBe(false);
  });
});

// #47157: a sentence that is only shown is in the language of the person who
// asked. One key, one value; every other spelling is told the one to write.
describe('Hook.texts: `locale` marks a sentence that is only shown', () => {
  const said = (entry: Record<string, unknown>) => {
    const r = HookTextSchema.safeParse({ message: 'Overdue', ...entry });
    return r.success ? '' : r.error.issues.map((i) => i.message).join('\n');
  };

  it("accepts locale: 'caller', and an entry without the key parses as before", () => {
    expect(HookTextSchema.parse({ message: 'Overdue', locale: 'caller' })).toEqual({ message: 'Overdue', locale: 'caller' });
    expect(HookTextSchema.parse({ message: 'Overdue' })).toEqual({ message: 'Overdue' });
  });

  it.each(['language', 'lang', 'for', 'audience'])("the key `%s` is told to write locale: 'caller'", (key) => {
    for (const value of ['caller', 'js', 'zh-CN']) {
      expect(said({ [key]: value })).toContain("write `locale: 'caller'` for a sentence that is only shown");
    }
  });

  it("locale: 'organization' is told to leave the key out", () => {
    expect(said({ locale: 'organization' })).toContain('leave `locale` out');
  });

  it.each(['zh-CN', 'en', ''])('a fixed language (%j) is told where a translation is written', (tag) => {
    expect(said({ locale: tag })).toContain('A text has no fixed language');
    expect(said({ locale: tag })).toContain('hooks.HOOK.texts.KEY.message');
  });

  it('true is told the value to write', () => {
    expect(said({ locale: true })).toContain("write `locale: 'caller'`");
  });
});

describe('a text key after a regular expression on its line (#48360)', () => {
  it('is refused when `texts` does not declare it', () => {
    const source = String.raw`const u = ctx.input.url.replace(/^https?:\/\//, ''); const s = await ctx.text('not_declared', { u });`;
    expect(hookTextKeysAskedIn(source)).toEqual(['not_declared']);
    const r = HookSchema.safeParse({ ...base, body: body(source), texts: { declared: { message: 'x' } } });
    expect(r.error?.issues.map((i) => i.message)).toEqual([undeclaredHookTextKeyAtSave('not_declared', ['declared'])]);
  });
});
