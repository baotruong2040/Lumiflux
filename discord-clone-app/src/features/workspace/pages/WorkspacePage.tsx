import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { channelApi, dmApi, guildApi, voiceApi } from '../../../core/api'
import type { Channel, GuildMember, GuildRole } from '../../../core/api'
import { gatewayClient } from '../../../core/gateway'
import { useAuthStore } from '../../auth/store/authStore'
import { SearchMessagesModal } from '../../chat/components/SearchMessagesModal'
import { DirectMessageSidebar } from '../../dm/components/DirectMessageSidebar'
import { StartDmModal } from '../../dm/components/StartDmModal'
import { getTotalDmUnread, useDmStore } from '../../dm/dmStore'
import { useGatewayConnection } from '../../realtime/useGatewayConnection'
import { voiceManager } from '../../voice/VoiceManager'
import { useVoiceStore } from '../../voice/voiceStore'
import { ChannelSidebar } from '../components/ChannelSidebar'
import { ChatArea } from '../components/ChatArea'
import { ServerBar } from '../components/ServerBar'
import { SettingsModal } from '../components/SettingsModal'
import {
  ChannelFormModal,
  ConfirmActionModal,
  CreateInviteModal,
  CreateServerModal,
  EditServerModal,
  JoinServerModal,
} from '../components/WorkspaceModals'
import { useWorkspaceStore } from '../store/workspaceStore'
import { formatWorkspaceError } from '../utils/workspaceHelpers'
import './WorkspaceLayout.css'

type ConfirmState =
  | { kind: 'delete-channel'; channel: Channel }
  | { kind: 'leave-guild'; guildId: string; guildName: string }
  | { kind: 'delete-guild'; guildId: string; guildName: string }
  | { kind: 'transfer-ownership'; guildId: string; guildName: string; member: GuildMember }
  | null

type ChannelModalState =
  | { mode: 'create'; channel: null; defaultType: 0 | 1 }
  | { mode: 'edit'; channel: Channel }
  | null

function matchMediaQuery(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return window.matchMedia(query).matches
}

export function WorkspacePage() {
  const { guildId: routeGuildId, channelId: routeChannelId } = useParams<{
    guildId?: string
    channelId?: string
  }>()
  const location = useLocation()
  const isDmMode = location.pathname.startsWith('/app/dms')
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const user = useAuthStore((s) => s.user)
  const logout = useAuthStore((s) => s.logout)
  const gatewayStatus = useGatewayConnection(user)

  const showMembers = useWorkspaceStore((s) => s.showMembers)
  const sidebarCollapsed = useWorkspaceStore((s) => s.sidebarCollapsed)
  const toggleMembers = useWorkspaceStore((s) => s.toggleMembers)
  const toggleSidebar = useWorkspaceStore((s) => s.toggleSidebar)
  const setActiveGuild = useWorkspaceStore((s) => s.setActiveGuild)
  const setActiveChannel = useWorkspaceStore((s) => s.setActiveChannel)
  const resetWorkspace = useWorkspaceStore((s) => s.reset)
  const unreadByChannel = useDmStore((s) => s.unreadByChannel)
  const dmUnreadCount = useMemo(() => getTotalDmUnread(unreadByChannel), [unreadByChannel])

  const [isMobileNavViewport, setIsMobileNavViewport] = useState(() =>
    matchMediaQuery('(max-width: 719px)'),
  )
  const [isWideDesktop, setIsWideDesktop] = useState(() =>
    typeof window === 'undefined' ? true : matchMediaQuery('(min-width: 1080px)'),
  )
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [mobileMembersOpen, setMobileMembersOpen] = useState(false)

  const mobileNavTriggerRef = useRef<HTMLButtonElement | null>(null)
  const membersTriggerRef = useRef<HTMLButtonElement | null>(null)
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null)
  const navDrawerRef = useRef<HTMLDivElement | null>(null)
  const highlightTimerRef = useRef<number | null>(null)

  const [createServerOpen, setCreateServerOpen] = useState(false)
  const [editServerOpen, setEditServerOpen] = useState(false)
  const [joinServerOpen, setJoinServerOpen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [startDmOpen, setStartDmOpen] = useState(false)
  const [highlightState, setHighlightState] = useState<{
    channelId: string
    messageId: string
  } | null>(null)
  const [roleUpdateError, setRoleUpdateError] = useState<string | null>(null)
  const [channelModal, setChannelModal] = useState<ChannelModalState>(null)
  const [confirmState, setConfirmState] = useState<ConfirmState>(null)

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return

    const mobileMq = window.matchMedia('(max-width: 719px)')
    const desktopMq = window.matchMedia('(min-width: 1080px)')

    function handleViewportChange() {
      const mobile = mobileMq.matches
      const wide = desktopMq.matches
      setIsMobileNavViewport(mobile)
      setIsWideDesktop(wide)
      if (!mobile) {
        setMobileNavOpen(false)
      }
      if (wide) {
        setMobileMembersOpen(false)
      }
    }

    handleViewportChange()
    mobileMq.addEventListener('change', handleViewportChange)
    desktopMq.addEventListener('change', handleViewportChange)
    return () => {
      mobileMq.removeEventListener('change', handleViewportChange)
      desktopMq.removeEventListener('change', handleViewportChange)
    }
  }, [])

  useEffect(() => {
    if (!mobileNavOpen) return

    const firstFocusable = navDrawerRef.current?.querySelector<HTMLElement>(
      'button:not([disabled]), [href]',
    )
    firstFocusable?.focus()

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMobileNavOpen(false)
        mobileNavTriggerRef.current?.focus()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mobileNavOpen])

  useEffect(() => {
    if (!mobileMembersOpen || isWideDesktop) return

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        setMobileMembersOpen(false)
        membersTriggerRef.current?.focus()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mobileMembersOpen, isWideDesktop])

  const guildsQuery = useQuery({
    queryKey: ['guilds'],
    queryFn: () => guildApi.listGuilds(),
    enabled: Boolean(user),
  })

  const dmsQuery = useQuery({
    queryKey: ['dms'],
    queryFn: () => dmApi.listDms(),
    enabled: Boolean(user),
  })

  const guilds = useMemo(() => guildsQuery.data ?? [], [guildsQuery.data])
  const dms = useMemo(() => dmsQuery.data ?? [], [dmsQuery.data])

  const activeGuild = useMemo(() => {
    if (guilds.length === 0) return null
    if (routeGuildId) {
      const matched = guilds.find((g) => g.id === routeGuildId)
      if (matched) return matched
    }
    return guilds[0]
  }, [guilds, routeGuildId])

  const activeGuildId = activeGuild?.id ?? null

  const channelsQuery = useQuery({
    queryKey: ['channels', activeGuildId],
    queryFn: () => channelApi.listChannels(activeGuildId!),
    enabled: !isDmMode && Boolean(activeGuildId),
  })

  const membersQuery = useQuery({
    queryKey: ['members', activeGuildId],
    queryFn: () => guildApi.listMembers(activeGuildId!),
    enabled: !isDmMode && Boolean(activeGuildId),
  })

  const voiceStatesQuery = useQuery({
    queryKey: ['voice-states', activeGuildId],
    queryFn: () => voiceApi.listGuildVoiceStates(activeGuildId!),
    enabled: !isDmMode && Boolean(activeGuildId),
  })

  const channels = useMemo(() => channelsQuery.data ?? [], [channelsQuery.data])
  const members = useMemo(() => membersQuery.data ?? [], [membersQuery.data])

  useEffect(() => {
    if (!activeGuildId || !voiceStatesQuery.data) return
    useVoiceStore
      .getState()
      .hydrateGuildVoiceStates(
        activeGuildId,
        voiceStatesQuery.data.states,
        voiceStatesQuery.data.iceServers,
      )
  }, [activeGuildId, voiceStatesQuery.data])

  const activeDm = useMemo(() => {
    if (!isDmMode || dms.length === 0) return null
    if (routeChannelId) {
      const matched = dms.find((d) => d.id === routeChannelId)
      if (matched) return matched
    }
    return dms[0]
  }, [isDmMode, dms, routeChannelId])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (isDmMode || !activeGuildId) return
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((prev) => !prev)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isDmMode, activeGuildId])

  const activeGuildChannel = useMemo(() => {
    if (channels.length === 0) return null
    if (routeChannelId) {
      const matched = channels.find((c) => c.id === routeChannelId)
      if (matched) return matched
    }
    return channels.find((c) => c.name === 'general') ?? channels.find((c) => c.type !== 1) ?? channels[0]
  }, [channels, routeChannelId])

  const activeDmChannel: Channel | null = useMemo(() => {
    if (!isDmMode || !activeDm) return null
    return {
      id: activeDm.id,
      guildId: null,
      name: activeDm.peer.displayName || activeDm.peer.username,
      type: 2,
      topic: `@${activeDm.peer.username}`,
      position: 0,
      createdAt: activeDm.createdAt,
    }
  }, [isDmMode, activeDm])

  const effectiveGuildId = isDmMode ? null : activeGuildId
  const activeChannel = isDmMode ? activeDmChannel : activeGuildChannel
  const activeChannelId = activeChannel?.id ?? null

  const currentRole: GuildRole | null = useMemo(() => {
    if (isDmMode || !activeGuild || !user) return null
    const me = members.find((m) => m.userId === user.id)
    if (me) return me.role
    return activeGuild.ownerId === user.id ? 'owner' : 'member'
  }, [isDmMode, activeGuild, members, user])

  useEffect(() => {
    if (isDmMode) {
      if (activeDm) {
        const peerName = activeDm.peer.displayName || activeDm.peer.username
        document.title = `@${peerName} | Tin nhắn trực tiếp | Lumiflux`
      } else {
        document.title = 'Tin nhắn trực tiếp | Lumiflux'
      }
      return
    }
    if (activeChannel && activeGuild) {
      document.title = `#${activeChannel.name} | ${activeGuild.name} | Lumiflux`
    } else if (activeGuild) {
      document.title = `${activeGuild.name} | Lumiflux`
    } else {
      document.title = 'Lumiflux'
    }
  }, [isDmMode, activeDm, activeGuild, activeChannel])

  useEffect(() => {
    setActiveGuild(effectiveGuildId)
  }, [effectiveGuildId, setActiveGuild])

  useEffect(() => {
    setActiveChannel(activeChannelId)
  }, [activeChannelId, setActiveChannel])

  useEffect(() => {
    if (isDmMode && activeDm?.id) {
      useDmStore.getState().markRead(activeDm.id)
    }
  }, [isDmMode, activeDm?.id])

  useEffect(() => {
    if (isDmMode) {
      if (!dmsQuery.isSuccess) return
      if (dms.length === 0) {
        if (routeChannelId) {
          navigate('/app/dms', { replace: true })
        }
        return
      }
      if (activeDm && routeChannelId !== activeDm.id) {
        navigate(`/app/dms/${activeDm.id}`, { replace: true })
      }
      return
    }

    if (!guildsQuery.isSuccess) return

    if (guilds.length === 0) {
      if (routeGuildId || routeChannelId) {
        navigate('/app', { replace: true })
      }
      return
    }

    if (!activeGuildId) return

    if (channelsQuery.isSuccess) {
      if (activeChannelId) {
        if (routeGuildId !== activeGuildId || routeChannelId !== activeChannelId) {
          navigate(`/app/guilds/${activeGuildId}/channels/${activeChannelId}`, { replace: true })
        }
      } else if (routeGuildId !== activeGuildId || routeChannelId) {
        navigate(`/app/guilds/${activeGuildId}`, { replace: true })
      }
    } else if (routeGuildId !== activeGuildId) {
      navigate(`/app/guilds/${activeGuildId}`, { replace: true })
    }
  }, [
    isDmMode,
    dmsQuery.isSuccess,
    dms.length,
    activeDm,
    guildsQuery.isSuccess,
    channelsQuery.isSuccess,
    guilds.length,
    activeGuildId,
    activeChannelId,
    routeGuildId,
    routeChannelId,
    navigate,
  ])

  const createServerMutation = useMutation({
    mutationFn: async (payload: { name: string; iconUrl: string | null; iconFile?: File | null }) => {
      const created = await guildApi.createGuild({
        name: payload.name,
        iconUrl: payload.iconUrl,
      })
      if (payload.iconFile) {
        return guildApi.uploadGuildIcon(created.id, payload.iconFile)
      }
      return created
    },
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['guilds'] })
      setMobileNavOpen(false)
      navigate(`/app/guilds/${created.id}`)
    },
  })

  const editServerMutation = useMutation({
    mutationFn: ({ guildId, payload }: { guildId: string; payload: { name: string; iconUrl: string | null } }) =>
      guildApi.updateGuild(guildId, payload),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['guilds'] })
    },
  })

  async function handleUploadGuildIcon(guildId: string, file: File) {
    const updated = await guildApi.uploadGuildIcon(guildId, file)
    await queryClient.invalidateQueries({ queryKey: ['guilds'] })
    return updated
  }

  const joinServerMutation = useMutation({
    mutationFn: (code: string) => guildApi.acceptInvite(code),
    onSuccess: async (joined) => {
      await queryClient.invalidateQueries({ queryKey: ['guilds'] })
      await queryClient.invalidateQueries({ queryKey: ['members', joined.id] })
      setMobileNavOpen(false)
      navigate(`/app/guilds/${joined.id}`)
    },
  })

  const createInviteMutation = useMutation({
    mutationFn: ({
      guildId,
      payload,
    }: {
      guildId: string
      payload: { maxUses: number | null; expiresInHours: number | null }
    }) => guildApi.createInvite(guildId, payload),
  })

  const createChannelMutation = useMutation({
    mutationFn: ({
      guildId,
      payload,
    }: {
      guildId: string
      payload: { name: string; type?: number; topic: string | null }
    }) => channelApi.createChannel(guildId, payload),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: ['channels', created.guildId] })
      setMobileNavOpen(false)
      navigate(`/app/guilds/${created.guildId}/channels/${created.id}`)
    },
  })

  const editChannelMutation = useMutation({
    mutationFn: ({ channelId, payload }: { channelId: string; payload: { name: string; topic: string | null } }) =>
      channelApi.updateChannel(channelId, payload),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: ['channels', updated.guildId] })
    },
  })

  const deleteChannelMutation = useMutation({
    mutationFn: (channel: Channel) => channelApi.deleteChannel(channel.id),
    onSuccess: async (_, deleted) => {
      if (deleted.guildId) {
        useVoiceStore.getState().clearChannel(deleted.guildId, deleted.id)
      }
      if (useVoiceStore.getState().activeChannelId === deleted.id) {
        voiceManager.leave({ sendFrame: false })
      }
      const remaining = channels.filter((c) => c.id !== deleted.id)
      await queryClient.invalidateQueries({ queryKey: ['channels', deleted.guildId] })
      if (activeChannelId === deleted.id) {
        const nextChannel =
          remaining.find((c) => c.name === 'general') ??
          remaining.find((c) => c.type !== 1) ??
          remaining[0]
        if (nextChannel) {
          navigate(`/app/guilds/${deleted.guildId}/channels/${nextChannel.id}`, { replace: true })
        } else {
          navigate(`/app/guilds/${deleted.guildId}`, { replace: true })
        }
      }
    },
  })

  const leaveGuildMutation = useMutation({
    mutationFn: (guildId: string) => guildApi.leaveGuild(guildId),
    onSuccess: async (_, leftGuildId) => {
      useVoiceStore.getState().clearGuild(leftGuildId)
      if (useVoiceStore.getState().activeGuildId === leftGuildId) {
        voiceManager.leave({ sendFrame: false })
      }
      queryClient.removeQueries({ queryKey: ['channels', leftGuildId] })
      queryClient.removeQueries({ queryKey: ['members', leftGuildId] })
      queryClient.removeQueries({ queryKey: ['voice-states', leftGuildId] })
      await queryClient.invalidateQueries({ queryKey: ['guilds'] })
      const nextGuild = guilds.find((g) => g.id !== leftGuildId)
      navigate(nextGuild ? `/app/guilds/${nextGuild.id}` : '/app', { replace: true })
    },
  })

  const deleteGuildMutation = useMutation({
    mutationFn: (guildId: string) => guildApi.deleteGuild(guildId),
    onSuccess: async (_, deletedGuildId) => {
      useVoiceStore.getState().clearGuild(deletedGuildId)
      if (useVoiceStore.getState().activeGuildId === deletedGuildId) {
        voiceManager.leave({ sendFrame: false })
      }
      queryClient.removeQueries({ queryKey: ['channels', deletedGuildId] })
      queryClient.removeQueries({ queryKey: ['members', deletedGuildId] })
      queryClient.removeQueries({ queryKey: ['voice-states', deletedGuildId] })
      await queryClient.invalidateQueries({ queryKey: ['guilds'] })
      const nextGuild = guilds.find((g) => g.id !== deletedGuildId)
      navigate(nextGuild ? `/app/guilds/${nextGuild.id}` : '/app', { replace: true })
    },
  })

  const [updatingRoleUserId, setUpdatingRoleUserId] = useState<string | null>(null)

  const updateMemberRoleMutation = useMutation({
    mutationFn: ({
      guildId,
      userId,
      role,
    }: {
      guildId: string
      userId: string
      role: GuildRole
    }) => guildApi.updateMemberRole(guildId, userId, { role }),
    onSuccess: async (_, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['members', vars.guildId] }),
        queryClient.invalidateQueries({ queryKey: ['guilds'] }),
      ])
    },
  })

  async function handleRequestMemberRole(member: GuildMember, targetRole: GuildRole) {
    if (!activeGuild) return
    setRoleUpdateError(null)

    if (targetRole === 'owner') {
      setConfirmState({
        kind: 'transfer-ownership',
        guildId: activeGuild.id,
        guildName: activeGuild.name,
        member,
      })
      return
    }

    setUpdatingRoleUserId(member.userId)
    try {
      await updateMemberRoleMutation.mutateAsync({
        guildId: activeGuild.id,
        userId: member.userId,
        role: targetRole,
      })
    } catch (err) {
      setRoleUpdateError(formatWorkspaceError(err))
    } finally {
      setUpdatingRoleUserId((prev) => (prev === member.userId ? null : prev))
    }
  }

  function handleSelectSearchResult(channelId: string, messageId: string) {
    if (!activeGuildId) return
    setHighlightState({ channelId, messageId })
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current)
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightState(null)
    }, 2800)
    if (activeChannelId !== channelId) {
      navigate(`/app/guilds/${activeGuildId}/channels/${channelId}`)
    }
  }

  async function handleLogout() {
    voiceManager.leave({ sendFrame: true })
    gatewayClient.disconnect()
    await logout()
    queryClient.clear()
    resetWorkspace()
    useDmStore.getState().clearAll()
    useVoiceStore.getState().clearAll()
    navigate('/login', { replace: true })
  }

  function openVoiceStage(guildId: string, channelId: string) {
    setMobileNavOpen(false)
    navigate(`/app/guilds/${guildId}/channels/${channelId}`)
  }

  function closeMobileNavAndRestore() {
    setMobileNavOpen(false)
    mobileNavTriggerRef.current?.focus()
  }

  function closeMembersAndRestore() {
    setMobileMembersOpen(false)
    membersTriggerRef.current?.focus()
  }

  const isMembersVisible = isWideDesktop ? showMembers : mobileMembersOpen
  const showDesktopNav = !isMobileNavViewport && !sidebarCollapsed

  const navContent = (isDrawer: boolean) => (
    <>
      <ServerBar
        guilds={guilds}
        activeGuildId={effectiveGuildId}
        isDmMode={isDmMode}
        dmUnreadCount={dmUnreadCount}
        onSelectDms={() => {
          navigate('/app/dms')
          if (isDrawer) setMobileNavOpen(false)
        }}
        onSelectGuild={(guildId) => {
          navigate(`/app/guilds/${guildId}`)
          if (isDrawer) setMobileNavOpen(false)
        }}
        onOpenCreateServer={() => {
          if (isDrawer) setMobileNavOpen(false)
          setCreateServerOpen(true)
        }}
        onOpenJoinServer={() => {
          if (isDrawer) setMobileNavOpen(false)
          setJoinServerOpen(true)
        }}
      />

      {isDmMode ? (
        <DirectMessageSidebar
          user={user}
          dms={dms}
          activeChannelId={activeChannelId}
          unreadByChannel={unreadByChannel}
          isLoadingDms={dmsQuery.isLoading}
          dmsError={dmsQuery.isError}
          onRetryDms={() => void dmsQuery.refetch()}
          onSelectDm={(dmChannelId) => {
            useDmStore.getState().markRead(dmChannelId)
            navigate(`/app/dms/${dmChannelId}`)
            if (isDrawer) setMobileNavOpen(false)
          }}
          onOpenStartDm={() => {
            if (isDrawer) setMobileNavOpen(false)
            setStartDmOpen(true)
          }}
          onOpenSettings={() => {
            if (isDrawer) setMobileNavOpen(false)
            setSettingsOpen(true)
          }}
          onOpenVoiceStage={openVoiceStage}
          onLogout={handleLogout}
          onCloseMobileNav={isDrawer ? closeMobileNavAndRestore : undefined}
        />
      ) : (
        <ChannelSidebar
          user={user}
          activeGuild={activeGuild}
          role={currentRole}
          channels={channels}
          activeChannelId={activeChannelId}
          isLoadingChannels={channelsQuery.isLoading}
          channelsError={channelsQuery.isError}
          onRetryChannels={() => void channelsQuery.refetch()}
          onSelectChannel={(channel) => {
            if (activeGuildId) {
              navigate(`/app/guilds/${activeGuildId}/channels/${channel.id}`)
              if (channel.type === 1 && user) {
                void voiceManager.join(activeGuildId, channel.id, channel.name, user.id)
              }
              if (isDrawer) setMobileNavOpen(false)
            }
          }}
          onOpenCreateChannel={(defaultType = 0) => {
            if (isDrawer) setMobileNavOpen(false)
            setChannelModal({ mode: 'create', channel: null, defaultType })
          }}
          onOpenEditChannel={(channel) => {
            if (isDrawer) setMobileNavOpen(false)
            setChannelModal({ mode: 'edit', channel })
          }}
          onOpenDeleteChannel={(channel) => {
            if (isDrawer) setMobileNavOpen(false)
            setConfirmState({ kind: 'delete-channel', channel })
          }}
          onOpenInvite={() => {
            if (isDrawer) setMobileNavOpen(false)
            setInviteOpen(true)
          }}
          onOpenEditServer={() => {
            if (isDrawer) setMobileNavOpen(false)
            setEditServerOpen(true)
          }}
          onOpenLeaveServer={() => {
            if (activeGuild) {
              if (isDrawer) setMobileNavOpen(false)
              setConfirmState({ kind: 'leave-guild', guildId: activeGuild.id, guildName: activeGuild.name })
            }
          }}
          onOpenDeleteServer={() => {
            if (activeGuild) {
              if (isDrawer) setMobileNavOpen(false)
              setConfirmState({ kind: 'delete-guild', guildId: activeGuild.id, guildName: activeGuild.name })
            }
          }}
          onOpenSettings={() => {
            if (isDrawer) setMobileNavOpen(false)
            setSettingsOpen(true)
          }}
          onOpenVoiceStage={openVoiceStage}
          onLogout={handleLogout}
          onCloseMobileNav={isDrawer ? closeMobileNavAndRestore : undefined}
        />
      )}
    </>
  )

  return (
    <div className="ws-shell-wrap">
      <a href="#main-content" className="skip-link">
        Chuyển đến nội dung chính
      </a>

      {gatewayStatus === 'reconnecting' && (
        <div className="ws-connection-banner" role="status" aria-live="polite">
          Mất kết nối realtime. Đang tự động kết nối lại và đồng bộ tin nhắn...
        </div>
      )}

      <div className="ws-shell">
        {showDesktopNav && navContent(false)}

        {isMobileNavViewport && mobileNavOpen && (
          <>
            <div
              className="ws-drawer-backdrop"
              role="presentation"
              onMouseDown={closeMobileNavAndRestore}
            />
            <div
              ref={navDrawerRef}
              className="ws-nav-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={isDmMode ? 'Điều hướng tin nhắn trực tiếp' : 'Điều hướng máy chủ và kênh'}
            >
              {navContent(true)}
            </div>
          </>
        )}

        <ChatArea
          currentUser={user}
          activeGuild={activeGuild}
          activeChannel={activeChannel}
          isDmMode={isDmMode}
          activeDm={activeDm}
          isLoadingDms={dmsQuery.isLoading}
          dmsError={dmsQuery.isError}
          onRetryDms={() => void dmsQuery.refetch()}
          onOpenStartDm={() => setStartDmOpen(true)}
          role={currentRole}
          members={members}
          isLoadingGuilds={guildsQuery.isLoading}
          guildsError={guildsQuery.isError}
          onRetryGuilds={() => void guildsQuery.refetch()}
          isLoadingMembers={membersQuery.isLoading}
          membersError={membersQuery.isError}
          onRetryMembers={() => void membersQuery.refetch()}
          gatewayStatus={gatewayStatus}
          isMobileNavViewport={isMobileNavViewport}
          isWideDesktop={isWideDesktop}
          sidebarCollapsed={sidebarCollapsed}
          mobileNavOpen={mobileNavOpen}
          isMembersVisible={isMembersVisible}
          mobileNavTriggerRef={mobileNavTriggerRef}
          membersTriggerRef={membersTriggerRef}
          composerInputRef={composerInputRef}
          onToggleSidebar={toggleSidebar}
          onToggleMobileNav={() => {
            setMobileMembersOpen(false)
            setMobileNavOpen((prev) => !prev)
          }}
          onToggleMembers={() => {
            if (isWideDesktop) {
              toggleMembers()
            } else {
              setMobileNavOpen(false)
              setMobileMembersOpen((prev) => !prev)
            }
          }}
          onCloseMembersDrawer={closeMembersAndRestore}
          onOpenCreateServer={() => setCreateServerOpen(true)}
          onOpenJoinServer={() => setJoinServerOpen(true)}
          onOpenInvite={() => setInviteOpen(true)}
          onOpenSearch={() => setSearchOpen(true)}
          onOpenCreateChannel={() => setChannelModal({ mode: 'create', channel: null, defaultType: 0 })}
          onOpenEditChannel={(channel) => setChannelModal({ mode: 'edit', channel })}
          highlightMessageId={
            highlightState && activeChannelId && highlightState.channelId === activeChannelId
              ? highlightState.messageId
              : null
          }
          onUpdateMemberRole={(member, targetRole) => {
            void handleRequestMemberRole(member, targetRole)
          }}
          updatingRoleUserId={updatingRoleUserId}
          roleUpdateError={roleUpdateError}
        />

        <CreateServerModal
          open={createServerOpen}
          isPending={createServerMutation.isPending}
          onClose={() => setCreateServerOpen(false)}
          onSubmit={async (payload) => {
            await createServerMutation.mutateAsync(payload)
          }}
        />

        <EditServerModal
          open={editServerOpen}
          guild={activeGuild}
          isPending={editServerMutation.isPending}
          onClose={() => setEditServerOpen(false)}
          onSubmit={async (guildId, payload) => {
            await editServerMutation.mutateAsync({ guildId, payload })
          }}
          onUploadIcon={handleUploadGuildIcon}
        />

        <JoinServerModal
          open={joinServerOpen}
          isPending={joinServerMutation.isPending}
          onClose={() => setJoinServerOpen(false)}
          onSubmit={async (code) => {
            await joinServerMutation.mutateAsync(code)
          }}
        />

        <CreateInviteModal
          open={inviteOpen}
          guild={activeGuild}
          isPending={createInviteMutation.isPending}
          onClose={() => setInviteOpen(false)}
          onGenerate={(guildId, payload) => createInviteMutation.mutateAsync({ guildId, payload })}
        />

        <ChannelFormModal
          open={channelModal !== null}
          mode={channelModal?.mode ?? 'create'}
          defaultType={channelModal?.mode === 'create' ? channelModal.defaultType : 0}
          channel={channelModal?.channel ?? null}
          isPending={createChannelMutation.isPending || editChannelMutation.isPending}
          onClose={() => setChannelModal(null)}
          onSubmit={async (payload) => {
            if (!channelModal) return
            if (channelModal.mode === 'create' && activeGuildId) {
              await createChannelMutation.mutateAsync({ guildId: activeGuildId, payload })
            } else if (channelModal.mode === 'edit' && channelModal.channel) {
              await editChannelMutation.mutateAsync({ channelId: channelModal.channel.id, payload })
            }
          }}
        />

        <ConfirmActionModal
          open={confirmState !== null}
          title={
            confirmState?.kind === 'delete-channel'
              ? `Xóa kênh #${confirmState.channel.name}`
              : confirmState?.kind === 'leave-guild'
                ? `Rời khỏi ${confirmState.guildName}`
                : confirmState?.kind === 'delete-guild'
                  ? `Xóa server ${confirmState.guildName}`
                  : confirmState?.kind === 'transfer-ownership'
                    ? `Chuyển quyền Owner cho ${confirmState.member.user.displayName}`
                    : ''
          }
          description={
            confirmState?.kind === 'delete-channel'
              ? `Bạn có chắc muốn xóa kênh #${confirmState.channel.name}? Hành động này sẽ xóa toàn bộ lịch sử kênh.`
              : confirmState?.kind === 'leave-guild'
                ? `Bạn sẽ rời khỏi server "${confirmState.guildName}" và cần mã mời mới nếu muốn tham gia lại.`
                : confirmState?.kind === 'delete-guild'
                  ? `Bạn có chắc muốn xóa vĩnh viễn server "${confirmState.guildName}"? Mọi kênh và thành viên đều bị xóa.`
                  : confirmState?.kind === 'transfer-ownership'
                    ? `Bạn sẽ chuyển toàn bộ quyền sở hữu server "${confirmState.guildName}" cho @${confirmState.member.user.username} và chuyển xuống vai trò Admin.`
                    : ''
          }
          confirmLabel={
            confirmState?.kind === 'leave-guild'
              ? 'Rời server'
              : confirmState?.kind === 'transfer-ownership'
                ? 'Chuyển quyền Owner'
                : 'Xác nhận xóa'
          }
          isPending={
            deleteChannelMutation.isPending ||
            leaveGuildMutation.isPending ||
            deleteGuildMutation.isPending ||
            updateMemberRoleMutation.isPending
          }
          onClose={() => setConfirmState(null)}
          onConfirm={async () => {
            if (!confirmState) return
            if (confirmState.kind === 'delete-channel') {
              await deleteChannelMutation.mutateAsync(confirmState.channel)
            } else if (confirmState.kind === 'leave-guild') {
              await leaveGuildMutation.mutateAsync(confirmState.guildId)
            } else if (confirmState.kind === 'delete-guild') {
              await deleteGuildMutation.mutateAsync(confirmState.guildId)
            } else if (confirmState.kind === 'transfer-ownership') {
              await updateMemberRoleMutation.mutateAsync({
                guildId: confirmState.guildId,
                userId: confirmState.member.userId,
                role: 'owner',
              })
            }
          }}
        />

        {!isDmMode && activeGuild && (
          <SearchMessagesModal
            key={activeGuild.id}
            open={searchOpen}
            guildId={activeGuild.id}
            guildName={activeGuild.name}
            channels={channels}
            onClose={() => setSearchOpen(false)}
            onSelectResult={handleSelectSearchResult}
          />
        )}

        <StartDmModal
          open={startDmOpen}
          onClose={() => setStartDmOpen(false)}
          onOpenedDm={(dm) => {
            setMobileNavOpen(false)
            navigate(`/app/dms/${dm.id}`)
          }}
        />

        <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      </div>
    </div>
  )
}
