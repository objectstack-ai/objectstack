import { defineSetupNavSuite } from './helpers/setup-nav-39060';

/**
 * Live e2e: the Setup navigation regrouped by the Setup epic
 * (objectstack#39050; #39053, #39057, #39058) as each role is shown it, at
 * phone width (objectstack#39060). On a phone the app's menu is the app's
 * home page (objectstack#35881), and the command palette opens from the
 * bottom bar's search button. The desktop half is `setup-nav-39060.spec.ts`;
 * both run the cases of `helpers/setup-nav-39060.ts`.
 *
 * In `test:e2e:live:nightly` (the nightly `live` tier, run by
 * `examples/app-showcase/test/console-live-specs.live.test.ts`), not the
 * required `:ci` allowlist.
 */

defineSetupNavSuite('phone');
