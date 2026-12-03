"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { useMyProfile } from "@/hooks/user/useMyProfile";
import { useSpaces } from "@/hooks/space/useSpaces";
import { usePostEditor } from "@/hooks/editor/usePostEditor";
import EditorModalSkeleton from "@/components/skeletons/EditorModalSkeleton";
import PostEditorLayout from "./PostEditorLayout";
import EditorHeader from "./EditorHeader";
import EditorFooter from "./EditorFooter";
import EditorAttachments from "./EditorAttachments";
import EditorContextSuggestions from "./EditorContextSuggestions";
import EditorReviewSheet from "./EditorReviewSheet";
import { useResolvedPostContext } from "@/hooks/editor/useResolvedPostContext";
import { Button } from "@/components/ui/button";
import { X, Eye } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import DocumentPreview from "./DocumentPreview";

const PlainTextEditor = dynamic(() => import("./content/PlainTextEditor"), { ssr: false });

function HeaderAction({ label, onClick, children, variant = "ghost" }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant={variant} size="icon" className="h-9 w-9" aria-label={label} onClick={onClick}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export default function PostEditor({ item = null, initialSpace = null, onClose, onCreated }) {
  const { data: profile, isLoading: profileLoading } = useMyProfile();
  const { data: spaces = [], isLoading: spacesLoading } = useSpaces();
  const editor = usePostEditor(item, initialSpace, { draftScope: "post" });
  const resolvedContext = useResolvedPostContext(editor);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [documentChoiceDismissed, setDocumentChoiceDismissed] = useState(false);
  const hasStartedContent = Boolean(editor.title.trim() || editor.content.trim() || editor.attachments.length || editor.links.length);
  const showDocumentPrompt = !item && !hasStartedContent && !documentChoiceDismissed;

  function handleSuccess(post) {
    if (onCreated) { onCreated(post); return; }
    onClose?.();
  }

  if (profileLoading || spacesLoading || !profile) return <EditorModalSkeleton />;

  return (
    <>
      <PostEditorLayout
        header={
          <>
            <TooltipProvider delayDuration={250}>
              <div className="flex items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur">
                <HeaderAction label="Close editor" onClick={onClose}><X className="h-5 w-5" /></HeaderAction>
                <div className="min-w-0 flex-1" />
                <Button type="button" variant="outline" size="sm" onClick={() => setPreviewOpen(true)}><Eye className="mr-1.5 h-4 w-4" />Preview</Button>
                <Button type="button" size="sm" onClick={() => setReviewOpen(true)}>Next</Button>
              </div>
            </TooltipProvider>
            <EditorHeader profile={profile} editor={editor} spaces={spaces} showSelectors />
            <EditorContextSuggestions editor={editor} resolvedContext={{ ...resolvedContext, district: null }} />
          </>
        }
        content={
          <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
            <PlainTextEditor content={editor.content} setContent={editor.setContent} setContentJson={editor.setContentJson} setContentFormat={editor.setContentFormat} />
            <div className="shrink-0">
              <EditorAttachments attachments={editor.attachments} setAttachments={editor.setAttachments} links={editor.links} />
            </div>
            {showDocumentPrompt ? (
              <div className="shrink-0 border-t bg-muted/20 px-4 py-2 text-center">
                <Button type="button" variant="ghost" size="sm" onClick={() => { setDocumentChoiceDismissed(true); window.location.assign("/document"); }}>
                  Switch to document mode
                </Button>
              </div>
            ) : null}
          </div>
        }
        footer={
          <EditorFooter
            editor={editor}
            item={item}
            onClose={onClose}
            toolbar
            showDocumentAction={showDocumentPrompt}
            onDocumentMode={() => { setDocumentChoiceDismissed(true); window.location.assign("/document"); }}
            showAttachments
            showLinks
            showDateTime={false}
            showAddress={false}
          />
        }
      />
      <EditorReviewSheet open={reviewOpen} onOpenChange={setReviewOpen} editor={{...editor, context: resolvedContext}} onPreview={() => setPreviewOpen(true)} onSubmit={() => editor.submit(handleSuccess)} />
      <DocumentPreview open={previewOpen} onOpenChange={setPreviewOpen} title={editor.title} contentJson={editor.contentJson} profile={profile} spaces={editor.spaces} governance={editor.governance} />
    </>
  );
}
