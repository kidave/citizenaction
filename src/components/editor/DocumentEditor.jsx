"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { usePostEditor } from "@/hooks/editor/usePostEditor";
import { useRouter } from "next/router";
import { useResolvedPostContext } from "@/hooks/editor/useResolvedPostContext";
import DocumentEditorLayout from "./DocumentEditorLayout";
import EditorHeader from "./EditorHeader";
import EditorContextSuggestions from "./EditorContextSuggestions";
import EditorReviewSheet from "./EditorReviewSheet";
import DocumentPreview from "./DocumentPreview";
import EditorDateTime from "./EditorDateTime";
import EditorAddress from "./EditorAddress";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Eye } from "lucide-react";
import VisibilitySelector from "@/components/space/VisibilitySelector";
import GovernanceSelector from "@/components/governance/GovernanceSelector";

const RichTextEditor = dynamic(() => import("./content/RichTextEditor"), { ssr: false });

function HeaderIcon({ label, onClick, children }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-9 w-9" onClick={onClick} aria-label={label}>{children}</Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export default function DocumentEditor({ profile, spaces = [], post = null, previewOpen, onPreviewOpenChange, reviewOpen: reviewOpenProp, onReviewOpenChange, onClose, onCreated }) {
  const editor = usePostEditor(post, null, { draftScope: "document" });
  const router = useRouter();
  const resolvedContext = useResolvedPostContext(editor);
  const [reviewOpenLocal, setReviewOpenLocal] = useState(false);
  const reviewOpen = typeof reviewOpenProp === "boolean" ? reviewOpenProp : reviewOpenLocal;
  const setReviewOpen = (value) => { onReviewOpenChange?.(value); setReviewOpenLocal(value); };

  function handleSubmit() {
    editor.submit((savedPost) => {
      setReviewOpen(false);
      onCreated?.(savedPost);
    });
  }

  return (
    <>
      <DocumentEditorLayout
        header={
          <>
            <EditorHeader
              profile={profile}
              editor={editor}
              spaces={spaces}
              showTitle
              titlePlaceholder="Document title..."
              titleAriaLabel="Document title"
              documentStyle
              compactHeader
              metadataActions={<><EditorDateTime editor={editor} /><EditorAddress editor={editor} /></>}
              actions={
                <>
                  <TooltipProvider delayDuration={250}>
                    <HeaderIcon label="Preview document" onClick={() => onPreviewOpenChange?.(true)}><Eye className="h-4 w-4" /></HeaderIcon>
                  </TooltipProvider>
                  <HeaderIcon label="Exit document" onClick={() => router.push("/")}><ArrowLeft className="h-4 w-4" /></HeaderIcon>
                </>
              }
            />
            <EditorContextSuggestions editor={editor} resolvedContext={{ ...resolvedContext, district: null }} />
          </>
        }
        content={
          <div className="mx-auto flex h-full min-h-0 w-full max-w-4xl flex-col">
            <RichTextEditor
              content={editor.content}
              setContent={editor.setContent}
              contentJson={editor.contentJson}
              setContentJson={editor.setContentJson}
              setContentFormat={editor.setContentFormat}
              addAttachments={editor.addAttachments}
            />
          </div>
        }
        footer={
          <DocumentPreview
            open={previewOpen}
            onOpenChange={onPreviewOpenChange}
            title={editor.title}
            contentJson={editor.contentJson}
            profile={profile}
            spaces={editor.spaces}
            governance={editor.governance}
          />
        }
      />
      <EditorReviewSheet
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        editor={{ ...editor, context: resolvedContext }}
        onPreview={() => onPreviewOpenChange?.(true)}
        onSubmit={handleSubmit}
      />
    </>
  );
}
