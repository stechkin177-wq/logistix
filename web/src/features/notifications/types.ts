export interface AppNotification {
  id: number
  event: string
  title: string
  body: string
  params: Record<string, string>
  link: string
  created_at: string
  read_at: string | null
}
export interface NotificationRule {
  event: string
  name: string
  audience: 'driver' | 'office'
  enabled: boolean
  channel_app: boolean
  channel_telegram: boolean
}
export interface NotificationPreferences { channel_app: boolean; channel_telegram: boolean }
