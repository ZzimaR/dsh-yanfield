# 跨模型写作评测

[English](README.en.md) · [Agent 工作流评测](../README.md)

在仓库根目录运行。此处固定完整输入，直接调用写作模型，每道题每次采样只发一个请求。它隔离了 Agent 选择材料、变更工具和重试的影响。要评估整个产品，请另跑工作流评测和[真实宿主验收](../../docs/acceptance.md)。

## 冻结、运行、对照

```sh
npm run eval:writing -- freeze fiction-v1 eval/writing/cases.json
npm run eval:writing -- run fiction-v1 first --live --model deepseek-flash --repeat 2
npm run eval:writing -- report first
```

仅 `run --live` 发起付费请求。每次会将整篇稿件发送到所选服务，请只使用授权稿件和可信地址。默认走 DeepSeek 官方接口，读取 `DEEPSEEK_API_KEY` 或隐藏输入。更换兼容 Chat Completions 的服务时，设置独立的 `YANFIELD_EVAL_KEY`，填写完整 HTTPS 地址，不在命令行传密钥。下面的模型名和网址是占位符。

```sh
npm run eval:writing -- run fiction-v1 second --live --model MODEL --endpoint https://example.org/v1/chat/completions --repeat 2
npm run eval:writing -- report first second
npm run eval:writing -- blind panel first second
npm run eval:writing -- reveal panel
```

- `freeze` 将题目、提示词、全文、目标和参数保存在已忽略的 `.tmp-test/eval/writing/fiction-v1.json`。用同一个文件换模型，不要重新冻结。支持按顺序追加多个 JSON 题集。按 [cases.json](cases.json) 增加任务，`source` 相对于题集文件，`minimum` 可省略，`review` 只给评审看。私人题集也放在本地忽略目录。
- `run` 的第二个参数是新目录名，已有目录不会覆盖。采样次数为 1–10，默认 1。每次请求独立，温度 0，最多 6000 输出 token，超时 150 秒，无自动重试。官方适配器关闭思考。兼容接口的参数和分词可能不同，核对 manifest 和各次返回的模型名。新协议只需实现 [provider.mjs](provider.mjs) 的身份信息和生成接口。
- `report` 校验题集指纹和采样次数。正常停止且正文有字才算完成。命中须在目标 ±15% 内且达到明确下限。失败、截断和缺失均保留在分母里，报告以非零状态退出。平均绝对相对偏差、重复行和原文行比例只对完成样本取平均。字数沿用编辑器，行去掉两端空白后精确匹配，重复行从第二次起按字数累计。改写本来就可能保留原文，不宜按复用率排名。耗时为请求累计毫秒，token 按服务回执相加，缺失显示破折号。费用请以服务商账单为准。
- `blind` 随机打乱每题的完成样本。只给授权评审 `.tmp-test/eval/writing/panel/packet/`，保留同目录外的映射表。阅读原文和任务后，在 `ratings.json` 为每篇的任务完成度、情节连贯、人物可信度、文笔分别填写 1–5 的整数，并在 notes 留下原文依据。1 表示关键要求落空，3 表示基本成立但需修订，5 表示表现扎实且少有明显问题。填完再用 `reveal` 查看各维度均值，并结合完成率判断。不要用单次样本或自动指标推断文学质量。
- 盲读时试着删掉停顿，或把反应挪到另一篇，记录会损失什么语气或信息。沿情节顺序核对谁拿着什么，区分留白和矛盾。指出哪一处细节改变了人物的选择。可交换顺序再读一次，单独记录有分歧的样本。
