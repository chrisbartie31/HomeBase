// Shows notifications, even when HomeBase is closed.
self.addEventListener('push', (event) => {
  const notice = event.data ? event.data.json() : {}
  // iPhones require every push to show something.
  event.waitUntil(
    self.registration.showNotification(notice.title || 'HomeBase', {
      body: notice.body,
      icon: '/icon-192.png',
      data: { tab: notice.tab },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const tab = event.notification.data?.tab
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async (windows) => {
      if (windows.length === 0) return self.clients.openWindow(tab ? `/?tab=${tab}` : '/')
      windows[0].postMessage({ tab })
      return windows[0].focus()
    }),
  )
})
