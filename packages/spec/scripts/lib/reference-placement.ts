// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where each category's generated reference pages are published: on the docs
 * site, or as plain markdown in this repository.
 *
 * ## Why two places
 *
 * The docs site carried a generated property table for every module of the
 * spec. The maintainer ruled (on the docs-content audit, decision card for the
 * deploy-size work; ruling record 7240383685)
 * 「只撤平台和接口类,留编写类」: the reference pages an app
 * AUTHOR reads — data, UI, automation, security, AI — stay on the site; the
 * platform and wire-contract namespaces below leave it. Their readers write
 * plugins or integrate with the wire protocol, have the package installed, and
 * read the same table just as well on GitHub, which renders a plain `.md` table.
 * The site stops paying for two hundred-odd prerendered pages per deploy.
 *
 * So the generator keeps producing every page, from the same JSON Schema walk,
 * and this module decides only WHERE a category's pages go and how a link
 * between two pages is spelled once the two can sit in different places.
 *
 * ## The one list
 *
 * `REPO_REFERENCE_CATEGORIES` is the single declaration. Everything else is
 * derived from it or from the pages the generator writes: the repo folder's
 * contents, the docs site's permanent redirects (`apps/docs/redirects.mjs`
 * walks the folder this module names), and the link spelling below. Moving a
 * category back onto the site is deleting its name here and regenerating.
 */

/** The categories whose pages are published as repo markdown, not site pages. */
export const REPO_REFERENCE_CATEGORIES: ReadonlySet<string> = new Set([
  'api',
  'identity',
  'integration',
  'kernel',
  'marketplace',
  'qa',
  'shared',
  'studio',
  'system',
]);

/** Repo-relative folder the repo-published pages are written to. */
export const REPO_REFERENCES_REL = 'packages/spec/docs/references';

/** The page a category folder opens on GitHub, and the folder's own overview. */
export const REPO_INDEX_FILE = 'README.md';

/** The repository the GitHub links below point into, on its default branch. */
export const REPO_WEB_ROOT = 'https://github.com/objectstack-ai/objectstack';
export const REPO_BLOB_BASE = `${REPO_WEB_ROOT}/blob/main/${REPO_REFERENCES_REL}`;
export const REPO_TREE_BASE = `${REPO_WEB_ROOT}/tree/main/${REPO_REFERENCES_REL}`;

/**
 * The docs site's origin, for links FROM a repo page back to the site. Must
 * equal `DOCS_SITE_ORIGIN` in `apps/docs/redirects.mjs`; `check:docs-redirects`
 * holds the two equal, and this module's folder and repository equal
 * `apps/docs/reference-redirects.mjs`'s.
 */
export const DOCS_SITE_ORIGIN = 'https://objectstack.ai';

export type Placement = 'site' | 'repo';

export function placementOf(category: string): Placement {
  return REPO_REFERENCE_CATEGORIES.has(category) ? 'repo' : 'site';
}

/** Where the page being rendered lives — the "from" side of every link on it. */
export interface LinkOrigin {
  placement: Placement;
  /** The page's own category; a repo page links a sibling by bare file name. */
  category: string;
  /**
   * The file (without `.md`) that holds `#anchor` of repo page `category/slug`,
   * when that page was split into parts (`splitRepoPage`); undefined keeps the
   * page's own file. Absent, every link lands on the page's own file.
   */
  partOf?: (category: string, slug: string, anchor: string) => string | undefined;
}

const REFERENCE_ROUTE = /^\/docs\/references\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?\/?$/;

/**
 * Spell one `/docs/...` link target for a page published at `from`.
 *
 * - a reference page that stays on the site: unchanged from a site page, the
 *   site's absolute URL from a repo page;
 * - a reference page published in the repo: the GitHub URL from a site page,
 *   a relative `.md` path from a repo page (GitHub resolves it on the same
 *   branch the reader is viewing);
 * - any other docs page: unchanged from a site page, absolute from a repo page.
 *
 * The `#anchor` is carried over untouched. The generator's anchors are the
 * schema name lowercased (`anchorFor` in `format-type.ts`), which is also what
 * GitHub derives from the `## SchemaName` heading, so a deep link lands on the
 * same section in either place.
 */
export function spellDocsLink(target: string, from: LinkOrigin): string {
  const hashAt = target.indexOf('#');
  const route = hashAt === -1 ? target : target.slice(0, hashAt);
  const anchor = hashAt === -1 ? '' : target.slice(hashAt);

  const m = route.match(REFERENCE_ROUTE);
  if (m && placementOf(m[1]) === 'repo') {
    const [, category, slug] = m;
    const part = slug && anchor ? from.partOf?.(category, slug, anchor.slice(1)) : undefined;
    const file = slug ? `${part ?? slug}.md` : REPO_INDEX_FILE;
    if (from.placement === 'repo') {
      return `${category === from.category ? '' : `../${category}/`}${file}${anchor}`;
    }
    return slug ? `${REPO_BLOB_BASE}/${category}/${file}${anchor}` : `${REPO_TREE_BASE}/${category}${anchor}`;
  }

  return from.placement === 'repo' ? `${DOCS_SITE_ORIGIN}${target}` : target;
}

/**
 * Rewrite every docs-site link on a rendered page for where the page lives.
 *
 * The page body is rendered once, with site routes (`/docs/...`) — the shape
 * every renderer in this folder already produces — and this pass respells the
 * targets. Two spellings carry a target: a markdown link `](/docs/...)` and a
 * JSX attribute `href="/docs/..."`. Fenced code blocks are left alone; a link
 * inside one is example text, not navigation.
 */
export function placeDocsLinks(markdown: string, from: LinkOrigin): string {
  let inFence = false;
  return markdown
    .split('\n')
    .map(line => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return line
        .replace(/\]\((\/docs\/[^)\s]*)\)/g, (_, t: string) => `](${spellDocsLink(t, from)})`)
        .replace(/href="(\/docs\/[^"\s]*)"/g, (_, t: string) => `href="${spellDocsLink(t, from)}"`);
    })
    .join('\n');
}

/** One entry of a category's declared page list: a page slug, or a `---Section---` separator. */
export interface RepoCategoryReadmeInput {
  category: string;
  /** The category's title (`CATEGORIES` in `build-docs.ts`). */
  title: string;
  /** The page's H1 — what the site used as the page title. */
  heading: string;
  /** The declared page list, separators included — the list a site `meta.json` would carry. */
  pages: readonly string[];
  /** The sidebar label of one page. */
  label: (slug: string) => string;
  /** The page's source file, repo-relative, or undefined for the `misc` bucket. */
  source: (slug: string) => string | undefined;
  /** The "do not edit" line, from `generated-output.ts`. */
  banner: string;
}

/**
 * A repo category's `README.md` — what GitHub shows when a reader opens the
 * folder, and the target the old `/docs/references/<category>` URL redirects
 * to. It lists the SAME declared pages the site's card grid listed, grouped
 * under the same section headings the sidebar used.
 */
export function renderRepoCategoryReadme(input: RepoCategoryReadmeInput): string {
  let md = `# ${input.heading}\n\n`;
  md += input.banner;
  md += `The protocol schemas of the ${input.category} layer of ObjectStack, importable from \`@objectstack/spec/${input.category}\`.\n\n`;
  md += `These reference pages are generated from the Zod sources in \`packages/spec/src/${input.category}/\` and kept in\n`;
  md += `the repository rather than on the docs site (${DOCS_SITE_ORIGIN}/docs/references lists the modules that\n`;
  md += `stay there).\n\n`;
  let open = false;
  for (const entry of input.pages) {
    const section = entry.match(/^---(.+)---$/);
    if (section) {
      md += `${open ? '\n' : ''}## ${section[1]}\n\n`;
      open = true;
      continue;
    }
    const source = input.source(entry);
    md += `- [${input.label(entry)}](${entry}.md)${source ? ` — \`${source}\`` : ''}\n`;
    open = true;
  }
  return md;
}

export interface RepoRootReadmeCategory {
  category: string;
  title: string;
  blurb: string;
  pages: number;
}

/** The folder's own `README.md`: which modules live here, and why. */
export function renderRepoRootReadme(categories: readonly RepoRootReadmeCategory[], banner: string): string {
  let md = `# Platform and wire-contract references\n\n`;
  md += banner;
  md += `Generated property references for the \`@objectstack/spec\` modules that plugin authors and integrators read:\n`;
  md += `the wire protocol, the kernel and plugin contracts, and the platform's own configuration. Each page lists a\n`;
  md += `module's schemas with their keys, types, defaults and descriptions, generated from the Zod sources by\n`;
  md += `\`packages/spec/scripts/build-docs.ts\`.\n\n`;
  md += `The references an app author reads (data, UI, automation, security, AI) are on the docs site at\n`;
  md += `${DOCS_SITE_ORIGIN}/docs/references. The installed \`@objectstack/spec\` package carries the same schemas as\n`;
  md += `Zod sources and JSON Schema, at the version your project uses.\n\n`;
  md += `| Module | Pages | Description |\n`;
  md += `| :--- | ---: | :--- |\n`;
  for (const c of [...categories].sort((a, b) => a.category.localeCompare(b.category))) {
    md += `| [${c.title}](${c.category}/${REPO_INDEX_FILE}) | ${c.pages} | ${c.blurb.replace(/\|/g, '\\|')} |\n`;
  }
  return md;
}


/**
 * The largest page GitHub was measured to render, in bytes of markdown, with
 * margin. Measured on this branch's first push: a 158 KB page renders as a
 * document; the 349 KB `api/protocol` page was served as source
 * (`richTextTruncated: true`), i.e. a wall of pipes no one can read as a table.
 * A repo page over this budget is split into parts at schema boundaries.
 */
export const REPO_PAGE_BYTE_BUDGET = 150_000;

/** The file name of part `n` (2 and up) of a split page; part 1 keeps the page's own name. */
export const repoPartSlug = (slug: string, n: number) => (n === 1 ? slug : `${slug}.part-${n}`);

/** Whether a repo file name is a continuation part, not a page of its own (`apps/docs` skips these). */
export const isRepoPartFile = (file: string) => /\.part-\d+\.md$/.test(file);

export interface RepoPagePart {
  /** File name without `.md`. */
  slug: string;
  markdown: string;
  /** The schema anchors (`anchorFor`, without its `#`) whose sections this part holds. */
  anchors: string[];
}

/**
 * Split a repo page that GitHub would not render into parts it will.
 *
 * The cut points are the page's own schema sections (`## <SchemaName>`, one per
 * schema, in render order), so no table is ever cut; everything above the first
 * section stays in part 1. Parts are packed greedily up to `budget`; a single
 * section larger than the budget is a part of its own. Part 1 gains a list of
 * every part with the schemas in it, so an old deep link that lands on part 1
 * still reaches its section in one click.
 */
export function splitRepoPage(
  page: { slug: string; markdown: string; schemaNames: readonly string[] },
  anchorOf: (schemaName: string) => string,
  budget = REPO_PAGE_BYTE_BUDGET,
): RepoPagePart[] {
  const size = (s: string) => Buffer.byteLength(s, 'utf8');
  if (size(page.markdown) <= budget) {
    return [{ slug: page.slug, markdown: page.markdown, anchors: page.schemaNames.map(anchorOf) }];
  }

  const starts = page.schemaNames.map(name => {
    const at = page.markdown.indexOf(`\n## ${name}\n`);
    if (at === -1) throw new Error(`splitRepoPage: no "## ${name}" section on ${page.slug}`);
    return { name, at: at + 1 };
  });
  for (let i = 1; i < starts.length; i++) {
    if (starts[i].at <= starts[i - 1].at) throw new Error(`splitRepoPage: sections of ${page.slug} are not in render order`);
  }
  const head = page.markdown.slice(0, starts[0]?.at ?? page.markdown.length);
  const sections = starts.map((s, i) => ({
    name: s.name,
    text: page.markdown.slice(s.at, i + 1 < starts.length ? starts[i + 1].at : page.markdown.length),
  }));

  const title = (page.markdown.match(/^# (.+)$/m) ?? [, page.slug])[1];
  const banner = page.markdown.match(/^<!--.*-->$/m)?.[0] ?? '';

  // Greedy packing. What each part adds above its sections is reserved up front,
  // with room to spare: part 1 the parts list (one link per schema), every later
  // part its own heading and the line back to part 1.
  const partsListReserve =
    200 + page.schemaNames.reduce((n, name) => n + 2 * name.length + page.slug.length + 24, 0);
  const partHeadReserve = 2 * size(title) + size(banner) + page.slug.length + 160;
  const groups: Array<typeof sections> = [[]];
  let used = size(head) + partsListReserve;
  for (const section of sections) {
    const current = groups[groups.length - 1];
    if (current.length > 0 && used + size(section.text) > budget) {
      groups.push([]);
      used = partHeadReserve;
    }
    groups[groups.length - 1].push(section);
    used += size(section.text);
  }

  const n = groups.length;
  const partsList =
    `> This reference is split into ${n} files, each small enough for GitHub to show as a document.\n\n` +
    groups
      .map((g, i) => {
        const file = `${repoPartSlug(page.slug, i + 1)}.md`;
        const links = g.map(s => `[${s.name}](${i === 0 ? '' : file}#${anchorOf(s.name)})`).join(', ');
        return `- Part ${i + 1}: ${links}`;
      })
      .join('\n') +
    '\n\n';

  // The list goes right after the title and banner, ahead of the module description.
  const headEnd = banner ? head.indexOf(banner) + banner.length + 1 : head.indexOf('\n') + 1;
  const part1Head = `${head.slice(0, headEnd)}\n${partsList}${head.slice(headEnd).replace(/^\n+/, '')}`;

  return groups.map((g, i) => {
    const slug = repoPartSlug(page.slug, i + 1);
    const body = g.map(s => s.text).join('');
    const markdown =
      i === 0
        ? `${part1Head}${body}`
        : `# ${title} (part ${i + 1} of ${n})\n\n${banner ? `${banner}\n\n` : ''}` +
          `> Part ${i + 1} of [${title}](${page.slug}.md), which lists every part.\n\n---\n\n${body}`;
    return { slug, markdown, anchors: g.map(s => anchorOf(s.name)) };
  });
}
