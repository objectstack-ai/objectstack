// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

const DAY_MS = 86_400_000;
const NOON = Math.floor(Date.now() / DAY_MS) * DAY_MS + DAY_MS / 2;

/**
 * [#46411] A Node option for every child process of a test that compares the
 * tables of two of them: each child's `Date` starts at noon of the UTC day this
 * file was loaded on, and runs from there.
 *
 * `sys_activity` keeps one table per UTC day. With the machine's clock, a
 * midnight between two children leaves them with different tables, and the test
 * fails on the calendar. A fake clock in the test's own process never reaches a
 * child. Time still passes and timers are untouched, so a child that waits, or
 * measures how long something takes, works as always.
 */
export const ONE_UTC_DAY = `--import=data:text/javascript,${encodeURIComponent([
  `const now = () => ${NOON} + Math.floor(performance.now());`,
  'globalThis.Date = new Proxy(Date, {',
  '  construct: (real, args, target) => Reflect.construct(real, args.length ? args : [now()], target),',
  '  apply: (real) => new real(now()).toString(),',
  "  get: (real, key) => (key === 'now' ? now : Reflect.get(real, key)),",
  '});',
].join('\n'))}`;
