import { undoRemoval, useRemovals } from './undo'

export function UndoToast() {
  const { toast } = useRemovals()
  if (!toast) return null
  return (
    <div className="toast" role="status" key={toast.id}>
      <span>Removed {toast.label}</span>
      <button onClick={() => undoRemoval(toast.id)}>Undo</button>
    </div>
  )
}
