/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * ColumnPage — the frame of a hand-built column page (ADR-0167 D1, D3, D7;
 * objectstack#41436).
 *
 * A console page that has no page metadata (a Setup settings page, a
 * metadata admin page) takes the posture of the page type it stands in for
 * (ADR-0167 D1). A settings or landing page stands in for a column page, so
 * it is drawn the way the page renderer draws a `utility` / `home` / `app`
 * page (`ui/packages/components/src/renderers/layout/page.tsx`):
 *
 *   [icon] Name                                    [actions...] | [group]   ← the 48px bar
 *   ┌──────────── centred column, 720px (960px with a table) ────────────┐
 *   │ Title (the page's one `h1`, `.page-title`: 24px, 20px on a phone)  │
 *   │ crumb › description (14px, muted)                                  │
 *   │ the page's content                                                 │
 *   └────────────────────────────────────────────────────────────────────┘
 *
 * - The bar is the console page header in its column posture: the page's
 *   name as LOCATION, plain text and never a heading, the page's actions and
 *   the shell's button group on the right. It is sticky, so it names the page
 *   once the title has scrolled away (ADR-0167 D3, "The bar").
 * - The title is the page's one `h1`, drawn first in the column by the same
 *   `.page-title` stylesheet rule the page renderer uses. No page writes an
 *   `h1` of its own (ADR-0167 D3, "A hand-built column page").
 * - A phone draws no bar (ADR-0167 D7): the title is the page's only name,
 *   and the page's actions sit in a row under its description, so the title
 *   keeps the column's whole width.
 * - A record list is a toolbar page and does not use this frame: Setup's
 *   list pages keep the console page header's Setup posture (ADR-0167 D1).
 *
 * The page's width is the page's to declare, the way a metadata page's is
 * derived from its blocks: `960` when the page holds a table, `720` (the
 * default) for a form.
 */

import * as React from 'react';
import { cn } from '@object-ui/components';
import { usePhoneViewport } from '../hooks/usePhoneViewport.js';
import { PageHeader, PageHeaderRefresh, PageTitle, type ConsolePageHeaderProps } from './PageHeader.js';

/** The two widths of a column's content box (ADR-0167 D2): a form, a table. */
export type ColumnPageWidth = 720 | 960;

/**
 * Props of {@link ColumnPage}. The header's own props (`title`, `subtitle`,
 * `icon`, `iconTile`, `badge`, `breadcrumb`, `refresh`, `actions`,
 * `foldedActions`, `comments`, `accentColor`) mean what they mean on the
 * console page header; the frame places them.
 */
export interface ColumnPageProps
  extends Omit<ConsolePageHeaderProps, 'posture' | 'sticky' | 'compactBelow' | 'className' | 'data-testid'> {
  /** The column's content box: `720` for a form (default), `960` when the page holds a table. */
  width?: ColumnPageWidth;
  /** The page's content, drawn in the column under the title. */
  children?: React.ReactNode;
  /** Classes of the box that holds `children` (spacing between the page's sections). */
  bodyClassName?: string;
  /** Drawn after the column, outside it: a bar sticky to the bottom of the pane. */
  footer?: React.ReactNode;
  /** Additional className applied to the outer container. */
  className?: string;
  /** The outer container's test id. */
  'data-testid'?: string;
}

/**
 * The frame of a hand-built column page: the 48px bar from 768px up, then the
 * centred column holding the page's `h1`, its description and its content.
 */
export function ColumnPage({
  title,
  subtitle,
  icon,
  iconTile,
  badge,
  breadcrumb,
  refresh,
  actions,
  foldedActions,
  comments,
  accentColor,
  width = 720,
  children,
  bodyClassName,
  footer,
  className,
  'data-testid': testId,
}: ColumnPageProps) {
  const phone = usePhoneViewport();
  const description = breadcrumb || subtitle ? (
    <p className="text-sm leading-sm-prose text-muted-foreground" data-testid="column-page-description">
      {breadcrumb}
      {subtitle}
    </p>
  ) : null;

  return (
    <div className={cn('min-h-full', className)} data-testid={testId} data-page-column={width}>
      {!phone && (
        <PageHeader
          title={title}
          icon={icon}
          iconTile={iconTile}
          refresh={refresh}
          actions={actions}
          foldedActions={foldedActions}
          comments={comments}
          accentColor={accentColor}
          posture="column"
          sticky
        />
      )}
      {/* ADR-0167 D7 — 16px side padding below 768px, 24px from 768px up;
          the column's content box is 720px or 960px (`max-w-180` /
          `max-w-240`, 45rem / 60rem), as on a metadata column page. */}
      <div className="w-full p-4 md:p-6">
        <div className={cn('mx-auto w-full space-y-6', width === 960 ? 'max-w-240' : 'max-w-180')}>
          <div className="space-y-1" data-page-title-block="">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {/* ADR-0167 D3 — the page's one `h1`, first in the column. */}
              <PageTitle className="page-title min-w-0 break-words text-foreground">{title}</PageTitle>
              {badge}
            </div>
            {description}
            {phone && (refresh || actions || foldedActions) ? (
              <PhoneActions refresh={refresh} actions={foldedActions ?? actions} />
            ) : null}
          </div>
          <div className={bodyClassName}>{children}</div>
        </div>
      </div>
      {footer}
    </div>
  );
}

/**
 * A phone draws no bar (ADR-0167 D7), so the page's actions sit in a row
 * under its title and description: the refresh icon, then the folded face
 * when the page offers one (a phone's column is too narrow for the unfolded
 * one), else the actions.
 */
function PhoneActions({
  refresh,
  actions,
}: {
  refresh: ConsolePageHeaderProps['refresh'];
  actions: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-2" data-testid="column-page-actions">
      {refresh ? <PageHeaderRefresh refresh={refresh} /> : null}
      {actions}
    </div>
  );
}
