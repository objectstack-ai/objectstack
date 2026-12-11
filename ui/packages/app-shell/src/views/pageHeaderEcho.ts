/**
 * The console page header and an authored `page:header` that only repeats it
 * (objectstack#39047).
 *
 * From the phone breakpoint up `PageView` draws the console page header with
 * the page's name (objectstack#36111), and an authored `page:header` is drawn
 * as written, one heading level down. A page whose `page:header` says nothing
 * but the page's own name and a line under it — Setup's 「连接 AI 助手」 and
 * 「云连接」 — therefore showed its name twice, once in the bar and again as
 * the first thing in the body.
 *
 * Such a header is lifted into the console header: the authored component is
 * left out of the body and its subtitle becomes the bar's subtitle. Only a
 * header that carries nothing else qualifies — a title equal to the page's
 * name, an optional subtitle, no other key. A header with actions, a
 * breadcrumb, a different title or a record binding is the author's own
 * composition and stays as written.
 */

import { metadataText } from '../hooks/useNavTargetLabel.js';

const ECHO_KEYS = new Set(['title', 'subtitle']);
const NODE_KEYS = new Set(['type', 'id', 'name', 'properties', 'title', 'subtitle']);

export interface LiftedPageHeader<P> {
  /** The page without the echoing header (the input itself when nothing was lifted). */
  page: P;
  /** The lifted header's subtitle, in the display language; `undefined` when none or nothing lifted. */
  subtitle: string | undefined;
}

function echoedHeader(node: any, pageLabel: string, language: string): { subtitle: string | undefined } | null {
  if (!node || typeof node !== 'object' || node.type !== 'page:header') return null;
  if (Object.keys(node).some((k) => !NODE_KEYS.has(k))) return null;
  const props = node.properties && typeof node.properties === 'object' ? node.properties : {};
  if (Object.keys(props).some((k) => !ECHO_KEYS.has(k))) return null;
  const title = metadataText(props.title ?? node.title, language);
  if (!title || title.trim() !== pageLabel.trim()) return null;
  return { subtitle: metadataText(props.subtitle ?? node.subtitle, language) ?? undefined };
}

/**
 * Lift the ONE authored `page:header` that only echoes the page's name.
 * Looks at the top level of each region only; more than one candidate, or
 * none, leaves the page as it is.
 */
export function liftEchoedPageHeader<P>(page: P, pageLabel: string, language: string): LiftedPageHeader<P> {
  const regions: any[] = Array.isArray((page as any)?.regions) ? (page as any).regions : [];
  let hit: { region: number; index: number; subtitle: string | undefined } | null = null;
  for (let r = 0; r < regions.length; r += 1) {
    const components: any[] = Array.isArray(regions[r]?.components) ? regions[r].components : [];
    for (let i = 0; i < components.length; i += 1) {
      const echo = echoedHeader(components[i], pageLabel, language);
      if (!echo) continue;
      if (hit) return { page, subtitle: undefined };
      hit = { region: r, index: i, subtitle: echo.subtitle };
    }
  }
  if (!hit) return { page, subtitle: undefined };
  const nextRegions = regions
    .map((region, r) =>
      r === hit!.region
        ? { ...region, components: region.components.filter((_: unknown, i: number) => i !== hit!.index) }
        : region,
    )
    // A region the header was alone in would draw an empty band.
    .filter((region, r) => r !== hit!.region || region.components.length > 0);
  return { page: { ...(page as any), regions: nextRegions }, subtitle: hit.subtitle };
}
