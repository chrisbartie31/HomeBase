import { hold } from './busy'

const TIMEOUT_MS = 60_000
const NO_ANSWER = 'Cannot reach HomeBase. Check your connection.'

export class ApiError extends Error {
  status: number
  /** True when HomeBase itself said why, so it is not something in between answering. */
  explained: boolean

  constructor(status: number, message: string, explained = false) {
    super(message)
    this.status = status
    this.explained = explained
  }
}

let answering = navigator.onLine
const listeners = new Set<() => void>()

function heard(answered: boolean) {
  if (answered === answering) return
  answering = answered
  listeners.forEach((listener) => listener())
}

/**
 * True when the phone says it has no connection and HomeBase is not answering either.
 * Both, because iPhones sometimes go on saying it after the connection is back.
 */
export const isOffline = () => !navigator.onLine && !answering

export function watchOffline(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('online', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('online', listener)
  }
}

// Losing the connection is known at once, before anything has failed.
window.addEventListener('offline', () => heard(false))

/** The server was not there to ask, so what the phone has saved is still the best answer. */
export const unreachable = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500)

export async function api<T = void>(
  path: string,
  method = 'GET',
  body?: unknown,
  /** It is kept on the phone and sent again until it arrives, so a reload may cut it short. */
  resent = false,
): Promise<T> {
  const release = method === 'GET' || resent ? undefined : hold()
  try {
    return await ask<T>(path, method, body)
  } finally {
    release?.()
  }
}

async function ask<T>(path: string, method: string, body: unknown): Promise<T> {
  let response: Response
  let result: unknown
  try {
    response = await fetch(path, {
      method,
      // Long enough for the free server to wake up.
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'X-HomeBase': '1',
        ...(body ? { 'Content-Type': body instanceof Blob ? body.type : 'application/json' } : {}),
      },
      body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined,
    })
    const type = response.headers.get('content-type') ?? ''
    // HomeBase only ever answers with data or nothing. A page is a Wi-Fi sign-in or the host talking.
    if (type.includes('html') || (response.status === 200 && !type.includes('json'))) throw new Error('Not HomeBase')
    if (response.ok && type.includes('json')) result = await response.json()
  } catch {
    heard(false)
    throw new ApiError(0, NO_ANSWER)
  }
  heard(true)

  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    const fallback =
      response.status === 429 ? 'Too many tries. Wait a minute.' : 'Something went wrong. Try again.'
    throw new ApiError(response.status, problem?.detail ?? fallback, Boolean(problem?.detail))
  }
  return result as T
}

export const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.'
