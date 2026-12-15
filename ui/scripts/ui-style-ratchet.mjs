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
 *   occurrence. Write the replacement the failure names. ⛔ Never raise an entry.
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
  },
  {
    id: 'hand-written-h1',
    title: 'hand-written `<h1`',
    regex: /<h1(?=[\s>/])/g,
    advise: () =>
      "the page frame draws the page's one `h1` (the page renderer from the page's `label`, or app-shell's `PageHeader`, ADR-0167 D3); a heading inside a page starts at `<h2`",
  },
];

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
 * @returns {{ rule: string, line: number, text: string, advice: string }[]}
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
      hits.push({ rule: rule.id, line: lineOf(m.index), text: m[0], advice: rule.advise(m) });
    }
  }
  return hits;
}

/** Count per rule per file over the whole tree. */
export function measure(root = uiRoot()) {
  const files = listSourceFiles(root);
  /** @type {Record<string, Record<string, number>>} */
  const counts = Object.fromEntries(RULES.map((r) => [r.id, {}]));
  /** @type {Record<string, ReturnType<typeof scanText>>} */
  const hits = {};
  for (const rel of files) {
    const found = scanText(readFileSync(path.join(root, rel), 'utf8'));
    if (found.length === 0) continue;
    hits[rel] = found;
    for (const h of found) counts[h.rule][rel] = (counts[h.rule][rel] ?? 0) + 1;
  }
  return { files: files.length, counts, hits };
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
export function formatReport({ grown, stale }, hits) {
  const lines = [];
  if (grown.length) {
    lines.push(
      `ui-style-ratchet: ${grown.length} file/rule pair(s) hold MORE than their baseline. ` +
        'New hand-written type sizes, raw status colours and page h1s are refused; write the replacement named on each line. ' +
        `Never raise ${BASELINE_REL}.`,
    );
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
  return lines.join('\n');
}

function main(argv) {
  const root = uiRoot();
  const { counts, hits, files } = measure(root);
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
  if (result.grown.length || result.stale.length) {
    console.error(formatReport(result, hits));
    return 1;
  }
  console.log(`ui-style-ratchet: ${files} files read, every count at or under its baseline and none below it.`);
  return 0;
}

if (isEntrypoint(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
