"use client";

import * as React from "react";
import { t } from "@/lib/i18n/core";

export type AmbientSound = "off" | "rain" | "sea" | "room";

export function useAmbientSprint(onFinish?: () => void) {
  const [sound, setSound] = React.useState<AmbientSound>("off")
  const [timerSec, setTimerSec] = React.useState(25 * 60)
  const [running, setRunning] = React.useState(false)
  const [startWords, setStartWords] = React.useState(0)
  const [targetDelta, setTargetDelta] = React.useState(500)
  const [error, setError] = React.useState("")
  const audio = React.useRef<{ ctx: AudioContext; source: AudioBufferSourceNode; gain: GainNode } | null>(null)
  const deadline = React.useRef(0)
  const finishRef = React.useRef(onFinish)
  finishRef.current = onFinish

  const stopSound = React.useCallback(() => {
    const current = audio.current
    if (current) {
      try { current.source.stop() } catch { /* already stopped */ }
      current.source.disconnect()
      current.gain.disconnect()
      void current.ctx.close()
      audio.current = null
    }
    setSound("off")
  }, [])

  const startSound = React.useCallback((next: AmbientSound) => {
    stopSound()
    if (next === "off") return
    try {
      const ctx = new AudioContext()
      const buffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      let last = 0
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1
        last = (last + 0.02 * white) / 1.02
        data[i] = next === "room" ? last * 3.5 : white
      }
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const filter = ctx.createBiquadFilter()
      filter.type = next === "rain" ? "highpass" : "lowpass"
      filter.frequency.value = next === "rain" ? 900 : next === "sea" ? 520 : 240
      const gain = ctx.createGain()
      gain.gain.value = next === "room" ? 0.06 : next === "sea" ? 0.11 : 0.075
      source.connect(filter).connect(gain).connect(ctx.destination)
      source.start()
      audio.current = { ctx, source, gain }
      setSound(next)
      setError("")
    } catch {
      setError(t("无法启动氛围音，请检查系统音频设备"))
    }
  }, [stopSound])

  const stopSprint = React.useCallback(() => {
    deadline.current = 0
    setRunning(false)
  }, [])

  const startSprint = React.useCallback((minutes: number, delta: number, words: number) => {
    const seconds = Math.max(1, Math.round(minutes * 60))
    deadline.current = Date.now() + seconds * 1000
    setTimerSec(seconds)
    setTargetDelta(Math.max(1, Math.round(delta)))
    setStartWords(words)
    setRunning(true)
  }, [])

  React.useEffect(() => {
    if (!running) return
    const tick = () => {
      const left = Math.max(0, Math.ceil((deadline.current - Date.now()) / 1000))
      setTimerSec(left)
      if (left === 0) {
        setRunning(false)
        deadline.current = 0
        finishRef.current?.()
      }
    }
    tick()
    const timer = window.setInterval(tick, 250)
    document.addEventListener("visibilitychange", tick)
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick) }
  }, [running])

  React.useEffect(() => () => {
    const current = audio.current
    if (current) { try { current.source.stop() } catch { /* ignore */ }; void current.ctx.close() }
  }, [])

  return { sound, timerSec, running, startWords, targetDelta, error, startSound, stopSound, startSprint, stopSprint }
}
