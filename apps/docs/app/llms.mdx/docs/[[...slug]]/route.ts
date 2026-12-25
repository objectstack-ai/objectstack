import { getLLMText, source } from '@/lib/source';
import { nextOnlyTitle, OTHER_CHANNEL } from '@/lib/other-channel';
import { DOCS_VERSION, docsVersionSentence } from '@/lib/version';
import { notFound } from 'next/navigation';

export const revalidate = false;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug?: string[] }> },
) {
  const { slug } = await params;
  const page = source.getPage(slug);
  if (page) return markdown(await getLLMText(page));

  const url = ['/docs', ...(slug ?? [])].join('/');
  const title = nextOnlyTitle(OTHER_CHANNEL, url);
  if (!title) notFound();
  return markdown(
    `# ${title}\n\n> ${docsVersionSentence(DOCS_VERSION)}\n\n` +
      `This page is not part of version ${DOCS_VERSION.release}. It is new in the next version, ` +
      `which is not released yet: ${OTHER_CHANNEL?.origin}${url}.mdx`,
  );
}

const markdown = (body: string) =>
  new Response(body, { headers: { 'Content-Type': 'text/markdown' } });

export function generateStaticParams() {
  return source.generateParams();
}
