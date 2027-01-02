<div align="center">

<a href="icon.svg"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/icon.svg" alt="Yanfield" width="64"></a>

# Yanfield 砚田

[![npm version](https://img.shields.io/npm/v/dsh-yanfield?style=flat-square&color=16796b)](https://www.npmjs.com/package/dsh-yanfield)
[![Total npm downloads](https://img.shields.io/npm/dt/dsh-yanfield?style=flat-square&label=downloads&color=367bb5)](https://www.npmjs.com/package/dsh-yanfield)
[![GitHub Stars](https://img.shields.io/github/stars/ZzimaR/dsh-yanfield?style=flat-square&logo=github&label=Stars&color=b47b23)](https://github.com/ZzimaR/dsh-yanfield/stargazers)
[![Minimum DSH version](https://img.shields.io/badge/DSH-%E2%89%A5%200.2.1--rc.5-526b89?style=flat-square)](#install)
[![License](https://img.shields.io/badge/license-PolyForm%20NC-577969?style=flat-square)](LICENSE)

**Write long fiction in DeepSeek Harness. Keep your notes on the left, your manuscript in the middle, and your writing assistant on the right.**

[简体中文](README.md) · [Install](#install) · [Features](docs/en/features.md) · [FAQ](docs/en/faq.md) · [Feedback](https://github.com/ZzimaR/dsh-yanfield/issues/new/choose)

<a href="docs/screenshots/en-tide-mark.gif"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/en-tide-mark.gif" width="780" alt="The assistant checks four sources, drafts a continuation of chapter 9 for review, and shows all nine steps in the activity log."></a>

<sub>Recorded with the DeepSeek API · Thinking enabled · About 48 seconds · <a href="docs/screenshots/en-editor.png">Editor screenshot</a> · <a href="docs/screenshots/yanfield-in-dsh.gif">Full tour in Chinese</a></sub>

</div>

## Recent updates

### v0.3.4

- **De-AI the Prose** now offers Light, Standard, and Deep edits. Yanfield checks numbers, dialogue, and some action details and skips potentially unsafe edits. Review timing, characters, and who holds each object before accepting.
- **Compare two writers** lets two models revise the same selection. Choose the original, A, or B for each paragraph before applying your edits. Both requests may incur charges.
- **Quick chat** lets you discuss a few lines without loading book materials or writing preferences. In Collaborate mode, suggested preferences are saved only after you confirm them.
- **Continuations and research** improve length handling and point-of-view guidance for short passages. Use Trace across chapters in Archives to follow story details. Batch note tasks reuse earlier reads, send less duplicate context, and check citations and retries more closely.

### v0.3.3

- **De-AI the Prose** now focuses on structural rework and strict editing boundaries. Before rewriting, Yanfield locally screens narration for staged emotion labels, synthetic symmetry, moralizing wrap-ups, padded syntax, and uniform cadence while leaving quoted dialogue, facts, numbers, and natural sentences intact. Clean prose receives no extra prompt overhead.
- **Chapter Diagnosis** and the assistant’s **De-AI the Prose** shortcut were updated in both Chinese and English, along with new fidelity-checked de-AI evaluation and end-to-end regression tests.
- **Repository cleanup** removed unused legacy standalone pages, landing components, and the `next/server` shim left over from before the DSH plugin migration.

### v0.3.2

- **Typography** settings are now available in the editor. Select **Aa** on the toolbar to adjust the font, size, line height, letter spacing, and paragraph spacing. Changes save automatically.
- **Continue writing** adds prose at the end of the current chapter when used on its own, keeping the original text intact. Depending on your settings, the assistant can refer to summaries or closing passages from earlier chapters.
- **Paragraph review** and the assistant’s batch action share your selections. The preview and word count update as you choose. Closing review returns you to your reading position.
- **Review drafts** checks new prose against source excerpts. Your first draft stays selected while you review the evidence and decide whether to use a suggestion. This option is off by default and adds up to one paid model call per task.
- **Cross-chapter research** lets the assistant browse long chapter lists one page at a time. After it checks quotations, click a verified passage to return to the manuscript. A notice below the reply flags block quotes without an exact match.

### v0.3.1

- **Writing desk** remembers panel layouts. Look up selected prose in the codex or find a codex entry in the manuscript. Collapse advanced settings to a summary.
- **Writing assistant** shows compact progress and can attach the current chapter when you choose **Continue writing**. Save global and book preferences, analyze a writing sample's rhythm locally, and choose a separate writing model.
- **Draft review** checks word count ranges and lets you verify quotations attached to notes. Clues can link to their setup and payoff chapters. Optional automatic organization is off by default.
- **Usage details** show tokens and cache counts per turn. For official DeepSeek routes, Yanfield calculates costs at published rates when the required usage data is available.

### v0.3.0

- **Consistency checks** compare chapters for conflicts in the timeline, what characters know, and where objects end up. Each finding includes a suggested revision and links to the manuscript.
- **Book search** covers prose, outlines, and notes. Filter by material type, volume, or chapter range. Return from a passage with your filters, selection, and scroll position intact.
- **Source verification** lets the assistant list matches by chapter and cite passages. Click a quotation to read the surrounding text.
- **Task permissions and recovery** let you switch between **Collaborate** and **Read only**. Edits to selected text stay within the selection. Resume an interrupted consistency check in the original chat.
- **Context optimization** helps reduce token use by organizing writing memory by chapter, condensing older messages, and reusing repeated results for long passages. View usage for each task.

#### Check consistency across chapters

Open **More actions → Consistency check**. Choose the chapters and checks, review the estimated cost, then select **Start check**. Open **View report** and expand **Source** to compare the passages. The check leaves your manuscript unchanged.

<p align="center">
  <a href="docs/screenshots/en-consistency-report.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/en-consistency-report.png" width="680" alt="Consistency report with source passages"></a>
</p>

Click a quotation to jump to the highlighted passage. Choose **Back to report** to return to the same finding. Mark a deliberate discrepancy **Intentional**, or choose **Prepare revision request** to edit the instructions before sending. Reopen a closed report under **Consistency check → Recent reports**.

<p align="center">
  <a href="docs/screenshots/en-report-source.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/en-report-source.png" width="720" alt="Highlighted passage and Back to report"></a>
</p>

#### Search the book and return to a match

Press `Ctrl / ⌘ + Shift + F` and enter a name or phrase. Open a match to read it in context. Click the search term and result number above the manuscript to return to the list. Choose **Ask AI** beside a match to include it in a question.

<details>
<summary>Show book search and passage navigation</summary>

<p align="center">
  <a href="docs/screenshots/en-book-search.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/en-book-search.png" width="660" alt="Book search results"></a>
</p>

<p align="center">
  <a href="docs/screenshots/en-search-position.png"><img src="https://cdn.jsdelivr.net/gh/ZzimaR/dsh-yanfield@v0.3.2/docs/screenshots/en-search-position.png" width="660" alt="Return to the selected match"></a>
</p>

</details>

## Install

Requires DeepSeek Harness `>=0.2.1-rc.5`.

1. In DSH, open **Plugins → Add plugin**. Enter `dsh-yanfield` in **Package name or address**, then install and enable it.
2. Restart if prompted. Open **Yanfield** in the sidebar and choose **New book** on the shelf.
3. Already have a manuscript? Go to **Settings → Data → Import TXT**. Preview chapter breaks before importing. Put each heading on its own line, for example, “Chapter 1: The Last Ferry” or “第一章 最后一班船”.

[Installation video in Chinese](docs/screenshots/install-in-dsh.gif) · [Models and cost](docs/en/ai-and-cost.md)

## Writing and revision

- **Draft a chapter.** Give the assistant the chapter outline and select the notes it should use.
- **Revise a passage.** Select text and describe the change. Choose **Keep** or **Revert** for each edit, then **Confirm review**.
- **Update notes.** Review proposed changes to character profiles, locations, and foreshadowing before applying them.
- **Save a version.** Prose saves automatically. Save a snapshot under **More actions → Chapter version history** before a major rewrite.

## Manuscripts, models, and backups

Yanfield stores books and notes locally by default. Go to **Settings → Data → Export backup** to save a `.yanfield` file. [Backup and migration](docs/en/faq.md#data)

The assistant uses models configured in DSH. AI requests send relevant prose and notes to the selected model service and may incur charges.

[Website](https://yanfield.com/) · [Releases](https://github.com/ZzimaR/dsh-yanfield/releases) · [Development](docs/en/development.md) · [Writing evaluations](eval/README.en.md)

The plugin is licensed for noncommercial use under [PolyForm Noncommercial 1.0.0](LICENSE). Yanfield claims no rights to your manuscript.
