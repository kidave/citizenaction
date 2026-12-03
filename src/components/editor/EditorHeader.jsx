"use client";

import Image from "next/image";
import { Input } from "@/components/ui/input";
import VisibilitySelector from "@/components/space/VisibilitySelector";
import GovernanceSelector from "@/components/governance/GovernanceSelector";
import { typography } from "./typography";

export default function EditorHeader({
  profile,
  editor,
  spaces = [],
  showTitle = true,
  showSelectors = true,
  titlePlaceholder = "Post title...",
  titleAriaLabel = "Post title",
  documentStyle = false,
  actions = null,
  metadataActions = null,
  compactHeader = false,
}) {
  return (
    <div
      className={`sticky top-0 z-30 mx-auto flex w-full min-w-0 shrink-0 flex-wrap items-center gap-2 border-b border-border/60 bg-background/95 py-3 backdrop-blur supports-[backdrop-filter]:bg-background/85 ${
        documentStyle ? "max-w-4xl px-0 sm:px-0" : "max-w-6xl px-4 sm:px-6"
      }`}
    >
      {!compactHeader ? <Image
        src={profile?.avatar_url || "/user1.png"}
        width={40}
        height={40}
        className="h-10 w-10 shrink-0 rounded-full"
        alt=""
      /> : null}

      {showTitle && (
        <Input
          placeholder={titlePlaceholder}
          value={editor.title || ""}
          onChange={(event) => editor.setTitle(event.target.value)}
          aria-label={titleAriaLabel}
          aria-required="true"
          className={`min-w-0 shadow-none focus-visible:ring-0 ${
            documentStyle
              ? `order-3 basis-full border-y-0 border-r-0 border-l-4 border-primary rounded-none bg-transparent pl-3 pr-0 py-1 ${typography.documentEditor.title} placeholder:text-muted-foreground/70 sm:order-none sm:basis-auto sm:flex-1 sm:py-0 sm:text-4xl`
              : "order-3 basis-full border-none bg-transparent px-0 text-base font-medium sm:order-none sm:basis-auto sm:flex-1"
          }`}
        />
      )}

      {showSelectors && (
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <VisibilitySelector editor={editor} spaces={spaces} />
          <GovernanceSelector editor={editor} />
        </div>
      )}

      {metadataActions ? (
        <div className="order-4 flex w-full min-w-0 items-center gap-1 border-t pt-2 sm:order-none sm:w-auto sm:border-0 sm:pt-0">
          {metadataActions}
        </div>
      ) : null}

      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-1">{actions}</div>
      ) : null}
    </div>
  );
}
