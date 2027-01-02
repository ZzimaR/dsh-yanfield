# Features

Everything the Yanfield plugin can do, by area. The interface follows the Harness language (English or Chinese); this guide uses the English labels.

## AI usage and cost

Open the usage details below a message for input, cache hits, cache misses, and output. When DeepSeek’s official API or Harness route provides the cache breakdown, Yanfield uses each request’s model and published rate period. A provider-reported charge keeps its original currency. For other routes, Yanfield can estimate from configured rates or show the cost as unknown. Account bills can include other clients, credits, discounts, and settlement adjustments.

In **AI & context**, **Max output per call** includes reasoning tokens for thinking models. **Tokens per task** and **Estimated cost per task** check remaining budget before each assistant request. Input must be estimated before sending. The provider reports actual counts afterward. Set a limit to 0 to disable it. Separate archive extraction has its own charge.

## Writing desk shortcuts

- Drag a divider to resize a panel. Widths and visibility are remembered locally. Narrow windows temporarily limit widths. Focus the divider and use the arrow keys to adjust it, or double-click or press Enter to reset one width. **More actions → Reset panel layout** restores both widths and shows both panels when space permits. Leaving immersive mode restores the previous AI panel state.
- Select a name or phrase of up to 160 characters and choose **Find in codex**. The codex filters entries, including character aliases. The book icon beside an entry searches the manuscript for its exact title, using the first 160 characters for longer titles. Open a result to highlight the passage and use **Back to reading** to return. No model is called.
- In Settings, writing model, context and output, and margins and line width have separate **Advanced** sections. Each shows a summary and remembers its expanded state locally. Task spending limits stay visible.

## 1. Shelf

- Novel cards: cover color (eight presets), status (draft / serializing / finished), genre, volume and chapter counts, word count, last updated.
- New book: title, genre, one-line pitch, cover color, synopsis, optional first volume.
- Search (title / synopsis), filter by genre, sort by recent update or word count.
- "Sample book" creates a demo manuscript for trying the UI.
- Card menu: rename, change status, copy synopsis, delete (with confirmation).

## 2. Novel overview

- Header with title, genre, status and a shortcut into the writing desk.
- Stats: total words, volumes, chapters, today's words, archive coverage.
- Choose **Create first chapter** in the overview or editor and enter a title. If there is exactly one volume, the new chapter goes there. Otherwise it starts unassigned. Canceling creates nothing. **Continue writing** returns to the most recently edited chapter.
- Volume progress and recent chapters. Recent chapters are sorted by edit time and use the same whole-book numbers as the editor contents.
- Writing goal: target words, daily target, completion.
- Story archive summary: latest archive, stale, pending extraction.

## 3. Writing desk

Three columns:

- **Left rail**: outline (volume / chapter tree), chapter blueprints, notes (characters / places / world / foreshadowing), archives. On narrow panels, the left rail opens as a drawer. Floating blueprint, note, and archive windows stay available when switching left-rail tabs, so you can reference them as you write. Drag the title bar to move the window or its lower-right corner to resize it. You can also enlarge, restore, or minimize it. Long text expands in place for reading and editing.
- **Card order**: drag the handle on the right, or focus the handle and press Up or Down. Each book saves the order of cards with the same group and parent. Children move with their parent. Clear the search to reorder cards.
- **Middle**: prose editor (Tiptap). Toolbar has undo/redo, heading levels, bold / italic / underline / strike, quote, lists, divider, a formatting toolbar and an AI menu.
- **Right**: AI assistant panel (section 6).

Open **Aa** to adjust font, size, line height, letter spacing, and paragraph spacing. Changes save automatically for all books and leave the manuscript untouched. **Reset changes** restores the settings you had when you opened the panel. On shorter toolbars, look under **More formatting** for lists and quotes.

When three columns would crowd the manuscript, the contents panel becomes a drawer. Press Alt+1 to open it. Closing the assistant or widening the window restores the previous layout. On smaller screens the assistant also opens in a drawer.

Writing features:

- Autosave with an adjustable delay (1.2 seconds by default) and manual save. The header shows the save status. If the chapter changes in another window, the writing desk keeps your draft and pauses saving. Copy the text you want to keep, then choose **Use saved version** and merge your edits.
- In the editor, open **More actions → Chapter version history** to save a snapshot, preview earlier text, or restore it. Yanfield saves the current text first so you can return to it. Restoring replaces the manuscript text and preserves the chapter title, summary, and status. Backups include snapshots. Deleting a chapter removes its version history. Undoing an assistant deletion restores that history. A chapter with snapshots still cannot be removed as the second chapter in a merge.
- Word / paragraph / reading-time stats; chapter status (draft, final, …).
- Focus mode (hide side rails), typewriter mode (caret stays vertically centered).
- Typography: serif or sans, size, weight, line height, letter spacing, paragraph spacing, margins, max line width, with a live preview.
- Find and replace in the chapter. Press `Ctrl / ⌘ + F` to open the panel in the lower-right corner of the editor while the formatting toolbar stays in place. Typing highlights matches in place. Use Previous or Next to jump. Press `Ctrl / ⌘ + Z` to undo a replacement and return to the edited passage.
- The formatting toolbar stays at the top while you scroll the manuscript. `Alt + 1` toggles the outline and `Alt + J` focuses the AI composer.
- In windowed mode on macOS, drag the empty area at the top of the bookshelf or in the writing desk header to move the Harness window.
- Menus, dialogs, and narrow-window drawers use brief opening and closing transitions. Turn off interface motion in the editor settings or reduce motion in your system settings.
- Returning to a chapter in the workbench restores its caret and scroll position. Switching chapters starts a fresh undo history.

## 4. Notes

- **Outline**: book outline, volume outlines, chapter blueprints (goal, conflict, emotional arc, scene beats, plot points, hooks, target words, suspense level, and twist level).
- The blueprint list shows the saved suspense level, twist level, and summary. AI proposals are marked **Pending review**. Applying or undoing a proposal updates the list and the count of filled blueprints.
- **Characters**: name, aliases, role, age, personality, goals, relationships, appearance, secrets, appearance chapter, AI visibility.
- **Place cards**: name, aliases, type, parent place, sensory details, and layout. Browse by hierarchy and set AI visibility and reveal chapters.
- **World settings**: name, category, importance, description, related characters, reveal chapter, AI visibility.
- **Foreshadowing**: content, planted chapter, payoff chapter, status, importance.
- **Story archive**: chapter summary, character states, setting changes, ledger, timeline, unresolved conflicts; marked stale after prose edits, with manual corrections kept on re-extraction. If the manuscript or archive is saved during an extraction, run it again. Extraction uses the full chapter and prompts you to make an adjustment if it exceeds the model window or context budget.
- **Visibility rules**: notes stay hidden from the AI before their reveal chapter; turning off "AI visibility" hides them even from explicit `@` references.

## 5. Import and export

- **Import TXT** defaults to a new book named after the file. You can also append to an existing book. It detects headings such as "Chapter 12", "Chapter Twelve", "Chapter IV", "Volume Two: The Sea", "Prologue" and "Epilogue" (Chinese 第X章 / 卷 and `1、` numbering also work), previews the chapters, then writes them; about 2000 chapters per import.
- **Export**: whole novel or a single chapter as Markdown / TXT.
- **Export backup**: in Settings → Data, export one, several, or all books. Book backups include outlines, story notes and their order, archives, conversations, and pending changes. A full backup also includes global settings, presets, model service configuration, and writing statistics. Set a password to transfer API keys stored in Yanfield.
- **Import backup**: preview the file and select books to import as copies. A full backup can also replace your current library and settings. Yanfield saves a database snapshot in the data folder before replacing them.

- TXT import saves the volume and chapters together. A failed write rolls back the import.
- Saving a story, volume, or chapter outline or a character, location, world, or foreshadowing entry checks its revision. If it changed elsewhere, copy your edits before reopening and merging. Move or delete child entries before deleting their parent.
- Archive extraction requires a nonempty `chapterSummary` and six arrays named `characterStates`, `settingStates`, `ledger`, `timeline`, `foreshadows`, and `conflicts`. Include these fields in custom templates and use `[]` for empty sections. If the format is invalid, Yanfield asks the model once more. A second failure leaves the previous archive intact.
- Moving chapters or reordering volumes marks archives stale. Stale archives stay out of automatic context. You can still mention one with `@`.

## 6. AI assistant

In automatic mode, if you explicitly request several kinds of notes and no prose changes, the assistant can focus on notes and group independent lookups. If you ask it to read the current chapter, it can load the first page and report the range. When you revise the batch you just accepted, it can fetch the latest saved notes within the visibility and context limits. Identical long results can refer back to a full result still in context. You still review proposals before applying them.

### Writing preferences and automatic organization

The assistant shows the current action and completed step count, or a live word count while drafting. Click the progress row to show or hide the checklist, tool steps, sources, and live draft. Open **Activity log** after completion. Chapter reviews and consistency checks keep their own progress displays.

Continue writing and Check pacing add a removable reference to the current chapter. In an empty composer, **Continue writing** selects an append task in collaboration or drafting mode. Remove the task to ask a general question. If you already have a draft, this shortcut only adds the prompt. For ordinary requests that reference the current chapter with @, the first page is included when the context budget allows. The assistant can read additional pages as needed. Selections, outline-only tasks, retries, and follow-up edits read within the task scope.

Open **Writing preferences** at the top of the assistant. A new book offers brainstorming, planning, and opening prompts. For existing prose, try **Continue writing** or **Check clues**. These shortcuts append to your draft without replacing your instructions. Clicking the same shortcut twice adds it only once. Review the draft before sending. Closing Writing preferences with unsaved changes prompts you to confirm.

- **Global memory** and **Book memory** each hold up to 3,000 characters. Ordinary assistant chats and prose generation send these preferences to the model. The current request takes priority, followed by the book and then global preferences. Clear and save to stop including them. Outline-only mode omits both. Book backups include book memory. Full backups also include global memory.
- **Learn rhythm from a sample** measures the spread of sentence lengths, paragraph length, dialogue-only paragraphs, short sentences (up to eight words or Chinese characters), quoted text, and questions locally. Select **Append to style guide**, edit the result, and save. The guide follows the book’s context settings. The sample itself is discarded. The measurements do not capture character voices or themes. When enabled, the first 1,200 characters of the guide can also inform chat samples if the budget allows. Current-chapter reads while writing, continuations, and new chapters can also use up to 2,400 characters from preceding chapter summaries or endings. Missing summaries fall back to endings. Set the chapter count to zero to disable this. The writer can retain verified scene excerpts when revising for length.
- **Review drafts** is off by default and applies across books. It adds up to one paid writing model call per task, within the task budget, for the first continuation, new draft, or chapter rewrite that meets its length target. The check compares the draft with the request and limited excerpts. When the model allows it, this check disables thinking to leave room for the result. Your writing settings stay unchanged. It skips outline-only mode, exact edits, selections, and chat samples. It can miss or misinterpret details. Check the proposal before accepting it.
- The check uses excerpts in chapter order and can suggest up to three local edits. Each needs an exact quote and a unique target. A matching quote does not guarantee a correct judgment. The first draft stays selected. Open **Compare suggested edits** for the evidence, explanation, and differences. Use **Switch to this draft** to select the alternative without saving it to the manuscript. Task details show whether the check ran. The first draft remains available if the budget runs out, the check fails, or validation rejects the edits. Automatic organization skips fields marked as inferred or unknown. The assistant also checks citations attached to proposed notes.
- Automatic organization is off by default and applies across books. In **Collaborate** mode, continuing or drafting a blank chapter can suggest source-backed notes and plot points. It fills gaps in notes and proposes additions to the chapter plan. Applying prose leaves unselected notes pending. If still enabled, archive extraction runs separately after you apply prose. Select **Stop updating** to cancel. An archive failure leaves saved prose intact. Archive calls incur separate charges outside the assistant task budget. Read-only, outline-only, and selection tasks skip this automatic workflow.
- Under **Settings → Model services**, **Writing model** follows the default model unless you select another. The writing model drafts prose. The default model handles research, planning, and exact replacements. If the writing model becomes unavailable, select another or follow the default. Single-model cost estimates can be inaccurate for mixed runs.
- Clues can link to saved chapters in the same book. The assistant can attach quotations from passages it read so you can check the evidence during review. When the assistant passes the requested length range to the writing tool, Yanfield checks the draft length. It also checks the book’s configured list of excluded words. The writing model receives requirements such as the final sentence for you to confirm during review.

Long conversations prioritize the latest 10 messages and, when space permits, up to six excerpts from earlier author messages. The task mode and context budget set the space available for history. When drafting, the assistant uses fresh archives from before the target chapter within the configured archive depth. Dated character states take priority. Explicit references can reach beyond this range. Archives and cards provide background. Checking a quotation still requires reading the manuscript.

Open **Activity log → Usage for this attempt** to inspect model requests, tool calls, repeated reads, history compression, input size, and elapsed time. After a retry, these figures cover the latest attempt. Message usage shows costs and any cache information the model reports.

Describe the task in **Collaborate**, the default mode. Choose **Read only** for questions or open **Advanced modes** to limit proposals. **Research (read-only)** and **Review (read-only)** allow lookup, reading, and verification only. **Continue or draft a new chapter** allows appending text and creating chapters. **Revise existing prose** allows local edits and rewrites. **Organize story cards** and **Plan outlines and chapters** limit proposals to the corresponding notes. Switch back to automatic mode for chapter operations such as moving or deleting chapters.

Retries use the original task mode. Cross-chapter reviews resume from completed chapters and reread chapters that changed. If prose generation stops after identifying a target, you can retry that item. Retrying failed items checks recorded target versions and retained proposals first. Start a new task if a conflict occurs.

Try “When does the ferry leave? Quote two earlier passages” or “The bus now leaves half an hour later. Check the timeline.” The assistant can search saved prose through the current chapter (the whole book if no chapter is selected), look up your recent messages in this conversation, check quotes against passages it has read, and shift clock times. It chooses tools as needed. A search snippet covers only part of a chapter. Time calculations alone cannot determine which events should move together. You still review prose changes before saving them.

### Find passages and check continuity

Use the magnifying glass on wide screens, **More actions → Search book**, or Ctrl / ⌘ + Shift + F. Filter by material type, volume, or chapter range. Prose matches are literal and case-sensitive. Click an outline match to open the corresponding book, volume, or chapter outline. Click a prose match to highlight it, then choose **Back to reading** to resume writing. After a lookup, inspect the assistant’s reading coverage and click a verified quotation to open the source. The **Verify quotes** step flags excerpts that do not exactly match the text read and links to the exact passages it finds. After this check, a notice appears below the reply if a block quote in the final answer could not be matched to a source passage. Search again if the chapter has changed. A match confirms the wording. You still need to judge the interpretation.

Click the search term and result number above the prose to return to the selected match with the same filters and scroll position. Click **Refresh** after editing the manuscript.

The assistant can group text matches and snippets by chapter. Prose searches cover chapters through the current one. You can also ask the assistant to search the entire book. Chat shows progress as a consistency check reads, compares, and verifies passages. Choose **View report** to read the findings and suggested revisions. Expand **Source** and select a quotation to open the passage. Select **Back to report** above the prose to return to the finding with the last quotation highlighted. **Back to reading** takes you to your previous position in the manuscript. Reopen the report from the same message to return to your place. After reopening the editor, go to **More actions → Consistency check → Recent reports** to see up to 10 completed reports from saved chats for this book without running the model again. Find older reports in **Chat History**.

In **More actions → Consistency check**, choose a chapter, volume, range, or the whole book. Select topics and optionally add a specific question. Turn off **Use outlines only** and review the estimated requests and cost before starting. The assistant reads saved prose one chapter at a time, compares up to eight chapters per batch, and carries key facts forward. When a batch yields potential issues, an additional pass checks excerpts from the manuscript to discard or downgrade unsupported findings. You can resume interrupted checks. Condensed notes can omit details, so recheck critical scenes in a smaller range.

Expand a finding to inspect its sources and mark it intentional, ignored, or resolved. **Prepare revision request** shows the target chapter in the composer and ignores unrelated editor selections. If you have unsent text, you can confirm or cancel replacing it. Only the indicated chapter can receive revision proposals. Run the check again if the source changes. Review proposed changes before keeping them.

An invalid review response can trigger one automatic retry within your budget, which may increase costs. Each batch verifies up to eight findings. The report shows how many additional findings were left unverified.

### Multi-chapter review

Choose **Skills → Multi-chapter review** or enter `/review 1-3 Check character and timeline continuity`. Use book-wide numbering. The range includes both endpoints and allows up to 10 chapters. Turn off **Use outlines only** and include the review focus in the command.

The assistant uses one model call per nonempty saved chapter and one final call to compare the notes. Expand **Chapter notes** to inspect the findings. The review leaves your manuscript unchanged. If interrupted, select **Resume review** in the original conversation to reuse notes for unchanged chapters. For ordinary writing tasks, **Regenerate** repeats the request and keeps the original reply if the new response omits a pending proposal.

### Task checklist, drafts, and limits

- Name the deliverables and counts, for example “Create two characters and update the story outline.” The checklist counts recognized types and quantities. Review the proposals yourself for intent and writing quality.
- **Retry failed items** keeps existing proposals and the task budget. It is available for failed material or prose operations with identifiable targets. Handle unattempted work, deletions, chapter organization, and unidentified failures separately.
- With enough context, the assistant can read longer chapters in one pass. Smaller budgets use shorter pages.
- When drafting several new chapters in one task, the assistant uses volume and insertion order to pass the preceding draft’s ending to the next chapter. This handoff excludes prose when **Use outlines only** is on.
- Continuations and full rewrites distinguish approximate targets from explicit minimums. When the context budget permits, the writer can adjust the draft once based on its measured length. If a response exceeds the chapter limit, generation stops without staging the partial text. Completed drafts remain available for review. Drafts show the generated word count. Checks flag length deviations, new repeated paragraphs, added forbidden terms, and missing text from explicit instructions such as ‘keep "the old harbor"’. Writing and multi-chapter review can use relevant character states, timelines, and foreshadowing within context settings and budget. Verify any conflicts the model flags.
- When drafting consecutive empty chapters, the assistant checks the opening against the preceding draft for repeated text. If it detects headings from other chapters, it retries once and withholds a draft that still mixes chapters.
- **Keep editing** carries forward brief instructions from up to three earlier turns and pending proposal details. The latest request takes priority. Up to three earlier prose drafts are available for the same base text. Expand **Compare earlier draft** and select **Switch to this draft**. The manuscript stays unchanged until you apply the proposal.
- Under **Settings → AI & context**, set **Tokens per task** and **Estimated cost per task**. Both default to 0 for unlimited use. The assistant checks before each call. A cost limit blocks calls when pricing is unavailable. Resuming a review or retrying failed items counts toward the same budget. Regenerating starts a new budget. The actual bill can differ from estimates.

### Writing and editing

Panel layout:

- Top: conversation title (auto-named from the first prompt), history, new conversation.
- When you ask for an opinion about the book, the assistant can read relevant material and give a direct answer. Expand the activity or references to see what it read.
- Progress messages stay visible as the assistant displays each piece of the answer it receives. Proposals for review appear after the answer is complete.
- Each assistant message has one **Reasoning** section. During generation, the collapsed section shows only the status. Expand it to read the latest three lines, or view the full reasoning after the reply ends.
- Applying a change in the manuscript review updates its status in chat. Open **Activity log** to see individual tool results and the materials read.
- In manuscript review, use **Previous change** and **Next change** to navigate across chapters changed in the same turn. You can preview a grouped proposal one change at a time and apply it as a whole.
- New chapter proposals show the insertion point or the volume they will be appended to. Appending a chapter in a book with volumes requires a target volume. The assistant asks for clarification if it cannot resolve the insertion point. Applying it inserts the chapter in the target volume and shifts later positions while preserving existing titles. You can specify multiple positions in one request. Chapters at the same position keep their reading order. Select neighboring prose revisions to apply them in the same batch.
- The contents show volume and chapter numbers separately from their titles. Chapter numbers continue across volumes and update after insertion, movement, or deletion. The contents and manuscript heading show the title as written. To clean up a saved prefix, open the rename dialog, preview the suggested title, and save.
- Enter a number such as `7` in Quick Jump to open the seventh chapter in the contents. The writing assistant can also find chapters by this number.
- Ask for “Chapter 1 in Volume 2” to target the first chapter of that volume, or “global Chapter 7” to use the book's continuous numbering. If “Volume 2, Chapter 4” matches two different chapters, the assistant asks which one you mean.
- The active conversation stays open when switching chapters within a book. New messages use the current chapter as context, and tasks in progress keep the chapter specified when they were sent.
- The assistant uses your latest request to choose whether to search, read, prepare note or prose edits, or prepare a deletion. Manuscript passages can serve as sources for new cards. Ask for multiple types of changes together when you need them. Use **Keep editing** to attach a removable proposal chip to the composer. Selecting a chapter operation skill also adds a chip so you can enter your instructions directly.
- The continuation, expansion, polishing, and AI-tone cleanup shortcuts in the manuscript toolbar use their corresponding enabled presets during prose generation. Presets guide the writing, and the current request determines what can change.
- Choose **Quick chat** from the **Collaborate** menu to discuss a line or try out a sample. Only your message and up to three consecutive Quick chat exchanges are sent. This mode omits book materials, memory, and tools. Switch back to **Collaborate** to research or edit your book.
- When you state a lasting writing preference, you may see **Review suggested preference**. Check the source, edit the text, choose **Book memory** or **Global memory**, and confirm to save. You can also dismiss the suggestion.
- Select prose and choose **AI quick tasks → De-AI the Prose**. Pick an intensity (Standard by default), then choose **Suggest edits**. Your unsent chat draft stays in place. To add instructions first, choose **De-AI the Prose** from **Skills** or the `/` menu in an empty composer. Keep the same passage selected until you send. Without a selection, the skills menu offers a prompt for the current chapter.
- **Light** trims filler and keeps every paragraph. **Standard** cuts stock reactions and redundant conclusions. **Deep** also reshapes sentences and rhythm. Standard and Deep can clear redundant text in a multiparagraph selection while keeping paragraph breaks. These editing modes skip detected changes to numeric tokens and paired quotations within a paragraph, and prevent clearing lines of six characters or fewer. They also check some spelled-out quantities with units in Chinese and English, speaker changes, negated actions, handoffs, and left or right hands. For multiparagraph selections up to 1,200 characters, a suspected conclusion and a spelled-out quantity can trigger one retry of the flagged fragments. These checks cover only some phrasings. Verify who acted and who holds each object before accepting.
- For short continuations of about 80–800 words, the writer considers the chapter ending, body positions, and point of view. It can make up to two more attempts if the length is off. Check whether each character can see, hear, or do what the draft describes.
- Card checks can flag some conflicts between citations and reported answers, direct quotes, or times. A field’s citations may support only its earlier content. Check new details and events shared across cards against your request and the manuscript.
- **AI quick tasks → Compare two writers** sends your selection and shared instructions to two models in parallel. Both requests may incur charges. Select 1–200 paragraphs, up to 12,000 characters. Only changed paragraphs appear by default. You can show unchanged paragraphs for context. Choose the original, A, or B for each paragraph. Watch for **Clear this passage** and keep at least one passage. You can reveal the writers before applying. Applying saves a version of your original chapter. If the chapter has changed, select the passage again.
- Open **Archives → Trace across chapters** to follow character changes, objects and accounts, or the timeline. Use **Manuscript matches** to search even unarchived chapters. **Go to passage** opens the corresponding chapter. A keyword match alone cannot establish a relationship or a transfer.
- The assistant submits batches of note additions or edits together. Each item is validated independently. The activity log shows any failed items, and successful proposals stay available for review below the reply.
- In **Context preview**, **Use outlines only** gives the writing assistant the enabled story, volume, and chapter outlines. The assistant can check whether a chapter is empty, draft a new chapter, or append prose. In regular mode, the assistant can read manuscript passages as needed and uses the end of the target chapter for continuations.
- Reply chips show proposals and referenced material by name. Select **View changes** below a reply to open its manuscript diff or note proposal. Continuing an edit uses that proposal as its base. A successful regeneration retires the previous proposals. A failed or stopped regeneration keeps the original reply. Reopen a conversation from history to recover an unsent draft in the same browser tab.
- To add a paragraph with the assistant, quote the full paragraph it should go before or after. Review the new paragraph in the manuscript before applying it.
- When several tabs generate text in the Harness web app, the browser's HTTP/1.1 connection limit can delay library loads, manuscript loads, and review saves. A reverse proxy that serves the same Harness instance over HTTP/2 and streams SSE without buffering avoids this connection queue.
- Retrying a task from conversation history uses its original chapter. Tasks created with this version also retain the selection, references, and context settings.
- When you click the AI input, the quoted passage stays softly highlighted in the manuscript. Place the cursor back in the manuscript to clear the selection, or select a new passage to update the reference.
- Messages sent with selected prose show the chapter and line range. Expand the reference to see the original text sent with the message. Line numbers follow paragraphs and manual line breaks.
- Short writing requests can use the current context. For example, `这里顺一点` polishes the selected passage, `接着写` continues the current chapter, and `根据正文改章纲` reads the full chapter before proposing an updated blueprint.
- Middle: message stream. Task steps keep their order and the current step updates in place. Scroll up to read earlier messages while the assistant is working. Return to the bottom or click **New updates · Back to bottom** to resume following.
- Ask the assistant to split at a paragraph, move a chapter, or rename it. A split shortens the original chapter and inserts the second half as one change that you can review, apply, or undo. It can reuse a chapter that already contains the entire second half. Prose revisions and renames can be reviewed separately in the same turn. Chapter deletion requires an explicit request and confirmation. The chapter directory and assistant follow the same deletion rules. The manuscript, blueprint, and version history are deleted together. Story archives, conversations, and foreshadowing entries are kept and unlinked. You can still view or explicitly reference an unlinked archive. It stays out of automatic recap context. The assistant lists the impact during review. Undo restores the chapter, its blueprint and versions, and its original links. A move can also include a new title when requested.
- Choose a chapter operation from **Skills** in the message composer. Keep the inserted prefix and fill in the details. The assistant can search and read material and can only prepare the selected type of change for that request.
- **Merge chapters** joins two consecutive chapters in one volume, keeping the earlier chapter and removing the later one after any links to it are resolved. **Move paragraphs between chapters** selects a continuous range using quoted paragraph openings or a count from either end. Insert it at the beginning or end of another chapter, or next to a quoted paragraph. Both tools let you review, apply, and undo the changes together.
- **Organize chapters** groups moves, renames, summaries, inline edits, opening or closing transitions, and repairs to partial splits within one volume. Pending prose edits from the same turn can join the proposal when no notes depend on them. Name the chapter that already contains the duplicated ending so the assistant can verify and trim it from the source. Expand the proposal to compare the chapter order and review text changes.
- Bottom: skills (quick prompts), persona / style / archive pickers, input box, model and reasoning level, `@` references, send.
- Status line: today's usage, estimated cost, balance.

Capabilities:

- Continue, expand, polish, remove AI flavour, diagnose a chapter, draft blueprints, create character / world cards, extract story archives.
- Edit prose (paragraph-by-paragraph review), edit notes (field-level comparison), create notes, tidy blueprints, record foreshadowing.
- `@` reference chapters, characters, places, settings, foreshadowing, archives; context budget (unlimited by default; 96k / 128k / 256k / 512k presets) with per-section preview.
- Writing shortcuts and editor panels come with default prompts that you can customize in settings.
- Persona: name, role, description, greeting, extra requirements, restorable.

Review flow:

1. Prose proposals show a word delta such as `319 → 338 words (+19)`. Note proposals start as clickable names. Open one to see field differences and source passages, or to apply or discard that item. Linked fields such as **Parent place** show the linked item's name. Use the checkboxes next to the names to select notes to apply together. Open **Activity log** to see tools and materials read.
2. The prose area opens the review at the first change. Deletions appear crossed out in red, and insertions are highlighted in green. Use **Go to change** for a single change, or **Previous change** and **Next change** to move between changes.
3. **Keep all** saves the entire revision immediately. **Revert all** discards it.
4. To review paragraph by paragraph, select **Keep** or **Revert**, then click **Confirm review**. Undecided paragraphs keep their original text. After closing a pending review, you can reopen it from the proposal card in the conversation. During this editor session, **Accept** also respects your paragraph choices. A reviewed chapter with no kept changes is skipped. Confirm your choices before reloading or leaving the editor.
5. After applying you can **Undo this round** or open the **change history**.

When prose is selected, a revision replaces only the selected text in the current chapter. You can also quote a unique passage to request a local edit and keep the surrounding text and formatting. Automatically suggested note changes start unchecked, with a quotation for each suggested field. If the quotation is already in the saved chapter, you can apply the note on its own. If the quotation appears only in the draft, keep the cited passage first or apply the prose and note together. You can request separate edits to personality, speech style, and long-term goals.

## 7. Settings

- **Model services** syncs the DSH model catalog, groups default-model options by route, and lets you check your DeepSeek balance. LM Studio, vLLM, and llama.cpp connect through a [custom DSH model route](ai-and-cost.md).
- **Prompt presets**: opens to custom presets. View or duplicate built-in templates and manage your own prompts for specific shortcuts and editor panels.
- **Persona**: assistant identity and limits.
- **AI & context**: context section toggles, context budget, max output, usage and cost (three unit prices, one-click official prices, daily and total stats), custom instructions.
- **Editor**: font, size, line height, letter spacing, paragraph spacing, margins, max line width, live preview.
- **Appearance**: theme (rice paper / night sail / follow system), autosave, typewriter mode, focus mode, autosave delay, daily word target.
- **Data**: database path, open folder, copy path, export everything, import TXT, danger zone (regenerate sample novel).
- **About**: version, repository, docs, issues, build time, license, stack, credits.

## 8. Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt + 1` | Collapse / expand outline |
| `Alt + J` | Focus the AI input |
| `Ctrl / ⌘ + K` | Quick jump (chapters / characters / settings / archives / tabs) |
| `Ctrl / ⌘ + F` | Find in chapter |
| `Ctrl / ⌘ + Shift + F` | Search book |
| `Enter` | Send AI message |
| `Shift + Enter` | Newline in the AI input |
| `Esc` | Close overlay / leave immersive mode |

## 9. Known limits

- Only DeepSeek official API and the DeepSeek service configured in Harness are supported; no third-party gateways.
- The offline demo model only produces template text and cannot really perform multi-step edits.
- One writing task can generate prose for up to 10 chapters, with up to 24 decision rounds and 60 tool calls. Long chapters may require multiple reads. Split the task if it exceeds the budget.
- Cost figures are estimates and may differ from the actual bill (cache hits, missing usage reports).
