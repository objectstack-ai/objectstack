import { defineSetupNavSuite } from './helpers/setup-nav-39060';

/**
 * Live e2e: the Setup navigation regrouped by the Setup epic
 * (objectstack#39050; #39053, #39057, #39058) as each role is shown it, at
 * desktop width (objectstack#39060). The phone half is
 * `setup-nav-39060-phone.spec.ts`; both run the cases of
 * `helpers/setup-nav-39060.ts`, which says where each role and each
 * expectation is read from.
 *
 * Per role (the platform administrator and the auditor):
 * - the groups it is shown, in the ruled order, and the entries its gates
 *   allow and withhold;
 * - a group it closes stays closed after a reload, and one it opens stays open
 *   (objectstack#39054: the choice is remembered per user, app and group);
 * - the command palette finds a renamed entry by its old name and shows the
 *   group path and the old name (objectstack#39052, #39055, #39057).
 *
 * The department administrator the card names is not driven: no definition
 * of the role exists on `main`.
 *
 * In `test:e2e:live:nightly` (the nightly `live` tier, run by
 * `examples/app-showcase/test/console-live-specs.live.test.ts`), not the
 * required `:ci` allowlist.
 */

defineSetupNavSuite('desktop');
