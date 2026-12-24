// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// i18n-english-copies — verdicts 3 and 4 of `pnpm check:i18n-stale-fill`
// (#44833). `check-i18n-stale-fill.mjs` owns the population, the run and the
// self-test; this module owns the two rules and their ledgers.
//
//   3. ENGLISH COPY        a translated leaf that reads exactly like its `en`
//                          source, and nobody recorded that it should.
//   4. SOURCE MOVED ALONE  this change edits an `en` leaf, and a translation of
//                          it still says what it said before.
//
// ## The hole
//
// `os i18n extract --fill=default` writes the English text into every missing
// translation, and `check:i18n-coverage` counts a value that is PRESENT. So a
// new object ships in English in ten languages with every i18n gate green:
// three audit objects did, 87 leaves each. And when an English sentence
// changes, a real translation of the old one stays, is still present, still in
// the native script, and is wrong. The console packs have a check for that
// (`ui/scripts/check-i18n-en-drift.mjs`); the platform bundles had none.
//
// ## Verdict 3: what is judged
//
// Only text a person reads as a sentence or a word. `carriesProse` leaves out a
// source whose letters are all initialisms, codes, placeholders or addresses
// (`API`, `JWKS URI`, `{{count}}`), because those are the same in every
// language. What is left and equals its source is one of two things that are
// byte-identical: an extractor fill, or the right word (`Status` is German).
// Only a person can tell, so the second kind is RECORDED, once per word:
//
//   scripts/i18n-english-copy-decisions.json
//     kept      `{ "<English text>": { "locales": "all" | [..], "reason": ".." } }`
//               One decision covers the word in every bundle, so the next field
//               labelled `Status` costs nobody anything.
//     unmoved   verdict 4's waivers, below.
//
//   scripts/i18n-english-copy-baseline.json
//     The copies that stood when the verdict landed: debt, not decisions. It
//     only SHRINKS. `--update` drops what has been translated and never adds a
//     row, so a new copy is translated or decided. Translating a leaf never
//     turns the gate red: a row that no longer matches is reported and passes.
//
// ## Verdict 4: what is judged
//
// An EVENT, not a state: whether a Japanese sentence still means what the
// English one means now is a question for a translator, and the one moment it
// can be asked is the change that edits the English. For every `en` leaf whose
// text differs between the merge base and the tree, each locale's leaf must
// differ too, and must not be a fresh copy of the new English. An edit that
// leaves the translations right (a typo in the English) takes a waiver:
//
//     unmoved   `{ "<bundle set>#<path>": { "en": "<the NEW text>", "reason": ".." } }`
//
// It names the new text, so it covers that one edit and expires with the next.

import { execFileSync } from 'node:child_process';

export const DECISIONS_PATH = 'scripts/i18n-english-copy-decisions.json';
export const COPY_BASELINE_PATH = 'scripts/i18n-english-copy-baseline.json';

const DEFAULT_LOCALE = 'en';

/**
 * Does this source carry a word a translator would touch?
 *
 * Code spans, placeholders, addresses and dotted, slashed or underscored
 * identifiers are taken out first; what must remain is a run of two lowercase
 * letters. `API`, `HMAC-SHA256` and `iOS` have none.
 */
export function carriesProse(text) {
  const rest = text
    .replace(/`[^`]*`/g, ' ')
    .replace(/\$?\{\{?[^{}]*\}?\}/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ')
    .replace(/\b[\w-]+(?:[._/:][\w-]+)+\b/g, ' ');
  return /[a-z]{2,}/.test(rest);
}

/** Is `locale` covered by the decision recorded for this English text? */
export function isKept(kept, text, locale) {
  const row = Object.hasOwn(kept, text) ? kept[text] : undefined;
  return row !== undefined && (row.locales === 'all' || row.locales.includes(locale));
}

/**
 * The undecided English copies of one bundle set: `{ path: [locales] }`.
 * `byLocale` is `{ [locale]: Map<path, value> }`, `en` included.
 */
export function findEnglishCopies(byLocale, kept) {
  const source = byLocale[DEFAULT_LOCALE];
  const out = {};
  if (!source) return out;
  const locales = Object.keys(byLocale).filter((l) => l !== DEFAULT_LOCALE).sort();
  for (const [path, text] of source) {
    if (!carriesProse(text)) continue;
    const copies = locales.filter((l) => byLocale[l].get(path) === text && !isKept(kept, text, l));
    if (copies.length) out[path] = copies;
  }
  return out;
}

/** `{ added, gone }` between two `{ path: [locales] }` tables. */
export function compareCopies(found, baselined) {
  const minus = (a, b) =>
    Object.entries(a).flatMap(([path, locales]) => {
      const rest = locales.filter((l) => !(b[path] ?? []).includes(l));
      return rest.length ? [{ path, locales: rest }] : [];
    });
  return { added: minus(found, baselined), gone: minus(baselined, found) };
}

/** The baseline rows that still hold. This is all `--update` ever writes. */
export function shrinkBaseline(found, baselined) {
  const next = {};
  for (const [path, locales] of Object.entries(baselined)) {
    const held = locales.filter((l) => (found[path] ?? []).includes(l));
    if (held.length) next[path] = held;
  }
  return next;
}

/** The baseline as committed: one leaf per line, so two changes rarely meet on one. */
export function renderCopyBaseline(sets) {
  const blocks = Object.entries(sets).map(([id, rows]) => {
    const lines = Object.entries(rows).map(([path, locales]) => `  ${JSON.stringify(path)}: ${JSON.stringify(locales)}`);
    return ` ${JSON.stringify(id)}: {\n${lines.join(',\n')}\n }`;
  });
  return blocks.length ? `{\n${blocks.join(',\n')}\n}\n` : '{}\n';
}

/**
 * Verdict 4 over one bundle set. `before` and `after` are `byLocale` tables. A
 * path or a locale missing on either side is a key-set change, which
 * `check:i18n` owns.
 */
export function findSourceMovedAlone(before, after, { kept, unmoved, setId }) {
  const was = before[DEFAULT_LOCALE];
  const now = after[DEFAULT_LOCALE];
  const findings = [];
  if (!was || !now) return findings;
  for (const [path, text] of now) {
    const old = was.get(path);
    if (old === undefined || old === text) continue;
    if (!carriesProse(old) && !carriesProse(text)) continue;
    if (unmoved[`${setId}#${path}`]?.en === text) continue;
    const locales = Object.keys(after)
      .filter((l) => l !== DEFAULT_LOCALE && before[l])
      .filter((l) => {
        const value = after[l].get(path);
        const held = before[l].get(path);
        if (value === undefined || held === undefined) return false;
        if (value === text) return carriesProse(text) && !isKept(kept, text, l);
        return value === held;
      })
      .sort();
    if (locales.length) findings.push({ path, old, text, locales });
  }
  return findings;
}

/** Every malformed row of the decision ledger, in words. */
export function decisionProblems(decisions, knownLocales) {
  const problems = [];
  for (const [text, row] of Object.entries(decisions.kept ?? {})) {
    const at = `kept ${JSON.stringify(text)}`;
    if (!row?.reason?.trim()) problems.push(`${at}: no reason`);
    if (row?.locales === 'all') continue;
    if (!Array.isArray(row?.locales) || row.locales.length === 0) problems.push(`${at}: locales is neither "all" nor a list`);
    else for (const l of row.locales) if (!knownLocales.has(l)) problems.push(`${at}: no bundle has a locale ${JSON.stringify(l)}`);
  }
  for (const [id, row] of Object.entries(decisions.unmoved ?? {})) {
    if (!row?.reason?.trim()) problems.push(`unmoved ${id}: no reason`);
    if (typeof row?.en !== 'string') problems.push(`unmoved ${id}: does not name the new English text`);
  }
  return problems;
}

// ── git ─────────────────────────────────────────────────────────────────────

const git = (root, args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

const gitQuiet = (root, args) => {
  try {
    return git(root, args);
  } catch {
    return null;
  }
};

/**
 * The commit this change is measured against: the merge base with the pull
 * request's base branch, else with `origin/main`, else with `main`. On `main`
 * itself that is HEAD, so nothing is in the diff. In a merge group it may reach
 * back over the entries ahead in the queue; they are in the tree with their
 * translations, so they add no finding.
 */
export function resolveBase(root, env = process.env) {
  const refs = [env.GITHUB_BASE_REF && `origin/${env.GITHUB_BASE_REF}`, 'origin/main', 'main'].filter(Boolean);
  for (const ref of refs) {
    const base = gitQuiet(root, ['merge-base', 'HEAD', ref])?.trim();
    if (base) return { base, ref };
  }
  return { base: null, tried: refs };
}

/** Which of these repo-relative files differ between `base` and the working tree. */
export function changedSince(root, base, files) {
  if (files.length === 0) return new Set();
  return new Set(git(root, ['diff', '--name-only', '--no-renames', base, '--', ...files]).split('\n').filter(Boolean));
}

/** A file's text at `base`, or `null` when the commit has no such file. */
export function textAt(root, base, file) {
  if (!git(root, ['ls-tree', base, '--', file]).trim()) return null;
  return git(root, ['show', `${base}:${file}`]);
}

// ── self-test ───────────────────────────────────────────────────────────────

/** Verdict 3's cases, run by `check-i18n-stale-fill.mjs --self-test`. */
export function englishCopyCases(expect) {
  const M = (o) => new Map(Object.entries(o));
  const kept = { Status: { locales: ['de'], reason: 'German' }, Android: { locales: 'all', reason: 'a product name' } };

  for (const text of ['Checkpoint ID', 'Inbox zero', 'email', 'Tokens per {{unit}}']) {
    expect(`prose is judged: ${text}`, carriesProse(text));
  }
  for (const text of ['API', 'JWKS URI', 'iOS', '{{count}}', '`org:`', 'https://example.com/a', 'sys_user.email', 'SHA-256']) {
    expect(`a name, code or placeholder is not: ${text}`, !carriesProse(text));
  }

  const found = findEnglishCopies(
    {
      en: M({ a: 'Audit Checkpoint', b: 'Status', c: 'API', d: 'Android' }),
      de: M({ a: 'Audit Checkpoint', b: 'Status', c: 'API', d: 'Android' }),
      'zh-CN': M({ a: '审计检查点', b: 'Status', c: 'API', d: 'Android' }),
    },
    kept,
  );
  expect('a new object left in English is reported, in the locale that has it', found.a?.join() === 'de');
  expect('a recorded word passes in the locales its row names', !(found.b ?? []).includes('de'));
  expect('…and is still reported in a locale the row does not name', found.b?.join() === 'zh-CN');
  expect('a name kept in every language passes everywhere', found.d === undefined);
  expect('a word on Object.prototype is not a decision', !isKept(kept, 'constructor', 'de'));

  const debt = { a: ['de', 'fr'], z: ['de'] };
  const { added, gone } = compareCopies({ a: ['de', 'ko'], n: ['de'] }, debt);
  expect('a copy in a baselined leaf but a new locale is new', added.some((r) => r.path === 'a' && r.locales.join() === 'ko'));
  expect('a copy in a new leaf is new', added.some((r) => r.path === 'n'));
  expect('a translated leaf is an improvement, not a finding', gone.some((r) => r.path === 'z') && !added.some((r) => r.path === 'z'));
  const next = shrinkBaseline({ a: ['de', 'ko'], n: ['de'] }, debt);
  expect('--update drops what is translated', next.z === undefined && next.a.join() === 'de');
  expect('--update never records a new copy', next.n === undefined);

  const table = { 'x/objects.generated.ts': { 'a.b': ['de', 'fr'], c: ['ko'] } };
  expect('the baseline is written as JSON that reads back the same', JSON.stringify(JSON.parse(renderCopyBaseline(table))) === JSON.stringify(table));

  const known = new Set(['de']);
  expect('a decision without a reason is refused', decisionProblems({ kept: { X: { locales: 'all', reason: ' ' } } }, known).length === 1);
  expect('a decision naming an unknown locale is refused', decisionProblems({ kept: { X: { locales: ['dee'], reason: 'r' } } }, known).length === 1);
  expect('a well-formed ledger passes', decisionProblems({ kept: { X: { locales: ['de'], reason: 'r' } }, unmoved: { 'a#b': { en: 'x', reason: 'r' } } }, known).length === 0);
}

/** Verdict 4's cases, run by `check-i18n-stale-fill.mjs --self-test`. */
export function sourceMovedAloneCases(expect) {
  const M = (o) => new Map(Object.entries(o));
  const set = (en, de, zh) => ({ en: M({ p: en }), de: M({ p: de }), 'zh-CN': M({ p: zh }) });
  const judge = (before, after, ledger = {}) =>
    findSourceMovedAlone(before, after, { kept: ledger.kept ?? {}, unmoved: ledger.unmoved ?? {}, setId: 's' });
  const old = set('Duplicate to customize', 'Zum Anpassen duplizieren', '复制后自定义');

  expect(
    'the English changed and one translation did not: that locale is reported',
    judge(old, set('This view is read-only', 'Diese Ansicht ist schreibgeschützt', '复制后自定义'))[0]?.locales.join() === 'zh-CN',
  );
  expect('every translation followed: nothing is reported', judge(old, set('This view is read-only', 'Schreibgeschützt', '此视图只读')).length === 0);
  expect('the English did not change: a translation edit alone is fine', judge(old, set('Duplicate to customize', 'Duplizieren', '复制')).length === 0);
  expect(
    'a translation replaced by a copy of the new English did not follow',
    judge(old, set('This view is read-only', 'This view is read-only', '此视图只读'))[0]?.locales.join() === 'de',
  );
  expect(
    'a waiver that names the new text covers the edit',
    judge(old, set('Duplicate, to customize', 'Zum Anpassen duplizieren', '复制后自定义'), {
      unmoved: { 's#p': { en: 'Duplicate, to customize', reason: 'a comma' } },
    }).length === 0,
  );
  expect(
    'a waiver for an earlier text does not cover this one',
    judge(old, set('Duplicate it to customize', 'Zum Anpassen duplizieren', '复制后自定义'), {
      unmoved: { 's#p': { en: 'Duplicate, to customize', reason: 'a comma' } },
    }).length === 1,
  );
  expect('a leaf new in this change is not a moved source', judge({ en: M({}), de: M({}), 'zh-CN': M({}) }, old).length === 0);
  const { de: _gone, ...withoutDe } = old;
  expect('a locale new in this change is not judged', judge(withoutDe, set('X is new', 'Zum Anpassen duplizieren', '新')).length === 0);
}
