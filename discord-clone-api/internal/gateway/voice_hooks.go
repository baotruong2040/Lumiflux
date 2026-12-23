package gateway

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"

	"github.com/google/uuid"
	"github.com/truong/discord-clone-api/internal/domain"
)

// VoiceCoordinator defines voice state, signaling, heartbeat renewal, and disconnect cleanup hooks.
type VoiceCoordinator interface {
	JoinChannel(ctx context.Context, userID, sessionID, channelID uuid.UUID, selfMute, selfDeaf bool) (*domain.VoiceJoinResult, error)
	LeaveChannel(ctx context.Context, userID, sessionID uuid.UUID) error
	UpdateState(ctx context.Context, userID, sessionID uuid.UUID, selfMute, selfDeaf bool) error
	HandleSpeaking(ctx context.Context, userID, sessionID, channelID uuid.UUID, speaking bool) error
	RelaySignal(ctx context.Context, userID, sessionID, channelID, targetUserID uuid.UUID, signalType string, sdp *string, candidate json.RawMessage) error
	HandleHeartbeat(ctx context.Context, userID, sessionID uuid.UUID)
	HandleSessionDisconnect(ctx context.Context, userID, sessionID uuid.UUID)
}

// BindVoiceHooks nối hook heartbeat, ngắt kết nối và các frame VOICE_* của Hub vào VoiceCoordinator.
func BindVoiceHooks(hub *Hub, vc VoiceCoordinator, log *slog.Logger) {
	if hub == nil || vc == nil {
		return
	}
	if log == nil {
		log = slog.Default()
	}

	hub.SetVoiceHeartbeatHook(func(userID, sessionID uuid.UUID) {
		ctx, cancel := context.WithTimeout(context.Background(), hookOperationTimeout)
		defer cancel()
		vc.HandleHeartbeat(ctx, userID, sessionID)
	})

	hub.SetVoiceDisconnectHook(func(userID, sessionID uuid.UUID) {
		ctx, cancel := context.WithTimeout(context.Background(), hookOperationTimeout)
		defer cancel()
		vc.HandleSessionDisconnect(ctx, userID, sessionID)
	})

	hub.SetVoiceEventHook(func(client *Client, eventType string, data json.RawMessage) {
		ctx, cancel := context.WithTimeout(context.Background(), hookOperationTimeout)
		defer cancel()

		switch eventType {
		case EventVoiceJoin:
			var payload VoiceJoinPayload
			if err := json.Unmarshal(data, &payload); err != nil || payload.ChannelID == uuid.Nil {
				hub.SendError(client, "VALIDATION_ERROR", "channelId must be a valid UUID")
				return
			}
			selfMute := boolFromPtrs(payload.SelfMute, payload.Muted)
			selfDeaf := boolFromPtrs(payload.SelfDeaf, payload.Deafened)
			res, err := vc.JoinChannel(ctx, client.UserID(), client.SessionID(), payload.ChannelID, selfMute, selfDeaf)
			if err != nil {
				sendVoiceError(hub, client, log, eventType, err)
				return
			}
			frame, mErr := MarshalFrame(EventVoiceJoined, res)
			if mErr != nil {
				log.Warn("failed to marshal VOICE_JOINED frame", "user_id", client.UserID(), "err", mErr)
				return
			}
			hub.SendToClient(client, frame)

		case EventVoiceLeave:
			if err := vc.LeaveChannel(ctx, client.UserID(), client.SessionID()); err != nil {
				sendVoiceError(hub, client, log, eventType, err)
			}

		case EventVoiceState:
			var payload VoiceStatePayload
			if err := json.Unmarshal(data, &payload); err != nil {
				hub.SendError(client, "VALIDATION_ERROR", "invalid voice state payload")
				return
			}
			selfMute := boolFromPtrs(payload.SelfMute, payload.Muted)
			selfDeaf := boolFromPtrs(payload.SelfDeaf, payload.Deafened)
			if err := vc.UpdateState(ctx, client.UserID(), client.SessionID(), selfMute, selfDeaf); err != nil {
				sendVoiceError(hub, client, log, eventType, err)
			}

		case EventVoiceSpeaking:
			var payload VoiceSpeakingPayload
			if err := json.Unmarshal(data, &payload); err != nil || payload.ChannelID == uuid.Nil {
				hub.SendError(client, "VALIDATION_ERROR", "channelId must be a valid UUID")
				return
			}
			if err := vc.HandleSpeaking(ctx, client.UserID(), client.SessionID(), payload.ChannelID, payload.Speaking); err != nil {
				sendVoiceError(hub, client, log, eventType, err)
			}

		case EventVoiceSignal:
			var payload VoiceSignalPayload
			if err := json.Unmarshal(data, &payload); err != nil || payload.ChannelID == uuid.Nil {
				hub.SendError(client, "VALIDATION_ERROR", "channelId must be a valid UUID")
				return
			}
			targetUserID := payload.TargetUserID
			if targetUserID == uuid.Nil {
				targetUserID = payload.ToUserID
			}
			if targetUserID == uuid.Nil {
				hub.SendError(client, "VALIDATION_ERROR", "targetUserId must be a valid UUID")
				return
			}
			if err := vc.RelaySignal(
				ctx,
				client.UserID(),
				client.SessionID(),
				payload.ChannelID,
				targetUserID,
				payload.Type,
				payload.SDP,
				payload.Candidate,
			); err != nil {
				sendVoiceError(hub, client, log, eventType, err)
			}
		}
	})
}

func boolFromPtrs(primary, fallback *bool) bool {
	if primary != nil {
		return *primary
	}
	if fallback != nil {
		return *fallback
	}
	return false
}

// sendVoiceError gửi mã lỗi domain trực tiếp về client; lỗi nội bộ được ẩn sau mã INTERNAL_ERROR.
func sendVoiceError(hub *Hub, client *Client, log *slog.Logger, eventType string, err error) {
	var dErr *domain.Error
	if errors.As(err, &dErr) {
		hub.SendError(client, dErr.Code, dErr.Message)
		return
	}
	log.Warn("voice gateway handler failed", "event", eventType, "user_id", client.UserID(), "err", err)
	hub.SendError(client, "INTERNAL_ERROR", "voice request failed")
}
