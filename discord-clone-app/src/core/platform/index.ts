export {
  createLocalStorageAdapter,
  createMemoryStorageAdapter,
  createSecureTokenStorage,
  isTauriRuntime,
  secureTokenStorage,
  storage,
} from './storage'
export type {
  CreateSecureTokenStorageOptions,
  SecureTokenStorage,
  StorageAdapter,
} from './storage'
export {
  getNotificationPermission,
  isAppWindowFocused,
  requestNotificationPermission,
  sendDesktopNotification,
  shouldNotifyForMessage,
} from './notifications'
export type {
  DesktopNotificationPayload,
  NotificationFilterInput,
  NotificationPermissionState,
} from './notifications'
