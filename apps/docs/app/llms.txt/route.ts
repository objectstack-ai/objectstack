import { source } from '@/lib/source';
import { DOCS_VERSION, docsVersionSentence } from '@/lib/version';

export const revalidate = false;

export async function GET() {
  const lines: string[] = [];
  lines.push('# Documentation');
  lines.push('');
  lines.push(`> ${docsVersionSentence(DOCS_VERSION)}`);
  lines.push('');
  for (const page of source.getPages()) {
    lines.push(`- [${page.data.title}](${page.url}): ${page.data.description}`);
  }
  return new Response(lines.join('\n'));
}
