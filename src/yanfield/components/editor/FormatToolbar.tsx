"use client";

import * as React from "react";
import type { Editor } from "@tiptap/react";
import {
  Bold,
  Highlighter,
  Italic,
  List,
  ListOrdered,
  Minus,
  MoreHorizontal,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from "lucide-react";
import { Dropdown, IconButton, Tooltip } from "@/components/ui/kit";
import { cn } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";

interface FormatToolbarProps {
  /** 编辑器实例；未就绪时工具栏不渲染 */
  editor: Editor | null;
  className?: string;
  typography?: React.ReactNode
  children?: React.ReactNode;
}

/** 禁用态视觉：IconButton 本身没有 disabled 样式，这里补齐 */
const DISABLED_CLASS = "disabled:pointer-events-none disabled:opacity-35";

/**
 * 订阅编辑器的 transaction：让工具栏的 active / disabled（撤销重做可用性）随内容与选区即时刷新。
 * Tiptap 的按钮状态不是 React state，必须手动触发重渲染。
 */
function useEditorTick(editor: Editor | null) {
  const [, forceUpdate] = React.useReducer((value: number) => value + 1, 0);
  React.useEffect(() => {
    if (!editor) return;
    const update = () => forceUpdate();
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
    };
  }, [editor]);
}

function ToolbarDivider() {
  return <span className="mx-0.5 h-4 w-px shrink-0 bg-line" aria-hidden />;
}

interface ToolbarButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
  children: React.ReactNode;
}

/** 统一的工具栏按钮：IconButton + Tooltip + 中文 aria-label */
function ToolbarButton({ label, active, disabled, onClick, className, children }: ToolbarButtonProps) {
  const tr = useT();
  const text = tr(label);
  return (
    <Tooltip label={text}>
      <IconButton
        label={text}
        size="sm"
        active={active}
        disabled={disabled}
        onClick={onClick}
        className={cn(DISABLED_CLASS, "shrink-0 whitespace-nowrap", className)}
      >
        {children}
      </IconButton>
    </Tooltip>
  );
}

/** 「正文 / 标题 2 / 标题 3」这类文字按钮比图标更直观，宽度按内容自适应 */
const TEXT_BUTTON_CLASS = "size-auto h-7 min-w-7 w-auto px-1.5 text-[11px] font-medium";

/**
 * 正文格式工具栏（非沉浸模式显示）。
 *
 * 纯展示 + 命令调用，不持有草稿状态：所有按钮都通过 editor.chain().focus() 操作当前选区，
 * 点击后焦点回到正文，选区不丢失。段落样式用互斥的三个按钮（正文 / H2 / H3），
 * 与图标按钮共用 aria-label 中文 + Tooltip，方便键盘与读屏。
 */
export function FormatToolbar({ editor, className, children, typography }: FormatToolbarProps) {
  const tr = useT();
  useEditorTick(editor);

  if (!editor) return null;

  const isParagraph = editor.isActive("paragraph");
  const extra = [
    { label: "删除线", Icon: Strikethrough, active: editor.isActive("strike"), onSelect: () => editor.chain().focus().toggleStrike().run() },
    { label: "高亮", Icon: Highlighter, active: editor.isActive("highlight"), onSelect: () => editor.chain().focus().toggleHighlight().run() },
    { label: "无序列表", Icon: List, active: editor.isActive("bulletList"), onSelect: () => editor.chain().focus().toggleBulletList().run() },
    { label: "有序列表", Icon: ListOrdered, active: editor.isActive("orderedList"), onSelect: () => editor.chain().focus().toggleOrderedList().run() },
    { label: "引用", Icon: Quote, active: editor.isActive("blockquote"), onSelect: () => editor.chain().focus().toggleBlockquote().run() },
    { label: "分隔线", Icon: Minus, active: false, onSelect: () => editor.chain().focus().setHorizontalRule().run() },
  ]

  return (
    <div role="toolbar" aria-label={tr("格式工具栏")} className={cn("@container flex min-w-0 items-center gap-1", className)}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-0.5">
        {typography}
        <ToolbarButton label="撤销" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
          <Undo2 className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton label="重做" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
          <Redo2 className="size-3.5" />
        </ToolbarButton>

        <ToolbarDivider />

        <ToolbarButton
          label="正文"
          active={isParagraph}
          className={TEXT_BUTTON_CLASS}
          onClick={() => editor.chain().focus().setParagraph().run()}
        >
          {tr("正文")}
        </ToolbarButton>
        <ToolbarButton
          label="标题 2"
          active={editor.isActive("heading", { level: 2 })}
          className={TEXT_BUTTON_CLASS}
          onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
        >
          H2
        </ToolbarButton>
        <ToolbarButton
          label="标题 3"
          active={editor.isActive("heading", { level: 3 })}
          className={TEXT_BUTTON_CLASS}
          onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
        >
          H3
        </ToolbarButton>

        <ToolbarDivider />

        <ToolbarButton label="加粗" active={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton label="斜体" active={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic className="size-3.5" />
        </ToolbarButton>
        <ToolbarButton
          label="下划线"
          active={editor.isActive("underline")}
          onClick={() => editor.chain().focus().toggleUnderline().run()}
        >
          <Underline className="size-3.5" />
        </ToolbarButton>
        <div className="hidden items-center gap-0.5 @[540px]:flex">
          {extra.map(({ label, active, onSelect, Icon }) => (
            <ToolbarButton key={label} label={label} active={active} onClick={onSelect}><Icon className="size-3.5" /></ToolbarButton>
          ))}
        </div>
        <div className="inline-flex @[540px]:hidden">
          <Dropdown width={164} trigger={<IconButton size="sm" label={tr("更多格式")}><MoreHorizontal className="size-4" /></IconButton>}
            items={extra.map(({ label, Icon, onSelect }) => ({ label: tr(label), icon: <Icon className="size-3.5" />, onSelect }))} />
        </div>
      </div>
      {children ? <div className="shrink-0">{children}</div> : null}
    </div>
  );
}
