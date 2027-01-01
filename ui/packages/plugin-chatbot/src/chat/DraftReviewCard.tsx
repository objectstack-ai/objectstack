/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The drafts an ask turn saved, drawn under the answer from the turn's
 * `data-draft-review` part (`DraftReviewListSchema` in `@objectstack/spec/ai`).
 *
 * One row per draft: its label (or name), its type, the door's verdict as a
 * badge (will publish, N problems, or verdict withheld) and a Review link to
 * the draft's own review in Studio. The rows are grouped by package, in save
 * order, and each package carries one "Review and publish" link to its Changes
 * drawer. `omitted` is shown as "+N more".
 *
 * With a host `onPublishDraft`, a row also carries a Publish button: one
 * click publishes that one draft as the person signed in, pinned to the
 * version the turn saved (`version`, sent as the publish's `draftVersion`), so
 * a draft changed since the turn is refused as a conflict and nothing is
 * published. Publish is offered only on a row with a `version` and a
 * `publishable` verdict; any other row shows it disabled with the reason, and
 * is published in Studio through the links. Each click's result stays on its
 * row: published, refused with the platform's code and sentence, or changed
 * since the turn. A click the person took back (`cancelled`) leaves none. The
 * agent is given no publish: the click is the person's.
 * Nothing is discarded from the card. It receives only the list
 * `extractDraftReview` lifted and draws it as it is.
 */
import * as React from 'react';
import { Badge, cn } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { CheckIcon, FileClockIcon } from 'lucide-react';
import type { DraftReviewItemParsed, DraftReviewListParsed } from '@objectstack/spec/ai';
import { groupDraftsByPackage } from './draftReviewGroups';

/**
 * What one Publish click did, as the host's `onPublishDraft` reports it.
 * `conflict` is the draft pin's refusal (`409 METADATA_CONFLICT`): the draft
 * changed after the turn saved it, and nothing was published. `refused` is
 * any other refusal, carried as the platform stated it, so the card shows it
 * instead of hiding it. `cancelled` is the person's own no to a question the
 * host asked first: nothing was sent, and the row offers Publish again.
 */
export type DraftReviewPublishResult =
  | { kind: 'published' }
  | { kind: 'conflict' }
  | { kind: 'cancelled' }
  | { kind: 'refused'; code?: string; message?: string };

/** A row's Publish state: in flight, or the last click's result. */
type RowPublishState = { kind: 'publishing' } | Exclude<DraftReviewPublishResult, { kind: 'cancelled' }>;

/** Why a row offers no Publish, or `null` when it does. */
type PublishBlock = 'noVersion' | 'withheld' | 'refusals' | null;

function publishBlock(draft: DraftReviewItemParsed): PublishBlock {
  if (!draft.version) return 'noVersion';
  if (!draft.verdict) return 'withheld';
  if (!draft.verdict.publishable) return 'refusals';
  return null;
}

/** The results of the card's Publish clicks, by {@link rowKey}. */
export type DraftPublishStates = Readonly<Record<string, RowPublishState>>;

/** One row's key: a draft is unique by package, type and name, and a result is that of the version it was clicked for. */
const rowKey = (draft: DraftReviewItemParsed, turn = '') =>
  [turn, draft.package, draft.type, draft.name, draft.version ?? ''].join('\u0000');

export interface DraftReviewCardProps {
  /** The turn's draft review list, as `extractDraftReview` read it. */
  review: DraftReviewListParsed;
  /**
   * The host's in-app navigation to a review route (a Console path such as
   * `/studio/<package>/data?changes=review`). Absent, a link is an ordinary
   * anchor and a click loads the address.
   */
  onOpenReviewLink?: (path: string) => void;
  /** The anchor href for a review route, e.g. with the router's basename joined. Absent, the path itself. */
  reviewLinkHref?: (path: string) => string;
  /**
   * Publish one listed draft as the signed-in person, pinned to its `version`
   * (the publish body's `draftVersion`), and report what happened. Called only
   * for a row that carries a `version` and a `publishable` verdict. Absent,
   * the card offers no Publish and every draft is published in Studio.
   */
  onPublishDraft?: (draft: DraftReviewItemParsed) => Promise<DraftReviewPublishResult>;
  className?: string;
}

/** A plain left click goes through the host's navigation; a modified or middle click keeps the browser's own. */
function isPlainLeftClick(event: React.MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

const LINK_CLASS =
  'shrink-0 rounded-sm font-medium text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** The drafts the turn saved, with their verdicts and Studio review links. */
export function DraftReviewCard(props: DraftReviewCardProps) {
  const publishes = React.useState<DraftPublishStates>({});
  return <HeldDraftReviewCard {...props} publishes={publishes} />;
}

/**
 * The card with its publish results held by the chat (objectstack#45717): a
 * redraw of the thread gives the answer another id and mounts the card anew, and
 * a draft already published must not be offered again. `turn` keeps one turn's
 * results apart from another's.
 */
export function HeldDraftReviewCard({
  review,
  onOpenReviewLink,
  reviewLinkHref,
  onPublishDraft,
  className,
  publishes: [publishStates, setPublishStates],
  turn,
}: DraftReviewCardProps & {
  publishes: readonly [DraftPublishStates, React.Dispatch<React.SetStateAction<DraftPublishStates>>];
  turn?: string;
}) {
  const { t } = useObjectTranslation();
  const titleId = React.useId();
  const groups = groupDraftsByPackage(review.drafts);

  const publish = async (draft: DraftReviewItemParsed) => {
    if (!onPublishDraft || publishBlock(draft)) return;
    const key = rowKey(draft, turn);
    setPublishStates((prev) => ({ ...prev, [key]: { kind: 'publishing' } }));
    let result: DraftReviewPublishResult;
    try {
      result = await onPublishDraft(draft);
    } catch (error) {
      // A host that throws instead of reporting: shown as a refusal, never swallowed.
      const raw = error as { code?: unknown; message?: unknown } | null | undefined;
      result = {
        kind: 'refused',
        ...(typeof raw?.code === 'string' ? { code: raw.code } : {}),
        ...(typeof raw?.message === 'string' ? { message: raw.message } : {}),
      };
    }
    setPublishStates((prev) => {
      if (result.kind !== 'cancelled') return { ...prev, [key]: result };
      const { [key]: _asked, ...rest } = prev;
      return rest;
    });
  };

  const publishControl = (draft: DraftReviewItemParsed, shown: string) => {
    if (!onPublishDraft) return null;
    const state = publishStates[rowKey(draft, turn)];
    if (state?.kind === 'published') {
      return (
        <span className="inline-flex items-center gap-0.5 font-medium text-foreground" data-testid="draft-review-publish-result" data-result="published">
          <CheckIcon className="size-3" aria-hidden="true" />
          {t('chatbot.draftReview.published', { defaultValue: 'Published' })}
        </span>
      );
    }
    if (state?.kind === 'conflict') {
      return (
        <span className="text-destructive" role="status" data-testid="draft-review-publish-result" data-result="conflict">
          {t('chatbot.draftReview.publishConflict', { defaultValue: 'Changed since this turn, not published. Review it in App Studio.' })}
        </span>
      );
    }
    const block = publishBlock(draft);
    const publishing = state?.kind === 'publishing';
    const blockReason =
      block === 'noVersion'
        ? t('chatbot.draftReview.publishInStudio', { defaultValue: 'Publish this draft in App Studio.' })
        : block === 'withheld'
          ? t('chatbot.draftReview.publishNeedsVerdict', { defaultValue: 'No verdict was read for this draft, so it cannot be published here.' })
          : block === 'refusals'
            ? t('chatbot.draftReview.publishBlocked', { defaultValue: 'Fix the problems before publishing.' })
            : undefined;
    return (
      <>
        {state?.kind === 'refused' ? (
          <span className="text-destructive" role="status" data-testid="draft-review-publish-result" data-result="refused" data-code={state.code}>
            {state.code && state.message
              ? t('chatbot.draftReview.publishRefusedCode', {
                  code: state.code,
                  message: state.message,
                  defaultValue: 'Not published ({{code}}): {{message}}',
                })
              : state.message || state.code
                ? t('chatbot.draftReview.publishRefused', {
                    message: state.message || state.code,
                    defaultValue: 'Not published: {{message}}',
                  })
                : t('chatbot.draftReview.publishRefusedBare', { defaultValue: 'Not published.' })}
          </span>
        ) : null}
        <button
          type="button"
          className={cn(LINK_CLASS, 'disabled:cursor-not-allowed disabled:text-muted-foreground disabled:no-underline')}
          disabled={!!block || publishing}
          title={blockReason}
          aria-label={
            blockReason
              ? `${t('chatbot.draftReview.publishAria', { name: shown, defaultValue: 'Publish the draft {{name}}' })}. ${blockReason}`
              : t('chatbot.draftReview.publishAria', { name: shown, defaultValue: 'Publish the draft {{name}}' })
          }
          data-testid="draft-review-publish"
          data-block={block ?? undefined}
          onClick={() => void publish(draft)}
        >
          {publishing
            ? t('chatbot.draftReview.publishing', { defaultValue: 'Publishing…' })
            : t('chatbot.draftReview.publish', { defaultValue: 'Publish' })}
        </button>
      </>
    );
  };

  const link = (path: string, text: string, ariaLabel: string, testId: string) => (
    <a
      href={reviewLinkHref ? reviewLinkHref(path) : path}
      className={LINK_CLASS}
      aria-label={ariaLabel}
      data-testid={testId}
      onClick={
        onOpenReviewLink
          ? (event) => {
              if (!isPlainLeftClick(event)) return;
              event.preventDefault();
              onOpenReviewLink(path);
            }
          : undefined
      }
    >
      {text}
    </a>
  );

  const verdictBadge = (draft: DraftReviewItemParsed) => {
    if (!draft.verdict) {
      const reason = draft.verdictWithheld?.message ?? draft.verdictError?.message;
      return (
        <Badge variant="outline" className="text-muted-foreground" title={reason} data-testid="draft-review-verdict" data-verdict="withheld">
          {t('chatbot.draftReview.verdictWithheld', { defaultValue: 'Verdict withheld' })}
        </Badge>
      );
    }
    if (draft.verdict.publishable) {
      return (
        <Badge variant="secondary" data-testid="draft-review-verdict" data-verdict="publishable">
          {t('chatbot.draftReview.willPublish', { defaultValue: 'Will publish' })}
        </Badge>
      );
    }
    const count = draft.verdict.refusals.length;
    return (
      <Badge variant="destructive" data-testid="draft-review-verdict" data-verdict="refused">
        {t('chatbot.draftReview.problems', { count, defaultValue: count === 1 ? '{{count}} problem' : '{{count}} problems' })}
      </Badge>
    );
  };

  return (
    <section
      className={cn('not-prose mb-4 rounded-lg border bg-muted/20 p-3 text-xs', className)}
      aria-labelledby={titleId}
      data-testid="draft-review-card"
    >
      <div id={titleId} className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
        <FileClockIcon className="size-3.5 shrink-0" aria-hidden="true" />
        {t('chatbot.draftReview.title', { defaultValue: 'Drafts saved in this turn' })}
      </div>
      <p className="mb-2 text-muted-foreground">
        {onPublishDraft
          ? t('chatbot.draftReview.hintPublish', { defaultValue: 'Nothing is published yet. Publish a draft here, or review the drafts in App Studio.' })
          : t('chatbot.draftReview.hint', { defaultValue: 'Nothing is published yet. Review the drafts and publish them in App Studio.' })}
      </p>
      <div className="flex flex-col gap-3">
        {groups.map((group) => (
          <div key={group.name} className="min-w-0" data-testid="draft-review-package">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="min-w-0 break-all font-medium text-muted-foreground">
                {t('chatbot.draftReview.package', { name: group.name, defaultValue: 'Package {{name}}' })}
              </span>
              {link(
                group.changes,
                t('chatbot.draftReview.reviewAndPublish', { defaultValue: 'Review and publish' }),
                t('chatbot.draftReview.reviewAndPublishAria', {
                  name: group.name,
                  defaultValue: 'Review and publish the drafts of package {{name}} in App Studio',
                }),
                'draft-review-changes-link',
              )}
            </div>
            <ul className="flex flex-col divide-y rounded-md border bg-background">
              {group.drafts.map((draft) => {
                const shown = draft.label ?? draft.name;
                return (
                  <li
                    key={`${draft.type}:${draft.name}`}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 py-1.5"
                    data-testid="draft-review-row"
                  >
                    <span className="min-w-0 flex-1 basis-32">
                      <span className="block truncate font-medium text-foreground" title={shown}>{shown}</span>
                      <span className="block truncate text-muted-foreground" title={draft.type}>{draft.type}</span>
                    </span>
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {verdictBadge(draft)}
                      {draft.verdict && draft.verdictRead === 'save' ? (
                        <span className="text-muted-foreground" data-testid="draft-review-verdict-at-save">
                          {t('chatbot.draftReview.checkedAtSave', { defaultValue: 'checked when saved' })}
                        </span>
                      ) : null}
                      {link(
                        draft.review.item,
                        t('chatbot.draftReview.review', { defaultValue: 'Review' }),
                        t('chatbot.draftReview.reviewAria', { name: shown, defaultValue: 'Review the draft {{name}} in App Studio' }),
                        'draft-review-item-link',
                      )}
                      {publishControl(draft, shown)}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {review.omitted ? (
          <div className="text-muted-foreground" data-testid="draft-review-omitted">
            {t('chatbot.draftReview.more', { count: review.omitted, defaultValue: '+{{count}} more' })}
          </div>
        ) : null}
      </div>
    </section>
  );
}
