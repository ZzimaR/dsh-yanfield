# Screenshot notes / 截图说明

Screenshots in this directory are used by the READMEs and docs. The `en-*` files show the English UI; the others were captured in the Chinese UI.

中英文 README 的内嵌图片通过 jsDelivr 加载，点击图片可查看仓库原件。替换图片时，先提交新文件，再将两份 README 中对应的 `src` 指向包含新文件的提交或标签。

Both READMEs load inline images from jsDelivr and link to the originals in the repository. When replacing an image, commit it first, then update the corresponding `src` in both READMEs to a commit or tag that includes it.

| File | Content |
| --- | --- |
| `consistency-report.png` / `en-consistency-report.png` | Expanded source passages and a suggested revision in a three-chapter consistency report |
| `report-source.png` / `en-report-source.png` | The quoted passage in the writing desk with a shortcut back to the report |
| `book-search.png` / `en-book-search.png` | Book search reopened at the selected match |
| `search-position.png` / `en-search-position.png` | The current match and result number above the manuscript |
| `archive-window.png` | Story archive floating window in the Chinese dark theme |
| `en-chapter-outline.png` | Chapter outline coverage and pacing indicators in the English light theme |
| `en-library.png` | Bookshelf in English: book cards, covers, genres, word counts |
| `en-editor.png` | Three-column writing desk in English: contents, prose, AI panel |
| `en-editor-dark.png` | The current English writing desk in the night-sail theme |
| `en-settings.png` | Settings → Model services in English, with an example custom DSH route |
| `tide-mark.gif` | DeepSeek Flash continues chapter 9 of 退潮线. The nine steps include looking up the character and setting across categories, reading the sources, and drafting a continuation. |
| `en-tide-mark.gif` | A separate run on the English adaptation, The Tide Mark. The assistant reads the character profile, landing notes, and two chapters before drafting the continuation. |
| `yanfield-in-dsh.gif` | 24-second DSH walkthrough (recorded in Chinese): shelf, desk, outline, codex, archives, context preview, reviewing and reverting an example edit, model routes |
| `install-in-dsh.gif` | 14-second walkthrough of **Plugins → Add plugin** at 1440×900, recorded in an isolated DSH 0.2.2-rc.5 profile in Chinese with the light theme |
| `install-in-dsh.png` | Still from the installation walkthrough for the website's reduced-motion view |
| `dsh-workspace.jpg` | Marketplace hero image with the DSH sidebar |
| `market-icon.png` | 192×192 marketplace icon rasterized from `icon.svg` |
| `workspace.png` | Writing desk (rice-paper theme) |
| `library.png` | Bookshelf (Chinese UI) |
| `review-light.png` | Prose review: green insertions, red deletions, keep or revert per paragraph |
| `settings-models.png` | Settings → Model services in Chinese, with an example custom DSH route |
| `workspace-dark.png` | Writing desk (night-sail theme) |
| `task-card.png` | AI task card with candidate prose and field-by-field note changes |

Notes:

- 新版 README 的八张图使用浅色主题，在独立书库中以《雾港来信》和 *The Swallow Key* 实测。两份报告由 DeepSeek Flash 分别生成。图片保留完整的 1440×900 窗口，仅在 README 中限制显示宽度。
- The eight new README images show the rice-paper theme in an isolated library. DeepSeek Flash reviewed two original examples in separate runs. The full 1440×900 windows are scaled only in the READMEs.

- 官网画廊的六张截图（`workspace.png`、`workspace-dark.png`、`library.png`、`en-editor.png`、`en-editor-dark.png`、`en-library.png`）于 2026-11-17 使用源码构建，在隔离的 DSH 0.2.2-rc.3 示例环境中截取。AI 面板显示离线演示模式。
- The six writing workspace and shelf screenshots used in the website gallery were recaptured on November 17, 2026 from the source build in an isolated DSH 0.2.2-rc.3 sample environment. The AI panel shows offline demo mode, not a live model response.
- Screenshots use an isolated sample database; manuscripts are demo content.
- The refreshed screenshots make no model requests and contain no account credentials, real manuscripts, or personal account balances.
- Static screenshots are captured at 1440×900 and cropped to the panel area.
- Regenerate static screenshots at the same size and theme, and keep them under 300 KB.
- 中英文各录制一次完整对话，使用本地测试宿主、临时书库和开启思考的 DeepSeek Flash API。书库包含前八章、第九章开头、设定和章纲。画面中的思考预览、工具调用和续文来自当次请求。两段均为 1100×900、25 fps，中文约 46 秒，英文约 48 秒。
- Each GIF follows one conversation in the built plugin, running in a local test host with an isolated library of eight chapters, the opening of chapter 9, notes, and outlines. Both runs used the DeepSeek Flash API with thinking enabled. The thinking preview, tool calls, and prose came from each live run. Both GIFs are 1100×900 at 25 fps, about 46 seconds in Chinese and 48 seconds in English.
- The full tour and installation GIFs keep the DSH sidebar visible and include captions. The product tour is 1440×960. The installation walkthrough is 1440×900.
- [`screenshots.json`](../../screenshots.json) controls the marketplace gallery and its order.
