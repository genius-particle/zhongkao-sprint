// 个人题原图的本机校验与规整：只收常见照片格式，校验可解码并限制最长边，
// 解码失败给出可恢复的提示，草稿保持可继续换图。不做任何识别或上传。
export class PersonalImageError extends Error {}

const ACCEPTED = new Set(['image/png', 'image/jpeg', 'image/webp'])
const MAX_INPUT_BYTES = 12 * 1024 * 1024
const MAX_EDGE = 2400

export type PreparedImage = {
  blob: Blob
  mime: string
  width: number
  height: number
  note?: string
}

export async function prepareImage(file: Blob): Promise<PreparedImage> {
  if (!ACCEPTED.has(file.type)) throw new PersonalImageError('请选择 PNG、JPG 或 WebP 格式的图片。')
  if (file.size > MAX_INPUT_BYTES) throw new PersonalImageError('图片超过 12MB，请先压缩或裁剪后再选择。')
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new PersonalImageError('无法读取这张图片，文件可能已损坏，请换一张试试。')
  }
  const { width, height } = bitmap
  try {
    const edge = Math.max(width, height)
    if (edge <= MAX_EDGE) return { blob: file, mime: file.type, width, height }
    // 超大照片等比缩小后转 JPEG 存放，控制本机空间占用。
    const scale = MAX_EDGE / edge
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new PersonalImageError('当前浏览器无法处理这张图片，请换一张试试。')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85))
    if (!blob) throw new PersonalImageError('处理这张图片失败，请换一张试试。')
    return {
      blob, mime: 'image/jpeg', width: canvas.width, height: canvas.height,
      note: `原图 ${width}×${height} 较大，已等比缩小到 ${canvas.width}×${canvas.height} 保存。`,
    }
  } finally {
    bitmap.close()
  }
}
