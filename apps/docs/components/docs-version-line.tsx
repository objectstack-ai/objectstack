import { DOCS_VERSION, docsVersionParts } from '@/lib/version';

/**
 * The line above every docs page title: which version the page describes.
 *
 * Plain text in the page, not a banner: it takes its own space in the server
 * HTML, so nothing moves when the page loads, and it cannot be closed. The
 * number links to that exact version on npm, the page that says what an install
 * of it gets.
 */
export function DocsVersionLine() {
  const { before, release, after } = docsVersionParts(DOCS_VERSION);

  return (
    <p className="text-sm text-fd-muted-foreground">
      {before}
      <a
        href={`https://www.npmjs.com/package/@objectstack/spec/v/${release}`}
        className="font-medium text-fd-foreground underline underline-offset-4"
      >
        {release}
      </a>
      {after}
    </p>
  );
}
