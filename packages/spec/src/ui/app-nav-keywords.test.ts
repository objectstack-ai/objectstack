// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39052 — a navigation entry declares search aliases, `keywords: string[]`,
 * and a translation bundle gives them per locale.
 *
 * Epic #39050 renames Setup pages, so a page must still be found by its old
 * name. The protocol half is two optional keys:
 *
 * - `keywords` on the shared nav base, so the nine branches that spread it
 *   carry it; the separator spreads nothing and refuses it with its own
 *   prescription;
 * - `keywords` on the translation bundle's navigation node, beside `label`,
 *   keyed by the same entry id — at both translation doors (the file bundle
 *   and the registered `translation` item share the shape).
 *
 * Unknown keys stay refused in both places, and the spellings an author is
 * likely to reach for (`aliases`, `synonyms`) are pointed at `keywords`. The
 * reader is the command palette (#39055); the key is `live` on
 * `liveness/app.json`, which is pinned here too.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  AppSchema,
  ObjectNavItemSchema,
  DashboardNavItemSchema,
  PageNavItemSchema,
  UrlNavItemSchema,
  ReportNavItemSchema,
  ActionNavItemSchema,
  ComponentNavItemSchema,
  DocNavItemSchema,
  GroupNavItemSchema,
  NavigationContributionSchema,
} from './app.zod';
import { TranslationDataSchema, TranslationItemSchema } from '../system/translation.zod';

type Branch = { safeParse: (v: unknown) => { success: boolean; data?: unknown; error?: unknown } };

/** Every variant that spreads the nav base, with the payload its `type` requires. */
const BRANCHES: Array<[string, Branch, Record<string, unknown>]> = [
  ['object', ObjectNavItemSchema, { type: 'object', objectName: 'sys_position' }],
  ['dashboard', DashboardNavItemSchema, { type: 'dashboard', dashboardName: 'sales' }],
  ['page', PageNavItemSchema, { type: 'page', pageName: 'home' }],
  ['url', UrlNavItemSchema, { type: 'url', url: 'https://example.com' }],
  ['report', ReportNavItemSchema, { type: 'report', reportName: 'pipeline' }],
  ['action', ActionNavItemSchema, { type: 'action', actionDef: { actionName: 'run_it' } }],
  ['component', ComponentNavItemSchema, { type: 'component', componentRef: 'metadata:resource' }],
  ['doc', DocNavItemSchema, { type: 'doc', book: 'admin_guide', doc: 'getting_started' }],
  ['group', GroupNavItemSchema, { type: 'group' }],
];

const BASE = { id: 'nav_position_members', label: 'Position Members' };
const KEYWORDS = ['Position Holders', 'Assignments'];

/** Refused at both doors: an empty list (#39210), blank, untrimmed, a line break, over 60 characters, over 20 entries, not strings. */
const REFUSED_KEYWORDS: unknown[] = [
  [], [''], ['ok', ''], ['   '], [' Holders'], ['Holders '], ['Position\nHolders'], ['x'.repeat(61)],
  Array.from({ length: 21 }, (_, i) => `word ${i}`), [42], 'Position Holders',
];
/** Accepted at both doors: an inner space, CJK, and the two bounds exactly. */
const ACCEPTED_KEYWORDS: unknown[] = [
  ['Position Holders'], ['岗位持有人'], ['x'.repeat(60)], Array.from({ length: 20 }, (_, i) => `word ${i}`),
];

const messagesOf = (r: { error?: unknown }): string =>
  JSON.stringify((r.error as { issues?: unknown })?.issues ?? []);

const app = (navigation: unknown[]) => ({ name: 'probe_app', label: 'Probe', navigation });

describe('nav item `keywords` (#39052)', () => {
  it.each(BRANCHES)('the `%s` branch accepts and keeps `keywords`', (_name, schema, payload) => {
    const r = schema.safeParse({ ...BASE, ...payload, keywords: KEYWORDS });
    expect(r.success, messagesOf(r)).toBe(true);
    expect((r.data as { keywords?: string[] }).keywords).toEqual(KEYWORDS);
  });

  it.each(BRANCHES)('the `%s` branch still parses without it (the key is optional)', (_name, schema, payload) => {
    const r = schema.safeParse({ ...BASE, ...payload });
    expect(r.success, messagesOf(r)).toBe(true);
    expect((r.data as { keywords?: string[] }).keywords).toBeUndefined();
  });

  it('survives the real door, nested under a group', () => {
    const r = AppSchema.safeParse(app([
      {
        id: 'group_users_org', type: 'group', label: 'Users & Organization', keywords: ['People'],
        children: [{ ...BASE, type: 'object', objectName: 'sys_position', keywords: KEYWORDS }],
      },
    ]));
    expect(r.success, messagesOf(r)).toBe(true);
    const group = (r.data as { navigation: Array<{ keywords?: string[]; children: Array<{ keywords?: string[] }> }> }).navigation[0];
    expect(group.keywords).toEqual(['People']);
    expect(group.children[0].keywords).toEqual(KEYWORDS);
  });

  it('is accepted on a navigation contribution item, the door #39057 writes Setup items through', () => {
    const r = NavigationContributionSchema.safeParse({
      app: 'setup',
      group: 'group_users_org',
      items: [{ ...BASE, type: 'object', objectName: 'sys_position', keywords: KEYWORDS }],
    });
    expect(r.success, messagesOf(r)).toBe(true);
  });

  it('refuses what is not one trimmed word or phrase, and more than the bounds (the dataset synonym rule)', () => {
    for (const keywords of REFUSED_KEYWORDS) {
      const r = ObjectNavItemSchema.safeParse({ ...BASE, type: 'object', objectName: 'sys_position', keywords });
      expect(r.success, JSON.stringify(keywords)).toBe(false);
    }
  });

  it('accepts the bounds themselves: 60 characters, 20 keywords, an inner space', () => {
    for (const keywords of ACCEPTED_KEYWORDS) {
      const r = ObjectNavItemSchema.safeParse({ ...BASE, type: 'object', objectName: 'sys_position', keywords });
      expect(r.success, JSON.stringify(keywords)).toBe(true);
    }
  });

  it('the refusal says what to write, with no issue id', () => {
    const r = ObjectNavItemSchema.safeParse({ ...BASE, type: 'object', objectName: 'sys_position', keywords: [' Holders'] });
    const issues = messagesOf(r);
    expect(issues).toContain('no leading or trailing whitespace');
    expect(issues).not.toMatch(/#\d+/);
  });

  it('an empty list is refused at both doors with one issue on `keywords` that says to leave the key out', () => {
    // #39447 — the `.min(1)` refusal carries a prescription, not zod's default
    // text: the nav item door and the translation bundle node door alike.
    const bundle = { apps: { setup: { navigation: { nav_position_members: { label: '岗位成员', keywords: [] } } } } };
    const doors: Array<[string, { success: boolean; error?: unknown }, PropertyKey[]]> = [
      ['nav item', ObjectNavItemSchema.safeParse({ ...BASE, type: 'object', objectName: 'sys_position', keywords: [] }), ['keywords']],
      ['translation node', TranslationDataSchema.safeParse(bundle), ['apps', 'setup', 'navigation', 'nav_position_members', 'keywords']],
    ];
    for (const [door, r, path] of doors) {
      expect(r.success, door).toBe(false);
      const issues = (r.error as { issues: Array<{ code: string; path: PropertyKey[]; message: string }> }).issues;
      expect(issues.map((i) => ({ code: i.code, path: i.path })), door).toEqual([{ code: 'too_small', path }]);
      expect(issues[0].message, door).toContain('leave the key out');
      expect(issues[0].message, door).not.toMatch(/#\d+/);
    }
  });

  it('the separator refuses it with its own prescription, not a rename', () => {
    const r = AppSchema.safeParse(app([{ type: 'separator', keywords: KEYWORDS }]));
    expect(r.success).toBe(false);
    const issues = messagesOf(r);
    expect(issues).toContain('`keywords` is not a separator key');
  });

  it('CONTROL — an unknown key is still refused on the item', () => {
    const r = ObjectNavItemSchema.safeParse({ ...BASE, type: 'object', objectName: 'sys_position', searchWords: KEYWORDS });
    expect(r.success).toBe(false);
    expect(messagesOf(r)).toContain('searchWords');
  });

  it.each(['aliases', 'synonyms', 'searchTerms', 'searchKeywords'])(
    '`%s` is refused and pointed at `keywords` (every branch but `group` for `aliases`)',
    (written) => {
      for (const [name, schema, payload] of BRANCHES) {
        if (written === 'aliases' && name === 'group') continue;
        const r = schema.safeParse({ ...BASE, ...payload, [written]: KEYWORDS });
        expect(r.success).toBe(false);
        expect(messagesOf(r)).toContain('→ `keywords`');
      }
    },
  );

  it('on a `group`, `aliases` names BOTH keys it can mean — `keywords` and `renamedFrom` — not a bare rename', () => {
    // A group's retired ids are an alias map too (`renamedFrom`); a bare rename
    // to `keywords` would parse clean and resolve nothing for that author.
    const r = GroupNavItemSchema.safeParse({ ...BASE, type: 'group', aliases: ['group_people_org'] });
    expect(r.success).toBe(false);
    const issues = messagesOf(r);
    expect(issues).toContain('`keywords`');
    expect(issues).toContain('`renamedFrom`');
    expect(issues).not.toContain('→ `keywords`');
    // Both destinations really parse on a group.
    expect(GroupNavItemSchema.safeParse({ ...BASE, type: 'group', keywords: ['People'] }).success).toBe(true);
    expect(GroupNavItemSchema.safeParse({ ...BASE, type: 'group', renamedFrom: ['group_people_org'] }).success).toBe(true);
  });

  it('describes itself as read by the palette, with no planned marker (#39055)', () => {
    const shape = (ObjectNavItemSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    expect(shape.keywords.description).not.toMatch(/PLANNED/);
    expect(shape.keywords.description).toContain('command palette');
    // Customer-facing prose carries no issue id (check:doc-authoring).
    expect(shape.keywords.description).not.toMatch(/#\d+/);
  });
});

describe('translation bundle nav node `keywords` (#39052)', () => {
  const bundleEntry = (node: Record<string, unknown>) => ({
    apps: { setup: { navigation: { nav_position_members: node } } },
  });

  it('the file bundle door accepts this locale\'s aliases beside the label', () => {
    const r = TranslationDataSchema.safeParse(bundleEntry({ label: '岗位成员', keywords: ['岗位持有人'] }));
    expect(r.success, messagesOf(r)).toBe(true);
    // Read through the inferred type, so the key is pinned on `TranslationData` too.
    expect(r.data?.apps?.setup?.navigation?.nav_position_members?.keywords).toEqual(['岗位持有人']);
  });

  it('the registered `translation` item door accepts it too (one shared shape)', () => {
    const r = TranslationItemSchema.safeParse({
      name: 'zh_cn_setup', locale: 'zh-CN',
      ...bundleEntry({ label: '业务单元', keywords: ['部门', '组织架构', '事业部'] }),
    });
    expect(r.success, messagesOf(r)).toBe(true);
  });

  it('a node may carry only `keywords`, keeping its source label (#39146)', () => {
    const r = TranslationDataSchema.safeParse(bundleEntry({ keywords: ['岗位持有人'] }));
    expect(r.success, messagesOf(r)).toBe(true);
  });

  it('CONTROL — a node with neither `label` nor `keywords` is refused (#39146)', () => {
    const r = TranslationDataSchema.safeParse(bundleEntry({}));
    expect(r.success).toBe(false);
  });

  it('CONTROL — an unknown key is still refused on the node', () => {
    const r = TranslationDataSchema.safeParse(bundleEntry({ label: '岗位成员', hint: '旧名' }));
    expect(r.success).toBe(false);
    expect(messagesOf(r)).toContain('hint');
  });

  it('judges every keyword exactly as the nav item does (one rule at both doors)', () => {
    for (const keywords of [...REFUSED_KEYWORDS, ...ACCEPTED_KEYWORDS]) {
      const item = ObjectNavItemSchema.safeParse({ ...BASE, type: 'object', objectName: 'sys_position', keywords }).success;
      const node = TranslationDataSchema.safeParse(bundleEntry({ label: '岗位成员', keywords })).success;
      expect(node, JSON.stringify(keywords)).toBe(item);
    }
  });

  it.each(['aliases', 'synonyms'])('`%s` on the node is pointed at `keywords`', (written) => {
    const r = TranslationDataSchema.safeParse(bundleEntry({ label: '岗位成员', [written]: ['岗位持有人'] }));
    expect(r.success).toBe(false);
    expect(messagesOf(r)).toContain('→ `keywords`');
  });
});

describe('the liveness ledger names the reader (#39052, #39055)', () => {
  const ledger = JSON.parse(
    readFileSync(fileURLToPath(new URL('../../liveness/app.json', import.meta.url)), 'utf8'),
  ) as { props: { navigation: { children: Record<string, { status: string; evidence?: string; authorWarn?: boolean }> } } };
  const row = ledger.props.navigation.children.keywords;

  it('grades `navigation.children.keywords` live, citing translateApp and the palette as its readers', () => {
    expect(row.status).toBe('live');
    expect(row.evidence).toContain('i18n-resolver.ts#translateApp');
    expect(row.evidence).toContain('CommandPalette.tsx');
  });

  it('keeps authorWarn off: writing an alias is never warned', () => {
    expect(row.authorWarn).toBeUndefined();
  });
});

describe('#39168 — every entry kind that carries `keywords` is read, and the describe and ledger say so', () => {
  /** The eight kinds that spread the nav base, the `group` aside: each is a palette entry. */
  const READ_KINDS = ['object', 'dashboard', 'page', 'report', 'component', 'url', 'doc', 'action'];
  const ledger = JSON.parse(
    readFileSync(fileURLToPath(new URL('../../liveness/app.json', import.meta.url)), 'utf8'),
  ) as { props: { navigation: { children: Record<string, { status: string; evidence: string; note: string }> } } };
  const row = ledger.props.navigation.children.keywords;
  const describeText = (ObjectNavItemSchema as unknown as { shape: { keywords: { description?: string } } }).shape.keywords
    .description ?? '';

  it('the pinned kinds are exactly the branches that carry the key, `group` aside', () => {
    expect(BRANCHES.map(([name]) => name).filter((name) => name !== 'group').sort()).toEqual([...READ_KINDS].sort());
  });

  it.each(READ_KINDS)('the describe names `%s` as read', (kind) => {
    expect(describeText).toMatch(new RegExp(`\\b${kind}\\b`));
  });

  it('the describe no longer says an action or doc entry is unread', () => {
    expect(describeText).toContain('the eight leaf kinds');
    expect(describeText).not.toMatch(/nothing reads/i);
  });

  it.each(READ_KINDS)('the ledger row names `%s` among the kinds the palette matches', (kind) => {
    expect(row.evidence).toContain(`\`${kind}\``);
  });

  it('the ledger row cites the action group and no longer records an unread kind', () => {
    expect(row.status).toBe('live');
    expect(row.evidence).toContain('PaletteNavActions.tsx#PaletteNavActionGroup');
    expect(row.evidence).toContain('useNavDocTargetCheck');
    expect(row.note).not.toMatch(/NOTHING READS IT/);
  });
});

describe('the contribution `group` example names a new Setup group id (ruling D1)', () => {
  it('describes `group` with `group_integrations_dev`, not the retired `group_integrations`', () => {
    const shape = (NavigationContributionSchema as unknown as { shape: Record<string, { description?: string }> }).shape;
    expect(shape.group.description).toContain('"group_integrations_dev"');
    expect(shape.group.description).not.toMatch(/"group_integrations"/);
  });
});
