// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#10825] Row-equivalence proof for the BATCHED `resolveUserAuthzGrants`.
 *
 * `resolveUserAuthzGrants` used to issue its eight reads one after another —
 * legs 6–13 of an authenticated request. They are now issued in four waves
 * (`Promise.all` over the reads that have no data dependency on one another).
 * Latency-wise that is the whole point (cloud#1539: sequential LEGS, not query
 * count, are the multiplier), but on an AUTHORIZATION path a re-ordering that
 * changes even one returned row is a privilege bug that a "the request still
 * succeeds" suite cannot see.
 *
 * So this file is a DIFFERENTIAL CONTROL, not a smoke test. Every expectation
 * below was CAPTURED from the pre-batch sequential implementation on `main`
 * (`git show 795ea05a7:packages/core/src/security/resolve-authz-context.ts`,
 * 2026-08-23 — AFTER #10982, so the lapsed-membership goldens record the
 * corrected ADR-0091 semantics; see that fixture's note) running against these
 * exact fixtures, and is asserted verbatim against the batched one. Two
 * independent goldens per fixture:
 *
 *   1. `grants` — the whole resolved envelope, deep-equal INCLUDING array
 *      order (positions/permissions order is contractual: `seedPermissions`
 *      first, `platform_admin` unshifted to the front, …).
 *   2. `queries` — the exact multiset of `{ object, where, limit }` triples the
 *      resolver issued, in issue order, each with `context.isSystem === true`.
 *      This is the "same filters, same tenancy scoping, same limits" half:
 *      widening an `$in`, dropping a tenancy filter or merging two reads into
 *      one changes this list even when the resolved envelope happens to agree.
 *
 * A third, non-golden assertion measures the LEG count (see `makeRecordingQl`)
 * — that one is the changed-behaviour control: it read 8 pre-fix and reads 4
 * now.
 *
 * ⛔ These goldens are a record of what the sequential code DID. Never "fix" a
 * red one by re-capturing it: the whole value of the file is that it cannot be
 * satisfied by agreeing with the new implementation.
 *
 * ⚠️ One recorded move, written down here as the rule above requires
 * ([ADR-0131] D4, C2 stage S5a): a user grant's permission set is read BY NAME
 * — the organization-less rows for every name a grant carries, plus the active
 * organization's own rows for the names its grants carry — where the
 * sequential code read it by `permission_set_id`. In the three fixtures that
 * hold a user grant, only the `sys_permission_set` entries of `queries` moved
 * (the position-bound sets are still read by the junction's id); every other
 * recorded read, and every `grants` envelope, is byte-identical to the
 * sequential capture. The fixtures' grants carry the name the platform writers
 * store beside the id. The by-name read joins the `sys_position` read's leg, so
 * a principal whose sets are all held directly resolves in two legs, not three.
 *
 * ⚠️ A second recorded move ([ADR-0131] D3/D4, C3 stage 1): a position's sets
 * are the `permissionSets` its catalog definition names, and every set body is
 * its catalog definition. The recording double carries that catalog: the
 * definitions the fixture's own rows convert to, the junction rows through the
 * upgrade ceremony's `convertPositionBindingRows`. In the two fixtures whose
 * positions bind sets (`position-derived-grants`, `tenant-admin-via-position`),
 * the `sys_position_permission_set` read and the `sys_permission_set` read by
 * the junction's ids are gone. Every `grants` envelope is byte-identical to the
 * capture: the switch moved where a grant is read from, never what it grants.
 *
 * ⚠️ A third recorded move, in the same stage ([ADR-0049] as ADR-0131 D3 and
 * ADR-0126 §4 place it): whether a position or a set is switched off is the
 * activation ledger's answer, never the catalog row's `active` column. In
 * every fixture the `sys_position` read, and every by-name `sys_permission_set`
 * read, is replaced by ONE `sys_metadata_activation` read keyed by type
 * (`position`, `permission`) and by every name the resolution may grant; its
 * limit is two rows a name, the ledger being unique on (type, name). The
 * recording double serves the ledger rows the fixture's `active: false` rows
 * convert to (`convertDeactivatedCatalogRows`, the upgrade ceremony's), so the
 * deactivated `retired` position and `dead_set` set still grant nothing. Every
 * fixture now resolves in two legs.
 *
 * ⚠️ A fourth recorded move (the organization-less grant readers retire): a
 * stored grant row applies only in its own organization, and an
 * organization-less row applies NOWHERE — the ADR-0131 D10 ownership ceremony
 * attributes every such row, so it is invalid state rather than a "global"
 * grant. The fixtures' organization-less grant rows that exercised something
 * else are re-stamped with the active organization (`org_a`), and the
 * platform-admin grant with the Default Organization (`org_default`, the
 * `single` posture's anchor, ADR-0131 D5); every `grants` envelope is
 * byte-identical to the capture. `position-derived-grants` and
 * `permission-set-derived-grants` each gain one organization-less row that must
 * resolve to nothing, which the unchanged envelope pins. ONE recorded read
 * moved: `permission-set-derived-grants` now issues the Default Organization
 * read (`sys_organization {slug: 'default'}`, limit 1) that an
 * organization-owned `admin_full_access` grant has always cost under `single`;
 * it joins the activation-ledger read's wave, so the fixture still resolves in
 * two legs. That read is in the golden because the code genuinely issues it —
 * the organization-less row this fixture used to hold asked none.
 *
 * ⚠️ A fifth recorded move ([#29281], the visible set it corrects is the
 * defect the card reports): the fellow-org `sys_member` read that comes back
 * AT its 1,000-row bound is a first page, no longer the membership, and the
 * resolver reads the active organization's membership to completion. One
 * fixture's golden moved, `read-limits-truncate`, whose 1,006 rows for
 * `org_0000` came back at the bound: `grants.org_user_ids` gains the six
 * members the bound cut (`peer_0999` … `peer_1004`), `queries` gains the
 * completion read (`sys_member {organization_id}`, limit 10,000), and the
 * fixture resolves in three legs, the completion read being its own. The
 * first read itself, its bound and every other recorded read are unchanged,
 * and so is every other fixture: none comes back at the bound.
 *
 * ⚠️ A sixth recorded move ([ADR-0151] D3): the resolver reads the caller's
 * own `sys_user` row on EVERY resolution, no longer only when a seed, the
 * `ai_seat` synthesis or the platform-admin config asks for it, because the
 * row's `principal_kind` decides whether the principal is an AI service
 * account — which is withheld the `everyone` anchor and every administrator
 * standing — and no caller seeds that. ONE golden moved,
 * `seeded-permissions-and-email`, the only fixture whose seeds suppressed the
 * read: `queries` gains `sys_user {id: 'u_seed'}`, limit 1, in wave 1 beside
 * the other identity reads, so it still resolves in two legs. Its `grants`
 * envelope is byte-identical, and so is every other fixture's golden: each
 * already read the row.
 *
 * ⚠️ A seventh recorded move (the maintainer's ruling on #39408 item 2,
 * option D, which gives the `tabPermissions` value `default_on` its meaning): the tab merge rank puts `default_on`
 * above `visible` (`hidden` < `default_off` < `visible` < `default_on`), so a
 * set that marks an app its holders' first-landing app is not erased by a
 * baseline set that only shows it. ONE golden moved,
 * `position-derived-grants`, the only fixture whose held sets disagree between
 * those two values for one app (`read_all` says `crm: visible`, `base_access`
 * says `crm: default_on`): `grants.tabPermissions.crm` reads `default_on`
 * where the capture read `visible`. No read moved, and every other fixture's
 * golden is byte-identical.
 *
 * ⚠️ An eighth recorded move ([#39981], a warm get-session's serial store
 * rounds): the activation ledger is read in wave 1, beside the grant reads,
 * keyed by type alone (`position`, `permission`) with a first bound of 500
 * rows, and judged in process for exactly the names the keyed read asked
 * about. In every fixture the one `sys_metadata_activation` read lost its
 * `name` `$in` and its two-rows-a-name limit; no other read moved, no read was
 * added or dropped, and every `grants` envelope is byte-identical. Every
 * fixture resolves one leg sooner: the ledger no longer waits on wave 1.
 *
 * ⚠️ A ninth recorded move (a held row can narrow as well as grant, so a list
 * cut short could answer with more than the principal holds): a read of the
 * principal's OWN memberships, position assignments or permission-set grants
 * that comes back AT its bound (200 / 200 / 100) is a first page, and is read
 * to completion. ONE golden moved, `read-limits-truncate`, whose 205
 * memberships came back at the bound: `grants.accessible_org_ids` gains the
 * five the bound cut (`org_0200` … `org_0204`), and `queries` gains the
 * completion read (`sys_member {user_id}`, limit 1,000), a leg of its own
 * after wave 1, so the fixture resolves in three. The first reads and their
 * bounds are unchanged, and so is every other fixture: none comes back at a
 * bound.
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { BUILTIN_IDENTITY_PLATFORM_ADMIN } from '@objectstack/spec';
import { resetPlatformAdminEmailMemo } from './platform-admin.js';
import { resolveUserAuthzGrants } from './resolve-authz-context.js';
// The recording double and the 11-fixture matrix live in the sibling
// `.testkit.ts` (extracted for #11971 so the grants-cache identity pins can
// drive the SAME fixtures without importing this test file and re-registering
// its suites). The goldens stay HERE, next to the assertions they control.
import {
  makeRecordingQl,
  FIXTURES,
  type RecordedCall,
} from './__tests__/resolve-authz-context.batch-equivalence.testkit.js';

// ── Goldens captured from the SEQUENTIAL implementation ─────────────────────

interface Golden { sequentialLegs: number; grants: unknown; queries: RecordedCall[] }

/**
 * Captured by running the fixtures above against
 * `git show 795ea05a7:packages/core/src/security/resolve-authz-context.ts`
 * — the last mainline commit before the batch (post-#10982). `sequentialLegs`
 * is that run's leg count, which equalled its query count because every read
 * awaited the one before it.
 *
 * [#25799] `directPermissions` postdates that capture: each fixture's value was
 * added from the current resolver, beside the captured envelope it leaves
 * unchanged (the names the fixture's own grant rows confer in its tenant).
 */
const GOLDEN: Record<string, Golden> = JSON.parse(
  readFileSync(new URL('./resolve-authz-context.batch-equivalence.golden.json', import.meta.url), 'utf8'),
);

/**
 * The leg count each fixture resolves in AFTER batching — the changed-behaviour
 * control, written out per fixture rather than derived, so a regression that
 * re-serialises one read shows up as a number rather than as a slower suite.
 *
 * One is the floor: wave 1 holds every independent read, the activation ledger
 * included ([#39981]: read keyed by type alone, judged in process for the
 * position NAMES wave 1 produced and the set names the grants and the
 * positions' catalog definitions name — [ADR-0131] D3/D4). The definitions are
 * read in-process, so no wave waits on a set row.
 */
const BATCHED_LEGS: Record<string, number> = {
  'empty-principal': 1,
  'multi-org-membership': 1,
  'lapsed-own-membership-among-active-peers': 1,
  'position-derived-grants': 1,
  // Two: an organization-owned `admin_full_access` grant asks the Default
  // Organization read, which waits on wave 1's grant rows (#10757 leg 4).
  'permission-set-derived-grants': 2,
  'tenant-admin-via-position': 1,
  'ai-seat-and-email-from-sys-user': 1,
  'ai-seat-denied': 1,
  'seeded-permissions-and-email': 1,
  // Three: the principal's own memberships came back at their bound and are
  // read to completion after wave 1; then [#29281] the fellow-org read did too,
  // and that membership is read to completion in a leg of its own.
  'read-limits-truncate': 3,
  'no-active-org': 1,
};

/** Order-insensitive comparison key: a batch reorders ISSUE order by design. */
const asMultiset = (calls: RecordedCall[]) => calls.map((c) => JSON.stringify(c)).sort();

describe('[#10825] batched resolveUserAuthzGrants — equivalence with the sequential reads', () => {
  /**
   * [#11663 L2] These goldens are captured from a deployment that declares NO
   * platform administrators, and they must stay that way.
   *
   * The config anchor added a third reason to read `sys_user` — but a
   * CONDITIONAL one: with `OS_PLATFORM_OWNER_EMAIL` unset the derivation
   * answers "not an admin" on an empty list before it looks at any row (pin
   * P2), so every query below is byte-identical to what the sequential
   * implementation issued and NOT ONE golden moved for this leg. That is a real
   * property of the change, and it is only worth anything if the suite pins the
   * condition it rests on: an ambient value in a CI worker would silently add a
   * `sys_user` read to `seeded-permissions-and-email` and turn a green
   * differential control into a mystery. So the variable is cleared here rather
   * than assumed absent, and the memo — keyed on the raw string — is dropped
   * with it on both sides.
   *
   * ⛔ If a future leg makes the read unconditional, the golden MOVES and the
   * move is written down in the PR that makes it. It is never re-captured to
   * agree with new output. [ADR-0151 D3] One did: the sixth recorded move in
   * this file's header. The variable is still cleared, because the config
   * anchor's own derivation must not run on an ambient value.
   */
  const ENV = 'OS_PLATFORM_OWNER_EMAIL';
  let ambientOwnerEmail: string | undefined;
  beforeAll(() => {
    ambientOwnerEmail = process.env[ENV];
    delete process.env[ENV];
    resetPlatformAdminEmailMemo();
  });
  afterAll(() => {
    if (ambientOwnerEmail === undefined) delete process.env[ENV];
    else process.env[ENV] = ambientOwnerEmail;
    resetPlatformAdminEmailMemo();
  });

  it('the fixture matrix and the captured goldens have not drifted apart', () => {
    expect(FIXTURES.map((f) => f.name).sort()).toEqual(Object.keys(GOLDEN).sort());
    expect(Object.keys(BATCHED_LEGS).sort()).toEqual(Object.keys(GOLDEN).sort());
  });

  /**
   * [#19141] The `queries` goldens are worth exactly what the RECORDER is worth,
   * and the recorder used to store `opts.where` BY REFERENCE. `sys_position` is
   * read as `{ name: { $in: grants.positions } }` — the `$in` IS the live
   * `grants.positions` array — and step 6c unshifts `platform_admin` into that
   * same array AFTER the read has gone out. So the committed golden recorded a
   * `sys_position` read no driver ever saw, and it read green for as long as
   * both sides of the comparison shared the defect.
   *
   * ⭐ These two pins are the thing that stops it coming back, and both are
   * FAILURE-CAPABLE: restore `where: opts?.where` in the testkit and each one
   * goes red on its own. The first states the property directly on the double;
   * the second drives the real resolver down the path that produced the wrong
   * record, so a future mutation site the first pin does not imagine is still
   * caught here.
   *
   * ⛔ Neither is satisfiable by re-capturing the golden: they assert against
   * the read AS ISSUED, which no re-capture from a by-reference recorder can
   * produce.
   */
  describe('[#19141] the recording double records each read AS ISSUED, never as later mutated', () => {
    it('a `where` array the caller mutates after the read keeps its issue-time contents', async () => {
      const ql = makeRecordingQl({ sys_position: [] });
      const positions = ['org_member', 'everyone'];
      await ql.find('sys_position', {
        where: { name: { $in: positions } },
        limit: 200,
        context: { isSystem: true },
      });
      // Precisely what the resolver does at step 6c — to an array it has
      // already handed to a query.
      positions.unshift(BUILTIN_IDENTITY_PLATFORM_ADMIN);
      expect(ql.calls).toHaveLength(1);
      expect(ql.calls[0]!.where).toEqual({ name: { $in: ['org_member', 'everyone'] } });
    });

    it('records the real position read (the activation ledger) without the `platform_admin` unshifted in afterwards', async () => {
      const f = FIXTURES.find((x) => x.name === 'permission-set-derived-grants')!;
      const ql = makeRecordingQl(f.tables);
      const grants = (await resolveUserAuthzGrants(ql, f.userId, f.opts)) as { positions: string[] };
      // This principal really does derive platform_admin, and it really does
      // lead `positions` — the unshift is deliberate and is NOT the defect.
      expect(grants.positions[0]).toBe(BUILTIN_IDENTITY_PLATFORM_ADMIN);
      // The defect was recording that name into the QUERY, which was issued
      // before the unshift ran and therefore never carried it.
      // [ADR-0131 D3] Whether a held position is switched off is the activation
      // ledger's answer. [#39981] The ledger is read in wave 1, keyed by type
      // alone, so no read carries the live `grants.positions` array any more;
      // the pin above holds the recorder's property on its own.
      const positionReads = ql.calls.filter((c) => c.object === 'sys_metadata_activation');
      expect(positionReads).toHaveLength(1);
      expect(positionReads[0]!.where).toEqual({ metadata_type: { $in: ['position', 'permission'] } });
      expect(JSON.stringify(positionReads[0]!.where)).not.toContain(BUILTIN_IDENTITY_PLATFORM_ADMIN);
    });
  });

  describe.each(FIXTURES.map((f) => [f.name, f] as const))('%s', (name, f) => {
    it('resolves the SAME grants envelope, row for row and in the same order', async () => {
      const ql = makeRecordingQl(f.tables);
      const grants = await resolveUserAuthzGrants(ql, f.userId, f.opts);
      // [ADR-0150 D3] `permissionSetAddresses` postdates the capture and is
      // compared beside it, never written into it: each address names a set
      // the captured envelope confers.
      const { permissionSetAddresses, ...envelope } = grants;
      expect(envelope).toEqual(GOLDEN[name].grants);
      for (const address of permissionSetAddresses ?? []) {
        expect(grants.permissions).toContain(address.name);
      }
    });

    it('issues the SAME reads — same objects, same filters, same tenancy scoping, same limits', async () => {
      const ql = makeRecordingQl(f.tables);
      await resolveUserAuthzGrants(ql, f.userId, f.opts);
      // Multiset, not sequence: parallelising is precisely a change of issue
      // order. What must not change is WHICH reads happen and with WHAT.
      expect(asMultiset(ql.calls)).toEqual(asMultiset(GOLDEN[name].queries));
      // Batching must not become a privilege change by another route: every
      // read still runs as system, as it did before.
      expect(ql.calls.every((c) => c.isSystem)).toBe(true);
      // Query COUNT is not the win here and must not silently become one:
      // an extra read would mean the batch speculated, a missing one would
      // mean it elided a read the sequential path made.
      expect(ql.calls.length).toBe(GOLDEN[name].queries.length);
    });

    it('collapses those reads into fewer sequential LEGS — the actual win', async () => {
      const ql = makeRecordingQl(f.tables);
      await resolveUserAuthzGrants(ql, f.userId, f.opts);
      expect(ql.legs).toBe(BATCHED_LEGS[name]);
      expect(ql.legs).toBeLessThan(GOLDEN[name].sequentialLegs);
      // Every wave-1 read really is in wave 1 — a `Promise.all` that someone
      // later `await`s member-by-member would still pass the two assertions
      // above while restoring the whole cost this card removed.
      const wave1 = ql.calls.filter((_, i) => ql.legOf[i] === 1).map((c) => c.object).sort();
      expect(wave1).toEqual(
        asMultiset(GOLDEN[name].queries)
          .map((s) => JSON.parse(s) as RecordedCall)
          // Wave 2: the Default Organization read, issued after wave 1 (#10757
          // leg 4). [#39981] The activation ledger is a wave-1 read.
          .filter((c) => c.object !== 'sys_organization')
          // [#29281] …and the membership completion read (limit 10,000), which
          // exists only because wave 1's fellow-org read came back at its bound.
          .filter((c) => !(c.object === 'sys_member' && c.limit === 10000))
          // …and the principal's own completion read (limit 1,000), for the same reason.
          .filter((c) => !(c.object === 'sys_member' && 'user_id' in (c.where as Record<string, unknown>) && c.limit === 1000))
          .map((c) => c.object)
          .sort(),
      );
    });
  });
});
