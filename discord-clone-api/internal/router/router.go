package router

import (
	"log/slog"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/truong/discord-clone-api/internal/config"
	"github.com/truong/discord-clone-api/internal/controller"
	"github.com/truong/discord-clone-api/internal/domain"
	"github.com/truong/discord-clone-api/internal/router/middleware"
)

// Dependencies bundles the components required to build the HTTP router.
type Dependencies struct {
	Config            *config.Config
	Logger            *slog.Logger
	TokenManager      domain.TokenManager
	RateLimiter       domain.RateLimiter
	HealthController   *controller.HealthController
	AuthController     *controller.AuthController
	UserController     *controller.UserController
	DMController       *controller.DMController
	GuildController    *controller.GuildController
	InviteController     *controller.InviteController
	ChannelController    *controller.ChannelController
	MessageController    *controller.MessageController
	AttachmentController *controller.AttachmentController
	MediaController      *controller.MediaController
	VoiceController      *controller.VoiceController
	WSTicketController   *controller.WSTicketController
	WSHandler            gin.HandlerFunc
}

// New khởi tạo Gin engine với chế độ môi trường, TRUSTED_PROXIES (để ClientIP đúng sau proxy), middleware và route v1.
func New(deps Dependencies) *gin.Engine {
	switch strings.ToLower(deps.Config.AppEnv) {
	case "production":
		gin.SetMode(gin.ReleaseMode)
	case "test":
		gin.SetMode(gin.TestMode)
	default:
		gin.SetMode(gin.DebugMode)
	}

	r := gin.New()
	var trustedProxies []string
	if len(deps.Config.TrustedProxies) > 0 {
		trustedProxies = deps.Config.TrustedProxies
	}
	if err := r.SetTrustedProxies(trustedProxies); err != nil {
		deps.Logger.Error("invalid trusted proxies", "err", err)
	}

	r.Use(
		middleware.RequestID(deps.Logger),
		middleware.Recover(deps.Logger),
		middleware.AccessLog(),
		middleware.CORS(deps.Config.CORSAllowedOrigins),
	)

	r.GET("/healthz", deps.HealthController.Healthz)
	r.GET("/readyz", deps.HealthController.Readyz)
	if deps.WSHandler != nil {
		r.GET("/ws", deps.WSHandler)
	}

	v1 := r.Group("/api/v1")
	auth := v1.Group("/auth")
	{
		auth.POST("/register", deps.AuthController.Register)
		auth.POST(
			"/login",
			middleware.RateLimit(deps.RateLimiter, "rl:login", deps.Config.LoginRateLimit, deps.Config.LoginRateWindow),
			deps.AuthController.Login,
		)
		auth.POST("/refresh", deps.AuthController.Refresh)
		auth.POST("/logout", middleware.Auth(deps.TokenManager), deps.AuthController.Logout)
	}

	users := v1.Group("/users", middleware.Auth(deps.TokenManager))
	{
		users.GET("/@me", deps.UserController.GetMe)
		users.PATCH("/@me", deps.UserController.UpdateMe)
		users.POST("/@me/avatar", deps.UserController.UploadAvatar)
		if deps.DMController != nil {
			users.GET("/search", deps.DMController.SearchUsers)
		}
	}

	if deps.DMController != nil {
		dms := v1.Group("/dms", middleware.Auth(deps.TokenManager))
		{
			dms.GET("", deps.DMController.List)
			dms.POST("", deps.DMController.Open)
		}
	}

	if deps.WSTicketController != nil {
		ws := v1.Group("/ws", middleware.Auth(deps.TokenManager))
		{
			ws.POST("/ticket", deps.WSTicketController.Create)
		}
	}

	if deps.GuildController != nil {
		guilds := v1.Group("/guilds", middleware.Auth(deps.TokenManager))
		{
			guilds.POST("", deps.GuildController.Create)
			guilds.GET("", deps.GuildController.List)
			guilds.GET("/:guildId", deps.GuildController.Get)
			guilds.PATCH("/:guildId", deps.GuildController.Update)
			guilds.POST("/:guildId/icon", deps.GuildController.UploadIcon)
			guilds.DELETE("/:guildId", deps.GuildController.Delete)
			guilds.GET("/:guildId/members", deps.GuildController.ListMembers)
			guilds.PATCH("/:guildId/members/:userId/role", deps.GuildController.UpdateMemberRole)
			guilds.DELETE("/:guildId/members/@me", deps.GuildController.Leave)
			if deps.InviteController != nil {
				guilds.POST("/:guildId/invites", deps.InviteController.Create)
			}
			if deps.ChannelController != nil {
				guilds.GET("/:guildId/channels", deps.ChannelController.List)
				guilds.POST("/:guildId/channels", deps.ChannelController.Create)
			}
			if deps.MessageController != nil {
				guilds.GET("/:guildId/messages/search", deps.MessageController.Search)
			}
			if deps.VoiceController != nil {
				guilds.GET("/:guildId/voice-states", deps.VoiceController.ListGuildStates)
			}
		}
	}

	if deps.InviteController != nil {
		invites := v1.Group("/invites", middleware.Auth(deps.TokenManager))
		{
			invites.POST("/:code/accept", deps.InviteController.Accept)
		}
	}

	if deps.ChannelController != nil || deps.MessageController != nil || deps.AttachmentController != nil {
		channels := v1.Group("/channels", middleware.Auth(deps.TokenManager))
		{
			if deps.ChannelController != nil {
				channels.PATCH("/:channelId", deps.ChannelController.Update)
				channels.DELETE("/:channelId", deps.ChannelController.Delete)
			}
			if deps.MessageController != nil {
				channels.GET("/:channelId/messages", deps.MessageController.List)
				channels.POST("/:channelId/messages", deps.MessageController.Send)
				channels.PATCH("/:channelId/messages/:messageId", deps.MessageController.Update)
				channels.DELETE("/:channelId/messages/:messageId", deps.MessageController.Delete)
				channels.PUT("/:channelId/messages/:messageId/reactions/:emoji", deps.MessageController.AddReaction)
				channels.DELETE("/:channelId/messages/:messageId/reactions/:emoji", deps.MessageController.RemoveReaction)
			}
			if deps.AttachmentController != nil {
				channels.POST("/:channelId/attachments", deps.AttachmentController.Upload)
				channels.POST("/:channelId/attachments/presign", deps.AttachmentController.Presign)
			}
		}
	}

	if deps.MediaController != nil {
		v1.GET("/media/:kind/:ownerId/:filename", deps.MediaController.Serve)
	}

	if deps.AttachmentController != nil {
		attachments := v1.Group("/attachments")
		{
			attachments.PUT("/:attachmentId/upload", middleware.Auth(deps.TokenManager), deps.AttachmentController.CompleteUpload)
			attachments.GET("/:attachmentId/content", deps.AttachmentController.Content)
		}
	}

	return r
}
