/**
 * What a build's text comes from, and the links that name it.
 *
 * Dependency-free, like `redirects.mjs`: the pages, `next.config.mjs` and
 * `scripts/docs-channel.mjs` all read it.
 */

/** The tag of the release for the released docs, `main` for a build of `main`. */
export const sourceRef = (channel, release) => (channel === 'released' ? `@objectstack/spec@${release}` : 'main');

/**
 * The same text, one link or a whole page, with its links into the parts of
 * `packages/spec` that the docs cite on GitHub moved to `ref`: the reference
 * pages, the schemas and the liveness ledgers.
 *
 * The pages and `reference-redirects.mjs` spell those links with `main`. Read
 * from a release, `main` is a later version of the same file, and nothing on
 * GitHub says so.
 */
export const onSourceRef = (text, ref) =>
  text.replace(
    /(https:\/\/github\.com\/objectstack-ai\/objectstack\/(?:blob|tree)\/)main(?=\/packages\/spec\/(?:docs\/references|src|liveness)(?![\w-]))/g,
    `$1${ref}`,
  );
