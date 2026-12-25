import { DOCS_VERSION, type DocsChannel, type DocsVersion } from './version';

/**
 * What this build knows about the docs of the OTHER channel: their address and
 * the title of every page they have. It is what lets a page link to its
 * counterpart, and what lets the released site answer an address that exists
 * only in the next docs with a page that says so.
 *
 * It is a BUILD input, `OS_DOCS_OTHER_CHANNEL_FILE`: a JSON file that
 * `scripts/docs-channel.mjs` writes from git, and that `docs-version-inputs.mjs`
 * hands to Next's `env` as text. No page asks the other site for anything when
 * it is viewed, so an answer here is as old as the last build.
 *
 * A build that is not given the file has no links between the channels, and
 * `next.config.mjs` says so. The deploy workflow always gives it.
 */
export interface OtherChannel {
  channel: DocsChannel;
  /** `https://host`, no trailing slash. */
  origin: string;
  /** Page address -> title, `/docs/...` as this site spells it. */
  pages: Record<string, string>;
}

/** Where the docs start, in both channels. */
const START = '/docs';

export function parseOtherChannel(
  json: string | undefined,
  own: DocsChannel,
): OtherChannel | undefined {
  if (!json) return undefined;
  const other = JSON.parse(json) as OtherChannel;
  if (other.channel === own || !/^https:\/\/[^/]+$/.test(other.origin) || !other.pages) {
    throw new Error(
      `OS_DOCS_OTHER_CHANNEL_FILE does not describe the other channel of a ${JSON.stringify(own)} build. ` +
        `Write it with: node scripts/docs-channel.mjs other --channel ${own} --other-file FILE`,
    );
  }
  return other;
}

/** The link from the page at `url` to the other channel: its counterpart, or the start page. */
export function otherChannelLink(
  other: OtherChannel,
  { channel, release }: DocsVersion,
  url: string,
): { href: string; text: string } {
  const has = Object.hasOwn(other.pages, url);
  const there = channel === 'next' ? release : 'the next version';
  return {
    href: `${other.origin}${has ? url : START}`,
    text: has ? `Read this page for ${there}` : `Docs for ${there}`,
  };
}

/** The title of a page the released site lacks and the next docs have. */
export function nextOnlyTitle(other: OtherChannel | undefined, url: string): string | undefined {
  return other?.channel === 'next' && Object.hasOwn(other.pages, url) ? other.pages[url] : undefined;
}

export const OTHER_CHANNEL = parseOtherChannel(
  process.env.OS_DOCS_OTHER_CHANNEL,
  DOCS_VERSION.channel,
);
