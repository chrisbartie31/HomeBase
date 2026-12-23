import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api, message } from '../../api/client'
import { useLive } from '../../api/live'
import { addWaiting, removeWaiting, rowKey, useSent, useWaiting, wasRemoved, type Owner, type Sent } from '../../api/outbox'
import { readSaved, saver } from '../../api/saved'
import { Card, MotionList } from '../../components/MotionList'
import { Pop } from '../../components/Pop'
import { SkeletonList } from '../../components/Skeleton'
import { CloseIcon, PencilIcon, PlusIcon } from '../../components/Icons'
import { removeWithUndo, useRemovals } from '../../components/undo'
import { useDockHeight } from '../../components/viewport'
import { matching, useSuggestions } from './suggestions'

export type Item = { id: string; name: string; quantity: string | null; addedBy: string; checked: boolean }

// Long enough for the free server to wake up.
const CLEAR_TIMEOUT_MS = 60_000

/** A row on screen. `waiting` means only this phone has it so far. */
type Row = Item & { waiting?: boolean; problem?: string }

export function ShoppingScreen({ userId, householdId }: Owner) {
  const [items, setItems] = useState(() => readSaved<Item[]>('shopping'))
  // False while only the phone's saved copy is showing.
  const [answered, setAnswered] = useState(false)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  // The item being edited, as it was when the form opened and as typed since.
  const [edit, setEdit] = useState<{ was: Item; name: string; quantity: string } | null>(null)
  const newest = useRef(0)
  // Ticks the server has not answered yet.
  const ticking = useRef(new Map<Promise<unknown>, Pick<Item, 'id' | 'checked'>>())
  const dock = useDockHeight()
  const { hidden } = useRemovals()
  const [known, loadSuggestions] = useSuggestions()
  const waiting = useWaiting({ userId, householdId })

  const load = useCallback(() => {
    // Replies can arrive out of order; only the latest request may update the list.
    const request = ++newest.current
    const keep = saver('shopping')
    api<Item[]>('/api/shopping').then(
      (result) => {
        if (request !== newest.current) return
        keep(result)
        // A reply from before a tick got there would send the row back and forth.
        const ticks = new Map([...ticking.current.values()].map((t) => [t.id, t.checked]))
        setItems(result.map((i) => ({ ...i, checked: ticks.get(i.id) ?? i.checked })))
        setAnswered(true)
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
  useSent(
    useCallback(
      (item: Sent | undefined) => {
        // Swap the waiting row for the real one at once, then check with the server.
        if (item) setItems((current) => [...(current ?? []).filter((i) => i.id !== item.id), item])
        load()
        loadSuggestions()
      },
      [load, loadSuggestions],
    ),
  )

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

  function add(newName: string, newQuantity: string) {
    if (!newName.trim()) return
    // It is kept on the phone until the server has it, so the form can clear straight away.
    addWaiting({ userId, householdId }, newName, newQuantity)
    setName('')
    setQuantity('')
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    add(name, quantity)
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault()
    if (!edit || !edit.name.trim()) return
    const { was } = edit
    const name = edit.name.trim()
    const quantity = edit.quantity.trim()
    // Send only what was changed, so someone else's edit to the other field is kept.
    const changes = {
      ...(name !== was.name && { name }),
      ...(quantity !== (was.quantity ?? '') && { quantity }),
    }
    setEdit(null)
    if (Object.keys(changes).length === 0) return
    setItems((current) => current?.map((i) => (i.id === was.id ? { ...i, name, quantity: quantity || null } : i)))
    if (await change(`/api/shopping/${was.id}`, 'PATCH', changes)) loadSuggestions()
    else setEdit(edit)
  }

  function toggle(item: Item) {
    // Tick straight away; the reload afterwards corrects it if saving failed.
    setItems((current) => current?.map((i) => (i.id === item.id ? { ...i, checked: !item.checked } : i)))
    const saving = change(`/api/shopping/${item.id}`, 'PATCH', { checked: !item.checked })
    ticking.current.set(saving, { id: item.id, checked: !item.checked })
    void saving.finally(() => ticking.current.delete(saving))
  }

  async function removeTicked(ids: string[]) {
    // The server keeps anything not ticked, so a slow tick must get there first.
    await Promise.allSettled(ticking.current.keys())
    try {
      const reply = await api<{ kept: string[] } | undefined>(
        '/api/shopping/clear-trolley',
        'POST',
        { ids },
        AbortSignal.timeout(CLEAR_TIMEOUT_MS),
      )
      // Anything else is not our server talking, such as a Wi-Fi sign-in page.
      if (!Array.isArray(reply?.kept)) throw new Error('Not HomeBase')
      // Someone else may have unticked one meanwhile. That one shows again.
      const gone = new Set(ids.filter((id) => !reply.kept.includes(id)))
      setItems((current) => current?.filter((i) => !gone.has(i.id)))
    } finally {
      load()
    }
  }

  function clearTrolley(ticked: Row[]) {
    const ids = ticked.map((i) => i.id)
    removeWithUndo(
      ids,
      ids.length === 1 ? '1 item' : `${ids.length} items`,
      () => removeTicked(ids),
      'Could not clear the trolley, so the items are back. Try again.',
    )
  }

  const rows: Row[] = [
    ...(items ?? []),
    ...waiting.map((w) => ({ id: w.clientId, name: w.name, quantity: w.quantity, addedBy: 'you', checked: false, waiting: true, problem: w.problem })),
  ]
  const visible = rows.filter((i) => !hidden.has(i.id) && !wasRemoved(i.id, hidden))
  const toBuy = visible.filter((i) => !i.checked)
  const inTrolley = visible.filter((i) => i.checked)
  const suggestions = matching(known, name, visible)

  const moves = items || visible.length > 0
    ? visible.map((i) => `${rowKey(i.id)}${i.checked ? ' ticked' : ''}`).join()
    : 'loading'

  const list = (name: string, entries: Row[]) => (
    <Card name={name}>
      {entries.map((item) => edit?.was.id === item.id ? (
        <li key={rowKey(item.id)} data-motion={rowKey(item.id)} className="row">
          <form className="edit grow" onSubmit={saveEdit} aria-label={`Edit ${item.name}`}>
            <label>
              Name
              <input value={edit.name} maxLength={100} required autoFocus onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </label>
            <label>
              Quantity
              <input value={edit.quantity} maxLength={50} onChange={(e) => setEdit({ ...edit, quantity: e.target.value })} />
            </label>
            <div className="pair">
              <button className="button">Save</button>
              <button type="button" className="button ghost" onClick={() => setEdit(null)}>
                Cancel
              </button>
            </div>
          </form>
        </li>
      ) : (
        <li key={rowKey(item.id)} data-motion={rowKey(item.id)} className={item.checked ? 'row done' : 'row'}>
          <label className="tick grow">
            <input type="checkbox" checked={item.checked} disabled={item.waiting} onChange={() => toggle(item)} />
            <span>
              <span className="name">{item.name}</span>
              {item.problem ? (
                <small className="refused">Not added. {item.problem}</small>
              ) : item.waiting ? (
                <small>
                  {item.quantity && `${item.quantity}, `}
                  <span className="waiting">waiting to send</span>
                </small>
              ) : (
                <small>{[item.quantity, `added by ${item.addedBy}`].filter(Boolean).join(', ')}</small>
              )}
            </span>
          </label>
          <button
            className="edit-button"
            aria-label={`Edit ${item.name}`}
            disabled={item.waiting}
            onClick={() => setEdit({ was: item, name: item.name, quantity: item.quantity ?? '' })}
          >
            <PencilIcon />
          </button>
          <button
            className="remove"
            aria-label={`Remove ${item.name}`}
            onClick={() =>
              removeWithUndo(item.id, item.name, () =>
                item.waiting ? removeWaiting(item.id) : change(`/api/shopping/${item.id}`, 'DELETE'),
              )
            }
          >
            <CloseIcon />
          </button>
        </li>
      ))}
    </Card>
  )

  return (
    <main>
      <h1>Shopping</h1>
      {error && <p role="alert">{error}</p>}
      <MotionList of={moves} stage={moves === 'loading' ? 0 : answered ? 2 : 1}>
        {moves === 'loading' && <SkeletonList heading />}
        {items && visible.length === 0 && (
          <p className="muted" data-motion="empty">
            Nothing to buy. Add the first item below.
          </p>
        )}
        {toBuy.length > 0 && (
          <>
            <h2 data-motion="to-buy">To buy ({toBuy.length})</h2>
            {list('to-buy', toBuy)}
          </>
        )}
        {inTrolley.length > 0 && (
          <>
            <div className="heading" data-motion="in-trolley">
              <h2>In the trolley ({inTrolley.length})</h2>
              {/* Not while an item is being edited, so half-typed changes are not lost. */}
              <button disabled={edit !== null} onClick={() => clearTrolley(inTrolley)}>
                Clear trolley
              </button>
            </div>
            {list('in-trolley', inTrolley)}
          </>
        )}
      </MotionList>
      {/* Out of the way while an item is being edited, so it can't cover those fields. */}
      <div className="dock" ref={dock} hidden={edit !== null}>
        <Pop>
          {suggestions.length > 0 && (
            <ul className="card suggestions" aria-label="Suggestions">
              {suggestions.map((s) => (
                <li key={s.name}>
                  <button
                    type="button"
                    // Keeps the keyboard open for the next item.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => add(s.name, quantity.trim() || s.quantity || '')}
                  >
                    <span className="grow">{s.name}</span>
                    <small>{quantity.trim() || s.quantity}</small>
                    <PlusIcon />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Pop>
        <form className="add" onSubmit={submit}>
          <input aria-label="Item" placeholder="Add an item" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <input aria-label="Quantity" placeholder="Qty" className="qty" value={quantity} maxLength={50} onChange={(e) => setQuantity(e.target.value)} />
          {/* Not taking focus keeps the keyboard, and so the bar, where it is. */}
          <button className="button" aria-label="Add" onMouseDown={(e) => e.preventDefault()}>
            <PlusIcon />
          </button>
        </form>
      </div>
    </main>
  )
}
