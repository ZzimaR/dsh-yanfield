<div align="center">

<img src="icon.svg" alt="砚田" width="72">

# 砚田 Yanfield

**在 DeepSeek Harness 里写长篇小说。助手查前文、提出修改，你逐段决定保留哪些。**

[English](README.en.md) · [安装](#安装) · [功能手册](docs/features.md) · [常见问题](docs/faq.md) · [反馈](https://github.com/ZzimaR/dsh-yanfield/issues/new/choose)

**老黄不肯签字，顾潮生怎么留下凭据？**

看 DeepSeek Flash 在《退潮线》里查人物卡、读第八章、核对码头设定，再接着「我只管收，不签字」写下去。

<img src="docs/screenshots/tide-mark.gif" width="960" alt="写作助手在第九章《存根》里展开思考，查阅人物卡、码头设定和两章正文，生成待审阅的续文。末尾展示 9 步执行记录。">

<sub>DeepSeek API 实录 · 已开启思考 · 约 46 秒 · <a href="docs/screenshots/review-light.png">静态审阅图</a> · <a href="docs/screenshots/yanfield-in-dsh.gif">完整导览</a></sub>

</div>

## 最近更新

- **[开发中 · #28](https://github.com/ZzimaR/dsh-yanfield/pull/28)**　助手可以在全书检索原句、核对引文。同一任务连续修改一章时，后一次修改会接着上一版候选继续。
- **[0.2.8](https://github.com/ZzimaR/dsh-yanfield/releases/tag/v0.2.8) · 12 月 20 日**　修复 DSH 0.3 中部分用户打开书架时的鉴权问题。
- **[0.2.7](https://github.com/ZzimaR/dsh-yanfield/releases/tag/v0.2.7) · 12 月 17 日**　改进多章写作和候选审阅，切换版本时可以找回上一次生成的草稿。

## 安装

需要 DeepSeek Harness `>=0.2.1-rc.5`。打开 **插件 → 添加插件**，在 **包名或地址** 输入 `dsh-yanfield`，安装并启用。按提示重启后，从左侧栏打开 **砚田**。[看安装演示](docs/screenshots/install-in-dsh.gif)

在书架 **新建作品**，或到 **设置 → 数据 → 导入 TXT** 预览分卷、拆章结果。打开作品，点击 **写作**。左边查目录、章纲和设定，中间写正文，右边直接告诉助手你想改什么。

## 拿自己的书稿试一试

| 想做什么 | 可以这样试 |
| --- | --- |
| 查原文 | 按 `Ctrl / ⌘ + Shift + F` 搜索全书。点击正文结果或助手已核对的引文即可定位。 |
| 检查长篇 | 选择 **更多操作 → 一致性检查**，按卷或全书分批核对，逐项查看原文。 |
| 找前后矛盾 | 输入 `/review 1-3 核对三章里谁见过那封信，列出原句和章号`。一次最多 10 章，只生成报告。 |
| 局部改稿 | 选中一段，告诉助手「把解释改成动作，保留最后一句」。逐段选 **保留** 或 **还原**，再点 **确认审阅结果**。 |
| 接着写下一章 | 「接着上一章的敲门声，新建一章《来客》。先别揭开寄信人的身份。」新章作为候选交给你审阅。 |
| 整理人物和伏笔 | 「给邮递员建一张角色卡，把那根红鞋带记成伏笔。」在任务卡里逐项确认资料改动。 |
| 找回旧稿 | 正文自动保存。大改前用 **更多操作 → 章节版本历史** 留一份快照，之后可以预览、恢复。 |

跨章审稿需关闭「仅使用章纲」。点 **查看逐章笔记** 核对依据，中断后可在原会话点 **继续审稿**。

## 书稿、模型与备份

书稿和资料默认保存在本机。用 **设置 → 数据 → 导出备份** 保存 `.yanfield` 文件。[备份与迁移](docs/faq.md#数据)

助手使用 DSH 中配置的模型。发起 AI 任务时，相关正文和资料会发给所选模型服务，可能产生费用。重要情节请对照原稿核实。[模型与费用](docs/ai-and-cost.md)

[官网](https://yanfield.com/) · [版本更新](https://github.com/ZzimaR/dsh-yanfield/releases) · [开发与测试](docs/development.md) · [写作评测](eval/README.md)

插件采用 [PolyForm Noncommercial 1.0.0](LICENSE) 许可，仅限非商业使用。砚田不主张对你的书稿享有版权。
