/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The view/download affordance a `file` value renders (objectui#9161).
 *
 * A read-only `file` field used to render a NAME and nothing else: the cell
 * renderer a record-detail page resolves showed a localized COUNT for a
 * multi-value field and a bare filename for a single one, `FileField`'s
 * `readonly` branch showed one bare `<span>` per file, and the edit-state row
 * showed a filename beside a delete button. A file that uploaded successfully
 * was therefore unreachable from the product's own UI, while the backend read
 * path, the signing endpoint and the signed URL itself all answered 200.
 *
 * Nothing new is fetched to fix that. `readFileValue` already resolves every
 * stored form to a URL — the expanded value's own `url`, or the stable
 * `/api/v1/storage/files/:id` endpoint derived from a bare `sys_file` id, which
 * 302-redirects to a freshly-signed short-lived URL on every request. This
 * module only turns that URL into one anchor, so every surface that renders a
 * file value renders the SAME affordance instead of three near-copies.
 *
 * ⛔ A value that resolves to no URL renders as plain TEXT, never as an anchor
 * with an empty `href` — the ruling objectui#8490 made for `email` / `url` /
 * `phone` ("nothing to link to, no link"), applied to this family. That branch
 * is decided HERE, once, and each call site hands in the text it already drew
 * as `fallback`; the three surfaces keep their own typography without any of
 * them re-deciding when a link is safe.
 *
 * A plain click on the link opens the file in the page, in the shared
 * `FilePreviewDialog` (objectstack#36442); a modified click (a new tab, a new
 * window) and the keyboard's context menu keep the link's own behaviour, and
 * the dialog itself offers the download and the new tab.
 *
 * ⛔ Deliberately NOT re-exported from the package barrel. It is an internal
 * detail shared by two modules, not published surface — `@object-ui/fields`
 * exports exactly what it exported before this card.
 */
import React from 'react';
import { cn, FileTypeIcon } from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { Lock } from 'lucide-react';
import type { FileValueView } from './file-value.js';
import { usePermissions } from '@object-ui/permissions';
import { FilePreviewDialog } from './FilePreviewDialog.js';
import { FilePreviewHostContext } from './filePreviewHost.js';

/**
 * The translated label and hint for a file the reader may not open
 * (objectui#12339): a value that arrived as the refused marker
 * `{ id, metadataRefused: true }` carries no name of its own, and drawing the
 * generic `fields.file.fileFallback` for it would read as an ordinary file.
 */
export function useRestrictedFileText(): { label: string; hint: string } {
  const { t } = useObjectTranslation();
  return {
    label: t('fields.file.restricted', { defaultValue: 'Restricted file' }),
    hint: t('fields.file.restrictedHint', {
      defaultValue: 'You do not have access to the details of this file',
    }),
  };
}

/**
 * The restricted state of one file value (`view.metadataRefused`): a lock
 * and the translated "Restricted file" label instead of a name, and ⛔ no
 * thumbnail — no MIME type was served, so there is nothing to decide one on.
 *
 * It stays an anchor to the view's id-derived URL: whether this reader may
 * download the file is the download endpoint's own decision, and it may
 * answer `403 FILE_DOWNLOAD_DENIED`. The accessible name is the visible
 * label; the hint rides on `title`.
 *
 * `compact` draws the lock alone, for a cell or tile that has no room for
 * the label — the label then becomes the anchor's `aria-label`.
 */
export function RestrictedFileAffordance({
  view,
  className,
  compact = false,
  icon = true,
}: {
  view: FileValueView;
  className?: string;
  compact?: boolean;
  /** Suppressed where the row already draws its own icon to the left. */
  icon?: boolean;
}): React.ReactElement {
  const { label, hint } = useRestrictedFileText();
  const href = view.url?.trim();
  const body = (
    <>
      {(icon || compact) && <Lock className="size-3 shrink-0" aria-hidden="true" />}
      {!compact && <span className="truncate">{label}</span>}
    </>
  );
  const classes = cn(
    'inline-flex min-w-0 max-w-full items-center gap-1 align-middle text-muted-foreground',
    className,
  );
  if (!href) {
    return (
      <span
        className={classes}
        title={hint}
        data-slot="file-restricted"
        {...(compact ? { role: 'img', 'aria-label': label } : {})}
      >
        {body}
      </span>
    );
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={hint}
      onClick={(e) => e.stopPropagation()}
      data-slot="file-restricted"
      aria-label={compact ? label : undefined}
      className={cn(classes, 'hover:text-foreground hover:underline')}
    >
      {body}
    </a>
  );
}

/**
 * One file: a keyboard-reachable view/download link when it resolves, and the
 * caller's own `fallback` text when it does not.
 *
 * The anchor's accessible name is the file NAME, carried as its link text, so
 * this needs no `aria-label` and therefore no new translation key — the name
 * itself already comes off the i18n channel at every call site (a value that
 * carries no name of its own falls back to `fields.file.fileFallback`).
 *
 * `target="_blank"` + `rel="noopener noreferrer"` mirrors `UrlCellRenderer`,
 * and the click is `stopPropagation`-guarded so opening a file from inside a
 * grid row does not also trigger row navigation — the same guard
 * `ImageCellRenderer` puts on its thumbnail.
 *
 * ⛔ No `download` attribute: whether the browser views the file inline or
 * saves it is the storage endpoint's decision, signed into the
 * `content-disposition` it returns. Forcing one of the two here would override
 * a choice the platform already makes per file.
 */
export function FileValueAffordance({
  view,
  fallback,
  className,
  icon = true,
}: {
  view: FileValueView;
  /**
   * What to draw when the value resolves to no URL. Required rather than
   * defaulted: every call site already had a text rendering of its own, and a
   * default here would quietly replace one of them.
   */
  fallback: React.ReactNode;
  className?: string;
  /** Suppressed where the row already draws its own icon or thumbnail. */
  icon?: boolean;
}): React.ReactElement {
  const [previewing, setPreviewing] = React.useState(false);
  const host = React.useContext(FilePreviewHostContext);
  const restricted = usePermissions().fileDownloadsRestricted === true;
  // A file the reader may not open draws its own state, never the fallback
  // name as though it were an ordinary file (objectui#12339).
  if (view.metadataRefused) {
    return <RestrictedFileAffordance view={view} className={className} icon={icon} />;
  }
  // Trimmed, because whitespace is not a destination: a value of `'   '`
  // reaches `readFileValue`'s string arm and comes back as a "URL", and an
  // anchor built on it is precisely the dead affordance this module refuses.
  const href = view.url?.trim();
  if (!href) return <>{fallback}</>;
  const name = view.name;
  const item = { id: view.id, name, url: href, mimeType: view.mimeType, size: view.size };
  // The link followed as a link (a new tab) stays in the host's own page where
  // this person may not download, or the screen is marked (objectstack#46121).
  const pageHref = restricted || host?.marked ? host?.pageHref(item) : undefined;

  return (
    <>
    <a
      href={pageHref ?? href}
      target="_blank"
      rel="noopener noreferrer"
      title={name}
      onClick={(e) => {
        e.stopPropagation();
        // A plain click previews in the page; a modified one is the browser's.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        setPreviewing(true);
      }}
      data-slot="file-download-link"
      className={cn(
        'inline-flex min-w-0 max-w-full items-center gap-1 align-middle text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 hover:underline',
        className,
      )}
    >
      {icon && <FileTypeIcon mimeType={view.mimeType} name={name} className="size-3" />}
      <span className="truncate">{name}</span>
    </a>
    {previewing && (
      // The dialog keeps its own clicks from the grid row or card this link
      // sits in (it stops them at its content), as the link stops its own.
      <FilePreviewDialog
        files={[item]}
        index={0}
        open
        onOpenChange={(open) => !open && setPreviewing(false)}
      />
    )}
    </>
  );
}
