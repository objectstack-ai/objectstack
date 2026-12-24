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
//     keptAt    `{ "<bundle set>#<path>": { "en", "locales", "reason" } }`
//               The same decision for ONE leaf, where the word is right there
//               and wrong elsewhere: `email` is the claim name an administrator
//               types into one placeholder and an untranslated label anywhere
//               else; `Position` is French for a place, not for a job.
//     unmoved   verdict 4's waivers, below.
//
//   scripts/i18n-english-copy-baseline.json
//     The copies that stood when the verdict landed: debt, not decisions. It
//     only SHRINKS. `--update` drops what has been translated and never adds a
//     row, and a row the merge base's baseline does not hold is not counted, so
//     a row typed in by hand silences nothing. A new copy is translated or
//     decided. That includes a leaf whose key moved or was renamed: the row does
//     not follow it. Translating a leaf never turns the gate red: a row that no
//     longer matches is reported and passes.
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
// It says a TRANSLATION is still right, so it does not cover a leaf that still
// holds the old English: that one reads like no source any more, and verdict 3
// would lose sight of it.

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from './git-env.mjs';

export const DECISIONS_PATH = 'scripts/i18n-english-copy-decisions.json';
export const COPY_BASELINE_PATH = 'scripts/i18n-english-copy-baseline.json';

const DEFAULT_LOCALE = 'en';

/**
 * Does this source carry a word a translator would touch?
 *
 * Code spans, placeholders, addresses and dotted or underscored identifiers are
 * taken out first; what must remain is a run of two lowercase letters. `API`,
 * `HMAC-SHA256` and `iOS` have none.
 */
export function carriesProse(text) {
  const rest = text
    .replace(/`[^`]*`/g, ' ')
    .replace(/\$?\{\{?[^{}]*\}?\}/g, ' ')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ')
    .replace(/\b[\w-]+(?:[._:][\w-]+)+\b/g, ' ');
  return /[a-z]{2,}/.test(rest);
}

const own = (table, key) => (table && Object.hasOwn(table, key) ? table[key] : undefined);
const names = (row, locale) => row !== undefined && (row.locales === 'all' || row.locales.includes(locale));

/** Is this English text recorded as right in `locale`, for the word or for the leaf `id`? */
export function isKept({ kept, keptAt }, id, text, locale) {
  const at = own(keptAt, id);
  return names(own(kept, text), locale) || (at?.en === text && names(at, locale));
}

/**
 * The undecided English copies of one bundle set: `{ path: [locales] }`.
 * `byLocale` is `{ [locale]: Map<path, value> }`, `en` included.
 */
export function findEnglishCopies(byLocale, decisions, setId) {
  const source = byLocale[DEFAULT_LOCALE];
  const out = {};
  if (!source) return out;
  const locales = Object.keys(byLocale).filter((l) => l !== DEFAULT_LOCALE).sort();
  for (const [path, text] of source) {
    if (!carriesProse(text)) continue;
    const copies = locales.filter((l) => byLocale[l].get(path) === text && !isKept(decisions, `${setId}#${path}`, text, l));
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

/**
 * The rows of `baselined` that `other` holds too. Against the copies in the tree
 * that is what `--update` writes; against the baseline at the merge base it is
 * the rows that count, because no change may add one.
 */
export function shrinkBaseline(other, baselined) {
  const next = {};
  for (const [path, locales] of Object.entries(baselined)) {
    const held = locales.filter((l) => (other[path] ?? []).includes(l));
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
export function findSourceMovedAlone(before, after, decisions, setId) {
  const was = before[DEFAULT_LOCALE];
  const now = after[DEFAULT_LOCALE];
  const findings = [];
  if (!was || !now) return findings;
  for (const [path, text] of now) {
    const old = was.get(path);
    if (old === undefined || old === text) continue;
    if (!carriesProse(old) && !carriesProse(text)) continue;
    const id = `${setId}#${path}`;
    const waived = own(decisions.unmoved, id)?.en === text;
    const locales = Object.keys(after)
      .filter((l) => l !== DEFAULT_LOCALE && before[l])
      .filter((l) => {
        const value = after[l].get(path);
        const held = before[l].get(path);
        if (value === undefined || held === undefined) return false;
        if (value === text) return !waived && carriesProse(text) && !isKept(decisions, id, text, l);
        if (value !== held) return false;
        return !waived || (value === old && carriesProse(old) && !isKept(decisions, id, old, l));
      })
      .sort();
    if (locales.length) findings.push({ path, old, text, locales });
  }
  return findings;
}

/** Every malformed row of the decision ledger, in words. */
export function decisionProblems(decisions, knownLocales) {
  const problems = [];
  const rows = [
    ...Object.entries(decisions.kept ?? {}).map(([text, row]) => [`kept ${JSON.stringify(text)}`, row]),
    ...Object.entries(decisions.keptAt ?? {}).map(([id, row]) => [`keptAt ${id}`, row]),
  ];
  for (const [id, row] of Object.entries(decisions.keptAt ?? {})) {
    if (typeof row?.en !== 'string') problems.push(`keptAt ${id}: does not name the English text`);
  }
  for (const [at, row] of rows) {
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

// Local reads of the repository `root` names, so a hook's `GIT_DIR` must not redirect them.
const git = (root, args) =>
  execFileSync('git', args, { cwd: root, env: gitFreeEnv(), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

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
  const decisions = {
    kept: { Status: { locales: ['de'], reason: 'German' }, Android: { locales: 'all', reason: 'a product name' } },
    keptAt: { 's#claim.placeholder': { en: 'email', locales: 'all', reason: 'the claim name' } },
  };

  for (const text of ['Checkpoint ID', 'Inbox zero', 'email', 'Tokens per {{unit}}', 'Import/Export']) {
    expect(`prose is judged: ${text}`, carriesProse(text));
  }
  for (const text of ['API', 'JWKS URI', 'iOS', '{{count}}', '`org:`', 'https://example.com/a', 'sys_user.email', 'SHA-256']) {
    expect(`a name, code or placeholder is not: ${text}`, !carriesProse(text));
  }

  const found = findEnglishCopies(
    {
      en: M({ a: 'Audit Checkpoint', b: 'Status', c: 'API', d: 'Android', e: 'email', 'claim.placeholder': 'email' }),
      de: M({ a: 'Audit Checkpoint', b: 'Status', c: 'API', d: 'Android', e: 'email', 'claim.placeholder': 'email' }),
      'zh-CN': M({ a: '审计检查点', b: 'Status', c: 'API', d: 'Android', e: '邮箱', 'claim.placeholder': 'email' }),
    },
    decisions,
    's',
  );
  expect('a new object left in English is reported, in the locale that has it', found.a?.join() === 'de');
  expect('a recorded word passes in the locales its row names', !(found.b ?? []).includes('de'));
  expect('…and is still reported in a locale the row does not name', found.b?.join() === 'zh-CN');
  expect('a name kept in every language passes everywhere', found.d === undefined);
  expect('a text kept at one leaf passes there', found['claim.placeholder'] === undefined);
  expect('…and is still reported at every other leaf', found.e?.join() === 'de');
  expect('…and stops passing when its English text changes', !isKept(decisions, 's#claim.placeholder', 'mail', 'de'));
  expect('a word on Object.prototype is not a decision', !isKept(decisions, 's#constructor', 'constructor', 'de'));

  const debt = { a: ['de', 'fr'], z: ['de'] };
  const { added, gone } = compareCopies({ a: ['de', 'ko'], n: ['de'] }, debt);
  expect('a copy in a baselined leaf but a new locale is new', added.some((r) => r.path === 'a' && r.locales.join() === 'ko'));
  expect('a copy in a new leaf is new', added.some((r) => r.path === 'n'));
  expect('a translated leaf is an improvement, not a finding', gone.some((r) => r.path === 'z') && !added.some((r) => r.path === 'z'));
  const next = shrinkBaseline({ a: ['de', 'ko'], n: ['de'] }, debt);
  expect('--update drops what is translated', next.z === undefined && next.a.join() === 'de');
  expect('--update never records a new copy', next.n === undefined);
  const typed = { ...debt, n: ['de'] };
  const counted = shrinkBaseline(debt, typed);
  expect('a baseline row typed in by hand does not count: the copy stays new', compareCopies({ n: ['de'] }, counted).added.length === 1);
  expect('…and the rows the merge base holds still count', JSON.stringify(counted) === JSON.stringify(debt));

  const table = { 'x/objects.generated.ts': { 'a.b': ['de', 'fr'], c: ['ko'] } };
  expect('the baseline is written as JSON that reads back the same', JSON.stringify(JSON.parse(renderCopyBaseline(table))) === JSON.stringify(table));

  const known = new Set(['de']);
  expect('a decision without a reason is refused', decisionProblems({ kept: { X: { locales: 'all', reason: ' ' } } }, known).length === 1);
  expect('a decision naming an unknown locale is refused', decisionProblems({ kept: { X: { locales: ['dee'], reason: 'r' } } }, known).length === 1);
  expect('a one-leaf decision without its English text is refused', decisionProblems({ keptAt: { 'a#b': { locales: 'all', reason: 'r' } } }, known).length === 1);
  expect('a one-leaf decision without a reason is refused', decisionProblems({ keptAt: { 'a#b': { en: 'x', locales: ['de'] } } }, known).length === 1);
  expect('a well-formed ledger passes', decisionProblems({ kept: { X: { locales: ['de'], reason: 'r' } }, unmoved: { 'a#b': { en: 'x', reason: 'r' } } }, known).length === 0);
}

/** Verdict 4's cases, run by `check-i18n-stale-fill.mjs --self-test`. */
export function sourceMovedAloneCases(expect) {
  const M = (o) => new Map(Object.entries(o));
  const set = (en, de, zh) => ({ en: M({ p: en }), de: M({ p: de }), 'zh-CN': M({ p: zh }) });
  const judge = (before, after, ledger = {}) =>
    findSourceMovedAlone(before, after, ledger, 's');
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
  expect(
    'a waiver does not cover a copy of the old English',
    judge(set('Duplicate to customize', 'Duplicate to customize', '复制后自定义'), set('Duplicate, to customize', 'Duplicate to customize', '复制后自定义'), {
      unmoved: { 's#p': { en: 'Duplicate, to customize', reason: 'a comma' } },
    })[0]?.locales.join() === 'de',
  );
  expect('a leaf new in this change is not a moved source', judge({ en: M({}), de: M({}), 'zh-CN': M({}) }, old).length === 0);
  const { de: _gone, ...withoutDe } = old;
  expect('a locale new in this change is not judged', judge(withoutDe, set('X is new', 'Zum Anpassen duplizieren', '新')).length === 0);
}

/**
 * What verdict 4 and the baseline are measured against, in throwaway
 * repositories: a branch, `main` itself and a clone too shallow to answer.
 */
export function baseCommitCases(expect) {
  const dir = mkdtempSync(join(tmpdir(), 'i18n-english-copies-'));
  try {
    const repo = join(dir, 'repo');
    const commit = (text) => {
      writeFileSync(join(repo, 'en.ts'), text);
      git(repo, ['add', 'en.ts']);
      git(repo, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', text]);
      return git(repo, ['rev-parse', 'HEAD']).trim();
    };
    git(dir, ['init', '-q', '-b', 'main', repo]);
    const fork = commit('one');
    git(repo, ['checkout', '-q', '-b', 'change']);
    commit('two');
    git(repo, ['checkout', '-q', 'main']);
    const tip = commit('three');
    const shallow = join(dir, 'shallow');
    git(dir, ['clone', '-q', '--depth=1', '--branch=change', `file://${repo}`, shallow]);

    expect('on main, the base is HEAD and nothing is in the diff', resolveBase(repo, {}).base === tip);
    git(repo, ['checkout', '-q', 'change']);
    expect('on a branch, the base is the fork point and not the tip of main', resolveBase(repo, {}).base === fork);
    expect('a file the change edits is in the diff', changedSince(repo, fork, ['en.ts']).has('en.ts'));
    expect('its old text is read from the base', textAt(repo, fork, 'en.ts') === 'one');
    expect('a file the base does not have reads as absent', textAt(repo, fork, 'gone.ts') === null);
    const none = resolveBase(shallow, { GITHUB_BASE_REF: 'main' });
    expect('a clone too shallow for a merge base has no base, and names what it tried', none.base === null && none.tried.includes('origin/main'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
