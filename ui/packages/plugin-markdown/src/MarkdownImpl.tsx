/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly"
import remarkGfm from "remark-gfm"
import { remarkAlert } from "remark-github-blockquote-alert"
import rehypeSanitize, { defaultSchema } from "rehype-sanitize"
import rehypeSlug from "rehype-slug"
import rehypeHighlight from "rehype-highlight"
import rehypeAutolinkHeadings from "rehype-autolink-headings"
import { ComponentRegistry } from "@object-ui/core"
import { ensureMarkdownStyles } from "./markdown-theme"
import { Mermaid } from "./Mermaid"

/**
 * Props for the Markdown component implementation.
 *
 * This component renders markdown content using react-markdown with GitHub
 * Flavored Markdown support. All content is sanitized to prevent XSS attacks.
 */
export interface MarkdownImplProps {
  /**
   * The markdown content to render.
   */
  content: string

  /**
   * Optional CSS class name to apply custom styling to the markdown container.
   */
  className?: string
}

// ─── Sanitize schema (ADR-0046 §3.3) ────────────────────────────────────
//
// rehype-sanitize runs LAST in the rehype chain, so it is the final gate:
// anything the enrichment plugins (slug / highlight / autolink / alert)
// emit that is not whitelisted here is stripped. We widen the default
// schema by exactly the code-free surfaces those plugins need:
//
//   • `id` on `*`               — already global; rehype-slug uses it so
//                                 intra-doc `#anchor` links resolve.
//   • `className` on `*`        — highlight token spans + alert callouts.
//   • `span`/`div` tags         — highlight wraps tokens in <span>; alerts
//                                 are a <div> callout.
//   • the autolink `<a>`        — heading anchor click target.
//
// Class names and ids cannot execute code; the dangerous vectors (script,
// style, event handlers, `javascript:` href, iframe/object/embed) stay
// blocked by the default schema and the `disallowedElements` belt below.
// `clobberPrefix: ''` keeps slug ids verbatim so author `#section` links
// match (a low DOM-clobbering risk on semi-trusted publisher content,
// accepted so anchors work). The default schema value-restricts className
// on a few tags (`a → data-footnote-backref`), and a per-tag restriction
// overrides the global allow — so we drop the restriction from `a`.
const dropClassNameRestriction = (entries: unknown[] | undefined): unknown[] =>
  (entries ?? []).filter((e) => !(Array.isArray(e) && e[0] === "className"))

const sanitizeSchema = {
  ...defaultSchema,
  clobberPrefix: "",
  tagNames: [...(defaultSchema.tagNames ?? []), "span", "div"],
  attributes: {
    ...defaultSchema.attributes,
    "*": [...(defaultSchema.attributes?.["*"] ?? []), "className"],
    a: [...dropClassNameRestriction(defaultSchema.attributes?.a), "ariaHidden", "tabIndex"],
  },
} as typeof defaultSchema

// remark-github-blockquote-alert emits the callout class under the raw
// HTML property name `class` (a space-joined string), not hast's canonical
// `className`. rehype-sanitize whitelists `className`, so a raw `class`
// property is dropped wholesale. Canonicalize `class` → `className` (and
// any string `className`) into a token array before sanitize runs, so the
// alert classes survive the `*` allow. hast element nodes only.
function rehypeNormalizeClassName() {
  const toTokens = (v: unknown): string[] =>
    typeof v === "string" ? v.split(/\s+/).filter(Boolean) : Array.isArray(v) ? (v as string[]) : []
  const visit = (node: { type?: string; properties?: Record<string, unknown>; children?: unknown[] }) => {
    if (!node || typeof node !== "object") return
    const props = node.properties
    if (props && (typeof props.class === "string" || typeof props.className === "string")) {
      props.className = [...toTokens(props.className), ...toTokens(props.class)]
      delete props.class
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child as typeof node)
    }
  }
  return (tree: unknown) => visit(tree as { children?: unknown[] })
}

// ─── Emphasis next to CJK full-width punctuation ────────────────────────
//
// CommonMark decides whether a `**` run can open or close emphasis from the
// characters on either side, and counts full-width punctuation (）。：，、
// 《》「」) as punctuation. A Chinese or Japanese sentence puts no space beside
// the run, so `**解决耗时（小时）**会被清空` (punctuation before the closer, a
// CJK letter after it) is not right-flanking and stays literal asterisks.
//
// `remark-cjk-friendly` replaces the attention tokenizer with the
// markdown-cjk-friendly rule, which reads a CJK character beside the run the
// way it reads the whitespace an English sentence would have there. It is
// listed first, ahead of remark-gfm, so it owns the emphasis tokenizer; ASCII
// emphasis, code spans and backslash escapes keep their CommonMark meaning.
// It changes how `*`/`_` runs tokenize and nothing else, so its output is the
// same `strong`/`emphasis` nodes rehype-sanitize already allows. The
// `parseOnly` entry leaves out the markdown serializer half, which this
// renderer never runs.
//
// The chat surface carries the same rule in
// `@object-ui/plugin-chatbot` (`src/chatMarkdownPlugins.ts`, a streamdown
// PluginConfig). Neither package depends on the other, so each imports the
// plugin itself; change the two together.
const remarkPlugins = [remarkCjkFriendly, remarkGfm, remarkAlert]
const rehypePlugins = [
  rehypeSlug,
  rehypeNormalizeClassName,
  // Skip code blocks tagged with an unknown language instead of throwing;
  // highlight only what it recognises.
  [rehypeHighlight, { detect: true, ignoreMissing: true, plainText: ["mermaid", "metadata"] }],
  [rehypeAutolinkHeadings, { behavior: "append", properties: { className: ["md-anchor"], ariaHidden: true, tabIndex: -1 }, content: { type: "text", value: "#" } }],
  [rehypeSanitize, sanitizeSchema],
] as React.ComponentProps<typeof ReactMarkdown>["rehypePlugins"]

// Flatten a react-markdown code child down to its raw text. mermaid blocks are
// emitted as a plain text node (rehype-highlight is told to skip "mermaid"), so
// this yields the diagram source verbatim.
function nodeText(node: React.ReactNode): string {
  if (typeof node === "string") return node
  if (typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map(nodeText).join("")
  if (React.isValidElement(node)) return nodeText((node.props as { children?: React.ReactNode }).children)
  return ""
}

// ── ```metadata fence (ADR-0051) ─────────────────────────────────────────
// A ```metadata block is a declarative reference to a metadata item that is
// lifted into the live, read-only `element:metadata_viewer` SDUI component —
// the same component an `element:metadata_viewer` node renders on a page, so
// docs and pages share one runtime. The body is a flat `key: value` block
// (data, not code: type / name / object / mode / detail), parsed here. Like
// mermaid, the language is excluded from rehype-highlight (plainText above) so
// nodeText yields the body verbatim.
export function parseMetadataFence(src: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of src.split("\n")) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const i = line.indexOf(":")
    if (i < 1) continue
    const key = line.slice(0, i).trim()
    let value = line.slice(i + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (key) out[key] = value
  }
  return out
}

function MetadataFence({ source }: { source: string }) {
  const properties = React.useMemo(() => parseMetadataFence(source), [source])
  const Comp = ComponentRegistry.get("element:metadata_viewer") as
    | React.ComponentType<{ schema: unknown }>
    | undefined
  // Degrade gracefully when the SDUI component isn't registered (e.g. a
  // consumer that renders Markdown without @object-ui/components loaded):
  // show the raw reference rather than throwing.
  if (!Comp) {
    return (
      <pre dir="ltr">
        <code>{source}</code>
      </pre>
    )
  }
  return (
    <div className="not-prose my-4">
      <Comp schema={{ type: "element:metadata_viewer", properties }} />
    </div>
  )
}

// ── Wide GFM tables (objectstack#38702) ─────────────────────────────────
// A table sitting straight in the prose box is squeezed to the text column
// (`width: 100%` from the typography scale): every column drops to its
// min-content width, which for CJK text is one character, and a table whose
// min-content is still wider than the column overflows the prose box and
// scrolls the whole page sideways. Each table is drawn in its own box instead:
// `max-w-full overflow-x-auto` bounds it by the column and scrolls it inside,
// and `min-w-[6em]` on every th / td is the floor a column is squeezed to (four
// CJK characters after the cell padding), so a short phrase stays on one line
// and a many-column table scrolls rather than breaking its cells.
//
// `@object-ui/fields` (`src/widgets/MarkdownContent.tsx`, the markdown field's
// document face) draws the same box. Neither package depends on the other;
// change the two together.
const TABLE_SCROLL_CLASS = "max-w-full overflow-x-auto [&_td]:min-w-[6em] [&_th]:min-w-[6em]"

// Intercept fenced ```mermaid / ```metadata blocks at the <pre> level (so no
// <pre> wrapper is emitted) and render them as live views; every other block
// renders normally.
const mdComponents: Components = {
  table({ node: _node, ...rest }) {
    return (
      <div className={TABLE_SCROLL_CLASS} data-markdown-table-scroll="">
        <table {...rest} />
      </div>
    )
  },
  pre({ node: _node, children, ...rest }) {
    const child = React.Children.toArray(children)[0]
    const className =
      React.isValidElement(child) && typeof (child.props as { className?: unknown }).className === "string"
        ? ((child.props as { className?: string }).className as string)
        : ""
    if (/\blanguage-mermaid\b/.test(className)) {
      const source = nodeText((child as React.ReactElement<{ children?: React.ReactNode }>).props.children)
      return <Mermaid chart={source} />
    }
    if (/\blanguage-metadata\b/.test(className)) {
      const source = nodeText((child as React.ReactElement<{ children?: React.ReactNode }>).props.children)
      return <MetadataFence source={source} />
    }
    // Code reads left to right in every language; without this a right-to-left page moves its punctuation.
    return <pre dir="ltr" {...rest}>{children}</pre>
  },
}

/**
 * Internal Markdown implementation component.
 * This contains the actual react-markdown import (heavy ~100-200 KB).
 */
export default function MarkdownImpl({ content, className }: MarkdownImplProps) {
  // Inject the highlight/alert/anchor stylesheet once (trusted, our own CSS).
  ensureMarkdownStyles()

  // Utility function to merge class names (inline to avoid external dependency)
  const cn = (...classes: (string | undefined)[]) => classes.filter(Boolean).join(' ')

  return (
    <div
      data-slot="markdown"
      className={cn(
        "prose prose-sm dark:prose-invert max-w-none",
        "prose-headings:font-semibold prose-headings:tracking-tight",
        "prose-h1:text-3xl prose-h2:text-2xl prose-h3:text-xl",
        "prose-p:leading-relaxed prose-p:text-foreground",
        "prose-a:text-primary prose-a:no-underline hover:prose-a:underline",
        "prose-code:text-foreground prose-code:bg-muted prose-code:px-1 prose-code:py-0.5 prose-code:rounded prose-code:before:content-none prose-code:after:content-none",
        "prose-pre:bg-muted prose-pre:text-foreground prose-pre:border",
        "prose-blockquote:border-s-primary prose-blockquote:text-muted-foreground",
        "prose-strong:text-foreground prose-strong:font-semibold",
        "prose-ul:list-disc prose-ol:list-decimal",
        "prose-li:text-foreground prose-li:marker:text-muted-foreground",
        "prose-table:border prose-th:border prose-th:bg-muted prose-td:border",
        "prose-img:rounded-md prose-img:border",
        "os-markdown",
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={mdComponents}
        // Defense-in-depth beyond rehype-sanitize: these never reach the DOM.
        disallowedElements={['script', 'style', 'iframe', 'object', 'embed']}
        unwrapDisallowed={true}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
