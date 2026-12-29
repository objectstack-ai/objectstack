/*!
 * Sourced from vercel/ai-elements (https://elements.ai-sdk.dev) — Apache-2.0.
 * Copyright 2023 Vercel, Inc. Modified by ObjectStack Inc.
 * Vendored via the shadcn-style copy-into-source model. Do NOT edit business
 * logic directly; create a wrapper next to the consumer instead. To re-sync,
 * fetch the latest from https://registry.ai-sdk.dev/<name>.json.
 */
"use client";

import { Badge } from "@object-ui/components";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@object-ui/components";
import { cn } from "@object-ui/components";
import type { ToolUIPart } from "ai";
import {
  CheckCircleIcon,
  ChevronDownIcon,
  CircleIcon,
  ClockIcon,
  WrenchIcon,
  XCircleIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { isValidElement } from "react";
import { CodeBlock } from "./code-block";

export type ToolProps = ComponentProps<typeof Collapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible
    className={cn("not-prose mb-4 w-full rounded-md border", className)}
    {...props}
  />
);

/**
 * Localized replacements for the status-badge vocabulary below.
 *
 * ObjectUI addition to the vendored element (objectui#7254), in the same spirit
 * as the `PromptInputFileItem.file` extension: the upstream table is English
 * literals, and this component renders inside a console whose every other
 * string is translated — a Chinese conversation showed "Awaiting Approval" on
 * each card header. Additive and optional: an entry the caller omits keeps the
 * upstream English word verbatim, so no existing consumer changes.
 */
export type ToolStatusLabels = Partial<Record<ToolUIPart["state"], string>>;

export type ToolHeaderProps = {
  title?: ReactNode;
  type: ToolUIPart["type"];
  state: ToolUIPart["state"];
  className?: string;
  statusLabels?: ToolStatusLabels;
};

const getStatusBadge = (
  status: ToolUIPart["state"],
  statusLabels?: ToolStatusLabels,
) => {
  const labels: Record<ToolUIPart["state"], string> = {
    "input-streaming": "Pending",
    "input-available": "Running",
    // AI SDK v6 added state field on these parts
    "approval-requested": "Awaiting Approval",
    "approval-responded": "Responded",
    "output-available": "Completed",
    "output-error": "Error",
    "output-denied": "Denied",
  };

  const icons: Record<ToolUIPart["state"], ReactNode> = {
    "input-streaming": <CircleIcon className="size-4" />,
    "input-available": <ClockIcon className="size-4 animate-pulse" />,
    // AI SDK v6 added state field on these parts
    "approval-requested": <ClockIcon className="size-4 text-yellow-600" />,
    "approval-responded": <CheckCircleIcon className="size-4 text-blue-600" />,
    "output-available": <CheckCircleIcon className="size-4 text-green-600" />,
    "output-error": <XCircleIcon className="size-4 text-red-600" />,
    "output-denied": <XCircleIcon className="size-4 text-orange-600" />,
  };

  return (
    <Badge className="gap-1.5 rounded-full text-xs" variant="secondary">
      {icons[status]}
      {statusLabels?.[status] ?? labels[status]}
    </Badge>
  );
};

export const ToolHeader = ({
  className,
  title,
  type,
  state,
  statusLabels,
  ...props
}: ToolHeaderProps) => (
  <CollapsibleTrigger
    className={cn(
      "flex w-full items-center justify-between gap-4 p-3",
      className
    )}
    {...props}
  >
    <div className="flex items-center gap-2">
      <WrenchIcon className="size-4 text-muted-foreground" />
      <span className="font-medium text-sm">
        {title ?? type.split("-").slice(1).join("-")}
      </span>
      {getStatusBadge(state, statusLabels)}
    </div>
    <ChevronDownIcon className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
  </CollapsibleTrigger>
);

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent
    className={cn(
      "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 text-popover-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in",
      className
    )}
    {...props}
  />
);

export type ToolInputProps = ComponentProps<"div"> & {
  input: ToolUIPart["input"];
  /** Heading override. Additive and optional, as `statusLabels` above is. */
  heading?: ReactNode;
};

export const ToolInput = ({ className, input, heading = "Parameters", ...props }: ToolInputProps) => (
  <div className={cn("space-y-2 overflow-hidden p-4", className)} {...props}>
    <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
      {heading}
    </h4>
    <div className="rounded-md bg-muted/50">
      <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
    </div>
  </div>
);

export type ToolOutputProps = ComponentProps<"div"> & {
  output: ToolUIPart["output"];
  errorText: ToolUIPart["errorText"];
  /** Heading override. Additive and optional, as `statusLabels` above is. */
  heading?: ReactNode;
};

export const ToolOutput = ({
  className,
  output,
  errorText,
  heading,
  ...props
}: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null;
  }

  let Output = <div>{output as ReactNode}</div>;

  if (typeof output === "object" && !isValidElement(output)) {
    Output = (
      <CodeBlock code={JSON.stringify(output, null, 2)} language="json" />
    );
  } else if (typeof output === "string") {
    Output = <CodeBlock code={output} language="json" />;
  }

  return (
    <div className={cn("space-y-2 p-4", className)} {...props}>
      <h4 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
        {heading ?? (errorText ? "Error" : "Result")}
      </h4>
      <div
        className={cn(
          "overflow-x-auto rounded-md text-xs [&_table]:w-full",
          errorText
            ? "bg-destructive/10 text-destructive"
            : "bg-muted/50 text-foreground"
        )}
      >
        {errorText && <div>{errorText}</div>}
        {Output}
      </div>
    </div>
  );
};

