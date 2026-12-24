# Cross-model writing evaluation

[简体中文](README.md) · [Agent workflow evaluation](../README.en.md)

Run from the repository root. This benchmark sends the full frozen manuscript directly to the writer once per sample. It isolates writing from tool selection, retrieval and retries. Run the separate workflow evaluation and [real-host checklist](../../docs/en/acceptance.md) to assess the product.

## Freeze, run and compare

```sh
npm run eval:writing -- freeze fiction-v1 eval/writing/cases.json
npm run eval:writing -- run fiction-v1 first --live --model deepseek-flash --repeat 2
npm run eval:writing -- report first
```

Only `run --live` makes paid calls. Every request sends the entire manuscript to the chosen service. Use authorized material and trusted endpoints. The default DeepSeek adapter reads `DEEPSEEK_API_KEY` or prompts without echoing. For another Chat Completions service, set the separate `YANFIELD_EVAL_KEY` and supply its full HTTPS endpoint. Keep keys out of command arguments. Replace the placeholder model and URL below.

```sh
npm run eval:writing -- run fiction-v1 second --live --model MODEL --endpoint https://example.org/v1/chat/completions --repeat 2
npm run eval:writing -- report first second
npm run eval:writing -- blind panel first second
npm run eval:writing -- reveal panel
```

- `freeze` stores prompts, text, targets and settings in the ignored file `.tmp-test/eval/writing/fiction-v1.json`. Reuse that file across models. You can pass multiple JSON suites in order. Follow [cases.json](cases.json). Resolve `source` relative to each suite. The minimum is optional. Only reviewers see the review question. Keep private cases in ignored directories.
- `run` takes a fresh output directory name. Samples are independent, with 1–10 repeats (default 1), temperature 0, 6000 output tokens, a 150-second timeout and no retries. The default adapter disables thinking. Check the manifest and returned model IDs for service differences. For other protocols, implement the identity and generation interface in [provider.mjs](provider.mjs).
- `report` checks suite fingerprints and repeat counts. A complete sample must stop normally and contain prose. A length hit must fall within ±15% and satisfy any minimum. Failed, missing or truncated samples remain in the denominator and cause a nonzero exit. Mean absolute relative deviation and reuse rates cover completed samples only. The editor counts words. Exact trimmed lines count toward reused words if present in the source, and toward repeated words from the second occurrence in the output. Revisions may intentionally retain text. Timing sums request milliseconds. Token totals use service receipts, with a dash for unavailable values. Check provider billing for costs.
- `blind` shuffles completed samples within each case. Share only `.tmp-test/eval/writing/panel/packet/` with authorized reviewers. Keep the mapping separate. Read the manuscript and task, then fill out `ratings.json` with integer ratings from 1 to 5 for brief adherence, continuity, character credibility and prose, plus supporting notes. Use 1 for a critical miss, 3 for adequate work needing revision and 5 for strong work with few issues. Run `reveal` to inspect means alongside completion rates. Single samples and automatic metrics cannot establish literary quality.
- Try cutting a pause or moving a reaction to another story. Note what voice or information would be lost. Trace who holds each object in story order. Distinguish ambiguity from contradiction and identify which detail changes a choice. Reread in a different order and flag unstable judgments separately.
