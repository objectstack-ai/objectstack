/**
 * Which version this build of the docs describes: the ONE owner of the channel,
 * the release number and the sentence every surface shows (the line above each
 * page title, the `docs-version` meta tag, the Markdown routes, `/llms.txt` and
 * `/llms-full.txt`).
 *
 * Both values are BUILD inputs, and neither has a default here:
 *
 * - `OS_DOCS_CHANNEL`: `next` (the text describes `main`, which nobody can
 *   install yet) or `released` (it describes the version npm serves as
 *   `latest`). Whoever starts the build says it: the deploy workflow for each of
 *   its two builds, CI for Build Docs. Only the `dev` script fills it in, with
 *   `next`: a preview is of the working tree, and it is never published.
 * - `OS_DOCS_RELEASE`: the latest release. Nobody types it:
 *   `docs-version-inputs.mjs` reads it from the tree being built, or, for the
 *   next docs, from what the deploy workflow read off npm.
 *
 * A build that lacks one fails. It never guesses, because the wrong guess
 * prints "released" over text that no install has.
 *
 * `next.config.mjs` hands both to Next's `env`, which writes them into the
 * bundle. A page rendered after the build (an unknown address) therefore reads
 * the build's values, not the environment of the server that answers.
 */

import { sourceRef } from '../source-ref.mjs';

export type DocsChannel = 'next' | 'released';

export interface DocsVersion {
  channel: DocsChannel;
  /** The latest release, `X.Y.Z`. In the `released` channel, the version described. */
  release: string;
}

export function parseDocsVersion(
  channel: string | undefined,
  release: string | undefined,
): DocsVersion {
  if (channel !== 'next' && channel !== 'released') {
    throw new Error(
      `The docs build was not told which version it describes: OS_DOCS_CHANNEL is ${
        channel ? JSON.stringify(channel) : 'not set'
      }. Set OS_DOCS_CHANNEL=next for the development version (this is what main is), or ` +
        'OS_DOCS_CHANNEL=released for the version npm serves as latest, and build again.',
    );
  }
  if (!release || !/^\d+\.\d+\.\d+$/.test(release)) {
    throw new Error(
      `The docs build has no latest release to name: OS_DOCS_RELEASE is ${
        release ? JSON.stringify(release) : 'not set'
      }, expected X.Y.Z. Do not set it by hand: apps/docs/docs-version-inputs.mjs reads it from ` +
        'packages/spec/CHANGELOG.md, so build through next.config.mjs or import that module first.',
    );
  }
  return { channel, release };
}

/** What a reader sees, split around the release number so a page can link it. */
export function docsVersionParts({ channel, release }: DocsVersion): {
  before: string;
  release: string;
  after: string;
} {
  return channel === 'next'
    ? {
        before: 'These docs describe the development version. The latest release is ',
        release,
        after: '; some of this may not be in your install.',
      }
    : { before: 'This is version ', release, after: ', the latest release.' };
}

/** The same sentence as plain text, for every surface that is not a page. */
export function docsVersionSentence(version: DocsVersion): string {
  const { before, release, after } = docsVersionParts(version);
  return `${before}${release}${after}`;
}

export const DOCS_VERSION = parseDocsVersion(
  process.env.OS_DOCS_CHANNEL,
  process.env.OS_DOCS_RELEASE,
);

/** What this build's text comes from: `main`, or the tag of the release. */
export const SOURCE_REF = sourceRef(DOCS_VERSION.channel, DOCS_VERSION.release);
