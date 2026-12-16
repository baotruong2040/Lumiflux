package service

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/logger"
)

const (
	defaultVoiceMaxParticipants = 16
	defaultVoiceStateTTL        = 90 * time.Second
)

// VoiceService coordinates guild voice channel membership, WebRTC peer signaling, speaking state, and cleanup.
type VoiceService struct {
	guilds          domain.GuildRepository
	channels        domain.ChannelRepository
	users           domain.UserRepository
	states          domain.VoiceStateStore
	publisher       domain.VoiceEventPublisher
	maxParticipants int
	stateTTL        time.Duration
	iceServers      []domain.ICEServer
	now             func() time.Time
}

var _ domain.VoiceLifecycleCleaner = (*VoiceService)(nil)

// BuildICEServers constructs domain ICE server entries from configured URLs and optional TURN credentials.
func BuildICEServers(urls []string, turnUsername, turnCredential string) []domain.ICEServer {
	if len(urls) == 0 {
		return nil
	}
	user := strings.TrimSpace(turnUsername)
	cred := strings.TrimSpace(turnCredential)
	out := make([]domain.ICEServer, 0, len(urls))
	for _, raw := range urls {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		srv := domain.ICEServer{URLs: []string{trimmed}}
		lower := strings.ToLower(trimmed)
		if strings.HasPrefix(lower, "turn:") || strings.HasPrefix(lower, "turns:") {
			srv.Username = user
			srv.Credential = cred
		}
		out = append(out, srv)
	}
	return out
}

// NewVoiceService constructs a VoiceService with safe defaults.
func NewVoiceService(
	guilds domain.GuildRepository,
	channels domain.ChannelRepository,
	users domain.UserRepository,
	states domain.VoiceStateStore,
	publisher domain.VoiceEventPublisher,
	maxParticipants int,
	stateTTL time.Duration,
	iceServers []domain.ICEServer,
) *VoiceService {
	if maxParticipants <= 0 {
		maxParticipants = defaultVoiceMaxParticipants
	}
	if stateTTL <= 0 {
		stateTTL = defaultVoiceStateTTL
	}
	if publisher == nil {
		publisher = domain.NoopVoiceEventPublisher{}
	}
	iceCopy := make([]domain.ICEServer, len(iceServers))
	for i, srv := range iceServers {
		urlsCopy := append([]string(nil), srv.URLs...)
		iceCopy[i] = domain.ICEServer{
			URLs:       urlsCopy,
			Username:   srv.Username,
			Credential: srv.Credential,
		}
	}
	return &VoiceService{
		guilds:          guilds,
		channels:        channels,
		users:           users,
		states:          states,
		publisher:       publisher,
		maxParticipants: maxParticipants,
		stateTTL:        stateTTL,
		iceServers:      iceCopy,
		now:             func() time.Time { return time.Now().UTC() },
	}
}

// ICEServers returns a defensive copy of the configured STUN/TURN ICE server list.
func (s *VoiceService) ICEServers() []domain.ICEServer {
	out := make([]domain.ICEServer, len(s.iceServers))
	for i, srv := range s.iceServers {
		out[i] = domain.ICEServer{
			URLs:       append([]string(nil), srv.URLs...),
			Username:   srv.Username,
			Credential: srv.Credential,
		}
	}
	return out
}

// ListGuildVoiceStates returns active voice states for guildID after verifying guild membership.
func (s *VoiceService) ListGuildVoiceStates(
	ctx context.Context,
	userID, guildID uuid.UUID,
) ([]domain.VoiceState, []domain.ICEServer, error) {
	if _, _, err := loadGuildAndMember(ctx, s.guilds, userID, guildID); err != nil {
		return nil, nil, err
	}
	states, err := s.states.ListByGuild(ctx, guildID)
	if err != nil {
		return nil, nil, err
	}
	return states, s.ICEServers(), nil
}

// JoinChannel places userID (under sessionID) into voice channelID, switching cleanly from any prior channel.
func (s *VoiceService) JoinChannel(
	ctx context.Context,
	userID, sessionID, channelID uuid.UUID,
	selfMute, selfDeaf bool,
) (*domain.VoiceJoinResult, error) {
	if userID == uuid.Nil || sessionID == uuid.Nil || channelID == uuid.Nil {
		return nil, domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "channelId and sessionId are required")
	}

	ch, err := s.channels.GetByID(ctx, channelID)
	if err != nil {
		return nil, err
	}
	if ch.Type != domain.ChannelTypeVoice || ch.GuildID == nil {
		return nil, domain.NewError(domain.ErrValidation, "INVALID_CHANNEL_TYPE", "selected channel is not a voice channel")
	}

	_, member, err := loadGuildAndMember(ctx, s.guilds, userID, *ch.GuildID)
	if err != nil {
		return nil, err
	}

	existingInChannel, err := s.states.ListByChannel(ctx, channelID)
	if err != nil {
		return nil, err
	}
	var joinedAt time.Time
	alreadyInChannel := false
	for _, st := range existingInChannel {
		if st.UserID == userID {
			alreadyInChannel = true
			joinedAt = st.JoinedAt
			break
		}
	}
	if !alreadyInChannel && len(existingInChannel) >= s.maxParticipants {
		return nil, domain.NewError(
			domain.ErrConflict,
			"VOICE_CHANNEL_FULL",
			fmt.Sprintf("voice channel reached maximum capacity of %d participants", s.maxParticipants),
		)
	}
	if joinedAt.IsZero() {
		joinedAt = s.now()
	}

	username := member.User.Username
	displayName := member.User.DisplayName
	avatarURL := member.User.AvatarURL
	if username == "" && s.users != nil {
		if u, uErr := s.users.GetByID(ctx, userID); uErr == nil && u != nil {
			username = u.Username
			if displayName == "" {
				displayName = u.DisplayName
			}
			if avatarURL == nil {
				avatarURL = u.AvatarURL
			}
		}
	}
	if displayName == "" {
		displayName = username
	}
	if member.Nickname != nil && strings.TrimSpace(*member.Nickname) != "" {
		displayName = strings.TrimSpace(*member.Nickname)
	}

	state := domain.VoiceState{
		GuildID:     *ch.GuildID,
		ChannelID:   channelID,
		UserID:      userID,
		SessionID:   sessionID,
		Username:    username,
		DisplayName: displayName,
		AvatarURL:   avatarURL,
		SelfMute:    selfMute,
		SelfDeaf:    selfDeaf,
		JoinedAt:    joinedAt,
	}

	prev, err := s.states.SetUserState(ctx, state, s.stateTTL)
	if err != nil {
		return nil, err
	}

	if prev != nil && prev.GuildID != *ch.GuildID {
		s.publisher.PublishVoiceStateUpdate(ctx, prev.GuildID, userID, nil, nil)
	}
	cid := channelID
	s.publisher.PublishVoiceStateUpdate(ctx, *ch.GuildID, userID, &cid, &state)

	participants, listErr := s.states.ListByChannel(ctx, channelID)
	if listErr != nil {
		participants = []domain.VoiceState{state}
	}

	return &domain.VoiceJoinResult{
		GuildID:      *ch.GuildID,
		ChannelID:    channelID,
		SessionID:    sessionID,
		SelfState:    state,
		Participants: participants,
		ICEServers:   s.ICEServers(),
	}, nil
}

// LeaveChannel removes userID from voice if owned by sessionID (or unconditionally when sessionID is nil).
func (s *VoiceService) LeaveChannel(ctx context.Context, userID, sessionID uuid.UUID) error {
	cur, err := s.states.GetUserState(ctx, userID)
	if err != nil || cur == nil {
		return err
	}
	if sessionID != uuid.Nil && cur.SessionID != sessionID {
		return nil
	}

	removed, err := s.states.RemoveUserState(ctx, userID)
	if err != nil || removed == nil {
		return err
	}
	s.publisher.PublishVoiceStateUpdate(ctx, removed.GuildID, userID, nil, nil)
	return nil
}

// UpdateState updates selfMute / selfDeaf for userID's active voice session.
func (s *VoiceService) UpdateState(
	ctx context.Context,
	userID, sessionID uuid.UUID,
	selfMute, selfDeaf bool,
) error {
	cur, err := s.states.GetUserState(ctx, userID)
	if err != nil {
		return err
	}
	if cur == nil {
		return domain.NewError(domain.ErrConflict, "NOT_IN_VOICE", "you are not connected to a voice channel")
	}
	if sessionID != uuid.Nil && cur.SessionID != sessionID {
		return domain.NewError(domain.ErrConflict, "SESSION_MISMATCH", "voice session is active on another connection")
	}

	cur.SelfMute = selfMute
	cur.SelfDeaf = selfDeaf
	if _, err := s.states.SetUserState(ctx, *cur, s.stateTTL); err != nil {
		return err
	}

	cid := cur.ChannelID
	s.publisher.PublishVoiceStateUpdate(ctx, cur.GuildID, userID, &cid, cur)
	return nil
}

// HandleSpeaking validates session ownership and broadcasts VOICE_SPEAKING onto the guild channel.
func (s *VoiceService) HandleSpeaking(
	ctx context.Context,
	userID, sessionID, channelID uuid.UUID,
	speaking bool,
) error {
	cur, err := s.states.GetUserState(ctx, userID)
	if err != nil {
		return err
	}
	if cur == nil {
		return domain.NewError(domain.ErrConflict, "NOT_IN_VOICE", "you are not connected to a voice channel")
	}
	if (sessionID != uuid.Nil && cur.SessionID != sessionID) || cur.ChannelID != channelID {
		return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "active voice session does not match target channel")
	}
	s.publisher.PublishVoiceSpeaking(ctx, cur.GuildID, channelID, userID, speaking)
	return nil
}

// RelaySignal validates peer co-presence inside channelID and forwards WebRTC SDP/ICE payloads.
func (s *VoiceService) RelaySignal(
	ctx context.Context,
	userID, sessionID, channelID, targetUserID uuid.UUID,
	signalType string,
	sdp *string,
	candidate json.RawMessage,
) error {
	if targetUserID == uuid.Nil || targetUserID == userID {
		return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "targetUserId must reference another peer")
	}
	switch signalType {
	case "offer", "answer":
		if sdp == nil || strings.TrimSpace(*sdp) == "" {
			return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "sdp payload is required for offer or answer")
		}
	case "candidate":
		if len(bytes.TrimSpace(candidate)) == 0 {
			return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "candidate payload is required for ICE candidates")
		}
	default:
		return domain.NewError(domain.ErrValidation, "VALIDATION_ERROR", "signal type must be offer, answer, or candidate")
	}

	sender, err := s.states.GetUserState(ctx, userID)
	if err != nil {
		return err
	}
	if sender == nil || sender.ChannelID != channelID || (sessionID != uuid.Nil && sender.SessionID != sessionID) {
		return domain.NewError(domain.ErrForbidden, "FORBIDDEN", "sender is not active in the target voice channel")
	}

	target, err := s.states.GetUserState(ctx, targetUserID)
	if err != nil {
		return err
	}
	if target == nil || target.ChannelID != channelID {
		return domain.NewError(domain.ErrNotFound, "PEER_NOT_IN_CHANNEL", "target user is not connected to this voice channel")
	}

	s.publisher.PublishVoiceSignal(ctx, domain.VoiceSignal{
		GuildID:       sender.GuildID,
		ChannelID:     channelID,
		FromUserID:    userID,
		FromSessionID: sender.SessionID,
		ToUserID:      targetUserID,
		ToSessionID:   target.SessionID,
		Type:          signalType,
		SDP:           sdp,
		Candidate:     candidate,
	})
	return nil
}

// HandleHeartbeat extends Redis voice TTL when sessionID owns userID's active voice session.
func (s *VoiceService) HandleHeartbeat(ctx context.Context, userID, sessionID uuid.UUID) {
	if s.states == nil || userID == uuid.Nil {
		return
	}
	cur, err := s.states.GetUserState(ctx, userID)
	if err != nil {
		logger.FromContext(ctx).Warn("failed to load voice state on heartbeat", "user_id", userID, "err", err)
		return
	}
	if cur == nil || (sessionID != uuid.Nil && cur.SessionID != sessionID) {
		return
	}
	if err := s.states.RefreshUserStateTTL(ctx, *cur, s.stateTTL); err != nil {
		logger.FromContext(ctx).Warn("failed to refresh voice state TTL", "user_id", userID, "err", err)
	}
}

// HandleSessionDisconnect clears voice occupancy only if the disconnected socket owns the active voice session.
func (s *VoiceService) HandleSessionDisconnect(ctx context.Context, userID, sessionID uuid.UUID) {
	if s.states == nil || userID == uuid.Nil || sessionID == uuid.Nil {
		return
	}
	cur, err := s.states.GetUserState(ctx, userID)
	if err != nil {
		logger.FromContext(ctx).Warn("failed to read voice state on disconnect", "user_id", userID, "err", err)
		return
	}
	if cur == nil || cur.SessionID != sessionID {
		return
	}
	removed, err := s.states.RemoveUserState(ctx, userID)
	if err != nil {
		logger.FromContext(ctx).Warn("failed to remove voice state on disconnect", "user_id", userID, "err", err)
		return
	}
	if removed != nil {
		s.publisher.PublishVoiceStateUpdate(ctx, removed.GuildID, userID, nil, nil)
	}
}

// HandleChannelDelete evicts participants of a deleted voice channel and notifies guild members.
func (s *VoiceService) HandleChannelDelete(ctx context.Context, guildID, channelID uuid.UUID) {
	if s.states == nil {
		return
	}
	evicted, err := s.states.RemoveChannelStates(ctx, guildID, channelID)
	if err != nil {
		logger.FromContext(ctx).Warn("failed to clear voice states for deleted channel", "channel_id", channelID, "err", err)
		return
	}
	for _, st := range evicted {
		s.publisher.PublishVoiceStateUpdate(ctx, guildID, st.UserID, nil, nil)
	}
}

// HandleGuildDelete evicts all voice states belonging to a deleted guild.
func (s *VoiceService) HandleGuildDelete(ctx context.Context, guildID uuid.UUID) {
	if s.states == nil {
		return
	}
	evicted, err := s.states.RemoveGuildStates(ctx, guildID)
	if err != nil {
		logger.FromContext(ctx).Warn("failed to clear voice states for deleted guild", "guild_id", guildID, "err", err)
		return
	}
	for _, st := range evicted {
		s.publisher.PublishVoiceStateUpdate(ctx, guildID, st.UserID, nil, nil)
	}
}

// HandleGuildMemberRemove clears voice occupancy if a departing member was inside guildID's voice rooms.
func (s *VoiceService) HandleGuildMemberRemove(ctx context.Context, guildID, userID uuid.UUID) {
	if s.states == nil {
		return
	}
	cur, err := s.states.GetUserState(ctx, userID)
	if err != nil || cur == nil || cur.GuildID != guildID {
		return
	}
	removed, err := s.states.RemoveUserState(ctx, userID)
	if err != nil || removed == nil {
		return
	}
	s.publisher.PublishVoiceStateUpdate(ctx, guildID, userID, nil, nil)
}
