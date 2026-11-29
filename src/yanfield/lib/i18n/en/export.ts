import type { TranslateValue } from "../core"

export const exportUi: Record<string, TranslateValue> = {
  "导出 EPUB": "Export EPUB",
  "生成可在阅读器中打开的 EPUB 3 文件；书稿内容不会被翻译。": "Create an EPUB 3 file for e-readers. Manuscript content is not translated.",
  "导出范围": "Export scope",
  "整部作品": "Whole book",
  "单个章节": "Single chapter",
  "选择章节": "Choose a chapter",
  "内容语言": "Content language",
  "使用 BCP 47 语言代码；不确定时填 und。界面语言不用于推断书稿语言。": "Use a BCP 47 language tag, or und when unknown. The interface language does not determine manuscript language.",
  "请输入有效的 BCP 47 语言代码，例如 zh-CN、en 或 und。": "Enter a valid BCP 47 language tag, such as zh-CN, en, or und.",
  "请选择要导出的章节。": "Choose a chapter to export.",
  "EPUB 只包含作品元数据、卷章目录与正文；不包含章纲、设定、批注、聊天、AI 日志、API Key 或本地路径。": "EPUB includes book metadata, the volume/chapter table of contents, and manuscript text only. It excludes blueprints, notes, comments, chats, AI logs, API keys, and local paths.",
  "EPUB 已导出": "EPUB exported",
  "EPUB 导出失败": "Couldn't export EPUB",
  "导出失败，请稍后重试。": "Export failed. Please try again later.",
}
