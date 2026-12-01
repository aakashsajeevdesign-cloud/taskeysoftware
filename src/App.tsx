import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  Archive, ArchiveRestore, BarChart3, Bell, CalendarDays, Check, ChevronLeft, ChevronRight,
  Cloud, Download, FileUp, LockKeyhole, CircleCheck, Clock3, DollarSign,
  LayoutDashboard, ListChecks, Menu, Moon, Plus, RotateCcw, Search,
  Settings, Sun, Tag, Target, Trash2, UserRound, Wifi, WifiOff, X,
} from 'lucide-react'
import { SecureStorageProvider, readLocalValue, useSecureStorage, useStoredState, type SecureData } from './SecureStorage'
import './App.css'

const taskeyMark = new URL('./assets/taskey-mark.png', import.meta.url).href
const taskeyLockup = new URL('./assets/taskey-lockup.png', import.meta.url).href

type Task = {
  id: number
  title: string
  category: string
  priority: 'Low' | 'Medium' | 'High' | 'Urgent'
  due: string
  completed: boolean
  assignedTo?: string
  assignedToEmail?: string
  completedAt?: string
  archived?: boolean
}
type Checklist = { id: number; title: string; items: { id: number; text: string; done: boolean }[]; archived?: boolean }
type DailyTask = { id: number; title: string; streak: number; doneToday: boolean }
type Reminder = {
  id: number
  title: string
  message: string
  date: string
  time: string
  recurrence: 'once' | 'daily' | 'weekly' | 'custom'
  daysOfWeek: number[]
  lastNotified?: string
}
type TrashEntry = {
  id: string
  collection: 'tasks' | 'checklists' | 'dailyTasks' | 'reminders' | 'transactions' | 'checklistItem'
  deletedAt: string
  label: string
  data: unknown
  parentId?: number
}
type WorkspaceSnapshot = {
  tasks: Task[]
  checklists: Checklist[]
  dailyTasks: DailyTask[]
  reminders: Reminder[]
  transactions: Transaction[]
  trashEntries: TrashEntry[]
  dark: boolean
}
type Profile = { displayName: string; email: string; username: string; photoDataUrl: string }
type TeamConfig = { url: string; anonKey: string; workspaceId?: string; workspaceName?: string }
type TeamRole = 'owner' | 'admin' | 'member'
type TeamAccess = { userId: string; role: TeamRole } | null
type View = 'dashboard' | 'tasks' | 'checklists' | 'calendar' | 'reminders' | 'finance' | 'analytics' | 'backup' | 'trash' | 'team' | 'profile'
type Transaction = {
  id: number
  name: string
  category: 'Salary' | 'Food' | 'Transport' | 'Shopping' | 'Bills' | 'Savings'
  amount: number
  type: 'income' | 'expense'
  date: string
}

const defaultTasks: Task[] = []
const defaultChecklists: Checklist[] = []
const defaultDailyTasks: DailyTask[] = []
const defaultReminders: Reminder[] = []
const defaultTransactions: Transaction[] = []
const defaultProfile: Profile = { displayName: '', email: '', username: '', photoDataUrl: '' }
const dailyMotivations = [
  'Small steps every day lead to big results.',
  'Progress grows when you keep showing up.',
  'Focus on the next useful step, not the whole staircase.',
  'A little consistency can change a lot over time.',
  'Start where you are and make today count.',
  'Every completed task is a promise kept to yourself.',
  'You do not need perfect conditions to make progress.',
  'Steady effort turns challenging goals into achievable ones.',
  'Make room for progress, one decision at a time.',
  'Your future plans are built by what you do today.',
  'Keep going; meaningful work is made one step at a time.',
  'Celebrate the progress you have already made.',
] as const

function getLocalDateKey(date: Date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return localDate.toISOString().slice(0, 10)
}

function getDailyMotivation(date: Date | null) {
  if (!date) return dailyMotivations[0]
  const dayNumber = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
  return dailyMotivations[((dayNumber % dailyMotivations.length) + dailyMotivations.length) % dailyMotivations.length]
}

function dateFromKey(value: string) {
  return new Date(`${value}T00:00:00`)
}

function getLastSevenDays(date: Date, tasks: Task[]) {
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 6 + index)
    const key = getLocalDateKey(day)
    return {
      key,
      label: day.toLocaleDateString(undefined, { weekday: 'short' }),
      count: tasks.filter((task) => task.completedAt && getLocalDateKey(new Date(task.completedAt)) === key).length,
    }
  })
}

function formatReminderSchedule(reminder: Reminder) {
  if (reminder.recurrence === 'once') return `On ${dateFromKey(reminder.date).toLocaleDateString()}`
  if (reminder.recurrence === 'daily') return 'Every day'
  const days = reminder.daysOfWeek.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day])
  return `${reminder.recurrence === 'weekly' ? 'Weekly' : 'Custom days'} · ${days.join(', ') || 'No days selected'}`
}

function isReminderScheduledToday(reminder: Reminder, today: string, weekday: number) {
  if (reminder.date > today) return false
  if (reminder.recurrence === 'once') return reminder.date === today
  if (reminder.recurrence === 'daily') return true
  return reminder.daysOfWeek.includes(weekday)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isChecklistItem(value: unknown): value is Checklist['items'][number] {
  return isRecord(value) && typeof value.id === 'number' && typeof value.text === 'string' && typeof value.done === 'boolean'
}

function isWorkspaceSnapshot(value: unknown): value is WorkspaceSnapshot {
  if (!isRecord(value)) return false
  const taskIsValid = (item: unknown) => isRecord(item) && typeof item.id === 'number' &&
    typeof item.title === 'string' && typeof item.category === 'string' &&
    ['Low', 'Medium', 'High', 'Urgent'].includes(String(item.priority)) &&
    typeof item.due === 'string' && typeof item.completed === 'boolean' &&
    (item.completedAt === undefined || typeof item.completedAt === 'string') &&
    (item.archived === undefined || typeof item.archived === 'boolean')
  const checklistIsValid = (item: unknown) => isRecord(item) && typeof item.id === 'number' &&
    typeof item.title === 'string' && Array.isArray(item.items) && item.items.every(isChecklistItem) &&
    (item.archived === undefined || typeof item.archived === 'boolean')
  const dailyTaskIsValid = (item: unknown) => isRecord(item) && typeof item.id === 'number' &&
    typeof item.title === 'string' && typeof item.streak === 'number' && Number.isFinite(item.streak) && typeof item.doneToday === 'boolean'
  const reminderIsValid = (item: unknown) => isRecord(item) && typeof item.id === 'number' &&
    typeof item.title === 'string' && typeof item.message === 'string' && typeof item.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(item.date) && typeof item.time === 'string' && /^\d{2}:\d{2}$/.test(item.time) &&
    ['once', 'daily', 'weekly', 'custom'].includes(String(item.recurrence)) &&
    (item.lastNotified === undefined || typeof item.lastNotified === 'string') &&
    Array.isArray(item.daysOfWeek) && item.daysOfWeek.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)
  const transactionIsValid = (item: unknown) => isRecord(item) && typeof item.id === 'number' &&
    typeof item.name === 'string' && typeof item.amount === 'number' && Number.isFinite(item.amount) && typeof item.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(item.date) && ['Salary', 'Food', 'Transport', 'Shopping', 'Bills', 'Savings'].includes(String(item.category)) &&
    ['income', 'expense'].includes(String(item.type))
  const validTrashedRecord = (entry: unknown) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.deletedAt !== 'string' ||
      typeof entry.label !== 'string' || typeof entry.collection !== 'string') return false
    if (entry.collection === 'tasks') return taskIsValid(entry.data)
    if (entry.collection === 'checklists') return checklistIsValid(entry.data)
    if (entry.collection === 'dailyTasks') return dailyTaskIsValid(entry.data)
    if (entry.collection === 'reminders') return reminderIsValid(entry.data)
    if (entry.collection === 'transactions') return transactionIsValid(entry.data)
    return entry.collection === 'checklistItem' && typeof entry.parentId === 'number' && isChecklistItem(entry.data)
  }
  return Array.isArray(value.tasks) && value.tasks.every(taskIsValid) &&
    Array.isArray(value.checklists) && value.checklists.every(checklistIsValid) &&
    Array.isArray(value.dailyTasks) && value.dailyTasks.every(dailyTaskIsValid) &&
    Array.isArray(value.reminders) && value.reminders.every(reminderIsValid) &&
    Array.isArray(value.transactions) && value.transactions.every(transactionIsValid) &&
    Array.isArray(value.trashEntries) && value.trashEntries.every(validTrashedRecord) &&
    typeof value.dark === 'boolean'
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return btoa(binary)
}

function base64ToBytes(value: string) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0))
}

function asArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function deriveBackupKey(password: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey('raw', asArrayBuffer(new TextEncoder().encode(password)), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: asArrayBuffer(salt), iterations: 310_000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function encryptBackup(snapshot: WorkspaceSnapshot, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveBackupKey(password, salt)
  const contents = asArrayBuffer(new TextEncoder().encode(JSON.stringify({
    version: 1, createdAt: new Date().toISOString(), data: snapshot,
  })))
  if (contents.byteLength > 20_000_000) throw new Error('Workspace backup is larger than the supported 20 MB limit.')
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: asArrayBuffer(iv) },
    key,
    contents,
  )
  return {
    format: 'plana-encrypted-backup',
    version: 1,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    payload: bytesToBase64(new Uint8Array(encrypted)),
  }
}

async function decryptBackup(input: unknown, password: string) {
  if (!isRecord(input)) throw new Error('This file is not a valid TASKEY backup.')
  const backup = input
  if (backup.format !== 'plana-encrypted-backup' || backup.version !== 1 ||
    typeof backup.salt !== 'string' || typeof backup.iv !== 'string' || typeof backup.payload !== 'string') {
    throw new Error('This file is not a supported TASKEY backup.')
  }
  const key = await deriveBackupKey(password, base64ToBytes(backup.salt))
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: asArrayBuffer(base64ToBytes(backup.iv)) },
    key,
    asArrayBuffer(base64ToBytes(backup.payload)),
  )
  const parsed: unknown = JSON.parse(new TextDecoder().decode(decrypted))
  if (!isRecord(parsed) || !isWorkspaceSnapshot(parsed.data)) {
    throw new Error('Backup contents are invalid.')
  }
  return parsed.data
}

async function encryptTeamData(data: WorkspaceSnapshot, passphrase: string, salt: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveBackupKey(passphrase, salt)
  const contents = asArrayBuffer(new TextEncoder().encode(JSON.stringify(data)))
  if (contents.byteLength > 14_000_000) throw new Error('Shared workspace data exceeds the 14 MB limit.')
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: asArrayBuffer(iv) },
    key,
    contents,
  )
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(encrypted)) }
}

async function decryptTeamData(ciphertext: string, iv: string, passphrase: string, salt: Uint8Array) {
  const key = await deriveBackupKey(passphrase, salt)
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: asArrayBuffer(base64ToBytes(iv)) },
    key,
    asArrayBuffer(base64ToBytes(ciphertext)),
  )
  const parsed: unknown = JSON.parse(new TextDecoder().decode(decrypted))
  if (!isWorkspaceSnapshot(parsed)) throw new Error('Shared workspace data has an invalid format.')
  return parsed
}

function createInviteCode() {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(24)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

async function hashInviteCode(code: string) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', asArrayBuffer(new TextEncoder().encode(code))))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function App() {
  return (
    <SecureStorageProvider>
      <AppAccess />
    </SecureStorageProvider>
  )
}

function readExistingWorkspace(): SecureData {
  const defaults: SecureData = {
    'plana.tasks': defaultTasks,
    'plana.checklists': defaultChecklists,
    'plana.habits': defaultDailyTasks,
    'plana.goals': defaultReminders,
    'plana.transactions': defaultTransactions,
    'plana.trash': [],
    'plana.theme': false,
    'plana.teamConfig': { url: '', anonKey: '' },
    'plana.profile': defaultProfile,
  }
  return Object.fromEntries(Object.entries(defaults).map(([key, value]) => [
    key,
    readLocalValue(key, value),
  ]))
}

function AppAccess() {
  const storage = useSecureStorage()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!storage.secureMode || storage.status === 'unlocked') return <WorkspaceApp />
  if (storage.status === 'checking') {
    return <SecurityScreen title="Loading secure storage" message="Checking this device’s encrypted workspace…" />
  }

  const isSetup = storage.status === 'setup'
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError('')
    if (isSetup && password.length < 12) {
      setFormError('Choose a password with at least 12 characters.')
      return
    }
    if (isSetup && password !== confirmPassword) {
      setFormError('The passwords do not match.')
      return
    }
    setBusy(true)
    if (isSetup) await storage.initialize(password, readExistingWorkspace())
    else await storage.unlock(password)
    setBusy(false)
    setPassword('')
    setConfirmPassword('')
  }

  return (
    <div className="security-screen">
      <form className="security-card" onSubmit={submit}>
        <img className="security-logo" src={taskeyLockup} alt="TASKEY logo" />
        <div className="security-icon"><LockKeyhole size={23} /></div>
        <h1>{isSetup ? 'Protect your TASKEY data' : 'Unlock TASKEY'}</h1>
        <p>{isSetup
          ? 'Create a password to encrypt your tasks and finance data on this device.'
          : 'Enter your password to unlock your encrypted workspace.'}</p>
        <label>Password<input type="password" autoComplete={isSetup ? 'new-password' : 'current-password'} minLength={isSetup ? 12 : undefined} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
        {isSetup && <label>Confirm password<input type="password" autoComplete="new-password" minLength={12} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} /></label>}
        {(formError || storage.error) && <div className="security-error" role="alert">{formError || storage.error}</div>}
        <button className="primary-button security-submit" disabled={busy}>{busy ? 'Please wait…' : isSetup ? 'Encrypt and continue' : 'Unlock'}</button>
        {isSetup && <p className="security-note">Your password is not stored. If you forget it, the encrypted data cannot be recovered. Save it somewhere secure.</p>}
        <p className="security-location">Encrypted file: {storage.location}</p>
      </form>
    </div>
  )
}

function SecurityScreen({ title, message }: { title: string; message: string }) {
  return <div className="security-screen"><div className="security-card"><img className="security-logo" src={taskeyLockup} alt="TASKEY logo" /><div className="security-icon"><LockKeyhole size={23} /></div><h1>{title}</h1><p>{message}</p></div></div>
}

function WorkspaceApp() {
  const secureStorage = useSecureStorage()
  const [view, setView] = useState<View>('dashboard')
  const [tasks, setTasks] = useStoredState<Task[]>('plana.tasks', defaultTasks)
  const [checklists, setChecklists] = useStoredState<Checklist[]>('plana.checklists', defaultChecklists)
  const [dailyTasks, setDailyTasks] = useStoredState<DailyTask[]>('plana.habits', defaultDailyTasks)
  const [storedReminders, setStoredReminders] = useStoredState<Reminder[]>('plana.goals', defaultReminders)
  const [transactions, setTransactions] = useStoredState<Transaction[]>('plana.transactions', defaultTransactions)
  const [trashEntries, setTrashEntries] = useStoredState<TrashEntry[]>('plana.trash', [])
  const [teamConfig, setTeamConfig] = useStoredState<TeamConfig>('plana.teamConfig', { url: '', anonKey: '' })
  const [teamAccess, setTeamAccess] = useState<TeamAccess>(null)
  const [profile, setProfile] = useStoredState<Profile>('plana.profile', defaultProfile)
  const [dark, setDark] = useStoredState<boolean>('plana.theme', false)
  const [mobileMenu, setMobileMenu] = useState(false)
  const [modal, setModal] = useState<'task' | 'checklist' | 'reminder' | 'transaction' | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('All')
  const [currentDate, setCurrentDate] = useState<Date | null>(null)
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [showArchivedChecklists, setShowArchivedChecklists] = useState(false)
  const [alertMessages, setAlertMessages] = useState<Array<{ id: string; text: string }>>([])
  const reportTeamSyncError = useCallback((text: string) => {
    setAlertMessages((current) => [...current, { id: `team-sync-error-${Date.now()}`, text }])
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])

  useEffect(() => {
    const updateDate = () => setCurrentDate(new Date())
    updateDate()
    const timer = window.setInterval(updateDate, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const updateStatus = () => setIsOnline(navigator.onLine)
    window.addEventListener('online', updateStatus)
    window.addEventListener('offline', updateStatus)
    return () => {
      window.removeEventListener('online', updateStatus)
      window.removeEventListener('offline', updateStatus)
    }
  }, [])

  const activeTasks = tasks.filter((task) => !task.archived)
  const today = currentDate ? getLocalDateKey(currentDate) : ''
  const reminders = useMemo(() => storedReminders.map((reminder) => {
    const legacy = reminder as Reminder & { due?: string }
    return {
      ...legacy,
      message: legacy.message || legacy.title,
      date: legacy.date || legacy.due || today,
      time: legacy.time || '09:00',
      recurrence: legacy.recurrence || 'once',
      daysOfWeek: Array.isArray(legacy.daysOfWeek) ? legacy.daysOfWeek : [],
    }
  }), [storedReminders, today])
  const hour = currentDate?.getHours()
  const greeting = hour === undefined ? 'Welcome' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const todayLabel = currentDate?.toLocaleDateString(undefined, {
    weekday: 'long', month: 'long', day: 'numeric',
  }) ?? ''

  useEffect(() => {
    const checkReminders = () => {
      const now = new Date()
      const dateKey = getLocalDateKey(now)
      const timeKey = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      const dueReminders = reminders.filter((reminder) =>
        reminder.time <= timeKey &&
        isReminderScheduledToday(reminder, dateKey, now.getDay()) &&
        reminder.lastNotified !== `${dateKey} ${reminder.time}`,
      )
      if (!dueReminders.length) return
      for (const reminder of dueReminders) {
        setAlertMessages((current) => [...current, { id: `${reminder.id}-${dateKey}`, text: reminder.message }])
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification(reminder.title, { body: reminder.message })
          } catch {
            setAlertMessages((current) => [...current, { id: `notification-${reminder.id}-${dateKey}`, text: 'Windows notification could not be displayed; this in-app reminder is still active.' }])
          }
        }
      }
      const notified = new Set(dueReminders.map((item) => item.id))
      setStoredReminders(reminders.map((reminder) => notified.has(reminder.id)
        ? { ...reminder, lastNotified: `${dateKey} ${reminder.time}` }
        : reminder))
    }
    checkReminders()
    const timer = window.setInterval(checkReminders, 15_000)
    return () => window.clearInterval(timer)
  }, [reminders, setStoredReminders])

  const navItems: { id: View | 'settings'; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'tasks', label: 'My Tasks', icon: CircleCheck },
    { id: 'checklists', label: 'Checklists', icon: ListChecks },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'finance', label: 'Finance', icon: DollarSign },
    { id: 'backup', label: 'Backup & restore', icon: FileUp },
    { id: 'settings', label: 'Settings', icon: Settings },
  ]

  const addTask = (title: string, category: string, priority: Task['priority'], due: string) => {
    if (!title.trim()) return
    setTasks([...tasks, { id: Date.now(), title: title.trim(), category, priority, due, completed: false }])
  }
  const addChecklist = (title: string, items: string[] = []) => {
    if (title.trim()) setChecklists([...checklists, {
      id: Date.now(),
      title: title.trim(),
      items: items.map((text, index) => ({ id: Date.now() + index, text, done: false })),
    }])
  }
  const addReminder = (
    title: string,
    message: string,
    date: string,
    time: string,
    recurrence: Reminder['recurrence'],
    daysOfWeek: number[],
  ) => {
    if (!title.trim() || !message.trim() || !date || !time) return
    setStoredReminders([...reminders, {
      id: Date.now(), title: title.trim(), message: message.trim(), date, time, recurrence, daysOfWeek,
    }])
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().then((permission) => {
        if (permission === 'denied') {
          setAlertMessages((current) => [...current, { id: `permission-${Date.now()}`, text: 'Desktop notifications are blocked. Reminders still appear in the app while it is open.' }])
        }
      }).catch((permissionError: unknown) => {
        setAlertMessages((current) => [...current, {
          id: `permission-error-${Date.now()}`,
          text: permissionError instanceof Error ? permissionError.message : 'Could not request desktop notification permission.',
        }])
      })
    }
  }

  const toggleTask = (id: number) => setTasks(tasks.map((task) => {
    if (task.id !== id) return task
    const completed = !task.completed
    return { ...task, completed, completedAt: completed ? new Date().toISOString() : undefined }
  }))

  const moveToTrash = (entry: Omit<TrashEntry, 'id' | 'deletedAt'>) => setTrashEntries([
    ...trashEntries, { ...entry, id: crypto.randomUUID(), deletedAt: new Date().toISOString() },
  ])
  const deleteTask = (id: number) => {
    const task = tasks.find((item) => item.id === id)
    if (!task) return
    moveToTrash({ collection: 'tasks', label: task.title, data: task })
    setTasks(tasks.filter((item) => item.id !== id))
  }
  const deleteChecklist = (id: number) => {
    const checklist = checklists.find((item) => item.id === id)
    if (!checklist) return
    moveToTrash({ collection: 'checklists', label: checklist.title, data: checklist })
    setChecklists(checklists.filter((item) => item.id !== id))
  }
  const deleteChecklistItem = (parentId: number, itemId: number) => {
    const checklist = checklists.find((item) => item.id === parentId)
    const item = checklist?.items.find((entry) => entry.id === itemId)
    if (!checklist || !item) return
    moveToTrash({ collection: 'checklistItem', label: item.text, data: item, parentId })
    setChecklists(checklists.map((entry) => entry.id === parentId
      ? { ...entry, items: entry.items.filter((itemEntry) => itemEntry.id !== itemId) }
      : entry))
  }
  const deleteReminder = (id: number) => {
    const reminder = reminders.find((item) => item.id === id)
    if (!reminder) return
    moveToTrash({ collection: 'reminders', label: reminder.title, data: reminder })
    setStoredReminders(reminders.filter((item) => item.id !== id))
  }
  const deleteTransaction = (id: number) => {
    const transaction = transactions.find((item) => item.id === id)
    if (!transaction) return
    moveToTrash({ collection: 'transactions', label: transaction.name, data: transaction })
    setTransactions(transactions.filter((item) => item.id !== id))
  }
  const restoreTrashEntry = (entry: TrashEntry) => {
    if (entry.collection === 'checklistItem' && !checklists.some((item) => item.id === entry.parentId)) return
    if (entry.collection === 'tasks') setTasks([...tasks, entry.data as Task])
    if (entry.collection === 'checklists') setChecklists([...checklists, entry.data as Checklist])
    if (entry.collection === 'dailyTasks') setDailyTasks([...dailyTasks, entry.data as DailyTask])
    if (entry.collection === 'reminders') setStoredReminders([...reminders, entry.data as Reminder])
    if (entry.collection === 'transactions') setTransactions([...transactions, entry.data as Transaction])
    if (entry.collection === 'checklistItem' && entry.parentId !== undefined) {
      const item = entry.data as Checklist['items'][number]
      setChecklists(checklists.map((checklist) => checklist.id === entry.parentId
        ? { ...checklist, items: [...checklist.items, item] }
        : checklist))
    }
    setTrashEntries(trashEntries.filter((item) => item.id !== entry.id))
  }
  const permanentlyDeleteTrashEntry = (id: string) => setTrashEntries(trashEntries.filter((item) => item.id !== id))
  const restoreWorkspaceData = (snapshot: WorkspaceSnapshot) => {
    setTasks(snapshot.tasks)
    setChecklists(snapshot.checklists)
    setDailyTasks(snapshot.dailyTasks)
    setStoredReminders(snapshot.reminders)
    setTransactions(snapshot.transactions)
    setTrashEntries(snapshot.trashEntries)
    setDark(snapshot.dark)
  }
  const backupData = useMemo<WorkspaceSnapshot>(() => ({
    tasks, checklists, dailyTasks, reminders, transactions, trashEntries, dark,
  }), [tasks, checklists, dailyTasks, reminders, transactions, trashEntries, dark])
  const archiveTask = (id: number) =>
    setTasks(tasks.map((task) => task.id === id ? { ...task, archived: true } : task))

  const visibleTasks = activeTasks.filter((task) => {
    const matchesSearch = task.title.toLowerCase().includes(search.toLowerCase())
    const matchesFilter =
      filter === 'All' || (filter === 'Completed' && task.completed) ||
      (filter === 'Pending' && !task.completed) || (filter === 'High priority' && (task.priority === 'High' || task.priority === 'Urgent'))
    return matchesSearch && matchesFilter
  })

  const openAddModal = () => {
    if (view === 'checklists') setModal('checklist')
    else if (view === 'reminders') setModal('reminder')
    else if (view === 'finance') setModal('transaction')
    else setModal('task')
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
        <div className="brand" onClick={() => setView('dashboard')}>
          <img className="brand-mark" src={taskeyMark} alt="" />
          <span>TASKEY</span>
          <button className="mobile-close icon-button" onClick={() => setMobileMenu(false)}><X size={20} /></button>
        </div>
        <nav>
          {navItems.map(({ id, label, icon: Icon }) => (
            <button key={id} className={view === id || (id === 'settings' && ['analytics', 'reminders', 'team'].includes(view)) ? 'nav-item active' : 'nav-item'} onClick={() => { setView(id === 'settings' ? 'analytics' : id); setMobileMenu(false) }}>
              <Icon size={19} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-card">
            <div className="avatar">
              {profile.photoDataUrl ? <img src={profile.photoDataUrl} alt="" /> : (profile.displayName ?? '').trim().charAt(0).toUpperCase() || 'P'}
            </div>
            <div><strong>{(profile.displayName ?? '').trim() || 'Your profile'}</strong><span>@{(profile.username ?? '').trim() || 'username'}</span></div>
          </div>
        </div>
      </aside>
      {mobileMenu && <button className="backdrop" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}

      <main className="main">
        <header className="topbar">
          <button className="menu-button icon-button" onClick={() => setMobileMenu(true)}><Menu size={22} /></button>
          <div className="search-box"><Search size={18} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tasks, notes, tags..." /></div>
          <div className={isOnline ? 'connection-status online' : 'connection-status offline'} title="Your local workspace remains available offline">
            {isOnline ? <Wifi size={16} /> : <WifiOff size={16} />}{isOnline ? 'Online' : 'Offline'}
          </div>
          <div className="top-actions">
            <button className="icon-button" onClick={() => setDark(!dark)} aria-label="Toggle theme">{dark ? <Sun size={19} /> : <Moon size={19} />}</button>
            <button className="icon-button" onClick={() => setView('trash')} aria-label="Trash & recovery" title="Trash & recovery"><Trash2 size={19} /></button>
            <button className="icon-button profile-button" onClick={() => setView('profile')} aria-label="Profile" title="Profile"><UserRound size={19} /></button>
          </div>
        </header>

        <div className="content">
          {!!alertMessages.length && (
            <div className="alert-stack" aria-live="polite">
              {alertMessages.map((message) => (
                <div className="reminder-alert" key={message.id}><Bell size={16} /><span>{message.text}</span><button className="icon-button" onClick={() => setAlertMessages(alertMessages.filter((item) => item.id !== message.id))} aria-label="Dismiss reminder"><X size={15} /></button></div>
              ))}
            </div>
          )}
          {view === 'dashboard' && (
            <Dashboard
              greeting={greeting} dateLabel={todayLabel} tasks={activeTasks}
              today={today} currentDate={currentDate} toggleTask={toggleTask} openAddModal={openAddModal}
              teamAccess={teamAccess}
            />
          )}
          {view === 'tasks' && (
            <section>
              <PageHeader title="My Tasks" subtitle={`${activeTasks.length} tasks in your workspace`} action="Add Task" openAddModal={openAddModal} />
              <div className="toolbar">
                <div className="filter-pills">
                  {['All', 'Pending', 'Completed', 'High priority'].map((item) => (
                    <button key={item} className={filter === item ? 'pill active' : 'pill'} onClick={() => setFilter(item)}>{item}</button>
                  ))}
                </div>
              </div>
              <div className="task-list large">
                {visibleTasks.map((task) => (
                  <TaskRow key={task.id} task={task} toggleTask={toggleTask} deleteTask={deleteTask} archiveTask={archiveTask} />
                ))}
                {!visibleTasks.length && <EmptyState title="No tasks found" subtitle="Try another filter or create a new task." />}
              </div>
            </section>
          )}
          {view === 'checklists' && (
            <section>
              <PageHeader title="Checklists" subtitle="Reusable lists for routines and plans" action="New Checklist" openAddModal={openAddModal} />
              <div className="toolbar">
                <button className="secondary-button" onClick={() => setShowArchivedChecklists(!showArchivedChecklists)}>
                  <Archive size={16} />{showArchivedChecklists ? 'Show active' : 'Show archived'}
                </button>
              </div>
              <div className="card-grid">
                {checklists.filter((checklist) => Boolean(checklist.archived) === showArchivedChecklists).map((checklist) => (
                  <ChecklistCard
                    key={checklist.id}
                    checklist={checklist}
                    setChecklists={setChecklists}
                    all={checklists}
                    deleteChecklist={() => deleteChecklist(checklist.id)}
                    deleteChecklistItem={(itemId) => deleteChecklistItem(checklist.id, itemId)}
                    setArchived={(archived) => setChecklists(checklists.map((item) => item.id === checklist.id ? { ...item, archived } : item))}
                  />
                ))}
                {!checklists.some((checklist) => Boolean(checklist.archived) === showArchivedChecklists) && (
                  <EmptyState title={showArchivedChecklists ? 'No archived checklists' : 'No checklists yet'} subtitle="Create a checklist and add your own items." />
                )}
              </div>
            </section>
          )}
          {view === 'calendar' && <CalendarView tasks={activeTasks} openAddModal={openAddModal} deleteTask={deleteTask} currentDate={currentDate} />}
          {view === 'reminders' && (
            <section>
              <SettingsSectionNav current={view} open={setView} />
              <PageHeader title="Repeated reminders" subtitle="Set alerts for one-time, daily, weekly, or custom-day reminders" action="New reminder" openAddModal={openAddModal} />
              <div className="goal-grid">
                {reminders.map((reminder) => (
                  <article className="goal-card" key={reminder.id}>
                    <div className="goal-top"><div className="goal-icon"><Bell size={20} /></div><span>{reminder.time}</span></div>
                    <h3>{reminder.title}</h3>
                    <p>{reminder.message}</p>
                    <p>{formatReminderSchedule(reminder)}</p>
                    <div className="reminder-actions">
                      <button className="text-button danger" onClick={() => deleteReminder(reminder.id)}><Trash2 size={15} />Move to trash</button>
                    </div>
                  </article>
                ))}
              </div>
              {!reminders.length && <EmptyState title="No reminders yet" subtitle="Create a reminder and allow notifications when prompted." />}
            </section>
          )}
          {view === 'finance' && (
            <FinanceView
              transactions={transactions}
              openAddModal={openAddModal}
              currentDate={currentDate}
              deleteTransaction={deleteTransaction}
            />
          )}
          {view === 'analytics' && <><SettingsSectionNav current={view} open={setView} /><Analytics tasks={activeTasks} currentDate={currentDate} /></>}
          {view === 'backup' && <BackupRestoreView exportData={backupData} importData={restoreWorkspaceData} />}
          {view === 'trash' && <TrashView entries={trashEntries} restore={restoreTrashEntry} permanentlyDelete={permanentlyDeleteTrashEntry} canRestore={(entry) => entry.collection !== 'checklistItem' || checklists.some((item) => item.id === entry.parentId)} />}
          {view === 'profile' && (
            <ProfileView
              profile={profile}
              setProfile={setProfile}
              secureMode={secureStorage.secureMode}
              storageLocation={secureStorage.location}
              storageError={secureStorage.error}
              lockApp={() => { void secureStorage.lock() }}
            />
          )}
          <section hidden={view !== 'team'}>
            <SettingsSectionNav current={view} open={setView} />
            <TeamWorkspaceView config={teamConfig} setConfig={setTeamConfig} data={backupData} importData={restoreWorkspaceData} onAccessChange={setTeamAccess} isActive={view === 'team'} onBackgroundSyncError={reportTeamSyncError} />
          </section>
        </div>
      </main>

      <button className="fab" onClick={openAddModal} aria-label="Add item"><Plus size={25} /></button>
      {modal && (
        <Modal modal={modal} today={today} close={() => setModal(null)}
          addTask={addTask}
          addChecklist={addChecklist}
          addReminder={addReminder}
          addTransaction={(name, category, amount, type, date) => {
            if (name.trim() && amount > 0) setTransactions([...transactions, { id: Date.now(), name: name.trim(), category, amount, type, date }])
          }}
        />
      )}
    </div>
  )
}

function PageHeader({ title, subtitle, action, openAddModal }: { title: string; subtitle: string; action: string; openAddModal: () => void }) {
  return <div className="page-header"><div><h1>{title}</h1><p>{subtitle}</p></div><button className="primary-button" onClick={openAddModal}><Plus size={18} />{action}</button></div>
}

function Dashboard({ greeting, dateLabel, tasks, today, currentDate, toggleTask, openAddModal, teamAccess }: {
  greeting: string; dateLabel: string; tasks: Task[]; today: string; currentDate: Date | null;
  toggleTask: (id: number) => void; openAddModal: () => void; teamAccess: TeamAccess
}) {
  const todayTasks = tasks.filter((task) => task.due === today)
  const completed = todayTasks.filter((task) => task.completed).length
  const pending = todayTasks.length - completed
  const overdue = today ? tasks.filter((task) => !task.completed && task.due < today).length : 0
  const progress = todayTasks.length ? Math.round(completed / todayTasks.length * 100) : 0
  const upcoming = today
    ? tasks.filter((task) => task.category === 'Upcoming' || task.due > today)
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 3)
    : []
  const dailyMotivation = getDailyMotivation(currentDate)
  const teamAssignments = teamAccess
    ? tasks.filter((task) => task.assignedTo && (teamAccess.role !== 'member' || task.assignedTo === teamAccess.userId))
      .sort((a, b) => a.due.localeCompare(b.due))
      .slice(0, 5)
    : []
  const week = currentDate ? getLastSevenDays(currentDate, tasks) : []
  const maxCompletions = Math.max(1, ...week.map((day) => day.count))
  return (
    <section>
      <div className="page-header dashboard-header">
        <div><p className="eyebrow">{dateLabel}</p><h1>{greeting}</h1><p>Here’s what is happening with your day.</p></div>
        <div className="dashboard-actions">
          <button className="primary-button" onClick={openAddModal}><Plus size={18} />Add Task</button>
        </div>
      </div>
      <div className="stats-grid">
        <article className="stat-card"><div className="stat-icon blue"><CircleCheck size={20} /></div><div><span>Completed</span><strong>{completed}</strong></div></article>
        <article className="stat-card"><div className="stat-icon orange"><Clock3 size={20} /></div><div><span>Pending</span><strong>{pending}</strong></div></article>
        <article className="stat-card"><div className="stat-icon red"><CalendarDays size={20} /></div><div><span>Overdue</span><strong>{overdue}</strong></div></article>
        <article className="stat-card progress-card"><div className="progress-ring" style={{ '--progress': `${progress * 3.6}deg` } as React.CSSProperties}><span>{progress}%</span></div><div><span>Daily progress</span><strong>{todayTasks.length ? progress >= 50 ? 'On track' : 'Keep going' : 'No tasks today'}</strong></div></article>
      </div>
      <div className="dashboard-grid">
        <article className="panel today-panel">
          <div className="panel-header"><div><h2>Today’s tasks</h2><p>{todayTasks.length} tasks scheduled</p></div><button className="text-button">View all</button></div>
          <div className="task-list">
            {todayTasks.map((task) => (
              <button className={task.completed ? 'task-row completed' : 'task-row'} key={task.id} onClick={() => toggleTask(task.id)}>
                <span className="task-check">{task.completed && <Check size={14} />}</span>
                <span className="task-name">{task.title}</span>
                <span className={`priority ${task.priority.toLowerCase()}`}>{task.priority}</span>
              </button>
            ))}
            {!todayTasks.length && <EmptyState title="Nothing scheduled today" subtitle="Add a task whenever you're ready." />}
          </div>
        </article>
        <article className="panel productivity-panel">
          <div className="panel-header"><div><h2>Weekly progress</h2><p>Tasks completed · last 7 days</p></div></div>
          {week.some((day) => day.count > 0)
            ? <div className="bar-chart">{week.map((day) => <div key={day.key}><span style={{ height: `${Math.max(4, day.count / maxCompletions * 100)}%` }} /><small>{day.label}</small></div>)}</div>
            : <EmptyState title="No completed tasks yet" subtitle="Completed tasks will appear here." />}
        </article>
        <article className="panel upcoming-panel">
          <div className="panel-header"><div><h2>Upcoming</h2><p>Next on your schedule</p></div></div>
          {upcoming.map((task) => {
            const dueDate = dateFromKey(task.due)
            return <div className="upcoming-row" key={task.id}><div className="date-box"><span>{dueDate.toLocaleDateString(undefined, { month: 'short' }).toUpperCase()}</span><strong>{dueDate.getDate()}</strong></div><div><strong>{task.title}</strong><span>{task.category}</span></div></div>
          })}
          {!upcoming.length && <EmptyState title="No upcoming tasks" subtitle="Future due dates will show here." />}
        </article>
        {!!teamAssignments.length && (
          <article className="panel dashboard-assignments-panel">
            <div className="panel-header"><div><h2>Team assignments</h2><p>{teamAccess?.role === 'member' ? 'Tasks assigned to you' : 'Tasks assigned across your team'}</p></div></div>
            <div className="team-assignment-list">
              {teamAssignments.map((task) => (
                <button className={task.completed ? 'team-assignment-row completed' : 'team-assignment-row'} key={task.id} onClick={() => toggleTask(task.id)}>
                  <span className="task-check">{task.completed && <Check size={14} />}</span>
                  <span className="team-assignment-title">{task.title}</span>
                  <span className="team-assignment-person">{teamAccess?.role === 'member' ? 'Assigned to you' : task.assignedToEmail || 'Team member'}</span>
                  <span className="team-assignment-due">{dateFromKey(task.due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                </button>
              ))}
            </div>
          </article>
        )}
        <article className="motivation-card"><div><span>DAILY MOTIVATION</span><h2>{dailyMotivation}</h2></div><div className="spark">✦</div></article>
      </div>
    </section>
  )
}

function TaskRow({ task, toggleTask, deleteTask, archiveTask }: { task: Task; toggleTask: (id: number) => void; deleteTask: (id: number) => void; archiveTask: (id: number) => void }) {
  return (
    <article className={task.completed ? 'task-row completed' : 'task-row'}>
      <button className="task-check" onClick={() => toggleTask(task.id)}>{task.completed && <Check size={14} />}</button>
      <button className="task-name" onClick={() => toggleTask(task.id)}>{task.title}</button>
      <span className="category-chip"><Tag size={12} />{task.category}</span>
      <span className={`priority ${task.priority.toLowerCase()}`}>{task.priority}</span>
      <span className="due-date"><CalendarDays size={14} />{dateFromKey(task.due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
      <button className="icon-button" onClick={() => archiveTask(task.id)} aria-label="Archive"><Archive size={16} /></button>
      <button className="icon-button danger" onClick={() => deleteTask(task.id)} aria-label="Delete"><Trash2 size={16} /></button>
    </article>
  )
}

function ChecklistCard({ checklist, setChecklists, all, deleteChecklist, deleteChecklistItem, setArchived }: {
  checklist: Checklist
  setChecklists: (value: Checklist[]) => void
  all: Checklist[]
  deleteChecklist: () => void
  deleteChecklistItem: (id: number) => void
  setArchived: (archived: boolean) => void
}) {
  const completed = checklist.items.filter((item) => item.done).length
  const percent = checklist.items.length ? Math.round(completed / checklist.items.length * 100) : 0
  const toggle = (itemId: number) => setChecklists(all.map((c) => c.id === checklist.id ? {
    ...c, items: c.items.map((item) => item.id === itemId ? { ...item, done: !item.done } : item),
  } : c))
  const addItem = () => {
    const text = window.prompt('Checklist item')
    if (text?.trim()) setChecklists(all.map((c) => c.id === checklist.id ? { ...c, items: [...c.items, { id: Date.now(), text: text.trim(), done: false }] } : c))
  }
  return (
    <article className="checklist-card">
      <div className="checklist-header">
        <div><h3>{checklist.title}</h3><p>{completed} of {checklist.items.length} completed</p></div>
        <span>{percent}%</span>
      </div>
      <div className="checklist-actions">
        <button className="text-button" onClick={() => setArchived(!checklist.archived)}>
          {checklist.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
          {checklist.archived ? 'Restore' : 'Archive'}
        </button>
        <button className="text-button danger" onClick={deleteChecklist}><Trash2 size={15} />Delete</button>
      </div>
      <div className="progress-track"><div style={{ width: `${percent}%` }} /></div>
      <div className="checklist-items">
        {checklist.items.map((item) => (
          <div className="checklist-item-row" key={item.id}>
            <button className={item.done ? 'checklist-item done' : 'checklist-item'} onClick={() => toggle(item.id)}>
              <span>{item.done && <Check size={13} />}</span>{item.text}
            </button>
            <button className="icon-button danger" aria-label={`Delete ${item.text}`} onClick={() => deleteChecklistItem(item.id)}><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
      <button className="text-button" onClick={addItem}><Plus size={15} />Add item</button>
    </article>
  )
}

function CalendarView({ tasks, openAddModal, deleteTask, currentDate }: { tasks: Task[]; openAddModal: () => void; deleteTask: (id: number) => void; currentDate: Date | null }) {
  const [monthOffset, setMonthOffset] = useState(0)
  const base = currentDate ? new Date(currentDate.getFullYear(), currentDate.getMonth() + monthOffset, 1) : null
  if (!base) {
    return <section><PageHeader title="Calendar" subtitle="Plan tasks around your schedule" action="Add Task" openAddModal={openAddModal} /><EmptyState title="Loading calendar" subtitle="Preparing your current schedule." /></section>
  }
  const month = base.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
  const start = new Date(base.getFullYear(), base.getMonth(), 1).getDay()
  const days = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate()
  const todayKey = currentDate ? getLocalDateKey(currentDate) : ''
  const cells = Array.from({ length: 42 }, (_, i) => i - start + 1)
  return (
    <section>
      <PageHeader title="Calendar" subtitle="Plan tasks around your schedule" action="Add Task" openAddModal={openAddModal} />
      <article className="calendar-card">
        <div className="calendar-header"><button className="icon-button" onClick={() => setMonthOffset(monthOffset - 1)}><ChevronLeft size={18} /></button><h2>{month}</h2><button className="icon-button" onClick={() => setMonthOffset(monthOffset + 1)}><ChevronRight size={18} /></button></div>
        <div className="weekday-row">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((day) => <span key={day}>{day}</span>)}</div>
        <div className="calendar-grid">
          {cells.map((day, i) => {
            const inMonth = day > 0 && day <= days
            const dateKey = inMonth ? `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}` : ''
            const dayTasks = tasks.filter((task) => task.due === dateKey)
            return <div className={dateKey && dateKey === todayKey ? 'calendar-day today' : 'calendar-day'} key={i}>
              <span>{inMonth ? day : ''}</span>
              {dayTasks.map((task) => (
                <small className="calendar-task" key={task.id}>
                  <span className="calendar-task-title">{task.title}</span>
                  <button className="icon-button danger calendar-task-delete" onClick={() => deleteTask(task.id)} aria-label={`Delete ${task.title}`} title={`Delete ${task.title}`}><Trash2 size={12} /></button>
                </small>
              ))}
            </div>
          })}
        </div>
      </article>
    </section>
  )
}

function FinanceView({ transactions, openAddModal, deleteTransaction, currentDate }: {
  transactions: Transaction[]
  openAddModal: () => void
  deleteTransaction: (id: number) => void
  currentDate: Date | null
}) {
  const income = transactions.filter((item) => item.type === 'income').reduce((sum, item) => sum + item.amount, 0)
  const expenses = transactions.filter((item) => item.type === 'expense').reduce((sum, item) => sum + item.amount, 0)
  const balance = income - expenses
  const money = (amount: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(amount)
  const monthTransactions = currentDate ? transactions.filter((item) => {
    const date = new Date(`${item.date}T00:00:00`)
    return date.getFullYear() === currentDate.getFullYear() && date.getMonth() === currentDate.getMonth()
  }) : []
  const daysInMonth = currentDate ? new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate() : 0
  const monthlyBars = Array.from({ length: 8 }, (_, index) => {
    const startDay = Math.floor(index * daysInMonth / 8) + 1
    const endDay = Math.floor((index + 1) * daysInMonth / 8)
    const amount = monthTransactions
      .filter((item) => item.type === 'expense')
      .filter((item) => {
        const day = Number(item.date.slice(-2))
        return day >= startDay && day <= endDay
      })
      .reduce((sum, item) => sum + item.amount, 0)
    return { day: startDay, amount }
  })
  const maxMonthlySpend = Math.max(1, ...monthlyBars.map((bar) => bar.amount))
  const expenseCategories = ['Food', 'Bills', 'Transport', 'Shopping', 'Savings'] as const
  const categorySpending = expenseCategories.map((category) => ({
    category,
    amount: monthTransactions.filter((item) => item.category === category && item.type === 'expense')
      .reduce((sum, item) => sum + item.amount, 0),
  }))
  const maxCategorySpend = Math.max(1, ...categorySpending.map((item) => item.amount))

  return (
    <section>
      <PageHeader title="Finance Planner" subtitle="Track income, spending, and savings" action="Add Transaction" openAddModal={openAddModal} />
      <div className="stats-grid finance-stats">
        <article className="stat-card"><div className="stat-icon blue"><DollarSign size={20} /></div><div><span>Available balance</span><strong>{money(balance)}</strong></div></article>
        <article className="stat-card"><div className="stat-icon orange"><BarChart3 size={20} /></div><div><span>Total income</span><strong>{money(income)}</strong></div></article>
        <article className="stat-card"><div className="stat-icon red"><Trash2 size={20} /></div><div><span>Total expenses</span><strong>{money(expenses)}</strong></div></article>
        <article className="stat-card"><div className="stat-icon blue"><Target size={20} /></div><div><span>Savings rate</span><strong>{income ? Math.max(0, Math.round(balance / income * 100)) : 0}%</strong></div></article>
      </div>
      <div className="finance-grid">
        <article className="panel">
          <div className="panel-header"><div><h2>Monthly expenses</h2><p>{currentDate?.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) ?? ''}</p></div></div>
          {monthlyBars.some((bar) => bar.amount > 0)
            ? <div className="finance-bars">{monthlyBars.map((bar) => (
                <div key={bar.day} title={money(bar.amount)}><span style={{ height: `${Math.max(4, bar.amount / maxMonthlySpend * 100)}%` }} /><small>{bar.day}</small></div>
              ))}</div>
            : <EmptyState title="No expenses this month" subtitle="Your recorded expenses will appear here." />}
        </article>
        <article className="panel">
          <div className="panel-header"><div><h2>Spending by category</h2><p>Monthly spending</p></div></div>
          {categorySpending.some((item) => item.amount > 0)
            ? <div className="category-bars">{categorySpending.map(({ category, amount }) => (
                <div key={category}><span>{category}</span><div><b style={{ width: `${amount / maxCategorySpend * 100}%` }} /></div><small>{money(amount)}</small></div>
              ))}</div>
            : <EmptyState title="No category spending" subtitle="Add an expense to see your spending breakdown." />}
        </article>
        <article className="panel transaction-panel">
          <div className="panel-header"><div><h2>Recent transactions</h2><p>Latest account activity</p></div></div>
          <div className="transaction-list">
            {transactions.slice().reverse().map((transaction) => (
              <div className="transaction-row" key={transaction.id}>
                <div className={`transaction-icon ${transaction.type}`}><DollarSign size={16} /></div>
                <div className="transaction-name"><strong>{transaction.name}</strong><span>{transaction.category} · {dateFromKey(transaction.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></div>
                <strong className={transaction.type === 'income' ? 'amount income' : 'amount'}>{transaction.type === 'income' ? '+' : '-'}{money(transaction.amount)}</strong>
                <button className="icon-button danger" onClick={() => deleteTransaction(transaction.id)} aria-label="Delete transaction"><Trash2 size={15} /></button>
              </div>
            ))}
            {!transactions.length && <EmptyState title="No transactions" subtitle="Add an income or expense to begin." />}
          </div>
        </article>
      </div>
    </section>
  )
}

function Analytics({ tasks, currentDate }: { tasks: Task[]; currentDate: Date | null }) {
  const completed = tasks.filter((task) => task.completed).length
  const week = currentDate ? getLastSevenDays(currentDate, tasks) : []
  const maxCompletions = Math.max(1, ...week.map((day) => day.count))
  const categories = Array.from(new Set(tasks.map((task) => task.category)))
    .map((category) => ({ category, count: tasks.filter((task) => task.category === category).length }))
  const maxCategoryCount = Math.max(1, ...categories.map((item) => item.count))
  return (
    <section>
      <PageHeader title="Analytics" subtitle="Understand your productivity patterns" action="Export Report" openAddModal={() => window.print()} />
      <div className="stats-grid analytics-stats">
        <article className="stat-card"><div className="stat-icon blue"><CircleCheck size={20} /></div><div><span>Total completed</span><strong>{completed}</strong></div></article>
        <article className="stat-card"><div className="stat-icon orange"><Clock3 size={20} /></div><div><span>Completion rate</span><strong>{tasks.length ? Math.round(completed / tasks.length * 100) : 0}%</strong></div></article>
        <article className="stat-card"><div className="stat-icon red"><Target size={20} /></div><div><span>Active tasks</span><strong>{tasks.length}</strong></div></article>
      </div>
      <div className="analytics-grid">
        <article className="panel"><div className="panel-header"><div><h2>Completion trend</h2><p>Tasks completed · last 7 days</p></div></div>
          {week.some((day) => day.count > 0)
            ? <div className="bar-chart">{week.map((day) => <div key={day.key} title={`${day.count} completed`}><span style={{ height: `${Math.max(4, day.count / maxCompletions * 100)}%` }} /><small>{day.label}</small></div>)}</div>
            : <EmptyState title="No completed tasks yet" subtitle="Complete a task to start your trend." />}
        </article>
        <article className="panel"><div className="panel-header"><div><h2>By category</h2><p>Task distribution</p></div></div>
          {categories.length
            ? <div className="category-bars">{categories.map(({ category, count }) => <div key={category}><span>{category}</span><div><b style={{ width: `${count / maxCategoryCount * 100}%` }} /></div><small>{count}</small></div>)}</div>
            : <EmptyState title="No task data" subtitle="Create tasks to see your distribution." />}
        </article>
      </div>
    </section>
  )
}

function SettingsSectionNav({ current, open }: { current: View; open: (view: View) => void }) {
  const sections: Array<{ id: Extract<View, 'analytics' | 'reminders' | 'team'>; label: string; icon: typeof Settings }> = [
    { id: 'analytics', label: 'Analytics', icon: BarChart3 },
    { id: 'reminders', label: 'Repeated reminders', icon: Bell },
    { id: 'team', label: 'Team workspace', icon: Cloud },
  ]
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      {sections.map(({ id, label, icon: Icon }) => (
        <button key={id} className={current === id ? 'secondary-button selected' : 'secondary-button'} aria-current={current === id ? 'page' : undefined} onClick={() => open(id)}>
          <Icon size={16} />{label}
        </button>
      ))}
    </nav>
  )
}

function ProfileView({ profile, setProfile, secureMode, storageLocation, storageError, lockApp }: {
  profile: Profile
  setProfile: (profile: Profile) => void
  secureMode: boolean
  storageLocation: string
  storageError: string
  lockApp: () => void
}) {
  const [draft, setDraft] = useState<Profile>(() => ({ ...defaultProfile, ...profile }))
  const [saved, setSaved] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const initial = (draft.displayName ?? '').trim().charAt(0).toUpperCase() || 'P'

  const saveProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setProfile({
      ...draft,
      displayName: draft.displayName.trim(),
      email: draft.email.trim(),
      username: draft.username.trim(),
    })
    setSaved(true)
  }

  const selectProfilePhoto = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError('Choose a JPG, PNG, or WebP image.')
      return
    }
    if (file.size > 1_000_000) {
      setPhotoError('Profile photos must be 1 MB or smaller.')
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const photoDataUrl = reader.result
      if (typeof photoDataUrl !== 'string') {
        setPhotoError('Could not read this photo. Try another image.')
        return
      }
      setDraft((current) => ({ ...current, photoDataUrl }))
      setPhotoError('')
      setSaved(false)
    }
    reader.onerror = () => setPhotoError('Could not read this photo. Try another image.')
    reader.readAsDataURL(file)
  }

  return (
    <section>
      <div className="page-header">
        <div><h1>Profile</h1><p>Manage your personal details</p></div>
        <button className="primary-button" type="submit" form="profile-form"><Check size={18} />Save profile</button>
      </div>
      <form className="panel settings-card profile-form" id="profile-form" onSubmit={saveProfile}>
        <div className="profile-row">
          <div className="avatar large">{draft.photoDataUrl ? <img src={draft.photoDataUrl} alt="Profile photo preview" /> : initial}</div>
          <div><strong>{(draft.displayName ?? '').trim() || 'Your profile'}</strong><span>Profile details are stored on this device.</span></div>
        </div>
        <label className="profile-photo-control">Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={selectProfilePhoto} /></label>
        {draft.photoDataUrl && <button className="text-button danger" type="button" onClick={() => { setDraft({ ...draft, photoDataUrl: '' }); setSaved(false) }}>Remove photo</button>}
        {photoError && <p className="security-error" role="alert">{photoError}</p>}
        <label>Display name<input value={draft.displayName ?? ''} maxLength={80} onChange={(event) => { setDraft({ ...draft, displayName: event.target.value }); setSaved(false) }} placeholder="Your name" /></label>
        <label>Username<input value={draft.username ?? ''} maxLength={30} pattern="[A-Za-z0-9._-]{3,30}" title="Use 3 to 30 letters, numbers, dots, underscores, or hyphens." onChange={(event) => { setDraft({ ...draft, username: event.target.value }); setSaved(false) }} placeholder="username" required /></label>
        <small className="security-note">Shown as @username in the workspace card.</small>
        <label>Email address<input type="email" value={draft.email ?? ''} maxLength={254} onChange={(event) => { setDraft({ ...draft, email: event.target.value }); setSaved(false) }} placeholder="you@example.com" /></label>
        {saved && <p className="success-message" role="status">Profile details saved.</p>}
      </form>
      {secureMode && (
        <article className="panel settings-card local-security-card">
          <h2>Local data security</h2>
          <p>Your workspace is encrypted on this device and requires your password when the app starts.</p>
          <code>{storageLocation}</code>
          {storageError && <p className="security-error" role="alert">{storageError}</p>}
          <button className="secondary-button" onClick={lockApp}><LockKeyhole size={16} />Lock app now</button>
        </article>
      )}
    </section>
  )
}

type TeamWorkspaceInfo = { id: string; name: string; key_salt: string }
type TeamMemberInfo = { workspace_id: string; user_id: string; role: TeamRole; email: string }

function createTeamTaskId() {
  return Date.now()
}

function isTeamWorkspaceInfo(value: unknown): value is TeamWorkspaceInfo {
  return isRecord(value) && typeof value.id === 'string' && typeof value.name === 'string' &&
    typeof value.key_salt === 'string'
}

function isTeamMemberInfo(value: unknown): value is TeamMemberInfo {
  return isRecord(value) && typeof value.workspace_id === 'string' && typeof value.user_id === 'string' &&
    (value.role === 'owner' || value.role === 'admin' || value.role === 'member') && typeof value.email === 'string'
}

function TeamWorkspaceView({ config, setConfig, data, importData, onAccessChange, isActive, onBackgroundSyncError }: {
  config: TeamConfig
  setConfig: (config: TeamConfig) => void
  data: WorkspaceSnapshot
  importData: (data: WorkspaceSnapshot) => void
  onAccessChange: (access: TeamAccess) => void
  isActive: boolean
  onBackgroundSyncError: (message: string) => void
}) {
  const [urlDraft, setUrlDraft] = useState(config.url)
  const [keyDraft, setKeyDraft] = useState(config.anonKey)
  const [client, setClient] = useState<SupabaseClient | null>(null)
  const [schemaReady, setSchemaReady] = useState(false)
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [account, setAccount] = useState('')
  const [accountUserId, setAccountUserId] = useState('')
  const [workspaceName, setWorkspaceName] = useState(config.workspaceName || '')
  const [workspaceId, setWorkspaceId] = useState(config.workspaceId || '')
  const [workspaceKeySalt, setWorkspaceKeySalt] = useState('')
  const [workspaces, setWorkspaces] = useState<TeamWorkspaceInfo[]>([])
  const [members, setMembers] = useState<TeamMemberInfo[]>([])
  const [inviteCode, setInviteCode] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [teamPassphrase, setTeamPassphrase] = useState('')
  const [teamTaskTitle, setTeamTaskTitle] = useState('')
  const [teamTaskDue, setTeamTaskDue] = useState(() => getLocalDateKey(new Date()))
  const [teamTaskAssignee, setTeamTaskAssignee] = useState('')
  const [version, setVersion] = useState(0)
  const [readyToSync, setReadyToSync] = useState(false)
  const [isOnline, setIsOnline] = useState(navigator.onLine)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const lastSyncedData = useRef('')
  const skipSync = useRef(false)

  useEffect(() => {
    if (!config.url || !config.anonKey) return
    let active = true
    void import('@supabase/supabase-js').then(({ createClient }) => {
      if (!active) return
      const supabase = createClient(config.url, config.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
      setClient(supabase)
      setSchemaReady(false)
      setStatus('Checking Supabase connection and Team workspace schema…')
      void Promise.resolve(supabase.rpc('taskey_team_schema_version')).then(({ data: schemaVersion, error: schemaError }) => {
        if (!active) return
        if (schemaError) throw schemaError
        if (schemaVersion !== 2) throw new Error('Unexpected Team workspace schema version.')
        setSchemaReady(true)
        setError('')
        setStatus('Supabase connected. Sign in or create a team account.')
      }).catch((schemaError: unknown) => {
        if (!active) return
        setSchemaReady(false)
        setError(`Could not verify the Team workspace setup. Run the new supabase/schema.sql in the Supabase SQL Editor, then reconnect. ${schemaError instanceof Error ? schemaError.message : ''}`.trim())
      })
    }).catch((clientError: unknown) => {
      if (active) setError(clientError instanceof Error ? clientError.message : 'Supabase configuration is invalid.')
    })
    return () => { active = false }
  }, [config.url, config.anonKey, connectionAttempt])

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine)
    window.addEventListener('online', updateOnline)
    window.addEventListener('offline', updateOnline)
    return () => {
      window.removeEventListener('online', updateOnline)
      window.removeEventListener('offline', updateOnline)
    }
  }, [])

  const loadWorkspaces = useCallback(async (supabase: SupabaseClient) => {
    const [{ data: rows, error: queryError }, { data: memberRows, error: memberError }] = await Promise.all([
      supabase
      .from('taskey_team_workspaces')
      .select('id,name,key_salt')
      .order('created_at', { ascending: false }),
      supabase
        .from('taskey_team_members')
        .select('workspace_id,user_id,role,email'),
    ])
    if (queryError) throw queryError
    if (memberError) throw memberError
    const validRows = (rows || []).filter(isTeamWorkspaceInfo)
    setMembers((memberRows || []).filter(isTeamMemberInfo))
    setWorkspaces(validRows)
    const selected = validRows.find((item) => item.id === workspaceId)
    if (selected) setWorkspaceKeySalt(selected.key_salt)
    return validRows
  }, [workspaceId])

  useEffect(() => {
    if (!client) return
    let active = true
    void client.auth.getSession().then(async ({ data: result, error: authError }) => {
      if (!active) return
      if (authError) throw authError
      const user = result.session?.user
      setAccount(user?.email || '')
      setAccountUserId(user?.id || '')
      if (user) await loadWorkspaces(client)
    }).catch((authError: unknown) => {
      if (active) setError(authError instanceof Error ? authError.message : 'Could not load the team account.')
    })
    const { data: authListener } = client.auth.onAuthStateChange((_event, session) => {
      setAccount(session?.user.email || '')
      setAccountUserId(session?.user.id || '')
      if (!session) {
        setTeamPassphrase('')
        setWorkspaces([])
        setMembers([])
        setReadyToSync(false)
      }
    })
    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [client, loadWorkspaces])

  const connectProject = () => {
    setError('')
    try {
      const parsed = new URL(urlDraft.trim())
      if (parsed.protocol !== 'https:') throw new Error('Use the HTTPS URL shown in your Supabase project settings.')
      if (!keyDraft.trim()) throw new Error('Enter the Supabase public anon/publishable key.')
      const nextUrl = parsed.origin
      const nextKey = keyDraft.trim()
      if (nextUrl !== config.url || nextKey !== config.anonKey) {
        setSchemaReady(false)
        setAccount('')
        setAccountUserId('')
        setWorkspaces([])
        setMembers([])
      }
      setClient(null)
      setSchemaReady(false)
      setConfig({ ...config, url: nextUrl, anonKey: nextKey })
      setConnectionAttempt((attempt) => attempt + 1)
      setStatus('Supabase project saved. Checking connection…')
    } catch (connectionError) {
      setError(connectionError instanceof Error ? connectionError.message : 'Could not save Supabase configuration.')
    }
  }

  const submitAccount = async (createAccount: boolean) => {
    if (!client || !schemaReady) {
      setError('Connect a Supabase project with the current Team workspace schema first.')
      return
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }
    setBusy(true)
    setError('')
    setStatus('')
    try {
      const result = createAccount
        ? await client.auth.signUp({ email: email.trim(), password })
        : await client.auth.signInWithPassword({ email: email.trim(), password })
      if (result.error) throw result.error
      if (!result.data.session) {
        setStatus('Account created. Check your email for Supabase’s confirmation link, then return here and sign in.')
        return
      }
      setAccount(result.data.user?.email || email.trim())
      setAccountUserId(result.data.user?.id || '')
      await loadWorkspaces(client)
      setStatus(createAccount ? 'Account created and signed in.' : 'Signed in.')
    } catch (accountError) {
      setError(accountError instanceof Error ? accountError.message : 'Could not sign in to Supabase.')
    } finally {
      setBusy(false)
    }
  }

  const storeWorkspace = (workspace: TeamWorkspaceInfo) => {
    setWorkspaceId(workspace.id)
    setWorkspaceName(workspace.name)
    setWorkspaceKeySalt(workspace.key_salt)
    setConfig({ ...config, workspaceId: workspace.id, workspaceName: workspace.name })
    setVersion(0)
    setReadyToSync(false)
    lastSyncedData.current = ''
  }

  const createWorkspace = async () => {
    if (!client || !account) {
      setError('Sign in before creating a team workspace.')
      return
    }
    if (!workspaceName.trim()) {
      setError('Enter a name for the team workspace.')
      return
    }
    if (teamPassphrase.length < 12) {
      setError('Choose a shared workspace passphrase with at least 12 characters.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const code = createInviteCode()
      const inviteCodeHash = await hashInviteCode(code)
      const salt = crypto.getRandomValues(new Uint8Array(16))
      const encrypted = await encryptTeamData(data, teamPassphrase, salt)
      const { data: createdId, error: createError } = await client.rpc('taskey_create_team_workspace', {
        p_name: workspaceName.trim(),
        p_invite_code_hash: inviteCodeHash,
        p_key_salt: bytesToBase64(salt),
        p_iv: encrypted.iv,
        p_ciphertext: encrypted.ciphertext,
      })
      if (createError) throw createError
      if (typeof createdId !== 'string') throw new Error('Supabase did not return the new workspace ID.')
      const workspace = { id: createdId, name: workspaceName.trim(), key_salt: bytesToBase64(salt) }
      setInviteCode(code)
      setWorkspaceKeySalt(workspace.key_salt)
      storeWorkspace(workspace)
      setTeamPassphrase(teamPassphrase)
      setVersion(1)
      setReadyToSync(true)
      setMembers([{ workspace_id: createdId, user_id: accountUserId, role: 'owner', email: account }])
      lastSyncedData.current = JSON.stringify(data)
      setWorkspaces([workspace, ...workspaces.filter((item) => item.id !== workspace.id)])
      setStatus('Workspace created. Share the invitation code and passphrase with teammates using a secure channel.')
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : 'Could not create the shared workspace.')
    } finally {
      setBusy(false)
    }
  }

  const loadEncryptedWorkspace = async (id: string, salt: string, passphrase: string, confirmReplace: boolean) => {
    if (!client) throw new Error('Supabase is not connected.')
    const { data: vault, error: vaultError } = await client
      .from('taskey_team_vault')
      .select('iv,ciphertext,version')
      .eq('workspace_id', id)
      .single()
    if (vaultError) throw vaultError
    if (!isRecord(vault) || typeof vault.iv !== 'string' || typeof vault.ciphertext !== 'string' || typeof vault.version !== 'number') {
      throw new Error('The shared workspace data is incomplete.')
    }
    const loaded = await decryptTeamData(vault.ciphertext, vault.iv, passphrase, base64ToBytes(salt))
    if (confirmReplace && !window.confirm('Download the shared workspace? This replaces your current app records.')) return
    skipSync.current = true
    lastSyncedData.current = JSON.stringify(loaded)
    importData(loaded)
    setVersion(vault.version)
    setWorkspaceKeySalt(salt)
    setTeamPassphrase(passphrase)
    setReadyToSync(true)
    setStatus('Shared workspace downloaded and decrypted on this device.')
  }

  const joinWorkspace = async () => {
    if (!client || !account) {
      setError('Sign in before joining a team workspace.')
      return
    }
    if (teamPassphrase.length < 12) {
      setError('Enter the shared workspace passphrase (at least 12 characters).')
      return
    }
    setBusy(true)
    setError('')
    try {
      const inviteCodeHash = await hashInviteCode(joinCode.trim())
      const { data: joined, error: joinError } = await client.rpc('taskey_join_team_workspace', { p_invite_code_hash: inviteCodeHash })
      if (joinError) throw joinError
      const workspace = (Array.isArray(joined) ? joined[0] : joined) as unknown
      if (!isTeamWorkspaceInfo(workspace)) throw new Error('Invitation did not return valid workspace details.')
      storeWorkspace(workspace)
      await loadEncryptedWorkspace(workspace.id, workspace.key_salt, teamPassphrase, true)
      await loadWorkspaces(client)
      setInviteCode('')
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : 'Could not join this workspace.')
    } finally {
      setBusy(false)
    }
  }

  const syncNow = useCallback(async (snapshot: WorkspaceSnapshot = data) => {
    if (!client || !workspaceId || !workspaceKeySalt || !teamPassphrase || !readyToSync) throw new Error('Download the selected workspace before syncing.')
    const encrypted = await encryptTeamData(snapshot, teamPassphrase, base64ToBytes(workspaceKeySalt))
    const { data: nextVersion, error: syncError } = await client.rpc('taskey_save_team_vault', {
      p_workspace_id: workspaceId,
      p_expected_version: version,
      p_iv: encrypted.iv,
      p_ciphertext: encrypted.ciphertext,
    })
    if (syncError) {
      if (syncError.message.includes('TEAM_VERSION_CONFLICT')) {
        throw new Error('Another teammate has synced newer data. Download the latest shared workspace before syncing again.')
      }
      throw syncError
    }
    const parsedVersion = Number(nextVersion)
    if (!Number.isInteger(parsedVersion) || parsedVersion <= version) throw new Error('Supabase returned an invalid sync version.')
    setVersion(parsedVersion)
    lastSyncedData.current = JSON.stringify(snapshot)
    setStatus(`All workspace data synced (version ${parsedVersion}).`)
  }, [client, workspaceId, workspaceKeySalt, teamPassphrase, readyToSync, version, data])

  const chooseWorkspace = async (workspace: TeamWorkspaceInfo) => {
    if (teamPassphrase.length < 12) {
      setError('Enter this workspace’s shared passphrase before downloading it.')
      return
    }
    skipSync.current = true
    lastSyncedData.current = JSON.stringify(data)
    storeWorkspace(workspace)
    try {
      await loadEncryptedWorkspace(workspace.id, workspace.key_salt, teamPassphrase, true)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not download the selected workspace.')
    }
  }

  useEffect(() => {
    const signature = JSON.stringify(data)
    if (!client || !workspaceId || !workspaceKeySalt || !teamPassphrase || !readyToSync || !isOnline) return
    if (skipSync.current) {
      skipSync.current = false
      lastSyncedData.current = signature
      return
    }
    if (signature === lastSyncedData.current) return
    const timer = window.setTimeout(() => {
      void syncNow(data).catch((syncError: unknown) => {
        const message = syncError instanceof Error ? syncError.message : 'Automatic team sync failed.'
        setError(message)
        if (!isActive) onBackgroundSyncError(message)
      })
    }, 1400)
    return () => window.clearTimeout(timer)
  }, [client, workspaceId, workspaceKeySalt, teamPassphrase, readyToSync, isOnline, data, syncNow, isActive, onBackgroundSyncError])

  const signOut = async () => {
    if (!client) return
    const { error: signOutError } = await client.auth.signOut()
    if (signOutError) setError(signOutError.message)
    else setStatus('Signed out.')
  }

  const rotateInvite = async () => {
    if (!client || !workspaceId) return
    try {
      const code = createInviteCode()
      const inviteCodeHash = await hashInviteCode(code)
      const { error: inviteError } = await client.rpc('taskey_rotate_team_invite', {
        p_workspace_id: workspaceId,
        p_invite_code_hash: inviteCodeHash,
      })
      if (inviteError) throw inviteError
      setInviteCode(code)
      setStatus('New invitation code created. Previous invitation codes no longer work.')
      setError('')
    } catch (inviteError) {
      setError(inviteError instanceof Error ? inviteError.message : 'Could not create an invitation code.')
    }
  }

  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteCode)
      setStatus('Invitation code copied. Send the shared passphrase separately.')
    } catch (clipboardError) {
      setError(clipboardError instanceof Error ? clipboardError.message : 'Could not copy the invitation code.')
    }
  }

  const selectedMember = members.find((member) => member.workspace_id === workspaceId && member.user_id === accountUserId)
  const workspaceMembers = members.filter((member) => member.workspace_id === workspaceId)
  const assignableMembers = workspaceMembers.filter((member) => member.user_id !== accountUserId)
  const canManageTeam = selectedMember?.role === 'owner' || selectedMember?.role === 'admin'
  const visibleTeamTasks = canManageTeam
    ? data.tasks.filter((task) => !task.archived && task.assignedTo)
    : data.tasks.filter((task) => !task.archived && task.assignedTo === accountUserId)

  useEffect(() => {
    onAccessChange(selectedMember ? { userId: selectedMember.user_id, role: selectedMember.role } : null)
  }, [selectedMember, onAccessChange])

  const changeMemberRole = async (userId: string, role: 'admin' | 'member') => {
    if (!client || !workspaceId || selectedMember?.role !== 'owner' || userId === accountUserId) return
    setBusy(true)
    setError('')
    try {
      const { error: roleError } = await client.rpc('taskey_set_team_member_role', {
        p_workspace_id: workspaceId,
        p_user_id: userId,
        p_role: role,
      })
      if (roleError) throw roleError
      await loadWorkspaces(client)
      setStatus(`Team member role updated to ${role}.`)
    } catch (roleError) {
      setError(roleError instanceof Error ? roleError.message : 'Could not update the team member role.')
    } finally {
      setBusy(false)
    }
  }

  const transferOwnership = async (userId: string) => {
    if (!client || !workspaceId || selectedMember?.role !== 'owner' || userId === accountUserId) return
    const newOwner = workspaceMembers.find((member) => member.user_id === userId)
    if (!newOwner || !window.confirm(`Transfer workspace ownership to ${newOwner.email || 'this member'}? You will become an admin.`)) return
    setBusy(true)
    setError('')
    try {
      const { error: transferError } = await client.rpc('taskey_transfer_team_ownership', {
        p_workspace_id: workspaceId,
        p_new_owner_id: userId,
      })
      if (transferError) throw transferError
      await loadWorkspaces(client)
      setStatus(`Ownership transferred to ${newOwner.email || 'the selected member'}. You are now an admin.`)
    } catch (transferError) {
      setError(transferError instanceof Error ? transferError.message : 'Could not transfer workspace ownership.')
    } finally {
      setBusy(false)
    }
  }

  const createAssignedTask = () => {
    if (!canManageTeam) {
      setError('Only workspace owners and admins can assign team tasks.')
      return
    }
    const assignee = assignableMembers.find((member) => member.user_id === teamTaskAssignee)
    if (!teamTaskTitle.trim() || !teamTaskDue || !assignee) {
      setError('Enter a task, due date, and select a workspace member.')
      return
    }
    const task: Task = {
      id: createTeamTaskId(),
      title: teamTaskTitle.trim(),
      category: 'Work',
      priority: 'Medium',
      due: teamTaskDue,
      completed: false,
      assignedTo: teamTaskAssignee,
      assignedToEmail: assignee.email,
    }
    importData({ ...data, tasks: [...data.tasks, task] })
    setTeamTaskTitle('')
    setStatus('Task assigned. It will sync to the team workspace.')
    setError('')
  }

  const updateAssignedTask = (taskId: number, assignedTo: string) => {
    if (!canManageTeam) return
    const assignee = assignableMembers.find((member) => member.user_id === assignedTo)
    if (!assignee) return
    importData({
      ...data,
      tasks: data.tasks.map((task) => task.id === taskId ? { ...task, assignedTo, assignedToEmail: assignee.email } : task),
    })
    setStatus('Task assignment updated and will sync to the team workspace.')
    setError('')
  }

  const toggleAssignedTask = (taskId: number) => {
    importData({
      ...data,
      tasks: data.tasks.map((task) => task.id === taskId
        ? { ...task, completed: !task.completed, completedAt: !task.completed ? new Date().toISOString() : undefined }
        : task),
    })
  }

  return (
    <section>
      <div className="page-header"><div><h1>Team workspace</h1><p>Share encrypted workspace records with your team through Supabase</p></div></div>
      <article className="panel team-security-note">
        <h2>End-to-end encrypted sharing</h2>
        <p>Tasks, reminders, checklists, finance entries, and trash are encrypted before upload. Supabase stores only ciphertext. Each teammate signs in and enters the shared passphrase; share it separately from the invite code. Offline changes sync when internet returns.</p>
        <p>Workspace members share the encrypted workspace. Owners and admins can assign tasks to members; members can view and complete tasks assigned to them. Owners control roles and can transfer ownership.</p>
      </article>
      <div className="team-grid">
        <article className="panel settings-card">
          <h2>Supabase project connection</h2>
          <p>{schemaReady ? 'Project connection verified and ready for team accounts.' : 'Create a Supabase project first, then save its URL and public anon/publishable key here. The connection is stored on this device and verified before sign-in or account creation.'}</p>
          <label>Project URL<input value={urlDraft} onChange={(event) => setUrlDraft(event.target.value)} placeholder="https://your-project.supabase.co" /></label>
          <label>Public anon/publishable key<input value={keyDraft} onChange={(event) => setKeyDraft(event.target.value)} placeholder="Supabase public key" /></label>
          <button className="secondary-button" disabled={!urlDraft.trim() || !keyDraft.trim()} onClick={connectProject}>Save & verify project</button>
          <p>Run the new setup SQL in <code>supabase/schema.sql</code> in your Supabase SQL Editor. The app checks that the current schema is installed before enabling account actions. Use the project URL and public anon/publishable key only; never use a service-role key.</p>
        </article>
        <article className="panel settings-card">
          <h2>{account ? `Signed in as ${account}` : 'Team account'}</h2>
          {!account ? (
            <>
              <label>Email<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
              <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              <div className="team-actions">
                <button className="primary-button" disabled={busy || !client || !schemaReady} onClick={() => { void submitAccount(false) }}>Sign in</button>
                <button className="secondary-button" disabled={busy || !client || !schemaReady} onClick={() => { void submitAccount(true) }}>Create team account</button>
              </div>
              {!schemaReady && <p className="team-setup-hint">To enable sign-in and account creation, save your Supabase project URL and public key. If the schema check fails, run <code>supabase/schema.sql</code> in its SQL Editor and reconnect.</p>}
            </>
          ) : (
            <button className="secondary-button" onClick={() => { void signOut() }}>Sign out</button>
          )}
        </article>
        {account && (
          <>
            <article className="panel settings-card">
              <h2>Create a team</h2>
              <label>Workspace name<input value={workspaceName} onChange={(event) => setWorkspaceName(event.target.value)} placeholder="Team name" /></label>
              <label>Shared encryption passphrase<input type="password" autoComplete="new-password" value={teamPassphrase} onChange={(event) => setTeamPassphrase(event.target.value)} minLength={12} /></label>
              <button className="primary-button" disabled={busy || !client} onClick={() => { void createWorkspace() }}>Create and encrypt current data</button>
              {inviteCode && <div className="invite-code"><strong>Invitation code (shown only on this device)</strong><code>{inviteCode}</code><button className="secondary-button" onClick={() => { void copyInvite() }}>Copy code</button><p>Send this code and the shared passphrase to teammates through a secure channel.</p></div>}
            </article>
            <article className="panel settings-card">
              <h2>Join a team</h2>
              <label>Invitation code<input value={joinCode} onChange={(event) => setJoinCode(event.target.value)} /></label>
              <label>Shared encryption passphrase<input type="password" autoComplete="current-password" value={teamPassphrase} onChange={(event) => setTeamPassphrase(event.target.value)} minLength={12} /></label>
              <button className="secondary-button" disabled={busy || !client} onClick={() => { void joinWorkspace() }}>Join and download shared data</button>
              {workspaces.length > 0 && <div className="workspace-list"><h3>Your teams</h3>{workspaces.map((workspace) => (
                <button key={workspace.id} className={workspace.id === workspaceId ? 'selected' : ''} onClick={() => { void chooseWorkspace(workspace) }}>{workspace.name}</button>
              ))}</div>}
            </article>
            {workspaceId && (
              <article className="panel settings-card">
                <h2>{workspaceName || 'Selected team'}</h2>
                {selectedMember && <p>You are a workspace {selectedMember.role}.</p>}
                <label>Shared encryption passphrase<input type="password" autoComplete="current-password" value={teamPassphrase} onChange={(event) => setTeamPassphrase(event.target.value)} minLength={12} /></label>
                <div className="team-actions">
                  <button className="primary-button" disabled={busy || !isOnline || !teamPassphrase || !readyToSync} onClick={() => { void syncNow().catch((syncError: unknown) => setError(syncError instanceof Error ? syncError.message : 'Team sync failed.')) }}><Cloud size={16} />Sync now</button>
                  <button className="secondary-button" disabled={busy || !isOnline || !teamPassphrase} onClick={() => { void loadEncryptedWorkspace(workspaceId, workspaceKeySalt || workspaces.find((item) => item.id === workspaceId)?.key_salt || '', teamPassphrase, true).catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : 'Could not download team data.')) }}>Download latest</button>
                  {selectedMember?.role === 'owner' && <button className="secondary-button" onClick={() => { void rotateInvite() }}>New invite code</button>}
                </div>
                <p>{isOnline ? `Optimistic sync version ${version}` : 'Offline — local changes are saved and will sync when connected.'}</p>
              </article>
            )}
            {workspaceId && selectedMember && (
              <article className="panel settings-card team-members-panel">
                <h2>Team members</h2>
                <div className="team-member-list">
                  {workspaceMembers.map((member) => (
                    <div className="team-member-row" key={member.user_id}>
                      <div><strong>{member.email || 'Team member'}</strong>{member.user_id === accountUserId && <span>You</span>}</div>
                      {selectedMember.role === 'owner' && member.user_id !== accountUserId
                        ? <select aria-label={`Role for ${member.email || 'team member'}`} value={member.role === 'owner' ? 'admin' : member.role} disabled={busy} onChange={(event) => { void changeMemberRole(member.user_id, event.target.value as 'admin' | 'member') }}>
                            <option value="member">Member</option><option value="admin">Admin</option>
                          </select>
                        : <span className={`team-role-badge ${member.role}`}>{member.role}</span>}
                    </div>
                  ))}
                </div>
                {selectedMember.role === 'owner' && assignableMembers.length > 0 && (
                  <div className="ownership-transfer">
                    <label>Transfer ownership to<select value="" disabled={busy} onChange={(event) => { if (event.target.value) void transferOwnership(event.target.value) }}>
                      <option value="">Select a team member</option>
                      {assignableMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.email || 'Team member'}</option>)}
                    </select></label>
                    <p>You will become an admin after the transfer.</p>
                  </div>
                )}
              </article>
            )}
            {workspaceId && readyToSync && selectedMember && (
              <article className="panel settings-card team-task-manager">
                <h2>{canManageTeam ? 'Team task manager' : 'Tasks assigned to you'}</h2>
                {canManageTeam && (
                  <>
                    {assignableMembers.length ? (
                      <div className="team-task-form">
                        <label>Task title<input value={teamTaskTitle} onChange={(event) => setTeamTaskTitle(event.target.value)} placeholder="What needs to be done?" /></label>
                        <label>Assign to<select value={teamTaskAssignee} onChange={(event) => setTeamTaskAssignee(event.target.value)}>
                          <option value="">Select a team member</option>
                          {assignableMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.email || 'Team member'}</option>)}
                        </select></label>
                        <label>Due date<input type="date" value={teamTaskDue} onChange={(event) => setTeamTaskDue(event.target.value)} /></label>
                        <button className="primary-button" disabled={!teamTaskTitle.trim() || !teamTaskAssignee} onClick={createAssignedTask}><Plus size={16} />Assign task</button>
                      </div>
                    ) : <p className="team-setup-hint">Invite another member to this workspace first. Once they join, you can assign tasks to them here.</p>}
                  </>
                )}
                <div className="team-task-list">
                  {visibleTeamTasks.map((task) => {
                    const assignee = workspaceMembers.find((member) => member.user_id === task.assignedTo)
                    return (
                      <div className="team-task-row" key={task.id}>
                        <button className={task.completed ? 'task-check team-task-check completed' : 'task-check team-task-check'} aria-label={task.completed ? `Mark ${task.title} incomplete` : `Mark ${task.title} complete`} onClick={() => toggleAssignedTask(task.id)}>{task.completed && <Check size={14} />}</button>
                        <div className="team-task-description"><strong className={task.completed ? 'completed' : ''}>{task.title}</strong><span>Due {dateFromKey(task.due).toLocaleDateString()}</span></div>
                        {canManageTeam
                          ? <select aria-label={`Assignee for ${task.title}`} value={task.assignedTo || ''} onChange={(event) => updateAssignedTask(task.id, event.target.value)}>
                              <option value="" disabled>Unassigned</option>
                              {assignableMembers.map((member) => <option key={member.user_id} value={member.user_id}>{member.email || 'Team member'}</option>)}
                            </select>
                          : <span className="team-task-assignee">{assignee?.email || task.assignedToEmail || 'Assigned to you'}</span>}
                      </div>
                    )
                  })}
                  {!visibleTeamTasks.length && <EmptyState title={canManageTeam ? 'No team tasks yet' : 'No tasks assigned to you'} subtitle={canManageTeam ? 'Assign a task to a workspace member above.' : 'Tasks assigned by your workspace owner or admin will appear here.'} />}
                </div>
              </article>
            )}
          </>
        )}
      </div>
      {error && <p className="security-error team-error" role="alert">{error}</p>}
      {status && <p className="success-message" role="status">{status}</p>}
    </section>
  )
}

function BackupRestoreView({ exportData, importData }: {
  exportData: WorkspaceSnapshot
  importData: (data: WorkspaceSnapshot) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')

  const exportBackup = async () => {
    setError('')
    setStatus('')
    const password = window.prompt('Create a backup password with at least 12 characters.')
    if (password === null) return
    if (password.length < 12) {
      setError('Backup passwords must be at least 12 characters.')
      return
    }
    const confirmation = window.prompt('Enter the backup password again to confirm.')
    if (confirmation === null) return
    if (password !== confirmation) {
      setError('The backup passwords do not match.')
      return
    }
    try {
      const backup = await encryptBackup(exportData, password)
      const file = new Blob([JSON.stringify(backup)], { type: 'application/json' })
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = `taskey-backup-${new Date().toISOString().slice(0, 10)}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setStatus('Encrypted backup downloaded. Keep its password separately; it cannot be recovered.')
    } catch (backupError) {
      setError(backupError instanceof Error ? backupError.message : 'Could not create the backup.')
    }
  }

  const importBackup = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setError('')
    setStatus('')
    try {
      if (file.size > 20_000_000) throw new Error('Backup file is larger than the supported 20 MB limit.')
      const backupFile: unknown = JSON.parse(await file.text())
      const password = window.prompt('Enter the password used to encrypt this backup.')
      if (password === null) return
      const data = await decryptBackup(backupFile, password)
      if (!window.confirm('Restore this backup? It will replace the current workspace data.')) return
      importData(data)
      setStatus('Backup restored.')
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : 'Could not restore this backup.')
    } finally {
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  return (
    <section>
      <div className="page-header"><div><h1>Backup & restore</h1><p>Create an encrypted backup or restore a previous one</p></div></div>
      <article className="panel backup-panel">
        <h2>Protect your workspace</h2>
        <p>Backups include tasks, checklists, daily tasks, reminders, finance records, and all items currently in Trash & recovery. They are encrypted with a password you choose; permanently deleted items are not included.</p>
        <div className="backup-actions">
          <button className="primary-button" onClick={() => { void exportBackup() }}><Download size={17} />Download encrypted backup</button>
          <button className="secondary-button" onClick={() => fileInput.current?.click()}><FileUp size={17} />Restore from backup</button>
          <input ref={fileInput} className="visually-hidden" type="file" accept=".json,application/json" onChange={(event) => { void importBackup(event) }} />
        </div>
        <p className="security-note">Restoring replaces all current workspace records. Choose a strong backup password and store it separately from the file.</p>
        {error && <p className="security-error" role="alert">{error}</p>}
        {status && <p className="success-message" role="status">{status}</p>}
      </article>
    </section>
  )
}

function TrashView({ entries, restore, permanentlyDelete, canRestore }: {
  entries: TrashEntry[]
  restore: (entry: TrashEntry) => void
  permanentlyDelete: (id: string) => void
  canRestore: (entry: TrashEntry) => boolean
}) {
  return (
    <section>
      <div className="page-header"><div><h1>Trash & recovery</h1><p>Restore deleted records or remove them permanently</p></div></div>
      <div className="trash-list">
        {entries.map((entry) => (
          <article className="panel trash-row" key={entry.id}>
            <div><strong>{entry.label}</strong><span>{entry.collection} · Deleted {new Date(entry.deletedAt).toLocaleString()}</span></div>
            <div className="trash-actions">
              <button className="secondary-button" disabled={!canRestore(entry)} onClick={() => restore(entry)}><RotateCcw size={15} />Restore</button>
              <button className="icon-button danger" aria-label={`Permanently delete ${entry.label}`} onClick={() => {
                if (window.confirm(`Permanently delete “${entry.label}”?`)) permanentlyDelete(entry.id)
              }}><Trash2 size={16} /></button>
            </div>
            {!canRestore(entry) && <small className="security-note">Restore its parent checklist before restoring this item.</small>}
          </article>
        ))}
        {!entries.length && <EmptyState title="Trash is empty" subtitle="Deleted tasks, reminders, transactions, and checklist items will appear here." />}
      </div>
    </section>
  )
}

function Modal({ modal, today, close, addTask, addChecklist, addReminder, addTransaction }: {
  modal: 'task'|'checklist'|'reminder'|'transaction'; close: () => void;
  today: string;
  addTask: (title: string, category: string, priority: Task['priority'], due: string) => void;
  addChecklist: (title: string) => void
  addReminder: (title: string, message: string, date: string, time: string, recurrence: Reminder['recurrence'], daysOfWeek: number[]) => void
  addTransaction: (name: string, category: Transaction['category'], amount: number, type: 'income'|'expense', date: string) => void;
}) {
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  const [category, setCategory] = useState('Personal')
  const [priority, setPriority] = useState<Task['priority']>('Medium')
  const [date, setDate] = useState(today)
  const [time, setTime] = useState('09:00')
  const [recurrence, setRecurrence] = useState<Reminder['recurrence']>('once')
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1])
  const [amount, setAmount] = useState(0)
  const [transactionType, setTransactionType] = useState<'income'|'expense'>('expense')
  const [transactionCategory, setTransactionCategory] = useState<Transaction['category']>('Food')
  const [validationError, setValidationError] = useState('')
  const submit = () => {
    if (!title.trim()) {
      setValidationError('Enter a title to continue.')
      return
    }
    if (modal === 'transaction' && amount <= 0) {
      setValidationError('Enter an amount greater than zero.')
      return
    }
    if ((modal === 'task' || modal === 'reminder' || modal === 'transaction') && !date) {
      setValidationError('Choose a date to continue.')
      return
    }
    if (modal === 'reminder' && (recurrence === 'weekly' || recurrence === 'custom') && !daysOfWeek.length) {
      setValidationError('Select at least one weekday.')
      return
    }
    if (modal === 'task') addTask(title, category, priority, date)
    if (modal === 'checklist') addChecklist(title)
    if (modal === 'reminder') addReminder(title, message.trim() || title.trim(), date, time, recurrence, daysOfWeek)
    if (modal === 'transaction') addTransaction(title, transactionCategory, amount, transactionType, date)
    close()
  }
  const labels = { task: 'Add a task', checklist: 'Create checklist', reminder: 'Create repeated reminder', transaction: 'Add transaction' }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="modal">
        <div className="modal-header"><h2>{labels[modal]}</h2><button className="icon-button" onClick={close}><X size={19} /></button></div>
        <label>Title<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`Enter ${modal} title`} /></label>
        {modal === 'task' && <div className="form-row"><label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}><option>Personal</option><option>Work</option><option>Health</option><option>Shopping</option><option>Study</option><option>Upcoming</option></select></label><label>Priority<select value={priority} onChange={(e) => setPriority(e.target.value as Task['priority'])}><option>Low</option><option>Medium</option><option>High</option><option>Urgent</option></select></label></div>}
        {modal === 'reminder' && (
          <>
            <label>Alert message<input value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Defaults to the reminder title" /></label>
            <div className="form-row">
              <label>Start date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
              <label>Alert time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} required /></label>
            </div>
            <label>Repeat<select value={recurrence} onChange={(e) => setRecurrence(e.target.value as Reminder['recurrence'])}>
              <option value="once">One time</option><option value="daily">Every day</option><option value="weekly">Weekly</option><option value="custom">Custom days</option>
            </select></label>
            {(recurrence === 'weekly' || recurrence === 'custom') && (
              <div className="weekday-select" aria-label="Select reminder weekdays">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, index) => (
                  <label key={day}><input type="checkbox" checked={daysOfWeek.includes(index)} onChange={() => setDaysOfWeek(daysOfWeek.includes(index) ? daysOfWeek.filter((item) => item !== index) : [...daysOfWeek, index])} />{day}</label>
                ))}
              </div>
            )}
          </>
        )}
        {modal === 'transaction' && (
          <div className="form-row">
            <label>Type<select value={transactionType} onChange={(e) => setTransactionType(e.target.value as 'income'|'expense')}><option value="expense">Expense</option><option value="income">Income</option></select></label>
            <label>Category<select value={transactionCategory} onChange={(e) => setTransactionCategory(e.target.value as Transaction['category'])}><option>Salary</option><option>Food</option><option>Transport</option><option>Shopping</option><option>Bills</option><option>Savings</option></select></label>
          </div>
        )}
        {modal === 'transaction' && <label>Amount<input type="number" min="1" step="1" value={amount || ''} onChange={(e) => setAmount(Number(e.target.value))} required /></label>}
        {modal === 'task' && <label>Due date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>}
        {modal === 'transaction' && <label>Transaction date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>}
        {validationError && <p className="security-error" role="alert">{validationError}</p>}
        <div className="modal-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" onClick={submit}>Create</button></div>
      </div>
    </div>
  )
}

function EmptyState({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="empty-state"><ListChecks size={32} /><h3>{title}</h3><p>{subtitle}</p></div>
}

export default App
