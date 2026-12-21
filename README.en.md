<div align="center">

<img src="icon.svg" alt="Yanfield" width="64">

# Yanfield 砚田

**Write long fiction in DeepSeek Harness. Keep your notes on the left, your manuscript in the middle, and your writing assistant on the right.**

[简体中文](README.md) · [Install](#install) · [Features](docs/en/features.md) · [FAQ](docs/en/faq.md) · [Feedback](https://github.com/ZzimaR/dsh-yanfield/issues/new/choose)

<a href="docs/screenshots/en-report-source.png"><img src="docs/screenshots/en-report-source.png" width="720" alt="The Swallow Key in Yanfield. The source passage is highlighted in the editor, with Back to report above it and the completed check on the right."></a>

<sub>Click a quotation to read it in context. Choose Back to report to pick up where you left off.</sub>

</div>

## Recent updates

- **[In development · #32](https://github.com/ZzimaR/dsh-yanfield/pull/32)** Book search remembers your selected result. Consistency checks open in a separate report. Expand the evidence, jump to the manuscript, and return to the same finding. Revision requests keep the target chapter, and menus follow their buttons as you scroll.
- **Merged into main** · [Source checks and draft review](https://github.com/ZzimaR/dsh-yanfield/pull/28), [task permissions and retries](https://github.com/ZzimaR/dsh-yanfield/pull/29), and [chapter memory and usage tracking](https://github.com/ZzimaR/dsh-yanfield/pull/30).
- **[0.2.8 · Dec 20](https://github.com/ZzimaR/dsh-yanfield/releases/tag/v0.2.8)** Fixed a sign-in issue that kept some DSH 0.3 users from opening their shelves.

The screenshots show a development build. Installing by package name gives you the published version, which may lack some of these controls.

## Install

Requires DeepSeek Harness `>=0.2.1-rc.5`.

1. In DSH, open **Plugins → Add plugin**. Enter `dsh-yanfield` in **Package name or address**, then install and enable it.
2. Restart if prompted. Open **Yanfield** in the sidebar and choose **New book** on the shelf.
3. Already have a manuscript? Go to **Settings → Data → Import TXT**. Preview chapter breaks before importing. Put each heading on its own line, for example, “Chapter 1: The Last Ferry” or “第一章 最后一班船”.

[Installation video in Chinese](docs/screenshots/install-in-dsh.gif) · [Models and cost](docs/en/ai-and-cost.md)

## How did the brass key get back on Nell’s wrist?

In chapter 2 of *The Swallow Key*, the cord snaps. Nell and her father drag the river until dawn and find nothing but half a shoe. In chapter 3, she unties the cord at her wrist and unlocks the warehouse.

Open **More actions → Consistency check**, choose **Entire book**, and select **Object tracking**. Try “Trace the brass key. Flag any contradiction and suggest one small fix.” Turn off **Use outlines only** and review the estimated requests and cost before choosing **Start check**.

<p align="center">
  <a href="docs/screenshots/en-consistency-report.png"><img src="docs/screenshots/en-consistency-report.png" width="680" alt="The report explains the conflict, suggests a revision, and shows the passages about the brass key."></a>
</p>

- **Check the evidence.** Choose **View report** and expand **Source**. Click a quotation to jump to the passage. **Back to report** restores the expanded finding. **Back to reading** takes you to your previous place in the manuscript.
- **Decide what to change.** If the key’s return is a clue, mark the finding **Intentional**. If the recovery scene is missing, choose **Prepare revision request** and edit the instructions before sending. Running the check leaves the manuscript unchanged.
- **Pick up later.** Choose **Resume review** in the original chat after an interruption. Find up to ten completed reports under **Consistency check → Recent reports** and older ones in **Chat History**.

## Looking for a line?

Press `Ctrl / ⌘ + Shift + F` and search for “brass key.” Filter by material type, volume, or chapter range. Open a prose match, then click the search term and result number above the manuscript to return to the same place in the list. Choose **Refresh** after editing.

<details>
<summary>See book search and passage navigation</summary>

<p align="center">
  <a href="docs/screenshots/en-book-search.png"><img src="docs/screenshots/en-book-search.png" width="660" alt="Book search shows matches for brass key and highlights the selected result."></a>
  <a href="docs/screenshots/en-search-position.png"><img src="docs/screenshots/en-search-position.png" width="660" alt="The editor highlights brass key and shows the result number above the manuscript."></a>
</p>
</details>

Choose **Ask AI** beside a match and ask “Who saw the key last? Separate eyewitnesses from people who heard about it.” A quotation verifies the wording. You still decide what each character knew.

## Writing and revision

| Goal | Try this |
| --- | --- |
| Draft a chapter | “Start a chapter called The Reply. Pick up as her father wrings out the net. Keep the sender’s identity a secret.” |
| Revise a passage | Select a paragraph and ask “Show the hesitation through action. Keep the last line.” Choose **Keep** or **Revert** for each edit, then **Confirm review**. |
| Organize notes | “Create a character profile for Nell’s father. Track the swallow’s chipped tail as a clue.” Review the proposed changes before applying them. |
| Save a version | Prose saves automatically. Before a major rewrite, save a snapshot under **More actions → Chapter version history**. You can preview and restore it later. |

[Watch DeepSeek Flash continue The Tide Mark](docs/screenshots/en-tide-mark.gif) · [See paragraph review in Chinese](docs/screenshots/review-light.png)

## Manuscripts, models, and backups

Yanfield stores books and notes locally by default. Go to **Settings → Data → Export backup** to save a `.yanfield` file. [Backup and migration](docs/en/faq.md#data)

The assistant uses models configured in DSH. AI requests send relevant prose and notes to the selected model service and may incur charges.

[Website](https://yanfield.com/) · [Releases](https://github.com/ZzimaR/dsh-yanfield/releases) · [Development](docs/en/development.md) · [Writing evaluations](eval/README.en.md)

The plugin is licensed for noncommercial use under [PolyForm Noncommercial 1.0.0](LICENSE). Yanfield claims no rights to your manuscript.
