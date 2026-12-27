# ADR-0167: The page frame — posture from the page type, one centred content column, one `h1`, `?tab=` on app pages, one tone vocabulary

**Status**: Proposed (2026-12-15) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge adopts this record. Until then every decision below is a proposal, except where it repeats a ruling. **This record declares; it implements nothing**: no schema, no code, no changeset. Each mechanism is a card of the topic ([Implementation split](#implementation-split)).

- **Date**: 2026-12-15
- **Amended**: 2026-12-23, by the maintainer's word, verbatim: 「改成 48，立卡」, as card [#43758](https://github.com/objectstack-ai/objectstack/issues/43758) records it. From 768px up the console's page bar is 48px, where this record said 44px. The word gives the number; the width it starts at and the rows that share it are that card's reading. Every other decision stands. See [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up).
- **Card**: [#41431](https://github.com/objectstack-ai/objectstack/issues/41431) (p1, `area:ux`), row F5a of the topic [#41429](https://github.com/objectstack-ai/objectstack/issues/41429), "one interface standard for the platform".
- **Decided by**: the maintainer, in the rulings the topic records ([Provenance](#provenance)). What the card and those rulings leave open, this record decides, and each such point is listed under [Decided here](#decided-here) so that the merge can strike it.
- **Revises**: one sentence of the maintainer's ruling of 2026-11-21 on the custom-page header (card #36111, landed by PR #36131): on a column page the page's name is again drawn inside the page, and it stays in the bar as well. [Provenance](#provenance) says which sentences of that ruling stand; [Decided here](#decided-here) point 6 is the part the merge keeps or strikes.
- **Builds on**: [ADR-0065](./0065-sdui-styling-model.md) (SDUI styling is a token-constrained style object, never arbitrary classes); ObjectUI ADR-0060 (`ui/docs/adr/0060-product-neutral-renderer.md`: the renderer is product neutral, a page that cannot be composed is fixed by a generic block); ObjectUI ADR-0054 C3 (`ui/docs/adr/0054-ui-testability-contract.md`: state a user can return to is in the address); [ADR-0049](./0049-no-unenforced-security-properties.md) (enforce or remove: nothing is declared that the runtime does not deliver).
- **Leaves unchanged**: list pages and record pages (their full-width toolbar, their width, their title); dashboards, reports and the report index, which use the console's page header, are not page types, and keep the bar's heading as it is; the 44px height of the console's page bar *(Amended 2026-12-23 on the maintainer's ruling, #43758: 48px from 768px up, see [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up))*; the app shell's own top bar; `page:tabs` on a record page and how `RecordDetailView` addresses it; every existing enum that names a status colour on a block other than `badge`, the hero block and `alert`; every page a card of the topic does not name.
- **Consumers**: `@object-ui/components` (the page renderer, `badge`, `alert`); `@object-ui/app-shell` (the page route, the console's page header, the hero block); `@object-ui/types` (block inputs); `@objectstack/lint` (the SDUI style rule); the cloud console's pages in objectstack-ai/cloud; the AI authors that write page metadata.
- **Inputs**: the tree was read on `main` at `e9c44f7a`; objectstack-ai/cloud at `e818a1e`. The topic's mockup (linked from the topic) could not be opened from the authoring session, so every value below comes from the topic's text, not from the drawing.

---

## Provenance

- **The requirement** is the maintainer's, on 2026-12-15, as the topic records it:

  > 「你现在开发界面有在用什么专门的界面设计规范或者组件库吗？总感觉界面风格很多不一致」

  > 「这个应该是平台统一的规范比较好吧？」

- **The order of work**:

  > 「按这个顺序，先出效果图」

  Tokens and the page frame come first, the written standard last.

- **No single-use block**:

  > 「套餐就这个页面用到，需要单独开发吗？」

  The pricing page composes existing blocks. The same answer bounds this record: it adds no block and no page property.

- **The values**, from the topic's "Values the cards use", which the maintainer saw as mockups:
  - type scale 30 / 24 / 16 / 14 / 12 / 11 / 10 px; body and descriptions 14; page title 24, phone 20; 10px only inside dense framework UI, not offered to page metadata;
  - settings and landing pages: a 24px title inside a centred content column, 720px for forms, 960px when the page holds a table; sections not wrapped in cards; the danger zone in a red-outline box;
  - list and record pages keep the full-width toolbar;
  - the bar stays 44px. The mockup drew 48px and was overruled. *(Amended 2026-12-23: on that day the maintainer ruled 「改成 48，立卡」, recorded on card #43758, and that ruling replaces this value; see [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up).)*

- **An earlier ruling on the same title, which this record revises in one sentence.** On 2026-11-21T15:29Z the maintainer ruled on the header of custom pages (ruling record [7064921354](https://github.com/objectstack-ai/objectstack/issues/36111#issuecomment-7064921354) on card #36111, landed by PR #36131). As that record words it: every custom page gets the same shared page header as dashboards, "the page name on the left, the top-right button group on the right"; and the page name the renderer draws by itself when a page has no titled `page:header` "folds into that header and is no longer drawn twice (the dashboard precedent)".
  - **What stands.** The shared header on every custom page, with the page's name on its left and the button group on its right; "html and react pages get the shared header too"; an authored `page:header` "is drawn as before", and when its title equals the page's name "the name shows twice, which is accepted"; the interface-mode page's own row stays replaced by the shared header (that page is a toolbar page here, [D1](#d1)); dashboards and reports keep the header's heading.
  - **What this record replaces.** The fold, on column pages only. The topic's newer ruling puts the title inside the column, so on a `utility`, `home` or `app` page the renderer draws the name itself again ([D3](#d3)).
  - **What follows, and is this record's own reading.** The ruling's first sentence keeps the name in the header and the topic's ruling draws it in the column, so from 768px up a column page shows its name twice: as location text in the bar and as the title under it. That is the state "no longer drawn twice" removed. This record keeps both and says so ([Decided here](#decided-here) point 6): the maintainer's merge adopts the double name as a revision of that sentence, or strikes point 6 and the bar then carries no name on a column page.

- **The card's two constraints**, verbatim: "Posture derived from page type (utility / home / app / record / list) — ⛔ no new metadata property." and "Tone vocabulary once: badge and hero use neutral / info / success / warning / danger; `alert` keeps the spec's `AlertSeveritySchema` (info / warning / error / success) and maps error→danger colours."

## TL;DR

1. **Posture comes from the page type.** `utility`, `home` and `app` pages are drawn in the *column* posture; `list` and `record` pages keep the *toolbar* posture they have. No metadata key says which ([D1](#d1)).
2. **One content column.** A column page's body is centred and at most 720px wide, or 960px when the page holds a table. A page that already declares `main` `width: 'full'` keeps the full width ([D2](#d2)).
3. **One `h1`, drawn in the column.** The page renderer draws the title at 24px (20px on a phone) at the top of the column. The bar above it draws no heading; it still names the page, as plain text ([D3](#d3)).
4. **App-page tabs are `page:tabs` with `?tab=`.** The page route reads and writes `?tab=` through the helper the record page already uses. No tab-navigation block is added ([D4](#d4)).
5. **One tone vocabulary.** `badge` and the hero block take `neutral / info / success / warning / danger`. `alert` gains `severity` with the spec's `info / warning / error / success` and draws `error` in the danger colours; where it is set it decides the colours over the block's older `variant` ([D5](#d5)).
6. **The scale is enforced where it is written.** The `ui/` source lint blocks new `text-lg`, `text-xl` and `text-4xl` or larger, as it blocks new pixel sizes ([D6](#d6)).
7. **Phone.** Below 768px: a 20px title, 16px side padding, no bar ([D7](#d7)).

Each bullet of the card's scope has one executable sentence; [the table](#rules) lists them.

## Context

### What exists, as measured {#what-exists}

**Width.** `ui/packages/components/src/renderers/layout/page.tsx#getPageMaxWidth` caps the page body by type: `utility` 896px, `app` 1280px, `home` 1536px, `record` 1280px. A page whose `main` region declares `width: 'full'` has no cap (`packages/spec/src/ui/page.zod.ts#PageSchema` refuses every other width on `main`). `packages/spec/src/ui/page.zod.ts#PageTypeSchema` documents that the three region types "differ only in the content width the console gives them".

**Titles.** The topic counts five spellings of a page header. On this tree a page title is drawn at these points, each at its own size:

| Drawn by | Where | Size |
|---|---|---|
| the page renderer's implicit title | `ui/packages/components/src/renderers/layout/page.tsx#PageRenderer` | 30px, bold |
| an authored `page:header` | `ui/packages/components/src/renderers/layout/containers.tsx` | 24px, semibold |
| the console's page header, row posture | `ui/packages/app-shell/src/layout/PageHeader.tsx#PageHeader` | 16px, 18px from 640px up |
| the same component, Setup posture | same | 18px, the description under it |
| the same component, list posture | same | 14px in a 44px bar |
| the layout package's page header | `ui/packages/layout/src/PageHeader.tsx#PageHeader` | 24px, 30px from 768px up |

**Who draws the `h1` today.** From the phone breakpoint up, the page route (`ui/packages/app-shell/src/views/PageView.tsx`) draws the console's page header above the page and sets `ui/packages/components/src/renderers/layout/page-title-host-context.ts#PageTitleHostContext`. While it is set, the page renderer draws neither its title nor its description, and an authored titled `page:header` steps down to an `h2`. On a phone the route draws no header and the renderer draws the 30px title. So one page has a 16–18px title on a desktop and a 30px one on a phone, and neither sits in the page's own column. This desktop arrangement is the ruling of 2026-11-21 as PR #36131 landed it ([Provenance](#provenance)). Dashboards and reports draw the same header.

**Tabs.** `packages/spec/src/ui/component.zod.ts#PageTabsProps` describes a tab item's `value` as the "Stable `?tab=` URL token for this tab". Only the record page honours it: `ui/packages/app-shell/src/views/RecordDetailView.tsx` passes its page through `ui/packages/app-shell/src/utils/pageTabsUrlSync.ts#withPageTabsUrlSync`. The page route does not, so on an `app` page the same key is declared and not delivered. A navigation entry of type `page` already forwards its `params` as a query string (`ui/packages/layout/src/NavigationRenderer.tsx`).

**Tones.** The hero block's `statusTone` takes `neutral / success / warning / danger` (`ui/packages/app-shell/src/console/blocks/productBlocks.tsx#HeroBlock`, as measured before D5 added `info`). `badge` has no tone; a status badge is assembled from colour classes each time. `packages/spec/src/ui/alert-severity.ts#AlertSeveritySchema` is `info / warning / error / success`, shared by the record banner and an action's notices. The `alert` block does not take it today: `ui/packages/components/src/renderers/data-display/alert.tsx` registers `variant` (`default` / `destructive`) and no `severity`.

### Who needs it

Measured on the two trees named under Inputs:

- **Organization settings in the cloud console** is five `app` pages, each drawing a hand-built row of links that stands in for a tab strip (`organization-settings-shell.ts` in objectstack-ai/cloud's tenant service package). Its own header says why it is not one page with `page:tabs`: the console "reads and writes `?tab=` on a record page only", "so a sidebar item could not open a given tab". Four of the five declare `main` `width: 'full'`, and the settings pages build their own column by hand.
- **The AI governance report** in objectstack-ai/cloud is an `app` page that authors `page:tabs` with an explicit `value` per tab. Its tab is lost on reload today.
- Of the 25 page files in the two trees that author a `utility`, `home` or `app` page, 17 declare `main` `width: 'full'`. Of the 8 that do not, 6 are source pages (`kind: 'html'` or `'react'`, which have no regions), and the other two are a form wizard and a settings page.

### What is missing

A rule that says, for each kind of page, where the title is, how wide the body is, and who draws what. Without it the tokens of the topic's card F1 have no frame to land in, and each of the cards behind this one would decide it again.

## Decision

Two words used below. The **bar** is the console's page bar: the 44px row under the app shell's top bar that today holds a list page's name and actions. *(Amended 2026-12-23 on the maintainer's ruling, #43758: 48px from 768px up; see [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up).)* The **column** is the centred box that holds a column page's title and content.

### D1 — Posture is derived from the page type {#d1}

**Rule.** A page's posture is read from its `type` and from nothing an author writes: `utility`, `home` and `app` are drawn in the column posture, `list` and `record` in the toolbar posture, and no metadata key, block input or page property selects or overrides a posture.

| `type` | Posture | Title | Body width |
|---|---|---|---|
| `utility`, `home`, `app` | column | in the column, 24px ([D3](#d3)) | 720px or 960px, centred ([D2](#d2)) |
| `list` | toolbar | in the bar, as today | full width, as today |
| `record` | toolbar | the record's `page:header`, as today | as today |

A hand-built console page that has no page metadata (a Setup settings page, a metadata admin page) takes the posture of the type it stands in for: a settings or landing page is a column page, a record list is a toolbar page. Inside Setup the route still selects the Setup header (`ui/packages/app-shell/src/console/setupApp.ts#useInSetupApp`); on Setup's settings pages that header moves its title into the column, and on Setup's list pages it is unchanged.

The three region types keep their names and their meaning to the readers that branch on them (the print door leaves `utility` out). They no longer differ in width on a region page.

### D2 — The content column {#d2}

**Rule.** A column page that is built from regions draws its title, its description and every region inside one centred column whose content box is at most 720px wide, or at most 960px when the page holds a table anywhere in its tree; a page whose `main` region declares `width: 'full'` keeps the full width, and that existing key is the only way to leave the column.

- **On a full-width page the column is the page's whole width.** The title and the description are still the first things inside the body. They start at the body's left edge, on the same edge as the content under them, and are not centred.

- **"Holds a table" is derived, never authored.** The renderer reads it from the page's blocks, the way it reads a block's span from `ui/packages/components/src/renderers/layout/page-block-span.ts#PAGE_BLOCK_SPANS`: one table of registered block types that draw rows in columns, kept beside that one and read by the renderer and by the Studio page designer. A table inside a tab that is not showing counts, so the column does not change width when the user switches tabs.
- **Rails sit inside the column.** A `sidebar` or `aside` region takes its width from the column. A page that needs more room than 960px declares `main` `width: 'full'`.
- **A source page is not capped by this rule.** A page of `kind: 'html'` or `'react'` composes its own layout and has no regions to read, so it keeps the cap `getPageMaxWidth` gives its type today. [D3](#d3) still applies to it: the frame draws its title above the source, inside that cap ([D3](#d3), "A source page").
- **Sections are not cards.** A section of a column page is a 16px semibold `h2`, an optional 14px description in the muted colour, and its content, set apart from the next section by space and a hairline. A card is drawn around one item of a set (a plan, an environment, a member), never around a whole section to group it.
- **The danger zone is the one outlined box.** A column page's destructive actions sit last on the page in a single box with a 1px outline in the danger tone's colour token; each is a row with a label, one sentence on the consequence, and a danger button. It is composed from existing blocks and the tokens of card F1: no block type is added for it, and no raw colour is written.

### D3 — One `h1`, and who draws it {#d3}

**Rule.** Every page has exactly one `h1`; on a column page it is the page's title, drawn by the page renderer as the first thing inside the column at 24px (20px below 768px), semibold, from the page's `label`, and the bar above it draws the page's name as plain text, never as a heading.

- **An authored title takes the renderer's place, not a second place.** When the author put a titled `page:header` in a region, that header is the `h1` at the same size and the renderer draws no implicit title (`ui/packages/components/src/renderers/layout/page.tsx#pageHeaderOwnsTitle`, unchanged). On a column page it is no longer stepped down to an `h2`, because no host above it holds a heading.
- **The description** is drawn under the title at 14px in the muted colour, inside the column.
- **The host switch stays a host switch.** `PageTitleHostContext` remains for a host that draws a title bar of its own. The console sets it for no column page. It is never metadata.
- **The bar** on a column page is 44px: the page's name as location on the left, the page's actions and the shell's button group on the right. *(Amended 2026-12-23 on the maintainer's ruling, #43758: 48px from 768px up; see [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up).)* From 768px up the name is therefore on screen twice, small in the bar and as the title in the column. The ruling of 2026-11-21 had removed exactly that, and this record brings it back knowingly ([Provenance](#provenance); [Decided here](#decided-here) point 6): the bar stays put while the page scrolls, so it is what names the page once the title has scrolled away, and it is where the button group already sits. A phone draws no bar and shows the name once. On a toolbar page nothing changes: a list page's bar holds its `h1`, a record page's `page:header` is its `h1`.
- **A hand-built column page** gets the same title from the console's page header component, which draws it in the column in place of its Setup title row. No page writes an `h1` of its own.
- **A source page gets the same title, and its own headings start at `h2`.** On a page of `kind: 'html'` or `'react'` the renderer draws the title and the description above the source, as on a region page, so a source page has its `h1` whether or not its author wrote one. [ADR-0081](./0081-trusted-react-page-tier.md) Decision §2 stands as written: `h1` stays a tag a page's source may use, and nothing is refused. What this record adds is that on a page route the frame has already drawn the `h1`, so an `h1` in the source is a second one, against the rule above. Three of the six measured source pages write one (`task-desk`, `renewals-pipeline` and `crm-workbench` in the showcase, each a near copy of the page's name). They carry two `h1` today as well, one of them in the bar; with the title in the column the two are drawn one under the other. Card F5b-1 edits those three in the pull request that moves the title. A customer's source page that wrote its own `h1` shows the name twice in the page until its heading is removed or made an `h2`, and F5b-1's changeset says so ([Decided here](#decided-here) point 13).
- **The move is one change.** The change that draws the `h1` in the column removes it from the bar in the same pull request, so no released build has a column page with two `h1` or with none.

### D4 — App-page tabs: `?tab=` on the page route {#d4}

**Rule.** Tabs on an `app`, `home` or `utility` page are the existing `page:tabs` block, and the page route (`PageView`) reads `?tab=` into it and writes the user's choice back through `withPageTabsUrlSync`, with the semantics the record page already has; no tab-navigation block and no new key is added.

- **Same semantics as the record page.** The query key is `tab` (`ui/packages/app-shell/src/urlParams.ts#RECORD_DETAIL_TAB_PARAM`). Its value is the tab item's `value`. A value that names no tab, or a tab the viewer cannot see, opens the first visible tab without an error. A switch replaces the history entry and keeps its state, so Back leaves the page instead of stepping through tabs, and reload, Back and Forward return to the tab the entry held.
- **Opening a given tab from the sidebar** uses what exists: a `page` navigation entry with `params: { tab: '<value>' }`. On a page route `tab` belongs to the frame; a page does not use it as a parameter of its own.
- **Reach.** The helper passes the value to every `page:tabs` it reaches through `regions`, `components` and `children`; each honours it only when it names one of its own tabs. A strip inside another tab's content is not addressed. A page that wants an addressable strip gives its tabs explicit `value`s, unique on the page.
- **Why this and not a tab-navigation block** is under [Alternatives](#alt-tabs).

### D5 — Tone vocabulary {#d5}

**Rule.** A new block input that picks a status colour is named `tone` and takes exactly `neutral`, `info`, `success`, `warning` or `danger`; `badge` gains it, the hero block's existing `statusTone` keeps its name and takes the same five, and `alert` gains `severity` with the spec's `AlertSeveritySchema` values and draws them in the tone colours by one fixed map.

| `alert` `severity` | Drawn in the colours of tone |
|---|---|
| `info` | `info` |
| `success` | `success` |
| `warning` | `warning` |
| `error` | `danger` |

- **On `alert`, `severity` decides the colours and `variant` stays for the pages that have it.** The block has `variant` (`default` / `destructive`) today and no `severity`. Once `severity` exists: when it is set it alone picks the colours, and `variant` is not read for them, whatever it says; when it is not set, `variant` draws exactly as it does today, `destructive` included (card #41434's acceptance pins that). `variant` gains no value and is not offered for new pages: a page that wants a status colour on an `alert` writes `severity`. Setting both is not refused, because a stored page that has `variant` must keep parsing when `severity` is added to it ([Decided here](#decided-here) point 14).
- **Two vocabularies for a status colour, no aliases.** `severity` says how serious a notice is and is an existing closed spec contract shared with the record banner and action notices; `tone` says which colour pair a chip is drawn in. `alert`'s `variant` is neither: it is an older input that this record leaves in place and does not extend. `badge` refuses `error`, `alert` refuses `danger` and `neutral`, each at the parse, and neither accepts the other's word as a synonym.
- **Colours come from the tokens of card F1**, a subtle background with its text colour per tone, in both themes. No tone is drawn from a raw palette class or a hex value.
- **Existing enums are not renamed here.** The hero block's `statusTone` keeps its name, and toast, progress, timeline and button variants keep their values. They are not precedent: a new input that names a status colour follows the rule above.

### D6 — The type scale in `ui/` source {#d6}

**Rule.** The `ui/` source lint of card F6 blocks every new use of a default size class that is off the scale, which is `text-lg` (18px), `text-xl` (20px) and `text-4xl` or larger, with or without a breakpoint prefix, under the same per-file shrink-only baseline as `text-[Npx]`; `text-xs`, `text-sm`, `text-base`, `text-2xl` and `text-3xl` are on the scale and stay allowed.

- The phone title's 20px is not a step of the scale. It is written once, in the frame's own title style, and nowhere as a utility class at a call site, so the rule needs no exception list. That style is one named rule in the stylesheet, beside the tokens of card F1 (24px with a 32px line; 20px with a 28px line below 768px), in both stylesheets F1 keeps in step (`ui/apps/console/src/index.css` and `ui/packages/components/src/index.css`). The lint of card F6 reads classes in source files, and a stylesheet rule is not one.
- Page metadata is card F9's, not F6's: the SDUI style rule offers page authors 30 / 24 / 16 / 14 / 12 / 11 and not 10, which stays inside dense framework UI.
- This widens a check the topic already ordered ("检查只拦新增"). It adds no gate.

### D7 — Phone {#d7}

**Rule.** Below 768px (`ui/packages/app-shell/src/hooks/usePhoneViewport.ts#PHONE_BELOW_WIDTH`) a column page draws its title at 20px with a 28px line, gives the column the viewport's width less 16px on each side, stacks its sections and rails in one column, and draws no bar: the phone keeps the app's top bar alone, as today.

- From 768px up the side padding is 24px and the title is 24px with a 32px line.
- A tab strip wider than the column scrolls sideways; it does not wrap.
- Touch targets keep the 44px minimum the console already applies below 768px.

### The card's scope, one sentence each {#rules}

| Scope bullet of the card | The sentence |
|---|---|
| New ADR citing ADR-0065 and ADR-0060 | this record; see "Builds on" for which ADR-0060 |
| Posture derived from page type | [D1](#d1) Rule |
| Content column rule | [D2](#d2) Rule |
| Who draws the single `h1`; title 24 / 20 | [D3](#d3) Rule |
| App-page tabs: pick one | [D4](#d4) Rule |
| Tone vocabulary once | [D5](#d5) Rule |
| Whether F6 blocks off-scale default classes | [D6](#d6) Rule |
| Phone rules | [D7](#d7) Rule |

## Decided here where the card and the rulings were silent {#decided-here}

Each point is this record's own reading. The merge adopts it; the maintainer can strike any of them.

1. **"ADR-0060" is read as ObjectUI ADR-0060**, the product-neutral renderer. This registry's own ADR-0060 is the conformance-ledger pattern and does not bear on a page frame.
2. **The column applies to all three region types** ([D1](#d1)), `home` included, as the topic's "设置/首页类" says. The types then differ in width on no region page.
3. **720 or 960 is derived from the page's blocks** ([D2](#d2)), not from the type and not from a key. The ruling words it by content ("forms", "when the page holds a table").
4. **`main` `width: 'full'` is the way out of the column**, and a source page keeps today's cap ([D2](#d2)). Neither is in the ruling; both keep pages the topic does not name as they are. On a full-width page the title sits at the body's left edge.
5. **Rails sit inside the column** ([D2](#d2)).
6. **The bar on a column page is the 44px bar**, with the page's name as plain text ([D3](#d3)). The topic's ruling fixes the bar's height; that it is the same bar on every posture is read from it. *(Amended 2026-12-23 on the maintainer's ruling, #43758, which now fixes the height: 48px from 768px up. The rest of this point stands; see [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up).)* **This is the one point that meets an earlier ruling.** With it, a column page shows its name in the bar and in the column from 768px up, which the ruling of 2026-11-21 on card #36111 had removed ("no longer drawn twice", [Provenance](#provenance)). Kept, the merge revises that sentence for column pages. Struck, the bar on a column page carries the page's actions and the button group only, its left side is empty, and nothing names the page after the title scrolls away. The mockup could not be opened from the authoring session: if its bar shows no page name, striking this point is what was approved.
7. **Title weight is semibold, line heights 32px and 28px; a section heading is 16px semibold** ([D2](#d2), [D3](#d3), [D7](#d7)).
8. **`?tab=` switches replace the history entry** ([D4](#d4)), as on the record page. Card F5c's "back/forward keep the tab" is read as: returning to the entry restores its tab.
9. **`tab` is the frame's query key on a page route** ([D4](#d4)).
10. **`tone` is the name of any new status-colour input** ([D5](#d5)); existing enums are left alone.
11. **`text-4xl` and larger are blocked with `text-lg` and `text-xl`** ([D6](#d6)); the card asked only about the last two.
12. **Phone side padding is 16px and from 768px up 24px** ([D7](#d7)). The mockup was not readable from the authoring session; today's values are 12, 16 and 24px across three breakpoints.
13. **The frame draws the title on a source page too, and a source page's own headings start at `h2`** ([D3](#d3)). ADR-0081 Decision §2 is not amended. The other reading, that the renderer draws no title on a source page, is under [Alternatives](#alt-source-title).
14. **On `alert`, `severity` decides the colours when it is set, and `variant` stays** ([D5](#d5)), unextended and not refused beside `severity`.

## Not decided here

- The names of the tokens and classes (card F1), and the hex-to-HSL values of the dark theme.
- Which registered block types count as a table ([D2](#d2)): card F5b-1 writes that table from the registry.
- Whether `utility`, `home` and `app` stay three types once they no longer differ in width on a region page. ADR-0049 applies to a distinction nothing reads, and it is its own card after F5b-1 lands, not a rider on it.
- Whether the source-page validator of ADR-0080 warns on an `h1` in a page's source ([D3](#d3)). Until a card adds that, a second `h1` is visible at first render and flagged by nothing; card #41441 (F8a) writes the rule into the skills.
- Whether the cloud console's organization settings stay five pages or become one page with `page:tabs`. That is cloud row C2's choice; [D4](#d4) makes both possible.
- The toolbar of list and record pages, and the app shell's top bar.
- Studio's detail pages on the frame, and a component showcase page (the topic's "Later").

## Implementation split

| Decision | Card | Note |
|---|---|---|
| [D2](#d2), [D3](#d3), [D7](#d7) on metadata pages | #41435 (F5b-1) | `getPageMaxWidth`, the title in the column, the table of table-like blocks. It must also stop the page route from setting the host switch and stop the bar from drawing a heading on column pages, in the same pull request ([D3](#d3), last bullet). It updates the `PageTypeSchema` prose that says the three types differ in width, removes the `h1` the three showcase source pages write ([D3](#d3)), and its changeset names the three changes to unedited pages listed under [Consequences](#consequences). |
| [D1](#d1), [D3](#d3) on hand-built Setup pages | #41436 (F5b-2) | The console's page header: title into the column, the 44px bar keeps location and actions. |
| [D4](#d4) | #41440 (F5c) | `PageView` plus the existing helper. No new block, so no types, manifest or ratchet change. |
| [D5](#d5) | #41433 (F2), #41434 (F3) | `badge` `tone`, hero `statusTone` gains `info`, `alert` gains `severity` and the map; `severity` over `variant`, `variant: 'destructive'` unchanged. |
| [D6](#d6) | #41437 (F6), #41438 (F9) | The source lint's class list; the metadata rule's six sizes. |
| tokens every decision draws from | #41432 (F1) | Not blocked by this record. The SDUI token table does not offer 10px. |

*(Amended 2026-12-23 on the maintainer's ruling, #43758: the bar that the row of #41436 calls "the 44px bar" is 48px from 768px up; see [the amendment](#amendment-2026-12-23-43758-the-page-bar-is-48px-from-768px-up).)*

## Consequences

- **Positive.** A page's title is in one place at one size on every column page, on a desktop and on a phone. An author picks a page type and gets the frame; there is no width, posture or title-size key to get wrong. A key the spec already describes (`value`, "the `?tab=` URL token") is honoured on every page that can carry `page:tabs`. A status chip has one input with five values.
- **Pages that change without being edited.** Every region page of type `utility`, `home` or `app` that does not declare `main` `width: 'full'` becomes narrower: from 896, 1536 or 1280px to 720 or 960px. On the two trees measured, that is a form wizard and one settings page; the wide pages already declare the full width. A customer's wide `home` page that never declared it will narrow, and its fix is that one existing key. F5b-1's changeset says so.
- **Every column page gains its title inside the page on a desktop, not only the pages that narrow.** Today, from 768px up, the bar holds the title and the description and the renderer draws neither (`showPageTitle` in `ui/packages/components/src/renderers/layout/page.tsx`). With the host switch off, every column page that has a `label` and no titled `page:header` draws the 24px title, and its description, inside the page. That is all 25 measured page files less any with a titled `page:header`: the 17 that declare the full width and the 6 source pages as much as the 2 that narrow. A page that built its own heading from other blocks shows the page's title above that heading until the page is edited. In objectstack-ai/cloud those are the six hero-led pages (`welcome`, `environments`, `get-started`, `organization-switch`, `pricing`, `organization-settings`), from the day the cloud pin moves past the release that carries F5b-1 (the topic's row C1) until the page rows C2 and C3 land. A source page that wrote its own `h1` is the same case ([D3](#d3)). F5b-1's changeset says so, as it does for the width.
- **The page's name is on screen twice on a column page from 768px up**, in the bar and in the column, unless [Decided here](#decided-here) point 6 is struck. The ruling of 2026-11-21 had removed that; see [Provenance](#provenance).
- **The bar's title is no longer a heading on column pages.** Tests that find a console page by its `h1` in the bar move to the column's `h1`.
- **Three page types render alike.** See "Not decided here".
- **Cost.** One derived table of table-like block types to keep beside the span table. A new block that draws rows in columns and is not added to it gets a 720px column.

## Alternatives considered

Each is weighed on the four axes a decision in this repository is weighed on: whether a real, measured use needs it; whether it is sound in the long run (contract first, no workaround); whether it makes a page harder for an AI author to get wrong; and whether it keeps the declared surface from spreading at this stage.

### A tab-navigation block instead of `?tab=` {#alt-tabs}

A new block that draws a row of links to sibling pages and marks the current one, so that "tabs" are separate pages.

- **Measured use.** Its one would-be consumer is the cloud console's five settings pages, which build that row by hand. Their own header gives the reason they are five pages: the page route does not honour `?tab=`, so a sidebar entry cannot open a tab. [D4](#d4) removes that reason. The other measured author, the governance report, already writes `page:tabs` with `value`s and needs only the address. The second reason the cloud header gives, that each page reads only its own data, holds for `page:tabs` too: a tab that is not showing is not mounted, unless it reports a list count.
- **Long run.** The spec already declares `?tab=` on `page:tabs`. Adding a block leaves that declaration undelivered on app pages and creates a second way to write tabs. Honouring it closes the gap with the mechanism the record page has.
- **AI authorship.** The block makes an author repeat, on each of N pages, N route strings and a mark for the current one. A wrong route or a wrong mark parses and renders. With `page:tabs` the author writes the tabs once and the host owns the state.
- **Spread.** A new block changes the block inputs, the types and their zod, the manifest and the registered-types ratchet. `?tab=` changes none of them.

All four point the same way. If the cloud console keeps five pages for a reason of its own, they keep working unchanged.

### Posture as a page property

A `posture` or `layout` key on the page. Refused by the card ("no new metadata property"), and on the axes: no measured author needs a posture its type does not give; it would be a second answer to the question the type already answers; an author could then write a `list` page in the column posture, which no renderer draws; and it is a new key on the most-authored type.

### Width from the type: `utility` 720, `app` 960, `home` wide

It reuses the three types and reads no blocks. Not chosen: the ruling words the width by content, and the measured settings pages are all `app`, so a form page would need retyping to `utility` to be 720px, by a name that does not say "narrow". An author would pick a width by picking a type; deriving it from the blocks leaves nothing to pick. It would also keep `home` out of the column, against the topic's "设置/首页类".

### An authored `maxWidth`

A numeric or enumerated width on the page. Refused for the reason `main` takes only `width: 'full'` today: three of the four widths it once accepted changed nothing on screen. One derived rule and one existing opt-out is the smaller contract.

### The host bar keeps the `h1`

The console's bar draws the title, as today, at 24px. Not chosen: the ruling puts the title inside the column, a bar spans the full width so the title would not align with the content under it, and the phone draws no bar, so the title would still have two homes.

### No page name in the bar on column pages {#alt-bar-name}

The bar on a column page carries the actions and the button group and no name, so the name is drawn once, as the ruling of 2026-11-21 has it. Not chosen, and left for the merge to choose ([Decided here](#decided-here) point 6): the bar is the only part of the frame that stays while the page scrolls, so without the name nothing says which page this is below the first screen; and its left side would be empty on these pages and filled on every other. It costs no key and no extra work either way.

### The renderer draws no title on a source page {#alt-source-title}

A source page owns everything under the bar, its heading included, as ADR-0081 Decision §2 allows. Not chosen: three of the six measured source pages write no `h1`, and once the bar's heading is gone they would have none; an author, a person or an AI, who forgets the heading gets a page with no `h1` and no check says so, whereas a doubled title is seen at first render; and the title would be the frame's on a region page and the author's on a source page, at whatever size the author wrote (the three measured ones use 24, 18 and 24px, bold or semibold).

## References

- Topic [#41429](https://github.com/objectstack-ai/objectstack/issues/41429) and its cards #41431–#41441.
- Ruling record [7064921354](https://github.com/objectstack-ai/objectstack/issues/36111#issuecomment-7064921354) on card #36111 (2026-11-21), landed by PR #36131: the shared header on every custom page.
- [ADR-0065](./0065-sdui-styling-model.md); `ui/docs/adr/0060-product-neutral-renderer.md`; `ui/docs/adr/0054-ui-testability-contract.md`; [ADR-0049](./0049-no-unenforced-security-properties.md); [ADR-0080](./0080-ai-authored-ui-jsx-source.md) and [ADR-0081](./0081-trusted-react-page-tier.md) (source pages).

---

## Amendment (2026-12-23, #43758): the page bar is 48px from 768px up

**Status of this amendment**: one ruling of the maintainer, given on 2026-12-23 and recorded on card [#43758](https://github.com/objectstack-ai/objectstack/issues/43758), verbatim: 「改成 48，立卡」. `docs/adr/**` is a Tier H governed surface: this amendment is accepted by the merge that lands it, and with it everything below that goes past the ruling's words. **Change**: the height of the bar. Each sentence that sets that height, or repeats it as decided, keeps its text and carries a dated pointer here: the header's "Leaves unchanged", [Provenance](#provenance), the definition of the bar, [D3](#d3), [Decided here](#decided-here) point 6, and the row of #41436 in the [Implementation split](#implementation-split), whose pointer stands under the table. Every other decision stands as written.

- **The ruling.** As card #43758 records it, the maintainer asked for the console to be compared with Attio on two things, the height of the main screens' top bar and the style of the left menu's top row: 「对照右侧浏览器 attio 的界面，核心界面顶部栏高度和左侧菜单顶部栏的样式，对照 objectstack，提出优化改建意见。」 He was shown the measurements and two mockups, one at 44px and one at 48px, and answered 「改成 48，立卡」. The answer gives one number. It replaces the value this record took from the topic: "the bar stays 44px. The mockup drew 48px and was overruled".
- **What card #43758 reads into it.** The rest is that card's ask, written by the director seat that filed it. None of it is in the maintainer's answer:
  - the height holds from 768px up;
  - it is one height, declared once, for the page bar of a list page and of a column page, the list skeleton's bar, a record page's first row, the headers of the comments panels and the sidebar's first row;
  - the sidebar's first row gets a bottom line that meets the page bar's, and the app's name, the collapse button and the page's name in the bar share one centre line;
  - the collapsed sidebar's expand button and the slide-out sidebar follow the same line.

  That card's third ask, search and the bell at 28px in the sidebar's second row, is not this record's subject.
- **What the director seat added.** Card #43758 marks three points as the seat's own and not the maintainer's words (「总监席自己加的（不是维护者原话）」): the 48px includes the bar's bottom line; on a record page only the first row changes, the title row does not; the headers of the comments panels follow.
- **What changes.**
  - **The height.** From 768px up the bar is 48px, its bottom line included. In code that is the list posture and the column posture of `ui/packages/app-shell/src/layout/PageHeader.tsx#PageHeader`. Below 768px no height changes.
  - **One declaration.** The height is written once, as `ui/packages/components/src/custom/page-bar-height.ts#PAGE_BAR_HEIGHT`. The console's static boot frame (`ui/apps/console/index.html`) cannot import it and repeats the number.
  - **The rows that read it besides the bar**, as this amendment lands. The first row of a record's header, on the record page and in the record drawer (`ui/packages/components/src/custom/record-top-bar.tsx#RecordTopBar`); that row has no line of its own, and the title row under it, which carries the header's line, does not change. The headers of the two comments panels (`ui/packages/plugin-detail/src/comments/CommentsPanel.tsx#CommentsPanel`, `ui/packages/plugin-detail/src/comments/ViewCommentsPanel.tsx#ViewCommentsPanel`). The bar of the list skeleton (`ui/packages/app-shell/src/skeletons/SkeletonGrid.tsx#SkeletonGrid`). The first row of the docked sidebar, which also gains a bottom line (`ui/packages/app-shell/src/layout/UnifiedSidebar.tsx#UnifiedSidebar`), and the same row of the boot skeleton (`ui/packages/app-shell/src/console/ConsoleBootShell.tsx#ConsoleBootShell`).
  - **Where the lines meet.** In an app, from 768px up, no top bar is drawn above the page (objectstack#36112, `ui/packages/app-shell/src/layout/ConsoleLayout.tsx#ConsoleLayout`; design mode draws its own bar across the whole window). With nothing else above the page, the docked sidebar's first row and the page's bar start at the same height and their bottom lines meet.
- **What stands.** Everything else in this record. Which pages draw the bar, what it holds and the page's name in it as plain text are as they were: [D3](#d3) and [Decided here](#decided-here) point 6 change in the height and in nothing else. So is every width and every type size. The 44px in [D7](#d7) is the smallest touch target below 768px, not the bar. The table under [What exists](#what-exists) is a reading of the tree named under Inputs, not a decision, so its "14px in a 44px bar" carries no pointer.
- **Left open.**
  - **The floating menu.** While the sidebar is collapsed, its menu floats over the page as a panel set 8px in from the window's top, bottom and side, with a 1px border (`ui/packages/app-shell/src/layout/consoleSidebarRail.ts#RAIL_OVERLAY_PANEL`). Its first row has the same height and the same line, and sits 9px lower than the page's bar. Card #43758 asks that this slide-out sidebar follow the line. This amendment does not decide whether that row moves up onto the line or the panel keeps its 8px. The collapsed sidebar's expand button, the other half of that ask, is drawn in the bar's own row wherever a page has a bar.
  - **A banner above the page.** A standing banner (impersonation, the read-rate report, storage capacity) is drawn at the top of the content area and never spans the sidebar's column (`ui/packages/app-shell/src/layout/chromeBannerHost.tsx#ChromeBannerHost`). While one shows, the page's bar is lower by the banner's height and the sidebar's row is not, so the two lines part. Card #43758 does not name this case.
  - **Dashboards, reports and the approvals inbox.** Dashboards and reports draw the same component in its row posture. That posture does not read the declaration, and nothing in the approvals inbox does. Their height does not change here: card #43758 leaves it to "the next card of this pair".

> **Note (2026-12-25, card [#42883](https://github.com/objectstack-ai/objectstack/issues/42883); built by PR
> [#44276](https://github.com/objectstack-ai/objectstack/pull/44276) for
> [#43766](https://github.com/objectstack-ai/objectstack/issues/43766), merge `b8a60f341`) — dashboards, reports and
> the approvals inbox draw the list page's bar from 768px up.** Card #43766 is "the next card of this pair" that the
> last bullet above names. It gives as its source the maintainer's word of 2026-12-23 that this amendment records, 「改成
> 48，立卡」, answering a proposal whose second item was one bar height on every page. Four texts of this record no longer
> describe `main`. None of them is rewritten, and no decision changes. Read each with the point below it.
>
> - **The header's "Leaves unchanged": dashboards, reports and the report index "keep the bar's heading as it is".**
>   From 768px up, a page that passes no posture to the console's page header draws the list page's bar: 48px
>   (`ui/packages/components/src/custom/page-bar-height.ts#PAGE_BAR_HEIGHT`), a 16px icon, the title at 14px as the
>   page's one `h1`, no accent line, and every action of the page 28px high. The description is read behind an info
>   icon beside the title (`ui/packages/app-shell/src/layout/PageHeaderDescription.tsx`). That these pages are not
>   page types still stands.
>
> - **The table under [What exists](#what-exists): the row posture's title, "16px, 18px from 640px up".** Those sizes
>   are drawn below 768px only. From 768px up the title is 14px. The table is a reading of the tree at its date and no
>   decision.
>
> - **"The height": "In code that is the list posture and the column posture".** A page that passes no posture has the
>   48px bar too (`ui/packages/app-shell/src/layout/PageHeader.tsx#PageHeader`). Setup's posture, the title with its
>   description under it, is unchanged.
>
> - **"Left open", its last bullet: "That posture does not read the declaration, and nothing in the approvals inbox
>   does. Their height does not change here".** It reads the declaration now, and the approvals inbox draws the same
>   bar. That bullet is closed.
>
> Below 768px the row is as it was, one taller row with the accent line, and since card
> [#44686](https://github.com/objectstack-ai/objectstack/issues/44686) a crumb and the description are drawn on a line
> of their own under it (`ui/packages/app-shell/src/layout/PageHeaderPhoneDescription.tsx`).
