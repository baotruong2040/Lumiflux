import { httpClient } from './httpClient'
import type { DMChannel, OpenDMRequest, PublicUser } from './types'

export const dmApi = {
  searchUsers(q: string, limit = 15): Promise<PublicUser[]> {
    const query = new URLSearchParams({
      q: q.trim(),
      limit: String(limit),
    })
    return httpClient.get<PublicUser[]>(`/api/v1/users/search?${query.toString()}`)
  },

  listDms(): Promise<DMChannel[]> {
    return httpClient.get<DMChannel[]>('/api/v1/dms')
  },

  openDm(recipientId: string): Promise<DMChannel> {
    const payload: OpenDMRequest = { recipientId }
    return httpClient.post<DMChannel>('/api/v1/dms', payload)
  },
}
