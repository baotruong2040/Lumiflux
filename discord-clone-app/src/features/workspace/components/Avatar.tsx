import { useState } from 'react'
import { resolveApiUrl } from '../../../core/api'
import { getInitials } from '../utils/workspaceHelpers'

export interface AvatarProps {
  src?: string | null
  label: string
  size: number
  className?: string
  alt?: string
}

export function Avatar({ src, label, size, className, alt }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const resolvedSrc = src ? resolveApiUrl(src) : null

  if (resolvedSrc && failedSrc !== resolvedSrc) {
    return (
      <img
        src={resolvedSrc}
        alt={alt ?? label}
        width={size}
        height={size}
        className={className}
        onError={() => setFailedSrc(resolvedSrc)}
      />
    )
  }

  return <span>{getInitials(label)}</span>
}
