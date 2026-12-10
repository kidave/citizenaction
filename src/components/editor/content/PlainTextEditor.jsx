"use client";

import { useEffect, useRef, useState } from "react";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Plus, Link2, List, Quote, Undo2, ArrowDownToLine } from "lucide-react";

export default function PlainTextEditor({ content, setContent, setContentJson, setContentFormat, onFocus }) {
  const textareaRef = useRef(null);
  const [dock, setDock] = useState({ open: false, bottom: 0 });

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      const active = document.activeElement === textareaRef.current;
      const height = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setDock({ open: window.matchMedia("(max-width: 767px)").matches && active && height > 100, bottom: height });
    };
    const onBlur = () => window.setTimeout(update, 80);
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", onBlur);
    update();
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", onBlur);
    };
  }, []);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    if (window.matchMedia("(max-width: 639px)").matches) {
      textarea.style.height = "100%";
      return;
    }
    textarea.style.height = "auto";
    textarea.style.height = Math.min(textarea.scrollHeight, window.innerHeight * 0.32) + "px";
  }, [content]);

  function updateValue(value, cursor) {
    setContent(value);
    setContentFormat("text");
    setContentJson(value.trim() ? { time: Date.now(), blocks: [{ type: "paragraph", data: { text: value } }] } : null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      if (cursor != null) el.setSelectionRange(cursor, cursor);
    });
  }

  function insert(text, atLineStart = false) {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? start;
    const position = atLineStart ? el.value.lastIndexOf("\\n", Math.max(0, start - 1)) + 1 : start;
    const value = el.value.slice(0, position) + text + el.value.slice(atLineStart ? position : end);
    updateValue(value, position + text.length);
  }

  function handleChange(event) {
    const value = event.target.value;
    const textarea = textareaRef.current;
    if (textarea && !window.matchMedia("(max-width: 639px)").matches) {
      textarea.style.height = "auto";
      textarea.style.height = Math.min(textarea.scrollHeight, window.innerHeight * 0.32) + "px";
    }
    setContent(value);
    setContentFormat("text");
    setContentJson(value.trim() ? { time: Date.now(), blocks: [{ type: "paragraph", data: { text: value } }] } : null);
  }

  return (
    <>
      <Textarea
        ref={textareaRef}
        rows={3}
        placeholder="Write your post..."
        value={content || ""}
        onChange={handleChange}
        onFocus={onFocus}
        className="min-h-0 flex-1 resize-none overflow-y-auto border-none bg-transparent px-4 py-3 pb-24 text-base shadow-none focus-visible:ring-0 scrollbar-hide"
      />
      <div
        className={dock.open ? "fixed inset-x-0 z-[60] border-t bg-background/95 px-2 py-1 shadow-[0_-4px_16px_rgba(0,0,0,0.12)] backdrop-blur sm:hidden" : "hidden"}
        style={dock.open ? { bottom: dock.bottom } : undefined}
      >
        <div className="flex w-full items-center justify-between gap-1">
          <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Insert block" onClick={() => insert("\\n\\n")}><Plus className="h-5 w-5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Insert link" onClick={() => insert("[](https://)")}><Link2 className="h-5 w-5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Insert list item" onClick={() => insert("• ", true)}><List className="h-5 w-5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Insert quote" onClick={() => insert("> ", true)}><Quote className="h-5 w-5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Undo" onClick={() => { textareaRef.current?.focus(); document.execCommand("undo"); }}><Undo2 className="h-5 w-5" /></Button>
          <Button type="button" variant="ghost" size="icon" className="h-10 w-10 shrink-0" aria-label="Dismiss keyboard" onClick={() => textareaRef.current?.blur()}><ArrowDownToLine className="h-5 w-5" /></Button>
        </div>
      </div>
    </>
  );
}
