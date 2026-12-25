import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { Card, Cards } from 'fumadocs-ui/components/card';
import { DocsVersionLine } from '@/components/docs-version-line';
import type { OtherChannel } from '@/lib/other-channel';
import { DOCS_VERSION } from '@/lib/version';

/**
 * What the released site answers at an address that exists only in the next
 * docs: a page that says so and leads there, not a bare 404. The address may be
 * in a link that somebody wrote while reading the next docs.
 */
export function NextOnlyPage({ url, title, other }: { url: string; title: string; other: OtherChannel }) {
  return (
    <DocsPage toc={[]} footer={{ enabled: false }}>
      <DocsVersionLine url={url} />
      <DocsTitle>{title}</DocsTitle>
      <DocsDescription>
        This page is not part of version {DOCS_VERSION.release}. It is new in the next version, which is not
        released yet.
      </DocsDescription>
      <DocsBody>
        <Cards>
          <Card
            href={`${other.origin}${url}`}
            external={false}
            title="Read it in the next version"
            description="Some of what it describes may not be in your install."
          />
          <Card
            href="/docs"
            title={`Docs for ${DOCS_VERSION.release}`}
            description="Start from the latest release."
          />
        </Cards>
      </DocsBody>
    </DocsPage>
  );
}
