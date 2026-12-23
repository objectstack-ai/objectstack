// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * BookPreview — visualises a `book` metadata record's navigation spine
 * (ADR-0046 §6). A book is the *spine* of a table of contents: an ordered
 * set of groups (sections) plus identity and access. It deliberately does
 * NOT store its members — membership is **derived** at render time from a
 * rule on each group (`include` glob/tag) plus per-doc `order`/`group`.
 *
 * The derived doc set isn't in the draft: the server resolves it from the
 * current docs (`GET /meta/book/:name/tree`), and it resolves the PUBLISHED
 * book. So each group card shows one of two things, and says which:
 *
 *   - the documents the server lists in the group, when the group's membership
 *     (`include`, `package`, `pages`) is the published one (`baseline`);
 *   - the authored rule and `pages`, when it is not: a new book, a new group,
 *     an edited rule. No documents are claimed for those until a publish.
 *
 * A group is called empty only when the tree was read and lists it empty,
 * never while the read is pending or after it failed.
 *
 * Drafts can be incomplete or invalid (validation may be in progress), so
 * every field is read defensively and we degrade to a hint rather than throw.
 */

import * as React from 'react';
import {
  BookOpen,
  FolderTree,
  FileText,
  ExternalLink,
  Loader2,
  Globe,
  Lock,
  Building2,
  Tag,
  Minus,
  MoreHorizontal,
  Package,
} from 'lucide-react';
import type { ResolvedBook, ResolvedEntry } from '@objectstack/spec/system';
import type { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { useAdapter } from '@object-ui/react';
import type { MetadataPreviewProps } from '../preview-registry.js';
import { t as tr, tFormat } from '../i18n.js';
import { PreviewShell, PreviewErrorBoundary, PreviewEmptyState } from './PreviewShell.js';
import { withNodes } from './row-nodes.js';

type Audience = 'org' | 'public' | { permissionSet: string } | { systemPermission: string } | undefined;
type Include = string | { tag: string } | undefined;

interface PageNode {
  /** A bare doc name, the `---` separator, or the `...` rest marker. */
  literal?: string;
  doc?: string;
  href?: string;
  label?: string;
  badge?: string;
  icon?: string;
}

interface Group {
  key: string;
  label: string;
  order?: number;
  include?: Include;
  package?: string;
  pages?: PageNode[];
}

/**
 * Normalise an untrusted `groups` array into a defensively-typed shape.
 * `noKey` is the designer's word for a group authored with a label and no key
 * (`engine.bookPreview.noKey`, in the preview's locale — objectui#10862).
 */
function normalizeGroups(raw: unknown, noKey: string): Group[] {
  if (!Array.isArray(raw)) return [];
  const groups = raw
    .map((g: any, i: number): { g: Group; i: number } | null => {
      if (!g || typeof g !== 'object') return null;
      const key = String(g.key ?? '').trim();
      const label = String(g.label ?? key ?? '').trim();
      if (!key && !label) return null;
      return {
        g: {
          key: key || noKey,
          label: label || key || '(unnamed)',
          order: typeof g.order === 'number' ? g.order : undefined,
          include: normalizeInclude(g.include),
          package: typeof g.package === 'string' ? g.package : undefined,
          pages: normalizePages(g.pages),
        },
        i,
      };
    })
    .filter((x): x is { g: Group; i: number } => x !== null);
  // Mirror the resolver's ordering: by `order` then authored index (stable).
  return groups
    .sort((a, b) => (a.g.order ?? 0) - (b.g.order ?? 0) || a.i - b.i)
    .map((x) => x.g);
}

function normalizeInclude(raw: unknown): Include {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && typeof (raw as any).tag === 'string') {
    return { tag: (raw as any).tag };
  }
  return undefined;
}

function normalizePages(raw: unknown): PageNode[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .map((n: any): PageNode | null => {
      if (typeof n === 'string') return { literal: n };
      if (n && typeof n === 'object') {
        return {
          doc: typeof n.doc === 'string' ? n.doc : undefined,
          href: typeof n.href === 'string' ? n.href : undefined,
          label: typeof n.label === 'string' ? n.label : undefined,
          badge: typeof n.badge === 'string' ? n.badge : undefined,
          icon: typeof n.icon === 'string' ? n.icon : undefined,
        };
      }
      return null;
    })
    .filter((x): x is PageNode => x !== null);
}

/**
 * The package the page is bound to: `?package=`, with the list's `all` scope
 * folded away, as the item page reads it for its own writes. A book name is
 * unique only within a package (ADR-0048), so the tree read names it.
 */
function pagePackage(): string | undefined {
  const id = new URLSearchParams(window.location.search).get('package');
  return id && id !== 'all' ? id : undefined;
}

type TreeState =
  /** No published book to resolve (a new book, or a first draft). */
  | { status: 'unpublished' }
  | { status: 'loading' }
  | { status: 'loaded'; tree: ResolvedBook; packageId: string | undefined }
  | { status: 'failed'; message: string };

/**
 * The tree the server resolves for the published book, through the client the
 * docs viewer reads with. Read again when the published book changes.
 */
function useResolvedTree(name: string, published: Record<string, unknown> | undefined): TreeState {
  const adapter = useAdapter() as ObjectStackAdapter | null;
  const packageId = pagePackage();
  const [state, setState] = React.useState<TreeState>({ status: 'loading' });
  React.useEffect(() => {
    if (!adapter || !name || !published) return;
    let live = true;
    setState({ status: 'loading' });
    adapter
      .getClient()
      .meta.getBookTree(name, packageId ? { packageId } : undefined)
      .then(
        (tree) => live && setState({ status: 'loaded', tree, packageId }),
        (err: unknown) =>
          live && setState({ status: 'failed', message: err instanceof Error ? err.message : String(err) }),
      );
    return () => {
      live = false;
    };
  }, [adapter, name, published, packageId]);
  return name && published ? state : { status: 'unpublished' };
}

/** What decides a group's members, as one comparable value. */
function membershipOf(group: Group): string {
  return JSON.stringify([group.include ?? null, group.package ?? null, group.pages ?? null]);
}

/** What a group card may say about its documents. */
type GroupDocs =
  | { status: 'loading' }
  /** `scoped`: the read named a package, so it speaks for that package's documents only. */
  | { status: 'loaded'; entries: ResolvedEntry[]; scoped: boolean }
  /** The rule takes another package's documents, which the read of this one does not carry. */
  | { status: 'elsewhere'; packageId: string }
  /** The group, or its membership, differs from the published book's. */
  | { status: 'unpublished' }
  /** Nothing is known: the read failed, or its answer does not cover the group. */
  | { status: 'unknown' };

function docsOf(group: Group, publishedGroups: Group[], tree: TreeState): GroupDocs {
  const published = publishedGroups.find((g) => g.key === group.key);
  if (tree.status === 'unpublished' || !published || membershipOf(published) !== membershipOf(group)) {
    return { status: 'unpublished' };
  }
  if (tree.status === 'loading') return { status: 'loading' };
  if (tree.status === 'failed') return { status: 'unknown' };
  // Where some book is gated, the tree leaves out a group with nothing to read in it.
  const entries = tree.tree.groups.find((g) => g.key === group.key)?.entries;
  if (!entries) return { status: 'unknown' };
  if (entries.length === 0 && tree.packageId && group.package && group.package !== tree.packageId) {
    return { status: 'elsewhere', packageId: group.package };
  }
  return { status: 'loaded', entries, scoped: !!tree.packageId };
}

/** A resolved entry as the row the authored `pages` are drawn with. */
function nodeOf(entry: ResolvedEntry): PageNode {
  return entry.separator ? { literal: '---' } : entry;
}

function audienceChip(
  audience: Audience,
  locale: string | undefined,
): { icon: React.ReactNode; label: string; tone: string } {
  if (audience === 'public') {
    return {
      icon: <Globe className="h-3 w-3" />,
      label: tr('engine.bookPreview.audience.public', locale),
      tone: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    };
  }
  if (audience && typeof audience === 'object' && 'permissionSet' in audience && typeof audience.permissionSet === 'string') {
    return {
      icon: <Lock className="h-3 w-3" />,
      label: tFormat('engine.bookPreview.audience.permissionSet', locale, { name: audience.permissionSet }),
      tone: 'text-amber-800 bg-amber-50 border-amber-200',
    };
  }
  // ADR-0046 §6.7 — readers holding the capability, through any permission set.
  if (audience && typeof audience === 'object' && 'systemPermission' in audience && typeof audience.systemPermission === 'string') {
    return {
      icon: <Lock className="h-3 w-3" />,
      label: tFormat('engine.bookPreview.audience.systemPermission', locale, { name: audience.systemPermission }),
      tone: 'text-amber-800 bg-amber-50 border-amber-200',
    };
  }
  // 'org' (default) or absent — inherits the package grant.
  return {
    icon: <Building2 className="h-3 w-3" />,
    label: tr('engine.bookPreview.audience.org', locale),
    tone: 'text-muted-foreground bg-muted/40 border-muted',
  };
}

export function BookPreview({ name, draft, baseline, locale }: MetadataPreviewProps) {
  const d = draft as any;
  const bookName = String(d.name ?? name ?? '').trim();
  const label = String(d.label ?? bookName);
  const description = typeof d.description === 'string' ? d.description : '';
  const slug = typeof d.slug === 'string' ? d.slug : '';
  const noKey = tr('engine.bookPreview.noKey', locale);
  const groups = React.useMemo(() => normalizeGroups(d.groups, noKey), [d.groups, noKey]);
  const publishedGroups = React.useMemo(() => normalizeGroups(baseline?.groups, noKey), [baseline, noKey]);
  const tree = useResolvedTree(name, baseline);
  const aud = audienceChip(d.audience as Audience, locale);

  if (!bookName) {
    return (
      <PreviewShell hint="book">
        <PreviewEmptyState
          icon={<BookOpen className="h-8 w-8 opacity-50" />}
          title={tr('engine.bookPreview.nameTitle', locale)}
          description={tr('engine.bookPreview.nameDescription', locale)}
        />
      </PreviewShell>
    );
  }

  return (
    <PreviewShell hint="book · spine">
      <PreviewErrorBoundary>
        <div className="p-3 space-y-3">
          {/* Identity / access header */}
          <div className="rounded border bg-muted/30 p-3">
            <div className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">{label}</span>
              <span
                className={`ml-auto inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${aud.tone}`}
              >
                {aud.icon}
                {aud.label}
              </span>
            </div>
            <div className="text-xs text-muted-foreground font-mono mt-0.5">{bookName}</div>
            {slug && (
              <div className="text-xs text-muted-foreground mt-1">
                {withNodes(tr('engine.bookPreview.slug', locale), { slug: <code className="font-mono">{slug}</code> })}
              </div>
            )}
            {description && <div className="text-xs text-muted-foreground mt-1.5">{description}</div>}
          </div>

          {/* The spine */}
          {groups.length === 0 ? (
            <PreviewEmptyState
              icon={<FolderTree className="h-8 w-8 opacity-50" />}
              title={tr('engine.bookPreview.noGroups', locale)}
              tone="warn"
              description={withNodes(tr('engine.bookPreview.noGroupsDescription', locale), {
                groups: <code>groups</code>,
                include: <code>include</code>,
                glob: <code>crm_guide_*</code>,
                tag: <code>{'{ tag }'}</code>,
              })}
            />
          ) : (
            <div className="space-y-2">
              <div className="space-y-0.5 text-xs">
                <div className="font-medium text-foreground">{tr('engine.bookPreview.tree', locale)}</div>
                {tree.status === 'failed' ? (
                  <p role="alert" className="text-destructive">
                    {tFormat('engine.bookPreview.treeFailed', locale, { message: tree.message })}
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    {tr(
                      tree.status === 'unpublished'
                        ? 'engine.bookPreview.unpublished'
                        : 'engine.bookPreview.treeTitle',
                      locale,
                    )}
                  </p>
                )}
              </div>
              {groups.map((g, i) => (
                <GroupCard
                  key={`${g.key}-${i}`}
                  group={g}
                  docs={docsOf(g, publishedGroups, tree)}
                  // The line above the cards already says it for a whole new book.
                  sayUnpublished={tree.status !== 'unpublished'}
                  locale={locale}
                />
              ))}
            </div>
          )}
        </div>
      </PreviewErrorBoundary>
    </PreviewShell>
  );
}

function GroupCard({
  group,
  docs,
  sayUnpublished,
  locale,
}: {
  group: Group;
  docs: GroupDocs;
  sayUnpublished: boolean;
  locale?: string;
}) {
  // The server's rows, or the authored `pages` where the server's are not known.
  const rows = docs.status === 'loaded' ? docs.entries.map(nodeOf) : docs.status === 'loading' ? [] : group.pages ?? [];
  return (
    <div className="rounded border bg-background">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/20 px-3 py-2">
        <FolderTree className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        <span className="text-xs font-medium text-foreground truncate">{group.label}</span>
        <span className="font-mono text-[10px] text-muted-foreground">{group.key}</span>
        {typeof group.order === 'number' && (
          <span className="text-[10px] text-muted-foreground" title={tr('engine.bookPreview.orderTitle', locale)}>
            #{group.order}
          </span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {group.package && (
            <span
              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground"
              title={tr('engine.bookPreview.packageTitle', locale)}
            >
              <Package className="h-3 w-3" />
              {group.package}
            </span>
          )}
          <IncludeChip include={group.include} hasOverride={!!group.pages?.length} locale={locale} />
        </div>
      </div>

      <div className="px-3 py-2">
        {docs.status === 'unpublished' && sayUnpublished && (
          <p className="mb-1 text-xs text-muted-foreground">{tr('engine.bookPreview.unpublished', locale)}</p>
        )}
        {docs.status === 'loading' ? (
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden />
            {tr('engine.bookPreview.treeLoading', locale)}
          </p>
        ) : rows.length > 0 ? (
          <ol className="space-y-1">
            {rows.map((node, i) => (
              <PageRow key={i} node={node} locale={locale} />
            ))}
          </ol>
        ) : (
          <div className="space-y-1 text-xs text-muted-foreground">
            {docs.status === 'loaded' && (
              <p>
                {tr(docs.scoped ? 'engine.bookPreview.noPackageDocuments' : 'engine.bookPreview.noDocuments', locale)}
              </p>
            )}
            {docs.status === 'elsewhere' && (
              <p>{tFormat('engine.bookPreview.otherPackage', locale, { package: docs.packageId })}</p>
            )}
            {group.include == null ? (
              <p>
                {withNodes(tr('engine.bookPreview.noRule', locale), {
                  include: <code>include</code>,
                  pages: <code>pages</code>,
                  group: <code>{`group: "${group.key}"`}</code>,
                })}
              </p>
            ) : (
              docs.status !== 'loaded' &&
              docs.status !== 'elsewhere' && <p>{tr('engine.bookPreview.derived', locale)}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function IncludeChip({
  include,
  hasOverride,
  locale,
}: {
  include: Include;
  hasOverride: boolean;
  locale?: string;
}) {
  if (include == null) {
    return hasOverride ? (
      <span className="text-[10px] text-muted-foreground" title={tr('engine.bookPreview.curatedTitle', locale)}>
        {tr('engine.bookPreview.curated', locale)}
      </span>
    ) : null;
  }
  if (typeof include === 'string') {
    return (
      <span
        className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/5 px-1.5 py-0.5 font-mono text-[10px] text-foreground"
        title={tr('engine.bookPreview.globTitle', locale)}
      >
        {include}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 rounded border border-primary/30 bg-primary/5 px-1.5 py-0.5 text-[10px] text-foreground"
      title={tr('engine.bookPreview.tagTitle', locale)}
    >
      <Tag className="h-3 w-3" />
      {include.tag}
    </span>
  );
}

function PageRow({ node, locale }: { node: PageNode; locale?: string }) {
  // Separator (`---`).
  if (node.literal === '---') {
    return (
      <li className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground/60">
        <Minus className="h-3 w-3" />
        {tr('engine.bookPreview.separator', locale)}
      </li>
    );
  }
  // Rest marker (`...`) — expands to the group's unpinned members at resolve time.
  if (node.literal === '...') {
    return (
      <li className="flex items-center gap-2 text-[11px] italic text-muted-foreground">
        <MoreHorizontal className="h-3.5 w-3.5" />
        {tr('engine.bookPreview.rest', locale)}
      </li>
    );
  }

  const isExternal = !!node.href;
  const docName = node.literal ?? node.doc;
  const display = node.label ?? docName ?? node.href ?? tr('engine.bookPreview.emptyPage', locale);

  return (
    <li className="flex items-center gap-2 text-xs">
      {isExternal ? (
        <ExternalLink className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      ) : (
        <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
      )}
      {/* The title keeps its words on a narrow canvas: the name drops below it. */}
      <span className="flex min-w-0 flex-wrap items-center gap-x-2">
        <span className="min-w-0 break-words">{display}</span>
        {!isExternal && docName && node.label && (
          <span className="min-w-0 break-all font-mono text-[10px] text-muted-foreground">{docName}</span>
        )}
      </span>
      {node.badge && (
        <span className="rounded-full border border-primary/30 bg-primary/5 px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-foreground">
          {node.badge}
        </span>
      )}
      {isExternal && (
        <a
          href={node.href}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="ml-auto font-mono text-[10px] text-muted-foreground hover:text-foreground truncate max-w-[40%]"
          title={node.href}
        >
          {node.href}
        </a>
      )}
    </li>
  );
}
