// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Tombstone for four dead `apps.setup.navigation` translation keys (#6660), and
// its converse: the labels of conditionally-contributed entries, which must
// STAY (#6659).
//
// ---------------------------------------------------------------------------
// Why a hard-coded id list instead of the general reverse direction
// ---------------------------------------------------------------------------
// `app-nav-translation-parity.test.ts` asserts the reverse direction for Studio
// ("a translation for an id the app no longer declares is dead weight that
// reads as coverage") by walking `STUDIO_APP.navigation`. Setup cannot be
// walked that way: it is a shell of empty group anchors (ADR-0029 D7) and every
// entry arrives at RUNTIME, so this file has nothing to diff against — which is
// exactly why that file's header says a Setup case there "has to boot
// something", and why `pnpm check:app-nav-i18n` (which does boot) still refuses
// the reverse direction: from one composition a dead key and a
// conditionally-contributed key are indistinguishable (`nav_sso_providers` is
// contributed only when an external IdP is wired). Teaching that gate to
// enumerate conditional contributions — a union-aware gate — was considered and
// deliberately NOT built (#6659's triage): it is a separate maintainer-facing
// call, not a prerequisite for labelling the ids it cannot see.
//
// This file makes no general claim. It pins exactly the ids below, each checked
// ONE BY ONE against a repo-wide grep — `id: '<key>'` returned zero hits for
// each of the first five on `61282f906` (`nav_jwks` on `68a1edb`), against a
// control probe (`nav_webhooks`) that returned five — and each of which has a
// recorded reason to be gone. The last two rows were measured differently,
// and say so:
//
//   nav_approval_processes  the process engine was retired in favour of the
//                           approval flow node (#1408, ADR-0019 P4/P5)
//   nav_verifications       `sys_verification` omits `list` from `apiMethods`
//   nav_device_codes        `sys_device_code` likewise — both are sensitive,
//                           ephemeral secrets, so a browse entry could only
//                           ever render "failed to load" (#2266, and the
//                           comment that records it in
//                           `setup-nav.contributions.ts`)
//   nav_jwks                `sys_jwks` (JWT signing PRIVATE keys) declares
//                           `apiEnabled: false` / `apiMethods: []`, so its list
//                           answers `OBJECT_API_DISABLED` (404). Unlike the two
//                           above this entry EXISTED and was dead for every
//                           persona — `apiAccessDenialFromEnable` is a pure
//                           function of `enable`, so the admin-looking
//                           `requiredPermissions` gate it carried could never
//                           prune it (#7544)
//   nav_metadata            moved to Studio as `nav_metadata_directory` when
//                           the Studio app was split out (482eb67cc)
//   nav_accounts            "Identity Links" (`sys_account`) and "User
//   nav_user_preferences    Preferences" (`sys_user_preference`): per-user
//                           stores, reached from the User record page's
//                           Linked Accounts and Preferences tabs instead
//                           (#23803). The objects still list; this is a menu
//                           decision, not an API one. The grep answers zero
//                           for `nav_user_preferences` but not for
//                           `nav_accounts`, which is also some OTHER app's CRM
//                           entry id (example apps, docs, test fixtures) — so
//                           for that one the grep is no evidence, and the
//                           assertions below are the whole claim.
//   nav_positions           the Setup metadata catalog (ADR-0146 D1, M-1
//   nav_capabilities        ruling A): Setup carries no metadata catalog.
//   nav_permission_sets     The four entries opened the registry types'
//   nav_declared_sharing_   environment-scope lists, which Studio's "All
//     rules                 metadata" area serves now, with the on/off switch
//                           on each item's page; Setup's URLs redirect there.
//                           The first three were plugin-security's, the last
//                           plugin-sharing's; both depend on this package, so
//                           the declaring side is pinned in their own tests.
//                           Measured differently: the grep answers zero for
//                           `nav_capabilities` and `nav_declared_sharing_rules`
//                           but not for the other two, which fixtures and an
//                           ADR still spell, so for those the assertions below
//                           are the whole claim.
//   nav_packaged_automation Setup › Packaged automation (ADR-0146 D11): its
//                           flows half moved into Studio (D4), and its actions
//                           half became its own entry, `nav_packaged_actions`.
//   nav_packaged_actions    Setup › Packaged Actions (objectstack#34724, the
//                           ADR-0146 D4 amendment of 2026-11-17): a packaged
//                           action's switch moved onto the action, in its app
//                           in Studio. Measured differently: the grep answers
//                           zero for `id: 'nav_packaged_actions'`, but the id
//                           is still spelled by this file, the retirement pin
//                           and the QA checklist, so the assertions below are
//                           the whole claim.
//   nav_audit_log_browser   the console's audit browser (`audit:log`), which
//                           `@objectstack/plugin-audit` now contributes under
//                           `nav_audit_logs` ("Audit Log"), the id its
//                           object-list entry carried. That entry is gone: the
//                           `sys_audit_log` list is reached from the browser's
//                           "Open as list" link (#23890). No nav item in the
//                           repository declares the id any more (grep, against
//                           the `nav_sessions` control); the declaring side
//                           is pinned in plugin-audit's
//                           `audit-nav-contribution.test.ts`, since that
//                           package depends on this one and cannot be imported
//                           from here.
//   nav_marketplace_installed  Setup › Installed Apps, contributed by
//                           `@objectstack/cloud-connection`
//                           (`MARKETPLACE_INSTALLED_UI_BUNDLE`): it opened the
//                           package list filtered to marketplace installs, and
//                           retired when Setup's own Packages entry
//                           (`nav_packages`) took its place, every source with a
//                           Source filter on the page (objectstack#36834). The
//                           declaring side is pinned in that package's
//                           `marketplace-installed-ui-entry.pin.test.ts`.
//   nav_approvals_inbox     Setup › Approvals Inbox (`approvals:inbox`): it left
//                           Setup when the navigation was regrouped (epic
//                           #39050, ruling D2); a person decides in the
//                           approvals app. The declaring side is pinned in
//                           plugin-approvals' `nav-contribution.test.ts`.
//   nav_access_directory    Setup › Access & Sharing's directory hub (the four
//   nav_position_holders    tiles), Position Members and Permission Set
//   nav_permission_set_     Grants (objectstack#41584, epic #41276): the group
//     assignment            opens Positions and Permission Sets directly
//                           (`nav_access_positions`, `nav_access_permission_sets`);
//                           who holds a position is its Members tab, who
//                           carries a set its Usage tab. The pages' addresses
//                           still open and redirect there. The last two were
//                           plugin-security's; the declaring side is pinned in
//                           its `people-org-assignment-nav-contribution.test.ts`.
//   nav_organization        Setup › Organization, the active organization's
//                           record (objectstack#48186, ADR-0133 D3 as amended):
//                           its tabs repeated the group's other entries. The
//                           record page and its address stay, and Company
//                           Information links to it. `nav_organizations`, the
//                           list, is a different id and stays.
//
// ---------------------------------------------------------------------------
// What to do when this test goes red
// ---------------------------------------------------------------------------
// It goes red on exactly one event: one of the listed ids comes back. That is not
// automatically wrong — re-adding `nav_verifications`, `nav_device_codes` or
// `nav_jwks` is a deliberate security decision (each requires enabling the read
// on the object first — for `sys_jwks`, opening a data-API read path onto
// private signing-key material, which is why it is the least likely of the
// three), and `nav_approval_processes` could return with a new owner. The rule
// is the ORDER: the declaring nav item comes back first, the label second, and
// the id's line is deleted from `DEAD_SETUP_NAV_IDS` in that same commit. A
// label with no declaring nav item is what this tombstone exists to refuse.

import { describe, it, expect } from 'vitest';
import { SETUP_NAV_CONTRIBUTIONS } from '../setup-nav.contributions.js';
import { en } from './en.js';
import { zhCN } from './zh-CN.js';
import { jaJP } from './ja-JP.js';
import { esES } from './es-ES.js';
import { zhHant } from './zh-Hant.js';
import { ar } from './ar.js';
import { fr } from './fr.js';
import { ptBR } from './pt-BR.js';
import { ru } from './ru.js';
import { de } from './de.js';
import { ko } from './ko.js';

const LOCALES = { en, 'zh-CN': zhCN, 'ja-JP': jaJP, 'es-ES': esES, 'zh-Hant': zhHant, ar, fr, 'pt-BR': ptBR, ru, de, ko } as const;

/** Removed Setup nav ids. Delete a line here only together with its nav item. */
const DEAD_SETUP_NAV_IDS = [
  // The directory hub and the two assignment entries left the Access & Sharing
  // group (objectstack#41584); their addresses redirect to the pages that
  // replaced them.
  'nav_access_directory',
  'nav_accounts',
  'nav_approval_processes',
  // The approvals inbox left Setup's navigation (epic #39050, ruling D2): the
  // approvals app is where a person decides; plugin-approvals' own test pins
  // that no Setup contribution carries the id.
  'nav_approvals_inbox',
  'nav_audit_log_browser',
  'nav_capabilities',
  'nav_declared_sharing_rules',
  'nav_device_codes',
  'nav_jwks',
  'nav_marketplace_installed',
  'nav_metadata',
  'nav_organization',
  'nav_packaged_actions',
  'nav_packaged_automation',
  'nav_permission_set_assignment',
  'nav_permission_sets',
  'nav_position_holders',
  'nav_positions',
  // The "All Settings" entry left the navigation (epic #39050, #39057); its
  // address still opens the settings hub.
  'nav_settings_hub',
  'nav_user_preferences',
  'nav_verifications',
] as const;

describe('removed Setup nav ids stay removed (#6660)', () => {
  for (const [locale, data] of Object.entries(LOCALES)) {
    it(`${locale} carries no label for a removed Setup nav id`, () => {
      const nav = (data.apps?.setup?.navigation ?? {}) as Record<string, { label?: string }>;
      expect(
        DEAD_SETUP_NAV_IDS.filter((id) => id in nav),
        'apps.setup.navigation keys with no declaring nav item — see this file header',
      ).toEqual([]);
    });
  }

  // The other half of the same fact, on the one Setup contributor this package
  // owns. Keeping it here means a re-added nav item cannot quietly restore a
  // label without this ledger being read: both assertions go red together.
  it('SETUP_NAV_CONTRIBUTIONS declares none of them', () => {
    const declared = new Set<string>();
    const walk = (items: unknown[]): void => {
      for (const raw of items) {
        const item = raw as { id?: string; children?: unknown[] };
        if (item?.id) declared.add(item.id);
        if (Array.isArray(item?.children)) walk(item.children);
      }
    };
    for (const contribution of SETUP_NAV_CONTRIBUTIONS) walk(contribution.items);

    // Control: the walk really reads this array, so an empty `declared` cannot
    // pass the assertion below by vacuity.
    expect(declared.has('nav_users'), 'nav_users is contributed here').toBe(true);
    expect(DEAD_SETUP_NAV_IDS.filter((id) => declared.has(id))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The converse case (#6659): a label that must STAY although no boot sees it
// ---------------------------------------------------------------------------
// `pnpm check:app-nav-i18n` boots the real composition and asserts every MERGED
// Setup nav id carries a label in every locale. That is the right shape for the
// eleven contributors whose entries always merge — and it is structurally blind
// to the ones that do not. `@objectstack/plugin-auth` spreads its
// `navigationContributions` in only when `authManager.isSsoWired()` is true
// (`OS_SSO_ENABLED` self-host, or the cloud per-env `planAllowsSso`), so in the
// composition that gate boots, `nav_sso_providers` is never contributed, never
// merged, and therefore never judged. It had no label in ANY of the four
// locales while that gate reported OK, and a deployment with an external IdP
// wired rendered `SSO Providers` in English inside an otherwise translated menu.
//
// So this case is a hand-kept list, exactly like `DEAD_SETUP_NAV_IDS` above and
// for the same reason: one composition cannot decide the question, so a human
// decided it per id. It is deliberately NOT a general union-aware gate — that
// was ruled a separate maintainer-facing call (#6659's triage) and is not built.
//
// Bound worth stating: this file asserts only the LABEL half. The declaring
// contribution lives in `@objectstack/plugin-auth`, which depends on this
// package and so cannot be imported from here — the same import direction that
// puts `check:app-nav-i18n` in `packages/cli`. A grep is what confirms the
// declaring side; on `ea1d9165d` it sits at `auth-plugin.ts:552`.
//
// What to do when this test goes red: it goes red when a label is dropped, or
// when a locale is added to the bundle without translating this id. Both are
// bugs. If the CONTRIBUTION is ever retired, this list loses its entry in the
// same commit that removes the nav item, and the id moves up to
// `DEAD_SETUP_NAV_IDS` — the two lists are the two halves of one ledger.
// `nav_scim_credentials` (#31123) is the same shape: plugin-auth contributes it
// only while SCIM is wired (`authManager.isScimWired()`).
const CONDITIONAL_SETUP_NAV_IDS = ['nav_sso_providers', 'nav_scim_credentials'] as const;

describe('conditionally-contributed Setup nav ids stay labelled (#6659)', () => {
  for (const [locale, data] of Object.entries(LOCALES)) {
    it(`${locale} carries a label for every conditionally-contributed Setup nav id`, () => {
      const nav = (data.apps?.setup?.navigation ?? {}) as Record<string, { label?: string }>;

      // Control: the subtree really resolved, so a missing/renamed
      // `apps.setup.navigation` cannot make the assertion below pass by vacuity
      // (it would instead report every id as unlabelled — which is the point).
      expect(nav.nav_api_keys?.label, 'nav_api_keys anchors this subtree').toBeTruthy();

      expect(
        CONDITIONAL_SETUP_NAV_IDS.filter((id) => !nav[id]?.label),
        'Setup nav ids with no label — no boot-time gate can see these; see this file header',
      ).toEqual([]);
    });
  }
});
