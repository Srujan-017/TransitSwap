/**
 * Makes a phone photo small enough to send over mobile data: at most 1024 px and 300 KB. Drawing it again also drops
 * everything the camera wrote into the file, the place and time included.
 */
const MAX_SIDE = 1024
const MAX_BYTES = 300 * 1024

export function shrunkenSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

/** The best quality that fits, or null when none does. */
export function fitQuality(encode: (quality: number) => string): string | null {
  for (let quality = 0.85; quality > 0.2; quality -= 0.1) {
    const photo = encode(quality)
    if (((photo.length - photo.indexOf(",") - 1) * 3) / 4 <= MAX_BYTES) return photo
  }
  return null
}

export async function shrinkPhoto(file: File): Promise<string> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null)
  if (!image) throw new Error("This file could not be opened as a photo.")
  const canvas = document.createElement("canvas")
  Object.assign(canvas, shrunkenSize(image.width, image.height))
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height)
  image.close()
  const photo = fitQuality((quality) => canvas.toDataURL("image/jpeg", quality))
  if (!photo) throw new Error("This photo is too large. Try another one.")
  return photo
}
