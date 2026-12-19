export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = void>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(path, {
      method,
      signal,
      headers: {
        'X-HomeBase': '1',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'Cannot reach HomeBase. Check your connection.')
  }

  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    const fallback =
      response.status === 429 ? 'Too many tries. Wait a minute.' : 'Something went wrong. Try again.'
    throw new ApiError(response.status, problem?.detail ?? fallback)
  }

  const type = response.headers.get('content-type') ?? ''
  return (type.includes('json') ? await response.json() : undefined) as T
}

export const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.'
