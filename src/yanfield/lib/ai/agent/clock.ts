const digits = "零一二三四五六七八九"
function chineseNumber(n: number): string {
  if (n < 10) return digits[n]
  return (n < 20 ? "" : digits[Math.floor(n / 10)]) + "十" + (n % 10 ? digits[n % 10] : "")
}

// Only parse the clock literals passed by the caller. No manuscript or event inference.
const numbers = Array.from({ length: 60 }, (_, i) => chineseNumber(i))
function numberOf(text: string) {
  if (/^\d{1,2}$/.test(text)) return Number(text)
  return numbers.indexOf(text.replace(/^零(?=.)/, "").replace("两", "二"))
}

export function shiftTime(original: string, minutes: number) {
  const parsed = /^(上午|下午|早上|晚上)?(.{1,3}?)(?:[:：]([0-5]\d)|点(半|整|差一刻|一刻|三刻|.{1,3}?)?分?)$/.exec(original)
  if (!parsed) return { original, error: "Use HH:mm" }
  const [, period, h, digital, spoken] = parsed
  let hour = numberOf(h)
  const minute = digital ? Number(digital) : !spoken || spoken === "整" ? 0
    : spoken === "半" ? 30 : spoken === "差一刻" ? -15 : spoken === "一刻" ? 15
    : spoken === "三刻" ? 45 : numberOf(spoken)
  if (hour < 0 || hour > (period ? 12 : 23) || minute === -1 || minute > 59) return { original, error: "Use HH:mm" }
  if (period) hour = hour % 12 + (period === "下午" || (period === "晚上" && hour !== 12) ? 12 : 0)
  const total = hour * 60 + minute + minutes
  const time = ((total % 1440) + 1440) % 1440
  const hh = Math.floor(time / 60), mm = time % 60
  const time24 = String(hh).padStart(2, "0") + ":" + String(mm).padStart(2, "0")
  const part = !mm ? "整" : mm === 30 ? "半" : (mm < 10 ? "零" : "") + chineseNumber(mm) + "分"
  const chinese = chineseNumber(!period && (hour === 0 || hour > 12) ? hh : hh % 12 || 12) + "点" + part
  const replacement = digital ? time24 : (period ? hh < 12 ? "上午" : "下午" : "") + chinese
  // An unqualified twelve-hour expression cannot establish a date or meridiem.
  return digital || period || hour > 12 || hour === 0
    ? { original, replacement, time24, dayOffset: Math.floor(total / 1440) }
    : { original, replacement }
}
