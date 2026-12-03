<script setup lang="ts">
import FormatTools from './FormatTools.vue'
import UiIcon from './UiIcon.vue'
import { placeMenuAtPoint, vAnchorMenu } from './anchor-menu'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, shallowRef, watch } from 'vue'
import {
  desktopChrome, desktopCloud, desktopStore, desktopWindow,
  type CloudEntry, type CloudSettings, type CloudSharedBackup, type UploadResult,
} from './desktop-platform'
import RichNoteEditor from './RichNoteEditor.vue'
import { type FormatId, type FormatValue, type InsertType } from './format-tools'
import { noteBodyMarkdown, type NoteBody } from './rich-editor'
import {
  loadPrototype, localDate, priorityLabels, savePrototype, snapshot, syncLabels,
  type Category, type DraftChange, type Note, type NoteDraft, type PrototypeData, type SharedData, type Task,
} from './prototype'

type Page = 'notes' | 'tasks' | 'settings'
type Confirmation = { title: string; message: string; action: string; danger?: boolean; run: () => void }
type Feedback = { status: 'busy' | 'success' | 'warning' | 'error' | 'info'; message: string }
type Modal =
  | { kind: 'categories'; returnNote?: string }
  | { kind: 'link'; from: 'note' | 'task'; id: string }
  | { kind: 'move'; id: string }
  | { kind: 'insert'; type: InsertType }
  | { kind: 'sync' }
  | { kind: 'cloud-notes' }
  | { kind: 'close' }
  | ({ kind: 'confirm' } & Confirmation)

type DraftEntry = [id: string, draft: NoteDraft]
type ListMenu = { kind: 'note'; item: Note } | { kind: 'task'; item: Task }

const props = defineProps<{ initial: PrototypeData; profileNotice?: string }>()
const emit = defineEmits<{ profileChange: [message: string] }>()
const { drafts: recoveredDrafts, ...initialData } = props.initial
const data = ref<PrototypeData>(initialData)
watch(() => data.value.theme, theme => desktopChrome?.setTheme(theme), { immediate: true })
const page = ref<Page>('notes')
const selectedNoteId = ref('')
const selectedTaskId = ref('')
const selectedTrash = ref('')
const noteFilter = ref('*')
const taskFilter = ref('*')
const search = ref('')
const quickTask = ref('')
const showDone = ref(false)
const editingNote = ref(false)
const hiddenList = ref(false)
const drawer = ref(false)
const noteMenuButton = ref<HTMLButtonElement>()
const taskMenuButton = ref<HTMLButtonElement>()
const listMenu = ref<HTMLElement | null>(null)
const listMenuTarget = shallowRef<ListMenu>()
let listMenuAnchor: HTMLElement | null = null
const settingsTab = ref<'theme' | 'trash' | 'cloud'>('theme')
const connection = ref<CloudSettings>({ url: 'https://dav.jianguoyun.com/dav/', username: '', configured: false })
const cloudForm = ref({ url: connection.value.url, username: '', password: '' })
const connectionBusy = ref(false)
const connectionFeedback = ref<Feedback>()
const profileBusy = ref(false)
const refreshingCloud = ref(false)
const cloudEntries = ref<CloudEntry[]>([])
const updateIds = ref(new Set<string>())
const updatesOnly = ref(false)
const catalogError = ref('')
const listedCloudNotes = computed(() => updatesOnly.value
  ? cloudEntries.value.filter(entry => updateIds.value.has(entry.id)) : cloudEntries.value)
const cloudListLoading = ref(false)
const cloudPullFeedback = ref<Feedback>()
const cloudPullTarget = ref<CloudEntry>()
const noteChangeBusy = ref(false)
const localNotesById = computed(() => new Map(data.value.notes.map(note => [note.id, note])))
const downloadingNote = ref('')
const uploadSelection = ref<string[]>([])
const uploading = ref(false)
const sharedBusy = ref(false)
const syncFeedback = ref<Feedback>()
const syncConfirmation = ref<Confirmation>()
const downloadFeedback = ref<Feedback & { id: string }>()
const cloudBusy = computed(() => connectionBusy.value || refreshingCloud.value || uploading.value ||
  sharedBusy.value || cloudListLoading.value || noteChangeBusy.value || Boolean(downloadingNote.value))
const syncActionsDisabled = computed(() => cloudBusy.value || Boolean(syncConfirmation.value))
const feedbackLabels: Record<Feedback['status'], string> = {
  busy: '进行中', success: '成功', warning: '需处理', error: '失败', info: '提示',
}
const drafts = shallowReactive(new Map<string, NoteDraft>(recoveredDrafts))
const checkpointed = shallowReactive(new Map(drafts))
const draftWriteError = ref(false)
let draftTimer: ReturnType<typeof setTimeout>
const failedDrafts = shallowReactive(new Set<string>())
const metadataError = ref(false)
const storageError = computed(() => metadataError.value || failedDrafts.size > 0)
const saving = ref(false)
const closing = ref(false)
const notice = ref('')
const modal = ref<Modal | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const syncCancelButton = ref<HTMLButtonElement | null>(null)
const titleInput = ref<HTMLInputElement | null>(null)
const taskTitleInput = ref<HTMLInputElement | null>(null)
const titleComposing = ref(false)
const richEditor = ref<InstanceType<typeof RichNoteEditor> | null>(null)
const insertValue = ref('')
const insertBlockMath = ref(false)
const insertError = ref('')
const insertLabels: Record<InsertType, string> = { link: '插入链接', image: '插入图片', math: '插入公式' }

const categoryId = ref('')
const categoryDraft = ref({ name: '', parent: '', taskEnabled: false })
const categoryError = ref('')
const moveTarget = ref('')
const linkSearch = ref('')
const linkTitle = ref('')

const accents = ['#366456', '#3d6488', '#735c91', '#9a604b', '#596441']
const accentInk = computed(() => {
  const value = data.value.accent.slice(1)
  const channels = value.match(/.{2}/g)?.map(channel => {
    const normalized = Number.parseInt(channel, 16) / 255
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
  })
  return channels && channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722 > 0.179
    ? '#101713' : '#ffffff'
})

const categoriesById = computed(() => new Map(data.value.categories.map(category => [category.id, category])))
const roots = computed(() => data.value.categories.filter(category => !category.parent))
const orderedCategories = computed(() => roots.value.flatMap(root => [
  root, ...data.value.categories.filter(category => category.parent === root.id),
]))
const activeNotes = computed(() => data.value.notes.filter(note => !note.deleted))
const pendingUploads = computed(() => activeNotes.value
  .filter(note => note.downloaded && note.sync !== 'synced')
  .sort((a, b) => b.updated - a.updated))
const readyUploads = computed(() => pendingUploads.value.filter(note => note.sync !== 'conflict'))
const selectedUploads = computed(() => readyUploads.value.filter(note => uploadSelection.value.includes(note.id)))
const trash = computed(() => data.value.notes.filter(note => note.deleted)
  .sort((a, b) => (b.deleted ?? 0) - (a.deleted ?? 0)))
const pendingCount = computed(() => data.value.tasks.filter(task => !task.done).length)
const visibleNotes = computed(() => {
  const query = search.value.trim().toLocaleLowerCase()
  const filter = noteFilter.value
  return activeNotes.value.filter(note => {
    const category = categoriesById.value.get(note.category)
    const content = drafts.get(note.id) ?? note
    const categoryMatches = filter === '*' || (category?.id ?? '') === filter ||
      (filter !== '' && category?.parent === filter)
    return categoryMatches && (!query || content.title.toLocaleLowerCase().includes(query) ||
      (note.downloaded && content.body.toLocaleLowerCase().includes(query)))
  }).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated - a.updated)
})
const selectedNote = computed(() => activeNotes.value.find(note => note.id === selectedNoteId.value))
const selectedDraft = computed(() => drafts.get(selectedNoteId.value))
const selectedTitle = computed({
  get: () => selectedDraft.value?.title ?? selectedNote.value?.title ?? '',
  set: (title: string) => {
    if (selectedNote.value) editDraft(selectedNote.value, { title })
  },
})
const noteTasks = computed(() => data.value.tasks.filter(task => task.noteIds.includes(selectedNoteId.value)))
const taskSummary = computed(() => noteTasks.value.find(task => !task.done)?.title ||
  (noteTasks.value.length ? '已全部完成（' + noteTasks.value.length + '）' : '关联任务'))
const linkedTasks = computed(() => {
  const entry = modal.value
  if (entry?.kind !== 'link' || entry.from !== 'note') return []
  return data.value.tasks.filter(task => task.noteIds.includes(entry.id))
})

const today = localDate()
const priorities = { high: 0, normal: 1, low: 2 }
const visibleTasks = computed(() => data.value.tasks
  .filter(task => taskFilter.value === '*' || task.category === taskFilter.value)
  .sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a)) ||
    priorities[a.priority] - priorities[b.priority] ||
    (a.due || '9999').localeCompare(b.due || '9999') || b.created - a.created))
const pendingTasks = computed(() => visibleTasks.value.filter(task => !task.done))
const doneTasks = computed(() => visibleTasks.value.filter(task => task.done))
const selectedTask = computed(() => visibleTasks.value.find(task => task.id === selectedTaskId.value))
const taskNotes = computed(() => activeNotes.value.filter(note => selectedTask.value?.noteIds.includes(note.id)))
const conflicts = computed(() => activeNotes.value.filter(note => note.sync === 'conflict').length +
  Number(data.value.sharedSync === 'conflict'))
const failures = computed(() => activeNotes.value.filter(note => note.sync === 'failed').length +
  Number(data.value.sharedSync === 'failed'))

const linkOptions = computed(() => {
  if (modal.value?.kind !== 'link') return []
  const { from, id } = modal.value
  const query = linkSearch.value.trim().toLocaleLowerCase()
  const items = from === 'note'
    ? data.value.tasks.filter(task => !task.noteIds.includes(id))
    : activeNotes.value.filter(note => !data.value.tasks.find(task => task.id === id)?.noteIds.includes(note.id))
  return items.filter(item => item.title.toLocaleLowerCase().includes(query))
})

let editRevision = 0
let savedRevision = 0
let writeQueue = Promise.resolve(true)
let metadataScheduled = false
let applyingSavedDrafts = false

type UploadUpdate = { before: Note; result: UploadResult }
type SharedRestore = { shared: SharedData; fromCloud: boolean }
type NoteChange =
  | { kind: 'purge'; id: string }
  | { kind: 'pull'; note: Note; before?: Note; copy?: Note }

function applyNoteChange(value: PrototypeData, change: NoteChange) {
  const id = change.kind === 'purge' ? change.id : change.note.id
  const index = value.notes.findIndex(note => note.id === id)
  if (change.kind === 'purge') {
    if (!value.notes[index]?.deleted) throw new Error('笔记已不在回收站')
    value.notes.splice(index, 1)
    value.backups = value.backups.filter(backup => backup.kind !== 'note' || backup.value.id !== id)
    for (const task of value.tasks) {
      if (!task.noteIds.includes(id)) continue
      task.noteIds = task.noteIds.filter(noteId => noteId !== id)
      if (value.sharedSync !== 'conflict') value.sharedSync = 'pending'
    }
    return
  }
  const current = localCloudNote(id)
  if (drafts.has(id) || (change.before ? !current || !sameNoteVersion(current, change.before) : current))
    throw new Error('本机笔记已变化，请重试')
  if (change.copy) {
    value.notes.push(change.copy)
  } else if (change.before?.downloaded || (change.before && change.before.sync !== 'synced')) {
    value.backups = [{
      id: crypto.randomUUID(), kind: 'note', date: Date.now(),
      label: change.before.title || '无标题笔记', value: snapshot(change.before),
    }]
  }
  if (index === -1) value.notes.push(change.note)
  else value.notes[index] = change.note
}

function sameNoteVersion(note: Note, before: Note) {
  return note.title === before.title && note.body === before.body && note.bodyDocument === before.bodyDocument
    && note.sync === before.sync && note.updated === before.updated && note.deleted === before.deleted
    && note.category === before.category && note.pinned === before.pinned && note.remoteVersion === before.remoteVersion
}

function retainedNoteCategories(current: PrototypeData, incoming: Category[]) {
  const retained = new Map(incoming.map(category => [category.id, category]))
  const local = new Map(current.categories.map(category => [category.id, category]))
  for (const note of current.notes) {
    let id = note.category
    while (id && !retained.has(id)) {
      const category = local.get(id)
      if (!category) break
      retained.set(id, category)
      id = category.parent
    }
  }
  return [...retained.values()]
}

async function writeSnapshot(entries: DraftEntry[], uploads: readonly UploadUpdate[], restore?: SharedRestore, noteChange?: NoteChange) {
  entries = entries.filter(([id]) => drafts.has(id))
  const revision = editRevision
  if (!entries.length && !uploads.length && !restore && !noteChange && savedRevision === revision) return true
  saving.value = true
  try {
    const value = snapshot(data.value)
    if (noteChange) applyNoteChange(value, noteChange)
    if (restore) {
      const { tasks, categories } = value
      value.backups = [{
        id: crypto.randomUUID(), kind: 'shared', date: Date.now(),
        label: '恢复前的任务和分类', value: { tasks, categories },
      }]
      value.tasks = snapshot(restore.shared.tasks)
      value.categories = retainedNoteCategories(value, snapshot(restore.shared.categories))
      value.sharedSync = restore.fromCloud && value.categories.length === restore.shared.categories.length ? 'synced' : 'pending'
    }
    const storedNotes = new Map(value.notes.map(note => [note.id, note]))
    const updated = Date.now()
    const commits = entries.flatMap(([id, draft]) => {
      const saved = storedNotes.get(id)
      const note = activeNotes.value.find(item => item.id === id)
      if (!saved || !note) return []
      const previousSync = note.sync
      const { title, body, bodyDocument } = snapshot(draft)
      Object.assign(saved, { title, body, bodyDocument, updated })
      markNote(saved)
      return [{ note, draft, previousSync, sync: saved.sync }]
    })
    const uploaded = uploads.flatMap(({ before, result }) => {
      const note = data.value.notes.find(item => item.id === result.id)
      const saved = storedNotes.get(result.id)
      if (!note || !saved || note.remoteVersion !== before.remoteVersion) return []
      const next = { remoteVersion: result.version ?? note.remoteVersion }
      const state = sameNoteVersion(note, before)
        ? { sync: result.status, syncError: result.message }
        : {}
      Object.assign(saved, next, state)
      return [{ note, previous: { ...note }, next, state }]
    })
    const cleared: DraftChange[] = commits.filter(({ note, draft }) => drafts.get(note.id) === draft)
      .map(({ note }) => [note.id, null])
    if (desktopStore) await desktopStore.save(value, cleared)
    else savePrototype(value, cleared)
    for (const [id] of cleared) checkpointed.delete(id)
    savedRevision = revision
    metadataError.value = false
    applyingSavedDrafts = true
    if (noteChange) {
      data.value.notes = value.notes
      data.value.backups = value.backups
      if (noteChange.kind === 'purge') {
        data.value.tasks = value.tasks
        data.value.sharedSync = value.sharedSync
      }
    }
    if (restore) {
      data.value.tasks = value.tasks
      data.value.categories = value.categories
      data.value.backups = value.backups
      data.value.sharedSync = value.sharedSync
      if (!value.tasks.some(task => task.id === selectedTaskId.value)) selectedTaskId.value = ''
      if (taskFilter.value !== '*' && !value.categories.some(category => category.id === taskFilter.value)) taskFilter.value = '*'
    }
    for (const { note, draft, previousSync, sync } of commits) {
      Object.assign(note, draft, { updated })
      if (note.sync === previousSync) note.sync = sync
      if (drafts.get(note.id) === draft) drafts.delete(note.id)
      failedDrafts.delete(note.id)
    }
    for (const { note, previous, next, state } of uploaded) {
      const unchanged = sameNoteVersion(note, previous)
      if (note.remoteVersion === previous.remoteVersion) Object.assign(note, next)
      if (unchanged) Object.assign(note, state)
    }
    return true
  } catch {
    if (revision !== savedRevision) metadataError.value = true
    for (const [id] of entries) failedDrafts.add(id)
    return false
  } finally {
    applyingSavedDrafts = false
    saving.value = false
  }
}

function persist(entries: DraftEntry[] = [], uploads: readonly UploadUpdate[] = [], restore?: SharedRestore, noteChange?: NoteChange) {
  writeQueue = writeQueue.then(() => writeSnapshot(entries, uploads, restore, noteChange))
  return writeQueue
}

watch(data, () => {
  if (applyingSavedDrafts) return
  editRevision += 1
  if (metadataScheduled) return
  metadataScheduled = true
  queueMicrotask(() => {
    metadataScheduled = false
    void persist()
  })
}, { deep: true, flush: 'sync' })

function editDraft(note: Note, changes: Partial<NoteDraft>) {
  const current = drafts.get(note.id) ?? { title: note.title, body: note.body, bodyDocument: note.bodyDocument }
  drafts.set(note.id, { ...current, ...changes })
  clearTimeout(draftTimer)
  draftTimer = setTimeout(() => queueDraftWrite(), 800)
}

function queueDraftWrite(discard = false) {
  writeQueue = writeQueue.then(async () => {
    const changes: DraftChange[] = discard ? [...drafts.keys()].map(id => [id, null])
      : [...drafts].filter(([id, draft]) => checkpointed.get(id) !== draft)
    try {
      if (changes.length) {
        if (desktopStore) await desktopStore.saveDrafts(snapshot(changes))
        else savePrototype(loadPrototype(), changes)
        for (const [id, draft] of changes) {
          if (draft) checkpointed.set(id, draft)
          else checkpointed.delete(id)
        }
      }
      draftWriteError.value = false
      return true
    } catch {
      draftWriteError.value = true
      return false
    }
  })
  return writeQueue
}

function composing() {
  return titleComposing.value || richEditor.value?.composing()
}

function saveCurrentNote() {
  if (composing()) {
    announce('请先确认输入法候选词，再保存')
  } else if (selectedDraft.value) {
    void persist([[selectedNoteId.value, selectedDraft.value]])
  }
}

function retrySaving() {
  if (composing()) {
    announce('请先确认输入法候选词，再保存')
    return
  }
  void persist([...drafts].filter(([id]) => failedDrafts.has(id)))
}

function handleNoteShortcut(event: KeyboardEvent) {
  if (!event.ctrlKey || event.altKey || event.shiftKey) return
  const key = event.key.toLowerCase()
  const ready = !event.isComposing && !modal.value && !closing.value && page.value === 'notes'
  if (key === 's') {
    event.preventDefault()
    if (ready && !event.repeat) saveCurrentNote()
  } else if (ready && richEditor.value && (key === 'f' || (key === 'h' && editingNote.value))) {
    event.preventDefault()
    if (!event.repeat) void richEditor.value.openFind(key === 'h')
  }
}

async function finishClose(action: 'save' | 'keep' | 'discard') {
  if (closing.value) return
  closing.value = true
  modal.value = null
  await nextTick()
  clearTimeout(draftTimer)
  if (await persist(action === 'save' ? [...drafts] : []) &&
      (action === 'save' || await queueDraftWrite(action === 'discard'))) desktopStore?.closeAfterSave()
  else {
    closing.value = false
    announce('保存失败，请在关闭窗口前重试')
  }
}

const stopWatchingClose = desktopStore?.onCloseRequest(() => {
  if (closing.value) return
  if (profileBusy.value) {
    announce('正在更新坚果云设置，请稍候')
    return
  }
  if (cloudBusy.value) {
    announce('云端操作尚未完成，请稍候')
    return
  }
  if (composing()) {
    announce('请先确认输入法候选词，再关闭窗口')
  } else if (drafts.size) {
    modal.value = { kind: 'close' }
  } else {
    void finishClose('keep')
  }
})
watch([selectedNoteId, page], () => {
  titleComposing.value = false
  showNotePreview()
  dismissListMenu()
})
onMounted(() => {
  if (drafts.size) announce('已恢复 ' + drafts.size + ' 篇本机草稿，可继续编辑或按 Ctrl+S 保存')
  window.addEventListener('keydown', handleNoteShortcut)
  window.addEventListener('resize', dismissListMenu)
  if (props.profileNotice) {
    connectionFeedback.value = { status: 'success', message: props.profileNotice }
    syncFeedback.value = connectionFeedback.value
    announce(props.profileNotice)
  }
  void initializeCloud()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleNoteShortcut)
  window.removeEventListener('resize', dismissListMenu)
  clearTimeout(noticeTimer)
  clearTimeout(draftTimer)
  stopWatchingClose?.()
})
watch(categoriesById, categories => {
  if (noteFilter.value && noteFilter.value !== '*' && !categories.has(noteFilter.value)) {
    noteFilter.value = '*'
  }
}, { flush: 'sync' })
watch([noteFilter, search], () => {
  if (!visibleNotes.value.some(note => note.id === selectedNoteId.value)) {
    selectedNoteId.value = visibleNotes.value[0]?.id ?? ''
  }
}, { immediate: true, flush: 'sync' })
watch(visibleTasks, tasks => {
  if (!tasks.some(task => task.id === selectedTaskId.value)) {
    selectedTaskId.value = tasks.find(task => !task.done)?.id ?? tasks[0]?.id ?? ''
  }
}, { immediate: true })
watch(modal, entry => {
  if (entry?.kind !== 'sync') syncConfirmation.value = undefined
  if (entry && !dialog.value?.open) dialog.value?.showModal()
  if (!entry && dialog.value?.open) dialog.value.close()
}, { flush: 'post' })
watch(syncConfirmation, confirmation => {
  if (confirmation) syncCancelButton.value?.focus()
}, { flush: 'post' })
watch(syncFeedback, (feedback, _, onCleanup) => {
  if (!feedback) return
  const timer = setTimeout(() => { syncFeedback.value = undefined }, 5000)
  onCleanup(() => clearTimeout(timer))
}, { flush: 'sync' })

let noticeTimer: ReturnType<typeof setTimeout>
function announce(message: string) {
  notice.value = message
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => { notice.value = '' }, 3600)
}

function categoryName(id: string) {
  const category = categoriesById.value.get(id)
  if (!category) return '未分类'
  if (!category.parent) return category.name
  const parent = categoriesById.value.get(category.parent)
  return parent ? parent.name + ' / ' + category.name : category.name
}

function dateLabel(value: number) {
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(value)
}

function dateTime(value: number) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(value)
}

function isOverdue(task: Task) {
  return !task.done && Boolean(task.due) && task.due < today
}

function taskDue(task: Task) {
  if (!task.due) return ''
  if (task.done) return task.due
  if (task.due < today) return '已逾期 · ' + task.due
  if (task.due === today) return '今天截止'
  return task.due
}

function openTaskDatePicker(event: MouseEvent) {
  const input = event.currentTarget as HTMLInputElement
  if (typeof input.showPicker !== 'function') return
  try {
    input.showPicker()
    event.preventDefault()
  } catch {
    // Keep the native calendar button available if the picker cannot be opened programmatically.
  }
}

function openNote(id: string) {
  noteFilter.value = '*'
  search.value = ''
  selectNote(id)
  page.value = 'notes'
}

function showNotePreview() {
  editingNote.value = false
}

function selectNote(id: string) {
  drawer.value = false
  showNotePreview()
  selectedNoteId.value = id
}

async function openListMenu(event: MouseEvent | KeyboardEvent, target: ListMenu) {
  const row = event.currentTarget as HTMLElement
  const anchor = row.matches('button') ? row : row.querySelector<HTMLElement>('.task-target')
  const menu = listMenu.value
  if (!anchor || !menu) return
  const bounds = anchor.getBoundingClientRect()
  const keyboard = event instanceof KeyboardEvent || (!event.clientX && !event.clientY)
  listMenuAnchor = anchor
  listMenuTarget.value = target
  await nextTick()
  if (listMenuTarget.value !== target || !anchor.isConnected) return
  if (!menu.matches(':popover-open')) menu.showPopover()
  placeMenuAtPoint(menu, keyboard ? bounds.left : event.clientX, keyboard ? bounds.bottom : event.clientY)
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}

function dismissListMenu() {
  if (listMenu.value?.matches(':popover-open')) listMenu.value.hidePopover()
  listMenuTarget.value = undefined
}

function handleListMenuKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    dismissListMenu()
    if (listMenuAnchor?.isConnected) listMenuAnchor.focus({ preventScroll: true })
    return
  }
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const options = Array.from(listMenu.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
  if (!options.length) return
  event.preventDefault()
  const current = options.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 :
    (current + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length
  options[next].focus()
}

function editListNote(note: Note) {
  if (composing()) return
  selectNote(note.id)
  void nextTick(startNoteEditing)
}

function editListTask(task: Task) {
  selectedTaskId.value = task.id
  void nextTick(() => taskTitleInput.value?.focus())
}

function startNoteEditing() {
  if (!selectedNote.value?.downloaded || composing()) return
  editingNote.value = true
  void nextTick(() => richEditor.value?.focus())
}

function finishNoteEditing() {
  if (composing()) {
    announce('请先确认输入法候选词，再返回预览')
    return
  }
  showNotePreview()
}

function openTask(id: string) {
  taskFilter.value = '*'
  selectedTaskId.value = id
  if (data.value.tasks.find(task => task.id === id)?.done) showDone.value = true
  page.value = 'tasks'
}

function createNote(task?: Task, title = '') {
  const category = !task && page.value === 'notes' && categoriesById.value.has(noteFilter.value)
    ? noteFilter.value
    : ''
  const note: Note = {
    id: crypto.randomUUID(), title, body: '', category,
    updated: Date.now(), pinned: false, downloaded: true, sync: 'pending',
  }
  data.value.notes.push(note)
  if (task) {
    task.noteIds.push(note.id)
    markShared()
  }
  if (task || page.value !== 'notes') noteFilter.value = '*'
  search.value = ''
  page.value = 'notes'
  selectedNoteId.value = note.id
  modal.value = null
  nextTick(() => titleInput.value?.focus())
}

function markNote(note: Note) {
  if (note.sync !== 'conflict') note.sync = 'pending'
}

function updateNote(note: Note) {
  note.updated = Date.now()
  markNote(note)
}

function togglePin(note: Note) {
  note.pinned = !note.pinned
  markNote(note)
}

function updateBody(id: string, content: NoteBody) {
  const note = activeNotes.value.find(item => item.id === id)
  if (!note) return
  editDraft(note, content)
}

function requireSavedNote(id: string) {
  if (!drafts.has(id)) return true
  announce('这篇笔记有未保存的修改，请先保存')
  return false
}

function markShared() {
  if (data.value.sharedSync !== 'conflict') data.value.sharedSync = 'pending'
}

function removeNote(note: Note) {
  if (!requireSavedNote(note.id)) return
  confirmAction('移入回收站', '「' + (note.title || '无标题笔记') + '」可在设置中查看和恢复。', '移入回收站', () => {
    note.deleted = Date.now()
    if (selectedNoteId.value === note.id) selectedNoteId.value = visibleNotes.value[0]?.id ?? ''
    announce('已移入回收站')
  }, true)
}

function restoreNote(note: Note) {
  delete note.deleted
  updateNote(note)
  openNote(note.id)
  announce('笔记已恢复')
}

function purgeNote(note: Note) {
  confirmAction('永久删除笔记',
    '将从本机永久删除「' + (note.title || '无标题笔记') + '」、对应的本机笔记备份和任务关联。坚果云副本会保留。',
    '永久删除', async () => {
      if (cloudBusy.value) {
        announce('请等待当前同步操作完成后重试')
        return
      }
      noteChangeBusy.value = true
      try {
        const saved = await persist([], [], undefined, { kind: 'purge', id: note.id })
        if (saved && selectedTrash.value === note.id) selectedTrash.value = ''
        announce(saved ? '已从本机永久删除笔记' : '永久删除失败，请重试')
      } finally {
        noteChangeBusy.value = false
      }
    }, true)
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, '') : '操作失败，请重试'
}

function cloudNoteFields(entry: CloudEntry) {
  return { title: entry.title, category: entry.category, updated: entry.updated, pinned: entry.pinned,
    deleted: entry.deleted, remoteVersion: entry.version }
}

function localCloudNote(id: string) {
  return localNotesById.value.get(id)
}

function cloudNoteLocation(note?: Note) {
  if (note?.deleted) return '在本机回收站'
  if (note?.downloaded || (note && note.sync !== 'synced')) return '本机已有'
  return '尚未下载'
}

async function loadCloudNotes() {
  if (!desktopCloud || !connection.value.configured || cloudBusy.value) return
  cloudPullTarget.value = undefined
  cloudListLoading.value = true
  cloudPullFeedback.value = { status: 'busy', message: '正在读取云端笔记列表…' }
  try {
    await readCloudCatalog()
    cloudPullFeedback.value = undefined
  } catch (error) {
    catalogError.value = errorMessage(error)
    cloudPullFeedback.value = { status: 'error', message: '读取云端笔记列表失败。' + errorMessage(error) }
  } finally {
    cloudListLoading.value = false
  }
}

function openCloudNotes(onlyUpdates = false) {
  updatesOnly.value = onlyUpdates
  cloudPullTarget.value = undefined
  cloudPullFeedback.value = undefined
  modal.value = { kind: 'cloud-notes' }
  if (!onlyUpdates) void loadCloudNotes()
}

async function readCloudCatalog() {
  const entries = await desktopCloud!.catalog()
  cloudEntries.value = entries.filter(entry => !entry.deleted ||
    (localCloudNote(entry.id) && !localCloudNote(entry.id)?.deleted)).sort((a, b) => b.updated - a.updated)
  updateIds.value = new Set(cloudEntries.value.filter(entry => {
    const note = localCloudNote(entry.id)
    return !note || (!note.deleted && note.remoteVersion !== entry.version)
  }).map(entry => entry.id))
  catalogError.value = ''
  return entries
}

function cloudUpdateLabel(entry: CloudEntry) {
  const note = localCloudNote(entry.id)
  if (entry.deleted) return '云端已删除'
  if (!updateIds.value.has(entry.id)) return cloudNoteLocation(note)
  if (!note) return '云端新增'
  if (drafts.has(entry.id)) return '云端有更新 · 本机有草稿'
  return note.sync === 'synced' ? '云端有更新' : '两端均有修改'
}

function requestCloudPull(entry: CloudEntry) {
  if (drafts.has(entry.id)) {
    cloudPullFeedback.value = { status: 'warning', message: '这篇笔记有未保存的修改，请先保存后再拉取。' }
    return
  }
  if (!entry.deleted && cloudNoteLocation(localCloudNote(entry.id)) === '尚未下载') void pullCloudNote(entry)
  else cloudPullTarget.value = entry
}

async function pullCloudNote(selected: CloudEntry) {
  if (!desktopCloud || !connection.value.configured || cloudBusy.value || drafts.has(selected.id)) return
  cloudPullTarget.value = undefined
  const current = localCloudNote(selected.id)
  const before = current ? { ...current } : undefined
  const title = '「' + (selected.title || '无标题笔记') + '」'
  downloadingNote.value = selected.id
  cloudPullFeedback.value = { status: 'busy', message: '正在拉取' + title + '…' }
  try {
    if (selected.deleted) {
      const latest = (await readCloudCatalog()).find(entry => entry.id === selected.id)
      if (!latest?.deleted || latest.version !== selected.version || !before || drafts.has(selected.id))
        throw new Error('笔记状态已变化，请刷新后重试。')
      const note = { ...before, deleted: latest.deleted, remoteVersion: latest.version, sync: 'synced' as const, syncError: undefined }
      if (!await persist([], [], undefined, { kind: 'pull', note, before })) throw new Error('写入本机失败，请重试。')
      updateIds.value.delete(note.id)
      cloudEntries.value = cloudEntries.value.filter(entry => entry.id !== note.id)
      cloudPullFeedback.value = { status: 'success', message: title + '已移入本机回收站。' }
      return
    }
    const { entry, body, bodyDocument } = await desktopCloud.download(selected.id)
    if (entry.id !== selected.id || entry.deleted) throw new Error('该笔记已无法从云端下载。')
    const note: Note = {
      id: entry.id, ...cloudNoteFields(entry), body, bodyDocument, downloaded: true, sync: 'synced',
    }
    if (!categoriesById.value.has(note.category)) note.category = ''
    const saved = await persist([], [], undefined, { kind: 'pull', note, before })
    if (saved) updateIds.value.delete(entry.id)
    cloudPullFeedback.value = saved
      ? { status: 'success', message: title + '已保存到本机。' }
      : { status: 'error', message: title + '写入本机失败，请重试。' }
  } catch (error) {
    cloudPullFeedback.value = { status: 'error', message: '拉取' + title + '失败。' + errorMessage(error) }
  } finally {
    downloadingNote.value = ''
  }
}

async function downloadNote(note: Note) {
  if (!desktopCloud || !connection.value.configured || cloudBusy.value || !requireSavedNote(note.id)) return
  const report = (status: Feedback['status'], message: string) => {
    downloadFeedback.value = { id: note.id, status, message }
    syncFeedback.value = { status, message }
  }
  const title = '「' + (note.title || '无标题笔记') + '」'
  downloadingNote.value = note.id
  report('busy', '正在下载' + title + '的正文…')
  try {
    const { entry, body, bodyDocument } = await desktopCloud.download(note.id)
    if (!requireSavedNote(note.id)) {
      report('warning', '已读取' + title + '的云端正文。本机有未保存的修改，请先保存后再下载。')
      return
    }
    Object.assign(note, cloudNoteFields(entry), { body, bodyDocument, downloaded: true, sync: 'synced', syncError: undefined })
    if (await persist()) {
      updateIds.value.delete(note.id)
      report('success', title + '的正文已下载并保存到本机。')
    }
    else report('error', title + '的正文已下载，但写入本机失败。请重试本地保存。')
  } catch (error) {
    report('error', '下载' + title + '的正文失败。' + errorMessage(error))
  } finally {
    downloadingNote.value = ''
  }
}

async function keepBoth(note: Note) {
  if (!desktopCloud || !connection.value.configured || cloudBusy.value ||
    (note.sync !== 'conflict' && (note.sync === 'synced' || !updateIds.value.has(note.id)))) return
  const feedback = modal.value?.kind === 'cloud-notes' ? cloudPullFeedback : syncFeedback
  if (drafts.has(note.id)) {
    feedback.value = { status: 'warning', message: '请先按 Ctrl+S 保存这篇笔记的草稿，再保留两个版本。' }
    return
  }
  const before = { ...note }
  downloadingNote.value = note.id
  feedback.value = { status: 'busy', message: '正在读取云端版本…' }
  try {
    const { entry, body, bodyDocument } = await desktopCloud.download(note.id)
    if (entry.id !== note.id || entry.deleted) throw new Error('云端笔记已变化，请刷新后重试')
    const original: Note = { id: note.id, ...cloudNoteFields(entry), body, bodyDocument, downloaded: true, sync: 'synced' }
    if (!categoriesById.value.has(original.category)) original.category = ''
    const updated = Date.now()
    const copy: Note = {
      id: crypto.randomUUID(), title: (before.title || '无标题笔记') + '（本机副本 · ' + dateTime(updated) + '）',
      body: before.body, bodyDocument: before.bodyDocument, category: before.category, pinned: before.pinned,
      downloaded: true, updated, sync: 'pending',
    }
    if (!await persist([], [], undefined, { kind: 'pull', note: original, before, copy }))
      throw new Error('未能保存两个版本，请重试')
    updateIds.value.delete(note.id)
    feedback.value = { status: 'success', message: '原笔记已采用云端版本。' + copy.title + '已加入待上传列表。' }
  } catch (error) {
    feedback.value = { status: 'error', message: errorMessage(error) }
  } finally {
    downloadingNote.value = ''
  }
}

function exportNote(note: Note) {
  let markdown
  const content = drafts.get(note.id) ?? note
  try {
    const currentMarkdown = note.id === selectedNoteId.value ? richEditor.value?.markdown() : undefined
    markdown = currentMarkdown ?? noteBodyMarkdown(content)
  } catch {
    announce('Markdown 导出失败')
    return
  }
  const title = content.title || '无标题笔记'
  const url = URL.createObjectURL(new Blob(['# ' + title + '\n\n' + markdown], { type: 'text/markdown;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = title.replace(/[<>:"/\\|?*]/g, '_') + '.md'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  announce('已生成 Markdown')
}

function createTask(title: string, note?: Note) {
  const name = title.trim()
  if (!name) return
  const noteCategory = data.value.categories.find(category => category.id === note?.category)
  const root = roots.value.find(category => category.id === (noteCategory?.parent || noteCategory?.id))
  const task: Task = {
    id: crypto.randomUUID(), title: name, category: root?.taskEnabled ? root.id : '',
    priority: 'normal', due: '', created: Date.now(), done: false, noteIds: note ? [note.id] : [],
  }
  data.value.tasks.push(task)
  markShared()
  quickTask.value = ''
  modal.value = null
  if (!note) openTask(task.id)
  announce(note ? '已新建并关联任务' : '已添加待办')
}

function toggleTask(task: Task) {
  task.done = !task.done
  if (task.done && selectedTaskId.value === task.id) showDone.value = true
  markShared()
  announce(task.done ? '已标记完成' : '已恢复为待办')
}

function removeTask(task: Task) {
  confirmAction('删除任务', '将删除「' + task.title + '」及其关联。笔记仍可访问。', '删除任务', () => {
    data.value.tasks = data.value.tasks.filter(item => item.id !== task.id)
    markShared()
    announce('任务已删除')
  }, true)
}

function openLink(from: 'note' | 'task', id: string) {
  linkTitle.value = from === 'note' && id === selectedNoteId.value
    ? (richEditor.value?.selectionText() ?? '').trim().slice(0, 100)
    : ''
  linkSearch.value = ''
  modal.value = { kind: 'link', from, id }
}

function linkExisting(id: string) {
  const entry = modal.value
  if (entry?.kind !== 'link') return
  const task = data.value.tasks.find(item => item.id === (entry.from === 'note' ? id : entry.id))
  const noteId = entry.from === 'note' ? entry.id : id
  if (!task || task.noteIds.includes(noteId)) return
  task.noteIds.push(noteId)
  markShared()
  modal.value = null
  announce('关联已建立')
}

function linkNew() {
  const entry = modal.value
  const title = linkTitle.value.trim()
  if (entry?.kind !== 'link' || !title) return
  if (entry.from === 'note') {
    const note = activeNotes.value.find(item => item.id === entry.id)
    if (note) createTask(title, note)
  } else {
    const task = data.value.tasks.find(item => item.id === entry.id)
    if (task) {
      createNote(task, title)
      announce('已新建并关联笔记')
    }
  }
}

function unlink(task: Task, noteId: string) {
  task.noteIds = task.noteIds.filter(id => id !== noteId)
  markShared()
  announce('关联已解除')
}

function editCategory(category?: Category, parent = '') {
  categoryId.value = category?.id ?? ''
  categoryDraft.value = category
    ? { name: category.name, parent: category.parent, taskEnabled: category.taskEnabled }
    : { name: '', parent, taskEnabled: false }
  categoryError.value = ''
}

function openCategories() {
  editCategory()
  modal.value = { kind: 'categories', returnNote: modal.value?.kind === 'move' ? modal.value.id : undefined }
}

function saveCategory() {
  const name = categoryDraft.value.name.trim()
  const { parent, taskEnabled } = categoryDraft.value
  if (!name) return
  if (data.value.categories.some(item => item.parent === parent && item.name === name && item.id !== categoryId.value)) {
    categoryError.value = '该层级已存在同名分类'
    return
  }
  const category = data.value.categories.find(item => item.id === categoryId.value)
  if (category) Object.assign(category, { name, parent, taskEnabled })
  else {
    const id = crypto.randomUUID()
    data.value.categories.push({ id, name, parent, taskEnabled: !parent && taskEnabled })
    if (modal.value?.kind === 'categories' && modal.value.returnNote) {
      moveTarget.value = id
      modal.value = { kind: 'move', id: modal.value.returnNote }
    }
  }
  markShared()
  editCategory()
  announce(category ? '分类已更新' : '分类已创建')
}

function removeCategory(category: Category) {
  const ids = new Set([category.id, ...data.value.categories.filter(item => item.parent === category.id).map(item => item.id)])
  const notes = data.value.notes.filter(note => ids.has(note.category))
  const tasks = data.value.tasks.filter(task => ids.has(task.category))
  const target = category.parent ? categoryName(category.parent) : '未分类'
  const impact = notes.length + ' 篇笔记将转入「' + target + '」' +
    (category.parent ? '。' : '，' + tasks.length + ' 项任务将转入「未分类」。所属小类也将删除。')
  confirmAction('删除「' + category.name + '」', impact, '删除分类', () => {
    notes.forEach(note => {
      note.category = category.parent
      if (note.downloaded && !note.deleted) markNote(note)
    })
    tasks.forEach(task => { task.category = '' })
    data.value.categories = data.value.categories.filter(item => !ids.has(item.id))
    if (ids.has(noteFilter.value)) noteFilter.value = '*'
    if (ids.has(taskFilter.value)) taskFilter.value = '*'
    markShared()
    openCategories()
    announce('分类已删除，内容已迁移')
  }, true)
}

function openMove(note: Note) {
  moveTarget.value = note.category
  modal.value = { kind: 'move', id: note.id }
}

function moveNote() {
  if (modal.value?.kind !== 'move') return
  const id = modal.value.id
  const note = activeNotes.value.find(item => item.id === id)
  if (!note) return
  note.category = moveTarget.value
  updateNote(note)
  openNote(note.id)
  modal.value = null
  announce('分类已更新')
}

function applyFormat(id: FormatId, value?: FormatValue) {
  const editor = richEditor.value
  if (!editingNote.value || !editor) return
  if (id === 'link' || id === 'math' || (id === 'image' && value === 'url')) {
    insertValue.value = ''
    insertBlockMath.value = false
    insertError.value = ''
    modal.value = { kind: 'insert', type: id }
    return
  }
  if (!editor.apply(id, value)) announce('当前选区无法应用此格式')
}

function submitEditorInsert() {
  if (modal.value?.kind !== 'insert') return
  const type = modal.value.type
  const value = insertValue.value.trim()
  if (!value) return
  try {
    if (richEditor.value?.insert(type, value, insertBlockMath.value)) {
      modal.value = null
      void nextTick(() => richEditor.value?.focus())
    } else insertError.value = '当前选区无法插入'
  } catch {
    insertError.value = type === 'math' ? '无法插入此公式' : '请输入完整的 HTTP 或 HTTPS 地址'
  }
}

function confirmAction(title: string, message: string, action: string, run: () => void, danger = false) {
  const confirmation = { title, message, action, run, danger }
  if (modal.value?.kind === 'sync') syncConfirmation.value = confirmation
  else modal.value = { kind: 'confirm', ...confirmation }
}

function runConfirmed() {
  if (modal.value?.kind !== 'confirm') return
  const { run } = modal.value
  modal.value = null
  run()
}

function cancelSyncConfirmation() {
  if (!syncConfirmation.value) return
  syncFeedback.value = { status: 'info', message: '已取消：' + syncConfirmation.value.title }
  syncConfirmation.value = undefined
}

function confirmSyncAction() {
  const confirmation = syncConfirmation.value
  syncConfirmation.value = undefined
  confirmation?.run()
}

function cancelDialog(event: Event) {
  if (modal.value?.kind === 'cloud-notes') {
    if (cloudPullTarget.value || cloudBusy.value) event.preventDefault()
    cloudPullTarget.value = undefined
    return
  }
  if (modal.value?.kind !== 'sync') return
  if (syncConfirmation.value) {
    event.preventDefault()
    cancelSyncConfirmation()
  } else if (cloudBusy.value) event.preventDefault()
}

function openSyncDialog() {
  uploadSelection.value = readyUploads.value.map(note => note.id)
  modal.value = { kind: 'sync' }
}

async function uploadNotes(notes: readonly Note[]) {
  if (cloudBusy.value || !notes.length) return
  if (!desktopCloud || !connection.value.configured) {
    syncFeedback.value = { status: 'warning', message: '上传笔记前，请先在设置中连接坚果云。' }
    return
  }
  uploading.value = true
  syncFeedback.value = { status: 'busy', message: '正在上传 ' + notes.length + ' 篇笔记…' }
  try {
    if (!await persist()) {
      syncFeedback.value = { status: 'error', message: '上传未开始。本地保存失败，待上传笔记已保留。' }
      return
    }
    const versions = new Map(notes.map(note => [note.id, { ...note }]))
    const results = await desktopCloud.upload([...versions.keys()])
    const updates = results.map(result => ({ before: versions.get(result.id)!, result }))
    const completed = results.filter(result => result.status === 'synced').length
    const failed = results.filter(result => result.status === 'failed').length
    const conflicted = results.filter(result => result.status === 'conflict').length
    const unprocessed = notes.length - results.length
    const summary = [completed + ' 篇成功', failed ? failed + ' 篇失败' : '',
      conflicted ? conflicted + ' 篇冲突' : '', unprocessed ? unprocessed + ' 篇未处理' : '']
      .filter(Boolean).join('，')
    if (!await persist([], updates)) {
      syncFeedback.value = { status: 'error', message: '云端返回：' + summary + '。无法保存本地状态，请重试以核对云端结果。' }
      return
    }
    const readyIds = new Set(readyUploads.value.map(note => note.id))
    for (const result of results) if (result.status === 'synced') updateIds.value.delete(result.id)
    uploadSelection.value = uploadSelection.value.filter(id => readyIds.has(id))
    const issue = results.find(result => result.message)?.message
    syncFeedback.value = {
      status: completed === notes.length ? 'success' : failed === notes.length ? 'error' : 'warning',
      message: '笔记上传：' + summary + '。' + (issue ? ' ' + issue : ''),
    }
  } catch (error) {
    syncFeedback.value = { status: 'error', message: '笔记上传失败。' + errorMessage(error) + '，待上传笔记已保留。' }
  } finally {
    uploading.value = false
  }
}

function applyConnection(settings: CloudSettings) {
  connection.value = settings
  cloudForm.value = { url: settings.url, username: settings.username, password: '' }
}

async function initializeCloud() {
  if (!desktopCloud) return
  try {
    applyConnection(await desktopCloud.settings())
    if (connection.value.configured) {
      const result = await refreshCatalog(!props.profileNotice)
      if (props.profileNotice && result?.status === 'error') {
        syncFeedback.value = { status: 'warning', message: props.profileNotice + ' ' + result.message }
      }
    }
  } catch (error) {
    connectionFeedback.value = { status: 'error', message: '读取坚果云设置失败。' + errorMessage(error) }
    syncFeedback.value = connectionFeedback.value
  }
}

async function updateConnection(action: 'test' | 'configure' | 'disconnect') {
  if (!desktopCloud || cloudBusy.value) return
  const label = { test: '测试坚果云连接', configure: '保存坚果云连接', disconnect: '断开坚果云连接' }[action]
  const changingProfile = action === 'disconnect' || (action === 'configure' &&
    (!connection.value.configured || cloudForm.value.url.trim().replace(/\/+$/, '') !== connection.value.url.replace(/\/+$/, '')
      || cloudForm.value.username.trim() !== connection.value.username))
  if (changingProfile && drafts.size) {
    connectionFeedback.value = { status: 'warning', message: '请先保存草稿，再切换笔记空间。' }
    return
  }
  connectionBusy.value = true
  profileBusy.value = action !== 'test'
  connectionFeedback.value = { status: 'busy', message: '正在' + label + '…' }
  try {
    if (action === 'test') {
      await desktopCloud.test({ ...cloudForm.value })
      connectionFeedback.value = { status: 'success', message: '坚果云连接测试通过。' }
      return
    }
    if (!await persist()) throw new Error('本地保存失败，请重试后再切换')
    if (action === 'disconnect') {
      await desktopCloud.disconnect()
      emit('profileChange', '已断开坚果云连接，已返回本机笔记空间。')
    } else {
      const result = await desktopCloud.configure({ ...cloudForm.value })
      applyConnection(result.settings)
      if (result.changed) emit('profileChange', '坚果云连接已保存，已切换到该账号的笔记空间。')
      else connectionFeedback.value = { status: 'success', message: '坚果云连接已保存。' }
    }
  } catch (error) {
    connectionFeedback.value = { status: 'error', message: label + '失败。' + errorMessage(error) }
  } finally {
    connectionBusy.value = false
    profileBusy.value = false
  }
}

function openCloudSettings() {
  modal.value = null
  settingsTab.value = 'cloud'
  page.value = 'settings'
}

async function refreshCatalog(report = true): Promise<Feedback | undefined> {
  if (!desktopCloud || !connection.value.configured || refreshingCloud.value) return
  refreshingCloud.value = true
  if (report) syncFeedback.value = { status: 'busy', message: '正在刷新坚果云笔记目录…' }
  let result: Feedback
  try {
    const entries = await readCloudCatalog()
    const local = new Map(data.value.notes.map(note => [note.id, note]))
    for (const entry of entries) {
      const note = local.get(entry.id)
      if (note && !note.deleted && note.sync === 'synced' && !drafts.has(note.id)) {
        if (note.remoteVersion === entry.version && !note.category && categoriesById.value.has(entry.category)) {
          note.category = entry.category
        }
      }
    }
    result = await persist()
      ? { status: 'success', message: '云端目录已刷新，读取到 ' + entries.filter(entry => !entry.deleted).length + ' 篇笔记。' }
      : { status: 'error', message: '已读取云端目录，但写入本机失败。请重试。' }
  } catch (error) {
    catalogError.value = errorMessage(error)
    result = { status: 'error', message: '刷新云端目录失败。' + errorMessage(error) }
  } finally {
    refreshingCloud.value = false
  }
  if (report) syncFeedback.value = result
  return result
}

function sharedBackupSummary(backup: CloudSharedBackup) {
  return dateTime(backup.savedAt) + ' · ' + backup.tasks.length + ' 项任务 · ' + backup.categories.length + ' 个分类'
}

async function inspectSharedBackup(action: 'backup' | 'restore') {
  const cloud = desktopCloud
  if (!cloud || !connection.value.configured || cloudBusy.value) return
  sharedBusy.value = true
  syncFeedback.value = { status: 'busy', message: '正在读取云端任务备份…' }
  try {
    const backup = await cloud.readShared()
    if (modal.value?.kind !== 'sync') return
    if (action === 'backup' && !backup) {
      await writeSharedBackup(null)
      return
    }
    if (!backup) {
      syncFeedback.value = { status: 'info', message: '坚果云上还没有可恢复的任务备份。' }
    } else if (action === 'restore') {
      syncFeedback.value = { status: 'info', message: '已读取云端任务备份，等待确认恢复。' }
      confirmAction('从云端恢复任务', '云端备份于 ' + sharedBackupSummary(backup) +
        '。恢复会替换本机任务及其关联，并用恢复前的本机快照替换已有的本机备份。',
      '确认恢复', () => void restoreShared(backup, true), true)
    } else if (!backup.version) {
      syncFeedback.value = { status: 'error', message: '云端任务备份缺少版本标识，无法覆盖。' }
    } else {
      syncFeedback.value = { status: 'info', message: '云端已有任务备份，等待确认覆盖。' }
      const version = backup.version
      confirmAction('覆盖云端任务备份', '现有备份于 ' + sharedBackupSummary(backup) +
        '。将用本机当前的任务和分类覆盖这份备份。',
      '确认覆盖', () => void writeSharedBackup(version), true)
    }
  } catch (error) {
    syncFeedback.value = { status: 'error', message: '读取云端任务备份失败。' + errorMessage(error) }
  } finally {
    sharedBusy.value = false
  }
}

async function writeSharedBackup(version: string | null) {
  const cloud = desktopCloud
  if (!cloud) return
  sharedBusy.value = true
  syncFeedback.value = { status: 'busy', message: '正在将任务和分类备份到坚果云…' }
  const current = () => JSON.stringify([data.value.tasks, data.value.categories])
  const before = current()
  try {
    if (!await persist()) throw new Error('本地保存失败，请重试后再备份')
    const savedAt = await cloud.backupShared(version)
    if (before === current()) data.value.sharedSync = 'synced'
    syncFeedback.value = { status: 'success', message: '任务已备份到坚果云 · ' + dateTime(savedAt) }
  } catch (error) {
    syncFeedback.value = { status: 'error', message: '任务备份失败。' + errorMessage(error) }
  } finally {
    sharedBusy.value = false
  }
}

async function restoreShared(shared: SharedData, fromCloud: boolean) {
  sharedBusy.value = true
  syncFeedback.value = { status: 'busy', message: '正在恢复任务和分类…' }
  try {
    if (!await persist([], [], { shared, fromCloud })) {
      syncFeedback.value = { status: 'error', message: '任务恢复失败，写入本机时出错。请重试。' }
      return
    }
    const catalog = fromCloud ? await refreshCatalog(false) : undefined
    syncFeedback.value = {
      status: catalog?.status === 'error' ? 'warning' : 'success',
      message: '任务和分类已恢复，恢复前的备份已保存在本机。' +
        (catalog?.status === 'error' ? ' ' + catalog.message : ''),
    }
  } catch (error) {
    syncFeedback.value = { status: 'error', message: '任务恢复失败。' + errorMessage(error) }
  } finally {
    sharedBusy.value = false
  }
}

function restoreBackup(id: string) {
  const backup = data.value.backups.find(item => item.id === id)
  if (!backup) return
  if (backup.kind === 'note' && drafts.has(backup.value.id)) {
    syncFeedback.value = { status: 'warning', message: '这篇笔记有未保存的修改，请先保存再恢复备份。' }
    return
  }
  const scope = backup.kind === 'shared' ? '全部任务、分类和关联' : '「' + backup.label + '」'
  const message = '将恢复' + scope + '，并标为待同步。' +
    (backup.kind === 'shared' ? '恢复前的本机快照将替换当前备份。' : '')
  confirmAction('恢复备份', message, '恢复备份', () => {
    if (backup.kind === 'shared') {
      void restoreShared(backup.value, false)
      return
    }
    const note = data.value.notes.find(item => item.id === backup.value.id)
    if (!note) {
      syncFeedback.value = { status: 'error', message: '找不到这份备份对应的笔记。' }
      return
    }
    Object.assign(note, snapshot(backup.value), {
      bodyDocument: backup.value.bodyDocument, deleted: undefined, remoteVersion: note.remoteVersion,
      sync: 'pending', syncError: undefined, updated: Date.now(),
    })
    sharedBusy.value = true
    syncFeedback.value = { status: 'busy', message: '正在保存恢复的笔记…' }
    void persist().then(saved => {
      syncFeedback.value = saved
        ? { status: 'success', message: '笔记备份已恢复到本机，等待上传。' }
        : { status: 'error', message: '恢复的笔记写入本机失败，请重试本地保存。' }
    }).finally(() => { sharedBusy.value = false })
  })
}

function selectSetting() {
  settingsTab.value = 'theme'
  page.value = 'settings'
}

function windowAction(action: 'minimize' | 'maximize' | 'close') {
  desktopWindow?.action(action)
}
</script>

<template>
  <div class="desktop" :class="{ 'integrated-titlebar': desktopChrome }" :inert="closing || profileBusy || noteChangeBusy" :data-theme="data.theme" :style="{ '--accent': data.accent, '--accent-ink': accentInk }">
    <header class="titlebar">
      <button class="wordmark" type="button" aria-label="JotLite 笔记首页" @click="page = 'notes'">
        <span class="brand-mark" aria-hidden="true"><i></i></span>
        <span>JotLite</span>
      </button>
      <nav class="top-nav" aria-label="主导航">
        <button :aria-current="page === 'notes' ? 'page' : undefined" @click="page = 'notes'">笔记</button>
        <button :aria-current="page === 'tasks' ? 'page' : undefined" @click="page = 'tasks'">
          任务 <span v-if="pendingCount" class="badge" aria-label="待办数量">{{ pendingCount }}</span>
        </button>
      </nav>
      <span v-if="desktopChrome" class="titlebar-drag" aria-hidden="true"></span>
      <div class="top-actions">
        <button class="button primary top-new" aria-label="新建笔记" title="新建笔记" @click="createNote()"><span aria-hidden="true">＋</span><span class="top-new-label">新建笔记</span></button>
        <button class="button outline top-sync" :title="conflicts ? '同步队列 · 有冲突' : failures ? '同步队列 · 有失败' : '同步队列'"
          :aria-label="'同步队列' + (pendingUploads.length ? '，' + pendingUploads.length + ' 篇待上传' : '') + (conflicts ? '，有冲突' : failures ? '，有失败' : '')"
          @click="openSyncDialog"><UiIcon name="sync"/><span class="top-sync-label">同步</span>
          <span v-if="pendingUploads.length" class="badge" :aria-label="pendingUploads.length + ' 篇待上传'">{{ pendingUploads.length }}</span>
          <small v-if="conflicts || failures">{{ conflicts ? '有冲突' : '有失败' }}</small>
        </button>
        <button class="icon-button" :class="{ 'icon-active': page === 'settings' }" :aria-current="page === 'settings' ? 'page' : undefined"
          aria-label="设置" title="设置" @click="selectSetting"><UiIcon name="settings"/></button>
      </div>
      <div v-if="desktopWindow" class="window-controls" aria-label="窗口控制">
        <button aria-label="最小化窗口" @click="windowAction('minimize')">−</button>
        <button aria-label="切换最大化窗口" @click="windowAction('maximize')">□</button>
        <button class="window-close" aria-label="关闭窗口" @click="windowAction('close')">×</button>
      </div>
    </header>

    <main v-if="page === 'notes'" class="workspace notes-workspace" :class="{ collapsed: hiddenList, drawer }"><button v-if="drawer" class="backdrop" aria-label="收起列表" @click="drawer = false"></button>
      <aside class="sidebar" aria-label="笔记列表">
        <div class="sidebar-head">
          <label class="search-field"><span class="search-icon" aria-hidden="true"></span>
            <input v-model="search" placeholder="搜索标题和本地正文" aria-label="搜索笔记">
            <button v-if="search" class="quiet-icon" aria-label="清除搜索" @click="search = ''">×</button>
          </label>
          <label class="filter-field">
            <span class="filter-icon" aria-hidden="true">≡</span>
            <select v-model="noteFilter" aria-label="筛选笔记分类">
              <option value="*">全部笔记</option>
              <option value="">未分类</option>
              <option v-for="category in orderedCategories" :key="category.id" :value="category.id">
                {{ category.parent ? '　└ ' : '' }}{{ category.name }}
              </option>
            </select><span class="count filter-count">{{ visibleNotes.length }} 篇</span>
          </label>
        </div>
        <div class="sidebar-list" @scroll="dismissListMenu">
          <div v-if="!visibleNotes.length" class="list-empty">
            <strong>{{ search ? '没有找到笔记' : '这里还没有笔记' }}</strong>
            <span>{{ search ? '试试其他关键词或分类。' : '从顶栏新建一篇笔记。' }}</span>
          </div>
          <button v-for="note in visibleNotes" :key="note.id" class="note-row"
            :aria-pressed="note.id === selectedNoteId" @click="selectNote(note.id)"
            @contextmenu.prevent="openListMenu($event, { kind: 'note', item: note })"
            @keydown.shift.f10.prevent="openListMenu($event, { kind: 'note', item: note })"
            @keydown.context-menu.prevent="openListMenu($event, { kind: 'note', item: note })">
            <span class="note-row-title">
              <span>{{ (drafts.get(note.id)?.title ?? note.title) || '无标题笔记' }}</span>
              <span v-if="drafts.has(note.id)" class="pin-mark" title="未保存" aria-label="未保存">●</span>
              <span v-if="note.pinned" class="pin-mark" title="已置顶" aria-label="已置顶"><UiIcon name="pin"/></span>
            </span>
            <span class="note-excerpt">{{ note.downloaded ? (drafts.get(note.id)?.body ?? note.body).split('\n').find(Boolean) || '空白笔记' : '正文在云端，打开后可下载' }}</span>
            <span class="note-row-meta"><span>{{ categoryName(note.category) }}</span><time>{{ dateLabel(note.updated) }}</time></span>
          </button>
        </div>
      </aside>

      <section v-if="selectedNote" class="detail note-detail" :class="{ 'note-editing': editingNote }"
        :aria-label="editingNote ? '笔记正文编辑区' : '笔记预览'">
        <div class="detail-top note-tools" :class="{ 'note-tools-preview': !editingNote }">
          <button class="icon-button wide-toggle" aria-label="展开或收起列表" title="展开或收起列表" :aria-expanded="!hiddenList" @click="hiddenList = !hiddenList"><UiIcon name="panel"/></button>
          <button class="icon-button narrow-toggle" aria-label="打开笔记列表" title="打开笔记列表" @click="drawer = true"><UiIcon name="panel"/></button>
          <template v-if="desktopChrome && !editingNote">
            <button class="category-chip" title="更改分类" aria-haspopup="dialog" @click="openMove(selectedNote)">{{ categoryName(selectedNote.category) }}</button>
            <span class="spacer"></span>
          </template>
          <button class="task-summary button flat" :title="'关联任务 · ' + taskSummary" aria-label="关联任务"
            aria-haspopup="dialog" @click="openLink('note', selectedNote.id)"><svg class="linked-task-icon" viewBox="0 0 1024 1024" width="18" height="18" fill="currentColor" aria-hidden="true">
              <path d="M128 0h64v128a64 64 0 0 0 64 64h512a64 64 0 0 0 64-64V0h64a128 128 0 0 1 128 128v768a128 128 0 0 1-128 128H128a128 128 0 0 1-128-128V128a128 128 0 0 1 128-128z m641.152 355.776l-303.936 303.936-175.872-205.184-72.896 62.464 243.328 283.904 377.216-377.216-67.84-67.904zM768 0v64a64 64 0 0 1-64 64H320a64 64 0 0 1-64-64V0h512z"/>
            </svg><span v-if="!editingNote">{{ taskSummary }}</span></button>
          <template v-if="editingNote">
            <FormatTools :pressed="id => richEditor?.pressed(id)"
              :can-use-table-action="action => richEditor?.canUseTableAction(action) ?? false" @apply="applyFormat"/>
            <button class="text-button" @click="finishNoteEditing">返回预览</button>
            <button class="button primary" :disabled="!selectedDraft || saving" title="保存（Ctrl+S）" @click="saveCurrentNote">保存</button>
          </template>
          <template v-else>
            <template v-if="!desktopChrome">
              <button class="category-chip" title="更改分类" aria-haspopup="dialog" @click="openMove(selectedNote)">{{ categoryName(selectedNote.category) }}</button>
              <span class="spacer"></span>
            </template>
            <button v-if="selectedNote.downloaded" class="button" :class="desktopChrome ? 'flat note-edit-action' : 'primary'" @click="startNoteEditing">编辑</button>
            <button ref="noteMenuButton" class="button flat" aria-label="更多操作" title="更多操作" popovertarget="note-menu"><UiIcon v-if="desktopChrome" name="more"/><template v-else>更多</template></button>
            <div id="note-menu" v-anchor-menu="noteMenuButton" popover class="action-menu"
              @click="($event.currentTarget as HTMLElement).hidePopover()">
              <button @click="togglePin(selectedNote)">{{ selectedNote.pinned ? '取消置顶' : '置顶笔记' }}</button>
              <button :disabled="!selectedNote.downloaded" @click="exportNote(selectedNote)">导出 Markdown</button>
              <button @click="removeNote(selectedNote)">移入回收站</button>
            </div>
          </template>
        </div>
        <div class="note-content">
          <article class="paper" :class="{ 'paper-body': editingNote }">
            <template v-if="!editingNote">
              <input :key="selectedNote.id" ref="titleInput" v-model="selectedTitle" aria-label="笔记标题" class="note-title" placeholder="无标题笔记"
                @compositionstart="titleComposing = true" @compositionend="titleComposing = false" @blur="titleComposing = false">
              <div class="note-meta">编辑于 {{ dateTime(selectedNote.updated) }}</div>
            </template>

            <RichNoteEditor v-if="selectedNote.downloaded" :key="selectedNote.id" ref="richEditor"
              :note-id="selectedNote.id" :editable="editingNote" :body="selectedDraft?.body ?? selectedNote.body"
              :body-document="selectedDraft?.bodyDocument ?? selectedNote.bodyDocument"
              @change="updateBody" @notice="announce" @error="announce('无法载入富文本正文')"/>
            <div v-else class="cloud-empty">
              <span class="empty-glyph" aria-hidden="true">↓</span>
              <strong>正文尚未下载</strong>
              <button v-if="connection.configured" class="button primary" :disabled="cloudBusy" @click="downloadNote(selectedNote)">
                {{ downloadingNote === selectedNote.id ? '正在下载…' : '下载正文' }}
              </button>
              <button v-else class="button outline" @click="openCloudSettings">连接坚果云</button>
            </div>
            <p v-if="!editingNote && downloadFeedback?.id === selectedNote.id" class="operation-feedback download-feedback"
              :data-status="downloadFeedback.status" role="status">
              <strong>{{ feedbackLabels[downloadFeedback.status] }}</strong><span>{{ downloadFeedback.message }}</span>
            </p>
          </article>
        </div>

      </section>
      <section v-else class="detail empty-detail"><div class="empty-glyph" aria-hidden="true">▤</div><h2>选择一篇笔记</h2><p>从列表打开，或者新建一篇笔记。</p><button class="button narrow-toggle" @click="drawer = true">打开列表</button></section>
    </main>

    <main v-else-if="page === 'tasks'" class="workspace tasks-workspace">
      <aside class="sidebar" aria-label="任务列表">
        <div class="sidebar-head">
          <div class="section-heading"><h1>任务</h1><span class="count">{{ pendingCount }} 项待办</span></div>
          <form class="quick-task" @submit.prevent="createTask(quickTask)">
            <input v-model="quickTask" aria-label="快速添加任务" placeholder="输入标题添加任务" maxlength="100" required>
            <button class="button primary" aria-label="添加任务" :disabled="!quickTask.trim()">＋</button>
          </form>
          <label class="filter-field"><span class="filter-icon" aria-hidden="true">≡</span><select v-model="taskFilter" aria-label="筛选任务分类">
            <option value="*">全部任务</option><option value="">未分类</option>
            <option v-for="category in roots" :key="category.id" :value="category.id">{{ category.name }}</option>
          </select></label>
        </div>
        <div class="sidebar-list tasks-list" @scroll="dismissListMenu">
          <p v-if="!pendingTasks.length" class="list-empty">当前分类没有待办。</p>
          <div v-for="task in pendingTasks" :key="task.id" class="task-row" :class="{ selected: selectedTaskId === task.id }"
            @contextmenu.prevent="openListMenu($event, { kind: 'task', item: task })"
            @keydown.shift.f10.prevent="openListMenu($event, { kind: 'task', item: task })"
            @keydown.context-menu.prevent="openListMenu($event, { kind: 'task', item: task })">
            <button class="check-circle" :aria-label="'完成 ' + task.title" @click="toggleTask(task)"></button>
            <button class="task-target" :aria-pressed="selectedTaskId === task.id" @click="selectedTaskId = task.id">
              <strong>{{ task.title }}</strong><span><span :data-priority="task.priority">{{ priorityLabels[task.priority] }}</span><span v-if="task.due" :class="{ overdue: isOverdue(task) }">{{ taskDue(task) }}</span></span>
            </button>
          </div>
          <button class="done-toggle" :aria-expanded="showDone" @click="showDone = !showDone"><span aria-hidden="true">{{ showDone ? '⌄' : '›' }}</span> 已完成 {{ doneTasks.length }}</button>
          <template v-if="showDone">
            <div v-for="task in doneTasks" :key="task.id" class="task-row task-done" :class="{ selected: selectedTaskId === task.id }"
              @contextmenu.prevent="openListMenu($event, { kind: 'task', item: task })"
              @keydown.shift.f10.prevent="openListMenu($event, { kind: 'task', item: task })"
              @keydown.context-menu.prevent="openListMenu($event, { kind: 'task', item: task })">
              <button class="check-circle checked" :aria-label="'恢复为待办 ' + task.title" @click="toggleTask(task)">✓</button>
              <button class="task-target" :aria-pressed="selectedTaskId === task.id" @click="selectedTaskId = task.id">
                <strong>{{ task.title }}</strong><span><span>{{ priorityLabels[task.priority] }}</span><span v-if="task.due">{{ taskDue(task) }}</span></span>
              </button>
            </div>
          </template>
        </div>
      </aside>
      <section v-if="selectedTask" class="detail task-detail" aria-label="任务详情">
        <div class="detail-top"><span class="muted">任务详情</span>
          <div class="inline-actions">
            <button class="button outline" @click="toggleTask(selectedTask)">{{ selectedTask.done ? '恢复待办' : '标记完成' }}</button>
            <button ref="taskMenuButton" class="button flat" popovertarget="task-menu">更多</button>
            <div id="task-menu" v-anchor-menu="taskMenuButton" popover class="action-menu"
              @click="($event.currentTarget as HTMLElement).hidePopover()"><button @click="removeTask(selectedTask)">删除任务</button></div>
          </div>
        </div>
        <div class="note-content"><article class="paper">
          <input ref="taskTitleInput" v-model="selectedTask.title" aria-label="任务标题" class="note-title" placeholder="任务标题" maxlength="100"
            @focus="($event.target as HTMLInputElement).dataset.previous = selectedTask.title"
            @change="selectedTask.title = selectedTask.title.trim() || ($event.target as HTMLInputElement).dataset.previous || '待办任务'; markShared()">
          <div class="note-meta"><span>创建于 {{ localDate(selectedTask.created) }}</span><span v-if="selectedTask.due" :class="{ overdue: isOverdue(selectedTask) }">{{ taskDue(selectedTask) }}</span></div>
          <div class="task-fields">
            <label>紧急程度<select v-model="selectedTask.priority" @change="markShared()">
              <option v-for="(label, value) in priorityLabels" :key="value" :value="value">{{ label }}</option>
            </select></label>
            <label>截止日期<input v-model="selectedTask.due" type="date" @click="openTaskDatePicker" @change="markShared()"></label>
            <label>大类<select v-model="selectedTask.category" @change="markShared()">
              <option value="">未分类</option>
              <template v-for="category in roots" :key="category.id">
                <option v-if="category.taskEnabled || category.id === selectedTask.category" :value="category.id" :disabled="!category.taskEnabled">{{ category.name }}{{ category.taskEnabled ? '' : '（任务中已停用）' }}</option>
              </template>
            </select></label>
          </div>
          <section class="relations" aria-label="关联笔记">
            <div class="row-heading"><h2>关联笔记</h2><button class="text-button" @click="openLink('task', selectedTask.id)">＋ 关联笔记</button></div>
            <p v-if="!taskNotes.length" class="muted relation-empty">暂无关联笔记</p>
            <div v-for="note in taskNotes" :key="note.id" class="relation-row">
              <button class="relation-target" @click="openNote(note.id)"><span class="relation-marker">▤</span>{{ note.title || '无标题笔记' }} <span aria-hidden="true">↗</span></button>
              <button class="quiet-icon" :aria-label="'解除关联 ' + (note.title || '无标题笔记')" @click="unlink(selectedTask, note.id)">×</button>
            </div>
          </section>
        </article></div>
      </section>
      <section v-else class="detail empty-detail"><div class="empty-glyph" aria-hidden="true">✓</div><h2>当前没有任务</h2><p>用左边的输入框添加待办。</p></section>
    </main>

    <main v-else class="workspace">
      <aside class="sidebar settings-sidebar" aria-label="设置导航">
        <div class="sidebar-head"><div class="section-heading"><h1>设置</h1></div></div>
        <nav class="sidebar-list setting-links">
          <button @click="openCategories"><UiIcon name="folder"/>分类管理</button>
          <button :aria-current="settingsTab === 'cloud' ? 'page' : undefined" @click="settingsTab = 'cloud'"><UiIcon name="sync"/>云端同步</button>
          <button :aria-current="settingsTab === 'theme' ? 'page' : undefined" @click="settingsTab = 'theme'"><span aria-hidden="true">◐</span>主题设置</button>
          <button :aria-current="settingsTab === 'trash' ? 'page' : undefined" @click="settingsTab = 'trash'"><UiIcon name="trash"/>回收站<span class="count">{{ trash.length }}</span></button>
        </nav>
      </aside>
      <section class="detail settings-detail"><div class="note-content"><article class="paper settings-paper">
        <template v-if="settingsTab === 'theme'">
          <h2 class="page-title">主题设置</h2>
          <section class="settings-section"><h3>显示模式</h3>
            <div class="theme-options">
              <button class="theme-option" :aria-pressed="data.theme === 'light'" @click="data.theme = 'light'"><span class="theme-sample light" aria-hidden="true"><i></i></span>明亮</button>
              <button class="theme-option" :aria-pressed="data.theme === 'dark'" @click="data.theme = 'dark'"><span class="theme-sample dark" aria-hidden="true"><i></i></span>黑暗</button>
            </div>
          </section>
          <section class="settings-section"><h3>主题颜色</h3>
            <div class="swatches">
              <button v-for="(color, index) in accents" :key="color" class="swatch" :style="{ '--swatch': color }"
                :aria-label="'预设颜色 ' + (index + 1)" :aria-pressed="data.accent === color" @click="data.accent = color"></button>
              <label class="custom-color"><input v-model="data.accent" type="color" aria-label="自定义主题颜色">自定义</label>
            </div>
          </section>
        </template>
        <template v-else-if="settingsTab === 'cloud'">
          <h2 class="page-title">云端同步</h2>
          <p v-if="!desktopCloud" class="muted">请在 JotLite 桌面应用中配置坚果云连接。</p>
          <form v-else class="fields cloud-settings" @submit.prevent="updateConnection('configure')">
            <label>WebDAV 地址<input v-model="cloudForm.url" type="url" required spellcheck="false"></label>
            <label>账号<input v-model="cloudForm.username" required autocomplete="username" spellcheck="false"></label>
            <label>应用密码<input v-model="cloudForm.password" type="password" autocomplete="off"
              :placeholder="connection.configured ? '留空保留当前连接的密码' : '坚果云第三方应用密码'"></label>
            <p class="muted">每个地址和账号使用独立的笔记空间。断开连接后可以返回原来的本机笔记。</p>
            <p v-if="connectionFeedback" class="operation-feedback" :data-status="connectionFeedback.status" role="status">
              <strong>{{ feedbackLabels[connectionFeedback.status] }}</strong><span>{{ connectionFeedback.message }}</span>
            </p>
            <div class="sync-actions">
              <button class="button outline" type="button" :disabled="cloudBusy || !cloudForm.url.trim() || !cloudForm.username.trim()"
                @click="updateConnection('test')">测试连接</button>
              <button class="button primary" type="submit" :disabled="cloudBusy">保存连接</button>
              <button v-if="connection.configured" class="button flat" type="button" :disabled="cloudBusy"
                @click="updateConnection('disconnect')">断开并返回本机笔记</button>
            </div>
          </form>
        </template>
        <template v-else>
          <h2 class="page-title">回收站</h2>
          <p v-if="!trash.length" class="muted">回收站为空。</p>
          <div v-for="note in trash" :key="note.id" class="trash-row">
            <div class="row-heading">
              <button class="relation-target" :aria-expanded="selectedTrash === note.id" @click="selectedTrash = selectedTrash === note.id ? '' : note.id">
                <span aria-hidden="true">{{ selectedTrash === note.id ? '⌄' : '›' }}</span>{{ note.title || '无标题笔记' }}
              </button>
              <small>删除于 {{ dateLabel(note.deleted ?? note.updated) }}</small>
              <button class="button outline" @click="restoreNote(note)">恢复笔记</button>
              <button class="button danger" :disabled="cloudBusy" @click="purgeNote(note)">永久删除</button>
            </div>
            <p v-if="selectedTrash === note.id" class="trash-body">{{ note.downloaded ? note.body || '此笔记没有正文。' : '此笔记的正文未缓存。' }}</p>
          </div>
        </template>
      </article></div></section>
    </main>

    <footer class="statusbar">
      <div role="status" aria-live="polite">
        <button v-if="catalogError" class="text-button error-text" :title="catalogError" :disabled="cloudBusy"
          @click="loadCloudNotes()">云端目录检查失败 · 重试</button>
        <button v-if="updateIds.size" class="text-button" :disabled="cloudBusy"
          @click="openCloudNotes(true)">云端有 {{ updateIds.size }} 篇笔记可更新 · 查看</button>
      </div>
      <div class="statusbar-right">
        <span v-if="saving" role="status">正在保存…</span>
        <button v-else-if="draftWriteError && drafts.size" class="text-button error-text" @click="queueDraftWrite()">草稿写入失败 · 重试</button>
        <button v-else-if="page === 'notes' && selectedDraft && checkpointed.get(selectedNoteId) === selectedDraft && !failedDrafts.has(selectedNoteId)"
          class="text-button" title="保存正式版本（Ctrl+S）" @click="saveCurrentNote">草稿已存本机 · Ctrl+S 保存</button>
        <button v-else-if="page === 'notes' && selectedNote && selectedDraft && (!editingNote || failedDrafts.has(selectedNote.id))" class="text-button"
          :class="{ 'error-text': failedDrafts.has(selectedNote.id) }" title="保存笔记（Ctrl+S）" @click="saveCurrentNote">
          {{ failedDrafts.has(selectedNote.id) ? '保存失败 · 重试' : '未保存 · Ctrl+S' }}
        </button>
        <button v-else-if="storageError" class="text-button error-text" @click="retrySaving">保存失败 · 重试</button>
        <span v-else-if="drafts.size">{{ drafts.size }} 篇笔记未保存</span>
        <span v-else-if="page !== 'notes' || selectedNote?.downloaded">{{ desktopStore ? '已保存到本机' : '已保存到浏览器' }}</span>
        <span v-if="page === 'notes' && selectedNote" class="status-chip" :data-status="selectedNote.sync"><i></i>{{ syncLabels[selectedNote.sync] }}</span>
      </div>
    </footer>
    <p v-if="notice" class="toast" role="status">{{ notice }}</p>

    <div ref="listMenu" popover class="action-menu list-context-menu" role="menu"
      :aria-label="listMenuTarget?.kind === 'task' ? '任务操作' : '笔记操作'"
      @contextmenu.prevent @click="dismissListMenu" @keydown="handleListMenuKey">
      <template v-if="listMenuTarget?.kind === 'note'">
        <button type="button" role="menuitem" @click="selectNote(listMenuTarget.item.id)">打开预览</button>
        <button v-if="listMenuTarget.item.downloaded" type="button" role="menuitem"
          @click="editListNote(listMenuTarget.item)">编辑笔记</button>
        <button type="button" role="menuitem" @click="togglePin(listMenuTarget.item)">{{ listMenuTarget.item.pinned ? '取消置顶' : '置顶笔记' }}</button>
        <button type="button" role="menuitem" @click="openMove(listMenuTarget.item)">更改分类</button>
        <button type="button" role="menuitem" @click="openLink('note', listMenuTarget.item.id)">关联任务</button>
        <button v-if="listMenuTarget.item.downloaded" type="button" role="menuitem"
          @click="exportNote(listMenuTarget.item)">导出 Markdown</button>
        <template v-if="connection.configured">
          <button v-if="!listMenuTarget.item.downloaded" type="button" role="menuitem" :disabled="cloudBusy"
            @click="selectNote(listMenuTarget.item.id); downloadNote(listMenuTarget.item)">下载正文</button>
          <button v-else-if="listMenuTarget.item.sync !== 'synced' && listMenuTarget.item.sync !== 'conflict'"
            type="button" role="menuitem" :disabled="cloudBusy"
            @click="openSyncDialog(); uploadNotes([listMenuTarget.item])">上传到云端</button>
        </template>
        <button type="button" role="menuitem" class="error-text" @click="removeNote(listMenuTarget.item)">移入回收站</button>
      </template>
      <template v-else-if="listMenuTarget?.kind === 'task'">
        <button type="button" role="menuitem" @click="selectedTaskId = listMenuTarget.item.id">查看任务</button>
        <button type="button" role="menuitem" @click="editListTask(listMenuTarget.item)">编辑任务</button>
        <button type="button" role="menuitem" @click="toggleTask(listMenuTarget.item)">{{ listMenuTarget.item.done ? '恢复待办' : '标记完成' }}</button>
        <button type="button" role="menuitem" @click="openLink('task', listMenuTarget.item.id)">关联笔记</button>
        <button type="button" role="menuitem" class="error-text" @click="removeTask(listMenuTarget.item)">删除任务</button>
      </template>
    </div>

    <dialog ref="dialog" class="modal" :class="{ 'modal-wide': modal?.kind === 'categories' || modal?.kind === 'cloud-notes', 'sync-dialog': modal?.kind === 'sync' }"
      aria-labelledby="dialog-heading" @cancel="cancelDialog" @close="modal = dialog?.open ? modal : null">
      <template v-if="modal">
        <header class="modal-header">
          <h2 id="dialog-heading">{{ { categories: '分类管理', link: modal.kind === 'link' && modal.from === 'task' ? '关联笔记' : '关联任务', move: '调整笔记分类', sync: '云端同步', 'cloud-notes': '云端笔记', insert: modal.kind === 'insert' ? insertLabels[modal.type] : '', close: '保存修改？', confirm: modal.kind === 'confirm' ? modal.title : '' }[modal.kind] }}</h2>
          <span v-if="modal.kind === 'sync'" class="status-chip" :data-status="connection.configured ? 'synced' : 'pending'">
            <i aria-hidden="true"></i>{{ connection.configured ? '已配置坚果云' : '未连接坚果云' }}
          </span>
          <button class="quiet-icon" aria-label="关闭对话框" :disabled="(modal.kind === 'sync' || modal.kind === 'cloud-notes') && cloudBusy" @click="modal = null">×</button>
        </header>

        <template v-if="modal.kind === 'close'">
          <p class="modal-copy">还有 {{ drafts.size }} 篇草稿。保留草稿可在下次打开时续写；全部保存会将修改加入待上传列表。</p>
          <div class="modal-actions">
            <button class="button outline" @click="modal = null">取消</button>
            <button class="button outline" @click="finishClose('discard')">放弃草稿</button>
            <button class="button outline" @click="finishClose('save')">全部保存</button>
            <button class="button primary" @click="finishClose('keep')">保留草稿并关闭</button>
          </div>
        </template>

        <template v-else-if="modal.kind === 'confirm'">
          <p class="modal-copy">{{ modal.message }}</p>
          <div class="modal-actions"><button class="button outline" @click="modal = null">取消</button>
            <button class="button" :class="modal.danger ? 'danger' : 'primary'" @click="runConfirmed">{{ modal.action }}</button></div>
        </template>

        <template v-else-if="modal.kind === 'sync'">
          <div class="sync-body">
            <div class="sync-sidebar">
              <section class="sync-block">
                <h3>云端目录</h3>
                <div class="sync-actions">
                  <button class="button outline" :disabled="!connection.configured || syncActionsDisabled" @click="openCloudNotes()">浏览云端笔记</button>
                  <button class="button flat" :disabled="syncActionsDisabled" @click="openCloudSettings">云端设置</button>
                </div>
              </section>
              <section v-if="selectedNote" class="sync-block">
                <div class="row-heading"><h3>当前笔记</h3><span class="status-chip" :data-status="selectedNote.sync"><i></i>{{ syncLabels[selectedNote.sync] }}</span></div>
                <p class="muted sync-note-title">{{ selectedNote.title || '无标题笔记' }}</p>
                <p v-if="selectedNote.syncError" class="error-text">{{ selectedNote.syncError }}</p>
                <button v-if="!selectedNote.downloaded" class="button outline" :disabled="!connection.configured || syncActionsDisabled"
                  @click="downloadNote(selectedNote)">下载正文</button>
              </section>
              <section class="sync-block">
                <h3>任务备份</h3>
                <div class="sync-actions">
                  <button class="button outline" :disabled="!connection.configured || syncActionsDisabled" @click="inspectSharedBackup('backup')">备份任务到云端</button>
                  <button class="button outline" :disabled="!connection.configured || syncActionsDisabled" @click="inspectSharedBackup('restore')">从云端恢复任务</button>
                </div>
              </section>
              <section class="sync-block">
                <h3>本机备份</h3>
                <p v-if="!data.backups.length" class="muted">暂无本机备份。</p>
                <div v-for="backup in data.backups" :key="backup.id" class="row-heading backup-row">
                  <span>{{ backup.label }} <small>{{ dateTime(backup.date) }}</small></span>
                  <button class="text-button" :disabled="syncActionsDisabled" @click="restoreBackup(backup.id)">恢复</button>
                </div>
              </section>
            </div>
            <section class="sync-block upload-queue" aria-labelledby="upload-heading">
              <div class="row-heading upload-queue-header">
                <div>
                  <h3 id="upload-heading">同步队列</h3>
                  <span class="muted">已选 {{ selectedUploads.length }} / {{ pendingUploads.length }}</span>
                </div>
                <button class="button primary" :disabled="!connection.configured || syncActionsDisabled || !selectedUploads.length"
                  @click="uploadNotes(selectedUploads)">上传</button>
              </div>
              <p v-if="!pendingUploads.length" class="muted upload-empty">暂无待上传笔记。</p>
              <ul v-else class="upload-list" aria-label="待上传笔记">
                <li v-for="note in pendingUploads" :key="note.id" class="upload-row">
                  <label class="upload-note">
                    <input v-model="uploadSelection" type="checkbox" :value="note.id" :disabled="syncActionsDisabled || note.sync === 'conflict'">
                    <span class="upload-note-info">
                      <strong :title="note.title">{{ note.title || '无标题笔记' }}</strong>
                      <small>{{ categoryName(note.category) }} · {{ dateTime(note.updated) }}</small>
                      <small v-if="note.syncError" class="error-text">{{ note.syncError }}</small>
                    </span>
                  </label>
                  <button v-if="note.sync === 'conflict'" class="button outline" :disabled="syncActionsDisabled || !connection.configured"
                    title="原笔记采用云端版本，本机版本另存为待上传副本" @click="keepBoth(note)">保留两个版本</button>
                  <span v-else class="status-chip" :data-status="note.sync === 'saved' ? 'pending' : note.sync">
                    <i aria-hidden="true"></i>{{ note.sync === 'failed' ? '失败，可重试' : '待上传' }}
                  </span>
                </li>
              </ul>
            </section>
          </div>
          <div v-if="syncConfirmation" class="sync-confirmation" role="group" aria-labelledby="sync-confirmation-heading">
            <div><h3 id="sync-confirmation-heading">{{ syncConfirmation.title }}</h3><p>{{ syncConfirmation.message }}</p></div>
            <div class="sync-actions">
              <button ref="syncCancelButton" class="button outline" @click="cancelSyncConfirmation">取消</button>
              <button class="button" :class="syncConfirmation.danger ? 'danger' : 'primary'" @click="confirmSyncAction">{{ syncConfirmation.action }}</button>
            </div>
          </div>
          <div role="status" aria-atomic="true">
            <p v-if="syncFeedback" class="operation-feedback sync-result" :data-status="syncFeedback.status">
              <strong>{{ feedbackLabels[syncFeedback.status] }}</strong>
              <span>{{ syncFeedback.message }}</span>
            </p>
          </div>
        </template>

        <template v-else-if="modal.kind === 'cloud-notes'">
          <div class="cloud-note-actions">
            <button class="button flat" :disabled="cloudBusy" @click="modal = { kind: 'sync' }">返回云端同步</button>
            <button class="button outline" :disabled="cloudBusy || Boolean(cloudPullTarget)" @click="loadCloudNotes">刷新列表</button>
          </div>
          <ul v-if="listedCloudNotes.length" class="cloud-note-list" :aria-label="updatesOnly ? '可更新的笔记' : '坚果云笔记'">
            <li v-for="entry in listedCloudNotes" :key="entry.id" class="cloud-note-row">
              <div>
                <strong>{{ entry.title || '无标题笔记' }}</strong>
                <small>{{ dateLabel(entry.updated) }} · {{ cloudUpdateLabel(entry) }}</small>
              </div>
              <button v-if="!entry.deleted && updateIds.has(entry.id) && localCloudNote(entry.id)?.downloaded && localCloudNote(entry.id)?.sync !== 'synced'"
                class="button outline" :disabled="cloudBusy || Boolean(cloudPullTarget)"
                @click="keepBoth(localCloudNote(entry.id)!)">保留两个版本</button>
              <button class="button outline" :disabled="cloudBusy || Boolean(cloudPullTarget)"
                @click="requestCloudPull(entry)">{{ entry.deleted ? '处理删除' : '拉取到本机' }}</button>
            </li>
          </ul>
          <p v-else-if="!cloudPullFeedback" class="modal-copy">{{ updatesOnly ? '当前没有待拉取的更新。' : '云端暂无可拉取的笔记。' }}</p>
          <div v-if="cloudPullTarget" class="sync-confirmation">
            <div>
              <h3>{{ cloudPullTarget.deleted ? '同步删除' : '确认拉取' }}「{{ cloudPullTarget.title || '无标题笔记' }}」</h3>
              <p v-if="cloudPullTarget.deleted">这篇笔记已在云端删除。确认后移入本机回收站，可在设置中恢复。</p>
              <p v-else>云端版本将覆盖本机同一篇笔记，并恢复到笔记列表。
                <template v-if="localCloudNote(cloudPullTarget.id)?.downloaded || localCloudNote(cloudPullTarget.id)?.sync !== 'synced'">
                  覆盖前的本机版本将保存为备份，并替换已有的本机备份。
                </template>
              </p>
            </div>
            <div class="sync-actions">
              <button class="button outline" @click="cloudPullTarget = undefined">取消</button>
              <button class="button primary" @click="pullCloudNote(cloudPullTarget)">{{ cloudPullTarget.deleted ? '移入回收站' : '确认拉取' }}</button>
            </div>
          </div>
          <div v-else role="status" aria-atomic="true">
            <p v-if="cloudPullFeedback" class="operation-feedback sync-result" :data-status="cloudPullFeedback.status">
              <strong>{{ feedbackLabels[cloudPullFeedback.status] }}</strong><span>{{ cloudPullFeedback.message }}</span>
            </p>
          </div>
        </template>

        <div v-else-if="modal.kind === 'categories'" class="category-manager">
          <div class="category-list">
            <div class="row-heading"><h3>全部分类</h3><button class="text-button" @click="editCategory()">＋ 新建大类</button></div>
            <p v-if="!roots.length" class="muted">暂无分类。</p>
            <div v-for="category in orderedCategories" :key="category.id" class="category-row"
              :class="{ child: category.parent, selected: categoryId === category.id }">
              <button class="relation-target" @click="editCategory(category)"><span aria-hidden="true">{{ category.parent ? '└' : '▱' }}</span>{{ category.name }}</button>
              <span v-if="!category.parent && category.taskEnabled" class="category-tag">任务</span>
              <button v-if="!category.parent" class="quiet-icon" :aria-label="'在 ' + category.name + ' 下新建小类'" title="新建小类" @click="editCategory(undefined, category.id)">＋</button>
              <button class="quiet-icon" :aria-label="'删除分类 ' + category.name" title="删除分类" @click="removeCategory(category)">×</button>
            </div>
          </div>
          <form class="category-form fields" @submit.prevent="saveCategory">
            <h3>{{ categoryId ? '编辑分类' : categoryDraft.parent ? '新建小类' : '新建大类' }}</h3>
            <label>名称<input v-model="categoryDraft.name" required maxlength="30" placeholder="输入分类名称"></label>
            <label v-if="!categoryId || categoryDraft.parent">所属大类<select v-model="categoryDraft.parent">
              <option v-if="!categoryId" value="">一级分类</option>
              <option v-for="category in roots" :key="category.id" :value="category.id">{{ category.name }}</option>
            </select></label>
            <label v-if="!categoryDraft.parent" class="checkbox-label"><input v-model="categoryDraft.taskEnabled" type="checkbox"> 在任务中启用</label>
            <p v-if="categoryError" class="error-text" role="alert">{{ categoryError }}</p>
            <button class="button primary" :disabled="!categoryDraft.name.trim()">{{ categoryId ? '保存分类' : '创建分类' }}</button>
          </form>
        </div>

        <form v-else-if="modal.kind === 'insert'" class="fields" @submit.prevent="submitEditorInsert">
          <label>{{ modal.type === 'math' ? 'LaTeX 表达式' : modal.type === 'image' ? '图片地址' : '链接地址' }}
            <input v-model="insertValue" :placeholder="modal.type === 'math' ? 'x^2' : 'https://'" required autofocus>
          </label>
          <label v-if="modal.type === 'math'" class="checkbox-label"><input v-model="insertBlockMath" type="checkbox"> 独立公式块</label>
          <p v-if="insertError" class="error-text" role="alert">{{ insertError }}</p>
          <div class="modal-actions"><button class="button primary" type="submit">插入</button></div>
        </form>

        <form v-else-if="modal.kind === 'move'" class="fields" @submit.prevent="moveNote">
          <label>笔记分类<select v-model="moveTarget">
            <option value="">未分类</option>
            <option v-for="category in orderedCategories" :key="category.id" :value="category.id">{{ categoryName(category.id) }}</option>
          </select></label>
          <div class="modal-actions"><button type="button" class="button flat" @click="openCategories">新建分类</button><button class="button primary">保存分类</button></div>
        </form>

        <div v-else-if="modal.kind === 'link'" class="fields">
          <section v-if="modal.from === 'note' && linkedTasks.length" class="linked-tasks">
            <h3>已关联（{{ linkedTasks.length }}）</h3>
            <div v-for="task in linkedTasks" :key="task.id" class="relation-row">
              <button class="relation-target" :title="task.title" @click="modal = null; openTask(task.id)"><span>{{ task.done ? '已完成' : '待办' }}</span><span class="task-name">{{ task.title }}</span></button>
              <button class="quiet-icon" :aria-label="'解除关联 ' + task.title" title="解除关联" @click="unlink(task, modal.id)">×</button>
            </div>
          </section>
          <label>查找已有{{ modal.from === 'note' ? '任务' : '笔记' }}<input v-model="linkSearch" placeholder="输入标题搜索"></label>
          <div class="link-options">
            <p v-if="!linkOptions.length" class="muted">没有可关联的结果。</p>
            <button v-for="item in linkOptions" :key="item.id" class="relation-target" @click="linkExisting(item.id)">
              {{ item.title || '无标题笔记' }} <span aria-hidden="true">＋</span>
            </button>
          </div>
          <form class="link-new fields" @submit.prevent="linkNew">
            <label>新建{{ modal.from === 'note' ? '任务' : '笔记' }}<input v-model="linkTitle" placeholder="输入标题" required maxlength="100"></label>
            <button class="button primary" :disabled="!linkTitle.trim()">新建并关联</button>
          </form>
        </div>

      </template>
    </dialog>
  </div>
</template>
