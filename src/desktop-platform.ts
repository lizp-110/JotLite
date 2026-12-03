import type { DraftChange, PrototypeData, SharedData } from './prototype'
import type { NoteBody } from './rich-editor'

export interface CloudSettings {
  url: string
  username: string
  configured: boolean
}

export type CloudCredentials = Pick<CloudSettings, 'url' | 'username'> & { password: string }

export interface CloudEntry {
  id: string
  title: string
  category: string
  updated: number
  pinned: boolean
  deleted?: number
  version: string
}

export interface UploadResult {
  id: string
  status: 'synced' | 'failed' | 'conflict'
  version?: string
  message?: string
}

export interface CloudSharedBackup extends SharedData {
  savedAt: number
  version: string | null
}

interface DesktopCloud {
  settings(): Promise<CloudSettings>
  test(input: CloudCredentials): Promise<void>
  configure(input: CloudCredentials): Promise<{ settings: CloudSettings; changed: boolean }>
  disconnect(): Promise<void>
  catalog(): Promise<CloudEntry[]>
  readShared(): Promise<CloudSharedBackup | null>
  backupShared(version: string | null): Promise<number>
  download(id: string): Promise<NoteBody & { entry: CloudEntry }>
  upload(ids: string[]): Promise<UploadResult[]>
}

interface DesktopStore {
  load(): Promise<PrototypeData | null>
  initialize(data: PrototypeData): Promise<PrototypeData>
  save(data: PrototypeData, changes?: DraftChange[]): Promise<void>
  saveDrafts(changes: DraftChange[]): Promise<void>
  onCloseRequest(callback: () => void): () => void
  closeAfterSave(): void
}

interface DesktopWindow {
  action(action: 'minimize' | 'maximize' | 'close'): void
}

const platform = window as Window & {
  jotliteStore?: DesktopStore
  jotliteWindow?: DesktopWindow
  jotliteCloud?: DesktopCloud
  jotliteChrome?: { setTheme(theme: PrototypeData['theme']): void }
}

export const desktopStore = platform.jotliteStore
export const desktopWindow = platform.jotliteWindow
export const desktopCloud = platform.jotliteCloud
export const desktopChrome = platform.jotliteChrome
