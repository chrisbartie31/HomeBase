import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'
import { useLive } from '../../api/live'
import { readSaved, saver } from '../../api/saved'
import { SkeletonList } from '../../components/Skeleton'
import { removeWithUndo, useRemovals } from '../../components/undo'
import { matching, useSuggestions } from './suggestions'

export type Item = { id: string; name: string; quantity: string | null; addedBy: string; checked: boolean }

export function ShoppingScreen() {
  const [items, setItems] = useState(() => readSaved<Item[]>('shopping'))
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  const newest = useRef(0)
  const { hidden } = useRemovals()
  const [known, loadSuggestions] = useSuggestions()

  const load = useCallback(() => {
    // Replies can arrive out of order; only the latest request may update the list.
    const request = ++newest.current
    const keep = saver('shopping')
    api<Item[]>('/api/shopping').then(
      (result) => {
        if (request !== newest.current) return
        keep(result)
        setItems(result)
        setError('')
      },
      (e) => setError(message(e)),
    )
  }, [])

  useEffect(load, [load])
  useLive('shoppingChanged', () => {
    load()
    loadSuggestions()
  })

  async function change(path: string, method: string, body?: unknown) {
    try {
      await api(path, method, body)
      setError('')
      return true
    } catch (e) {
      setError(message(e))
      return false
    } finally {
      load()
    }
  }

  async function add(newName: string, newQuantity: string) {
    if (!newName.trim()) return
    const [typedName, typedQuantity] = [name, quantity]
    // Show it in the list and clear the form straight away; put both back if saving fails.
    const temporary: Item = { id: `tmp-${Date.now()}`, name: newName.trim(), quantity: newQuantity.trim() || null, addedBy: 'you', checked: false }
    setItems((current) => [...(current ?? []), temporary])
    setName('')
    setQuantity('')
    if (await change('/api/shopping', 'POST', { name: newName, quantity: newQuantity })) {
      loadSuggestions()
    } else {
      setName(typedName)
      setQuantity(typedQuantity)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void add(name, quantity)
  }

  function toggle(item: Item) {
    // Tick straight away; the reload afterwards corrects it if saving failed.
    setItems((current) => current?.map((i) => (i.id === item.id ? { ...i, checked: !item.checked } : i)))
    void change(`/api/shopping/${item.id}`, 'PATCH', { checked: !item.checked })
  }

  const visible = items?.filter((i) => !hidden.has(i.id))
  const toBuy = visible?.filter((i) => !i.checked) ?? []
  const inTrolley = visible?.filter((i) => i.checked) ?? []
  const suggestions = matching(known, name, visible ?? [])

  const list = (entries: Item[]) => (
    <ul className="card">
      {entries.map((item) => (
        <li key={item.id} className={item.checked ? 'row done' : 'row'}>
          <label className="tick grow">
            <input type="checkbox" checked={item.checked} disabled={item.id.startsWith('tmp-')} onChange={() => toggle(item)} />
            <span>
              <span className="name">{item.name}</span>
              <small>{[item.quantity, `added by ${item.addedBy}`].filter(Boolean).join(', ')}</small>
            </span>
          </label>
          <button
            className="remove"
            aria-label={`Remove ${item.name}`}
            onClick={() => removeWithUndo(item.id, item.name, () => change(`/api/shopping/${item.id}`, 'DELETE'))}
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  )

  return (
    <main>
      <h1>Shopping</h1>
      <form className="add" onSubmit={submit}>
        <input aria-label="Item" placeholder="Add an item" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Quantity" placeholder="Qty" className="qty" value={quantity} maxLength={50} onChange={(e) => setQuantity(e.target.value)} />
        <button className="button" aria-label="Add">
          +
        </button>
      </form>
      {suggestions.length > 0 && (
        <ul className="card suggestions" aria-label="Suggestions">
          {suggestions.map((s) => (
            <li key={s.name}>
              <button
                type="button"
                // Keeps the keyboard open for the next item.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void add(s.name, quantity.trim() || s.quantity || '')}
              >
                <span className="grow">{s.name}</span>
                <small>{quantity.trim() || s.quantity}</small>
                <span aria-hidden="true">+</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert">{error}</p>}
      {!items && <SkeletonList />}
      {visible?.length === 0 && <p className="muted">Nothing to buy. Add the first item above.</p>}
      {toBuy.length > 0 && (
        <>
          <h2>To buy ({toBuy.length})</h2>
          {list(toBuy)}
        </>
      )}
      {inTrolley.length > 0 && (
        <>
          <h2>In the trolley ({inTrolley.length})</h2>
          {list(inTrolley)}
        </>
      )}
    </main>
  )
}
