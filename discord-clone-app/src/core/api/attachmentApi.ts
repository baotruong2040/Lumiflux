import { httpClient, resolveApiUrl } from './httpClient'
import type { MessageAttachment } from './types'

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024
export const MAX_ATTACHMENTS_PER_MESSAGE = 4

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.gif']

export function validateAttachmentFile(file: {
  name: string
  type: string
  size: number
}): string | null {
  if (file.size <= 0) {
    return 'Tệp ảnh trống và không thể tải lên.'
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `Ảnh "${file.name}" vượt quá giới hạn tối đa 5 MB.`
  }

  const normalizedType = file.type.trim().toLowerCase()
  const lowerName = file.name.trim().toLowerCase()
  const hasAllowedType = normalizedType !== '' && ALLOWED_IMAGE_MIME_TYPES.has(normalizedType)
  const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext))

  if (normalizedType !== '' && !hasAllowedType) {
    return `Định dạng ảnh "${file.name}" không được hỗ trợ (chỉ PNG, JPEG, WebP, GIF).`
  }
  if (normalizedType === '' && !hasAllowedExt) {
    return `Định dạng ảnh "${file.name}" không được hỗ trợ (chỉ PNG, JPEG, WebP, GIF).`
  }
  return null
}

export function getAttachmentContentUrl(attachment: Pick<MessageAttachment, 'id' | 'url'>): string {
  return resolveApiUrl(attachment.url || `/api/v1/attachments/${attachment.id}/content`)
}

export const attachmentApi = {
  uploadAttachment(channelId: string, file: File): Promise<MessageAttachment> {
    const formData = new FormData()
    formData.append('file', file)
    return httpClient.post<MessageAttachment>(
      `/api/v1/channels/${channelId}/attachments`,
      formData,
    )
  },
}
