// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36511 item 6 — the line an item page draws while the AI
 * assistant's unpublished draft is on the item: the page shows that version,
 * Save makes it live together with the page's own edits, and 「放弃 AI 的改动」
 * drops that one item's draft, back to the live version.
 *
 * objectstack#38302 — an item that was never published has no live version to
 * go back to: dropping its draft deletes it. The host says which it is
 * (`published`), and the button's title and the confirm the host asks over an
 * unsaved edit ({@link aiDraftDiscardConfirmUnsaved}) say "deletes it" for an
 * item that has none. A host that cannot tell passes nothing and keeps the
 * live-version wording, as before.
 *
 * The object page carries the same sentence and button inside its own AI line
 * (with its change count and Review); this is the line for the other item
 * pages, drawn the same way.
 */

import * as React from 'react';
import { Sparkles } from 'lucide-react';
import { cn } from '@object-ui/components';
import { t } from '../metadata-admin/i18n.js';

/**
 * The confirm a host asks before the discard drops an unsaved edit with the
 * draft: the live-version wording when the item has a published version (or
 * the host cannot tell), the delete wording when it has none.
 */
export function aiDraftDiscardConfirmUnsaved(locale: string, published: boolean | undefined): string {
  return t(
    published === false ? 'engine.studio.aiDraft.discardConfirmUnsavedUnpublished' : 'engine.studio.aiDraft.discardConfirmUnsaved',
    locale,
  );
}

/**
 * The discard button's title: the live-version wording when the item has a
 * published version (or the host cannot tell), the delete wording when it has none.
 */
export function aiDraftDiscardTitle(locale: string, published: boolean | undefined): string {
  return t(
    published === false ? 'engine.studio.aiDraft.discardTitleUnpublished' : 'engine.studio.aiDraft.discardTitle',
    locale,
  );
}

export function StudioAiDraftNotice({
  locale,
  text,
  published,
  onDiscard,
  busy = false,
  className,
}: {
  locale: string;
  /** The sentence, where the page names what the draft covers; else the item line's own. */
  text?: string;
  /**
   * Whether the item has a published version: `false` = never published, so
   * the discard deletes it; `undefined` = the host cannot tell, read as `true`.
   */
  published?: boolean;
  /** Drop the item's draft; `undefined` draws no button (a read-only item). */
  onDiscard?: () => void;
  busy?: boolean;
  className?: string;
}): React.ReactElement {
  return (
    <div
      role="status"
      data-testid="studio-ai-draft-line"
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-300/70 bg-amber-50 px-3 py-1.5 text-xs dark:border-amber-500/30 dark:bg-amber-500/10',
        className,
      )}
    >
      <span data-testid="studio-ai-draft-notice" className="inline-flex items-center gap-1.5 text-amber-800 dark:text-amber-200">
        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {text ?? t('engine.studio.aiDraft.notice', locale)}
      </span>
      {onDiscard && (
        <button
          type="button"
          data-testid="studio-ai-draft-discard"
          onClick={onDiscard}
          disabled={busy}
          title={aiDraftDiscardTitle(locale, published)}
          className="ml-auto font-medium text-amber-700 hover:underline disabled:opacity-50 dark:text-amber-300"
        >
          {t('engine.studio.aiDraft.discard', locale)}
        </button>
      )}
    </div>
  );
}
