# 长篇写作评测

[English](README.en.md) · [跨模型写作基线与盲评](writing/README.md)

[《代领》](bus.md)和[《退潮线》](ferry.md)是固定的四章、八章测试稿。每项任务从原稿独立开始。编辑题检查跨章改时刻、保留约定与旧事、无关章节不变。审稿题检查只读、两处原文锚点及对应章号或章名是否出现，不能判断引文与章号是否一一对应。续写题检查独立新章、指定标题和非空正文。共 24 个检查点。字数、情节、引文语境和文笔仍需人工复核。

`npm test` 只检查样本、评分器的正反例和本地模拟，不会请求付费模型。

## 真实模型

在仓库根目录运行。`--live` 通过临时 SQLite 书库、宿主 HTTP 和代理工具循环，把测试稿及上下文发送给 DeepSeek 官方 API，按用量计费。可在终端隐藏输入密钥，或预设 `DEEPSEEK_API_KEY`。模型默认 `deepseek-flash`，可通过 `YANFIELD_EVAL_MODEL` 更改。每次运行最多 70 次模型请求，累计达到 950,000 token 后不再发起新请求。

```sh
npm run build
node eval/run.mjs --live
node eval/run.mjs --live --creative
node eval/score.mjs .tmp-test/eval/after.json .tmp-test/eval/after-creative.json
```

同环境对比时，先创建 `.tmp-test/eval/` 目录，再把基线构建的 `dist/host.js` 复制为 `.tmp-test/eval/before.mjs`，再构建候选版。给两个在线命令各加 `--baseline` 即可生成对应的 `.tmp-test/eval/before*.json`。评分命令可同时接收多份结果，任一项未通过会以非零状态退出。每轮会覆盖同名文件，需要多轮时先另存。结果包含原文、回复和候选，双书编辑与审稿评测还会记录正文编辑参数和失败详情，便于重放。请勿提交这些文件。编辑题只在临时数据库中确认对已有章节的候选，审稿和续写不确认改动。

## 助手续写盲评

用同一版评测脚本生成两份续写结果。候选版可在在线续写命令后加 `--review-drafts` 开启付费复核。下列命令只读取本地结果。

```bash
npm run eval:writing -- agent-blind panel .tmp-test/eval/before-creative.json .tmp-test/eval/after-creative.json
```

只把 `.tmp-test/eval/writing/panel/packet/` 交给评审。按要求、连贯性、人物和文笔各评 1–5 分，引用原句说明物件和钱款去向、叙述声音以及细节是否影响行动。填完 `ratings.json` 后运行 `npm run eval:writing -- reveal panel`。原稿、题目、模型不同或有未完成任务时，先单独报告差异或失败，不生成可比评分。

## 十万字任务

将 [Project Gutenberg 第 23950 号文本](https://www.gutenberg.org/cache/epub/23950/pg23950.txt) 保存为 `.tmp-test/eval/sanguo.txt`，运行 `node eval/run.mjs --live --long`。程序导入前 30 回，在同一会话分三批审稿，随后追溯玉玺流转并起草《封泥》。逐步核对原稿快照、笔记数量、状态和候选。请打开 `.tmp-test/eval/after-long.json`，对照第六、十五、十七、二十一回逐字检查引文，另审续写的情节和篇幅。长篇结果不计入 24 项。
