// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shared sidebar button's two pointer-events rules for an
 * `aria-disabled` element, as Tailwind emits them (objectstack#39946).
 *
 * jsdom loads no stylesheet, so without these a row whose classes would stop
 * the mouse still takes a hover in a test, and a tooltip a member can never
 * open by mouse reads as open. With them installed, `user.hover` refuses an
 * element whose computed `pointer-events` is `none`, as the browser does.
 *
 * The `-auto` rule comes FIRST, so a row that carried both classes would read
 * `none`: only a row whose button classes were merged down to `-auto` takes the
 * hover, as in the browser, where the stylesheet's order is not the row's to
 * choose.
 */
const RULES = `
.aria-disabled\\:pointer-events-auto[aria-disabled="true"] { pointer-events: auto; }
.aria-disabled\\:pointer-events-none[aria-disabled="true"] { pointer-events: none; }
`;

/** Install the rules; the returned function removes them. */
export function installSidebarPointerRules(): () => void {
  const style = document.createElement('style');
  style.setAttribute('data-test', 'sidebar-pointer-rules');
  style.textContent = RULES;
  document.head.appendChild(style);
  return () => style.remove();
}
