"use client"

import * as React from "react"
import { AGENT_UPDATED } from "@/lib/ai/agent/client"
import type { AgentRun } from "@/lib/ai/agent/types"
import { chapterReviewSections, retainReviewChoices, reviewKey, type ReviewChoices } from "@/lib/editor/agent-review"

const Drafts = React.createContext<{
  choices: ReviewChoices
  setChoices: React.Dispatch<React.SetStateAction<ReviewChoices>>
}>({ choices: {}, setChoices: () => {} })

export const useReviewDrafts = () => React.useContext(Drafts)

// Keep paragraph decisions across closing the review or switching chapters within this book.
export function ReviewDrafts({ children }: { children: React.ReactNode }) {
  const [choices, setChoices] = React.useState<ReviewChoices>({})
  React.useEffect(() => {
    function updated(event: Event) {
      const run = (event as CustomEvent<AgentRun>).detail
      const sources = run.changes.filter(change => change.state === "pending").flatMap(change =>
        chapterReviewSections(change).map(section => ({ ...section, key: reviewKey(run.id, change.id) })))
      setChoices(previous => retainReviewChoices(previous, sources, run.id))
    }
    window.addEventListener(AGENT_UPDATED, updated)
    return () => window.removeEventListener(AGENT_UPDATED, updated)
  }, [])
  const value = React.useMemo(() => ({ choices, setChoices }), [choices])
  return <Drafts.Provider value={value}>{children}</Drafts.Provider>
}
