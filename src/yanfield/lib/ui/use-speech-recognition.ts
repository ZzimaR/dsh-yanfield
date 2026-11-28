"use client";

import * as React from "react";
import { t } from "@/lib/i18n/core";

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor }).SpeechRecognition
    ?? (window as unknown as { webkitSpeechRecognition?: SpeechRecognitionCtor }).webkitSpeechRecognition
    ?? null;
}

export function useSpeechRecognition(lang: string) {
  const [supported] = React.useState(() => Boolean(recognitionCtor()))
  const [listening, setListening] = React.useState(false)
  const [transcript, setTranscript] = React.useState("")
  const [error, setError] = React.useState("")
  const recognition = React.useRef<SpeechRecognitionLike | null>(null)

  const stop = React.useCallback(() => {
    recognition.current?.stop()
    setListening(false)
  }, [])

  const start = React.useCallback(() => {
    const Ctor = recognitionCtor()
    if (!Ctor) { setError(t("当前浏览器不支持口述识别")); return }
    recognition.current?.abort()
    const next = new Ctor()
    next.lang = lang
    next.continuous = false
    next.interimResults = true
    next.onresult = (event) => {
      let text = ""
      for (let index = event.resultIndex; index < event.results.length; index++) {
        text += event.results[index][0]?.transcript ?? ""
      }
      setTranscript(text)
    }
    next.onerror = (event) => {
      setError(event.error === "not-allowed" ? t("口述权限未开启") : t("口述识别失败，请重试"))
      setListening(false)
    }
    next.onend = () => setListening(false)
    recognition.current = next
    setError("")
    setTranscript("")
    try { next.start(); setListening(true) } catch { setError(t("无法启动口述识别")); setListening(false) }
  }, [lang])

  React.useEffect(() => () => recognition.current?.abort(), [])
  const reset = React.useCallback(() => setTranscript(""), [])
  return { supported, listening, transcript, error, start, stop, reset }
}
