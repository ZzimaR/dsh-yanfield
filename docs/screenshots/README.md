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
| `tide-mark.gif` | Chinese walkthrough of 退潮线. Browse the codex and archives, review two edits, and check book progress. |
| `en-tide-mark.gif` | The same workflow with an English adaptation, The Tide Mark, in the night-sail theme. |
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
- 《退潮线》两段演示使用临时书库和模拟宿主录制真实插件界面。中文为八章测试稿，英文为八章改写。动图 1200×750，25 fps，约 27–28 秒，模型回复与用量为演示数据。
- The Tide Mark demos use the built plugin in a local test host with an isolated library, eight sample chapters, scripted replies, and simulated usage. Each 1200×750 GIF runs for about 27–28 seconds at 25 fps. No model calls were made during recording.
- The full tour and installation GIFs keep the DSH sidebar visible and include captions. The product tour is 1440×960. The installation walkthrough is 1440×900.
- [`screenshots.json`](../../screenshots.json) controls the marketplace gallery and its order.
