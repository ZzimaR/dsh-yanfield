<div align="center">

<img src="icon.svg" alt="Yanfield" width="72">

# Yanfield 砚田

**Write long fiction in DeepSeek Harness. Let the assistant check earlier chapters and suggest edits. You decide what stays.**

[简体中文](README.md) · [Install](#install) · [Features](docs/en/features.md) · [FAQ](docs/en/faq.md) · [Feedback](https://github.com/ZzimaR/dsh-yanfield/issues/new/choose)

**Huang won’t sign. How can Chaosheng get proof?**

Watch DeepSeek Flash look up Chaosheng’s profile, read chapter 8, and check the landing notes before continuing *The Tide Mark* after “I won’t sign.”

<img src="docs/screenshots/en-tide-mark.gif" width="960" alt="The assistant checks four sources, drafts a continuation of chapter 9 for review, and shows all nine steps in the activity log.">

<sub>Recorded with the DeepSeek API · Thinking enabled · About 48 seconds · <a href="docs/screenshots/en-editor.png">Editor screenshot</a> · <a href="docs/screenshots/yanfield-in-dsh.gif">Full tour in Chinese</a></sub>

</div>

## Recent updates

- **[In development · #28](https://github.com/ZzimaR/dsh-yanfield/pull/28)** The assistant can search your manuscript and check quotes. Edits to the same chapter in one task build on the latest draft.
- **[0.2.8](https://github.com/ZzimaR/dsh-yanfield/releases/tag/v0.2.8) · Dec 20** Fixed an authentication issue that kept some DSH 0.3 users from opening their shelves.
- **[0.2.7](https://github.com/ZzimaR/dsh-yanfield/releases/tag/v0.2.7) · Dec 17** Improved multi-chapter writing and review. Switch between generated drafts to revisit an earlier version.

## Install

Requires DeepSeek Harness `>=0.2.1-rc.5`. Open **Plugins → Add plugin**, enter `dsh-yanfield` in **Package name or address**, then install and enable it. Restart if prompted and open **Yanfield** in the sidebar. [Watch the installation in Chinese](docs/screenshots/install-in-dsh.gif)

Choose **New book** on the shelf or go to **Settings → Data → Import TXT** to preview volume and chapter breaks. Open a book and select **Write**. Browse chapters and notes on the left, write in the middle, and ask the assistant for help on the right.

## Try it with your manuscript

| Goal | Try this |
| --- | --- |
| Look up a passage | Press `Ctrl / ⌘ + Shift + F` to search the book. Select a prose match or a verified assistant quotation to open the source. |
| Check a long manuscript | Choose **More actions → Consistency check** to review a volume or book in batches and inspect sources. |
| Check continuity | Enter `/review 1-3 Who has seen the letter? Quote the passages and list the chapter numbers.` Review up to 10 chapters at a time without changing the manuscript. |
| Revise a passage | Select a paragraph and ask “Show the hesitation through action. Keep the last line.” Choose **Keep** or **Revert** for each edit, then **Confirm review**. |
| Draft the next chapter | “Start a new chapter called The Visitor. Pick up at the knock on the door. Keep the sender’s identity secret.” Review the proposed chapter before saving it. |
| Track characters and clues | “Create a character card for the postman and track the red shoelace as foreshadowing.” Review each note change on the task card. |
| Revisit an earlier draft | The editor saves automatically. Before a major rewrite, go to **More actions → Chapter version history** to take a snapshot you can preview or restore. |

Turn off **Use outlines only** for multi-chapter review. Open **Chapter notes** to check the evidence. If interrupted, choose **Resume review** in the same conversation.

## Manuscripts, models, and backups

Yanfield stores books and notes locally by default. Go to **Settings → Data → Export backup** to save a `.yanfield` file. [Backup and migration](docs/en/faq.md#data)

The assistant uses models configured in DSH. AI requests send relevant prose and notes to the selected model service and may incur charges. Check important plot details against the manuscript. [Models and cost](docs/en/ai-and-cost.md)

[Website](https://yanfield.com/) · [Releases](https://github.com/ZzimaR/dsh-yanfield/releases) · [Development](docs/en/development.md) · [Writing evaluations](eval/README.en.md)

The plugin is licensed for noncommercial use under [PolyForm Noncommercial 1.0.0](LICENSE). Yanfield claims no rights to your manuscript.
