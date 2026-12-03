"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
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
import { X, Eye, FileText, ArrowLeft } from "lucide-react";
import VisibilitySelector from "@/components/space/VisibilitySelector";
import GovernanceSelector from "@/components/governance/GovernanceSelector";
import EditorDateTime from "./EditorDateTime";
import EditorAddress from "./EditorAddress";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import DocumentPreview from "./DocumentPreview";

const PlainTextEditor = dynamic(() => import("./content/PlainTextEditor"), { ssr: false });

function HeaderAction({ label, onClick, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" aria-label={label} onClick={onClick}>{children}</Button>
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

  const handleDocumentMode = () => {
    setDocumentChoiceDismissed(true);
    window.location.assign("/document");
  };

  const handleSuccess = (post) => {
    if (onCreated) { onCreated(post); return; }
    onClose?.();
  };

  if (profileLoading || spacesLoading || !profile) return <EditorModalSkeleton />;

  return (
    <>
      <PostEditorLayout
        header={
          <>
            <TooltipProvider delayDuration={250}>
              <div className="flex items-center gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur">
                <HeaderAction label="Back" onClick={onClose}><ArrowLeft className="h-4 w-4" /></HeaderAction>
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <VisibilitySelector editor={editor} spaces={spaces} />
                  <GovernanceSelector editor={editor} />
                  <EditorAddress editor={editor} />
                  <EditorDateTime editor={editor} />
                </div>
                <HeaderAction label="Preview content" onClick={() => setPreviewOpen(true)}><Eye className="h-4 w-4" /></HeaderAction>
                <Button type="button" size="sm" onClick={() => setReviewOpen(true)}>Next</Button>
              </div>
            </TooltipProvider>
            <div className="relative">
              <EditorHeader profile={profile} editor={editor} spaces={spaces} showSelectors={false} />
              {showDocumentPrompt ? (
                <div className="absolute right-4 top-1/2 -translate-y-1/2 sm:right-6">
                  <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2" onClick={handleDocumentMode}>
                    <FileText className="h-4 w-4" /><span>Document</span>
                  </Button>
                </div>
              ) : null}
            </div>
            <EditorContextSuggestions editor={editor} resolvedContext={{ ...resolvedContext, district: null }} />
          </>
        }
        content={
          <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden">
            <PlainTextEditor content={editor.content} setContent={editor.setContent} setContentJson={editor.setContentJson} setContentFormat={editor.setContentFormat} />
            <div className="shrink-0">
              <EditorAttachments attachments={editor.attachments} setAttachments={editor.setAttachments} links={editor.links} />
            </div>
          </div>
        }
        footer={
          <EditorFooter
            editor={editor}
            item={item}
            onClose={onClose}
            toolbar
            showDocumentAction={false}
            showAttachments
            showLinks
            showDateTime
            showAddress
          />
        }
      />
      <EditorReviewSheet open={reviewOpen} onOpenChange={setReviewOpen} editor={{ ...editor, context: resolvedContext }} onPreview={() => setPreviewOpen(true)} onSubmit={() => editor.submit(handleSuccess)} />
      <DocumentPreview open={previewOpen} onOpenChange={setPreviewOpen} title={editor.title} contentJson={editor.contentJson} profile={profile} spaces={editor.spaces} governance={editor.governance} />
    </>
  );
}
