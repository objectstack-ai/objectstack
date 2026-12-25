import { OTHER_CHANNEL, otherChannelLink } from '@/lib/other-channel';
import { DOCS_VERSION, docsVersionParts } from '@/lib/version';

const LINK = 'font-medium text-fd-foreground underline underline-offset-4';

/**
 * The line above every docs page title: which version the page describes.
 *
 * Plain text in the page, not a banner: it takes its own space in the server
 * HTML, so nothing moves when the page loads, and it cannot be closed. The
 * number links to that exact version on npm, the page that says what an install
 * of it gets. The line ends with the way to the other channel: this same page
 * there, or that channel's start page when it has no such page.
 */
export function DocsVersionLine({ url }: { url: string }) {
  const { before, release, after } = docsVersionParts(DOCS_VERSION);
  const link = OTHER_CHANNEL && otherChannelLink(OTHER_CHANNEL, DOCS_VERSION, url);

  return (
    <p className="text-sm text-fd-foreground/70">
      {before}
      <a
        href={`https://www.npmjs.com/package/@objectstack/spec/v/${release}`}
        className={LINK}
      >
        {release}
      </a>
      {after}
      {link && (
        <>
          {' '}
          <a href={link.href} className={LINK}>
            {link.text}
          </a>
        </>
      )}
    </p>
  );
}
