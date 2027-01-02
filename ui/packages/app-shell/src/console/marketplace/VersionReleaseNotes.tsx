// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One version's release notes. A text with no marker is drawn whole, as it
 * always was. A text split into parts (`readReleaseNotes`, objectstack#47808)
 * shows what belongs to no part first, then the part for administrators, then
 * the part for developers, each in the reader's language, else in English,
 * else in the first language written. The publisher's words are never
 * translated here: when the reader's language is missing, one line names the
 * languages there are.
 */

import { useObjectTranslation } from '@object-ui/i18n';
import { RELEASE_NOTES_PARTS, readReleaseNotes, type ReleaseNotesBlock } from '@objectstack/spec/marketplace';
import { languageNames } from './EarlierSampleDataPrompt.js';
import { MarkdownText } from './MarkdownText.js';
import { matchingLocales } from './usePackageL10n.js';

/** The titles an author writes for readers that draw none: the page's own say the same. */
const AUTHOR_TITLES = { administrators: 'for administrators', developers: 'for developers' } as const;

const HEADING_MARKS = ['#', '##', '###', '####', '#####', '######'];

/** `text` without a first heading that only repeats the part's title. Any other heading is the author's text. */
function withoutTitle(text: string, titles: readonly string[]): string {
  const end = text.indexOf('\n');
  const first = (end === -1 ? text : text.slice(0, end)).trim();
  const [marks, ...words] = first.split(/\s+/);
  if (!HEADING_MARKS.includes(marks)) return text;
  // `### Title ###`: Markdown draws no closing marks.
  if (/^#+$/.test(words[words.length - 1] ?? '')) words.pop();
  const heading = words.join(' ').toLowerCase();
  return titles.some((title) => title.split(/\s+/).join(' ').toLowerCase() === heading) ? text.slice(first.length).trim() : text;
}

function PartOfNotes({ blocks }: { blocks: ReleaseNotesBlock[] }) {
  const { t, language } = useObjectTranslation();
  const languages = blocks.map((block) => block.language);
  const own = matchingLocales(languages, language)[0];
  const chosen = own ?? matchingLocales(languages, 'en')[0] ?? languages[0];
  const block = blocks.find((candidate) => candidate.language === chosen);
  if (!block) return null;
  const title = block.part === 'administrators'
    ? t('marketplace.detail.notes.administrators')
    : t('marketplace.detail.notes.developers');
  return (
    <section className="space-y-1" data-testid={`release-notes-${block.part}`}>
      <h4 className="text-sm font-medium">{title}</h4>
      {own === undefined && (
        <p className="text-xs text-muted-foreground">
          {t('marketplace.detail.notes.onlyIn', { languages: languageNames(languages, language) })}
        </p>
      )}
      <div lang={block.language} dir="auto">
        <MarkdownText source={withoutTitle(block.text, [title, AUTHOR_TITLES[block.part]])} size="compact" />
      </div>
    </section>
  );
}

export function VersionReleaseNotes({ text }: { text: string | null | undefined }) {
  const source = text?.trim();
  if (!source) return null;
  const { common, blocks } = readReleaseNotes(source);
  if (blocks.length === 0 && !common) return null;
  if (blocks.length === 0) return <MarkdownText source={common} size="compact" className="ps-5" />;
  return (
    <div className="space-y-3 ps-5">
      {common && <MarkdownText source={common} size="compact" />}
      {RELEASE_NOTES_PARTS.map((part) => {
        const own = blocks.filter((block) => block.part === part);
        return own.length > 0 && <PartOfNotes key={part} blocks={own} />;
      })}
    </div>
  );
}
