import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { messageApi } from '../../../core/api'
import type { Channel } from '../../../core/api'
import { formatChatError, formatMessageTimestamp } from '../utils/messageHelpers'
import { AlertCircleIcon, SearchIcon } from '../../workspace/components/Icons'
import { Modal } from '../../workspace/components/Modal'
import './SearchMessagesModal.css'

export interface SearchMessagesModalProps {
  open: boolean
  guildId: string
  guildName: string
  channels: Channel[]
  onClose: () => void
  onSelectResult: (channelId: string, messageId: string) => void
}

export function SearchMessagesModal({
  open,
  guildId,
  guildName,
  channels,
  onClose,
  onSelectResult,
}: SearchMessagesModalProps) {
  const [draftQuery, setDraftQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [channelFilter, setChannelFilter] = useState('')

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
    queryKey: ['guild-message-search', guildId, submittedQuery, channelFilter],
    queryFn: () =>
      messageApi.searchGuildMessages(guildId, {
        q: submittedQuery,
        channelId: channelFilter || undefined,
        limit: 25,
      }),
    enabled: open && submittedQuery.length > 0,
  })

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const trimmed = draftQuery.trim()
    setSubmittedQuery(trimmed)
  }

  const results = searchQuery.data ?? []

  return (
    <Modal
      open={open}
      title={`Tìm kiếm trong ${guildName}`}
      subtitle="Tìm toàn văn nội dung tin nhắn và nhảy thẳng đến cuộc trò chuyện."
      className="search-modal"
      onClose={onClose}
    >
      <div className="ws-modal-body">
        <form className="search-controls" onSubmit={handleSubmit}>
          <div className="search-input-wrap">
            <SearchIcon width={16} height={16} className="search-input-icon" />
            <input
              type="search"
              className="search-input-field"
              value={draftQuery}
              onChange={(e) => setDraftQuery(e.target.value)}
              placeholder="Nhập từ khóa tìm kiếm..."
              aria-label="Từ khóa tìm kiếm"
              maxLength={200}
            />
          </div>

          <select
            className="search-channel-select"
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            aria-label="Lọc theo kênh"
          >
            <option value="">Tất cả kênh</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                #{ch.name}
              </option>
            ))}
          </select>
        </form>

        <div className="search-results-area" aria-live="polite">
          {submittedQuery.length === 0 ? (
            <div className="search-status-box">
              Nhập từ khóa để tìm tin nhắn theo thời gian thực. Mẹo: nhấn Ctrl+K để mở nhanh.
            </div>
          ) : searchQuery.isLoading ? (
            <div className="search-status-box" role="status">
              Đang tìm kiếm tin nhắn...
            </div>
          ) : searchQuery.isError ? (
            <div className="search-error-box" role="alert">
              <span>
                <AlertCircleIcon width={15} height={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                {formatChatError(searchQuery.error)}
              </span>
              <button
                type="button"
                className="ws-btn ws-btn-ghost"
                onClick={() => void searchQuery.refetch()}
              >
                Thử lại
              </button>
            </div>
          ) : results.length === 0 ? (
            <div className="search-status-box">
              Không tìm thấy tin nhắn nào khớp với &quot;{submittedQuery}&quot;.
            </div>
          ) : (
            <ul className="search-results-list">
              {results.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="search-result-btn"
                    onClick={() => {
                      onSelectResult(item.channelId, item.id)
                      onClose()
                    }}
                  >
                    <div className="search-result-meta">
                      <span className="search-result-channel">#{item.channelName}</span>
                      <span className="search-result-author">{item.author.displayName}</span>
                      <span className="search-result-time">
                        {formatMessageTimestamp(item.createdAt)}
                      </span>
                    </div>
                    <p className="search-result-content">{item.content}</p>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
