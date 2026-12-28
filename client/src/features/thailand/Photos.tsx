import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { hold, useHold } from '../../api/busy'
import { ApiError, isOffline, message, unreachable } from '../../api/client'
import { changer, type Item } from '../../api/lists'
import { deletePhoto, sendPhoto, usePhoto } from '../../api/photos'
import { showFailure } from '../../components/undo'
import { CameraIcon, CloseIcon } from '../../components/Icons'
import { shrink } from './shrink'

const MAX = 4

const alter = (itemId: string, change: (photos: string[]) => string[]) => {
  const changeSaved = changer('thailand')
  return () => changeSaved((items) => items.map((i) => (i.id === itemId ? { ...i, photos: change(i.photos ?? []) } : i)))
}

function Thumbnail({ id, label, onOpen }: { id: string; label: string; onOpen: () => void }) {
  const url = usePhoto(id)
  return (
    <button type="button" className="photo" aria-label={label} onClick={onOpen}>
      {url ? <img src={url} alt="" loading="lazy" decoding="async" /> : <CameraIcon />}
    </button>
  )
}

type ViewerProps = { id: string; name: string; onClose: () => void; onRemove: () => void }

function Viewer({ id, name, onClose, onRemove }: ViewerProps) {
  const url = usePhoto(id)
  const close = useRef<HTMLButtonElement>(null)
  useHold(true)
  useEffect(() => {
    const before = document.activeElement
    close.current?.focus()
    return () => {
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])

  // Outside the list, whose animations would otherwise hold it in place.
  return createPortal(
    <div
      className="viewer"
      role="dialog"
      aria-modal="true"
      aria-label={`Photo of ${name}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className="viewer-bar">
        <span className="grow">{name}</span>
        <button ref={close} aria-label="Close photo" onClick={onClose}>
          <CloseIcon />
        </button>
      </div>
      <div className="viewer-photo" onClick={onClose}>
        {url ? <img src={url} alt={name} /> : <p>This photo is not on this phone yet. It will show once you have a connection.</p>}
      </div>
      <button className="viewer-remove" onClick={onRemove}>
        Remove photo
      </button>
    </div>,
    document.body,
  )
}

/** The photos of one item, and a button to add more. */
export function Photos({ item }: { item: Item }) {
  const photos = item.photos ?? []
  const [sending, setSending] = useState(0)
  const [open, setOpen] = useState<string>()
  const left = MAX - photos.length - sending

  async function add(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const chosen = [...(input.files ?? [])]
    // So the same photo can be chosen again after a failure.
    input.value = ''
    if (isOffline()) return showFailure('Adding a photo needs a connection. You can still tick and add items.')
    if (chosen.length > left) showFailure(`An item can have up to ${MAX} photos, so not all of them were added.`)

    const files = chosen.slice(0, left)
    setSending((n) => n + files.length)
    // Until the last one is there, also if another tab is opened meanwhile.
    const release = hold()
    for (const file of files) {
      try {
        const small = await shrink(file).catch(() => {
          throw new Error('That photo could not be opened. Try another one.')
        })
        let sent = ''
        const save = alter(item.id, (before) => [...before.filter((id) => id !== sent), sent])
        sent = await sendPhoto(item.id, small)
        save()
      } catch (e) {
        showFailure(unreachable(e) ? 'The photo was not sent. Check your connection and add it again.' : message(e))
      } finally {
        setSending((n) => n - 1)
      }
    }
    release()
  }

  async function remove(id: string) {
    const offline = isOffline()
    if (!offline && !confirm('Remove this photo for everyone?')) return
    setOpen(undefined)
    if (offline) return showFailure('Removing a photo needs a connection.')
    const save = alter(item.id, (before) => before.filter((p) => p !== id))
    try {
      await deletePhoto(id)
      save()
    } catch (e) {
      // Someone else may have removed it first.
      if (e instanceof ApiError && e.status === 404 && e.explained) save()
      else showFailure('The photo was not removed. Check your connection and try again.')
    }
  }

  return (
    <div className="photos">
      {photos.map((id, index) => (
        <Thumbnail key={id} id={id} label={`Photo ${index + 1} of ${item.name}`} onOpen={() => setOpen(id)} />
      ))}
      {Array.from({ length: sending }, (_, index) => (
        <span key={index} className="photo sending" role="status" aria-label="Sending photo" />
      ))}
      {left > 0 && !item.checked && (
        <label className="add-photo">
          <CameraIcon />
          {photos.length + sending === 0 && 'Add photo'}
          <input type="file" accept="image/*" multiple aria-label={`Add photo of ${item.name}`} onChange={add} />
        </label>
      )}
      {open && <Viewer id={open} name={item.name} onClose={() => setOpen(undefined)} onRemove={() => remove(open)} />}
    </div>
  )
}
