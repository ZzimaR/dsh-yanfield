# Long-form writing evaluation

[简体中文](README.md) · [Cross-model writing benchmarks and blind review](writing/README.en.md)

[代领](bus.md) and [退潮线](ferry.md) contain four and eight chapters. Each task starts from a fresh copy. The 24 checks cover schedule edits, unchanged appointments and flashbacks, unrelated chapters, read-only reviews with two textual anchors and chapter references, and a single new chapter with the requested title and nonempty prose. Check the length, plot, attribution of quotes to chapters, and writing quality manually.

`npm test` runs local tests, including fixture checks and scoring controls, without paid model calls.

## Live model

Run from the repository root. `--live` uses a temporary SQLite library, host HTTP handler, and agent loop. It sends the fixtures and context to the official DeepSeek API and incurs usage charges. Enter the key at the hidden terminal prompt or set `DEEPSEEK_API_KEY`. Override the default `deepseek-flash` with `YANFIELD_EVAL_MODEL`. Each run allows 70 requests at most and stops starting requests once reported usage reaches 950,000 tokens.

```sh
npm run build
node eval/run.mjs --live
node eval/run.mjs --live --creative
node eval/score.mjs .tmp-test/eval/after.json .tmp-test/eval/after-creative.json
```

For a matched comparison, create `.tmp-test/eval/` and copy the baseline build's `dist/host.js` to `.tmp-test/eval/before.mjs` before building the candidate. Add `--baseline` to both live commands to produce `.tmp-test/eval/before*.json`. The scorer accepts multiple files and exits with a nonzero status for any failed check. Save each round separately before repeating it. Results contain prose, replies, and drafts. The two-book editing and review runs also record prose edit arguments and error details for replay. Keep these files out of Git. Only edits to existing chapters are accepted in the temporary database. Review and continuation tasks leave all proposals pending.

## Blind review of assistant drafts

Generate both creative result files with the same runner. Add `--review-drafts` to the candidate live creative command to opt into paid checks. The following command only reads local results.

```bash
npm run eval:writing -- agent-blind panel .tmp-test/eval/before-creative.json .tmp-test/eval/after-creative.json
```

Share only `.tmp-test/eval/writing/panel/packet/` with the reviewer. Rate brief, continuity, character, and prose from 1 to 5. Cite how objects and money change hands, how the narrator sounds, and whether details affect actions. Fill in `ratings.json` and run `npm run eval:writing -- reveal panel`. Mismatched manuscripts, prompts, models, and incomplete tasks block comparison. Report failures separately.

## Long manuscript

Save [Project Gutenberg ebook 23950](https://www.gutenberg.org/cache/epub/23950/pg23950.txt) as `.tmp-test/eval/sanguo.txt`. Run `node eval/run.mjs --live --long` to review the first 30 chapters in three batches, trace the seal, and draft 封泥 in the same session. The runner checks source snapshots, note counts, status, and proposals. Compare quotations in `.tmp-test/eval/after-long.json` with chapters 6, 15, 17, and 21, then review the draft for plot and length. This run is separate from the 24 checks.
