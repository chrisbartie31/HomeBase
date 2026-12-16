import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'
import { useLive } from '../../api/live'

export type Item = { id: string; name: string; quantity: string | null; addedBy: string; checked: boolean }

export function ShoppingScreen() {
  const [items, setItems] = useState<Item[]>()
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  const newest = useRef(0)

  const load = useCallback(() => {
    // Replies can arrive out of order; only the latest request may update the list.
    const request = ++newest.current
    api<Item[]>('/api/shopping').then(
      (result) => {
        if (request !== newest.current) return
        setItems(result)
        setError('')
      },
      (e) => setError(message(e)),
    )
  }, [])

  useEffect(load, [load])
  useLive('shoppingChanged', load)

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

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    if (await change('/api/shopping', 'POST', { name, quantity })) {
      setName('')
      setQuantity('')
    }
  }

  function toggle(item: Item) {
    // Tick straight away; the reload afterwards corrects it if saving failed.
    setItems((current) => current?.map((i) => (i.id === item.id ? { ...i, checked: !item.checked } : i)))
    void change(`/api/shopping/${item.id}`, 'PATCH', { checked: !item.checked })
  }

  const toBuy = items?.filter((i) => !i.checked) ?? []
  const inTrolley = items?.filter((i) => i.checked) ?? []

  const list = (entries: Item[]) => (
    <ul className="card">
      {entries.map((item) => (
        <li key={item.id} className={item.checked ? 'row done' : 'row'}>
          <label className="tick grow">
            <input type="checkbox" checked={item.checked} onChange={() => toggle(item)} />
            <span>
              <span className="name">{item.name}</span>
              <small>{[item.quantity, `added by ${item.addedBy}`].filter(Boolean).join(', ')}</small>
            </span>
          </label>
          <button
            className="remove"
            aria-label={`Remove ${item.name}`}
            onClick={() => change(`/api/shopping/${item.id}`, 'DELETE')}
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
      <form className="add" onSubmit={add}>
        <input aria-label="Item" placeholder="Add an item" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Quantity" placeholder="Qty" className="qty" value={quantity} maxLength={50} onChange={(e) => setQuantity(e.target.value)} />
        <button className="button" aria-label="Add">
          +
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {items?.length === 0 && <p className="muted">Nothing to buy. Add the first item above.</p>}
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
