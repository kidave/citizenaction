"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ImagePlus, List, Plus, Table2, Undo2, Keyboard, Link2, Quote, AlertTriangle, Minus } from "lucide-react";
import ImagePicker from "@/components/attachment/ImagePicker";
import LinkManager from "@/components/link/LinkManager";
import { loadEditorTools } from "@/components/editor/editorTools";
import { getInitialBlocks, editorBlocksToFeedText } from "@/components/editor/editorUtils";

const EditorAddress = dynamic(() => import("./EditorAddress"), { ssr: false });
const EditorDateTime = dynamic(() => import("./EditorDateTime"), { ssr: false });

function ToolButton({ label, children, onClick, disabled = false }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={label} disabled={disabled} onClick={onClick}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

export default function RichTextEditor({
  content,
  setContent,
  contentJson,
  setContentJson,
  setContentFormat,
  addAttachments,
  onFocus,
  onReady,
}) {
  const holderRef = useRef(null);
  const editorRef = useRef(null);
  const valuesRef = useRef({ content, contentJson });
  const addAttachmentsRef = useRef(addAttachments);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertUrl, setInsertUrl] = useState(false);
  const [focusVersion, setFocusVersion] = useState(0);
  const [undoAvailable, setUndoAvailable] = useState(false);

  useEffect(() => { valuesRef.current = { content, contentJson }; }, [content, contentJson]);
  useEffect(() => { addAttachmentsRef.current = addAttachments; }, [addAttachments]);
  
  useEffect(() => {
    const holderElement = holderRef.current;
    if (!holderElement) return;
    let cancelled = false;

    const markFocus = () => { setKeyboardOpen(true); setFocusVersion((value) => value + 1); onFocus?.(); };
    const onViewportResize = () => {
      if (!window.visualViewport) return;
      const covered = window.innerHeight - window.visualViewport.height;
      if (covered > 120) setKeyboardOpen(true);
    };
    holderElement.addEventListener("focusin", markFocus);
    window.visualViewport?.addEventListener("resize", onViewportResize);
    window.addEventListener("resize", onViewportResize);

    async function initializeEditor() {
      const { EditorJS, Header, Embed, Warning, List, ImageTool, Table } = await loadEditorTools();
      if (cancelled) return;
      const { content: initialContent, contentJson: initialContentJson } = valuesRef.current;
      const initialBlocks = getInitialBlocks({ content: initialContent, contentJson: initialContentJson });

      const editor = new EditorJS({
        holder: holderElement,
        minHeight: 0,
        placeholder: "Start writing your document...",
        data: { time: initialContentJson?.time ?? Date.now(), blocks: initialBlocks },
        tools: {
          header: { class: Header, inlineToolbar: true, config: { levels: [1, 2, 3], defaultLevel: 2 } },
          list: { class: List, inlineToolbar: true, config: { defaultStyle: "unordered", maxLevel: 3 } },
          table: { class: Table, inlineToolbar: true, config: { rows: 2, cols: 3 } },
          image: {
            class: ImageTool,
            config: {
              uploader: {
                uploadByFile: async (file) => {
                  const attachmentId = crypto.randomUUID();
                  const previewUrl = URL.createObjectURL(file);
                  const editorUrl = await fileToDataUrl(file);
                  if (cancelled) {
                    URL.revokeObjectURL(previewUrl);
                    return { success: 0, file: { url: "" } };
                  }
                  addAttachmentsRef.current?.({ attachmentId, file, file_name: file.name, mime_type: file.type, file_size: file.size, public_url: previewUrl, preview_url: previewUrl, width: null, height: null, duration: null, source: "editorjs", editorjs: true });
                  return { success: 1, file: { url: editorUrl, attachmentId } };
                },
                uploadByUrl: async () => { throw new Error("Please upload an image from your device."); },
              },
            },
          },
          embed: { class: Embed, inlineToolbar: true, config: { services: { youtube: true, vimeo: true } } },
          warning: { class: Warning, inlineToolbar: true },
        },
        async onChange(api) {
          const saved = await api.saver.save();
          const blocks = saved?.blocks || [];
          setContent(editorBlocksToFeedText(blocks));
          setContentFormat("editorjs");
          setContentJson({ time: saved.time, blocks, version: saved.version });
          setUndoAvailable(true);
        },
      });

      if (cancelled) {
        editor.destroy();
        return;
      }
      editorRef.current = editor;
      onReady?.(editor);
    }

    initializeEditor();
    return () => {
      cancelled = true;
      editorRef.current?.destroy?.();
      editorRef.current = null;
      holderElement.removeEventListener("focusin", markFocus);
      window.visualViewport?.removeEventListener("resize", onViewportResize);
      window.removeEventListener("resize", onViewportResize);
      holderElement.innerHTML = "";
    };
  }, [setContent, setContentFormat, setContentJson, onReady, onFocus]);

  async function insertBlock(type, data = {}) {
    const editor = editorRef.current;
    if (!editor) return;
    const index = await editor.blocks.getCurrentBlockIndex();
    if (type === "paragraph") await editor.blocks.insert("paragraph", data, {}, index + 1, true);
    else await editor.blocks.insert(type, data, {}, index + 1, true);
    editor.caret?.setToLastBlock?.("end");
    setKeyboardOpen(true);
    holderRef.current?.querySelector('[contenteditable="true"]')?.focus();
  }

  async function insertList(style) {
    await insertBlock("list", { style, meta: { counterType: "numeric" }, items: [] });
  }

  async function undo() {
    // The browser's native undo preserves the current Editor.js block selection.
    const active = document.activeElement;
    if (active?.isContentEditable) {
      document.execCommand("undo");
      return;
    }
    await editorRef.current?.blocks?.delete?.(await editorRef.current.blocks.getCurrentBlockIndex());
  }

  function dismissKeyboard() {
    document.activeElement?.blur?.();
    setKeyboardOpen(false);
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div
        ref={holderRef}
        onFocus={onFocus}
        className="editorjs-container min-h-0 h-full flex-1 overflow-y-auto px-2 pb-8 sm:px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&_.codex-editor]:!min-h-full [&_.codex-editor__redactor]:!min-h-0 [&_.codex-editor__redactor]:!pb-8 [&_.ce-block__content]:!max-w-3xl [&_.ce-toolbar__content]:!max-w-3xl [&_.ce-paragraph]:font-serif [&_.ce-paragraph]:text-lg [&_.ce-paragraph]:leading-7 [&_.ce-header]:font-serif [&_.ce-header]:font-semibold [&_.ce-header]:tracking-tight [&_.ce-header]:text-xl [&_.ce-header]:leading-snug [&_.ce-block]:mb-4 [&_.image-tool]:!h-auto [&_.image-tool__image]:!h-auto [&_.image-tool__caption]:!relative [&_.image-tool__caption]:!z-10 [&_.image-tool__caption]:!box-border [&_.image-tool__caption]:!h-auto [&_.image-tool__caption]:!min-h-10 [&_.image-tool__caption]:!w-full [&_.image-tool__caption]:!max-w-full [&_.image-tool__caption]:!whitespace-normal [&_.image-tool__caption]:!break-words [&_.image-tool__caption]:!overflow-visible [&_.image-tool__caption]:font-serif [&_.image-tool__caption]:text-xs [&_.image-tool__caption]:leading-relaxed [&_.cdx-list]:font-serif [&_.cdx-list]:text-lg [&_.cdx-list]:leading-7 [&_.cdx-list__item]:!min-h-0 [&_.cdx-list__item]:!py-0 [&_.cdx-list__item-content]:font-serif [&_.cdx-list__item-content]:text-lg [&_.cdx-list__item-content]:leading-7 [&_.tc-table]:font-serif [&_.tc-table]:text-lg [&_.tc-cell]:font-serif [&_.tc-cell]:text-lg [&_.tc-cell]:leading-7 [&_.cdx-warning]:font-serif [&_.cdx-warning]:text-lg [&_.cdx-warning]:leading-7"
      />

      <div className="shrink-0 border-t bg-background/95 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto flex w-full max-w-4xl items-center gap-1 overflow-x-auto px-2 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ToolButton label="Insert block" onClick={() => setInsertOpen(true)}><Plus className="h-5 w-5" /></ToolButton>
          <ImagePicker onUpload={(files) => addAttachmentsRef.current?.(files)} />
          <ToolButton label="Insert table" onClick={() => insertBlock("table", { withHeadings: true, content: [["", "", ""], ["", "", ""]] })}><Table2 className="h-5 w-5" /></ToolButton>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Insert list" title="Insert list"><List className="h-5 w-5" /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="top">
              <DropdownMenuItem onSelect={() => insertList("ordered")}>Ordered list</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => insertList("unordered")}>Unordered list</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => insertList("checklist")}>Checklist</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <ToolButton label="Undo" onClick={undo} disabled={!undoAvailable}><Undo2 className="h-5 w-5" /></ToolButton>
          <Separator orientation="vertical" className="mx-1 h-6" />
          <ToolButton label="Dismiss keyboard" onClick={dismissKeyboard}><Keyboard className="h-5 w-5" /></ToolButton>
        </div>
      </div>

      <Sheet open={insertOpen} onOpenChange={setInsertOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
          <SheetHeader className="text-left">
            <SheetTitle>Insert into document</SheetTitle>
            <SheetDescription>Add a structured block at the current cursor position.</SheetDescription>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-2 py-4">
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); insertBlock("quote", { text: "", caption: "" }); }}><Quote className="mr-2 h-4 w-4" />Quote</Button>
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); insertBlock("warning", { title: "", message: "" }); }}><AlertTriangle className="mr-2 h-4 w-4" />Warning</Button>
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); insertBlock("delimiter", {}); }}><Minus className="mr-2 h-4 w-4" />Divider</Button>
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); setInsertUrl(true); }}><Link2 className="mr-2 h-4 w-4" />URL</Button>
          </div>
        </SheetContent>
      </Sheet>

      {insertUrl ? (
        <div className="hidden">
          <span />
        </div>
      ) : null}
    </div>
  );
}
