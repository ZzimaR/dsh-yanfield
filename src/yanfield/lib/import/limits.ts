/** 文稿导入统一限额。src/http.ts 的全局请求体上限保持 32MiB 不变。 */

export const MAX_IMPORT_FILE = 31 * 1024 * 1024;
export const MAX_IMPORT_TEXT = 128 * 1024 * 1024;
export const MAX_IMPORT_ENTRY = 32 * 1024 * 1024;
export const MAX_IMPORT_ZIP_ENTRIES = 5000;
export const MAX_IMPORT_CHAPTERS = 2000;
export const MAX_ZIP_RATIO = 100;
/** 压缩比检查只对解压后达到此体积的条目生效，避免误杀 DOCX 中的轻量 XML。 */
export const ZIP_RATIO_MIN_BYTES = 64 * 1024;
/** 已勾选章节提交给 apply 的正文总量；受全局 32MiB JSON body 约束。 */
export const MAX_IMPORT_APPLY_TEXT = 24 * 1024 * 1024;
export const MAX_IMPORT_TITLE = 200;
export const MAX_IMPORT_VOLUME_TITLE = 60;
export const MAX_IMPORT_NOVEL_TITLE = 80;
