<div align="center">

<img src="icon.svg" alt="砚田" width="64">

# 砚田 Yanfield

**在 DeepSeek Harness 里写长篇小说。左边翻设定，中间写正文，右边和助手一起改稿。**

[English](README.en.md) · [安装](#安装) · [功能手册](docs/features.md) · [常见问题](docs/faq.md) · [反馈](https://github.com/ZzimaR/dsh-yanfield/issues/new/choose)

<a href="docs/screenshots/report-source.png"><img src="docs/screenshots/report-source.png" width="720" alt="《雾港来信》写作台。第三章的开门动作已高亮，正文上方可返回检查报告，右侧显示三章核对进度。"></a>

<sub>点报告里的引文，直接回到这一句。点「返回检查报告」，继续看刚才那条意见。</sub>

</div>

## 最近更新

- **[开发中 · #32](https://github.com/ZzimaR/dsh-yanfield/pull/32)**　全书搜索记住选中的结果。长篇一致性检查有独立报告，能展开原文、跳回正文，再回到刚才的意见。修订请求会带上目标章节。滚动时下拉菜单会跟随按钮。
- **已合入主分支**　[查证与候选审阅](https://github.com/ZzimaR/dsh-yanfield/pull/28)、[任务权限与中断重试](https://github.com/ZzimaR/dsh-yanfield/pull/29)、[章节记忆与用量统计](https://github.com/ZzimaR/dsh-yanfield/pull/30)。
- **[0.2.8 · 12 月 20 日](https://github.com/ZzimaR/dsh-yanfield/releases/tag/v0.2.8)**　修复部分用户在 DSH 0.3 打不开书架的问题。

下图和上方写作台来自开发版。按包名安装的是已发布版本，部分入口可能尚未提供。

## 安装

需要 DeepSeek Harness `>=0.2.1-rc.5`。

1. 在 DSH 打开 **插件 → 添加插件**，在 **包名或地址** 填入 `dsh-yanfield`，安装并启用。
2. 按提示重启，从左侧栏打开 **砚田**，在书架点 **新建作品**。
3. 已有书稿可以去 **设置 → 数据 → 导入 TXT**。确认前先看拆章预览，章名建议单独占一行，例如「第一章 最后一班船」或「Chapter 1: The Last Ferry」。

[安装演示](docs/screenshots/install-in-dsh.gif) · [模型配置与费用](docs/ai-and-cost.md)

## 那把铜钥匙，怎么又回到了她手上？

《雾港来信》第二章，红绳断了，父女俩捞到天亮也没找到钥匙。第三章，林苇从腕上解下红绳，用那把钥匙打开了北仓。

在 **更多操作 → 一致性检查** 里选 **全书**，勾选 **物品去向**，补一句「核对铜钥匙的去向，指出矛盾并给出一处最小改法」。关闭 **仅使用章纲**，看过预计请求次数和费用后点 **开始检查**。

<p align="center">
  <a href="docs/screenshots/consistency-report.png"><img src="docs/screenshots/consistency-report.png" width="680" alt="一致性报告先列出钥匙去向的矛盾和修订建议，下方展开各章原文依据。"></a>
</p>

- **核对原文**　点 **查看报告 → 原文依据**。点击引文定位，点 **返回检查报告** 恢复刚才的展开状态。点 **返回阅读位置** 则回到跳转前的书稿位置。
- **决定怎么改**　如果钥匙的重现是伏笔，标记为 **有意安排**。如果确实漏写了打捞过程，点 **准备修订请求**，先改要求再发送。检查本身不会改稿。
- **下次接着看**　中断后从原会话点 **继续审稿**。完成后从 **一致性检查 → 最近报告** 打开最近十份报告，更早的可回到 **历史会话** 查找。

## 只想找一句话？

按 `Ctrl / ⌘ + Shift + F` 搜索「铜钥匙」，可按资料类型、卷或章节范围筛选。点正文结果后，搜索词和序号留在正文上方。点它就能回到上次选中的位置。改稿后点 **刷新** 更新结果。

<details>
<summary>查看全书搜索和原文定位截图</summary>

<p align="center">
  <a href="docs/screenshots/book-search.png"><img src="docs/screenshots/book-search.png" width="660" alt="全书搜索按章显示铜钥匙的命中片段，标出上次选中的结果。"></a>
  <a href="docs/screenshots/search-position.png"><img src="docs/screenshots/search-position.png" width="660" alt="正文高亮铜钥匙，顶部显示搜索词和结果序号。"></a>
</p>
</details>

也可以在结果旁点 **引用给 AI**，追问「谁最后见过这把钥匙？请分清亲眼看见和听人转述」。引文能帮你核实措辞，人物是否知情仍需结合上下文判断。

## 写作和改稿

| 要做的事 | 可以这样试 |
| --- | --- |
| 续写 | 「接着父亲在门口拧渔网的动作，新写一章《回信》。先别揭开寄信人的身份。」 |
| 局部改稿 | 选中一段，要求「把解释改成动作，保留最后一句」。逐段选 **保留** 或 **还原**，再点 **确认审阅结果**。 |
| 整理资料 | 「给父亲补一张人物卡，把燕子缺尾的细节记成伏笔。」逐项核对资料候选再应用。 |
| 留一份旧稿 | 正文自动保存。大改前可以在 **更多操作 → 章节版本历史** 保存快照，方便预览和恢复。 |

[看 DeepSeek Flash 续写《退潮线》](docs/screenshots/tide-mark.gif) · [查看逐段审阅](docs/screenshots/review-light.png)

## 书稿、模型与备份

书稿和资料默认保存在本机。用 **设置 → 数据 → 导出备份** 保存 `.yanfield` 文件。[备份与迁移](docs/faq.md#数据)

助手使用 DSH 里配置的模型。发起 AI 任务时，相关正文和资料会发给所选模型服务，可能产生费用。

[官网](https://yanfield.com/) · [版本更新](https://github.com/ZzimaR/dsh-yanfield/releases) · [开发与测试](docs/development.md) · [写作评测](eval/README.md)

插件采用 [PolyForm Noncommercial 1.0.0](LICENSE) 许可，仅限非商业使用。砚田不主张对你的书稿享有版权。
