import { readFileSync } from 'node:fs';

/**
 * The two build inputs `lib/version.ts` reads, as an environment map.
 *
 * Plain Node, like `redirects.mjs`, because `next.config.mjs` and
 * `scripts/build-llms-full.mjs` both need it before anything is bundled. It
 * judges nothing: `lib/version.ts` refuses a missing or malformed value.
 *
 * ## Where the latest release comes from
 *
 * The first `## X.Y.Z` heading of `packages/spec/CHANGELOG.md` in the tree being
 * built. `changeset version` writes that heading in the Version Packages PR, so
 * the number moves with the release and nobody edits it here. Prerelease
 * headings (`## 20.0.0-next.1`) are skipped, which is why this is not
 * `packages/spec/package.json`: during a prerelease its `version` is one npm
 * does not serve as `latest`.
 *
 * The heading lands when the Version Packages PR merges and npm has the version
 * when that release's publish job finishes, so a docs build in between names a
 * release that is minutes to hours early.
 */
const CHANGELOG = new URL('../../packages/spec/CHANGELOG.md', import.meta.url);

/** The first plain `X.Y.Z` heading of a changesets changelog, or `undefined`. */
export function latestReleaseIn(changelog) {
  return /^## (\d+\.\d+\.\d+)\s*$/m.exec(changelog)?.[1];
}

export function docsVersionInputs(env = process.env) {
  const inputs = {
    OS_DOCS_CHANNEL: env.OS_DOCS_CHANNEL,
    OS_DOCS_RELEASE: latestReleaseIn(readFileSync(CHANGELOG, 'utf8')),
  };
  // A key without a value is left out: Next's `env` and `process.env` would
  // each turn it into the text "undefined".
  return Object.fromEntries(Object.entries(inputs).filter(([, value]) => value));
}
