import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { useHold } from '../../api/busy'
import { api, ApiError, isOffline, message, unreachable } from '../../api/client'
import { changer, loadList, useList, type Item, type ListName } from '../../api/lists'
import { useLive } from '../../api/live'
import {
  addWaiting,
  hasTick,
  removeWaiting,
  rowKey,
  send,
  serverId,
  setTick,
  useSent,
  useTicks,
  useWaiting,
  wasRemoved,
  type Owner,
} from '../../api/outbox'
import { readSaved } from '../../api/saved'
import { Card, MotionList } from '../../components/MotionList'
import { Pop } from '../../components/Pop'
import { SkeletonList } from '../../components/Skeleton'
import { CloseIcon, PencilIcon, PlusIcon } from '../../components/Icons'
import { removeWithUndo, showFailure, useRemovals } from '../../components/undo'
import { useDockHeight } from '../../components/viewport'
import { matching, type Suggestion } from './suggestions'

/** A row on screen. `waiting` means only this phone has it so far. `unsent` includes a tick only this phone has. */
type Row = Item & { waiting?: boolean; unsent?: boolean; problem?: string }

/** Ticking works offline. For the rest, say so at once instead of seeming to work. */
function stoppedOffline(what: string) {
  if (!isOffline()) return false
  showFailure(`${what} needs a connection. You can still tick and add items.`)
  return true
}

/** The words and address that set one shared list apart from another. */
export type ListKind = {
  list: ListName
  title: string
  empty: string
  toGet: string
  /** The heading over ticked items. */
  got: string
  clear: string
  clearPath: string
  clearFailed: string
  /** Comes before the name of whoever added it. */
  by: string
  /** Shown in the empty note field. Without it, the list has no notes. */
  noteHint?: string
  /** Drawn under each item the server has. */
  extra?: (item: Item) => ReactNode
}

type Props = Owner & {
  kind: ListKind
  /** Names to offer while typing. */
  known?: Suggestion[]
  /** Called when the list, and so perhaps what is known, has changed. */
  onChanged?: () => void
}

const nothing = () => {}

export function ListScreen({ userId, householdId, kind, known = [], onChanged = nothing }: Props) {
  const { list: listName, noteHint } = kind
  const url = `/api/${listName}`
  const { items, answered } = useList(listName)
  const [error, setError] = useState('')
  const [name, setName] = useState('')
  const [quantity, setQuantity] = useState('')
  const [note, setNote] = useState('')
  // The item being edited, as it was when the form opened and as typed since.
  const [edit, setEdit] = useState<{ was: Item; name: string; quantity: string; note: string } | null>(null)
  // An edit on its way to the server.
  const [saving, setSaving] = useState<Pick<Item, 'id' | 'name' | 'quantity' | 'note'> | null>(null)
  // Someone is in the add bar, so the keyboard is up.
  const [adding, setAdding] = useState(false)
  useHold(adding || edit !== null || Boolean(name || quantity || note))
  const dock = useDockHeight()
  const { hidden } = useRemovals()
  const owner = { userId, householdId }
  const waiting = useWaiting(owner, listName)
  const ticks = useTicks(owner, listName)

  const load = useCallback(() => {
    loadList(listName).then(
      () => setError(''),
      (e) => {
        // With a saved copy on screen there is nothing to worry anyone about.
        if (!unreachable(e)) setError(message(e))
        else if (!readSaved(listName)) setError('This list is not on this phone yet. It will show once you have a connection.')
      },
    )
  }, [listName])

  useEffect(load, [load])
  useLive(`${listName}Changed`, () => {
    load()
    onChanged()
  })
  useSent(listName, onChanged)

  function add(newName: string, newQuantity: string) {
    if (!newName.trim()) return
    // It is kept on the phone until the server has it, so the form can clear straight away.
    addWaiting(owner, listName, newName, newQuantity, note)
    setName('')
    setQuantity('')
    setNote('')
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
    const note = edit.note.trim()
    // Send only what was changed, so someone else's edit to another field is kept.
    const changes = {
      ...(name !== was.name && { name }),
      ...(quantity !== (was.quantity ?? '') && { quantity }),
      ...(note !== (was.note ?? '') && { note }),
    }
    setEdit(null)
    if (Object.keys(changes).length === 0) return
    const after = { name, quantity: quantity || null, note: note || null }
    const changeSaved = changer(listName)
    setSaving({ id: was.id, ...after })
    setError('')
    try {
      await api(`${url}/${was.id}`, 'PATCH', changes)
      changeSaved((items) => items.map((i) => (i.id === was.id ? { ...i, ...after } : i)))
      onChanged()
    } catch (e) {
      setError(unreachable(e) ? 'Not saved. Editing needs a connection. Try again when you have one.' : message(e))
      setEdit(edit)
    } finally {
      setSaving(null)
    }
  }

  async function removeSent(id: string) {
    const changeSaved = changer(listName)
    try {
      await api(`${url}/${id}`, 'DELETE')
    } catch (e) {
      // Someone else may have removed it first.
      if (!(e instanceof ApiError && e.status === 404 && e.explained)) throw e
    }
    changeSaved((items) => items.filter((i) => i.id !== id))
  }

  function remove(item: Row) {
    // An item only this phone has needs no connection.
    if (!item.waiting && stoppedOffline('Removing')) return
    removeWithUndo(
      item.id,
      item.name,
      () => (item.waiting ? removeWaiting(listName, item.id) : removeSent(item.id)),
      `Could not remove ${item.name}, so it is back. Check your connection and try again.`,
    )
  }

  async function removeTicked(shown: string[]) {
    // The server keeps anything not ticked, so ticks must get there first.
    await send(owner)
    // An item that was still waiting has its real id only now.
    const ids = shown.map(serverId)
    if (hasTick(owner, listName, [...shown, ...ids])) throw new Error('Not sent')
    const changeSaved = changer(listName)
    const reply = await api<{ kept: string[] } | undefined>(`${url}/${kind.clearPath}`, 'POST', { ids })
    if (!Array.isArray(reply?.kept)) throw new Error('Not HomeBase')
    // Someone else may have unticked one meanwhile. That one shows again.
    const { kept } = reply
    changeSaved((items) =>
      items
        .filter((i) => !ids.includes(i.id) || kept.includes(i.id))
        .map((i) => (kept.includes(i.id) ? { ...i, checked: false } : i)),
    )
    load()
  }

  function clearTicked(ticked: Row[]) {
    if (stoppedOffline(kind.clear)) return
    const ids = ticked.map((i) => i.id)
    removeWithUndo(
      ids,
      ids.length === 1 ? '1 item' : `${ids.length} items`,
      () => removeTicked(ids),
      kind.clearFailed,
    )
  }

  const rows: Row[] = [
    ...(items ?? []).map((i) => ({
      ...i,
      ...(saving?.id === i.id && saving),
      checked: ticks.get(i.id) ?? i.checked,
      unsent: ticks.has(i.id),
    })),
    ...waiting.map((w) => ({
      id: w.clientId,
      name: w.name,
      quantity: w.quantity,
      note: w.note,
      addedBy: 'you',
      checked: !w.problem && (ticks.get(w.clientId) ?? false),
      waiting: true,
      unsent: true,
      problem: w.problem,
    })),
  ]
  const visible = rows.filter((i) => !hidden.has(i.id) && !wasRemoved(i.id, hidden))
  const toGet = visible.filter((i) => !i.checked)
  const got = visible.filter((i) => i.checked)
  const suggestions = matching(known, name, visible)

  const moves = items || visible.length > 0
    ? visible.map((i) => `${rowKey(i.id)}${i.checked ? ' ticked' : ''}`).join()
    : 'loading'

  const details = (item: Row) => [item.quantity, !item.waiting && `${kind.by} ${item.addedBy}`].filter(Boolean).join(', ')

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
            {noteHint && (
              <label>
                Note
                <input value={edit.note} maxLength={200} placeholder={noteHint} onChange={(e) => setEdit({ ...edit, note: e.target.value })} />
              </label>
            )}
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
            <input type="checkbox" checked={item.checked} disabled={item.problem !== undefined} onChange={() => setTick(owner, listName, item.id, !item.checked)} />
            <span>
              <span className="name">{item.name}</span>
              {item.note && <small className="note">{item.note}</small>}
              {item.problem ? (
                <small className="refused">Not added. {item.problem}</small>
              ) : (
                <small>
                  {details(item)}
                  {(item.unsent || saving?.id === item.id) && (
                    <span className="waiting">
                      {details(item) && ', '}
                      {saving?.id === item.id ? 'saving…' : 'waiting to send'}
                    </span>
                  )}
                </small>
              )}
            </span>
          </label>
          <button
            className="edit-button"
            aria-label={`Edit ${item.name}`}
            disabled={item.waiting || saving !== null}
            onClick={() => {
              if (!stoppedOffline('Editing')) setEdit({ was: item, name: item.name, quantity: item.quantity ?? '', note: item.note ?? '' })
            }}
          >
            <PencilIcon />
          </button>
          <button
            className="remove"
            aria-label={`Remove ${item.name}`}
            onClick={() => remove(item)}
          >
            <CloseIcon />
          </button>
          {!item.waiting && kind.extra?.(item)}
        </li>
      ))}
    </Card>
  )

  return (
    <main>
      <h1>{kind.title}</h1>
      {error && <p role="alert">{error}</p>}
      <MotionList of={moves} stage={moves === 'loading' ? 0 : answered ? 2 : 1}>
        {moves === 'loading' && <SkeletonList heading />}
        {items && visible.length === 0 && (
          <p className="muted" data-motion="empty">
            {kind.empty}
          </p>
        )}
        {toGet.length > 0 && (
          <>
            <h2 data-motion="to-get">
              {kind.toGet} ({toGet.length})
            </h2>
            {list('to-get', toGet)}
          </>
        )}
        {got.length > 0 && (
          <>
            <div className="heading" data-motion="got">
              <h2>
                {kind.got} ({got.length})
              </h2>
              {/* Not while an item is being edited, so half-typed changes are not lost. */}
              <button disabled={edit !== null} onClick={() => clearTicked(got)}>
                {kind.clear}
              </button>
            </div>
            {list('got', got)}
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
        <form
          className={noteHint ? 'add with-note' : 'add'}
          onSubmit={submit}
          onFocus={() => setAdding(true)}
          onBlur={() => setAdding(false)}
        >
          <input aria-label="Item" placeholder="Add an item" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          <input aria-label="Quantity" placeholder="Qty" className="qty" value={quantity} maxLength={50} onChange={(e) => setQuantity(e.target.value)} />
          {noteHint && (
            <input aria-label="Note" placeholder={noteHint} className="about" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          )}
          {/* Not taking focus keeps the keyboard, and so the bar, where it is. */}
          <button className="button" aria-label="Add" onMouseDown={(e) => e.preventDefault()}>
            <PlusIcon />
          </button>
        </form>
      </div>
    </main>
  )
}
