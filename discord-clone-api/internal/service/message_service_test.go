package service

import (
	"bytes"
	"context"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/pkg/idgen"
)

type stubMessageRepo struct {
	mu        sync.RWMutex
	messages  map[uuid.UUID]domain.Message
	reactions map[uuid.UUID]map[string]map[uuid.UUID]struct{}
	users     map[uuid.UUID]domain.User
	channels  map[uuid.UUID]domain.Channel
}

func newStubMessageRepo(users map[uuid.UUID]domain.User) *stubMessageRepo {
	return &stubMessageRepo{
		messages:  make(map[uuid.UUID]domain.Message),
		reactions: make(map[uuid.UUID]map[string]map[uuid.UUID]struct{}),
		users:     users,
		channels:  make(map[uuid.UUID]domain.Channel),
	}
}

func (r *stubMessageRepo) Create(_ context.Context, msg *domain.Message) (*domain.Message, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	u := r.users[msg.AuthorID]
	stored := *msg
	stored.CreatedAt = time.Now().UTC()
	stored.Author = domain.MessageAuthor{
		ID:          msg.AuthorID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		AvatarURL:   u.AvatarURL,
	}
	if msg.ReplyToID != nil {
		if parent, ok := r.messages[*msg.ReplyToID]; ok {
			stored.ReplyTo = &domain.MessageReplyRef{
				ID:             parent.ID,
				AuthorID:       parent.AuthorID,
				AuthorUsername: parent.Author.Username,
				DisplayName:    parent.Author.DisplayName,
				Content:        parent.Content,
				Deleted:        parent.DeletedAt != nil,
			}
		}
	}
	r.messages[stored.ID] = stored
	cp := stored
	return &cp, nil
}

func (r *stubMessageRepo) ListByChannel(_ context.Context, channelID uuid.UUID, before *uuid.UUID, limit int) ([]domain.Message, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	out := make([]domain.Message, 0)
	for _, m := range r.messages {
		if m.ChannelID != channelID || m.DeletedAt != nil {
			continue
		}
		if before != nil && bytes.Compare(m.ID[:], (*before)[:]) >= 0 {
			continue
		}
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		return bytes.Compare(out[i].ID[:], out[j].ID[:]) > 0
	})
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (r *stubMessageRepo) SearchByGuild(_ context.Context, params domain.SearchMessagesParams) ([]domain.MessageSearchResult, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	terms := strings.Fields(strings.ToLower(params.Query))
	out := make([]domain.MessageSearchResult, 0)
	for _, m := range r.messages {
		if m.DeletedAt != nil {
			continue
		}
		ch, ok := r.channels[m.ChannelID]
		if !ok || ch.GuildID == nil || *ch.GuildID != params.GuildID {
			continue
		}
		if params.ChannelID != nil && m.ChannelID != *params.ChannelID {
			continue
		}
		lowerContent := strings.ToLower(m.Content)
		matched := len(terms) > 0
		for _, term := range terms {
			if !strings.Contains(lowerContent, term) {
				matched = false
				break
			}
		}
		if matched {
			out = append(out, domain.MessageSearchResult{
				Message:     m,
				ChannelName: ch.Name,
			})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return bytes.Compare(out[i].Message.ID[:], out[j].Message.ID[:]) > 0
	})
	if len(out) > params.Limit {
		out = out[:params.Limit]
	}
	return out, nil
}

func (r *stubMessageRepo) GetByID(_ context.Context, messageID uuid.UUID) (*domain.Message, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()

	m, ok := r.messages[messageID]
	if !ok || m.DeletedAt != nil {
		return nil, domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}
	cp := m
	return &cp, nil
}

func (r *stubMessageRepo) UpdateContent(_ context.Context, messageID uuid.UUID, content string) (*domain.Message, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	m, ok := r.messages[messageID]
	if !ok || m.DeletedAt != nil {
		return nil, domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}
	now := time.Now().UTC()
	m.Content = content
	m.EditedAt = &now
	r.messages[messageID] = m
	cp := m
	return &cp, nil
}

func (r *stubMessageRepo) SoftDelete(_ context.Context, messageID uuid.UUID) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	m, ok := r.messages[messageID]
	if !ok || m.DeletedAt != nil {
		return domain.NewError(domain.ErrNotFound, "MESSAGE_NOT_FOUND", "message not found")
	}
	now := time.Now().UTC()
	m.DeletedAt = &now
	r.messages[messageID] = m
	return nil
}

func (r *stubMessageRepo) AddReaction(_ context.Context, messageID, userID uuid.UUID, emoji string) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	byEmoji, ok := r.reactions[messageID]
	if !ok {
		byEmoji = make(map[string]map[uuid.UUID]struct{})
		r.reactions[messageID] = byEmoji
	}
	usersSet, ok := byEmoji[emoji]
	if !ok {
		usersSet = make(map[uuid.UUID]struct{})
		byEmoji[emoji] = usersSet
	}
	if _, exists := usersSet[userID]; exists {
		return false, nil
	}
	usersSet[userID] = struct{}{}
	return true, nil
}

func (r *stubMessageRepo) RemoveReaction(_ context.Context, messageID, userID uuid.UUID, emoji string) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	byEmoji, ok := r.reactions[messageID]
	if !ok {
		return false, nil
	}
	usersSet, ok := byEmoji[emoji]
	if !ok {
		return false, nil
	}
	if _, exists := usersSet[userID]; !exists {
		return false, nil
	}
	delete(usersSet, userID)
	if len(usersSet) == 0 {
		delete(byEmoji, emoji)
	}
	return true, nil
}

func (r *stubMessageRepo) ListReactionsByMessages(_ context.Context, messageIDs []uuid.UUID, viewerUserID uuid.UUID) (map[uuid.UUID][]domain.MessageReactionSummary, error) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	out := make(map[uuid.UUID][]domain.MessageReactionSummary)
	for _, msgID := range messageIDs {
		byEmoji := r.reactions[msgID]
		if len(byEmoji) == 0 {
			continue
		}
		var list []domain.MessageReactionSummary
		for emoji, usersSet := range byEmoji {
			_, me := usersSet[viewerUserID]
			list = append(list, domain.MessageReactionSummary{
				Emoji: emoji,
				Count: len(usersSet),
				Me:    me,
			})
		}
		sort.Slice(list, func(i, j int) bool { return list[i].Emoji < list[j].Emoji })
		out[msgID] = list
	}
	return out, nil
}

type stubRateLimiter struct {
	mu     sync.Mutex
	counts map[string]int
}

func newStubRateLimiter() *stubRateLimiter {
	return &stubRateLimiter{counts: make(map[string]int)}
}

func (l *stubRateLimiter) Allow(_ context.Context, key string, limit int, window time.Duration) (bool, time.Duration, error) {
	l.mu.Lock()
	defer l.mu.Unlock()

	l.counts[key]++
	if l.counts[key] > limit {
		return false, window, nil
	}
	return true, 0, nil
}

type recordingMessagePublisher struct {
	mu             sync.Mutex
	created        []domain.Message
	dmCreated      []domain.Message
	dmRecipients   [][]uuid.UUID
	updated        []domain.Message
	dmUpdated      []domain.Message
	deleted        []uuid.UUID
	dmDeleted      []uuid.UUID
	reactionsAdd   []string
	dmReactionsAdd []string
	reactionsDel   []string
	dmReactionsDel []string
}

func (p *recordingMessagePublisher) PublishMessageCreate(_ context.Context, _ uuid.UUID, msg domain.Message) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.created = append(p.created, msg)
}

func (p *recordingMessagePublisher) PublishMessageUpdate(_ context.Context, _ uuid.UUID, msg domain.Message) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.updated = append(p.updated, msg)
}

func (p *recordingMessagePublisher) PublishMessageDelete(_ context.Context, _, _, messageID uuid.UUID) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.deleted = append(p.deleted, messageID)
}

func (p *recordingMessagePublisher) PublishMessageReactionAdd(_ context.Context, _, _, _, _ uuid.UUID, emoji string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.reactionsAdd = append(p.reactionsAdd, emoji)
}

func (p *recordingMessagePublisher) PublishMessageReactionRemove(_ context.Context, _, _, _, _ uuid.UUID, emoji string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.reactionsDel = append(p.reactionsDel, emoji)
}

func (p *recordingMessagePublisher) PublishDMMessageCreate(_ context.Context, recipientUserIDs []uuid.UUID, msg domain.Message) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dmCreated = append(p.dmCreated, msg)
	p.dmRecipients = append(p.dmRecipients, append([]uuid.UUID(nil), recipientUserIDs...))
}

func (p *recordingMessagePublisher) PublishDMMessageUpdate(_ context.Context, _ []uuid.UUID, msg domain.Message) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dmUpdated = append(p.dmUpdated, msg)
}

func (p *recordingMessagePublisher) PublishDMMessageDelete(_ context.Context, _ []uuid.UUID, _, messageID uuid.UUID) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dmDeleted = append(p.dmDeleted, messageID)
}

func (p *recordingMessagePublisher) PublishDMMessageReactionAdd(_ context.Context, _ []uuid.UUID, _, _, _ uuid.UUID, emoji string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dmReactionsAdd = append(p.dmReactionsAdd, emoji)
}

func (p *recordingMessagePublisher) PublishDMMessageReactionRemove(_ context.Context, _ []uuid.UUID, _, _, _ uuid.UUID, emoji string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.dmReactionsDel = append(p.dmReactionsDel, emoji)
}

func setupMessageTestEnv(t *testing.T) (
	*MessageService,
	*recordingMessagePublisher,
	uuid.UUID,
	uuid.UUID,
	uuid.UUID,
	uuid.UUID,
	uuid.UUID,
) {
	t.Helper()

	guilds := newStubGuildRepo()
	channels := newStubChannelRepo()
	guildSvc := NewGuildService(guilds, nil, nil, nil)

	ownerID, _ := idgen.NewUUIDv7()
	adminID, _ := idgen.NewUUIDv7()
	memberID, _ := idgen.NewUUIDv7()
	outsiderID, _ := idgen.NewUUIDv7()

	guilds.seedUser(ownerID, "msg_owner")
	guilds.seedUser(adminID, "msg_admin")
	guilds.seedUser(memberID, "msg_member")
	guilds.seedUser(outsiderID, "msg_outsider")

	ctx := context.Background()
	guild, err := guildSvc.CreateGuild(ctx, ownerID, CreateGuildInput{Name: "Msg Guild"})
	require.NoError(t, err)

	var channelID uuid.UUID
	for _, ch := range guilds.channels[guild.ID] {
		channels.channels[ch.ID] = ch
		channelID = ch.ID
	}
	guilds.members[guild.ID][adminID] = domain.GuildMember{GuildID: guild.ID, UserID: adminID, Role: domain.RoleAdmin}
	guilds.members[guild.ID][memberID] = domain.GuildMember{GuildID: guild.ID, UserID: memberID, Role: domain.RoleMember}

	msgRepo := newStubMessageRepo(guilds.users)
	pub := &recordingMessagePublisher{}
	svc := NewMessageService(guilds, channels, msgRepo, newStubRateLimiter(), pub, 30, 10*time.Second)

	return svc, pub, channelID, ownerID, adminID, memberID, outsiderID
}

func TestMessageService_SendValidationAndRateLimit(t *testing.T) {
	ctx := context.Background()
	svc, pub, channelID, _, _, memberID, outsiderID := setupMessageTestEnv(t)

	// Outsider blocked -> 403
	_, err := svc.SendMessage(ctx, outsiderID, channelID, SendMessageInput{Content: "hello"})
	assert.ErrorIs(t, err, domain.ErrForbidden)

	// Empty / whitespace / >2000 runes / >64 nonce -> 400
	_, err = svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: "   \n\t  "})
	assert.ErrorIs(t, err, domain.ErrValidation)

	_, err = svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: strings.Repeat("ă", 2001)})
	assert.ErrorIs(t, err, domain.ErrValidation)

	longNonce := strings.Repeat("n", 65)
	_, err = svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: "ok", Nonce: &longNonce})
	assert.ErrorIs(t, err, domain.ErrValidation)

	// 30 valid messages pass; 31st hits rate limit -> ErrRateLimited
	nonce := "nonce-1"
	first, err := svc.SendMessage(ctx, memberID, channelID, SendMessageInput{
		Content: "  Xin chào tiếng Việt  ",
		Nonce:   &nonce,
	})
	require.NoError(t, err)
	assert.Equal(t, "Xin chào tiếng Việt", first.Content)
	require.NotNil(t, first.Nonce)
	assert.Equal(t, "nonce-1", *first.Nonce)
	assert.Equal(t, "msg_member", first.Author.Username)

	for range 29 {
		_, err = svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: strings.Repeat("x", 2000)})
		require.NoError(t, err)
	}

	_, err = svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: "31st"})
	assert.ErrorIs(t, err, domain.ErrRateLimited)
	assert.Len(t, pub.created, 30)
}

func TestMessageService_ListEditAndDeleteRBAC(t *testing.T) {
	ctx := context.Background()
	svc, pub, channelID, ownerID, adminID, memberID, outsiderID := setupMessageTestEnv(t)

	// Member sends two messages, owner sends one.
	m1, err := svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: "msg 1"})
	require.NoError(t, err)
	m2, err := svc.SendMessage(ctx, memberID, channelID, SendMessageInput{Content: "msg 2"})
	require.NoError(t, err)
	m3, err := svc.SendMessage(ctx, ownerID, channelID, SendMessageInput{Content: "msg 3"})
	require.NoError(t, err)

	// List pagination & validation
	_, err = svc.ListMessages(ctx, outsiderID, channelID, ListMessagesInput{})
	assert.ErrorIs(t, err, domain.ErrForbidden)

	_, err = svc.ListMessages(ctx, memberID, channelID, ListMessagesInput{Limit: 101})
	assert.ErrorIs(t, err, domain.ErrValidation)

	page1, err := svc.ListMessages(ctx, memberID, channelID, ListMessagesInput{Limit: 2})
	require.NoError(t, err)
	require.Len(t, page1, 2)
	assert.Equal(t, m3.ID, page1[0].ID)
	assert.Equal(t, m2.ID, page1[1].ID)

	page2, err := svc.ListMessages(ctx, memberID, channelID, ListMessagesInput{Before: &page1[1].ID, Limit: 2})
	require.NoError(t, err)
	require.Len(t, page2, 1)
	assert.Equal(t, m1.ID, page2[0].ID)

	// Only author can edit
	_, err = svc.UpdateMessage(ctx, ownerID, channelID, m1.ID, UpdateMessageInput{Content: "owner edit"})
	assert.ErrorIs(t, err, domain.ErrForbidden)

	edited, err := svc.UpdateMessage(ctx, memberID, channelID, m1.ID, UpdateMessageInput{Content: "  edited content  "})
	require.NoError(t, err)
	assert.Equal(t, "edited content", edited.Content)
	require.NotNil(t, edited.EditedAt)

	// Regular member cannot delete owner's message; admin can soft-delete member's message
	err = svc.DeleteMessage(ctx, memberID, channelID, m3.ID)
	assert.ErrorIs(t, err, domain.ErrForbidden)

	require.NoError(t, svc.DeleteMessage(ctx, adminID, channelID, m2.ID))
	require.NoError(t, svc.DeleteMessage(ctx, memberID, channelID, m1.ID))

	// Soft-deleted messages disappear from ListMessages and cannot be re-deleted (404)
	remaining, err := svc.ListMessages(ctx, memberID, channelID, ListMessagesInput{})
	require.NoError(t, err)
	require.Len(t, remaining, 1)
	assert.Equal(t, m3.ID, remaining[0].ID)

	err = svc.DeleteMessage(ctx, ownerID, channelID, m2.ID)
	assert.ErrorIs(t, err, domain.ErrNotFound)
	assert.Len(t, pub.updated, 1)
	assert.Len(t, pub.deleted, 2)
}

func TestMessageService_Replies(t *testing.T) {
	ctx := context.Background()
	guilds := newStubGuildRepo()
	channels := newStubChannelRepo()
	guildSvc := NewGuildService(guilds, nil, nil, nil)
	channelSvc := NewChannelService(guilds, channels, nil)

	ownerID, _ := idgen.NewUUIDv7()
	memberID, _ := idgen.NewUUIDv7()
	guilds.seedUser(ownerID, "rep_owner")
	guilds.seedUser(memberID, "rep_member")

	guild, err := guildSvc.CreateGuild(ctx, ownerID, CreateGuildInput{Name: "Reply Guild"})
	require.NoError(t, err)

	var ch1ID uuid.UUID
	for _, ch := range guilds.channels[guild.ID] {
		channels.channels[ch.ID] = ch
		ch1ID = ch.ID
	}
	ch2, err := channelSvc.CreateChannel(ctx, ownerID, guild.ID, CreateChannelInput{Name: "other"})
	require.NoError(t, err)
	guilds.members[guild.ID][memberID] = domain.GuildMember{GuildID: guild.ID, UserID: memberID, Role: domain.RoleMember}

	msgRepo := newStubMessageRepo(guilds.users)
	pub := &recordingMessagePublisher{}
	svc := NewMessageService(guilds, channels, msgRepo, newStubRateLimiter(), pub, 30, 10*time.Second)

	parent, err := svc.SendMessage(ctx, ownerID, ch1ID, SendMessageInput{Content: "Original message"})
	require.NoError(t, err)

	// Valid reply in same channel
	reply, err := svc.SendMessage(ctx, memberID, ch1ID, SendMessageInput{
		Content:   "Reply content",
		ReplyToID: &parent.ID,
	})
	require.NoError(t, err)
	require.NotNil(t, reply.ReplyToID)
	assert.Equal(t, parent.ID, *reply.ReplyToID)
	require.NotNil(t, reply.ReplyTo)
	assert.Equal(t, "Original message", reply.ReplyTo.Content)
	assert.Equal(t, "rep_owner", reply.ReplyTo.AuthorUsername)

	// Cross-channel reply rejected
	_, err = svc.SendMessage(ctx, memberID, ch2.ID, SendMessageInput{
		Content:   "Cross channel",
		ReplyToID: &parent.ID,
	})
	assert.ErrorIs(t, err, domain.ErrValidation)

	// Non-existent parent rejected
	missingID, _ := idgen.NewUUIDv7()
	_, err = svc.SendMessage(ctx, memberID, ch1ID, SendMessageInput{
		Content:   "Missing parent",
		ReplyToID: &missingID,
	})
	assert.ErrorIs(t, err, domain.ErrNotFound)
}

func TestMessageService_Reactions(t *testing.T) {
	ctx := context.Background()
	svc, pub, channelID, ownerID, _, memberID, outsiderID := setupMessageTestEnv(t)

	msg, err := svc.SendMessage(ctx, ownerID, channelID, SendMessageInput{Content: "React here"})
	require.NoError(t, err)

	// Outsider blocked -> 403
	assert.ErrorIs(t, svc.AddReaction(ctx, outsiderID, channelID, msg.ID, "👍"), domain.ErrForbidden)

	// Invalid emoji -> 400
	assert.ErrorIs(t, svc.AddReaction(ctx, memberID, channelID, msg.ID, "   "), domain.ErrValidation)

	// Add reaction idempotently
	require.NoError(t, svc.AddReaction(ctx, memberID, channelID, msg.ID, "👍"))
	require.NoError(t, svc.AddReaction(ctx, memberID, channelID, msg.ID, "👍"))
	require.NoError(t, svc.AddReaction(ctx, ownerID, channelID, msg.ID, "👍"))
	assert.Len(t, pub.reactionsAdd, 2)

	list, err := svc.ListMessages(ctx, memberID, channelID, ListMessagesInput{})
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.Len(t, list[0].Reactions, 1)
	assert.Equal(t, "👍", list[0].Reactions[0].Emoji)
	assert.Equal(t, 2, list[0].Reactions[0].Count)
	assert.True(t, list[0].Reactions[0].Me)

	// Remove idempotently
	require.NoError(t, svc.RemoveReaction(ctx, memberID, channelID, msg.ID, "👍"))
	require.NoError(t, svc.RemoveReaction(ctx, memberID, channelID, msg.ID, "👍"))
	assert.Len(t, pub.reactionsDel, 1)

	listAfter, err := svc.ListMessages(ctx, memberID, channelID, ListMessagesInput{})
	require.NoError(t, err)
	require.Len(t, listAfter[0].Reactions, 1)
	assert.Equal(t, 1, listAfter[0].Reactions[0].Count)
	assert.False(t, listAfter[0].Reactions[0].Me)
}

func TestMessageService_SearchGuildMessages(t *testing.T) {
	ctx := context.Background()
	guilds := newStubGuildRepo()
	channels := newStubChannelRepo()
	guildSvc := NewGuildService(guilds, nil, nil, nil)
	channelSvc := NewChannelService(guilds, channels, nil)

	ownerID, _ := idgen.NewUUIDv7()
	outsiderID, _ := idgen.NewUUIDv7()
	guilds.seedUser(ownerID, "search_owner")
	guilds.seedUser(outsiderID, "search_outsider")

	guild, err := guildSvc.CreateGuild(ctx, ownerID, CreateGuildInput{Name: "Search Service Guild"})
	require.NoError(t, err)
	var ch1ID uuid.UUID
	for _, ch := range guilds.channels[guild.ID] {
		channels.channels[ch.ID] = ch
		ch1ID = ch.ID
	}
	ch2, err := channelSvc.CreateChannel(ctx, ownerID, guild.ID, CreateChannelInput{Name: "dev-chat"})
	require.NoError(t, err)

	otherGuild, err := guildSvc.CreateGuild(ctx, outsiderID, CreateGuildInput{Name: "Other Guild"})
	require.NoError(t, err)
	var otherChID uuid.UUID
	for _, ch := range guilds.channels[otherGuild.ID] {
		channels.channels[ch.ID] = ch
		otherChID = ch.ID
	}

	msgRepo := newStubMessageRepo(guilds.users)
	for id, ch := range channels.channels {
		msgRepo.channels[id] = ch
	}
	svc := NewMessageService(guilds, channels, msgRepo, newStubRateLimiter(), nil, 30, 10*time.Second)

	_, err = svc.SendMessage(ctx, ownerID, ch1ID, SendMessageInput{Content: "Lumiflux sprint planning"})
	require.NoError(t, err)
	m2, err := svc.SendMessage(ctx, ownerID, ch2.ID, SendMessageInput{Content: "Lumiflux search indexer"})
	require.NoError(t, err)
	_, err = svc.SendMessage(ctx, outsiderID, otherChID, SendMessageInput{Content: "Lumiflux outsider secret"})
	require.NoError(t, err)

	// Validation & access guards
	_, err = svc.SearchGuildMessages(ctx, outsiderID, guild.ID, nil, "Lumiflux", 0)
	assert.ErrorIs(t, err, domain.ErrForbidden)
	_, err = svc.SearchGuildMessages(ctx, ownerID, guild.ID, nil, "   ", 0)
	assert.ErrorIs(t, err, domain.ErrValidation)
	_, err = svc.SearchGuildMessages(ctx, ownerID, guild.ID, &otherChID, "Lumiflux", 0)
	assert.ErrorIs(t, err, domain.ErrNotFound)

	// Guild-wide search excludes other guilds
	all, err := svc.SearchGuildMessages(ctx, ownerID, guild.ID, nil, "Lumiflux", 0)
	require.NoError(t, err)
	require.Len(t, all, 2)
	assert.Equal(t, m2.ID, all[0].Message.ID)
	assert.Equal(t, "dev-chat", all[0].ChannelName)

	// Channel filter narrows to #dev-chat
	filtered, err := svc.SearchGuildMessages(ctx, ownerID, guild.ID, &ch2.ID, "Lumiflux", 10)
	require.NoError(t, err)
	require.Len(t, filtered, 1)
	assert.Equal(t, m2.ID, filtered[0].Message.ID)
}

func TestMessageService_ForbidsVoiceChannelMessages(t *testing.T) {
	ctx := context.Background()
	guilds := newStubGuildRepo()
	channels := newStubChannelRepo()
	guildSvc := NewGuildService(guilds, nil, nil, nil)
	channelSvc := NewChannelService(guilds, channels, nil)

	ownerID, _ := idgen.NewUUIDv7()
	guilds.seedUser(ownerID, "voice_msg_owner")
	guild, err := guildSvc.CreateGuild(ctx, ownerID, CreateGuildInput{Name: "Voice Guard Guild"})
	require.NoError(t, err)

	voiceType := domain.ChannelTypeVoice
	voiceCh, err := channelSvc.CreateChannel(ctx, ownerID, guild.ID, CreateChannelInput{Name: "voice-room", Type: &voiceType})
	require.NoError(t, err)

	svc := NewMessageService(guilds, channels, newStubMessageRepo(guilds.users), newStubRateLimiter(), nil, 30, 10*time.Second)

	_, err = svc.ListMessages(ctx, ownerID, voiceCh.ID, ListMessagesInput{})
	assert.ErrorIs(t, err, domain.ErrValidation)

	_, err = svc.SendMessage(ctx, ownerID, voiceCh.ID, SendMessageInput{Content: "should fail"})
	assert.ErrorIs(t, err, domain.ErrValidation)
}

