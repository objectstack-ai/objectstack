/**
 * Product-page blocks (objectui#12197)
 *
 * Seven generic SDUI blocks for the pages a product composes as metadata —
 * a product's welcome page, a CRM's sales home — named for what they draw
 * (ADR-0060 rule 2), never for the product that asked for them:
 *
 *   - `hero`      — the page-top card: a heading, a line, a copyable value,
 *                   a status chip and up to two actions.
 *   - `stat`      — one labelled figure.
 *   - `usage-bar` — how much of a limit is used, as a bar.
 *   - `checklist` — steps that tick as they are done.
 *   - `tile-grid` — the console home's launcher tiles, as a block.
 *   - `row-table` — the rows a bound list holds, as a table (#31856).
 *   - `avatar-stack` — overlapping avatars, then a count of the rest.
 *
 * ## Props, and bound data
 *
 * Every block reads its props from the node's `properties` bag, as evaluated by
 * `SchemaRenderer`. A block placed with the spec's API binding
 * (`dataSource: { provider: 'api', read: { url }, path? }`) gets the selected
 * value as `data` in its holes — `value: '${data.members.count}'` — which
 * `SchemaRenderer` resolves before the block renders, and draws the binding's
 * loading and error states itself. So no block fetches anything: the read is
 * the renderer's (`useElementApiDataSource`, `@object-ui/react`).
 *
 * `checklist` items, `hero`'s `avatar` and literal `avatar-stack` items are
 * evaluated here, one member at a time, through `useConfigBagEvaluator` — the
 * same rule and the same scope `SchemaRenderer` evaluates the node with —
 * because the node's own evaluation is shallow and those members are one
 * level down.
 *
 * ## Copy is the page's
 *
 * Every authored string is a plain string or an inline translation map,
 * resolved with `pickLocalized`, as `element:text` / `element:button` do.
 * objectui's bundles carry only chrome: the copy button's accessible name and
 * its "copied" state reuse `detail.copyToClipboard` / `detail.copied`.
 *
 * ## What each block reuses
 *
 *   - `hero`'s actions are `element:button` / `action:button` NODES, drawn
 *     through `SchemaRenderer`: the console's button shapes and its action
 *     runner, not a second action shape. The copy affordance is the
 *     `navigator.clipboard` pattern of `ConnectAgentWidget`'s `CopyButton`.
 *   - `usage-bar` draws the `Progress` primitive (`@object-ui/components`).
 *   - `tile-grid` draws the apps strip's tile (`../home/launcherTile.ts`: its
 *     box, its icon square, and the solid palette colour keyed by the tile's
 *     `href`, objectstack#36157), and leads with a router `Link`, as the strip
 *     does.
 *   - `row-table` draws the `Table` primitives (`@object-ui/components`), reads
 *     each column's `path` with the binding's own path reader
 *     (`selectElementApiPath`), formats `date` and `datetime` through the one
 *     date-display path (`formatDate` / `formatDateTime`, `@object-ui/core`,
 *     the `datetime` cell's face and its date half),
 *     and draws a list it cannot read with the binding's error face. Its
 *     declared row actions (objectstack#40180) are `./rowTableActions`: a
 *     trailing "⋮" menu per row, run through the page's action runner. Below
 *     `md` (the console's phone width) each row is a stacked card instead
 *     (objectstack#41731), the approvals inbox's two faces
 *     (objectstack#35449): a table a phone cannot hold hid every column past
 *     the second, the row's status and its "⋮" among them, in a sideways
 *     scroller.
 *   - `avatar-stack` and `hero`'s avatar draw the `Avatar` primitive
 *     (`@object-ui/components`): the picture, else the letters on the launcher
 *     tile's solid palette colour keyed by the name, so one name keeps one
 *     colour on every block. A person's letters are `getPersonInitials`
 *     (`@object-ui/types`), the rule every person avatar uses; an
 *     organisation's or an app's is the first letter of its name. `hero`'s
 *     avatar takes `shape: 'square'` for a logo, drawn `rounded-md` as the
 *     organization pages draw theirs; a stack's avatars are always round.
 *   - A `tile-grid` or `avatar-stack` whose list resolves to anything but a
 *     list draws the binding's error face, as `row-table` does, so a hole
 *     naming the wrong member is never drawn as an empty block.
 *
 * Types and arms: `@object-ui/types` `product-blocks.ts` /
 * `zod/product-blocks.zod.ts`.
 *
 * @module
 */
import * as React from 'react';
import { Link } from 'react-router-dom';
import { Check, CheckCircle2, Circle, Copy, Plus } from 'lucide-react';
import { ComponentRegistry, formatDate, formatDateTime, getDisplayTimeZone, subscribeDisplayTimeZone } from '@object-ui/core';
import { SchemaRenderer, selectElementApiPath, useConfigBagEvaluator, usePreviewMode, type ElementApiPending } from '@object-ui/react';
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  Card,
  CardContent,
  Progress,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
} from '@object-ui/components';
import { formatDisplayNumber, pickLocalized, useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { OBJECT_GRID_COMPACT_CELL_CLASS, OBJECT_GRID_COMPACT_HEAD_CLASS } from '@object-ui/plugin-grid/core';
import { getPersonInitials } from '@object-ui/types';
import type { DeclaredNode } from '@object-ui/types';
import { getIcon } from '../../utils/getIcon.js';
import { ICON_BOX_CLASSES, TILE_CLASSES, launcherTileColorClasses } from '../home/launcherTile.js';
import { RowTableActionsCell, readRowTableActions } from './rowTableActions.js';
import type { RowTableAction } from './rowTableActions.js';
import { useRowTableObjectActions } from './rowTableObjectAction.js';

/** The renderer props every block receives from `SchemaRenderer`. */
interface BlockRendererProps {
  schema?: { properties?: unknown; className?: string };
  className?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** The node's evaluated `properties` bag. */
function propsOf(schema: BlockRendererProps['schema']): Record<string, unknown> {
  return isRecord(schema?.properties) ? schema.properties : {};
}

/** A child node slot: rendered when it holds a node, nothing otherwise. */
function NodeSlot({ node }: { node: unknown }) {
  if (!isRecord(node) || typeof node.type !== 'string') return null;
  return <SchemaRenderer schema={node as unknown as DeclaredNode} />;
}

/** A finite number, or `undefined` for anything else (a bound value may be absent). */
const finite = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

/** What a list member resolved to, named for the refusal sentence. */
function kindOf(value: unknown): string {
  if (value === undefined) return 'nothing';
  if (value === null) return 'null';
  if (typeof value === 'string') return `the text "${value}"`;
  return Array.isArray(value) ? 'a list' : typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

/**
 * The binding's own error face and title (`SchemaRenderer`'s
 * `ElementApiDataSourcePanel`), drawn by a block that finds a list it cannot
 * read: the binding answered, but not with what the block was told to draw.
 *
 * As on that panel, the person who uses the page reads the title, in the page's
 * language. `message` names the block's key and is for the person who builds the
 * page: it goes to the console log, and only a design or preview surface draws it.
 */
function BlockReadError({ message, className, testId }: { message: string; className?: string; testId: string }) {
  const { t } = useObjectTranslation();
  const designing = usePreviewMode();
  React.useEffect(() => {
    console.warn(`[ObjectUI] ${message}`);
  }, [message]);
  return (
    <div
      className={cn('my-2 rounded border border-red-500 bg-red-50 p-4 text-red-500', className)}
      role="alert"
      data-testid={testId}
    >
      <p className="font-medium">
        {t('element.component.apiUnreadable', { defaultValue: 'This component’s API data source could not be read' })}
      </p>
      {designing && <p className="mt-1 text-sm">{message}</p>}
    </div>
  );
}

/**
 * The first letter (or digit) of a name, upper-cased — an organisation's or an
 * app's one-letter avatar. `?` when the name has neither.
 */
export function firstLetterOf(name: string): string {
  const ch = Array.from(name).find((c) => /[\p{L}\p{N}]/u.test(c));
  return ch ? ch.toLocaleUpperCase() : '?';
}

/** An avatar read from a props member: its `name`, and its picture's `src` when it has one. */
function readAvatar(value: unknown): { name: string; src?: string } | undefined {
  if (!isRecord(value)) return undefined;
  const name = typeof value.name === 'string' || typeof value.name === 'number' ? String(value.name) : '';
  const src = typeof value.src === 'string' && value.src !== '' ? value.src : undefined;
  return { name, src };
}

/**
 * One avatar: the picture, else `letters` on the launcher tile's solid colour
 * keyed by the name, in a circle, or in a rounded square when `square` is set.
 * The `Avatar` primitive draws the letters while the picture loads and when it
 * fails; its root and its letters each round their own corners.
 */
function BlockAvatar({
  name,
  src,
  letters,
  className,
  textClassName,
  square = false,
  testId,
}: {
  name: string;
  src?: string;
  letters: string;
  className: string;
  textClassName: string;
  square?: boolean;
  testId: string;
}) {
  return (
    <Avatar className={cn(className, square && 'rounded-md')} title={name || undefined} data-testid={testId}>
      {src && <AvatarImage src={src} alt={name} />}
      <AvatarFallback
        className={cn(launcherTileColorClasses(name || letters), textClassName, square && 'rounded-md')}
        aria-hidden={!!src || undefined}
      >
        {letters}
      </AvatarFallback>
    </Avatar>
  );
}

// ---------------------------------------------------------------------------
// hero
// ---------------------------------------------------------------------------

/** The status chip's colours: the badge's own `tone` (ADR-0167 D5), neutral when unset or unknown. */
const STATUS_TONES = ['neutral', 'info', 'success', 'warning', 'danger'] as const;
type StatusTone = (typeof STATUS_TONES)[number];

/** The copy-to-clipboard affordance, `ConnectAgentWidget`'s `CopyButton` pattern. */
function CopyValueButton({ text }: { text: string }) {
  const { t } = useObjectTranslation();
  const [copied, setCopied] = React.useState(false);
  const label = copied
    ? t('detail.copied', { defaultValue: 'Copied!' })
    : t('detail.copyToClipboard', { defaultValue: 'Copy to clipboard' });
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 w-7 p-0"
      aria-label={label}
      title={label}
      data-testid="hero-meta-copy"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* clipboard unavailable (non-secure context) — the value stays selectable */
        }
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
    </Button>
  );
}

export function HeroBlock({ schema, className }: BlockRendererProps) {
  const props = propsOf(schema);
  const { language } = useObjectTranslation();
  const evaluateMember = useConfigBagEvaluator();
  const avatar = isRecord(props.avatar) ? readAvatar(evaluateMember(props.avatar)) : undefined;
  const title = pickLocalized(props.title, language);
  const subtitle = pickLocalized(props.subtitle, language);
  const status = pickLocalized(props.status, language);
  const meta = typeof props.meta === 'string' || typeof props.meta === 'number' ? String(props.meta) : '';
  const tone: StatusTone = (STATUS_TONES as readonly unknown[]).includes(props.statusTone)
    ? (props.statusTone as StatusTone)
    : 'neutral';
  const hasActions = isRecord(props.primary) || isRecord(props.secondary);
  return (
    <Card className={cn('w-full border-border/70', className)} data-testid="hero-block">
      <CardContent className="flex flex-col gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          {avatar && (
            <BlockAvatar
              name={avatar.name}
              src={avatar.src}
              letters={firstLetterOf(avatar.name)}
              className="h-12 w-12"
              textClassName="text-xl font-semibold"
              square={isRecord(props.avatar) && props.avatar.shape === 'square'}
              testId="hero-avatar"
            />
          )}
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xl font-semibold tracking-tight">{title}</h2>
              {status && (
                <Badge tone={tone} data-testid="hero-status">
                  {status}
                </Badge>
              )}
            </div>
            {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
            {meta && (
              <div className="flex items-center gap-1">
                <code className="truncate rounded bg-muted px-1.5 py-0.5 font-mono text-xs" data-testid="hero-meta">
                  {meta}
                </code>
                <CopyValueButton text={meta} />
              </div>
            )}
          </div>
        </div>
        {hasActions && (
          <div className="flex shrink-0 flex-wrap items-center gap-2" data-testid="hero-actions">
            <NodeSlot node={props.primary} />
            <NodeSlot node={props.secondary} />
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// stat
// ---------------------------------------------------------------------------

/**
 * The stat draws a quiet binding's pending face itself (objectstack#41762,
 * `drawsQuietFace` on its registration): while the binding is loading, refused
 * or failed, `SchemaRenderer` hands it the state and the binding's dash, and the
 * stat keeps its label and hint and draws only its value as that dash. Its node
 * is not evaluated yet then, so a label or hint that holds a `${…}` hole is
 * left out rather than drawn as source text: until the binding answers, and for
 * good on a refused binding or a failed read, which never answers.
 */
interface StatBlockProps extends BlockRendererProps {
  elementApiPending?: ElementApiPending;
}

export function StatBlock({ schema, className, elementApiPending }: StatBlockProps) {
  const props = propsOf(schema);
  const { language } = useObjectTranslation();
  const locale = useDisplayLocale();
  const value = finite(props.value);
  const shown = elementApiPending
    ? elementApiPending.face
    : value !== undefined
      ? formatDisplayNumber(value, { locale })
      : typeof props.value === 'string' && props.value !== ''
        ? props.value
        : '—';
  const settled = (text: string | undefined) => (elementApiPending && text?.includes('${') ? undefined : text);
  const label = settled(pickLocalized(props.label, language));
  const hint = settled(pickLocalized(props.hint, language));
  return (
    <Card className={cn('border-border/70', className)} data-testid="stat-block">
      <CardContent className="space-y-1 p-4">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tabular-nums tracking-tight" data-testid="stat-value">{shown}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// usage-bar
// ---------------------------------------------------------------------------

/**
 * The bar's fill, in percent, computed by the block — never authored.
 *
 *   - `limit` absent or `0`: unlimited, so there is no bar (`undefined`).
 *   - `used` absent (a bound value not reported yet): an empty bar, `0`.
 *   - otherwise `used / limit`, clamped to 0–100; past the limit the bar is full.
 */
export function usageBarPercent(used: number | undefined, limit: number | undefined): number | undefined {
  if (limit === undefined || limit === 0) return undefined;
  if (used === undefined) return 0;
  return Math.min(100, Math.max(0, (used / limit) * 100));
}

export function UsageBarBlock({ schema, className }: BlockRendererProps) {
  const props = propsOf(schema);
  const { language } = useObjectTranslation();
  const locale = useDisplayLocale();
  const used = finite(props.used);
  const limit = finite(props.limit);
  const unit = pickLocalized(props.unit, language);
  const percent = usageBarPercent(used, limit);
  const amount = (n: number | undefined) =>
    n === undefined ? '—' : `${formatDisplayNumber(n, { locale })}${unit ? ` ${unit}` : ''}`;
  const over = used !== undefined && limit !== undefined && limit > 0 && used > limit;
  const label = pickLocalized(props.label, language);
  return (
    <div className={cn('w-full space-y-1.5', className)} data-testid="usage-bar-block">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className={cn('tabular-nums text-muted-foreground', over && 'text-destructive')} data-testid="usage-bar-amount">
          {percent === undefined ? amount(used) : `${amount(used)} / ${amount(limit)}`}
        </span>
      </div>
      {percent !== undefined && (
        <Progress
          value={percent}
          aria-label={label}
          className={cn('h-2', over && '[&>div]:bg-destructive')}
          data-testid="usage-bar-progress"
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// checklist
// ---------------------------------------------------------------------------

export function ChecklistBlock({ schema, className }: BlockRendererProps) {
  const props = propsOf(schema);
  const { language } = useObjectTranslation();
  const evaluateMember = useConfigBagEvaluator();
  const items = (Array.isArray(props.items) ? props.items : [])
    .filter(isRecord)
    .map((item) => evaluateMember(item) as Record<string, unknown>);
  const allDone = items.length > 0 && items.every((item) => item.done === true);
  if (allDone && props.collapsedWhenDone === true) return null;
  return (
    <ol className={cn('w-full space-y-2', className)} data-testid="checklist-block">
      {items.map((item, index) => {
        const done = item.done === true;
        return (
          <li
            key={index}
            className="flex items-center gap-3 text-sm"
            data-testid={`checklist-item-${index}`}
            data-done={done ? 'true' : 'false'}
          >
            {done ? (
              <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden />
            ) : (
              <Circle className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
            )}
            <span className={cn('flex-1', done && 'text-muted-foreground line-through')}>
              {pickLocalized(item.label, language)}
            </span>
            {!done && <NodeSlot node={item.action} />}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------------------
// tile-grid
// ---------------------------------------------------------------------------

/**
 * The column class of each count at each breakpoint, spelled out so Tailwind
 * compiles every one (it finds utilities by scanning source text, so a class
 * built from a template is never generated). The counts are exactly the ones
 * the zod arm accepts (`tileGridColumnCount`, `@object-ui/types`).
 */
const TILE_GRID_COLUMN_CLASSES: Record<string, Record<number, string>> = {
  xs: { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4', 5: 'grid-cols-5', 6: 'grid-cols-6' },
  sm: { 1: 'sm:grid-cols-1', 2: 'sm:grid-cols-2', 3: 'sm:grid-cols-3', 4: 'sm:grid-cols-4', 5: 'sm:grid-cols-5', 6: 'sm:grid-cols-6' },
  md: { 1: 'md:grid-cols-1', 2: 'md:grid-cols-2', 3: 'md:grid-cols-3', 4: 'md:grid-cols-4', 5: 'md:grid-cols-5', 6: 'md:grid-cols-6' },
  lg: { 1: 'lg:grid-cols-1', 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6' },
  xl: { 1: 'xl:grid-cols-1', 2: 'xl:grid-cols-2', 3: 'xl:grid-cols-3', 4: 'xl:grid-cols-4', 5: 'xl:grid-cols-5', 6: 'xl:grid-cols-6' },
  '2xl': { 1: '2xl:grid-cols-1', 2: '2xl:grid-cols-2', 3: '2xl:grid-cols-3', 4: '2xl:grid-cols-4', 5: '2xl:grid-cols-5', 6: '2xl:grid-cols-6' },
};

/**
 * The grid classes `columns` asks for, or `undefined` when the tiles wrap at
 * their own width (no `columns`). A bare count applies at every width; a
 * breakpoint object applies each count from its breakpoint up, one column
 * below the first one it names when it names no `xs`.
 */
export function tileGridColumnClasses(columns: unknown): string | undefined {
  if (typeof columns === 'number') {
    const cls = TILE_GRID_COLUMN_CLASSES.xs[columns];
    return cls ? `grid ${cls}` : undefined;
  }
  if (!isRecord(columns)) return undefined;
  const classes = Object.keys(TILE_GRID_COLUMN_CLASSES)
    .map((bp) => (typeof columns[bp] === 'number' ? TILE_GRID_COLUMN_CLASSES[bp][columns[bp] as number] : undefined))
    .filter((cls): cls is string => !!cls);
  if (classes.length === 0) return undefined;
  return cn('grid', typeof columns.xs === 'number' ? undefined : 'grid-cols-1', classes);
}

export function TileGridBlock({ schema, className }: BlockRendererProps) {
  const props = propsOf(schema);
  const { language } = useObjectTranslation();
  if (!Array.isArray(props.items)) {
    return (
      <BlockReadError
        className={className}
        testId="tile-grid-datasource-error"
        message={`tile-grid: items resolved to ${kindOf(props.items)}, not a list of tiles.`}
      />
    );
  }
  const items = props.items.filter(isRecord);
  const addTile = isRecord(props.addTile) ? props.addTile : undefined;
  const empty = props.empty;
  if (props.items.length === 0 && (isRecord(empty) || (typeof empty === 'string' && empty !== ''))) {
    // A node is drawn through `SchemaRenderer`; a plain string, which the slot
    // also accepts, is drawn as the muted line an empty list says.
    return (
      <div className={cn('w-full', className)} data-testid="tile-grid-empty">
        {typeof empty === 'string'
          ? <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>
          : <NodeSlot node={empty} />}
      </div>
    );
  }
  const gridClasses = tileGridColumnClasses(props.columns);
  // In columns the tile fills its cell instead of keeping the strip's 112 px.
  const tileClasses = gridClasses ? cn(TILE_CLASSES, 'w-full min-w-0') : TILE_CLASSES;
  const letterFallback = props.fallback === 'letter';
  return (
    <div
      className={cn(gridClasses ? cn(gridClasses, 'gap-1') : '-ms-2 flex flex-wrap gap-1', className)}
      data-testid="tile-grid-block"
    >
      {items.map((item, index) => {
        const href = typeof item.href === 'string' ? item.href : '';
        const label = pickLocalized(item.label, language);
        const caption = pickLocalized(item.caption, language);
        const iconName = typeof item.icon === 'string' && item.icon !== '' ? item.icon : undefined;
        const Icon = getIcon(iconName);
        return (
          <Link key={`${href}-${index}`} to={href} className={tileClasses} data-testid={`tile-grid-tile-${index}`}>
            <span
              className={cn(
                ICON_BOX_CLASSES,
                'shadow-sm transition-transform group-hover:scale-105',
                launcherTileColorClasses(href || label),
              )}
            >
              {!iconName && letterFallback ? (
                <span className="text-2xl font-semibold" aria-hidden data-testid={`tile-grid-letter-${index}`}>
                  {firstLetterOf(label)}
                </span>
              ) : (
                <Icon className="size-[26px]" />
              )}
            </span>
            <span className="w-full truncate text-sm font-medium">{label}</span>
            {caption && <span className="-mt-1 w-full truncate text-xs text-muted-foreground">{caption}</span>}
          </Link>
        );
      })}
      {addTile && typeof addTile.href === 'string' && (
        <Link to={addTile.href} className={cn(tileClasses, 'text-muted-foreground')} data-testid="tile-grid-add">
          <span
            className={cn(
              ICON_BOX_CLASSES,
              'border-[1.5px] border-dashed border-border transition-colors group-hover:border-foreground/30 group-hover:text-foreground',
            )}
          >
            <Plus className="size-[22px]" aria-hidden />
          </span>
          <span className="w-full truncate text-sm font-medium">{pickLocalized(addTile.label, language)}</span>
        </Link>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// row-table
// ---------------------------------------------------------------------------

/** The formats a `row-table` column draws; anything else is refused. */
const ROW_TABLE_FORMATS = new Set(['text', 'date', 'datetime', 'enum', 'badge']);

/** The keys one part of a column's second line reads, in the order its refusal names them. */
const ROW_TABLE_SECONDARY_KEYS = ['path', 'label', 'format'] as const;

/** How many parts a column's second line joins at most. */
const ROW_TABLE_SECONDARY_MAX_PARTS = 4;

/** A dotted path into one row: the grammar of a column's `path`. */
const ROW_TABLE_PATH_RE = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/**
 * One part of a column's second line (objectstack#41731): a row value, led by
 * an optional word (`Turned off by`), as text, as a day or as an instant.
 */
interface RowTableSecondaryPart {
  path: string;
  label?: unknown;
  format: 'text' | 'date' | 'datetime';
}

/** One column, read from the props bag. */
interface RowTableColumn {
  path: string;
  label: unknown;
  format: 'text' | 'date' | 'datetime' | 'enum' | 'badge';
  enum?: Record<string, unknown>;
  /** For `format: 'badge'`: each value's tone (ADR-0167 D5); a value it does not name is `neutral`. */
  tones?: Record<string, StatusTone>;
  /** A muted line under the value, its parts joined by " · "; drawn only when one of them has a value. */
  secondary?: RowTableSecondaryPart[];
}

/**
 * A column's second line, or the one sentence saying why it cannot read it.
 * Refused, never dropped: a part naming the wrong member would otherwise just
 * never draw, which reads exactly like a row that has nothing to say.
 */
function readRowTableSecondary(
  authored: unknown,
  at: string,
): { ok: true; parts: RowTableSecondaryPart[] } | { ok: false; message: string } {
  if (!Array.isArray(authored) || authored.length === 0 || authored.length > ROW_TABLE_SECONDARY_MAX_PARTS) {
    return {
      ok: false,
      message: `${at}.secondary is not a list of 1 to ${ROW_TABLE_SECONDARY_MAX_PARTS} parts: { path, label?, format? }.`,
    };
  }
  const parts: RowTableSecondaryPart[] = [];
  for (const [index, part] of authored.entries()) {
    const where = `${at}.secondary[${index}]`;
    if (!isRecord(part)) return { ok: false, message: `${where} is not a part: { path, label?, format? }.` };
    const unknown = Object.keys(part).find((key) => !(ROW_TABLE_SECONDARY_KEYS as readonly string[]).includes(key));
    if (unknown !== undefined) {
      return {
        ok: false,
        message: `${where}.${unknown} is not a key a second-line part reads: ${ROW_TABLE_SECONDARY_KEYS.join(', ')}.`,
      };
    }
    if (typeof part.path !== 'string' || !ROW_TABLE_PATH_RE.test(part.path)) {
      return { ok: false, message: `${where}.path is not a dotted path into the row.` };
    }
    if (
      part.label !== undefined
      && !((typeof part.label === 'string' && part.label.trim() !== '') || isRecord(part.label))
    ) {
      return { ok: false, message: `${where}.label is not a string or a translation map.` };
    }
    const format = part.format ?? 'text';
    if (format !== 'text' && format !== 'date' && format !== 'datetime') {
      return { ok: false, message: `${where}.format "${String(format)}" is not one of text, date, datetime.` };
    }
    parts.push({ path: part.path, ...(part.label !== undefined ? { label: part.label } : {}), format });
  }
  return { ok: true, parts };
}

/**
 * The block's rows and columns, or the one sentence saying why it cannot draw
 * them. A list it cannot read is refused, never drawn as the empty state: an
 * empty table would hide a hole that names the wrong member.
 */
export function readRowTable(
  props: Record<string, unknown>,
):
  | { ok: true; rows: unknown[]; columns: RowTableColumn[]; actions?: RowTableAction[]; fallback?: unknown }
  | { ok: false; message: string } {
  const rows = props.rows;
  if (!Array.isArray(rows)) {
    return { ok: false, message: `row-table: rows resolved to ${kindOf(rows)}, not a list of rows.` };
  }
  const authored = props.columns;
  if (!Array.isArray(authored) || authored.length === 0) {
    return { ok: false, message: 'row-table: columns is not a list of at least one column.' };
  }
  const columns: RowTableColumn[] = [];
  for (const [index, column] of authored.entries()) {
    const at = `row-table: columns[${index}]`;
    if (!isRecord(column) || typeof column.path !== 'string' || column.path === '') {
      return { ok: false, message: `${at} has no path.` };
    }
    const format = column.format ?? 'text';
    if (typeof format !== 'string' || !ROW_TABLE_FORMATS.has(format)) {
      return { ok: false, message: `${at}.format "${String(format)}" is not one of text, date, datetime, enum, badge.` };
    }
    if (format === 'enum' && !isRecord(column.enum)) {
      return { ok: false, message: `${at} has format enum and no enum label map.` };
    }
    let tones: Record<string, StatusTone> | undefined;
    if (format === 'badge' && column.tones !== undefined) {
      if (!isRecord(column.tones)) {
        return { ok: false, message: `${at}.tones is not a map of value to tone.` };
      }
      for (const [value, tone] of Object.entries(column.tones)) {
        if (!(STATUS_TONES as readonly unknown[]).includes(tone)) {
          return {
            ok: false,
            message: `${at}.tones["${value}"] "${String(tone)}" is not one of ${STATUS_TONES.join(', ')}.`,
          };
        }
      }
      tones = column.tones as Record<string, StatusTone>;
    }
    let secondary: RowTableSecondaryPart[] | undefined;
    if (column.secondary !== undefined) {
      const read = readRowTableSecondary(column.secondary, at);
      if (!read.ok) return read;
      secondary = read.parts;
    }
    columns.push({
      path: column.path,
      label: column.label,
      format: format as RowTableColumn['format'],
      enum: isRecord(column.enum) ? column.enum : undefined,
      tones,
      ...(secondary ? { secondary } : {}),
    });
  }
  const actions = readRowTableActions(props);
  if (!actions.ok) return actions;
  return { ok: true, rows, columns, actions: actions.actions, fallback: actions.fallback };
}

/** Whether a column or a second-line part draws its value as a day or an instant. */
const isRowTableDateFormat = (format: string | undefined): format is 'date' | 'datetime' =>
  format === 'date' || format === 'datetime';

/**
 * A `date` or `datetime` value in the viewer's locale and display zone. A
 * `date` is the date half of the `datetime` face, its year always written, so
 * the two formats write one day one way; a value with no time is the day it
 * names in every zone.
 */
function rowTableDateText(value: string | number, format: 'date' | 'datetime', locale: string | undefined): string {
  return format === 'date'
    ? formatDate(value, undefined, { locale, alwaysShowYear: true })
    : formatDateTime(value, { locale, style: 'compact' });
}

/** A cell's text: `—` for a field the row lacks, `null` or `''`. */
function rowTableCell(
  row: unknown,
  column: RowTableColumn,
  language: string,
  locale: string | undefined,
): string {
  const selected = selectElementApiPath(row, column.path);
  const value = selected.found ? selected.value : undefined;
  if (value === undefined || value === null || value === '') return '—';
  if (isRowTableDateFormat(column.format)) {
    return typeof value === 'string' || typeof value === 'number' ? rowTableDateText(value, column.format, locale) : '—';
  }
  if ((column.format === 'enum' || column.format === 'badge') && (typeof value === 'string' || typeof value === 'number')) {
    const key = String(value);
    if (column.enum && Object.prototype.hasOwnProperty.call(column.enum, key)) {
      const label = pickLocalized(column.enum[key], language);
      if (label) return label;
    }
    return key;
  }
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/**
 * A column's second line for one row: each part that has a value, its word
 * first, joined by " · "; `''` when no part has one, so the line is not drawn.
 */
export function rowTableSecondaryText(
  row: unknown,
  parts: readonly { path: string; label?: unknown; format?: 'text' | 'date' | 'datetime' }[],
  language: string,
  locale: string | undefined,
): string {
  const texts: string[] = [];
  for (const part of parts) {
    const selected = selectElementApiPath(row, part.path);
    const value = selected.found ? selected.value : undefined;
    if (value === undefined || value === null || value === '') continue;
    let text: string;
    if (isRowTableDateFormat(part.format)) {
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      text = rowTableDateText(value, part.format, locale);
    } else {
      text = typeof value === 'object' ? JSON.stringify(value) : String(value);
    }
    const word = part.label === undefined ? '' : pickLocalized(part.label, language);
    texts.push(word ? `${word} ${text}` : text);
  }
  return texts.join(' · ');
}

/**
 * One cell's content, the table's and the phone card's alike: the value (a
 * chip for a `badge` column) and, under it, the column's muted second line
 * when the row has one.
 */
function RowTableCellContent({
  row,
  column,
  language,
  locale,
  testId,
}: {
  row: unknown;
  column: RowTableColumn;
  language: string;
  locale: string | undefined;
  testId: string;
}) {
  const text = rowTableCell(row, column, language, locale);
  const value = column.format === 'badge' ? <RowTableBadgeCell row={row} column={column} text={text} /> : text;
  const secondary = column.secondary ? rowTableSecondaryText(row, column.secondary, language, locale) : '';
  if (!secondary) return <>{value}</>;
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <span>{value}</span>
      <span
        className="text-xs text-muted-foreground [overflow-wrap:anywhere] whitespace-normal"
        data-testid={testId}
      >
        {secondary}
      </span>
    </div>
  );
}

/**
 * A `badge` cell's tone: the column's `tones` entry for the value, `neutral`
 * when the map does not name it (or the cell has no value to name).
 */
function rowTableTone(row: unknown, column: RowTableColumn): StatusTone {
  const selected = selectElementApiPath(row, column.path);
  const value = selected.found ? selected.value : undefined;
  if (typeof value !== 'string' && typeof value !== 'number') return 'neutral';
  const key = String(value);
  return column.tones && Object.prototype.hasOwnProperty.call(column.tones, key) ? column.tones[key] : 'neutral';
}

/** A `badge` cell: the value's label in a chip of its tone; "—" for no value, never an empty chip. */
function RowTableBadgeCell({ row, column, text }: { row: unknown; column: RowTableColumn; text: string }) {
  if (text === '—') return <>{text}</>;
  const tone = rowTableTone(row, column);
  return (
    <Badge tone={tone} data-tone={tone}>
      {text}
    </Badge>
  );
}

export function RowTableBlock({ schema, className }: BlockRendererProps) {
  const props = propsOf(schema);
  const { t, language } = useObjectTranslation();
  const locale = useDisplayLocale();
  // A date or datetime cell reads the display zone: draw again when the
  // host declares another one.
  React.useSyncExternalStore(subscribeDisplayTimeZone, getDisplayTimeZone, getDisplayTimeZone);
  const read = readRowTable(props);
  const objectActions = useRowTableObjectActions(read.ok ? read.actions : undefined);
  if (!read.ok) {
    return <BlockReadError className={className} testId="row-table-datasource-error" message={read.message} />;
  }
  const { rows, columns, actions, fallback } = read;
  if (rows.length === 0) {
    return (
      <p className={cn('py-6 text-center text-sm text-muted-foreground', className)} data-testid="row-table-empty">
        {pickLocalized(props.emptyLabel, language) || t('table.noRows', { defaultValue: 'No rows to display' })}
      </p>
    );
  }
  const [lead, ...rest] = columns;
  // Two faces of the same rows, the console's pattern for a table a phone
  // cannot hold (the approvals inbox, objectstack#35449): the table from `md`
  // up, one stacked card per row below it (objectstack#41731). At phone width
  // the table kept its columns in a sideways scroller, so the first screen
  // showed the first column or two, and a row's status and its "⋮" menu were
  // out of reach. The card leads with the first column and keeps the menu
  // beside it, then lists every other column as a label and its value.
  // Viewport breakpoints, not a JS hook, so a phone never paints the table
  // first.
  //
  // The grid's compact row (`@object-ui/plugin-grid/core`): a row-table drawn
  // beside an object list has the list's 36px rows, header included.
  return (
    <div className={cn('w-full', className)} data-testid="row-table-block">
      <div className="hidden md:block" data-testid="row-table-table-face">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column, index) => (
              <TableHead
                key={`${column.path}-${index}`}
                className={OBJECT_GRID_COMPACT_HEAD_CLASS}
                data-testid={`row-table-head-${index}`}
              >
                {pickLocalized(column.label, language)}
              </TableHead>
            ))}
            {actions && (
              <TableHead className={cn(OBJECT_GRID_COMPACT_HEAD_CLASS, 'w-px')} data-testid="row-table-head-actions">
                <span className="sr-only">{t('table.rowActions', { defaultValue: 'Row actions' })}</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, rowIndex) => (
            <TableRow key={rowIndex} data-testid={`row-table-row-${rowIndex}`}>
              {columns.map((column, index) => (
                <TableCell
                  key={`${column.path}-${index}`}
                  className={cn(OBJECT_GRID_COMPACT_CELL_CLASS, isRowTableDateFormat(column.format) && 'tabular-nums whitespace-nowrap')}
                >
                  <RowTableCellContent
                    row={row}
                    column={column}
                    language={language}
                    locale={locale}
                    testId={`row-table-secondary-${rowIndex}-${index}`}
                  />
                </TableCell>
              ))}
              {actions && (
                <TableCell
                  className={cn(OBJECT_GRID_COMPACT_CELL_CLASS, 'w-px text-right')}
                  data-testid={`row-table-actions-${rowIndex}`}
                >
                  <RowTableActionsCell row={row} rowIndex={rowIndex} actions={actions} objectActions={objectActions} fallback={fallback} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      </div>
      <ul className="md:hidden space-y-2" data-testid="row-table-cards">
        {rows.map((row, rowIndex) => (
          <li key={rowIndex} className="rounded-md border p-3 space-y-2" data-testid={`row-table-card-${rowIndex}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]" data-testid={`row-table-card-lead-${rowIndex}`}>
                <RowTableCellContent
                  row={row}
                  column={lead}
                  language={language}
                  locale={locale}
                  testId={`row-table-card-secondary-${rowIndex}-0`}
                />
              </div>
              {actions && (
                <div className="-my-2 -me-2 shrink-0" data-testid={`row-table-card-actions-${rowIndex}`}>
                  <RowTableActionsCell row={row} rowIndex={rowIndex} actions={actions} objectActions={objectActions} fallback={fallback} face="card" part="menu" />
                </div>
              )}
            </div>
            {actions && fallback !== undefined && (
              <RowTableActionsCell row={row} rowIndex={rowIndex} actions={actions} objectActions={objectActions} fallback={fallback} face="card" part="fallback" />
            )}
            {rest.length > 0 && (
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                {rest.map((column, index) => (
                  <React.Fragment key={`${column.path}-${index + 1}`}>
                    <dt className="text-muted-foreground">{pickLocalized(column.label, language)}</dt>
                    <dd
                      className={cn('min-w-0 [overflow-wrap:anywhere]', isRowTableDateFormat(column.format) && 'tabular-nums')}
                      data-testid={`row-table-card-value-${rowIndex}-${index + 1}`}
                    >
                      <RowTableCellContent
                        row={row}
                        column={column}
                        language={language}
                        locale={locale}
                        testId={`row-table-card-secondary-${rowIndex}-${index + 1}`}
                      />
                    </dd>
                  </React.Fragment>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// avatar-stack
// ---------------------------------------------------------------------------

/** How many avatars `avatar-stack` draws before its count when `maxVisible` is omitted. */
const AVATAR_STACK_MAX_VISIBLE = 5;

/**
 * The avatars `avatar-stack` draws and the `+N` after them: the first
 * `maxVisible` of the list, and `total` (the list's length when omitted) minus
 * those drawn, never below 0.
 */
export function avatarStackCounts(
  length: number,
  maxVisible: unknown,
  total: unknown,
): { shown: number; more: number } {
  const max = typeof maxVisible === 'number' && Number.isInteger(maxVisible) && maxVisible >= 1
    ? maxVisible
    : AVATAR_STACK_MAX_VISIBLE;
  const shown = Math.min(length, max);
  const whole = finite(total);
  return { shown, more: Math.max(0, (whole ?? length) - shown) };
}

export function AvatarStackBlock({ schema, className }: BlockRendererProps) {
  const props = propsOf(schema);
  const { language } = useObjectTranslation();
  const locale = useDisplayLocale();
  const evaluateMember = useConfigBagEvaluator();
  if (!Array.isArray(props.items)) {
    return (
      <BlockReadError
        className={className}
        testId="avatar-stack-datasource-error"
        message={`avatar-stack: items resolved to ${kindOf(props.items)}, not a list of avatars.`}
      />
    );
  }
  const avatars = props.items
    .filter(isRecord)
    .map((item) => readAvatar(evaluateMember(item)))
    .filter((a): a is { name: string; src?: string } => !!a);
  const { shown, more } = avatarStackCounts(avatars.length, props.maxVisible, props.total);
  const label = pickLocalized(props.label, language);
  return (
    <div
      role="group"
      aria-label={label || undefined}
      className={cn('flex items-center -space-x-1.5', className)}
      data-testid="avatar-stack-block"
    >
      {avatars.slice(0, shown).map((avatar, index) => (
        <BlockAvatar
          key={`${avatar.name}-${index}`}
          name={avatar.name}
          src={avatar.src}
          letters={getPersonInitials(avatar.name)}
          className="h-8 w-8 rounded-full ring-2 ring-background"
          textClassName="text-[11px] font-semibold"
          testId={`avatar-stack-avatar-${index}`}
        />
      ))}
      {more > 0 && (
        <span
          className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums text-muted-foreground ring-2 ring-background"
          data-testid="avatar-stack-more"
        >
          +{formatDisplayNumber(more, { locale })}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Registrations
// ---------------------------------------------------------------------------

/**
 * The API binding every product block reads as `dataSource`, declared by each
 * registration itself: these blocks do not wrap `ElementDataSourceGate`, so the
 * object-binding input the gate's marker injects is not theirs.
 */
const API_BINDING_INPUT = {
  name: 'dataSource',
  type: 'object',
  description:
    'Optional API binding: { provider: "api", read: { url: "/api/v1/…" }, path?: "data" } — one same-origin '
    + 'endpoint, read with the console\'s signed-in fetch. The value `path` selects (the whole response when '
    + 'omitted) is `data` in this block\'s ${…} holes and its visibleWhen; the block draws a loading line '
    + 'while it is read and an error panel when it cannot be.',
} as const;

ComponentRegistry.register('hero', HeroBlock, {
  namespace: 'app-shell',
  label: 'Hero',
  category: 'content',
  inputs: [
    { name: 'title', type: ['string', 'object'], required: true, description: 'The heading: a string or an inline translation map ({ en, "zh-CN", … }).' },
    { name: 'avatar', type: 'object', description: 'An avatar before the heading: { name, src?, shape? }. The picture at src, else the first letter of name on a colour keyed by the name; name and src may be ${…} holes. shape is circle (when omitted) or square, a square with rounded corners for a logo. None when omitted.' },
    { name: 'subtitle', type: ['string', 'object'], description: 'One line under the heading. None when omitted.' },
    { name: 'meta', type: 'string', description: 'A value drawn in monospace with a copy-to-clipboard button, e.g. a hostname. None when omitted.' },
    { name: 'status', type: ['string', 'object'], description: 'A status chip beside the heading. None when omitted.' },
    { name: 'statusTone', type: 'enum', enum: ['neutral', 'info', 'success', 'warning', 'danger'], description: 'The status chip\'s colour; neutral when omitted.' },
    { name: 'primary', type: 'slot', description: 'The primary action: an element:button or action:button node. None when omitted.' },
    { name: 'secondary', type: 'slot', description: 'The secondary action, drawn after the primary one. None when omitted.' },
    API_BINDING_INPUT,
  ],
});

ComponentRegistry.register('stat', StatBlock, {
  namespace: 'app-shell',
  label: 'Stat',
  category: 'content',
  // A quiet binding's dash stands in for the value alone (objectstack#41762).
  drawsQuietFace: true,
  inputs: [
    { name: 'label', type: ['string', 'object'], required: true, description: 'What the figure counts: a string or an inline translation map.' },
    { name: 'value', type: ['number', 'string'], required: true, description: 'The figure. A number is formatted in the viewer\'s locale; text is drawn as written; a hole that resolves to nothing draws "—".' },
    { name: 'hint', type: ['string', 'object'], description: 'One muted line under the figure. None when omitted.' },
    API_BINDING_INPUT,
  ],
});

ComponentRegistry.register('usage-bar', UsageBarBlock, {
  namespace: 'app-shell',
  label: 'Usage bar',
  category: 'content',
  inputs: [
    { name: 'label', type: ['string', 'object'], required: true, description: 'What is being used: a string or an inline translation map.' },
    { name: 'used', type: ['number', 'string'], required: true, description: 'How much is used: a number, or a ${…} hole that resolves to one. A hole that resolves to nothing draws "—" and an empty bar.' },
    { name: 'limit', type: ['number', 'string'], description: 'The limit. Absent or 0 means unlimited: the block draws the amount used and no bar. The bar\'s width is used / limit, clamped to 0–100; past the limit it is full and red.' },
    { name: 'unit', type: ['string', 'object'], description: 'The unit drawn after each amount, e.g. MB. None when omitted.' },
    API_BINDING_INPUT,
  ],
});

ComponentRegistry.register('checklist', ChecklistBlock, {
  namespace: 'app-shell',
  label: 'Checklist',
  category: 'content',
  inputs: [
    { name: 'items', type: 'array', of: 'object', required: true, description: 'The steps, in order: { label, done, action? }. label is a string or an inline translation map; done is a boolean or a ${…} hole that resolves to one; action is an element:button or action:button node drawn beside an open step.' },
    { name: 'collapsedWhenDone', type: 'boolean', description: 'Draw nothing once every step is done; false when omitted.' },
    API_BINDING_INPUT,
  ],
});

ComponentRegistry.register('tile-grid', TileGridBlock, {
  namespace: 'app-shell',
  label: 'Tile grid',
  category: 'content',
  inputs: [
    { name: 'items', type: ['array', 'string'], of: 'object', required: true, description: 'The tiles: { label, href, icon?, caption? }, or a ${…} hole naming a list of them in the bound data. href is a console route or an absolute URL; icon is a Lucide icon name (a generic icon when omitted). The tiles wrap to the container\'s width.' },
    { name: 'addTile', type: 'object', description: 'A dashed "add" tile after the others: { label, href }. None when omitted.' },
    { name: 'columns', type: ['number', 'object'], description: 'Lay the tiles out in columns that fill the row: a count from 1 to 6 at every width, or counts keyed by breakpoint ({ xs: 3, md: 4 } — three on a phone, four from md). The tiles wrap at their own width when omitted.' },
    { name: 'fallback', type: 'enum', enum: ['icon', 'letter'], description: 'What a tile with no icon draws: a generic icon (icon, the default) or the first letter of its label (letter).' },
    { name: 'empty', type: 'slot', description: 'Drawn in place of the tiles, the add tile included, when items is an empty list: a node (e.g. an element:text line and an action:button), or a plain string drawn as one muted line. When omitted an empty list draws the add tile alone.' },
    API_BINDING_INPUT,
  ],
});

ComponentRegistry.register('row-table', RowTableBlock, {
  namespace: 'app-shell',
  label: 'Row table',
  category: 'content',
  inputs: [
    { name: 'rows', type: ['array', 'string'], of: 'object', required: true, description: 'The rows, or a ${…} hole naming a list of them in the bound data. Every row is drawn, in order. A hole that resolves to anything but a list draws an error panel, never the empty state.' },
    { name: 'columns', type: 'array', of: 'object', required: true, description: 'The columns, in order: { path, label, format?, enum?, tones?, secondary? }. path is a dotted path into one row (owner.name); label is a string or an inline translation map. format is text (the default, drawn as written), date (a day) or datetime (an instant), both in the viewer\'s display locale and time zone, a date with no time being the day it names in every zone, enum (the value\'s label from enum: { value: label }; a value the map does not name is drawn as written) or badge (the value in a status chip: its label from the optional enum map as for enum, its colour from tones: { value: tone }, a tone being neutral, info, success, warning or danger; a value tones does not name is neutral). A field the row lacks, null or empty draws "—". secondary is a muted second line under the value: a list of 1 to 4 parts { path, label?, format? } joined by " · ", each a row value led by its optional word (a string or an inline translation map) and drawn as text, or with format date as a day, or with format datetime as an instant; a part whose value is missing is left out, and the line is drawn only when one part has a value. Below md (phone width) each row is a stacked card: the first column and the row\'s menu on top, then every other column as its label and value.' },
    { name: 'emptyLabel', type: ['string', 'object'], description: 'What the table says when there are no rows; "No rows to display" when omitted.' },
    { name: 'rowActions', type: 'array', of: 'object', description: 'Actions on each row, drawn in a trailing "⋮" menu: { name, label, visible?, type, target, values?, bodyExtra?, confirmText?, successMessage?, resultMessage?, variant?, params? }. name is a snake_case id; label a string or an inline translation map. visible is a CEL predicate over the row as record (record.source == \'marketplace\'); a row it rejects does not offer the action, and a row that offers none draws no menu. type is url (open target), api (send a request to target, POST, through the page\'s action runner) or object_action (run an action an object declares; last below). target may carry ${ctx.record.FIELD} tokens from the row: a url target is what a page button\'s url action opens (http(s)://, mailto:, or an in-app path starting with / or ./), an api target starts with / or http(s)://. values (api only) is the request body: { key: dotted row path }; a key opening with _ and recordId are refused. bodyExtra (api only) is constant body fields sent beside values: { key: value }, such as { status: \'paused\' }; a key that is also a values key or an input\'s name is refused, and so is a ${…} token (a row value goes in values). confirmText asks before running. successMessage (api only) is the success toast\'s text, a string or an inline translation map, its {{ record.FIELD }} holes filled from the row and its {{ result.FIELD }} holes from the answer; when omitted the toast names the action\'s label. resultMessage (api only) is a dotted path into the answer, such as adminAccessNote, from where a {{ result.FIELD }} hole reads: a string there is the success toast\'s text, shown as plain text; without one the toast says successMessage, else names the label. variant: danger (the object action\'s destructive mark, its one value taken here) draws the menu entry in the destructive colour and asks confirmText with a destructive confirm button. params (api only) are inputs the person fills in first, in one dialog headed by confirmText: { name, label, type, required?, placeholder?, helpText?, defaultFrom? }, type text (one line), textarea (several lines) or tags (a list of strings); name is the request key, sent beside values and bodyExtra and never a key of either; label, placeholder and helpText are strings or inline translation maps; defaultFrom is a dotted row path the input starts from. An empty required input holds the dialog open with a sentence naming it. On success the page\'s bound lists read again; a refusal shows the server\'s sentence. An entry of type: object_action runs an action an object declares, and is { name, type, object, action, recordId, label?, visible? } alone: object and action name the declared action, recordId is a dotted row path to the id of the object record it runs on, and label defaults to the declared action\'s own. Its confirmation, inputs, result dialog, success message and permissions are the declared action\'s: a row offers it when visible admits the row, the row has an id there and the caller holds the action\'s requiredPermissions; at the click the record is read, and the action\'s own visible and disabled decide. A key the block does not read is refused with an error panel naming it.' },
    { name: 'rowActionsFallback', type: ['string', 'object'], description: 'Drawn in the actions cell of a row that offers no action, in place of the menu (on a phone card, on its own line under the title); nothing when omitted. Read only beside rowActions.' },
    API_BINDING_INPUT,
  ],
});

ComponentRegistry.register('avatar-stack', AvatarStackBlock, {
  namespace: 'app-shell',
  label: 'Avatar stack',
  category: 'content',
  inputs: [
    { name: 'items', type: ['array', 'string'], of: 'object', required: true, description: 'The avatars, in order: { name, src? }, or a ${…} hole naming a list of them in the bound data. Each draws its picture, else the person\'s initials on a colour keyed by the name.' },
    { name: 'maxVisible', type: 'number', description: 'How many avatars are drawn, overlapping, before the +N count; 5 when omitted.' },
    { name: 'total', type: ['number', 'string'], description: 'The whole count, when items holds only the first few (a number or a ${…} hole); the list\'s length when omitted. +N is total minus the avatars drawn.' },
    { name: 'label', type: ['string', 'object'], description: 'The stack\'s accessible name, e.g. Members: a string or an inline translation map.' },
    API_BINDING_INPUT,
  ],
});
