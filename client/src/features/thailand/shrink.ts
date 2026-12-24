const MAX_SIDE = 1280
/** Well under what the server takes. */
const MAX_BYTES = 500_000

/**
 * Makes a photo small enough to send and to keep on every phone. Drawing it again also
 * leaves out what the camera hides in the file, such as where it was taken.
 */
export async function shrink(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, MAX_SIDE / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')!
    // See-through pictures would otherwise turn black.
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.8, 0.6, 0.4]) {
      const small = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', quality))
      if (small && (small.size <= MAX_BYTES || quality === 0.4)) return small
    }
    throw new Error('Could not make a JPEG')
  } finally {
    URL.revokeObjectURL(url)
  }
}
