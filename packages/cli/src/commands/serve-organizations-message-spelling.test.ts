// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The operator-facing prose that names the multi-org runtime spells it from the
 * ONE declaration, and these pins read what it RENDERS (commit 27b690272).
 *
 * ── What this closes ─────────────────────────────────────────────────────
 *
 * #11614 moved the package name `serve` RESOLVES onto
 * `Serve.ORGANIZATIONS_RUNTIME_PKG` and pinned that declaration against the
 * spec-owned `PLATFORM_PLUGIN_WIRED_RUNTIMES` roster
 * (`serve-capability-vocabulary.test.ts`). It deliberately stopped there. The
 * sentences an operator actually reads still carried their own copies of the
 * literal, under no check at all — so a roster-key rename would leave the
 * install remedy, the ADR-0093 D5 fatal refusal, the degraded-boot warning, the
 * stage-2 mount refusal and the posture description naming a package that no
 * longer exists, while boot reached for the new one. Every gate stays green
 * through that: the roster pin only ever sees the declaration.
 *
 * ── Why it reads the RENDERED text, not the source ───────────────────────
 *
 * "No bare literal outside the declaration" is the tempting stronger form and
 * is deliberately NOT built here: a source scan has to exclude comments — three
 * comments in `serve.ts` legitimately name the package — and that shape is easy
 * to get wrong. What matters is what reaches the operator, so each pin renders
 * a message and compares the affected LINE, whitespace included, against text
 * built from the constant. That is also the half that makes the interpolation
 * safe: two of these five sit on a fatal path an operator reads at the worst
 * possible moment, where a stray space or a lost backtick is a real regression,
 * and a `toBe` on the rendered line is what turns "eyeballed" into "checked".
 *
 * The expectations are built from `Serve.ORGANIZATIONS_RUNTIME_PKG` rather than
 * from a literal on purpose. Rename the roster key and these keep passing —
 * the prose moved with it. Re-spell it inline in any of these messages and the
 * rendered line stops matching the declaration, which is the exact drift this
 * file exists to catch. (The roster leg that makes that safe is not here: it is
 * `test/serve-capability-vocabulary.test.ts`, which pins the same static as a
 * roster KEY. Both halves are required; they simply live in two files.)
 *
 * ── Widened by #12492, not rewritten ─────────────────────────────────────
 *
 * `serve.ts` and `doctor.ts` each carried a byte-identical `TENANCY_POSTURE_FIX_HINTS`
 * table. It now lives once, in `../utils/tenancy-posture-hints.ts`, which both
 * commands read. ⛔ Nothing here was dropped; two pins were added.
 *
 * **Site 7** is the reading that makes the sharing REAL rather than textual: the
 * bullets `serve` renders come from that shared table, `single` and `group`
 * included — the two entries that touch no roster and that, before #12492,
 * nothing at either command ever read.
 *
 * **Site 8 retired WITH its subject (#12579).** It asserted that
 * `Serve.ORGANIZATIONS_RUNTIME_PKG` and the shared hints module declared the
 * same package — the assertion that kept a deliberate duplication CHECKED
 * instead of silent. The maintainer ruling of 2026-08-27 (Option A) ended the
 * duplication: the spelling is declared once in
 * `../utils/tenancy-posture-hints.ts` and serve's static is assigned from it, so
 * an equality pin between two declarations has nothing left to compare. ⛔ It
 * was deleted in the diff that removed its subject and not one diff earlier —
 * while two declarations existed the pin had a job, which is why #12533 left it
 * alone.
 *
 * ⛔ Nothing it measured went with it. Its second assertion — that the
 * `isolated` hint an operator reads interpolates that same spelling — is what
 * site 6 renders through the real gate and compares hard-coded against `PKG`;
 * and both ends of the vanished pair are still pinned as a roster KEY, serve's
 * via `test/serve-capability-vocabulary.test.ts` and the shared const's via
 * doctor's leg (ii).
 *
 * ── The 2026-09-08 reword, and why it was made HERE rather than absorbed ──
 *
 * These pins previously expected the word "enterprise" in two operator-facing
 * sentences: the install remedy ("add … (the enterprise multi-org runtime)")
 * and the `isolated` posture hint. ADR-0132 moved the multi-org runtime into
 * open core — `packages/plugins/organizations` is Apache-2.0 and carries no
 * licence check — so both sentences told an open-source operator that a remedy
 * they can in fact follow required a subscription.
 *
 * ⛔ The pins were NOT relaxed or deleted to accommodate the reword: they still
 * compare the whole rendered line, whitespace included, against text built from
 * `Serve.ORGANIZATIONS_RUNTIME_PKG`, and the CONTROL block commit 27b690272 added below still
 * proves they can say no. Only the expected PROSE moved, in the same diff as
 * the prose itself, which is the shape this file is for — a wording change that
 * does not redden a pin here would mean the pin had stopped reading.
 *
 * ⚠️ ONE NAME, TWO PACKAGES (ADR-0132 D3) is why the new wording names no
 * edition at all: a commercial deployment resolves the same package name to a
 * private licence-gated subclass, so any adjective this message picks is wrong
 * for one of the two installs reading it. The roster keeps the edition fact,
 * and `doctor-organizations-message-spelling.test.ts` leg (ii) still pins it.
 *
 * ⚠️ This paragraph used to say the literal HAD to stay in `serve.ts`, because
 * `serve-cluster-host-resolution.test.ts` resolved the organizations `import()`
 * through that static and needed the literal in that file or the load dropped
 * out of the host-anchoring sweep silently. ⭐ That reason died at `1ca763b60`
 * (#12533): the sweep now follows an import alias into a sibling module — and
 * serve's static is the live site it follows. The reading of what survives the
 * hop is on `Serve.ORGANIZATIONS_RUNTIME_PKG`'s docblock.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
// The first load of each is paid at collection, not inside a clocked case (check:test-source-alias).
import '@objectstack/metadata-protocol';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/service-datasource';
import '@objectstack/rest';
import '@objectstack/service-settings';
import '@objectstack/cloud-connection';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/spec/migrations';
import type { HostDeclaration } from '@objectstack/types/node';
import { REQUESTABLE_TENANCY_POSTURES } from '@objectstack/types';

// The table `doctor` renders too (#12492). Read here so site 7 measures the
// SHARING, not this command talking to itself. The spelling itself is no longer
// imported beside it: since #12579 there is one declaration, and `PKG` below
// reaches it through the handle these pins are actually about.
import { TENANCY_POSTURE_FIX_HINTS } from '../utils/tenancy-posture-hints.js';

import Serve, {
  formatDegradedTenancyWarning,
  formatOrganizationsAbsentFatal,
  formatOrganizationsInstallRemedy,
  formatOrganizationsMountFatal,
  resolveTenancyPostureOrRefusal,
} from './serve.js';

/**
 * The one declaration, read through the handle `serve` exposes.
 *
 * Reading it as `Serve.…` is deliberate: what these pins are about is what THIS
 * COMMAND puts in front of an operator, and the static is the seam the boot path
 * and the roster pin already address. Since #12579 that static is assigned from
 * the shared hints module rather than being a second literal, so this reads the
 * ONE declaration through serve's own handle — which is what these pins want,
 * the value an `os serve` message actually interpolates.
 */
const PKG = Serve.ORGANIZATIONS_RUNTIME_PKG;

/**
 * `chalk` may or may not emit SGR codes depending on TTY detection.
 *
 * The escape is written as `\x1b`, never as the byte itself: one raw control
 * character makes grep treat the whole file as binary, and a test file nobody's
 * `git grep` can find is a test file that stops being maintained (#4890/#5157).
 */
const SGR = /\x1b\[[0-9;]*m/g;
const plain = (s: string) => s.replace(SGR, '');
const lines = (s: string) => plain(s).split('\n');

/**
 * Every `@scope/name` the RENDERED text puts in front of an operator.
 *
 * Reading the rendering, not the source, is the whole point — a comment naming
 * the package is invisible here, which is why this can be a total sweep instead
 * of a scan with exclusions to get wrong.
 */
const scopedNamesIn = (rendered: string): string[] =>
  plain(rendered).match(/@[a-z0-9-]+\/[a-z0-9._-]+/g) ?? [];

const DECLARED: HostDeclaration = {
  packageName: PKG,
  hostRoot: '/srv/app',
  declared: true,
  field: 'dependencies',
  specifier: '^1.2.3',
};
const UNDECLARED: HostDeclaration = { packageName: PKG, hostRoot: '/srv/app', declared: false };

const remedyDeclared = () => formatOrganizationsInstallRemedy('declared-unresolvable', DECLARED);
const remedyUndeclared = () => formatOrganizationsInstallRemedy('undeclared', UNDECLARED);
const remedyNoLoadableEntry = () => formatOrganizationsInstallRemedy('declared-no-loadable-entry', DECLARED);

describe('serve — the multi-org runtime name an operator READS comes from the declaration (#12151)', () => {
  it('site 1 — the "the declaration is not the problem" remedy names it, with the spacing intact', () => {
    // The `declared-unresolvable` branch: the app's package.json IS correct
    // (#4719). One of the two an operator ACTS on.
    expect(lines(remedyDeclared())[0]).toBe(
      `      • this app DECLARES ${PKG} (dependencies: "^1.2.3") — the`,
    );
  });

  it('site 1b — the `declared-unresolvable` remedy DEFERS too; it mints no install advice (#17046)', () => {
    // ── The arm that used to fire, quoted so the flip is legible ──────────
    //
    //         Repair the INSTALL in /srv/app: run `pnpm install`, check that a
    //         production prune did not drop it, and that its dist is actually built — or
    //
    // DRIVEN on both shapes this one kind covers, that text was wrong twice:
    // for a genuinely broken install it repeats, word for word, the three
    // remedies `unresolvableMessage` already prints in the `cause:` line four
    // lines below; and for the location sub-case commit 288fe9c34 reworded — narrowed by #17046 but
    // NOT removed, since pnpm's `file:` virtual-store copy and every git /
    // tarball declaration still reach it — the same `cause:` says outright
    // that re-running `pnpm install`, un-pruning and rebuilding change
    // nothing. One screen contradicting itself, the #14270 class.
    const rendered = plain(remedyDeclared());
    expect(rendered).not.toContain('Repair the INSTALL');
    expect(rendered).not.toContain('pnpm install');
    expect(rendered).not.toContain('production prune');
    expect(rendered).not.toContain('dist is actually built');
    // ⛔ Nor may it drift into the OTHER arm's instruction.
    expect(rendered).not.toContain("declare it in the app's package.json");
    // What it says instead: the declaration is fine, and the cause below owns
    // the remedy — the same DEFERRAL site 2b pins for the sibling kind.
    expect(rendered).toContain('declaration is NOT the problem');
    expect(rendered).toContain('the cause below names the');
    expect(rendered).toContain('authority on');
    // It still chains into the `Fix one of:` list the fatal assembles.
    expect(rendered.endsWith(' — or\n')).toBe(true);
  });

  it('site 2 — the "add it to THIS APP" remedy names it, with the spacing intact', () => {
    // The other instruction an operator acts on: the app never declared it.
    expect(lines(remedyUndeclared())[0]).toBe(
      `      • add ${PKG} (the multi-org runtime) to THIS APP`,
    );
  });

  it('site 2b — the `declared-no-loadable-entry` remedy DEFERS, it does not re-prescribe (#14270)', () => {
    // ── The arm that used to fire, quoted so the flip is legible ──────────
    // This formatter was a TWO-WAY branch written when only two kinds existed
    // (`declared-unresolvable` vs everything else). #14041 added a third —
    // the app DECLARES the package, the install DELIVERED it, and the
    // package's own `exports` names no runtime entry Node can load — and it
    // fell into the else leg, rendering the UNDECLARED remedy verbatim:
    //
    //       • add @objectstack/organizations (the multi-org runtime) to THIS APP
    //         — declare it in the app's package.json and install; the CLI resolves it from the
    //
    // i.e. "declare it and install it" to an operator who has already done
    // both. That superseded wording is what site 2 above still pins for the
    // kind it is actually right for; here it is the confidently-wrong verdict
    // #14041 exists to remove, one layer up.
    expect(lines(remedyNoLoadableEntry())[0]).toBe(
      `      • this app DECLARES ${PKG} (dependencies: "^1.2.3") and it IS`,
    );

    const rendered = plain(remedyNoLoadableEntry());
    // ⛔ NEITHER of the other two arms' instructions may appear. Both are
    // unfollowable for this kind, and each contradicts the importer's own
    // message, which is printed as the `cause:` line of the same refusal.
    expect(rendered).not.toContain("declare it in the app's package.json");
    expect(rendered).not.toContain('Repair the INSTALL');
    // What it says instead: where the remedy lives, and that the importer's
    // message below is the authority on it — a DEFERRAL, deliberately not a
    // fourth remedy sentence minted here (and in two other consumers).
    expect(rendered).toContain('publishes no entry Node can load');
    expect(rendered).toContain('the cause below is the authority');
    // It still chains into the `Fix one of:` list the fatal assembles.
    expect(rendered.endsWith(' — or\n')).toBe(true);
  });

  it('site 3 — the ADR-0093 D5 fatal refusal names it', () => {
    const fatal = formatOrganizationsAbsentFatal('isolated', remedyUndeclared(), 'Cannot find package');
    // A leading blank line separates the refusal from whatever boot last printed.
    expect(lines(fatal)[0]).toBe('');
    expect(lines(fatal)[1]).toBe(
      `  ✖ FATAL: tenancy posture 'isolated' was requested but ${PKG} could not be loaded,`,
    );
  });

  it('site 4 — the degraded-boot warning names it', () => {
    expect(plain(formatDegradedTenancyWarning('isolated'))).toBe(
      `  ⚠ DEGRADED TENANCY (OS_ALLOW_DEGRADED_TENANCY=1): posture 'isolated' requested but `
      + `${PKG} is unavailable — booting with the organization wall INACTIVE. `
      + 'Organization boundaries are NOT enforced. (ADR-0093 D5)',
    );
  });

  it('site 5 — the stage-2 mount refusal names it', () => {
    const fatal = formatOrganizationsMountFatal('isolated', 'seat count exceeded', 'ORG_SEATS');
    expect(lines(fatal)[1]).toBe(
      `  ✖ FATAL: tenancy posture 'isolated' was requested and ${PKG} WAS found and loaded,`,
    );
    // …and it stays the "present but declined" diagnosis, not an absence.
    expect(plain(fatal)).toContain('This is NOT a missing-package problem');
  });

  it('no message an operator reads names any OTHER scoped package', () => {
    // The sweep the excluded source-scan form was reaching for, done over the
    // rendering instead — where comments cannot reach and no exclusion list is
    // needed. `mountMessage` is the plugin's own words, so it is fed something
    // neutral here; the framework never interprets it.
    for (const [label, rendered] of [
      ['remedy (declared)', remedyDeclared()],
      ['remedy (undeclared)', remedyUndeclared()],
      ['remedy (no loadable entry)', remedyNoLoadableEntry()],
      ['stage-1 fatal', formatOrganizationsAbsentFatal('group', remedyUndeclared(), 'ERR_MODULE_NOT_FOUND')],
      ['degraded warning', formatDegradedTenancyWarning('group')],
      ['stage-2 fatal', formatOrganizationsMountFatal('group', 'refused', undefined)],
    ] as const) {
      const names = scopedNamesIn(rendered);
      expect(names.length, `${label} names no package at all — it stopped telling operators which one`)
        .toBeGreaterThan(0);
      for (const name of names) {
        expect(name, `${label} names '${name}', which is not the runtime serve resolves`).toBe(PKG);
      }
    }
  });
});

describe('serve — the posture description an operator reads names the declaration (#12151)', () => {
  const TOUCHED = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED'] as const;
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = Object.fromEntries(TOUCHED.map((k) => [k, process.env[k]]));
    for (const k of TOUCHED) delete process.env[k];
  });

  afterEach(() => {
    for (const k of TOUCHED) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });

  it('site 6 — the `isolated` fix-list bullet names it, through the real gate', () => {
    // Rendered through `resolveTenancyPostureOrRefusal` rather than by reading
    // the hint table: the bullet's assembly (`• set OS_TENANCY_POSTURE=<p> — `)
    // is part of what the operator sees, so it is part of what is pinned.
    process.env.OS_TENANCY_POSTURE = 'not-a-posture';
    const verdict = resolveTenancyPostureOrRefusal();
    expect(verdict.ok, 'the gate accepted a value that is not a posture').toBe(false);
    if (verdict.ok) return;
    expect(lines(verdict.fatal)).toContain(
      `      • set OS_TENANCY_POSTURE=isolated — organization wall + the ${PKG} runtime `
      + "(the legacy spelling 'multi' is accepted and normalizes to this)",
    );
  });

  // #12492. Site 6 pins the `isolated` PROSE, hard-coded, and that is what
  // reddens on a reword. This pins something site 6 cannot: that the bullets
  // come from the table `os doctor` renders too — `single` included, the
  // entry no roster touches and nothing anywhere read before this card. Re-grow a module-local table in `serve.ts` and this goes
  // red on every posture at once.
  it('site 7 — every posture bullet renders the SHARED hint table verbatim, `single` included', () => {
    process.env.OS_TENANCY_POSTURE = 'not-a-posture';
    const verdict = resolveTenancyPostureOrRefusal();
    expect(verdict.ok, 'the gate accepted a value that is not a posture').toBe(false);
    if (verdict.ok) return;
    const rendered = lines(verdict.fatal);
    for (const posture of REQUESTABLE_TENANCY_POSTURES) {
      const hint = TENANCY_POSTURE_FIX_HINTS[posture];
      expect(rendered).toContain(
        `      • set OS_TENANCY_POSTURE=${posture}${hint ? ` — ${hint}` : ''}`,
      );
    }
    // …and the sweep above actually swept. An empty posture vocabulary would
    // satisfy every assertion inside the loop without reading a thing — the
    // entries are named explicitly for that reason.
    expect(REQUESTABLE_TENANCY_POSTURES).toContain('single');
    expect(REQUESTABLE_TENANCY_POSTURES).toContain('isolated');
  });
});

describe('#12151 CONTROL — these pins can say no', () => {
  it('a lost space between the package name and what follows it fails the comparison', () => {
    // The exact regression the card names: interpolating into a template is
    // where a stray space or a lost backtick hides. If this instrument could
    // not tell the two apart, every assertion above would be decorative.
    const expected = `      • add ${PKG} (the multi-org runtime) to THIS APP`;
    expect(`      • add ${PKG}(the multi-org runtime) to THIS APP`).not.toBe(expected);
    expect(`      • add ${PKG}  (the multi-org runtime) to THIS APP`).not.toBe(expected);
    expect(lines(remedyUndeclared())[0]).toBe(expected);
  });

  it('the shared-table comparison rejects a bullet whose hint was reworded (#12492)', () => {
    // If site 7 could not tell a reworded hint from the shared one it would be
    // decorative. Anchored on `single`, the entry that had nothing watching it
    // before this card, and against a term that is NOT a substring of the one
    // under test: 'one wall' is a different claim.
    const real = `      • set OS_TENANCY_POSTURE=single — ${TENANCY_POSTURE_FIX_HINTS.single}`;
    expect(
      '      • set OS_TENANCY_POSTURE=single — one wall between organizations',
    ).not.toBe(real);
    expect('      • set OS_TENANCY_POSTURE=single').not.toBe(real);
    // …and says yes to the real thing — rendered through the real gate, not
    // restated. `expect(X).toBe(X)` here would be a vacuous truth dressed as a
    // control, which is the failure mode a control exists to rule out.
    const saved = process.env.OS_TENANCY_POSTURE;
    try {
      process.env.OS_TENANCY_POSTURE = 'not-a-posture';
      const verdict = resolveTenancyPostureOrRefusal();
      expect(verdict.ok).toBe(false);
      if (verdict.ok) return;
      expect(lines(verdict.fatal)).toContain(real);
    } finally {
      if (saved === undefined) delete process.env.OS_TENANCY_POSTURE;
      else process.env.OS_TENANCY_POSTURE = saved;
    }
  });

  it('the scoped-name reader returns a positive on a foreign package and empty on none', () => {
    // Anchored on a term that is NOT a substring of the one under test: a
    // zero-hit sweep is not a reading until the same instrument answers yes.
    expect(scopedNamesIn('prose naming @objectstack/legacy-orgs and @acme/thing')).toEqual([
      '@objectstack/legacy-orgs',
      '@acme/thing',
    ]);
    expect(scopedNamesIn('prose naming no scoped package at all')).toEqual([]);
    expect(scopedNamesIn(`prose naming ${PKG}`)).toEqual([PKG]);
  });
});
