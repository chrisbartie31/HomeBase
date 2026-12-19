import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import { readSaved, saver } from '../../api/saved'

export type Suggestion = { name: string; quantity: string | null }

const SHOWN = 4

/** Names added before, most used first. The saved copy is there before the server answers. */
export function useSuggestions() {
  const [known, setKnown] = useState(() => readSaved<Suggestion[]>('suggestions') ?? [])
  const newest = useRef(0)

  const load = useCallback(() => {
    const request = ++newest.current
    const keep = saver('suggestions')
    api<Suggestion[]>('/api/shopping/suggestions').then(
      (result) => {
        if (request !== newest.current) return
        keep(result)
        setKnown(result)
      },
      // Suggestions are a shortcut: keep the ones we have and say nothing.
      () => {},
    )
  }, [])

  useEffect(load, [load])
  return [known, load] as const
}

/** Those where a word starts with what was typed, leaving out what is already on the list. */
export function matching(known: Suggestion[], typed: string, onList: { name: string }[]) {
  const wanted = typed.trim().toLowerCase()
  if (!wanted) return []
  const listed = new Set(onList.map((item) => item.name.toLowerCase()))
  const found = known.filter((s) => {
    const name = s.name.toLowerCase()
    return !listed.has(name) && ` ${name}`.includes(` ${wanted}`)
  })
  // "mi" should offer Milk before Oat milk. Sorting keeps the most used first otherwise.
  const starts = (s: Suggestion) => Number(s.name.toLowerCase().startsWith(wanted))
  return found.sort((a, b) => starts(b) - starts(a)).slice(0, SHOWN)
}
