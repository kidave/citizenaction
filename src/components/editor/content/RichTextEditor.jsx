"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, List, Plus, Table2, Undo2, Link2, Quote, AlertTriangle, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import ImagePicker from "@/components/attachment/ImagePicker";
import { loadEditorTools } from "@/components/editor/editorTools";
import { getInitialBlocks, editorBlocksToFeedText } from "@/components/editor/editorUtils";

function ToolButton({ label, children, onClick }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label={label} onClick={onClick}>{children}</Button>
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

export default function RichTextEditor({ content, setContent, contentJson, setContentJson, setContentFormat, addAttachments, onFocus }) {
  const holderRef = useRef(null);
  const editorRef = useRef(null);
  const valuesRef = useRef({ content, contentJson });
  const callbacksRef = useRef({ setContent, setContentJson, setContentFormat, onFocus, addAttachments });
  const undoHistoryRef = useRef([]);
  const applyingUndoRef = useRef(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState("");
  const [urlResolving, setUrlResolving] = useState(false);
  const [keyboardDock, setKeyboardDock] = useState({ open: false, bottom: 0 });

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateDock = () => {
      const isMobile = window.matchMedia("(max-width: 767px)").matches;
      const active = document.activeElement;
      const editing = Boolean(active?.isContentEditable || active?.tagName === "INPUT" || active?.tagName === "TEXTAREA");
      const layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      const keyboardHeight = Math.max(0, layoutHeight - viewport.height - viewport.offsetTop);
      const open = isMobile && editing && keyboardHeight > 100;
      setKeyboardDock({ open, bottom: open ? keyboardHeight : 0 });
    };
    updateDock();
    viewport.addEventListener("resize", updateDock);
    viewport.addEventListener("scroll", updateDock);
    window.addEventListener("resize", updateDock);
    document.addEventListener("focusin", updateDock);
    document.addEventListener("focusout", () => window.setTimeout(updateDock, 80));
    return () => {
      viewport.removeEventListener("resize", updateDock);
      viewport.removeEventListener("scroll", updateDock);
      window.removeEventListener("resize", updateDock);
      document.removeEventListener("focusin", updateDock);
    };
  }, []);

  useEffect(() => { valuesRef.current = { content, contentJson }; }, [content, contentJson]);
  useEffect(() => { callbacksRef.current = { setContent, setContentJson, setContentFormat, onFocus, addAttachments }; }, [setContent, setContentJson, setContentFormat, onFocus, addAttachments]);

  useEffect(() => {
    const holder = holderRef.current;
    if (!holder) return;
    let cancelled = false;
    const handleFocus = () => {
      callbacksRef.current.onFocus?.();
      window.requestAnimationFrame(() => {
        holder.querySelector(".ce-block--focused [contenteditable=true], [contenteditable=true]:focus")?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
      });
    };
    const handleViewport = () => {
      if (!window.visualViewport) return;
      if (window.innerHeight - window.visualViewport.height < 100 && !document.activeElement?.isContentEditable) {
        // Keep the editor toolbar anchored to its viewport container as the keyboard closes.
      }
    };
    holder.addEventListener("focusin", handleFocus);
    window.visualViewport?.addEventListener("resize", handleViewport);

    async function initialize() {
      const { EditorJS, Header, Embed, Warning, List: ListTool, ImageTool, Table, Quote: QuoteTool, Delimiter } = await loadEditorTools();
      if (cancelled) return;
      const initial = valuesRef.current;
      const blocks = getInitialBlocks({ content: initial.content, contentJson: initial.contentJson });
      undoHistoryRef.current = [blocks];
      const instance = new EditorJS({
        holder,
        minHeight: 0,
        placeholder: "Start writing your document...",
        data: { time: initial.contentJson?.time ?? Date.now(), blocks },
        tools: {
          header: { class: Header, inlineToolbar: true, config: { levels: [1, 2, 3], defaultLevel: 2 } },
          list: { class: ListTool, inlineToolbar: true, config: { defaultStyle: "unordered", maxLevel: 3 } },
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
                  callbacksRef.current.addAttachments?.({ attachmentId, file, file_name: file.name, mime_type: file.type, file_size: file.size, public_url: previewUrl, preview_url: previewUrl, width: null, height: null, duration: null, source: "editorjs", editorjs: true });
                  return { success: 1, file: { url: editorUrl, attachmentId } };
                },
                uploadByUrl: async () => { throw new Error("Please upload an image from your device."); },
              },
            },
          },
          embed: { class: Embed, inlineToolbar: true, config: { services: { youtube: true, vimeo: true } } },
          warning: { class: Warning, inlineToolbar: true },
          quote: { class: QuoteTool, inlineToolbar: true },
          delimiter: Delimiter,
        },
        async onChange(api) {
          if (applyingUndoRef.current) return;
          const saved = await api.saver.save();
          const nextBlocks = saved?.blocks || [];
          const history = undoHistoryRef.current;
          const previous = history[history.length - 1];
          if (JSON.stringify(previous) !== JSON.stringify(nextBlocks)) {
            history.push(nextBlocks);
            if (history.length > 80) history.shift();
          }
          callbacksRef.current.setContent?.(editorBlocksToFeedText(nextBlocks));
          callbacksRef.current.setContentFormat?.("editorjs");
          callbacksRef.current.setContentJson?.({ time: saved.time, blocks: nextBlocks, version: saved.version });
        },
      });
      if (cancelled) { instance.destroy(); return; }
      editorRef.current = instance;
    }
    initialize();

    return () => {
      cancelled = true;
      holder.removeEventListener("focusin", handleFocus);
      window.visualViewport?.removeEventListener("resize", handleViewport);
      editorRef.current?.destroy?.();
      editorRef.current = null;
      holder.innerHTML = "";
    };
  }, []);

  function restoreCursor() {
    window.requestAnimationFrame(() => {
      const target = holderRef.current?.querySelector(".ce-block--focused [contenteditable=true], [contenteditable=true]");
      target?.focus?.();
      target?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    });
  }

  async function insertBlock(type, data = {}) {
    const instance = editorRef.current;
    if (!instance) return;
    const activeIndex = instance.blocks.getCurrentBlockIndex();
    const insertIndex = activeIndex >= 0 ? activeIndex + 1 : instance.blocks.getBlocksCount();
    await instance.blocks.insert(type, data, {}, insertIndex, true);
    instance.caret?.setToLastBlock?.("end");
    restoreCursor();
  }

  async function insertList(style) {
    await insertBlock("list", { style, meta: { counterType: "numeric" }, items: [{ content: "", meta: { checked: false }, items: [] }] });
  }

  async function insertUrl() {
    let url = urlDraft.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = "https://" + url;
    try { new URL(url); } catch { toast.error("Enter a valid URL."); return; }
    const instance = editorRef.current;
    if (!instance) return;
    setUrlResolving(true);
    try {
      const activeIndex = instance.blocks.getCurrentBlockIndex();
      const insertIndex = activeIndex >= 0 ? activeIndex + 1 : instance.blocks.getBlocksCount();
      // Generic URLs are added as linked paragraph blocks; the Editor.js embed tool in this
      // installation is configured only for providers such as YouTube and Vimeo.
      const safeUrl = url.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      await instance.blocks.insert("paragraph", { text: `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>` }, {}, insertIndex, true);
      setUrlDraft("");
      setLinkOpen(false);
      restoreCursor();
    } catch (error) {
      toast.error(error?.message || "Could not insert URL.");
    } finally {
      setUrlResolving(false);
    }
  }

  async function undo() {
    const instance = editorRef.current;
    const history = undoHistoryRef.current;
    if (!instance || history.length <= 1) return;
    history.pop();
    const previousBlocks = history[history.length - 1] || [];
    applyingUndoRef.current = true;
    try {
      await instance.blocks.render({ blocks: previousBlocks });
      const saved = await instance.save();
      callbacksRef.current.setContent?.(editorBlocksToFeedText(saved.blocks || []));
      callbacksRef.current.setContentFormat?.("editorjs");
      callbacksRef.current.setContentJson?.({ time: saved.time, blocks: saved.blocks || [], version: saved.version });
    } catch (error) {
      toast.error(error?.message || "Could not undo this change.");
    } finally {
      applyingUndoRef.current = false;
    }
  }

  function dismissKeyboard() {
    document.activeElement?.blur?.();
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div
        ref={holderRef}
        className={`editorjs-container min-h-0 h-full flex-1 overflow-y-auto px-2 ${keyboardDock.open ? "pb-20" : "pb-8"} sm:px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&_.codex-editor]:!min-h-full [&_.codex-editor__redactor]:!min-h-0 [&_.codex-editor__redactor]:!pb-8 [&_.ce-block__content]:!max-w-3xl [&_.ce-toolbar__content]:!max-w-3xl [&_.ce-paragraph]:font-serif [&_.ce-paragraph]:text-lg [&_.ce-paragraph]:leading-7 [&_.ce-header]:font-serif [&_.ce-header]:font-semibold [&_.ce-header]:tracking-tight [&_.ce-header]:text-xl [&_.ce-header]:leading-snug [&_.ce-block]:mb-4 [&_.image-tool]:!h-auto [&_.image-tool__image]:!h-auto [&_.image-tool__caption]:!relative [&_.image-tool__caption]:!z-10 [&_.image-tool__caption]:!box-border [&_.image-tool__caption]:!h-auto [&_.image-tool__caption]:!min-h-10 [&_.image-tool__caption]:!w-full [&_.image-tool__caption]:!max-w-full [&_.image-tool__caption]:!whitespace-normal [&_.image-tool__caption]:!break-words [&_.image-tool__caption]:!overflow-visible [&_.image-tool__caption]:font-serif [&_.image-tool__caption]:text-xs [&_.image-tool__caption]:leading-relaxed [&_.cdx-list]:font-serif [&_.cdx-list]:text-lg [&_.cdx-list]:leading-7 [&_.cdx-list__item]:!min-h-0 [&_.cdx-list__item]:!py-0 [&_.cdx-list__item-content]:font-serif [&_.cdx-list__item-content]:text-lg [&_.cdx-list__item-content]:leading-7 [&_.tc-table]:font-serif [&_.tc-table]:text-lg [&_.tc-cell]:font-serif [&_.tc-cell]:text-lg [&_.tc-cell]:leading-7 [&_.cdx-warning]:font-serif [&_.cdx-warning]:text-lg [&_.cdx-warning]:leading-7`}
      />

      <div
        className={keyboardDock.open
          ? "fixed inset-x-0 z-[60] border-t bg-background/95 pb-[max(0.35rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(0,0,0,0.12)] backdrop-blur sm:static sm:shrink-0 sm:border-0 sm:bg-transparent sm:shadow-none"
          : "shrink-0 border-t bg-background/95 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur"}
        style={keyboardDock.open ? { bottom: keyboardDock.bottom } : undefined}
      >
        <TooltipProvider delayDuration={250}>
          <div className="flex w-full min-w-0 items-center justify-between gap-1 overflow-x-auto px-3 py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <ToolButton label="Insert block" onClick={() => { document.activeElement?.blur?.(); setInsertOpen(true); }}><Plus className="h-5 w-5" /></ToolButton>
            <ToolButton label="Insert link" onClick={() => { setUrlDraft(""); setLinkOpen(true); }}><Link2 className="h-5 w-5" /></ToolButton>
            <ImagePicker onUpload={async (files) => {
              const instance = editorRef.current;
              if (!instance) return;
              for (const attachment of files || []) {
                if (!attachment?.file || !attachment.file.type?.startsWith("image/")) {
                  callbacksRef.current.addAttachments?.([attachment]);
                  continue;
                }
                try {
                  const dataUrl = await fileToDataUrl(attachment.file);
                  const activeIndex = instance.blocks.getCurrentBlockIndex();
                  const insertIndex = activeIndex >= 0 ? activeIndex + 1 : instance.blocks.getBlocksCount();
                  await instance.blocks.insert("image", {
                    file: { url: dataUrl },
                    caption: "",
                    withBorder: false,
                    withBackground: false,
                    stretched: false,
                  }, {}, insertIndex, true);
                  callbacksRef.current.addAttachments?.([{
                    ...attachment,
                    attachmentId: attachment.id,
                    attachment_id: attachment.id,
                    file_name: attachment.name,
                    mime_type: attachment.type,
                    file_size: attachment.size,
                    public_url: attachment.url,
                    preview_url: attachment.url,
                    width: null,
                    height: null,
                    duration: null,
                    source: "editorjs",
                    editorjs: true,
                  }]);
                  restoreCursor();
                } catch (error) {
                  toast.error(error?.message || "Could not insert image.");
                }
              }
            }} />
            <ToolButton label="Insert table" onClick={() => insertBlock("table", { withHeadings: true, content: [["", "", ""], ["", "", ""]] })}><Table2 className="h-5 w-5" /></ToolButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Insert list"><List className="h-5 w-5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top">
                <DropdownMenuItem onSelect={() => insertList("ordered")}>Ordered list</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => insertList("unordered")}>Unordered list</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => insertList("checklist")}>Checklist</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <ToolButton label="Insert quote" onClick={() => insertBlock("quote", { text: "", caption: "" })}><Quote className="h-5 w-5" /></ToolButton>
            <ToolButton label="Undo" onClick={undo}><Undo2 className="h-5 w-5" /></ToolButton>
            <Separator orientation="vertical" className="mx-1 h-6 shrink-0" />
            <ToolButton label="Dismiss keyboard" onClick={dismissKeyboard}><ArrowDownToLine className="h-5 w-5" /></ToolButton>
          </div>
        </TooltipProvider>
      </div>

      <Sheet open={insertOpen} onOpenChange={setInsertOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl pb-[max(1rem,env(safe-area-inset-bottom))]">
          <SheetHeader className="text-left"><SheetTitle>Insert into document</SheetTitle><SheetDescription>Add a structured block at the current cursor position.</SheetDescription></SheetHeader>
          <div className="grid grid-cols-2 gap-2 py-4">
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); insertBlock("quote", { text: "", caption: "" }); }}><Quote className="mr-2 h-4 w-4" />Quote</Button>
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); insertBlock("warning", { title: "", message: "" }); }}><AlertTriangle className="mr-2 h-4 w-4" />Warning</Button>
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); insertBlock("delimiter", {}); }}><Minus className="mr-2 h-4 w-4" />Divider</Button>
            <Button type="button" variant="outline" className="justify-start" onClick={() => { setInsertOpen(false); setLinkOpen(true); }}><Link2 className="mr-2 h-4 w-4" />URL</Button>
          </div>
        </SheetContent>
      </Sheet>

      <Drawer open={linkOpen} onOpenChange={setLinkOpen}>
        <DrawerContent className="max-h-[85dvh] px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <DrawerHeader className="px-0 text-left"><DrawerTitle>Add URL</DrawerTitle><DrawerDescription>Insert a URL as a linked document paragraph.</DrawerDescription></DrawerHeader>
          <div className="flex gap-2">
            <Input value={urlDraft} onChange={(event) => setUrlDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); insertUrl(); } }} placeholder="https://..." className="min-w-0 flex-1" />
            <Button type="button" onClick={insertUrl} disabled={!urlDraft.trim() || urlResolving}>{urlResolving ? "Adding…" : "Add"}</Button>
          </div>
          <div className="mt-3 flex justify-end"><Button type="button" variant="ghost" onClick={() => setLinkOpen(false)}>Cancel</Button></div>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
