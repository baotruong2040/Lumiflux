package gateway

import (
	"context"
	"encoding/json"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

const defaultHeartbeatInterval = 25 * time.Second

// HubStats provides a snapshot of active connections and map cardinalities for diagnostics/tests.
type HubStats struct {
	Clients int
	Users   int
	Guilds  int
}

const (
	guildPubSubPrefix = "guild:"
	userPubSubPrefix  = "user:"
)

type registerResult struct {
	ok            bool
	addedChannels []string
	readyFrame    []byte
}

type registerReq struct {
	client *Client
	reply  chan registerResult
}

type broadcastAction uint8

const (
	broadcastOnly broadcastAction = iota
	broadcastThenRemoveGuild
	unsubscribeThenBroadcast
	subscribeThenBroadcast
	broadcastToUser
)

type broadcastMsg struct {
	guildID uuid.UUID
	userID  uuid.UUID
	frame   []byte
	action  broadcastAction
}

type clientFrame struct {
	client *Client
	frame  []byte
}

// Hub implements a single-goroutine Actor managing WebSocket clients, user sessions, and guild subscriptions.
// Implements domain.GuildSubscriptionManager (ADR-007).
type Hub struct {
	clients           map[*Client]struct{}
	users             map[uuid.UUID]map[*Client]struct{}
	guilds            map[uuid.UUID]map[*Client]struct{}
	registerCh        chan registerReq
	unregisterCh      chan *Client
	broadcastCh       chan broadcastMsg
	directCh          chan clientFrame
	cmdCh             chan func()
	hookCh            chan func()
	done              chan struct{}
	pumpWG            sync.WaitGroup
	hookWG            sync.WaitGroup
	heartbeatInterval time.Duration
	log               *slog.Logger
	hookMu            sync.RWMutex
	onUserOnline      func(userID uuid.UUID, guildIDs []uuid.UUID)
	onUserOffline     func(userID uuid.UUID, guildIDs []uuid.UUID)
	onHeartbeat       func(userID uuid.UUID)
	onTypingStart     func(client *Client, data json.RawMessage)
	onVoiceHeartbeat  func(userID, sessionID uuid.UUID)
	onVoiceDisconnect func(userID, sessionID uuid.UUID)
	onVoiceEvent      func(client *Client, eventType string, data json.RawMessage)
	onChannelsAdded   func(channels []string)
	onChannelsRemoved func(channels []string)
}

var _ domain.GuildSubscriptionManager = (*Hub)(nil)

// NewHub tạo Hub actor chưa khởi chạy; cần gọi Run(ctx) trên một goroutine riêng trước khi đăng ký client.
func NewHub(heartbeatInterval time.Duration, log *slog.Logger) *Hub {
	if heartbeatInterval <= 0 {
		heartbeatInterval = defaultHeartbeatInterval
	}
	if log == nil {
		log = slog.Default()
	}
	return &Hub{
		clients:           make(map[*Client]struct{}),
		users:             make(map[uuid.UUID]map[*Client]struct{}),
		guilds:            make(map[uuid.UUID]map[*Client]struct{}),
		registerCh:        make(chan registerReq, 64),
		unregisterCh:      make(chan *Client, 64),
		broadcastCh:       make(chan broadcastMsg, 256),
		directCh:          make(chan clientFrame, 128),
		cmdCh:             make(chan func(), 64),
		hookCh:            make(chan func(), 512),
		done:              make(chan struct{}),
		heartbeatInterval: heartbeatInterval,
		log:               log,
	}
}

// SetOnlineHook đăng ký callback chạy bất đồng bộ khi user mở phiên WebSocket đầu tiên.
func (h *Hub) SetOnlineHook(fn func(userID uuid.UUID, guildIDs []uuid.UUID)) {
	h.hookMu.Lock()
	h.onUserOnline = fn
	h.hookMu.Unlock()
}

// SetOfflineHook đăng ký callback chạy bất đồng bộ khi phiên WebSocket cuối cùng của user đóng.
func (h *Hub) SetOfflineHook(fn func(userID uuid.UUID, guildIDs []uuid.UUID)) {
	h.hookMu.Lock()
	h.onUserOffline = fn
	h.hookMu.Unlock()
}

// SetHeartbeatHook đăng ký callback tùy chọn mỗi khi client gửi HEARTBEAT.
func (h *Hub) SetHeartbeatHook(fn func(userID uuid.UUID)) {
	h.hookMu.Lock()
	h.onHeartbeat = fn
	h.hookMu.Unlock()
}

// SetTypingHook đăng ký callback tùy chọn khi client gửi TYPING_START.
func (h *Hub) SetTypingHook(fn func(client *Client, data json.RawMessage)) {
	h.hookMu.Lock()
	h.onTypingStart = fn
	h.hookMu.Unlock()
}

// SetVoiceHeartbeatHook đăng ký callback gia hạn TTL trạng thái voice theo HEARTBEAT.
func (h *Hub) SetVoiceHeartbeatHook(fn func(userID, sessionID uuid.UUID)) {
	h.hookMu.Lock()
	h.onVoiceHeartbeat = fn
	h.hookMu.Unlock()
}

// SetVoiceDisconnectHook đăng ký callback dọn trạng thái voice nếu socket bị ngắt đang giữ phiên thoại.
func (h *Hub) SetVoiceDisconnectHook(fn func(userID, sessionID uuid.UUID)) {
	h.hookMu.Lock()
	h.onVoiceDisconnect = fn
	h.hookMu.Unlock()
}

// SetVoiceEventHook đăng ký callback xử lý các frame VOICE_* từ client.
func (h *Hub) SetVoiceEventHook(fn func(client *Client, eventType string, data json.RawMessage)) {
	h.hookMu.Lock()
	h.onVoiceEvent = fn
	h.hookMu.Unlock()
}

// SetChannelHooks đăng ký callback khi số client nội bộ theo dõi kênh Redis chuyển 0->1 hoặc 1->0.
func (h *Hub) SetChannelHooks(onAdded func(channels []string), onRemoved func(channels []string)) {
	h.hookMu.Lock()
	h.onChannelsAdded = onAdded
	h.onChannelsRemoved = onRemoved
	h.hookMu.Unlock()
}

// Run là goroutine actor duy nhất sở hữu clients, users, guilds để loại bỏ mutex chéo và data race (ADR-007).
// Khi ctx hủy sẽ đóng mọi kết nối bằng mã 1001, chờ pumps và hook worker thoát sạch.
func (h *Hub) Run(ctx context.Context) {
	h.hookWG.Add(1)
	go func() {
		defer h.hookWG.Done()
		for fn := range h.hookCh {
			if fn != nil {
				fn()
			}
		}
	}()

	for {
		select {
		case <-ctx.Done():
			close(h.done)
			for c := range h.clients {
				h.removeClient(c, CloseGoingAway, "server shutting down", false)
			}
			h.pumpWG.Wait()
			close(h.hookCh)
			h.hookWG.Wait()
			return

		case req := <-h.registerCh:
			req.reply <- h.addClient(req.client)

		case c := <-h.unregisterCh:
			h.removeClient(c, CloseNormalClosure, "", true)

		case msg := <-h.broadcastCh:
			switch msg.action {
			case broadcastThenRemoveGuild:
				h.fanoutGuild(msg.guildID, msg.frame)
				if removed := h.removeGuildLocked(msg.guildID); len(removed) > 0 {
					h.notifyChannelsRemovedAsync(removed)
				}
			case unsubscribeThenBroadcast:
				if removed := h.unsubscribeUserFromGuild(msg.userID, msg.guildID); len(removed) > 0 {
					h.notifyChannelsRemovedAsync(removed)
				}
				h.fanoutGuild(msg.guildID, msg.frame)
			case subscribeThenBroadcast:
				_, _ = h.subscribeUserToGuildWithStatus(msg.userID, msg.guildID)
				h.fanoutGuild(msg.guildID, msg.frame)
			case broadcastToUser:
				h.fanoutUser(msg.userID, msg.frame)
			default:
				h.fanoutGuild(msg.guildID, msg.frame)
			}

		case direct := <-h.directCh:
			if _, ok := h.clients[direct.client]; ok {
				h.enqueue(direct.client, direct.frame)
			}

		case fn := <-h.cmdCh:
			fn()
		}
	}
}

// Register thêm client vào Hub, kích hoạt subscribe Redis động, chạy pumps và gửi frame READY.
func (h *Hub) Register(client *Client) bool {
	if client == nil {
		return false
	}
	req := registerReq{
		client: client,
		reply:  make(chan registerResult, 1),
	}
	select {
	case h.registerCh <- req:
	case <-h.done:
		return false
	}
	var res registerResult
	select {
	case res = <-req.reply:
	case <-h.done:
		return false
	}
	if !res.ok {
		return false
	}
	if len(res.addedChannels) > 0 {
		h.notifyChannelsAdded(res.addedChannels)
	}
	if len(res.readyFrame) > 0 {
		h.submitCmdSync(context.Background(), func() {
			if _, ok := h.clients[client]; ok {
				h.enqueue(client, res.readyFrame)
			}
		})
	}
	return true
}

// Unregister yêu cầu gỡ client khỏi Hub; an toàn và idempotent nếu gọi nhiều lần.
func (h *Hub) Unregister(client *Client) {
	if client == nil {
		return
	}
	select {
	case h.unregisterCh <- client:
	case <-h.done:
	}
}

// Subscribe thêm động mọi phiên đang mở của userID vào nhóm nhận sự kiện guildID (ADR-007).
func (h *Hub) Subscribe(ctx context.Context, userID, guildID uuid.UUID) {
	var added bool
	ok := h.submitCmdSync(ctx, func() {
		added, _ = h.subscribeUserToGuildWithStatus(userID, guildID)
	})
	if ok && added {
		h.notifyChannelsAdded([]string{guildPubSubPrefix + guildID.String()})
	}
}

// EnsureUserGuildJoined gắn userID vào guildID khi nhận qua kênh user:{userID} và gửi frame đúng một lần nếu mới gắn.
func (h *Hub) EnsureUserGuildJoined(ctx context.Context, userID, guildID uuid.UUID, frame []byte) {
	var added bool
	ok := h.submitCmdSync(ctx, func() {
		added, _ = h.subscribeUserToGuildWithStatus(userID, guildID)
	})
	if !ok {
		return
	}
	if added {
		h.notifyChannelsAdded([]string{guildPubSubPrefix + guildID.String()})
		h.BroadcastToUser(ctx, userID, frame)
	}
}

// Unsubscribe gỡ mọi phiên đang mở của userID khỏi nhóm nhận sự kiện guildID khi rời server (ADR-007).
func (h *Hub) Unsubscribe(ctx context.Context, userID, guildID uuid.UUID) {
	var removed []string
	ok := h.submitCmdSync(ctx, func() {
		removed = h.unsubscribeUserFromGuild(userID, guildID)
	})
	if ok && len(removed) > 0 {
		h.notifyChannelsRemovedAsync(removed)
	}
}

// RemoveGuild xóa toàn bộ đăng ký client thuộc guild bị xóa và báo hủy subscribe Redis.
func (h *Hub) RemoveGuild(ctx context.Context, guildID uuid.UUID) {
	var removed []string
	ok := h.submitCmdSync(ctx, func() {
		removed = h.removeGuildLocked(guildID)
	})
	if ok && len(removed) > 0 {
		h.notifyChannelsRemovedAsync(removed)
	}
}

// BroadcastToGuild đưa frame vào hàng đợi phát tới mọi client đang theo dõi guildID.
func (h *Hub) BroadcastToGuild(ctx context.Context, guildID uuid.UUID, frame []byte) bool {
	return h.enqueueBroadcast(ctx, broadcastMsg{
		guildID: guildID,
		frame:   frame,
		action:  broadcastOnly,
	})
}

// BroadcastToUser đưa frame vào hàng đợi phát tới mọi tab/thiết bị đang mở của userID.
func (h *Hub) BroadcastToUser(ctx context.Context, userID uuid.UUID, frame []byte) bool {
	if userID == uuid.Nil {
		return false
	}
	return h.enqueueBroadcast(ctx, broadcastMsg{
		userID: userID,
		frame:  frame,
		action: broadcastToUser,
	})
}

// BroadcastAndRemoveGuild phát frame tới thành viên guild rồi gỡ toàn bộ đăng ký của guild trong cùng lượt actor.
func (h *Hub) BroadcastAndRemoveGuild(ctx context.Context, guildID uuid.UUID, frame []byte) bool {
	return h.enqueueBroadcast(ctx, broadcastMsg{
		guildID: guildID,
		frame:   frame,
		action:  broadcastThenRemoveGuild,
	})
}

// UnsubscribeAndBroadcast gỡ userID khỏi guild rồi phát thông báo rời server cho các thành viên còn lại.
func (h *Hub) UnsubscribeAndBroadcast(ctx context.Context, userID, guildID uuid.UUID, frame []byte) bool {
	return h.enqueueBroadcast(ctx, broadcastMsg{
		guildID: guildID,
		userID:  userID,
		frame:   frame,
		action:  unsubscribeThenBroadcast,
	})
}

// SubscribeAndBroadcast gắn userID đang online vào guild rồi phát sự kiện GUILD_MEMBER_ADD.
func (h *Hub) SubscribeAndBroadcast(ctx context.Context, userID, guildID uuid.UUID, frame []byte) bool {
	return h.enqueueBroadcast(ctx, broadcastMsg{
		guildID: guildID,
		userID:  userID,
		frame:   frame,
		action:  subscribeThenBroadcast,
	})
}

func (h *Hub) enqueueBroadcast(ctx context.Context, msg broadcastMsg) bool {
	if len(msg.frame) == 0 {
		return false
	}
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case h.broadcastCh <- msg:
		return true
	case <-h.done:
		return false
	case <-ctx.Done():
		return false
	}
}

func (h *Hub) subscribeUserToGuildWithStatus(userID, guildID uuid.UUID) (addedChannel bool, hadGuildBefore bool) {
	if userID == uuid.Nil || guildID == uuid.Nil {
		return false, false
	}
	conns := h.users[userID]
	if len(conns) == 0 {
		return false, len(h.guilds[guildID]) > 0
	}
	guildSet, ok := h.guilds[guildID]
	hadGuildBefore = ok && len(guildSet) > 0
	if !ok {
		guildSet = make(map[*Client]struct{}, len(conns))
		h.guilds[guildID] = guildSet
	}
	for c := range conns {
		guildSet[c] = struct{}{}
		c.guilds[guildID] = struct{}{}
	}
	return !hadGuildBefore && len(guildSet) > 0, hadGuildBefore
}

func (h *Hub) unsubscribeUserFromGuild(userID, guildID uuid.UUID) []string {
	if userID == uuid.Nil || guildID == uuid.Nil {
		return nil
	}
	conns := h.users[userID]
	if len(conns) == 0 {
		return nil
	}
	guildSet := h.guilds[guildID]
	for c := range conns {
		delete(c.guilds, guildID)
		if guildSet != nil {
			delete(guildSet, c)
		}
	}
	if guildSet != nil && len(guildSet) == 0 {
		delete(h.guilds, guildID)
		return []string{guildPubSubPrefix + guildID.String()}
	}
	return nil
}

func (h *Hub) removeGuildLocked(guildID uuid.UUID) []string {
	if guildID == uuid.Nil {
		return nil
	}
	guildSet, exists := h.guilds[guildID]
	for c := range guildSet {
		delete(c.guilds, guildID)
	}
	delete(h.guilds, guildID)
	if exists {
		return []string{guildPubSubPrefix + guildID.String()}
	}
	return nil
}

// SendToClient gửi riêng một frame cho một client cụ thể.
func (h *Hub) SendToClient(c *Client, frame []byte) bool {
	if c == nil || len(frame) == 0 {
		return false
	}
	select {
	case h.directCh <- clientFrame{client: c, frame: frame}:
		return true
	case <-h.done:
		return false
	}
}

// SendError gửi phong bì lỗi ERROR xuống một client.
func (h *Hub) SendError(c *Client, code, message string) {
	frame, err := MarshalFrame(EventError, ErrorPayload{
		Code:    code,
		Message: message,
	})
	if err != nil {
		return
	}
	h.SendToClient(c, frame)
}

// HandleHeartbeat trả HEARTBEAT_ACK và gọi hook gia hạn presence/voice bất đồng bộ.
func (h *Hub) HandleHeartbeat(c *Client) {
	if c == nil {
		return
	}
	frame, err := MarshalFrame(EventHeartbeatAck, struct{}{})
	if err != nil {
		return
	}
	h.submitCmd(context.Background(), func() {
		if _, ok := h.clients[c]; !ok {
			return
		}
		h.hookMu.RLock()
		fn := h.onHeartbeat
		voiceFn := h.onVoiceHeartbeat
		h.hookMu.RUnlock()
		uid := c.userID
		sid := c.sessionID
		if fn != nil {
			h.dispatchHook(func() { fn(uid) })
		}
		if voiceFn != nil && sid != uuid.Nil {
			h.dispatchHook(func() { voiceFn(uid, sid) })
		}
		h.enqueue(c, frame)
	})
}

// HandleTypingStart đẩy sự kiện TYPING_START sang worker hook bất đồng bộ để không chặn actor loop.
func (h *Hub) HandleTypingStart(c *Client, data json.RawMessage) {
	if c == nil {
		return
	}
	payloadCopy := append(json.RawMessage(nil), data...)
	h.submitCmd(context.Background(), func() {
		if _, ok := h.clients[c]; !ok {
			return
		}
		h.hookMu.RLock()
		fn := h.onTypingStart
		h.hookMu.RUnlock()
		if fn != nil {
			h.dispatchHook(func() { fn(c, payloadCopy) })
		}
	})
}

// HandleVoiceEvent chuyển các frame VOICE_* từ client sang worker hook voice.
func (h *Hub) HandleVoiceEvent(c *Client, eventType string, data json.RawMessage) {
	if c == nil || eventType == "" {
		return
	}
	payloadCopy := append(json.RawMessage(nil), data...)
	h.submitCmd(context.Background(), func() {
		if _, ok := h.clients[c]; !ok {
			return
		}
		h.hookMu.RLock()
		fn := h.onVoiceEvent
		h.hookMu.RUnlock()
		if fn != nil {
			h.dispatchHook(func() { fn(c, eventType, payloadCopy) })
		}
	})
}

// dispatchHook đẩy callback vào hàng đợi hookCh không chặn; bỏ qua kèm log cảnh báo nếu hàng đợi đầy.
func (h *Hub) dispatchHook(fn func()) {
	select {
	case <-h.done:
		return
	default:
	}
	select {
	case h.hookCh <- fn:
	default:
		h.log.Warn("dropping hub hook callback: queue full")
	}
}

func (h *Hub) notifyChannelsAdded(channels []string) {
	if len(channels) == 0 {
		return
	}
	h.hookMu.RLock()
	fn := h.onChannelsAdded
	h.hookMu.RUnlock()
	if fn != nil {
		fn(channels)
	}
}

func (h *Hub) notifyChannelsRemovedAsync(channels []string) {
	if len(channels) == 0 {
		return
	}
	h.hookMu.RLock()
	fn := h.onChannelsRemoved
	h.hookMu.RUnlock()
	if fn != nil {
		copied := append([]string(nil), channels...)
		h.dispatchHook(func() { fn(copied) })
	}
}

// ActiveChannels trả về ảnh chụp đã sắp xếp các kênh Redis guild:* và user:* đang có client theo dõi.
func (h *Hub) ActiveChannels() []string {
	reply := make(chan []string, 1)
	ok := h.submitCmdSync(context.Background(), func() {
		out := make([]string, 0, len(h.guilds)+len(h.users))
		for gid := range h.guilds {
			out = append(out, guildPubSubPrefix+gid.String())
		}
		for uid := range h.users {
			out = append(out, userPubSubPrefix+uid.String())
		}
		sort.Strings(out)
		reply <- out
	})
	if !ok {
		return nil
	}
	return <-reply
}

// FilterInactiveChannels lọc các kênh không còn client nội bộ nào đăng ký trước khi hủy subscribe Redis.
func (h *Hub) FilterInactiveChannels(ctx context.Context, channels []string) []string {
	if h == nil || len(channels) == 0 {
		return nil
	}
	reply := make(chan []string, 1)
	ok := h.submitCmdSync(ctx, func() {
		inactive := make([]string, 0, len(channels))
		for _, ch := range channels {
			if rawGuildID, isGuild := strings.CutPrefix(ch, guildPubSubPrefix); isGuild {
				gid, err := uuid.Parse(rawGuildID)
				if err != nil || len(h.guilds[gid]) == 0 {
					inactive = append(inactive, ch)
				}
				continue
			}
			if rawUserID, isUser := strings.CutPrefix(ch, userPubSubPrefix); isUser {
				uid, err := uuid.Parse(rawUserID)
				if err != nil || len(h.users[uid]) == 0 {
					inactive = append(inactive, ch)
				}
				continue
			}
			inactive = append(inactive, ch)
		}
		reply <- inactive
	})
	if !ok {
		return nil
	}
	return <-reply
}

// Stats đọc số lượng client, user và guild hiện tại một cách an toàn qua goroutine actor.
func (h *Hub) Stats() HubStats {
	reply := make(chan HubStats, 1)
	ok := h.submitCmdSync(context.Background(), func() {
		reply <- HubStats{
			Clients: len(h.clients),
			Users:   len(h.users),
			Guilds:  len(h.guilds),
		}
	})
	if !ok {
		return HubStats{}
	}
	return <-reply
}

// Done trả về channel đóng lại ngay khi Hub.Run bắt đầu quá trình tắt.
func (h *Hub) Done() <-chan struct{} {
	return h.done
}

func (h *Hub) submitCmd(ctx context.Context, fn func()) {
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case h.cmdCh <- fn:
	case <-h.done:
	case <-ctx.Done():
	}
}

// submitCmdSync thực thi hàm fn ngay trên goroutine actor và chờ hoàn tất để đọc/ghi state an toàn.
func (h *Hub) submitCmdSync(ctx context.Context, fn func()) bool {
	if ctx == nil {
		ctx = context.Background()
	}
	done := make(chan struct{})
	wrapped := func() {
		defer close(done)
		fn()
	}
	select {
	case h.cmdCh <- wrapped:
	case <-h.done:
		return false
	case <-ctx.Done():
		return false
	}
	select {
	case <-done:
		return true
	case <-h.done:
		return false
	case <-ctx.Done():
		return false
	}
}

// addClient đăng ký socket vào 3 map, tạo danh sách kênh Redis mới cần subscribe và khởi động readPump/writePump.
func (h *Hub) addClient(c *Client) registerResult {
	h.clients[c] = struct{}{}
	addedChannels := make([]string, 0, len(c.initialGuilds)+1)

	userSet, ok := h.users[c.userID]
	wasOffline := !ok || len(userSet) == 0
	if !ok {
		userSet = make(map[*Client]struct{})
		h.users[c.userID] = userSet
	}
	if wasOffline && c.userID != uuid.Nil {
		addedChannels = append(addedChannels, userPubSubPrefix+c.userID.String())
	}
	userSet[c] = struct{}{}

	seenGuilds := make(map[uuid.UUID]struct{}, len(c.initialGuilds))
	guildList := make([]uuid.UUID, 0, len(c.initialGuilds))
	for _, gid := range c.initialGuilds {
		if gid == uuid.Nil {
			continue
		}
		if _, dup := seenGuilds[gid]; dup {
			continue
		}
		seenGuilds[gid] = struct{}{}
		guildList = append(guildList, gid)
		c.guilds[gid] = struct{}{}

		guildSet, exists := h.guilds[gid]
		if !exists || len(guildSet) == 0 {
			guildSet = make(map[*Client]struct{})
			h.guilds[gid] = guildSet
			addedChannels = append(addedChannels, guildPubSubPrefix+gid.String())
		}
		guildSet[c] = struct{}{}
	}

	// Register socket pumps inside the actor goroutine before Wait() can ever execute on shutdown.
	if c.conn != nil {
		h.pumpWG.Add(2)
		go c.writePump()
		go c.readPump()
	}

	readyFrame, err := MarshalFrame(EventReady, ReadyPayload{
		UserID:              c.userID,
		SessionID:           c.sessionID,
		GuildIDs:            guildList,
		HeartbeatIntervalMs: h.heartbeatInterval.Milliseconds(),
	})
	if err != nil {
		readyFrame = nil
	}

	h.hookMu.RLock()
	onOnline := h.onUserOnline
	h.hookMu.RUnlock()
	if wasOffline && onOnline != nil {
		uid := c.userID
		guildsCopy := append([]uuid.UUID(nil), guildList...)
		h.dispatchHook(func() { onOnline(uid, guildsCopy) })
	}

	return registerResult{
		ok:            true,
		addedChannels: addedChannels,
		readyFrame:    readyFrame,
	}
}

// removeClient dọn client khỏi 3 map, đóng send channel và chỉ phát offline khi phiên cuối cùng của user đóng.
func (h *Hub) removeClient(c *Client, code int, reason string, emitOffline bool) {
	if _, ok := h.clients[c]; !ok {
		return
	}

	delete(h.clients, c)

	guildList := make([]uuid.UUID, 0, len(c.guilds))
	removedChannels := make([]string, 0, len(c.guilds)+1)
	for gid := range c.guilds {
		guildList = append(guildList, gid)
		if guildSet, ok := h.guilds[gid]; ok {
			delete(guildSet, c)
			if len(guildSet) == 0 {
				delete(h.guilds, gid)
				removedChannels = append(removedChannels, guildPubSubPrefix+gid.String())
			}
		}
		delete(c.guilds, gid)
	}

	lastSessionClosed := false
	if userSet, ok := h.users[c.userID]; ok {
		delete(userSet, c)
		if len(userSet) == 0 {
			delete(h.users, c.userID)
			lastSessionClosed = true
			if c.userID != uuid.Nil {
				removedChannels = append(removedChannels, userPubSubPrefix+c.userID.String())
			}
		}
	}

	c.signalStop(code, reason)
	close(c.send)

	if emitOffline && len(removedChannels) > 0 {
		h.notifyChannelsRemovedAsync(removedChannels)
	}

	h.hookMu.RLock()
	onOffline := h.onUserOffline
	onVoiceDisconnect := h.onVoiceDisconnect
	h.hookMu.RUnlock()
	if emitOffline && c.userID != uuid.Nil && c.sessionID != uuid.Nil && onVoiceDisconnect != nil {
		uid := c.userID
		sid := c.sessionID
		h.dispatchHook(func() { onVoiceDisconnect(uid, sid) })
	}
	if emitOffline && lastSessionClosed && onOffline != nil {
		uid := c.userID
		h.dispatchHook(func() { onOffline(uid, guildList) })
	}
}

func (h *Hub) fanoutGuild(guildID uuid.UUID, frame []byte) {
	guildSet := h.guilds[guildID]
	for c := range guildSet {
		h.enqueue(c, frame)
	}
}

func (h *Hub) fanoutUser(userID uuid.UUID, frame []byte) {
	userSet := h.users[userID]
	for c := range userSet {
		h.enqueue(c, frame)
	}
}

// enqueue đẩy frame không chặn vào hàng đợi 256 phần tử; nếu đầy sẽ ngắt riêng slow consumer bằng mã 4002.
func (h *Hub) enqueue(c *Client, frame []byte) {
	select {
	case c.send <- frame:
	default:
		h.log.Warn("disconnecting slow websocket consumer", "user_id", c.userID)
		h.removeClient(c, CloseSlowConsumer, "slow consumer", true)
	}
}
