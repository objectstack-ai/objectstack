/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import React from 'react';
import { Link } from 'react-router-dom';
import { isServerPath } from '@object-ui/core';

export type NavTargetLinkProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  /** The same-tab address: a console route, or a server path. */
  to: string;
  ref?: React.Ref<HTMLAnchorElement>;
};

/**
 * A same-tab link to a menu target: a router `Link` for a console route, a
 * plain `<a href>` (a full-page load) for a server path (`isServerPath` from
 * `@object-ui/core`, the url action's rule; objectstack#40204).
 *
 * For every surface that draws a menu target's address as a link: the
 * `nav:menu` block, the design-mode menu, the search results page and the
 * favourites rows (a pinned `url` entry keeps its href). Handed to the router,
 * a server path resolves inside the console and shows 「页面不存在」. A
 * new-tab (`external`) address is not this component's: its caller draws
 * `target="_blank"` as before.
 */
export function NavTargetLink({ to, ...rest }: NavTargetLinkProps) {
  if (isServerPath(to)) return <a href={to} {...rest} />;
  return <Link to={to} {...rest} />;
}
