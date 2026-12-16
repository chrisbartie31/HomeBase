/** True on an iPhone or iPad when the app is open in Safari and not from its home screen icon. */
export function needsInstall() {
  const isIPhone = /iPhone|iPad|iPod/.test(navigator.userAgent)
  const installed = (navigator as { standalone?: boolean }).standalone === true
  return isIPhone && !installed
}
