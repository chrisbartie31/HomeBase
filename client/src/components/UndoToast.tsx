import { Pop } from './Pop'
import { dismissFailure, undoRemoval, useRemovals } from './undo'

export function UndoToast() {
  const { toast, failure } = useRemovals()
  return (
    <Pop>
      {toast ? (
        <div className="toast" role="status" key={toast.id}>
          <span>Removed {toast.label}</span>
          <button onClick={() => undoRemoval(toast.id)}>Undo</button>
        </div>
      ) : (
        failure && (
          <div className="toast failure" role="alert">
            <span>{failure}</span>
            <button onClick={dismissFailure}>OK</button>
          </div>
        )
      )}
    </Pop>
  )
}
