import { api } from '../../api/client'

export type PushState = 'unsupported' | 'blocked' | 'off' | 'on'

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const registration = () => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready)

async function save(subscription: PushSubscription) {
  const { endpoint, keys } = subscription.toJSON()
  await api('/api/push/subscription', 'POST', { endpoint, p256dh: keys?.p256dh, auth: keys?.auth })
}

/** Also tells the server again, so it knows who is signed in on this phone. */
export async function pushState(): Promise<PushState> {
  if (!supported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  const subscription = await (await registration()).pushManager.getSubscription()
  if (!subscription || Notification.permission !== 'granted') return 'off'
  await save(subscription)
  return 'on'
}

const bytes = (base64url: string) =>
  Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** Must be called from a tap, or iPhones refuse to ask. */
export async function turnOn(): Promise<PushState> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off'

  const { publicKey } = await api<{ publicKey: string }>('/api/push/key')
  const subscription = await (await registration()).pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: bytes(publicKey),
  })
  await save(subscription)
  return 'on'
}

/** Used on sign out, so the next person on this phone does not get your alerts. */
export async function turnOff() {
  if (!supported()) return
  const worker = await navigator.serviceWorker.getRegistration()
  const subscription = await worker?.pushManager.getSubscription()
  if (!subscription) return
  await api('/api/push/subscription', 'DELETE', { endpoint: subscription.endpoint })
  await subscription.unsubscribe()
}
