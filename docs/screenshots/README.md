# Screenshot notes / 截图说明

Screenshots in this directory are used by the READMEs and docs. The `en-*` files show the English UI; the others were captured in the Chinese UI.

| File | Content |
| --- | --- |
| `archive-window.png` | Story archive floating window in the Chinese dark theme |
| `en-chapter-outline.png` | Chapter outline coverage and pacing indicators in the English light theme |
| `en-library.png` | Bookshelf in English: book cards, covers, genres, word counts |
| `en-editor.png` | Three-column writing desk in English: contents, prose, AI panel |
| `en-editor-dark.png` | The current English writing desk in the night-sail theme |
| `en-settings.png` | Settings → Model services in English, with an example custom DSH route |
| `tide-mark.gif` | One Chinese writing request in 退潮线, from checking the character and setting to drafting the end of chapter 9 for review. |
| `en-tide-mark.gif` | The same request in the English adaptation, The Tide Mark, in the night-sail theme. |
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

- 官网画廊的六张截图（`workspace.png`、`workspace-dark.png`、`library.png`、`en-editor.png`、`en-editor-dark.png`、`en-library.png`）于 2026-11-17 使用源码构建，在隔离的 DSH 0.2.2-rc.3 示例环境中截取。AI 面板显示离线演示模式。
- The six writing workspace and shelf screenshots used in the website gallery were recaptured on November 17, 2026 from the source build in an isolated DSH 0.2.2-rc.3 sample environment. The AI panel shows offline demo mode, not a live model response.
- Screenshots use an isolated sample database; manuscripts are demo content.
- The refreshed screenshots make no model requests and contain no account credentials, real manuscripts, or personal account balances.
- Static screenshots are captured at 1440×900 and cropped to the panel area.
- Regenerate static screenshots at the same size and theme, and keep them under 300 KB.
- 《退潮线》演示使用八章测试稿和第九章《存根》的开头，英文版使用改写稿。真实插件在本地测试宿主和临时书库中执行读取与续写工具。思考提示、工具调用顺序和回复均为预设，速度与用量仅供演示。两段动图均为 1100×860，25 fps，中文约 32 秒，英文约 36 秒。
- Both recordings use eight sample chapters and the opening of chapter 9 in an isolated library. The built plugin runs its reading and writing tools in a local test host. Thinking cues, tool requests, and replies are scripted. Timing and usage are illustrative. Both GIFs are 1100×860 at 25 fps. The Chinese recording runs for about 32 seconds and the English one for about 36 seconds.
- The full tour and installation GIFs keep the DSH sidebar visible and include captions. The product tour is 1440×960. The installation walkthrough is 1440×900.
- [`screenshots.json`](../../screenshots.json) controls the marketplace gallery and its order.
