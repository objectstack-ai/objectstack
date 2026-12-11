// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { createElement, type ReactNode } from 'react';

/**
 * `react-router-dom`'s `Link` for the tests that mock the router module
 * (objectstack#39802): the catalog card's title is a real link, and a mock
 * that serves only `useNavigate` / `useParams` has no `Link` to render it.
 * An anchor carrying the target as its `href`, so a test can read where the
 * card goes.
 */
export function Link({ to, children, ...rest }: { to: string; children?: ReactNode } & Record<string, unknown>) {
  return createElement('a', { href: to, ...rest }, children);
}
