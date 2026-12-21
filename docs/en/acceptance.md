# Host and writing workflow acceptance

Record the commit, DSH version, OS, model, language, theme, width, actions, expected outcomes, and observations. Distinguish skipped checks, failures, and passes after retry. Keep manuscripts, credentials, and results local.

## Host and pages

Run `npm test`. With DSH, Chrome, Python 3.10 or later, and Playwright (`python -m pip install playwright`) installed, run `python scripts/dsh-browser.py` from the repository root. This launches an isolated DSH web profile without requesting model completions. It checks both languages, eight settings sections, backup download and preview, navigation into the editor after TXT import, book and volume creation, overview, chapter editing, find and replace, version restoration, book search, sidebar tabs, saving, and reopening. The Chinese desktop scenario also checks immersive mode, moving chapters between volumes, and deleting a chapter. After every DSH upgrade, start from its sidebar and verify both a successful library request and visible books.

Check both themes at 860 and 1440 pixels. Exercise shelf search and sorting, metadata, import preview and export, volume and chapter creation, removal and reordering, version restoration, find and replace, focus mode, and shortcuts. Restore a backup into another temporary database and compare prose, notes, chats, and references. Test signed-out access, unauthorized changes, save conflicts, cancellation, and restarts.

## Live writing

Snapshot authorized copies. Use SQLite backup or copy by column name, then compare with the source. Upgraded and new databases can have different column orders. Use a complete short story and a coherent long manuscript with tens of thousands of characters, multiple characters and places, recurring events, planted clues, and verifiable chronology and objects. Avoid repeated filler. Enter requests and review changes in the browser. Verify both visible and persisted outcomes after each step.

1. Create and have the assistant revise the book outline, volume outline, chapter plans and scenes, characters, locations, world rules, and foreshadowing. Open each item and check visibility and future knowledge.
2. Draft new chapters, continue existing prose, revise a selection, and rewrite a chapter. Verify keeping, reverting, undoing, retrying, switching drafts, and reopening. Compare surrounding text and formatting.
3. Extract, correct, and refresh archives. Check summaries, states, timeline, ledger, conflicts, manual edits, stale indicators, and consistent counts across pages.
4. Test search, filters, duplicate passages, source links, return navigation, and stale sources. Compare a clean control with a known cross-batch conflict. Verify both excerpts, triage, resumption, and proposed revisions. Record latency, cost, false positives, and missed issues.

The automated script covers part of the workflow. Record actual model inputs and visible outputs for the remaining steps.
