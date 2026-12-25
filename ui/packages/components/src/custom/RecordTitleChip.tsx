/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * RecordTitleChip — the canonical "record header chip" rendered at the
 * top of every record detail page (icon | title | favourite star |
 * objectLabel | copy-id).
 *
 * Shared between:
 *   - `page:header` renderer (`@object-ui/components`) when wrapped in a
 *     `RecordContext`, so custom Lightning-style Page schemas get the
 *     same visual chip as the default detail view.
 *   - `DetailView` in `@object-ui/plugin-detail` (Track 3) once the
 *     monolith is decomposed.
 *
 * Intentionally lightweight — no summary-chip strip, no inline-edit
 * toolbar, no record-prev/next nav. Those continue to live in
 * `DetailView`. The chip is the smallest visual unit shared between
 * the two code paths so we can close the parity gap right now without
 * blocking on the larger DetailView extraction.
 */

import React from 'react';
import { Star, StarOff, Copy, Check, ArrowUpRight } from 'lucide-react';
import { Button } from '../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../ui/tooltip';
import { useObjectTranslation } from '@object-ui/i18n';
import { cn } from '../lib/utils';

export interface RecordTitleChipProps {
  /** Resolved title text (already interpolated against the record). */
  title: string;
  /**
   * Drawn inside the `<h1>` in place of `title`'s text when given
   * (objectui#13216): `page:header` passes the declared `nameField`'s value
   * drawn through its widget's face, which may name the value only after it
   * has read a label. `title` is still required and is still the plain-text
   * title; a caller that passes no node draws exactly what it drew before.
   */
  titleNode?: React.ReactNode;
  /** Optional icon node (object icon, e.g. <Lucide /> or an emoji). */
  icon?: React.ReactNode;
  /** Object label shown beneath the title (e.g. "Lead"). */
  objectLabel?: string;
  /**
   * Host-injected, optional (objectui#13385): a note about the object label,
   * e.g. how the object is managed ("Managed by the identity provider"). When
   * given with `objectLabel`, the label becomes a focusable tooltip trigger
   * showing "<objectLabel> · <note>", and the note is the label's accessible
   * description. Absent, the label draws exactly as before.
   */
  objectLabelNote?: string;
  /** Record identifier shown next to the object label with a copy button. */
  resourceId?: string;
  /** Hide the copy-id button (default: shown when `resourceId` is given). */
  showCopyId?: boolean;
  /** Controlled favourite state. When omitted, the chip manages its own. */
  isFavorite?: boolean;
  /**
   * Called when the favourite star is toggled. The star draws exactly when
   * this is given: a star with nothing to call would store nothing.
   */
  onToggleFavorite?: (next: boolean) => void;
  /**
   * The record is a favorite starred in another app (objectstack#39945): the
   * star draws lit, and its press opens 「已收藏于 X」 with 「在 X 中打开」 and
   * 「取消收藏」 in place of the toggle, so a press never stars it a second
   * time nor moves it. Read only where the star draws (`onToggleFavorite`).
   */
  favoriteElsewhere?: RecordTitleChipFavoriteElsewhere | null;
  /** Extra classes for the outer flex column. */
  className?: string;
  /** Optional inline action node rendered after the title (e.g. badges). */
  inlineExtras?: React.ReactNode;
}

/** What the star offers for a record starred in another app. */
export interface RecordTitleChipFavoriteElsewhere {
  /** The owning app's display name, the X of 「已收藏于 X」. */
  appLabel: string;
  /** 「在 X 中打开」. */
  onOpen: () => void;
  /** 「取消收藏」: removes the one favorite, in every app. */
  onRemove: () => void;
}

/**
 * Keeps a tip of this chip closed when a dialog, and not the person, puts the
 * focus on its trigger (objectstack#43962). A dialog that opens focuses its
 * first control, and in a page that starts with a record header that is the
 * copy-id button: its tip then lay over the title, and took the first Escape
 * from the dialog. Such a focus comes from outside the dialog, while a person's
 * Tab moves it from one control of the dialog to the next, so that still opens
 * the tip, and so does hover. Radix skips its own `onFocus` (the open) when
 * this one prevents the default; the focus itself stays.
 */
function keepTipClosedOnDialogOpen(event: React.FocusEvent<HTMLElement>) {
  const dialog = event.currentTarget.closest('[role="dialog"], [role="alertdialog"]');
  if (dialog && !dialog.contains(event.relatedTarget)) event.preventDefault();
}

/**
 * The lit star of a record starred in another app, and the small popover its
 * press opens: the owning app's name and its two choices.
 */
const FavoriteElsewhereStar: React.FC<{ elsewhere: RecordTitleChipFavoriteElsewhere }> = ({ elsewhere }) => {
  const { t } = useObjectTranslation();
  const [open, setOpen] = React.useState(false);
  const title = t('common.starredInApp', { defaultValue: 'Starred in {{app}}', app: elsewhere.appLabel });
  const item =
    'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild onFocus={keepTipClosedOnDialogOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 sm:min-h-0 sm:min-w-0"
              aria-label={title}
              data-favorite-elsewhere=""
            >
              <Star className="h-4 w-4 fill-yellow-400 text-yellow-400" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
      <PopoverContent align="start" className="w-56 p-1" data-testid="favorite-elsewhere-popover">
        <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">{title}</p>
        <button
          type="button"
          data-testid="favorite-elsewhere-open"
          className={item}
          onClick={() => { setOpen(false); elsewhere.onOpen(); }}
        >
          <ArrowUpRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {t('common.openInApp', { defaultValue: 'Open in {{app}}', app: elsewhere.appLabel })}
          </span>
        </button>
        <button
          type="button"
          data-testid="favorite-elsewhere-remove"
          className={item}
          onClick={() => { setOpen(false); elsewhere.onRemove(); }}
        >
          <StarOff className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <span>{t('common.unstar', { defaultValue: 'Remove from favorites' })}</span>
        </button>
      </PopoverContent>
    </Popover>
  );
};

export const RecordTitleChip: React.FC<RecordTitleChipProps> = ({
  title,
  titleNode,
  icon,
  objectLabel,
  objectLabelNote,
  resourceId,
  showCopyId = true,
  isFavorite: isFavoriteProp,
  onToggleFavorite,
  favoriteElsewhere,
  className,
  inlineExtras,
}) => {
  const { t } = useObjectTranslation();
  const [internalFav, setInternalFav] = React.useState(false);
  const [idCopied, setIdCopied] = React.useState(false);
  const isFavorite = isFavoriteProp ?? internalFav;
  const objectLabelNoteId = React.useId();

  const handleToggleFavorite = React.useCallback(() => {
    const next = !isFavorite;
    if (onToggleFavorite) onToggleFavorite(next);
    if (isFavoriteProp === undefined) setInternalFav(next);
  }, [isFavorite, isFavoriteProp, onToggleFavorite]);

  const handleCopyId = React.useCallback(() => {
    if (!resourceId) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard) {
        void navigator.clipboard.writeText(resourceId);
      }
      setIdCopied(true);
      setTimeout(() => setIdCopied(false), 1500);
    } catch {
      /* clipboard unavailable — silent no-op */
    }
  }, [resourceId]);

  const favLabel = isFavorite
    ? t('detail.removeFromFavorites')
    : t('detail.addToFavorites');
  const copyLabel = idCopied ? t('detail.copied') : t('detail.copyRecordId');

  return (
    <TooltipProvider>
      <div className={cn('flex flex-col min-w-0', className)}>
        <div className="flex items-baseline gap-2 flex-wrap">
          {icon && (
            <span className="text-muted-foreground shrink-0 self-center" aria-hidden>
              {icon}
            </span>
          )}
          <h1 className="text-xl sm:text-2xl font-bold truncate">{titleNode ?? title}</h1>
          {objectLabel && !objectLabelNote && (
            <span className="text-xs font-medium tracking-wide text-muted-foreground/70 shrink-0">
              {objectLabel}
            </span>
          )}
          {/* objectui#13385 — the label with a host note: focusable, so the
              tooltip opens on keyboard focus as on hover, and described by
              the note (an `sr-only` sibling, so the description is there
              whether or not the tooltip is open). */}
          {objectLabel && objectLabelNote && (
            <>
              <Tooltip>
                <TooltipTrigger asChild onFocus={keepTipClosedOnDialogOpen}>
                  <span
                    tabIndex={0}
                    aria-describedby={objectLabelNoteId}
                    data-object-label-note=""
                    className="text-xs font-medium tracking-wide text-muted-foreground/70 shrink-0 cursor-help rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {objectLabel}
                  </span>
                </TooltipTrigger>
                <TooltipContent className="max-w-xs">
                  {objectLabel} · {objectLabelNote}
                </TooltipContent>
              </Tooltip>
              <span id={objectLabelNoteId} className="sr-only">
                {objectLabelNote}
              </span>
            </>
          )}
          {showCopyId && resourceId && (
            <Tooltip>
              <TooltipTrigger asChild onFocus={keepTipClosedOnDialogOpen}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-5 w-5 min-h-[44px] min-w-[44px] shrink-0 text-muted-foreground/50 hover:text-foreground sm:min-h-0 sm:min-w-0"
                  onClick={handleCopyId}
                  aria-label={copyLabel}
                >
                  {idCopied ? (
                    <Check className="h-3 w-3 text-green-600" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{copyLabel}</TooltipContent>
            </Tooltip>
          )}
          {onToggleFavorite && favoriteElsewhere && (
            <FavoriteElsewhereStar elsewhere={favoriteElsewhere} />
          )}
          {onToggleFavorite && !favoriteElsewhere && (
            <Tooltip>
              <TooltipTrigger asChild onFocus={keepTipClosedOnDialogOpen}>
                <Button
                  variant="ghost"
                  size="icon"
                  // A phone's tap target, as the copy-id button beside it.
                  className="h-6 w-6 min-h-[44px] min-w-[44px] shrink-0 sm:min-h-0 sm:min-w-0"
                  onClick={handleToggleFavorite}
                  aria-label={favLabel}
                  aria-pressed={isFavorite}
                >
                  <Star
                    className={cn(
                      'h-4 w-4',
                      isFavorite
                        ? 'fill-yellow-400 text-yellow-400'
                        : 'text-muted-foreground',
                    )}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{favLabel}</TooltipContent>
            </Tooltip>
          )}
          {inlineExtras}
        </div>
      </div>
    </TooltipProvider>
  );
};

export default RecordTitleChip;
