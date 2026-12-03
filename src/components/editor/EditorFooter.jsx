"use client";

import { useRouter } from "next/router";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import LinkManager from "@/components/link/LinkManager";
import ImagePicker from "@/components/attachment/ImagePicker";
import DocumentPicker from "@/components/attachment/DocumentPicker";
import EditorDateTime from "./EditorDateTime";
import EditorAddress from "./EditorAddress";

function ActionTip({ label, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function EditorFooter({
  editor,
  item = null,
  onClose,
  onCreated,
  showDocumentAction = false,
  onDocumentMode,
  showAttachments = true,
  showLinks = true,
  showDateTime = true,
  showAddress = true,
  showDraftStatus = true,
  submitLabel,
  maxWidthClass = "max-w-6xl",
  districtName = null,
  onNext,
  toolbar = false,
}) {
  const router = useRouter();
  const handleSuccess = (post) => {
    if (onCreated) {
      onCreated(post);
      return;
    }
    onClose?.();
    if (!item && post?.slug) router.push("/post/" + post.slug);
  };
  const label = submitLabel || (item ? "Update" : "Post");

  return (
    <TooltipProvider delayDuration={250}>
      <div className={`mx-auto w-full ${maxWidthClass} shrink-0 bg-background/95 px-3 py-2.5 backdrop-blur sm:px-6`}>
        {toolbar ? (
          <div className="fixed inset-x-0 bottom-0 z-50 border-t bg-background/95 px-3 pt-1 pb-[max(0.35rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.04)] backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:px-0 sm:py-0 sm:shadow-none">
            <div className="mx-auto flex w-full max-w-6xl min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {showDocumentAction && onDocumentMode ? (
              <ActionTip label="Switch to document mode">
                <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" onClick={onDocumentMode} aria-label="Switch to document mode">
                  <span className="text-xs font-semibold">Doc</span>
                </Button>
              </ActionTip>
            ) : null}
            {showAttachments ? (
              <>
                <ImagePicker onUpload={(files) => editor.setAttachments((prev) => [...prev, ...files])} />
                <DocumentPicker onUpload={(files) => editor.setAttachments((prev) => [...prev, ...files])} />
              </>
            ) : null}
            {showLinks ? <LinkManager value={editor.links} onChange={editor.setLinks} /> : null}
            {showDateTime ? <EditorDateTime editor={editor} /> : null}
            {showAddress ? (
              <div className="flex min-w-0 items-center">
                <EditorAddress editor={editor} />
                {districtName && editor.address ? (
                  <span className="ml-1 max-w-[180px] truncate text-xs text-muted-foreground sm:max-w-[240px]" title={districtName}>{districtName}</span>
                ) : null}
              </div>
            ) : null}
            </div>
          </div>
        ) : (
          <div className="flex min-w-0 items-center justify-end gap-2">
            {showDraftStatus && editor.draftStatus === "saved" ? (
              <span className="hidden items-center gap-1 text-xs text-muted-foreground sm:flex">Draft saved</span>
            ) : null}
            {editor.draftStatus === "saving" ? (
              <span className="hidden text-xs text-muted-foreground sm:flex">Saving draft…</span>
            ) : null}
            {onClose && !onNext ? (
              <Button type="button" variant="ghost" onClick={onClose} className="shrink-0">Close</Button>
            ) : null}
            <Button type="button" onClick={onNext || (() => editor.submit(handleSuccess))} className="shrink-0">
              {onNext ? "Next" : label}
            </Button>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
