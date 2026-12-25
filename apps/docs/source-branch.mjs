/**
 * The branch a build's text comes from, and the links that name it.
 *
 * Dependency-free, like `redirects.mjs`: the pages, `next.config.mjs` and
 * `scripts/docs-channel.mjs` all read it.
 */

/** `main` for the next docs, `docs-release/<major>` for the released ones. */
export const sourceBranch = (channel, release) =>
  channel === 'released' ? `docs-release/${release.split('.')[0]}` : 'main';

/**
 * The same text, one link or a whole page, with its links into the parts of
 * `packages/spec` that the docs cite on GitHub moved to `branch`: the reference
 * pages, the schemas and the liveness ledgers.
 *
 * The pages and `reference-redirects.mjs` spell those links with `main`. Read
 * from a release, `main` is a later version of the same file, and nothing on
 * GitHub says so. A release branch holds the release's whole `packages/spec`.
 */
export const onSourceBranch = (text, branch) =>
  text.replace(
    /(https:\/\/github\.com\/objectstack-ai\/objectstack\/(?:blob|tree)\/)main(?=\/packages\/spec\/(?:docs\/references|src|liveness)(?![\w-]))/g,
    `$1${branch}`,
  );
