/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Dialog, DialogContent, DialogTitle } from "@object-ui/components";
import { cn } from "@object-ui/components";
import { useSafeTranslate } from "@object-ui/i18n";
import { Columns3Icon, DownloadIcon, Maximize2Icon, Rows3Icon } from "lucide-react";
import type { KeyboardEvent, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CustomRendererProps } from "streamdown";

/**
 * A ```mermaid block in a chat answer, drawn as a diagram the reader glances
 * at in the flow of the answer and opens when they want the detail.
 *
 * Registered through streamdown's `plugins.renderers` (see
 * `chatMarkdownPlugins.ts`), so streamdown hands it the block's source and
 * draws nothing of its own for it.
 *
 * - **Direction follows the room.** A flowchart reads left-to-right where the
 *   answer column is wide and top-to-bottom where it is narrow (a phone),
 *   whichever direction the model wrote — `orientFlowchart`. A control
 *   beside the diagram lets the reader switch it the other way; their choice
 *   then holds for that diagram (the download included) until the answer
 *   remounts.
 * - **It stays short.** The inline view is capped (`DIAGRAM_CAP`); a taller
 *   diagram fades out under a "view the full diagram" hint. A click, Enter or
 *   Space opens it full size in a dialog.
 * - **It does not take the page's gestures.** No wheel zoom, no drag-to-pan:
 *   the wheel and a touch drag scroll the conversation.
 * - **Download is a picture.** One control saves a PNG, drawn in the light
 *   theme on white so it reads in a document, named after the diagram's
 *   `accTitle` when the source gives one — `diagramFileName`.
 *
 * Mermaid is loaded on the first diagram, as the docs reader does
 * (`@object-ui/plugin-markdown`'s `Mermaid.tsx`), and renders with
 * `securityLevel: "strict"`: labels are sanitized and the SVG is injected by
 * this component after the markdown sanitizer, which only ever sees source
 * text. A source mermaid cannot parse falls back to the source in a <pre>.
 */

/** The inline view's height cap. */
const DIAGRAM_CAP = "max-h-[min(180px,25vh)]";
/** The narrowest answer column, in CSS px, that draws a flowchart left-to-right. */
export const WIDE_DIAGRAM_MIN_WIDTH = 560;

let mermaidPromise: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((m) => m.default);
  }
  return mermaidPromise;
}

// Module-scoped monotonic id — mermaid.render needs a unique DOM id per call.
let renderSeq = 0;

function isDark(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
  );
}

/** The flowchart header: optional front matter and comments, then `flowchart|graph DIR`. */
const FLOWCHART_HEADER =
  /^((?:\s*---[\s\S]*?---\s*)?(?:\s*%%[^\n]*\n)*\s*(?:flowchart|graph))[ \t]+(TD|TB|BT|LR|RL)\b/;

/**
 * The source with a flowchart's direction set by the room it has: `LR` when
 * wide, `TD` when narrow. Any other diagram (sequence, state, …) and a
 * flowchart with no direction are returned unchanged.
 */
export function orientFlowchart(source: string, wide: boolean): string {
  return source.replace(
    FLOWCHART_HEADER,
    (_match, head: string) => `${head} ${wide ? "LR" : "TD"}`
  );
}

/** Whether the source is a flowchart whose direction `orientFlowchart` can set. */
export function isFlowchart(source: string): boolean {
  return FLOWCHART_HEADER.test(source);
}

/** The diagram's `accTitle:` (mermaid's accessible title), or its front-matter `title:`. */
export function diagramTitle(source: string): string | null {
  const acc = /^\s*accTitle\s*:\s*(.+?)\s*$/m.exec(source);
  if (acc) {
    return acc[1];
  }
  const front = /^\s*---\s*\n([\s\S]*?)\n\s*---/.exec(source);
  const title = front && /^\s*title\s*:\s*(.+?)\s*$/m.exec(front[1]);
  return title ? title[1].replace(/^["']|["']$/g, "") : null;
}

/** Characters a file system refuses in a name; control characters are dropped separately. */
const FILE_NAME_UNSAFE = /[\\/:*?"<>|]+/g;

/** The text with every control character (below U+0020) turned into a space. */
function withoutControlChars(text: string): string {
  return Array.from(text, (ch) => (ch.charCodeAt(0) < 0x20 ? " " : ch)).join("");
}

const FILE_NAME_MAX = 24;

/**
 * A short PNG file name: the diagram's title when it has one, else the
 * fallback word and the time it was saved (`diagram-20261201-1530.png`).
 */
export function diagramFileName(
  title: string | null,
  fallback: string,
  now: Date = new Date()
): string {
  const cleaned = withoutControlChars(title ?? "")
    .replace(FILE_NAME_UNSAFE, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, FILE_NAME_MAX)
    .trim();
  if (cleaned) {
    return `${cleaned}.png`;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return `${fallback}-${stamp}.png`;
}

/** Compact spacing: an answer column is narrow and the diagram is a summary. */
const COMPACT_FLOWCHART = {
  nodeSpacing: 24,
  rankSpacing: 28,
  padding: 8,
  diagramPadding: 4,
} as const;

async function renderDiagram(
  source: string,
  options: { dark: boolean; htmlLabels: boolean }
): Promise<string> {
  const mermaid = await loadMermaid();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: options.dark ? "dark" : "default",
    fontSize: 13,
    themeVariables: { fontSize: "13px" },
    flowchart: { ...COMPACT_FLOWCHART, htmlLabels: options.htmlLabels },
  });
  const { svg } = await mermaid.render(`os-answer-diagram-${(renderSeq += 1)}`, source);
  return svg;
}

/**
 * The PNG of a diagram, in the light theme on white. Labels are drawn as SVG
 * text (no `<foreignObject>`), which a canvas can rasterize without becoming
 * tainted.
 */
async function diagramPng(source: string): Promise<Blob> {
  const svg = await renderDiagram(source, { dark: false, htmlLabels: false });
  const box = /viewBox="([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)"/.exec(svg);
  const width = box ? Number(box[3]) : 800;
  const height = box ? Number(box[4]) : 600;
  const scale = 2;
  const image = new Image();
  // Mermaid sizes its root `width="100%"` for the page; an image needs pixels,
  // and a second `width` would make the document invalid XML.
  const sized = svg.replace(
    /<svg\b([^>]*)>/,
    (_tag, attrs: string) =>
      `<svg${attrs.replace(/\s(?:width|height)="[^"]*"/g, "")} width="${width}" height="${height}">`
  );
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Canvas 2D context is not available");
  }
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))),
      "image/png"
    )
  );
}

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * The dialog's copy of a rendered diagram under its own ids: mermaid prefixes
 * the svg's root id, its scoped style selectors and its marker ids with the
 * render id, so renaming that prefix keeps the two copies from sharing ids.
 */
function enlargedSvg(svg: string): string {
  const match = /\bid="(os-answer-diagram-\d+)"/.exec(svg);
  return match ? svg.split(match[1]).join(`${match[1]}-enlarged`) : svg;
}

function useDarkTheme(): boolean {
  const [dark, setDark] = useState<boolean>(isDark);
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const observer = new MutationObserver(() => setDark(isDark()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export function AnswerDiagram({ code, isIncomplete }: CustomRendererProps) {
  const tt = useSafeTranslate();
  const label = tt("chatbot.answer.diagram", "Diagram");
  const enlargeLabel = tt("chatbot.answer.diagramEnlarge", "View full size");
  const hintLabel = tt("chatbot.answer.diagramEnlargeHint", "Click to view the full diagram");
  const downloadLabel = tt("chatbot.answer.diagramDownload", "Download image");
  const failedLabel = tt("chatbot.answer.diagramFailed", "This diagram could not be drawn.");
  const fileFallback = tt("chatbot.answer.diagramFileName", "diagram");
  // Rows / columns, not arrows: an arrow reads as "download" beside the
  // download control. Icon only inline; icon and words in the dialog.
  const toHorizontalLabel = tt("chatbot.answer.diagramHorizontal", "Show left to right");
  const toVerticalLabel = tt("chatbot.answer.diagramVertical", "Show top to bottom");

  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const dark = useDarkTheme();
  const [wide, setWide] = useState(true);
  // The reader's choice of direction; null follows the column's width.
  const [chosenHorizontal, setChosenHorizontal] = useState<boolean | null>(null);
  const [svg, setSvg] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [cropped, setCropped] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const horizontal = chosenHorizontal ?? wide;
  const source = useMemo(
    () => orientFlowchart(code.trim(), horizontal),
    [code, horizontal]
  );
  const flowchart = useMemo(() => isFlowchart(code.trim()), [code]);
  const title = useMemo(() => diagramTitle(code), [code]);

  // The direction follows the column's width, measured, not the window's.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) {
      return;
    }
    const measure = () => setWide(root.clientWidth >= WIDE_DIAGRAM_MIN_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (isIncomplete || !source) {
      return;
    }
    let cancelled = false;
    renderDiagram(source, { dark, htmlLabels: true })
      .then((next) => {
        if (!cancelled) {
          setSvg(next);
          setError(null);
        }
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source, dark, isIncomplete]);

  // Cropped when the drawn diagram is taller than the inline cap.
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    setCropped(view.scrollHeight > view.clientHeight + 1);
  }, [svg]);

  const download = useCallback(async () => {
    if (saving) {
      return;
    }
    setSaving(true);
    try {
      saveBlob(await diagramPng(source), diagramFileName(title, fileFallback));
    } catch (e) {
      console.error("[answerDiagram] PNG download failed", e);
    } finally {
      setSaving(false);
    }
  }, [saving, source, title, fileFallback]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen(true);
    }
  };

  if (error) {
    return (
      <div
        className="my-4 rounded-md border border-border bg-muted/40 p-3 text-muted-foreground text-xs"
        data-answer-diagram=""
        data-answer-diagram-error=""
      >
        <p>{failedLabel}</p>
        <pre dir="ltr" className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap font-mono">
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  const name = title ?? label;
  const dialogSvg = svg ? enlargedSvg(svg) : "";
  const directionToggle = (showLabel?: boolean) =>
    flowchart ? (
      <DiagramButton
        label={horizontal ? toVerticalLabel : toHorizontalLabel}
        onClick={() => setChosenHorizontal(!horizontal)}
        showLabel={showLabel}
      >
        {horizontal ? <Rows3Icon size={14} /> : <Columns3Icon size={14} />}
      </DiagramButton>
    ) : null;

  return (
    <div
      className="group relative my-4 w-full rounded-lg border border-border bg-background"
      data-answer-diagram=""
      ref={rootRef}
    >
      {svg ? (
        <>
          <div
            aria-label={`${name} — ${enlargeLabel}`}
            className={cn(
              "relative cursor-zoom-in overflow-hidden rounded-lg p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              DIAGRAM_CAP,
              cropped &&
                "[mask-image:linear-gradient(to_bottom,black_55%,transparent)]"
            )}
            data-answer-diagram-view=""
            onClick={() => setOpen(true)}
            onKeyDown={onKeyDown}
            ref={viewRef}
            role="button"
            tabIndex={0}
          >
            <div
              className="flex w-full justify-center [&_svg]:h-auto [&_svg]:w-full"
              // mermaid strict-mode SVG, rendered after the markdown sanitizer by this component
              dangerouslySetInnerHTML={{ __html: svg }}
            />
          </div>
          {cropped ? (
            <span
              className="-translate-x-1/2 pointer-events-none absolute bottom-2 left-1/2 rounded-full border border-border bg-background px-3 py-1 text-muted-foreground text-xs"
              data-answer-diagram-hint=""
            >
              {hintLabel}
            </span>
          ) : null}
          <div
            className="absolute top-2 right-2 flex items-center gap-1 rounded-md border border-border bg-background/90 p-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
            data-answer-diagram-actions=""
          >
            {directionToggle()}
            {flowchart ? <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" /> : null}
            <DiagramButton disabled={saving} label={downloadLabel} onClick={download}>
              <DownloadIcon size={14} />
            </DiagramButton>
            <DiagramButton label={enlargeLabel} onClick={() => setOpen(true)}>
              <Maximize2Icon size={14} />
            </DiagramButton>
          </div>
          <Dialog onOpenChange={setOpen} open={open}>
            <DialogContent className="max-h-[90vh] w-[95vw] max-w-[95vw] overflow-auto sm:max-w-[95vw]">
              <div className="flex items-center justify-between gap-2 pe-8">
                <DialogTitle className="font-medium text-sm">{name}</DialogTitle>
                <div className="flex items-center gap-1">
                  {directionToggle(true)}
                  <DiagramButton disabled={saving} label={downloadLabel} onClick={download} showLabel>
                    <DownloadIcon size={14} />
                  </DiagramButton>
                </div>
              </div>
              <div
                className="flex justify-center [&_svg]:h-auto [&_svg]:max-w-full"
                data-answer-diagram-enlarged=""
                role="img"
                aria-label={name}
                // the same trusted strict-mode SVG as the inline view, under its own ids
                dangerouslySetInnerHTML={{ __html: dialogSvg }}
              />
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <div
          aria-busy="true"
          aria-label={label}
          className={cn("h-24 animate-pulse rounded-lg bg-muted/40")}
          data-answer-diagram-pending=""
        />
      )}
    </div>
  );
}

function DiagramButton({
  children,
  disabled,
  label,
  onClick,
  showLabel,
}: {
  children?: ReactNode;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  showLabel?: boolean;
}) {
  return (
    <button
      aria-label={label}
      className="inline-flex h-6 items-center gap-1 rounded px-1 text-muted-foreground text-xs transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      title={label}
      type="button"
    >
      {children}
      {showLabel ? <span>{label}</span> : null}
    </button>
  );
}
