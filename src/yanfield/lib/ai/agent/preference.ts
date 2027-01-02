// Suggest only an explicit, standalone instruction from the author. Quoted prose,
// assistant output and one-off directions must never become inferred preferences.
export function preferenceSuggestion(input: string): string | undefined {
  const text = input.trim()
  if (text.length < 5 || text.length > 300 || /[\r\n?？“”「」"]/.test(text)) return
  if (/(?:这次|这回|本次|本章|这章|这一章|这一段|暂时|不要记|别记|仅限|只在|仅在|不用记|不必记|不要保存|别保存|\b(?:just|only|this time|this (?:scene|chapter|passage)|for now|do not remember|don't remember)\b)/i.test(text)) return
  const lasting = /^(?:(?:请)?(?:记住|以后|今后|往后|从现在起|始终|一直)|我(?:的写作偏好|偏好|更?喜欢|希望以后|习惯|不喜欢)|(?:please )?(?:remember|always|from now on|going forward|i (?:prefer|like|dislike)|my writing preference)\b)/i
  const craft = /写|文风|语气|句|段落|叙事|视角|旁白|对白|对话|用词|字数|节奏|描写|修辞|口头禅|标点|比喻|人称|语态|抒情|感叹号|破折号|叙述|行文|文笔|结尾|开头|\b(?:writ(?:e|ing)|style|prose|dialogue|narration|voice|sentences?|paragraphs?|pacing|pov|perspective|metaphors?|punctuation|tense|similes?|adverbs?|em dashes|tone)\b/i
  if (lasting.test(text) && craft.test(text) && !/[。！!.]\s*\S/.test(text)) return text
}
