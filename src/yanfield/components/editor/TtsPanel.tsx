"use client";

import * as React from "react";
import { Pause, Play, Square, Volume2 } from "lucide-react";
import { Badge, Button, Card, Select, Slider, Spinner, useToast } from "@/components/ui/kit";
import { apiGet, useApi } from "@/lib/client/api";
import { stripHtml } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import type { Character } from "@/lib/types";

function splitSentences(text: string): string[] {
  return text.replace(/\r/g, "").split(/(?<=[。！？!?；;])\s*|\n+/).map((item) => item.trim()).filter(Boolean)
}

export function TtsPanel({ open, onClose, novelId, chapterTitle, content }: {
  open: boolean;
  onClose: () => void;
  novelId: string;
  chapterTitle: string;
  content: string;
}) {
  const tr = useT();
  const { toast } = useToast();
  const charactersApi = useApi<{ items: Character[] }>(`/api/characters?novelId=${encodeURIComponent(novelId)}`);
  const characters = charactersApi.data?.items ?? [];
  const sentences = React.useMemo(() => splitSentences(stripHtml(content)), [content])
  const [index, setIndex] = React.useState(-1)
  const [playing, setPlaying] = React.useState(false)
  const [rate, setRate] = React.useState(1)
  const [multiVoice, setMultiVoice] = React.useState(true)
  const [voices, setVoices] = React.useState<SpeechSynthesisVoice[]>([])
  const [voiceURI, setVoiceURI] = React.useState("")
  const session = React.useRef(0)
  const supported = typeof window !== "undefined" && "speechSynthesis" in window

  React.useEffect(() => {
    if (!supported) return
    const load = () => {
      const list = window.speechSynthesis.getVoices()
      setVoices(list)
      setVoiceURI((current) => current || list.find((voice) => voice.lang.startsWith("zh"))?.voiceURI || list[0]?.voiceURI || "")
    }
    load()
    window.speechSynthesis.addEventListener("voiceschanged", load)
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load)
  }, [supported])

  const stop = React.useCallback(() => {
    session.current += 1
    if (supported) window.speechSynthesis.cancel()
    setPlaying(false)
    setIndex(-1)
  }, [supported])

  React.useEffect(() => stop, [stop])
  React.useEffect(() => { stop() }, [content, stop])

  const speakAt = (next: number) => {
    if (!supported || !sentences[next]) { setPlaying(false); return }
    const token = ++session.current
    const sentence = sentences[next]
    const utterance = new SpeechSynthesisUtterance(sentence)
    const detected = multiVoice ? characters.find((character) => sentence.includes(character.name)) : undefined
    const preferred = detected ? voices[(characters.indexOf(detected) + 1) % Math.max(1, voices.length)] : voices.find((voice) => voice.voiceURI === voiceURI)
    if (preferred) utterance.voice = preferred
    utterance.lang = preferred?.lang || "zh-CN"
    utterance.rate = rate
    utterance.onend = () => {
      if (token !== session.current) return
      if (next + 1 < sentences.length) speakAt(next + 1)
      else { setPlaying(false); setIndex(-1) }
    }
    utterance.onerror = () => {
      if (token !== session.current) return
      setPlaying(false); toast({ title: tr("朗读失败"), tone: "error" })
    }
    setIndex(next)
    window.speechSynthesis.speak(utterance)
  }

  const play = () => {
    if (!supported) { toast({ title: tr("当前环境不支持语音朗读"), tone: "error" }); return }
    if (playing) { window.speechSynthesis.pause(); setPlaying(false); return }
    if (window.speechSynthesis.paused) { window.speechSynthesis.resume(); setPlaying(true); return }
    setPlaying(true)
    speakAt(index >= 0 ? index : 0)
  }

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink"><Volume2 className="size-3.5 text-ink-3" aria-hidden />{tr("听稿校对")} · {chapterTitle}</h3>
        <Badge tone={supported ? "jade" : "gold"}>{supported ? tr("系统语音可用") : tr("语音不可用")}</Badge>
      </div>
      {!supported ? <p className="mt-2 text-[11px] text-ink-3">{tr("当前浏览器没有可用的 speechSynthesis，可直接阅读正文。")}</p> : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Select label={tr("默认音色")} value={voiceURI} onChange={(event) => setVoiceURI(event.target.value)} options={voices.map((voice) => ({ value: voice.voiceURI, label: `${voice.name} · ${voice.lang}` }))} />
            <div className="w-40"><Slider label={tr("语速")} min={0.6} max={1.6} step={0.1} value={rate} onChange={setRate} hint={`${rate.toFixed(1)}×`} /></div>
            <label className="flex items-center gap-2 text-[11.5px] text-ink-2"><input type="checkbox" className="accent-accent" checked={multiVoice} onChange={(event) => setMultiVoice(event.target.checked)} />{tr("按人物分配音色")}</label>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" icon={playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />} onClick={play}>{playing ? tr("暂停") : tr("朗读")}</Button>
            <Button variant="ghost" size="sm" icon={<Square className="size-3.5" />} onClick={stop}>{tr("停止")}</Button>
            {playing ? <Spinner size="sm" /> : null}
          </div>
          <div className="max-h-80 space-y-1 overflow-y-auto scroll-thin rounded-md border border-line bg-surface-2/30 p-2">
            {sentences.map((sentence, sentenceIndex) => (
              <button key={`${sentenceIndex}:${sentence.slice(0, 12)}`} type="button" onClick={() => { stop(); setIndex(sentenceIndex); speakAt(sentenceIndex) }} className={`block w-full rounded-md px-2 py-1.5 text-left text-[11.5px] leading-6 ${index === sentenceIndex ? "bg-accent/10 text-accent" : "text-ink-2 hover:bg-surface-2"}`}>
                {sentence}
              </button>
            ))}
          </div>
          <p className="text-[10.5px] text-ink-3">{tr("单击句子从该处朗读。音色由系统提供，人物分配只是轮换建议。")}</p>
        </div>
      )}
    </Card>
  )
}
