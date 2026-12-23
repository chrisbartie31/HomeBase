// Grey placeholder rows shown while a list loads, so the page doesn't jump.
export function SkeletonList({ rows = 4, heading = false }: { rows?: number; heading?: boolean }) {
  return (
    <>
      {heading && (
        <h2 aria-hidden="true">
          <span className="bone word">&nbsp;</span>
        </h2>
      )}
      <ul className="card" aria-busy="true" aria-label="Loading">
        {Array.from({ length: rows }, (_, i) => (
          <li key={i} className="row skeleton">
            <span className="bone dot" />
            <span className="grow">
              <span className="bone line" style={{ width: `${60 - (i % 3) * 12}%` }} />
              <span className="bone line short" />
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}
