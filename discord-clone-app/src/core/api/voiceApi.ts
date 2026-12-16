import { httpClient } from './httpClient'
import type { GuildVoiceStatesResponse } from './types'

export const voiceApi = {
  listGuildVoiceStates(guildId: string): Promise<GuildVoiceStatesResponse> {
    return httpClient.get<GuildVoiceStatesResponse>(`/api/v1/guilds/${guildId}/voice-states`)
  },
}
