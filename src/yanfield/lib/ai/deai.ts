export const deaiLevels = ["light", "standard", "deep"] as const
export type DeaiLevel = typeof deaiLevels[number]

export function deaiInstruction(level: DeaiLevel, locale?: "zh" | "en", endings: number[] = [], facts: string[] = []) {
  const review = endings.length ? endings.join(", ") : ""
  if (locale === "en") {
    return {
      light: "Light edit. Trim only obvious stock modifiers and filler. Keep the original syntax, cadence and every paragraph. Preserve complete sentences. If removing a conclusion would leave a dangling phrase, keep the sentence.",
      standard: "Standard edit. Cut canned reactions, redundant explanation and moralizing. Let existing details stand. Trim mechanical sequencing while keeping the actor, pace and order. Leave natural lines alone.",
      deep: "Deep edit. Rebuild stiff syntax and vary rhythm within each fragment. Cut redundant conclusions. Keep the point of view, voice and sequence of events.",
    }[level] + " Keep the original language, quotes verbatim with their speakers, numbers, negations, the actors and objects of each action, and deliberate repetitions. Never add gestures or explanations. Edit each fragment in place. For clean prose return {\"replacements\":[]}. Keep headings and scene breaks." +
      (review ? ` Check fragment IDs ${review} for redundant conclusions. If a whole fragment only explains the motive, feelings, or lesson behind the previous beat, use text="" for its ID. Do not leave a dangling image or a shortened moral. Keep any new facts.` : "") +
      (facts.length ? ` Keep these quantities in their fragments (${facts.join(", ")}). Extract the fact from commentary. Keep the original relationship between the quantity and what it measures. Do not turn elapsed time into a new action. Cut the narrator’s realization and abstract lesson. Do not switch subjects.` : "")
  }
  return {
    light: "轻度。只删明显的套话修饰和赘词，保留原有句式、节奏和每个段落。必须保留完整句意，点题句只删赘词，若删后只剩孤立短语则保留整句。",
    standard: "标准。删去套路反应、多余解释和点题，让原有细节自己说话。去掉机械串联动作的“先是、随后又”等赘词，保留动作主体、迟缓与先后。自然的句子不改。",
    deep: "深度。可在各片段内拆句、重组生硬句式、调整节奏，删去重复结论。保留叙述视角、人物声音和事件顺序。",
  }[level] + "沿用原文语言，逐字保留对白和数字，保留说话人、否定关系、动作双方与有意的重复。不得补写手势、神态、意象或解释。只在原编号内修改，不把内容移到别段。自然的原稿返回 {\"replacements\":[]}。保留小标题和分隔行。" +
    (review ? `重点核对编号 ${review} 的点题嫌疑。如果整段只解释前一个动作或对白的心理动机、情感或寓意，对该编号返回 text=""。不要留下孤立的意象或压缩版的道理。有新事实时保留事实。` : "") +
    (facts.length ? `以下各段的数量须原样留在该段（${facts.join("，")}）。把点题里的事实单独写出来。保留数量实际修饰的对象或事件，勿把时间跨度改写成人物做了某事。只留可确认的事实，涉及时间就交代事情相隔多久。别拆成断语、留下孤立数词，或继续用主旨词点题。` : "")
}
