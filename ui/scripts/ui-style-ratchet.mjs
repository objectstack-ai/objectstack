#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ui-style-ratchet -- new hand-written type sizes, raw status colours and page
 * `h1`s are refused in `ui/` source; the ones already there are counted per
 * file and may only go down.
 *
 *   node scripts/ui-style-ratchet.mjs            # compare the tree to the baseline (exit 1 on any difference)
 *   node scripts/ui-style-ratchet.mjs --shrink   # lower the baseline to what the tree holds now; never raises
 *   node scripts/ui-style-ratchet.mjs --print    # the tree's counts, in the baseline's shape, to stdout
 *
 * The gate is `scripts/__tests__/ui-style-ratchet.test.ts`, which runs in the
 * `unit` project of `vitest.config.mts` and so in CI's Test UI job. This file is
 * the scanner and the CLI; the baseline is `scripts/ui-style-baseline.json`.
 *
 * ## What it refuses, and what to write instead
 *
 * The design system of the platform UI-spec topic: a type scale of
 * 30 / 24 / 16 / 14 / 12 / 11 / 10 px (`text-3xl`, `text-2xl`, `text-base`,
 * `text-sm`, `text-xs`, and the two named steps `text-2xs` and `text-3xs`), five
 * status tones drawn from theme tokens, and one `h1` per page drawn by the page
 * frame (root ADR-0167 D3 and D6). Four rules, each a NEW occurrence over the
 * file's baseline:
 *
 * - `pixel-font-size` -- `text-[Npx]`. Write the step of the scale it means;
 *   the failure names it.
 * - `off-scale-font-size` -- `text-lg`, `text-xl`, `text-4xl` and larger, with
 *   or without a breakpoint or state prefix (ADR-0167 D6). `text-xs`,
 *   `text-sm`, `text-base`, `text-2xl` and `text-3xl` are on the scale.
 * - `raw-status-colour` -- a palette class in a status hue: red / rose
 *   (danger), green / emerald (success), amber / yellow / orange (warning).
 *   Write the tone's token: `bg-danger-subtle text-danger-subtle-foreground`
 *   for a pale badge or callout, `bg-destructive` / `text-destructive` for the
 *   solid fill or a bare word, and the same for `success` and `warning`.
 * - `hand-written-h1` -- an `<h1` tag. The page frame draws the page's one `h1`
 *   (the page renderer from the page's `label`, or app-shell's `PageHeader`);
 *   a heading inside a page starts at `<h2`.
 *
 * Blue and sky are NOT refused. They carry status (the `info` tone) in some
 * places and are the tree's general accent in many more -- selection, links,
 * focus, field-type and chart colours -- so a rule on the hue cannot tell the
 * two apart. A new info badge writes `bg-info-subtle text-info-subtle-foreground`
 * by review, not by this gate. Purple, indigo, teal and the greys are not status
 * hues at all.
 *
 * The seven status hues are read the other way round: as status by default,
 * because that is what they mean in nearly every place the tree uses them
 * (callouts, badges, "expiring soon", error text). A use where the hue is a
 * CATEGORY instead -- one colour of a palette an author picks per option, or a
 * named accent that stands beside the tone of the same colour (`orange` next to
 * `warning`) -- is not a status and has no token to move to. That case, and an
 * `h1` that is not a page title, is the next section.
 *
 * ## The reviewed exemption: `EXEMPT`, below
 *
 * Two of the rules have a reading the regex cannot see:
 *
 * - `raw-status-colour` on a CATEGORICAL colour: a palette an author picks
 *   from (a select option's colour), or a variant that is its own colour name
 *   beside the status tones. Exempted per file AND per hue, so the same file's
 *   status uses (its `warning` amber, its `danger` rose) are still counted.
 * - `hand-written-h1` on an `h1` that is not this page's title: a standalone
 *   HTML document the code writes out (an export, an email body), or a
 *   renderer that maps markdown `#` onto its own element.
 *
 * Such a site is an entry in `EXEMPT`: one exact file, one rule, the hues for
 * the colour rule, and the reason in words. It is reviewed in the change that
 * adds it, like a baseline entry, and the failure text names this path. ⛔ No
 * directory, glob or package entry, no entry for the two type-size rules (a
 * size has no categorical reading), and no entry for a status use: a status
 * colour writes its token. An entry that no longer matches anything is red
 * (stale), so the list cannot outlive the code it excuses.
 *
 * ## What it reads
 *
 * Every `.ts` / `.tsx` file under `ui/`, minus `node_modules` and build output
 * (`SKIP_DIRS`), declaration files, and tests (`__tests__/`, `*.test.*`,
 * `*.spec.*`): a test that pins a class the code still draws is not where a new
 * page gets its style. Comments are blanked first through `js-comment-mask.mjs`,
 * so prose that names a class is not a use of it; strings stay, because class
 * names live in strings.
 *
 * Page METADATA (an SDUI page's `responsiveStyles`, its class strings) is not
 * this gate's; it is checked on draft save, by a rule of its own.
 *
 * ## The baseline
 *
 * `scripts/ui-style-baseline.json`: rule -> file (relative to `ui/`) -> count,
 * measured on the commit that introduced it. The test is red in BOTH
 * directions:
 *
 * - a file holds MORE of a rule than its entry (or has no entry): a new
 *   occurrence. Write the replacement the failure names, or, for the two
 *   readings above only, add an `EXEMPT` entry with its reason. ⛔ Never raise
 *   a baseline entry.
 * - a file holds FEWER than its entry: the baseline is stale. Run
 *   `node scripts/ui-style-ratchet.mjs --shrink` and commit the file. A ratchet
 *   that kept the old number would let the next change put one back unseen.
 *
 * `--shrink` only lowers entries and deletes ones that reach zero; it never adds
 * a file or raises a number, so it cannot widen the ratchet. A renamed or moved
 * file is a new key: its count shows as new, and the old key as stale. Move the
 * entry by hand in that one case, in the same change, with the counts unchanged.
 *
 * ⛔ Node builtins and sibling scripts only: no dependency, nothing built.
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { isEntrypoint } from './invoked-as.mjs';
import { maskComments } from './js-comment-mask.mjs';
import { uiRoot } from './ui-root.mjs';

export const BASELINE_REL = 'scripts/ui-style-baseline.json';

/** Directories never read: dependencies, build and tool output. */
export const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'out',
  'coverage',
  'storybook-static',
  '.next',
  '.turbo',
  '.vite',
  '.git',
  '__tests__',
]);

/** The type scale, px -> class (ADR-0167; tokens in both theme sheets). */
export const TYPE_SCALE = [
  { px: 10, cls: 'text-3xs', note: 'dense framework UI only' },
  { px: 11, cls: 'text-2xs' },
  { px: 12, cls: 'text-xs' },
  { px: 14, cls: 'text-sm' },
  { px: 16, cls: 'text-base' },
  { px: 24, cls: 'text-2xl' },
  { px: 30, cls: 'text-3xl' },
];

const SCALE_TEXT = TYPE_SCALE.map((s) => `${s.px} ${s.cls}`).join(', ');

/** The class (or two) for a hand-written pixel size. */
export function scaleStepFor(px) {
  const exact = TYPE_SCALE.find((s) => s.px === px);
  if (exact) return `write \`${exact.cls}\` (${px}px is a step of the scale${exact.note ? `; ${exact.note}` : ''})`;
  let below = null;
  let above = null;
  for (const s of TYPE_SCALE) {
    if (s.px < px) below = s;
    if (s.px > px && !above) above = s;
  }
  const options = [below, above].filter(Boolean).map((s) => `\`${s.cls}\` (${s.px}px)`);
  return `${px}px is off the scale: write ${options.join(' or ')}`;
}

/** Status hue -> tone, and the tone's token names. */
export const STATUS_HUES = {
  red: 'danger',
  rose: 'danger',
  green: 'success',
  emerald: 'success',
  amber: 'warning',
  yellow: 'warning',
  orange: 'warning',
};

/** The tone's solid-fill colour name (`danger` keeps shadcn's `destructive`). */
const FILL = { danger: 'destructive', success: 'success', warning: 'warning' };

/** The token class for one raw status class. */
export function statusTokenFor(utility, hue, shade) {
  const tone = STATUS_HUES[hue];
  const fill = FILL[tone];
  const pale = shade <= 200;
  if (utility === 'bg') {
    return pale
      ? `write \`bg-${tone}-subtle\` (with \`text-${tone}-subtle-foreground\` on it)`
      : `write \`bg-${fill}\` (with \`text-${fill}-foreground\` on it), or \`bg-${tone}-subtle\` for a pale badge`;
  }
  if (utility === 'text') {
    return `write \`text-${tone}-subtle-foreground\` on a \`bg-${tone}-subtle\` background, or \`text-${fill}\` on the page`;
  }
  return `write \`${utility}-${fill}\` (an opacity such as \`${utility}-${fill}/30\` for a soft edge)`;
}

const COLOUR_UTILITIES =
  'bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|outline|fill|stroke|from|via|to|divide|decoration|shadow|accent|caret|placeholder';

/**
 * The rules. Each regex is global and run over the comment-masked source; a
 * match is one occurrence. The look-behind keeps a class from matching inside a
 * longer identifier (`my-text-lg`); a variant prefix (`md:`, `dark:`, `!`) sits
 * before it and is allowed.
 */
export const RULES = [
  {
    id: 'pixel-font-size',
    title: 'hand-written pixel font size `text-[Npx]`',
    regex: /(?<![\w-])text-\[(\d+(?:\.\d+)?)px\]/g,
    advise: (m) => scaleStepFor(Number(m[1])),
  },
  {
    id: 'off-scale-font-size',
    title: 'default size class off the type scale (`text-lg`, `text-xl`, `text-4xl` and larger)',
    regex: /(?<![\w-])text-(lg|xl|[4-9]xl)(?![\w-])/g,
    advise: (m) =>
      m[1] === 'lg' || m[1] === 'xl'
        ? `\`text-${m[1]}\` is off the scale (${SCALE_TEXT}): write \`text-base\` or \`text-2xl\`; a page title is drawn by the page frame`
        : `\`text-${m[1]}\` is off the scale (${SCALE_TEXT}): write \`text-3xl\`, the largest step`,
  },
  {
    id: 'raw-status-colour',
    title: 'raw palette class in a status hue (red, rose, green, emerald, amber, yellow, orange)',
    regex: new RegExp(
      `(?<![\\w-])(${COLOUR_UTILITIES})-(${Object.keys(STATUS_HUES).join('|')})-(\\d{2,3})(?:/\\d+)?(?![\\w-])`,
      'g',
    ),
    advise: (m) => statusTokenFor(m[1], m[2], Number(m[3])),
    hueOf: (m) => m[2],
  },
  {
    id: 'hand-written-h1',
    title: 'hand-written `<h1`',
    regex: /<h1(?=[\s>/])/g,
    advise: () =>
      "the page frame draws the page's one `h1` (the page renderer from the page's `label`, or app-shell's `PageHeader`, ADR-0167 D3); a heading inside a page starts at `<h2`",
  },
];

/** The two rules an `EXEMPT` entry may name (header: "The reviewed exemption"). */
export const EXEMPTABLE_RULES = new Set(['raw-status-colour', 'hand-written-h1']);

/**
 * The reviewed exemptions: a site whose class or tag the regex matches but
 * whose meaning is not the rule's (header). Each entry is one exact file under
 * `ui/`, one rule, for `raw-status-colour` the hues it covers, and the reason.
 * An exempted occurrence is not counted against the baseline; an entry that
 * matches nothing is stale and red. A new entry is reviewed with the change
 * that adds it.
 *
 * @type {ReadonlyArray<{ file: string, rule: string, hues?: string[], reason: string }>}
 */
export const EXEMPT = [
  // Categorical colours: the hue is a category, not a status tone.
  {
    file: 'packages/plugin-dashboard/src/colorVariants.ts',
    rule: 'raw-status-colour',
    hues: ['orange'],
    reason:
      "`orange` is a metric variant of its own beside `warning` (amber); the file's success/warning/danger variants stay status and stay counted",
  },
  {
    file: 'packages/fields/src/OptionBadge.tsx',
    rule: 'raw-status-colour',
    hues: ['orange'],
    reason:
      "`orange`, a colour an author declares on a select option, one of the categorical families beside indigo, purple and pink; the five status families (gray, blue, green, yellow, red) draw their tone pair",
  },
  // h1 tags that are not the page's title.
  {
    file: 'packages/plugin-report/src/ReportExportEngine.ts',
    rule: 'hand-written-h1',
    reason: 'the title of a standalone HTML document the report export writes out, not a page of the app',
  },
  {
    file: 'apps/console/src/preview-samples.ts',
    rule: 'hand-written-h1',
    reason: "a sample email template's `bodyHtml` string, a document of its own",
  },
  {
    file: 'packages/plugin-chatbot/src/elements/message.tsx',
    rule: 'hand-written-h1',
    reason: "the markdown renderer's element for a `#` heading inside a chat answer",
  },
];

/**
 * Problems in an exemption list: a malformed entry, or a duplicate. Empty when
 * every entry is one exact `.ts`/`.tsx` file, an exemptable rule, hues (for the
 * colour rule only) that are status hues, and a reason of at least a few words.
 */
export function checkExemptions(list = EXEMPT) {
  const problems = [];
  const seen = new Set();
  for (const e of list) {
    const at = `${e.file} -- ${e.rule}`;
    if (typeof e.file !== 'string' || !/\.(ts|tsx)$/.test(e.file) || /[*?{}[\]]/.test(e.file) || e.file.startsWith('/')) {
      problems.push(`${at}: one exact .ts/.tsx file relative to ui/, no glob or directory`);
    }
    if (!EXEMPTABLE_RULES.has(e.rule)) problems.push(`${at}: only ${[...EXEMPTABLE_RULES].join(' and ')} take an exemption`);
    if (e.rule === 'raw-status-colour') {
      if (!Array.isArray(e.hues) || e.hues.length === 0) problems.push(`${at}: name the hues the entry covers`);
      else for (const h of e.hues) if (!(h in STATUS_HUES)) problems.push(`${at}: ${h} is not a status hue`);
    } else if (e.hues !== undefined) {
      problems.push(`${at}: hues belong to raw-status-colour only`);
    }
    if (typeof e.reason !== 'string' || e.reason.trim().split(/\s+/).length < 5) problems.push(`${at}: the reason, in words`);
    if (seen.has(at)) problems.push(`${at}: listed twice`);
    seen.add(at);
  }
  return problems;
}

/** The entry of `list` that excuses `hit` in `rel`, or undefined. */
export function exemptionFor(rel, hit, list = EXEMPT) {
  return list.find(
    (e) => e.file === rel && e.rule === hit.rule && (e.rule !== 'raw-status-colour' || (e.hues ?? []).includes(hit.hue)),
  );
}

/** Is `rel` (posix, relative to `ui/`) a file this gate reads? */
export function isScannedFile(rel) {
  if (!/\.(ts|tsx)$/.test(rel)) return false;
  if (rel.endsWith('.d.ts')) return false;
  if (/\.(test|spec)\.tsx?$/.test(rel)) return false;
  return !rel.split('/').some((seg) => SKIP_DIRS.has(seg));
}

/** Every scanned file under `root`, posix-relative and sorted. */
export function listSourceFiles(root = uiRoot()) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
      } else if (entry.isFile()) {
        const rel = path.relative(root, path.join(dir, entry.name)).split(path.sep).join('/');
        if (isScannedFile(rel)) out.push(rel);
      }
    }
  };
  walk(root);
  return out.sort();
}

/**
 * Every occurrence in one source text, comments blanked first.
 *
 * @returns {{ rule: string, line: number, text: string, advice: string, hue?: string }[]}
 */
export function scanText(source) {
  const masked = maskComments(source);
  const lineStarts = [0];
  for (let i = 0; i < masked.length; i++) if (masked[i] === '\n') lineStarts.push(i + 1);
  const lineOf = (index) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= index) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const hits = [];
  for (const rule of RULES) {
    for (const m of masked.matchAll(rule.regex)) {
      const hit = { rule: rule.id, line: lineOf(m.index), text: m[0], advice: rule.advise(m) };
      if (rule.hueOf) hit.hue = rule.hueOf(m);
      hits.push(hit);
    }
  }
  return hits;
}

/**
 * Count per rule per file over the whole tree. An occurrence an `EXEMPT` entry
 * excuses is not counted (nor listed in `hits`); `exemptUse` is how many each
 * entry excused, by its index in `exempt`, so an entry at zero reads as stale.
 */
export function measure(root = uiRoot(), exempt = EXEMPT) {
  const files = listSourceFiles(root);
  /** @type {Record<string, Record<string, number>>} */
  const counts = Object.fromEntries(RULES.map((r) => [r.id, {}]));
  /** @type {Record<string, ReturnType<typeof scanText>>} */
  const hits = {};
  const exemptUse = exempt.map(() => 0);
  for (const rel of files) {
    const found = scanText(readFileSync(path.join(root, rel), 'utf8')).filter((h) => {
      const e = exemptionFor(rel, h, exempt);
      if (!e) return true;
      exemptUse[exempt.indexOf(e)] += 1;
      return false;
    });
    if (found.length === 0) continue;
    hits[rel] = found;
    for (const h of found) counts[h.rule][rel] = (counts[h.rule][rel] ?? 0) + 1;
  }
  return { files: files.length, counts, hits, exemptUse };
}

/** The `EXEMPT` entries that excused nothing in the tree: stale, to be deleted. */
export function staleExemptions(exemptUse, exempt = EXEMPT) {
  return exempt.filter((_, i) => exemptUse[i] === 0);
}

export function readBaseline(root = uiRoot()) {
  return JSON.parse(readFileSync(path.join(root, BASELINE_REL), 'utf8'));
}

/**
 * Tree counts against the baseline.
 *
 * @returns {{ grown: { rule: string, file: string, allowed: number, found: number }[],
 *             stale: { rule: string, file: string, allowed: number, found: number }[] }}
 */
export function compare(counts, baseline) {
  const grown = [];
  const stale = [];
  for (const rule of RULES) {
    const have = counts[rule.id] ?? {};
    const allowed = baseline.rules?.[rule.id] ?? {};
    for (const [file, found] of Object.entries(have)) {
      const cap = allowed[file] ?? 0;
      if (found > cap) grown.push({ rule: rule.id, file, allowed: cap, found });
    }
    for (const [file, cap] of Object.entries(allowed)) {
      const found = have[file] ?? 0;
      if (found < cap) stale.push({ rule: rule.id, file, allowed: cap, found });
    }
  }
  const order = (a, b) => a.rule.localeCompare(b.rule) || a.file.localeCompare(b.file);
  return { grown: grown.sort(order), stale: stale.sort(order) };
}

/** The baseline lowered to `counts`, entries at zero deleted. Never raises, never adds. */
export function shrink(baseline, counts) {
  const rules = {};
  for (const rule of RULES) {
    const allowed = baseline.rules?.[rule.id] ?? {};
    const have = counts[rule.id] ?? {};
    const kept = {};
    for (const file of Object.keys(allowed).sort()) {
      const next = Math.min(allowed[file], have[file] ?? 0);
      if (next > 0) kept[file] = next;
    }
    rules[rule.id] = kept;
  }
  return { ...baseline, rules };
}

/** The failure text for one comparison: every new occurrence's file, line and replacement. */
export function formatReport({ grown, stale }, hits, staleExempt = []) {
  const lines = [];
  if (grown.length) {
    lines.push(
      `ui-style-ratchet: ${grown.length} file/rule pair(s) hold MORE than their baseline. ` +
        'New hand-written type sizes, raw status colours and page h1s are refused; write the replacement named on each line. ' +
        `Never raise ${BASELINE_REL}.`,
    );
    if (grown.some((g) => EXEMPTABLE_RULES.has(g.rule))) {
      lines.push(
        '  Not a status and not a page title? A CATEGORICAL colour (a palette an author picks from, or a variant that is ' +
          'its own colour beside the status tones) or an h1 that is not the page title (a standalone HTML document, an ' +
          'email body, a markdown renderer) has no replacement: add an entry to EXEMPT in scripts/ui-style-ratchet.mjs -- ' +
          'one exact file, the rule, the hues for a colour, and the reason -- reviewed with this change. A status use is ' +
          'never exempt: it writes its token.',
      );
    }
    for (const g of grown) {
      const rule = RULES.find((r) => r.id === g.rule);
      lines.push(`\n  ${g.file} -- ${rule?.title}: ${g.found} found, ${g.allowed} allowed`);
      for (const h of (hits[g.file] ?? []).filter((x) => x.rule === g.rule)) {
        lines.push(`    ${g.file}:${h.line}  ${h.text}  -> ${h.advice}`);
      }
    }
  }
  if (stale.length) {
    lines.push(
      `\nui-style-ratchet: ${stale.length} baseline entr${stale.length === 1 ? 'y is' : 'ies are'} stale -- the file holds fewer ` +
        'than its entry, so the baseline must come down with it. Run `node scripts/ui-style-ratchet.mjs --shrink` ' +
        `(from \`ui/\`) and commit ${BASELINE_REL}.`,
    );
    for (const s of stale) lines.push(`  ${s.file} -- ${s.rule}: ${s.found} found, ${s.allowed} in the baseline`);
  }
  if (staleExempt.length) {
    lines.push(
      `\nui-style-ratchet: ${staleExempt.length} EXEMPT entr${staleExempt.length === 1 ? 'y excuses' : 'ies excuse'} nothing ` +
        'in the tree any more (the file moved, or its occurrences went). Delete the entry from scripts/ui-style-ratchet.mjs, ' +
        'or move it to the renamed file in the same change.',
    );
    for (const e of staleExempt) lines.push(`  ${e.file} -- ${e.rule}${e.hues ? ` (${e.hues.join(', ')})` : ''}`);
  }
  return lines.join('\n');
}

function main(argv) {
  const root = uiRoot();
  const problems = checkExemptions();
  if (problems.length) {
    console.error(`ui-style-ratchet: the EXEMPT list is malformed:\n  ${problems.join('\n  ')}`);
    return 1;
  }
  const { counts, hits, files, exemptUse } = measure(root);
  const staleExempt = staleExemptions(exemptUse);
  if (argv.includes('--print')) {
    process.stdout.write(`${JSON.stringify({ rules: counts }, null, 2)}\n`);
    return 0;
  }
  const baseline = readBaseline(root);
  if (argv.includes('--shrink')) {
    const next = shrink(baseline, counts);
    writeFileSync(path.join(root, BASELINE_REL), `${JSON.stringify(next, null, 2)}\n`);
    const { grown } = compare(counts, next);
    console.log(`ui-style-ratchet: baseline lowered to the tree (${files} files read).`);
    if (grown.length) {
      console.error(formatReport({ grown, stale: [] }, hits));
      console.error('\n--shrink never raises an entry: the occurrences above are still refused.');
      return 1;
    }
    return 0;
  }
  const result = compare(counts, baseline);
  if (result.grown.length || result.stale.length || staleExempt.length) {
    console.error(formatReport(result, hits, staleExempt));
    return 1;
  }
  console.log(`ui-style-ratchet: ${files} files read, every count at or under its baseline and none below it.`);
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
