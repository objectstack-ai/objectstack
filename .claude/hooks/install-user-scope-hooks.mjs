#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * install-user-scope-hooks -- projects this checkout's `.claude/settings.json` hook roster
 * into a settings file a session that never reads this repository's settings still reads,
 * with every `$CLAUDE_PROJECT_DIR` resolved to this checkout's absolute path.
 *
 *   node .claude/hooks/install-user-scope-hooks.mjs                     # ~/.claude/settings.json
 *   node .claude/hooks/install-user-scope-hooks.mjs --settings <path>   # another settings file (or --settings=<path>)
 *   node .claude/hooks/install-user-scope-hooks.mjs --checkout <dir>    # another primary checkout (or --checkout=<dir>)
 *   node .claude/hooks/install-user-scope-hooks.mjs --dry-run           # say what would change
 *   node .claude/hooks/install-user-scope-hooks.mjs --self-test         # verify the installer
 *
 * ## Why this exists
 *
 * Claude Code reads hooks from the USER scope (`~/.claude/settings.json`) and from the
 * PROJECT scope of the directory the session starts in (`<root>/.claude/settings.json` and
 * `settings.local.json`), and from nowhere below it. Measured with Claude Code 2.1.337, a
 * session started in the PARENT of a checkout ran the SessionStart hooks of the user file,
 * the parent's `settings.json` and the parent's `settings.local.json`, and NOT the nested
 * checkout's; started in the checkout, it ran the user file and the checkout's, and not the
 * parent's (no walk up). A multi-repo cloud project thread starts in the parent of its
 * checkouts, so none of the guards this checkout's settings register runs there -- the
 * worktree-first guards included -- while AGENTS.md states that a hook enforces them. Even
 * where such a file IS read, the repository's own commands cannot work there unchanged:
 * `"$CLAUDE_PROJECT_DIR/.claude/hooks/X"` names `<parent>/.claude/hooks/X`, which does not
 * exist, and the resulting exit 127 is a non-blocking hook error, not a refusal.
 *
 * Hooks are captured when a session STARTS: the file this writes reaches sessions that start
 * after the write, never the one that runs it. So the repo-side half is this script and the
 * environment-side half is one line in the cloud environment's setup script, run before the
 * session launches (beside `scripts/pm/install-settings-deny-roster.mjs`, which writes the
 * permission half of the same user file):
 *
 *   node /home/user/objectstack/.claude/hooks/install-user-scope-hooks.mjs
 *
 * The default target is the user scope because it is the one scope every session shape
 * reads -- a CLI session in any directory, and the cloud project thread, whose reading of
 * the user file `install-settings-deny-roster.mjs` records as measured. `--settings` names the
 * session root's project file instead (`<root>/.claude/settings.json`), which only a
 * session started exactly there reads.
 *
 * ## One roster, never a second copy
 *
 * This file names no hook. The roster is whatever this checkout's `.claude/settings.json`
 * registers, read at run time, so a hook added there reaches the user scope at the next run
 * with no edit here. Every registered command must spell its path through
 * `$CLAUDE_PROJECT_DIR/.claude/` (else REFUSED): that prefix, resolved, is how a later run
 * recognises the entries it owns.
 *
 * ## What a run does
 *
 * - Ownership: a hook command in the target containing `<checkout>/.claude/` is this
 *   installer's. Every run removes all of them and appends the fresh projection, so a hook
 *   dropped from the roster leaves the target too, and a second run writes nothing.
 * - Every other key, event, matcher group and hook in the target is kept, in place.
 * - In a session started IN this checkout both copies run (the repository's and this one);
 *   the guards are pure verdicts on the same input, so the second answer is the first.
 * - Refused before anything is written: a linked worktree as the checkout (it is removed when
 *   its task lands, and every projected hook would then fail), a checkout path that cannot sit
 *   inside a double-quoted shell word, a registered command or script that does not resolve.
 * - The write is atomic (temporary file + rename), and the file is re-read afterwards: the
 *   exit code judges what is on disk, never the write's success. It judges event by event:
 *   under each event the owned commands must be the projected ones in the projected order;
 *   the order of the events themselves is not judged, because a foreign event the target
 *   already holds keeps its place ahead of a projected event the roster lists first.
 *
 * ## What installing it reaches: every primary checkout, not only this one
 *
 * At the user scope the projected hooks run in EVERY session on the host, whatever repository
 * it works in. The two worktree-first guards (`guard-main-checkout.sh` for Edit/Write,
 * `guard-main-checkout-bash.sh` for Bash) judge the repository of the file being written, not
 * this checkout: so once installed they refuse (exit 2) a write into ANY primary checkout on
 * the host -- a sibling repository beside this one included, even one whose own instructions
 * state no worktree-first rule -- while a path in no git checkout (a mounted project-files
 * folder, a scratch directory) stays allowed. A session that must write in such a checkout
 * works in a worktree of it, or sets `OS_ALLOW_MAIN_EDITS=1` for that one deliberate edit.
 * Whether to run this in an environment that holds other repositories is the environment
 * owner's decision; this file only makes the reach visible.
 *
 * ## Exit contract
 *
 *   0  the target holds exactly the projected roster, event by event (written now, or already).
 *   1  FINDING -- after the write the target does not hold exactly the projection; the line
 *      names the events whose owned commands differ.
 *   2  REFUSED -- the checkout or its roster cannot be projected, or an argument is not one
 *      this script reads (`parseArgv`). Nothing was written.
 *   3  PREREQUISITE NOT MET -- the target exists but cannot be read, parsed, or carries a
 *      `hooks` of a shape this script will not rewrite; or a path flag has no value.
 *      Nothing was written.
 *
 * Needs node and git; the self-test also runs the projected guards, so it needs bash.
 * Self-test (no network, no build): .claude/hooks/install-user-scope-hooks.selftest.sh
 */

import { spawnSync } from 'node:child_process';
import {
  accessSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from '../../scripts/invoked-as.mjs';

const NAME = 'install-user-scope-hooks';

export const EXIT_OK = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_REFUSED = 2;
export const EXIT_PREREQUISITE_NOT_MET = 3;

/** The checkout this file lives in: `.claude/hooks/` → two levels up. */
export const OWN_CHECKOUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PROJECT_DIR_TOKEN = /\$(?:\{CLAUDE_PROJECT_DIR\}|CLAUDE_PROJECT_DIR(?![A-Za-z0-9_]))/g;
// Characters that end or expand inside a double-quoted shell word, plus line breaks.
const UNSAFE_PATH_CHARS = /["`$\\\n\r]/;

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

/** The marker a projected command carries, and the test for one this installer owns. */
export const ownedPrefix = (checkout) => `${checkout}/.claude/`;
export const isOwned = (command, checkout) => typeof command === 'string' && command.includes(ownedPrefix(checkout));

/** The user-scope settings file every Claude Code session reads. */
export function defaultSettingsPath(home = homedir()) {
  return join(home, '.claude', 'settings.json');
}

/**
 * The flags `parseArgv` reads: a path flag maps to its result key; a boolean flag (`--dry-run`,
 * `--self-test`) takes no value. `PATH_FLAGS` is read only through its OWN keys: a plain object
 * inherits `Object.prototype`, so an indexed lookup would answer a bare `constructor`,
 * `toString` or `__proto__` with an inherited member and read it as a path flag.
 */
const PATH_FLAGS = Object.freeze({ '--settings': 'settingsPath', '--checkout': 'checkout' });
const BOOLEAN_FLAGS = Object.freeze(['--dry-run', '--self-test']);

/**
 * Pure apart from `process.cwd()`, which a relative path argument is relative to.
 *
 * A path flag is read in both spellings, `--settings PATH` and `--settings=PATH`. Any other
 * argument -- an unknown flag, a stray positional, a path flag given twice -- is refused with
 * `code: EXIT_REFUSED` before anything is written: a flag this parser skipped would leave the
 * run aimed at the user-scope default, the file the caller most likely meant to spare. A path
 * flag with no value is refused with `code: EXIT_PREREQUISITE_NOT_MET`, never defaulted.
 */
export function parseArgv(argv, home = homedir()) {
  const out = { ok: true, settingsPath: defaultSettingsPath(home), checkout: OWN_CHECKOUT, dryRun: false };
  const seen = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (BOOLEAN_FLAGS.includes(arg)) {
      if (arg === '--dry-run') out.dryRun = true;
      continue;
    }
    const eq = arg.indexOf('=');
    const flag = arg.startsWith('--') && eq !== -1 ? arg.slice(0, eq) : arg;
    const key = Object.hasOwn(PATH_FLAGS, flag) ? PATH_FLAGS[flag] : undefined;
    if (key === undefined) {
      return { ok: false, code: EXIT_REFUSED, reason: `unknown argument \`${arg}\` (known: ${[...Object.keys(PATH_FLAGS), ...BOOLEAN_FLAGS].join(', ')})` };
    }
    if (seen.has(flag)) return { ok: false, code: EXIT_REFUSED, reason: `\`${flag}\` is given more than once` };
    seen.add(flag);
    let value;
    if (flag === arg) {
      value = argv[i + 1];
      i++;
    } else {
      value = arg.slice(eq + 1);
    }
    if (value === undefined || value === '' || value.startsWith('--')) {
      return { ok: false, code: EXIT_PREREQUISITE_NOT_MET, reason: `\`${flag}\` needs a path argument` };
    }
    out[key] = resolve(process.cwd(), value);
  }
  return out;
}

/**
 * Is `checkout` a linked worktree? Returns the primary checkout's path when it is, `null`
 * when it is a primary checkout or not a git work tree at all (nothing to judge).
 */
export function linkedWorktreePrimary(checkout) {
  const r = spawnSync('git', ['-C', checkout, 'rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'], {
    encoding: 'utf8',
  });
  if (r.status !== 0) return null;
  const [gitDir, commonDir] = r.stdout.trim().split('\n');
  if (!gitDir || !commonDir || gitDir === commonDir) return null;
  return dirname(commonDir);
}

/**
 * The repository roster with `$CLAUDE_PROJECT_DIR` resolved to `checkout`. Pure.
 * Returns `{ ok: true, hooks, commands, paths }` or `{ ok: false, reason }`.
 */
export function projectHooks(repoSettings, checkout) {
  if (!isAbsolute(checkout)) return { ok: false, reason: `the checkout path ${checkout} is not absolute` };
  if (UNSAFE_PATH_CHARS.test(checkout)) {
    return { ok: false, reason: `the checkout path ${JSON.stringify(checkout)} holds a character that cannot sit inside a double-quoted shell word` };
  }
  if (!isPlainObject(repoSettings) || !isPlainObject(repoSettings.hooks) || Object.keys(repoSettings.hooks).length === 0) {
    return { ok: false, reason: 'the repository settings register no `hooks` object, so there is no roster to project' };
  }
  const hooks = {};
  const commands = [];
  const paths = new Set();
  const prefix = ownedPrefix(checkout);
  for (const [event, groups] of Object.entries(repoSettings.hooks)) {
    if (!Array.isArray(groups)) return { ok: false, reason: `hooks.${event} is not an array` };
    hooks[event] = [];
    for (const group of groups) {
      if (!isPlainObject(group) || !Array.isArray(group.hooks)) return { ok: false, reason: `a hooks.${event} group carries no \`hooks\` array` };
      const projected = { ...group, hooks: [] };
      for (const hook of group.hooks) {
        if (!isPlainObject(hook) || hook.type !== 'command' || typeof hook.command !== 'string') {
          return { ok: false, reason: `a hooks.${event} entry is not a command hook; this installer projects command hooks only` };
        }
        const command = hook.command.replace(PROJECT_DIR_TOKEN, checkout);
        if (!command.includes(prefix)) {
          return {
            ok: false,
            reason: `the hooks.${event} command ${JSON.stringify(hook.command)} does not spell its path through $CLAUDE_PROJECT_DIR/.claude/, so a later run could not recognise it as owned`,
          };
        }
        for (const match of command.matchAll(new RegExp(`${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"'\\s;|&]*`, 'g'))) {
          paths.add(match[0]);
        }
        projected.hooks.push({ ...hook, command });
        commands.push(command);
      }
      hooks[event].push(projected);
    }
  }
  return { ok: true, hooks, commands, paths: [...paths] };
}

/**
 * The target document with every owned hook removed and the projection appended. Pure; the
 * input is never mutated. Returns `{ ok: true, doc, removed }` or `{ ok: false, reason }`.
 */
export function mergeHooks(current, projection, checkout) {
  if (current === null) return { ok: true, doc: { hooks: structuredClone(projection.hooks) }, removed: 0 };
  if (!isPlainObject(current)) return { ok: false, reason: 'the document is not a JSON object' };
  if (current.hooks !== undefined && !isPlainObject(current.hooks)) return { ok: false, reason: '`hooks` is not an object' };
  const hooks = {};
  let removed = 0;
  for (const [event, groups] of Object.entries(current.hooks ?? {})) {
    if (!Array.isArray(groups)) return { ok: false, reason: `hooks.${event} is not an array` };
    const kept = [];
    for (const group of groups) {
      if (!isPlainObject(group) || !Array.isArray(group.hooks)) return { ok: false, reason: `a hooks.${event} group carries no \`hooks\` array` };
      const survivors = group.hooks.filter((hook) => !(isPlainObject(hook) && isOwned(hook.command, checkout)));
      removed += group.hooks.length - survivors.length;
      // A group this installer emptied goes; a group that was empty already is not ours to drop.
      if (survivors.length > 0 || group.hooks.length === 0) kept.push({ ...group, hooks: survivors });
    }
    if (kept.length > 0 || groups.length === 0) hooks[event] = kept;
  }
  for (const [event, groups] of Object.entries(projection.hooks)) {
    hooks[event] = [...(hooks[event] ?? []), ...structuredClone(groups)];
  }
  return { ok: true, doc: { ...current, hooks }, removed };
}

/** Every owned command in a document, in document order. */
export function ownedCommands(doc, checkout) {
  const out = [];
  for (const groups of Object.values(isPlainObject(doc?.hooks) ? doc.hooks : {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const hook of Array.isArray(group?.hooks) ? group.hooks : []) {
        if (isPlainObject(hook) && isOwned(hook.command, checkout)) out.push(hook.command);
      }
    }
  }
  return out;
}

/**
 * The post-write check: the events whose owned commands in `doc` differ from those of
 * `projectedHooks`. Judged event by event, each event in its own group order; the order of
 * the events in the document is NOT judged, because a merge keeps a foreign event where it
 * already stood, ahead of a projected event the roster lists first. Pure; `[]` is a match.
 */
export function ownedRosterDiff(doc, projectedHooks, checkout) {
  const byEvent = (hooks) => {
    const out = new Map();
    for (const [event, groups] of Object.entries(isPlainObject(hooks) ? hooks : {})) {
      const commands = ownedCommands({ hooks: { [event]: groups } }, checkout);
      if (commands.length > 0) out.set(event, JSON.stringify(commands));
    }
    return out;
  };
  const actual = byEvent(doc?.hooks);
  const expected = byEvent(projectedHooks);
  return [...new Set([...expected.keys(), ...actual.keys()])].filter((event) => actual.get(event) !== expected.get(event)).sort();
}

/** The bytes written for a document: two-space JSON and a final newline. */
export function serialise(doc) {
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/** One run. Returns `{ code, lines }`; the caller prints. */
export function install({ settingsPath, checkout = OWN_CHECKOUT, dryRun = false }) {
  const lines = [];
  const refuse = (why) => {
    lines.push(`✗ ${NAME}: REFUSED — ${why}. Nothing was written.`);
    return { code: EXIT_REFUSED, lines };
  };
  const unmet = (why) => {
    lines.push(`${NAME}: PREREQUISITE NOT MET — ${settingsPath}: ${why}. Nothing was written.`);
    return { code: EXIT_PREREQUISITE_NOT_MET, lines };
  };

  const primary = linkedWorktreePrimary(checkout);
  if (primary !== null) {
    return refuse(`${checkout} is a linked worktree, removed when its task lands; run this from the primary checkout (${primary})`);
  }
  const repoSettingsPath = join(checkout, '.claude', 'settings.json');
  let repoSettings;
  try {
    repoSettings = JSON.parse(readFileSync(repoSettingsPath, 'utf8'));
  } catch (error) {
    return refuse(`the roster source ${repoSettingsPath} could not be read or parsed: ${error.message}`);
  }
  const projection = projectHooks(repoSettings, checkout);
  if (!projection.ok) return refuse(projection.reason);
  const unresolved = projection.paths.filter((path) => {
    try {
      accessSync(path, fsConstants.X_OK);
      return !statSync(path).isFile();
    } catch {
      return true;
    }
  });
  if (unresolved.length > 0) {
    return refuse(`registered hook script(s) missing or not executable: ${unresolved.join(', ')} — installing them would add a hook that errors on every call`);
  }

  let before = null;
  let current = null;
  if (existsSync(settingsPath)) {
    try {
      before = readFileSync(settingsPath, 'utf8');
      current = JSON.parse(before);
    } catch (error) {
      return unmet(`could not be read or parsed (${error.message}); overwriting a file this script cannot read would destroy what else it holds`);
    }
  }
  const merged = mergeHooks(current, projection, checkout);
  if (!merged.ok) return unmet(merged.reason);

  const bytes = serialise(merged.doc);
  const count = projection.commands.length;
  const events = Object.keys(projection.hooks).join(', ');
  if (bytes === before) {
    lines.push(`${NAME}: ${settingsPath} already holds the ${count} hook command(s) of ${repoSettingsPath}; nothing written.`);
  } else if (dryRun) {
    lines.push(
      `${NAME}: --dry-run — would ${current === null ? 'create' : 'update'} ${settingsPath}: ` +
        `remove ${merged.removed} owned hook command(s), add ${count} (${events}). Nothing was written.`,
    );
    return { code: EXIT_OK, lines };
  } else {
    mkdirSync(dirname(settingsPath), { recursive: true });
    const temporary = `${settingsPath}.${process.pid}.tmp`;
    writeFileSync(temporary, bytes, { mode: current === null ? 0o600 : statSync(settingsPath).mode & 0o777 });
    renameSync(temporary, settingsPath);
    lines.push(
      `${NAME}: ${current === null ? 'created' : 'updated'} ${settingsPath}: removed ${merged.removed} owned hook command(s), ` +
        `added ${count} (${events}). Sessions that START after this write run them; a running session does not.`,
    );
  }

  // Judge what is ON DISK, not what was meant to be written.
  let onDisk;
  try {
    onDisk = JSON.parse(readFileSync(settingsPath, 'utf8'));
  } catch (error) {
    lines.push(`✗ ${NAME}: ${settingsPath} could not be re-read after the write: ${error.message}.`);
    return { code: EXIT_FINDINGS, lines };
  }
  const differing = ownedRosterDiff(onDisk, projection.hooks, checkout);
  if (differing.length > 0) {
    lines.push(
      `✗ ${NAME}: ${settingsPath} holds ${ownedCommands(onDisk, checkout).length} owned hook command(s) that are not the ${count} projected; ` +
        `the owned commands differ under ${differing.join(', ')}.`,
    );
    return { code: EXIT_FINDINGS, lines };
  }
  lines.push(`✓ ${NAME}: ${settingsPath} holds exactly the ${count}-command hook roster of ${checkout}.`);
  return { code: EXIT_OK, lines };
}

// ── The self-test's own battery roster and floor ────────────────────────────
//
// Copied from the landed shape in `scripts/pm/install-settings-deny-roster.mjs`: every
// assertion is filed under the battery most recently opened, the opened set must equal the
// declared set with each battery at or above its count, the roster's own size is pinned, and
// the verdict sets a handshake flag the dispatch reads.
const SELF_TEST_BATTERIES = Object.freeze({
  'projectHooks — the roster, resolved to the checkout': 6,
  'projectHooks — refusals': 5,
  'mergeHooks — foreign keys and hooks survive, owned ones are replaced': 8,
  'mergeHooks — refusals leave the shape alone': 3,
  'ownedRosterDiff — the post-write check judges events, not their order': 4,
  'install — on a real filesystem': 13,
  'install — refusals write nothing': 7,
  'the shipped roster — resolves, and refuses through the projection': 7,
  'the entrypoint — argv names the file written, or nothing is': 5,
  'parseArgv': 9,
});

const SELF_TEST_BATTERY_FLOOR = 10;

/** Names a plain object inherits from `Object.prototype`; `parseArgv` must refuse each bare. */
const INHERITED_NAMES = Object.freeze(['constructor', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf', '__proto__']);

const UNATTRIBUTED_BATTERY = '(no battery open)';

let selfTestReachedVerdict = false;

function git(cwd, ...args) {
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${r.stderr}`);
  return r.stdout;
}

/** A fixture checkout: `.claude/settings.json` from `settings`, plus an executable per script name. */
function fixtureCheckout(dir, settings, scripts) {
  mkdirSync(join(dir, '.claude', 'hooks'), { recursive: true });
  writeFileSync(join(dir, '.claude', 'settings.json'), serialise(settings));
  for (const name of scripts) writeFileSync(join(dir, '.claude', 'hooks', name), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
}

function selfTest() {
  const batterySeen = new Map();
  let openBattery = null;
  const battery = (name) => {
    openBattery = name;
  };
  const cases = [];
  const assert = (name, actual, expected) => {
    const b = openBattery ?? UNATTRIBUTED_BATTERY;
    batterySeen.set(b, (batterySeen.get(b) ?? 0) + 1);
    cases.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), actual, expected });
  };

  const CO = '/srv/co';
  const roster = {
    permissions: { allow: ['Skill'] },
    hooks: {
      PreToolUse: [
        { matcher: 'Bash', hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/a.sh"' }] },
        { matcher: 'Edit', hooks: [{ type: 'command', command: '"${CLAUDE_PROJECT_DIR}/.claude/hooks/b.sh" --x', timeout: 5 }] },
      ],
      SessionStart: [{ hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/s.sh"' }] }],
    },
  };

  battery('projectHooks — the roster, resolved to the checkout');
  const p = projectHooks(roster, CO);
  assert('a well-formed roster projects', p.ok, true);
  assert('both spellings of the variable resolve to the checkout', p.commands, [
    `"${CO}/.claude/hooks/a.sh"`,
    `"${CO}/.claude/hooks/b.sh" --x`,
    `"${CO}/.claude/hooks/s.sh"`,
  ]);
  assert('matchers and extra hook fields are carried', [p.hooks.PreToolUse[1].matcher, p.hooks.PreToolUse[1].hooks[0].timeout], ['Edit', 5]);
  assert('the referenced script paths are listed', p.paths, [`${CO}/.claude/hooks/a.sh`, `${CO}/.claude/hooks/b.sh`, `${CO}/.claude/hooks/s.sh`]);
  assert('only hooks are projected, never permissions', Object.keys(p.hooks), ['PreToolUse', 'SessionStart']);
  assert('the roster document is not mutated', roster.hooks.PreToolUse[0].hooks[0].command, '"$CLAUDE_PROJECT_DIR/.claude/hooks/a.sh"');

  battery('projectHooks — refusals');
  assert('no hooks object is refused', projectHooks({ permissions: {} }, CO).ok, false);
  assert('a relative checkout is refused', projectHooks(roster, 'srv/co').ok, false);
  assert('a checkout path holding a double quote is refused', projectHooks(roster, '/srv/c"o').ok, false);
  const bare = { hooks: { Stop: [{ hooks: [{ type: 'command', command: '/usr/local/bin/x.sh' }] }] } };
  assert('a command not spelled through $CLAUDE_PROJECT_DIR/.claude/ is refused', projectHooks(bare, CO).ok, false);
  const lookalike = { hooks: { Stop: [{ hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIRX/.claude/hooks/a.sh"' }] }] } };
  assert('a longer variable name is not the project dir', projectHooks(lookalike, CO).ok, false);

  battery('mergeHooks — foreign keys and hooks survive, owned ones are replaced');
  assert('an absent file becomes the projection alone', mergeHooks(null, p, CO).doc, { hooks: p.hooks });
  const foreignStop = { matcher: '', hooks: [{ type: 'command', command: '~/.claude/stop-hook-git-check.sh' }] };
  const target = {
    $schema: 'x',
    permissions: { deny: ['mcp__github__issue_write'] },
    hooks: {
      Stop: [foreignStop],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/opt/mine.sh' }, { type: 'command', command: `"${CO}/.claude/hooks/old.sh"` }] }],
      Notification: [],
    },
  };
  const m = mergeHooks(target, p, CO);
  assert('every other top-level key is kept, in order', Object.keys(m.doc), ['$schema', 'permissions', 'hooks']);
  assert('a foreign event is kept untouched', m.doc.hooks.Stop, [foreignStop]);
  assert('an owned command is removed and counted', [m.removed, ownedCommands(m.doc, CO).includes(`"${CO}/.claude/hooks/old.sh"`)], [1, false]);
  assert('a foreign hook sharing a group with an owned one stays in its group', m.doc.hooks.PreToolUse[0].hooks, [{ type: 'command', command: '/opt/mine.sh' }]);
  assert('the projection is appended after the foreign groups', ownedCommands(m.doc, CO), p.commands);
  assert('an event that was already empty is not dropped', m.doc.hooks.Notification, []);
  assert('the input document is not mutated', target.hooks.PreToolUse[0].hooks.length, 2);

  battery('mergeHooks — refusals leave the shape alone');
  assert('a non-object document is refused', mergeHooks([1], p, CO).ok, false);
  assert('a non-object hooks is refused', mergeHooks({ hooks: 'all' }, p, CO).ok, false);
  assert('an event that is not an array is refused', mergeHooks({ hooks: { Stop: {} } }, p, CO).ok, false);

  battery('ownedRosterDiff — the post-write check judges events, not their order');
  const reordered = { hooks: { SessionStart: p.hooks.SessionStart, PreToolUse: p.hooks.PreToolUse } };
  assert('the projection under events in another order is a match', ownedRosterDiff(reordered, p.hooks, CO), []);
  const swapped = { hooks: { ...p.hooks, PreToolUse: [...p.hooks.PreToolUse].reverse() } };
  assert('the owned commands of one event in another order are a finding', ownedRosterDiff(swapped, p.hooks, CO), ['PreToolUse']);
  const short = { hooks: { PreToolUse: p.hooks.PreToolUse } };
  assert('a projected event missing from the document is a finding', ownedRosterDiff(short, p.hooks, CO), ['SessionStart']);
  const extra = { hooks: { ...p.hooks, Stop: [{ hooks: [{ type: 'command', command: `"${CO}/.claude/hooks/old.sh"` }] }] } };
  assert('an owned command under an event the projection lacks is a finding', ownedRosterDiff(extra, p.hooks, CO), ['Stop']);

  const scratch = mkdtempSync(join(tmpdir(), `${NAME}-`));
  try {
    battery('install — on a real filesystem');
    const co = join(scratch, 'co');
    fixtureCheckout(co, roster, ['a.sh', 'b.sh', 's.sh', 'gone.sh']);
    const fresh = join(scratch, 'home', '.claude', 'settings.json');
    const created = install({ settingsPath: fresh, checkout: co });
    assert('an absent file in an absent folder is created, exit 0', [created.code, existsSync(fresh)], [EXIT_OK, true]);
    assert('the created file holds the projection and nothing else', JSON.parse(readFileSync(fresh, 'utf8')), { hooks: projectHooks(roster, co).hooks });
    assert('a created file is private to its owner', statSync(fresh).mode & 0o777, 0o600);
    assert('no temporary file is left beside it', existsSync(`${fresh}.${process.pid}.tmp`), false);

    const before = readFileSync(fresh, 'utf8');
    const mtime = statSync(fresh).mtimeMs;
    const again = install({ settingsPath: fresh, checkout: co });
    assert('a second run exits 0 and leaves the bytes and the mtime', [again.code, readFileSync(fresh, 'utf8'), statSync(fresh).mtimeMs], [EXIT_OK, before, mtime]);

    // The roster drops a hook: the next run takes it out of the target too.
    const grown = structuredClone(roster);
    grown.hooks.Stop = [{ hooks: [{ type: 'command', command: '"$CLAUDE_PROJECT_DIR/.claude/hooks/gone.sh"' }] }];
    fixtureCheckout(co, grown, []);
    install({ settingsPath: fresh, checkout: co });
    assert('a hook added to the roster is installed', ownedCommands(JSON.parse(readFileSync(fresh, 'utf8')), co).includes(`"${co}/.claude/hooks/gone.sh"`), true);
    fixtureCheckout(co, roster, []);
    const shrunk = install({ settingsPath: fresh, checkout: co });
    const shrunkDoc = JSON.parse(readFileSync(fresh, 'utf8'));
    assert('a hook dropped from the roster leaves the target', [shrunk.code, ownedCommands(shrunkDoc, co).includes(`"${co}/.claude/hooks/gone.sh"`)], [EXIT_OK, false]);
    assert('an event the installer emptied is removed', Object.keys(shrunkDoc.hooks), ['PreToolUse', 'SessionStart']);

    const existing = join(scratch, 'existing.json');
    const theirs = { permissions: { deny: ['mcp__github__issue_write'] }, hooks: { Stop: [foreignStop] }, env: { A: '1' } };
    writeFileSync(existing, serialise(theirs), { mode: 0o644 });
    const updated = install({ settingsPath: existing, checkout: co });
    const updatedDoc = JSON.parse(readFileSync(existing, 'utf8'));
    assert('an existing file is updated, exit 0', updated.code, EXIT_OK);
    assert('the update keeps every other key and the foreign hook', [updatedDoc.permissions, updatedDoc.env, updatedDoc.hooks.Stop], [theirs.permissions, theirs.env, theirs.hooks.Stop]);
    assert('an updated file keeps its mode', statSync(existing).mode & 0o777, 0o644);

    // A foreign SessionStart group and no PreToolUse: the kept event comes first in the
    // document, so the document's event order is not the roster's. The install is right and
    // must say so, on the first run and on every rerun.
    const sessionFirst = join(scratch, 'session-first.json');
    const greet = { hooks: [{ type: 'command', command: '/opt/greet.sh' }] };
    writeFileSync(sessionFirst, serialise({ hooks: { SessionStart: [greet] } }));
    const firstRun = install({ settingsPath: sessionFirst, checkout: co });
    const rerun = install({ settingsPath: sessionFirst, checkout: co });
    assert('a target whose foreign event precedes the roster order installs exit 0, and so does the rerun', [firstRun.code, rerun.code], [EXIT_OK, EXIT_OK]);
    const sessionFirstDoc = JSON.parse(readFileSync(sessionFirst, 'utf8'));
    assert(
      'the foreign SessionStart group keeps its place, the projected one follows it',
      [Object.keys(sessionFirstDoc.hooks), sessionFirstDoc.hooks.SessionStart.map((g) => g.hooks[0].command)],
      [['SessionStart', 'PreToolUse'], ['/opt/greet.sh', `"${co}/.claude/hooks/s.sh"`]],
    );

    battery('install — refusals write nothing');
    const dry = join(scratch, 'dry.json');
    assert('--dry-run exits 0 and writes nothing', [install({ settingsPath: dry, checkout: co, dryRun: true }).code, existsSync(dry)], [EXIT_OK, false]);
    const broken = join(scratch, 'broken.json');
    writeFileSync(broken, '{ "hooks": ');
    assert('an unparseable target exits 3', install({ settingsPath: broken, checkout: co }).code, EXIT_PREREQUISITE_NOT_MET);
    assert('an unparseable target is left byte-for-byte', readFileSync(broken, 'utf8'), '{ "hooks": ');
    const wrong = join(scratch, 'wrong.json');
    writeFileSync(wrong, serialise({ hooks: { PreToolUse: 'x' } }));
    assert('a hooks of the wrong shape exits 3 and is left in place', [install({ settingsPath: wrong, checkout: co }).code, JSON.parse(readFileSync(wrong, 'utf8')).hooks.PreToolUse], [EXIT_PREREQUISITE_NOT_MET, 'x']);
    const missing = join(scratch, 'missing-co');
    fixtureCheckout(missing, roster, ['a.sh', 'b.sh']);
    const missingTarget = join(scratch, 'missing.json');
    assert('a registered script that does not exist is refused (exit 2), no file', [install({ settingsPath: missingTarget, checkout: missing }).code, existsSync(missingTarget)], [EXIT_REFUSED, false]);
    const noRoster = join(scratch, 'no-roster.json');
    assert('a checkout with no settings file is refused (exit 2), no file', [install({ settingsPath: noRoster, checkout: join(scratch, 'nowhere') }).code, existsSync(noRoster)], [EXIT_REFUSED, false]);

    const primaryRepo = join(scratch, 'primary');
    fixtureCheckout(primaryRepo, roster, ['a.sh', 'b.sh', 's.sh']);
    git(primaryRepo, 'init', '-q');
    git(primaryRepo, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    const linked = join(scratch, 'linked');
    git(primaryRepo, 'worktree', 'add', '-q', linked, '-b', 'selftest-linked');
    fixtureCheckout(linked, roster, ['a.sh', 'b.sh', 's.sh']);
    const linkedTarget = join(scratch, 'linked.json');
    const linkedRun = install({ settingsPath: linkedTarget, checkout: linked });
    assert('a linked worktree as the checkout is refused (exit 2), no file', [linkedRun.code, existsSync(linkedTarget)], [EXIT_REFUSED, false]);

    // ── The entrypoint: the file argv names is the file written ─────────────
    // Run as a child with HOME pointed at a scratch directory, so a flag the parser skipped
    // shows up as a write to the user-scope default instead of to the named target.
    battery('the entrypoint — argv names the file written, or nothing is');
    // Every child gets a HOME of its own, so no case reads a write an earlier one left.
    let fakeHome = null;
    let homeSettings = null;
    const run = (...args) => {
      fakeHome = mkdtempSync(join(scratch, 'entrypoint-home-'));
      homeSettings = defaultSettingsPath(fakeHome);
      return spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], { env: { ...process.env, HOME: fakeHome }, encoding: 'utf8' }).status;
    };
    const eqTarget = join(scratch, 'eq.json');
    assert(
      '--settings=PATH writes PATH and leaves the user scope alone (exit 0)',
      [run(`--settings=${eqTarget}`, `--checkout=${co}`), existsSync(eqTarget), existsSync(homeSettings)],
      [EXIT_OK, true, false],
    );
    const spaceTarget = join(scratch, 'space.json');
    assert(
      '--settings PATH writes PATH and leaves the user scope alone (exit 0)',
      [run('--settings', spaceTarget, '--checkout', co), existsSync(spaceTarget), existsSync(homeSettings)],
      [EXIT_OK, true, false],
    );
    const unknownTarget = join(scratch, 'unknown.json');
    assert(
      'an unknown flag is refused (exit 2) and nothing is written anywhere',
      [run('--settings', unknownTarget, '--checkout', co, '--bogus'), existsSync(unknownTarget), existsSync(homeSettings)],
      [EXIT_REFUSED, false, false],
    );
    assert('an unknown flag alone is refused (exit 2), the user scope untouched', [run('--checkout', co, '--setings=x.json'), existsSync(homeSettings)], [EXIT_REFUSED, false]);
    const inheritedTarget = join(scratch, 'inherited.json');
    assert(
      'a bare `constructor` is refused (exit 2) and nothing is written anywhere',
      [run('--checkout', co, 'constructor', inheritedTarget), existsSync(inheritedTarget), existsSync(homeSettings)],
      [EXIT_REFUSED, false, false],
    );

    // ── The shipped roster, end to end ──────────────────────────────────────
    battery('the shipped roster — resolves, and refuses through the projection');
    const shipped = projectHooks(JSON.parse(readFileSync(join(OWN_CHECKOUT, '.claude', 'settings.json'), 'utf8')), OWN_CHECKOUT);
    assert('the shipped settings.json projects', [shipped.ok, shipped.reason], [true, undefined]);
    const notExecutable = (shipped.paths ?? []).filter((path) => {
      try {
        accessSync(path, fsConstants.X_OK);
        return false;
      } catch {
        return true;
      }
    });
    assert('every shipped hook script resolves to an executable file', [shipped.paths?.length > 0, notExecutable], [true, []]);
    const commandFor = (event, script) =>
      (shipped.hooks?.[event] ?? []).flatMap((g) => g.hooks).find((h) => h.command.includes(`/.claude/hooks/${script}`))?.command;
    const bashGuard = commandFor('PreToolUse', 'guard-main-checkout-bash.sh');
    const editGuard = commandFor('PreToolUse', 'guard-main-checkout.sh');
    assert('the projection carries both worktree-first guards', [typeof bashGuard, typeof editGuard], ['string', 'string']);

    // A session root holding a primary checkout, as a multi-repo project thread has it.
    const root = join(scratch, 'session-root');
    const shared = join(root, 'shared-checkout');
    mkdirSync(join(shared, 'pkg'), { recursive: true });
    git(shared, 'init', '-q');
    const plain = join(scratch, 'plain');
    mkdirSync(plain);
    const fire = (command, payload) =>
      spawnSync('bash', ['-c', command ?? 'exit 99'], {
        cwd: root,
        input: JSON.stringify({ cwd: root, ...payload }),
        env: { ...process.env, CLAUDE_PROJECT_DIR: root, OS_ALLOW_MAIN_EDITS: '' },
        encoding: 'utf8',
      }).status;
    const target1 = join(shared, 'pkg', 'x.ts');
    assert('the projected Bash guard refuses a write into the primary checkout (exit 2)', fire(bashGuard, { tool_name: 'Bash', tool_input: { command: `touch ${target1}` } }), 2);
    assert('the projected Bash guard allows the same write outside any checkout', fire(bashGuard, { tool_name: 'Bash', tool_input: { command: `touch ${join(plain, 'x.ts')}` } }), 0);
    assert('the projected Edit guard refuses a Write into the primary checkout (exit 2)', fire(editGuard, { tool_name: 'Write', tool_input: { file_path: target1, content: '' } }), 2);
    // The defect itself: the repository's own spelling, fired from the session root, names a
    // script that is not there — exit 127, which the harness treats as a non-blocking error.
    assert(
      'the unprojected command at the session root does not run the guard (exit 127, not 2)',
      fire('"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-main-checkout-bash.sh"', { tool_name: 'Bash', tool_input: { command: `touch ${target1}` } }),
      127,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  battery('parseArgv');
  assert('no flag targets the user scope', parseArgv([], '/home/u').settingsPath, '/home/u/.claude/settings.json');
  assert('no flag projects the checkout this file lives in', parseArgv([], '/home/u').checkout, OWN_CHECKOUT);
  assert('--settings and --checkout are read', [parseArgv(['--settings', '/r/.claude/settings.json', '--checkout', '/r/co'], '/home/u')].map((a) => [a.settingsPath, a.checkout])[0], [
    '/r/.claude/settings.json',
    '/r/co',
  ]);
  assert('a flag with no value is refused, not defaulted', [parseArgv(['--settings'], '/home/u').ok, parseArgv(['--checkout', '--dry-run'], '/home/u').ok], [false, false]);
  assert('--settings=PATH and --checkout=DIR read the same as the spaced spelling', parseArgv(['--settings=/r/.claude/settings.json', '--checkout=/r/co'], '/home/u'), parseArgv(['--settings', '/r/.claude/settings.json', '--checkout', '/r/co'], '/home/u'));
  assert('--settings= with an empty value is refused, not defaulted', [parseArgv(['--settings='], '/home/u').ok, parseArgv(['--settings='], '/home/u').code], [false, EXIT_PREREQUISITE_NOT_MET]);
  assert(
    'an unknown flag, a stray positional and a repeated flag are each refused with exit 2',
    [['--bogus'], ['--dry-run=1'], ['stray'], ['--settings', '/a', '--settings=/b']].map((argv) => [parseArgv(argv, '/home/u').ok, parseArgv(argv, '/home/u').code]),
    [[false, EXIT_REFUSED], [false, EXIT_REFUSED], [false, EXIT_REFUSED], [false, EXIT_REFUSED]],
  );
  assert('--dry-run is read, and is false without it', [parseArgv(['--dry-run'], '/home/u').dryRun, parseArgv([], '/home/u').dryRun], [true, false]);
  assert(
    'a bare argument named after an Object.prototype member is refused with exit 2, not read as a path flag',
    INHERITED_NAMES.map((name) => [name, parseArgv([name, '/x'], '/home/u').code, parseArgv([name], '/home/u').code]),
    INHERITED_NAMES.map((name) => [name, EXIT_REFUSED, EXIT_REFUSED]),
  );

  // ── The floor ─────────────────────────────────────────────────────────────
  const floorFailure = (message) => cases.push({ name: message, ok: false, actual: 'did not run', expected: 'runs' });
  const declared = Object.keys(SELF_TEST_BATTERIES);
  if (declared.length < SELF_TEST_BATTERY_FLOOR) {
    floorFailure(`SELF_TEST_BATTERIES declares ${declared.length} batteries, below the pinned ${SELF_TEST_BATTERY_FLOOR}.`);
  }
  for (const [name, count] of batterySeen) {
    if (!declared.includes(name)) floorFailure(`battery "${name}" registered ${count} case(s) but is not declared.`);
  }
  for (const name of declared) {
    const count = batterySeen.get(name) ?? 0;
    if (count < SELF_TEST_BATTERIES[name]) {
      floorFailure(`battery "${name}" registered ${count} case(s), below its pinned ${SELF_TEST_BATTERIES[name]} — cases stopped running.`);
    }
  }

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) {
    console.error(`  ✗ ${c.name}\n     expected ${JSON.stringify(c.expected)}\n     actual   ${JSON.stringify(c.actual)}`);
  }
  if (failed.length > 0) {
    console.error(`✗ ${NAME} self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    return EXIT_FINDINGS;
  }
  console.log(`✓ ${NAME} self-test: ${cases.length} cases pass.`);

  selfTestReachedVerdict = true;
  return EXIT_OK;
}

if (isEntrypoint(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    const code = selfTest();
    if (!selfTestReachedVerdict) {
      console.error(`\n✗ ${NAME} self-test: selfTest() returned without reaching its verdict; refusing to exit 0.\n`);
      process.exit(EXIT_FINDINGS);
    }
    process.exit(code);
  }
  const args = parseArgv(argv);
  if (!args.ok) {
    console.error(`${NAME}: ${args.code === EXIT_REFUSED ? 'REFUSED' : 'PREREQUISITE NOT MET'} — ${args.reason}. Nothing was written.`);
    process.exit(args.code);
  }
  const { code, lines } = install(args);
  for (const line of lines) (code === EXIT_OK ? console.log : console.error)(line);
  process.exit(code);
}
