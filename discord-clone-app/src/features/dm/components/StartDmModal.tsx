import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { dmApi } from '../../../core/api'
import type { DMChannel } from '../../../core/api'
import { useDmStore } from '../dmStore'
import { AlertCircleIcon, SearchIcon } from '../../workspace/components/Icons'
import { Modal } from '../../workspace/components/Modal'
import { formatWorkspaceError, getInitials } from '../../workspace/utils/workspaceHelpers'

export interface StartDmModalProps {
  open: boolean
  onClose: () => void
  onOpenedDm: (dm: DMChannel) => void
}

export function StartDmModal({ open, onClose, onOpenedDm }: StartDmModalProps) {
  const queryClient = useQueryClient()
  const [draftQuery, setDraftQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [openError, setOpenError] = useState<string | null>(null)

  useEffect(() => {
    const trimmed = draftQuery.trim()
    if (!trimmed) {
      const clearTimer = window.setTimeout(() => {
        setSubmittedQuery('')
      }, 0)
      return () => window.clearTimeout(clearTimer)
    }

    const timer = window.setTimeout(() => {
      setSubmittedQuery(trimmed)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [draftQuery])

  const searchQuery = useQuery({
    queryKey: ['dm-user-search', submittedQuery],
    queryFn: () => dmApi.searchUsers(submittedQuery, 15),
    enabled: open && submittedQuery.length > 0,
  })

  const openMutation = useMutation({
    mutationFn: (recipientId: string) => dmApi.openDm(recipientId),
    onSuccess: async (dm) => {
      useDmStore.getState().markRead(dm.id)
      await queryClient.invalidateQueries({ queryKey: ['dms'] })
      onOpenedDm(dm)
      setOpenError(null)
      setDraftQuery('')
      setSubmittedQuery('')
      onClose()
    },
    onError: (err) => {
      setOpenError(formatWorkspaceError(err))
    },
  })

  const hits = searchQuery.data ?? []

  return (
    <Modal
      open={open}
      title="Bắt đầu tin nhắn trực tiếp"
      subtitle="Tìm theo tên người dùng hoặc tên hiển thị để mở cuộc trò chuyện 1-1."
      onClose={() => {
        if (!openMutation.isPending) {
          setOpenError(null)
          onClose()
        }
      }}
    >
      <div className="ws-modal-body">
        <div className="search-input-wrap">
          <SearchIcon width={16} height={16} className="search-input-icon" />
          <input
            type="search"
            className="search-input-field"
            value={draftQuery}
            onChange={(e) => setDraftQuery(e.target.value)}
            placeholder="Nhập username hoặc tên hiển thị..."
            aria-label="Tìm người dùng để nhắn tin"
            maxLength={64}
          />
        </div>

        {openError && (
          <p className="ws-form-error" role="alert">
            {openError}
          </p>
        )}

        <div className="ws-dm-start-results" role="region" aria-label="Kết quả tìm kiếm người dùng">
          {submittedQuery.length === 0 ? (
            <div className="ws-dm-start-status">
              Nhập ít nhất 1 ký tự để tìm người dùng.
            </div>
          ) : searchQuery.isLoading ? (
            <div className="ws-dm-start-status" role="status" aria-live="polite">
              Đang tìm kiếm người dùng...
            </div>
          ) : searchQuery.isError ? (
            <div className="ws-sidebar-error" role="alert">
              <div className="ws-sidebar-error-msg">
                <AlertCircleIcon width={15} height={15} />
                <span>{formatWorkspaceError(searchQuery.error)}</span>
              </div>
              <button
                type="button"
                className="ws-sidebar-retry-btn"
                onClick={() => void searchQuery.refetch()}
              >
                Thử lại
              </button>
            </div>
          ) : hits.length === 0 ? (
            <div className="ws-dm-start-status">
              Không tìm thấy người dùng nào khớp với "{submittedQuery}".
            </div>
          ) : (
            <ul className="ws-dm-start-list">
              {hits.map((candidate) => {
                const label = candidate.displayName || candidate.username
                return (
                  <li key={candidate.id}>
                    <button
                      type="button"
                      className="ws-dm-start-user-btn"
                      disabled={openMutation.isPending}
                      onClick={() => openMutation.mutate(candidate.id)}
                    >
                      <span className="ws-dm-peer-avatar" aria-hidden="true">
                        {candidate.avatarUrl ? (
                          <img
                            src={candidate.avatarUrl}
                            alt={label}
                            width={34}
                            height={34}
                            className="ws-user-avatar-img"
                          />
                        ) : (
                          <span>{getInitials(label)}</span>
                        )}
                      </span>
                      <span className="ws-dm-peer-names">
                        <span className="ws-dm-peer-display">{label}</span>
                        <span className="ws-dm-peer-username">@{candidate.username}</span>
                      </span>
                      <span className="ws-dm-open-action">Nhắn tin</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
