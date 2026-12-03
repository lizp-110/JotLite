import type { NoteBody } from './rich-editor'

export type SyncState = 'saved' | 'pending' | 'synced' | 'failed' | 'conflict'

export interface Category {
  id: string
  name: string
  parent: string
  taskEnabled: boolean
}

export interface Note extends NoteBody {
  id: string
  title: string
  category: string
  updated: number
  pinned: boolean
  downloaded: boolean
  deleted?: number
  sync: SyncState
  remoteVersion?: string
  syncError?: string
  remote?: NoteBody & { title: string; updated: number }
}

export interface Task {
  id: string
  title: string
  category: string
  priority: 'high' | 'normal' | 'low'
  due: string
  created: number
  done: boolean
  noteIds: string[]
}

export interface SharedData {
  tasks: Task[]
  categories: Category[]
}

export type Backup =
  | { id: string; kind: 'note'; date: number; label: string; value: Note }
  | { id: string; kind: 'shared'; date: number; label: string; value: SharedData }

export interface PrototypeData extends SharedData {
  drafts?: [string, NoteDraft][]
  notes: Note[]
  theme: 'light' | 'dark'
  accent: string
  backups: Backup[]
  sharedSync: SyncState
  sharedRemote: SharedData | null
}

const storageKey = 'jotlite.a05.desktop.v1'
export type NoteDraft = NoteBody & { title: string }
export type DraftChange = [string, NoteDraft | null]

export const syncLabels: Record<SyncState, string> = {
  saved: '本地已保存',
  pending: '待同步',
  synced: '已同步',
  failed: '同步失败',
  conflict: '有同步冲突',
}

export const priorityLabels: Record<Task['priority'], string> = {
  high: '高',
  normal: '普通',
  low: '低',
}

export function localDate(value = Date.now()) {
  const date = new Date(value)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-')
}

export function snapshot<T>(value: T): T {
  return JSON.parse(JSON.stringify(value))
}

function seed(): PrototypeData {
  const now = Date.now()
  const hour = 3_600_000
  return {
    theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
    accent: '#366456',
    categories: [
      { id: 'life', name: '生活', parent: '', taskEnabled: true },
      { id: 'work', name: '工作', parent: '', taskEnabled: true },
      { id: 'entertainment', name: '娱乐', parent: '', taskEnabled: true },
      { id: 'meetings', name: '会议纪要', parent: 'work', taskEnabled: false },
      { id: 'reading', name: '阅读', parent: 'life', taskEnabled: false },
    ],
    notes: [
      {
        id: 'launch', title: '项目启动会议纪要', category: 'meetings', updated: now - hour,
        body: '本周先确认桌面端的主要使用路径：随手新建笔记、继续上次的内容，以及从笔记整理出待办。\n\n一、这轮确认的内容\n\n• 笔记列表默认按最近编辑排序，重要内容可置顶。\n• 笔记里的行动项可以直接创建为任务。\n• 打开某篇笔记时，再获取对应的云端正文。\n\n二、接下来要做\n\n整理桌面端验收场景，准备一组可以演示分类、关联和同步冲突的样例。',
        pinned: true, downloaded: true, sync: 'synced',
      },
      {
        id: 'week', title: '周末安排', category: 'life', updated: now - 4 * hour,
        body: '周六上午带 Bruce 去散步。下午去图书馆，出门前记得带上要还的书。',
        pinned: false, downloaded: true, sync: 'saved',
      },
      {
        id: 'book', title: '最近的阅读摘记', category: 'reading', updated: now - 26 * hour,
        body: '留一页记下读完之后还在想的句子，以及它让我联想到的事情。',
        pinned: false, downloaded: true, sync: 'pending',
      },
      {
        id: 'ideas', title: '随手记录', category: '', updated: now - 48 * hour,
        body: '把常用的笔记写法和模板放到一起，下次可以直接复用。',
        pinned: false, downloaded: true, sync: 'synced',
      },
      {
        id: 'cloud', title: '旅行路线备忘', category: 'entertainment', updated: now - 72 * hour,
        body: '', pinned: false, downloaded: false, sync: 'synced',
        remote: { title: '旅行路线备忘', body: '第一天从旧城出发，沿河走到博物馆。下午留给咖啡馆和附近的小书店。', updated: now - 72 * hour },
      },
      {
        id: 'trash', title: '旧版清单草稿', category: '', updated: now - 96 * hour, deleted: now - 24 * hour,
        body: '这个版本保留了早期的检查清单，可以从回收站恢复。',
        pinned: false, downloaded: true, sync: 'saved',
      },
    ],
    tasks: [
      { id: 'review', title: '整理桌面端验收场景', category: 'work', priority: 'high', due: localDate(), created: now - hour, done: false, noteIds: ['launch'] },
      { id: 'books', title: '归还图书馆的书', category: 'life', priority: 'normal', due: '', created: now - 8 * hour, done: false, noteIds: ['week'] },
      { id: 'photos', title: '整理周末照片', category: 'entertainment', priority: 'low', due: '', created: now - 30 * hour, done: false, noteIds: [] },
      { id: 'structure', title: '梳理笔记应用页面结构', category: 'work', priority: 'normal', due: '', created: now - 44 * hour, done: true, noteIds: ['launch'] },
    ],
    backups: [],
    sharedSync: 'synced',
    sharedRemote: null,
  }
}

export function loadPrototype(): PrototypeData {
  try {
    const stored = localStorage.getItem(storageKey)
    if (stored) return JSON.parse(stored)
  } catch {
    // Open the sample even when local storage is unavailable.
  }
  return seed()
}

export function savePrototype(data: PrototypeData, changes: DraftChange[] = []) {
  const drafts = new Map(loadPrototype().drafts)
  for (const [id, draft] of changes) {
    if (draft === null) drafts.delete(id)
    else drafts.set(id, draft)
  }
  localStorage.setItem(storageKey, JSON.stringify({ ...data, drafts: [...drafts] }))
}

