<div align="center">

<a href="icon.svg"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/icon.svg" alt="砚田" width="64"></a>

# 砚田 Yanfield

[![npm 版本](https://img.shields.io/npm/v/dsh-yanfield?style=flat-square&color=16796b)](https://www.npmjs.com/package/dsh-yanfield)
[![npm 累计下载量](https://img.shields.io/npm/dt/dsh-yanfield?style=flat-square&label=downloads&color=367bb5)](https://www.npmjs.com/package/dsh-yanfield)
[![GitHub Stars](https://img.shields.io/github/stars/ZzimaR/dsh-yanfield?style=flat-square&logo=github&label=Stars&color=b47b23)](https://github.com/ZzimaR/dsh-yanfield/stargazers)
[![最低 DSH 版本](https://img.shields.io/badge/DSH-%E2%89%A5%200.2.1--rc.5-526b89?style=flat-square)](#安装)
[![许可协议](https://img.shields.io/badge/license-PolyForm%20NC-577969?style=flat-square)](LICENSE)

**在 DeepSeek Harness 里写长篇小说。左边翻设定，中间写正文，右边和助手一起改稿。**

[English](README.en.md) · [安装](#安装) · [功能手册](docs/features.md) · [常见问题](docs/faq.md) · [反馈](https://github.com/ZzimaR/dsh-yanfield/issues/new/choose)

<a href="docs/screenshots/tide-mark.gif"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/tide-mark.gif" width="780" alt="写作助手在第九章《存根》里展开思考，查阅人物卡、码头设定和两章正文，生成待审阅的续文。末尾展示 9 步执行记录。"></a>

<sub>DeepSeek API 实录 · 已开启思考 · 约 46 秒 · <a href="docs/screenshots/review-light.png">静态审阅图</a> · <a href="docs/screenshots/yanfield-in-dsh.gif">完整导览</a></sub>

</div>

## 最近更新

### v0.3.4

- **去 AI 味**新增轻度、标准和深度三档。改稿会核对数字、对白和部分动作关系，跳过可能误改的片段。保留前请核对原文，尤其是时间、人物和物件归属。
- **双写手盲选**可以让两个模型改写同一选区，逐段选择原稿、A 稿或 B 稿，确认后再应用。两个模型分别计费。
- **轻量聊天**适合讨论几句话，不读取作品资料或写作偏好。智能协作中的偏好建议经你确认才会保存。
- **短篇续写与长篇查证**改进了短段字数识别和视角提示。档案支持跨章追溯，批量整理资料时减少重复读取和上下文传输，并加强引文与重试校验。

### v0.3.3

- **去 AI 味**升级为结构重构与编辑边界模式。改写前先在本地识别叙述句中的情绪贴标签、机械对称、段尾点题、翻译腔和句长趋同，同时保护引号内人物对白、原事件、数字和原本自然的句子；干净的书稿不附带额外提示。
- **章节体检**与写作助手的「去 AI 味」快捷入口同步更新，中英文预设保持一致，并在评测与端到端回归测试中加入了保义去 AI 味用例。
- **代码清理**移除了迁移为 DSH 插件后遗留的旧页面、落地页死代码和 `next/server` 兼容层。

### v0.3.2

- **正文排版**可以边写边调。点工具栏的 **Aa** 即可更改字体、字号、行高、字间距和段落间距，设置自动保存。
- **接着写**单独使用时，助手会保留原文，从当前章末尾续写，并按你的设置参考前几章的摘要或章末片段。
- **逐段审阅**和助手里的批量接受共用同一份选择。勾选时，预览和字数同步更新，关闭审阅后回到原来的阅读位置。
- **写后复核**可对照原文片段检查新稿。默认保留初稿，你可以查看依据再决定是否采纳建议。此功能默认关闭，开启后每轮最多增加一次付费模型调用。
- **跨章查证**时，助手可以分页查阅长目录。点击已核对的引文可跳回正文。查证后若有整段引文未能逐字匹配，回复下方会提醒你核对。

### v0.3.1

- **写作台**记住面板布局。选中正文可查设定，设定卡可反查正文，高级设置可以折叠。
- **写作助手**默认显示简洁进度。「接着写」可附上当前章引用。新增全局和本书写作偏好、样文节奏分析与独立写手模型。
- **续写审阅**支持检查字数范围、核对资料所附的原文，并将伏笔关联到埋设和回收章节。可选的资料整理默认关闭。
- **用量明细**显示每轮 token 和缓存情况。DeepSeek 官方通道在用量数据齐全时按公示单价核算费用。

### v0.3.0

- **长篇一致性检查**　跨章核对时间线、人物知情范围和物品去向。在独立报告里查看疑点、修订建议和原文依据。
- **全书搜索**　搜索正文、大纲和资料，按资料类型、卷或章节范围筛选。从正文返回时，保留筛选条件、选中项和滚动位置。
- **AI 查证与原文定位**　助手可以按章汇总命中结果，引用原文。点击引文即可跳到对应段落，核对上下文。
- **任务权限与恢复**　可直接切换「智能协作」和「只读分析」。局部改稿限定在选区内，一致性检查中断后可从原会话继续。
- **上下文优化**　助手按章整理写作记忆，压缩早期对话，复用同一任务中重复读取的长段原文，减少不必要的 Token 消耗。支持按任务查看用量。

#### 检查跨章一致性

在 **更多操作 → 一致性检查** 中选择章节范围和检查项目，确认预计费用后点 **开始检查**。完成后点 **查看报告**，展开 **原文依据**，即可对照各章的写法。检查本身不会修改书稿。

<p align="center">
  <a href="docs/screenshots/consistency-report.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/consistency-report.png" width="680" alt="一致性报告与原文依据"></a>
</p>

点击引文，正文会高亮对应段落。点 **返回检查报告**，继续查看刚才那条意见。伏笔可以标记为 **有意安排**，需要修改时点 **准备修订请求**，确认要求后再发送。关闭报告后，可以从 **一致性检查 → 最近报告** 重新打开。

<p align="center">
  <a href="docs/screenshots/report-source.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/report-source.png" width="720" alt="正文高亮与返回检查报告入口"></a>
</p>

#### 搜索全书并返回上次命中

按 `Ctrl / ⌘ + Shift + F`，输入人名或原句。点选结果阅读上下文，再点正文上方的搜索词和结果序号，回到上次选中的位置。要继续追问，可以在结果旁点 **引用给 AI**。

<details>
<summary>查看全书搜索与正文定位截图</summary>

<p align="center">
  <a href="docs/screenshots/book-search.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/book-search.png" width="660" alt="全书搜索结果"></a>
</p>

<p align="center">
  <a href="docs/screenshots/search-position.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/search-position.png" width="660" alt="从正文返回选中的搜索结果"></a>
</p>

</details>

## 安装

需要 DeepSeek Harness `>=0.2.1-rc.5`。

1. 在 DSH 打开 **插件 → 添加插件**，在 **包名或地址** 填入 `dsh-yanfield`，安装并启用。
2. 按提示重启，从左侧栏打开 **砚田**，在书架点 **新建作品**。
3. 已有书稿可以去 **设置 → 数据 → 导入 TXT**。确认前先看拆章预览，章名建议单独占一行，例如「第一章 最后一班船」或「Chapter 1: The Last Ferry」。

[安装演示](docs/screenshots/install-in-dsh.gif) · [模型配置与费用](docs/ai-and-cost.md)

## 写作和改稿

- **续写章节**　指定章纲和需要参考的资料，告诉助手从哪里接着写。
- **局部改稿**　选中一段并说明修改要求，逐段选 **保留** 或 **还原**，再点 **确认审阅结果**。
- **整理资料**　让助手更新人物、地点和伏笔，核对每项修改后再应用。
- **保存版本**　正文自动保存。大改前可在 **更多操作 → 章节版本历史** 保存快照，随时预览和恢复。

## 书稿、模型与备份

书稿和资料默认保存在本机。用 **设置 → 数据 → 导出备份** 保存 `.yanfield` 文件。[备份与迁移](docs/faq.md#数据)

助手使用 DSH 里配置的模型。发起 AI 任务时，相关正文和资料会发给所选模型服务，可能产生费用。

[官网](https://yanfield.com/) · [版本更新](https://github.com/ZzimaR/dsh-yanfield/releases) · [开发与测试](docs/development.md) · [写作评测](eval/README.md)

插件采用 [PolyForm Noncommercial 1.0.0](LICENSE) 许可，仅限非商业使用。砚田不主张对你的书稿享有版权。
