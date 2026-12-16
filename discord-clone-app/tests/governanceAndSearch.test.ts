import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import type { Guild, GuildMember } from '../src/core/api/index.ts'
import { parseGatewayFrame } from '../src/core/gateway/index.ts'
import { applyGatewayEventToCache } from '../src/features/realtime/realtimeHandlers.ts'

test('parseGatewayFrame validates GUILD_MEMBER_UPDATE events and rejects invalid roles', () => {
  const valid = parseGatewayFrame(
    JSON.stringify({
      t: 'GUILD_MEMBER_UPDATE',
      d: { guildId: 'g-1', userId: 'u-2', role: 'admin' },
    }),
  )
  assert.ok(valid)
  assert.equal(valid.t, 'GUILD_MEMBER_UPDATE')
  if (valid.t === 'GUILD_MEMBER_UPDATE') {
    assert.equal(valid.d.role, 'admin')
  }

  const invalid = parseGatewayFrame(
    JSON.stringify({
      t: 'GUILD_MEMBER_UPDATE',
      d: { guildId: 'g-1', userId: 'u-2', role: 'superadmin' },
    }),
  )
  assert.equal(invalid, null)
})

test('applyGatewayEventToCache syncs GUILD_MEMBER_UPDATE promotions and ownership transfers', () => {
  const qc = new QueryClient()
  const guild: Guild = {
    id: 'g-1',
    name: 'Lumiflux HQ',
    iconUrl: null,
    ownerId: 'u-owner',
    createdAt: '2026-12-16T00:00:00Z',
  }
  const members: GuildMember[] = [
    {
      guildId: 'g-1',
      userId: 'u-owner',
      nickname: null,
      role: 'owner',
      online: true,
      joinedAt: '2026-12-16T00:00:00Z',
      user: {
        id: 'u-owner',
        username: 'owner',
        email: '',
        displayName: 'Owner',
        avatarUrl: null,
        createdAt: '2026-12-16T00:00:00Z',
      },
    },
    {
      guildId: 'g-1',
      userId: 'u-member',
      nickname: null,
      role: 'member',
      online: true,
      joinedAt: '2026-12-16T00:01:00Z',
      user: {
        id: 'u-member',
        username: 'member',
        email: '',
        displayName: 'Member',
        avatarUrl: null,
        createdAt: '2026-12-16T00:01:00Z',
      },
    },
  ]

  qc.setQueryData(['guilds'], [guild])
  qc.setQueryData(['members', 'g-1'], members)

  // Promote member -> admin
  applyGatewayEventToCache(
    qc,
    { t: 'GUILD_MEMBER_UPDATE', d: { guildId: 'g-1', userId: 'u-member', role: 'admin' } },
    'u-owner',
  )
  const afterPromote = qc.getQueryData<GuildMember[]>(['members', 'g-1'])!
  assert.equal(afterPromote.find((m) => m.userId === 'u-member')?.role, 'admin')

  // Ownership transfer -> new owner promoted + previous owner demoted to admin + guilds ownerId updated
  applyGatewayEventToCache(
    qc,
    { t: 'GUILD_MEMBER_UPDATE', d: { guildId: 'g-1', userId: 'u-member', role: 'owner' } },
    'u-owner',
  )
  applyGatewayEventToCache(
    qc,
    { t: 'GUILD_MEMBER_UPDATE', d: { guildId: 'g-1', userId: 'u-owner', role: 'admin' } },
    'u-owner',
  )

  const afterTransferMembers = qc.getQueryData<GuildMember[]>(['members', 'g-1'])!
  assert.equal(afterTransferMembers[0].userId, 'u-member')
  assert.equal(afterTransferMembers[0].role, 'owner')
  assert.equal(afterTransferMembers[1].userId, 'u-owner')
  assert.equal(afterTransferMembers[1].role, 'admin')

  const afterTransferGuilds = qc.getQueryData<Guild[]>(['guilds'])!
  assert.equal(afterTransferGuilds[0].ownerId, 'u-member')
})
