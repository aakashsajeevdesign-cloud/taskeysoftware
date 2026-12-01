/* oxlint-disable react/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'

export type SecureData = Record<string, unknown>

type SecureStorageBridge = {
  status: () => Promise<{ configured: boolean; location: string }>
  initialize: (password: string, data: SecureData) => Promise<void>
  unlock: (password: string) => Promise<SecureData>
  save: (password: string, data: SecureData) => Promise<void>
}

declare global {
  interface Window {
    planaSecureStorage?: SecureStorageBridge
  }
}

type StorageStatus = 'checking' | 'setup' | 'locked' | 'unlocked'
type SecureStorageContextValue = {
  secureMode: boolean
  status: StorageStatus
  values: SecureData
  location: string
  error: string
  initialize: (password: string, data: SecureData) => Promise<void>
  unlock: (password: string) => Promise<void>
  lock: () => Promise<void>
  updateValue: (key: string, update: (previous: unknown) => unknown) => void
}

const LEGACY_KEYS = [
  'plana.tasks',
  'plana.checklists',
  'plana.habits',
  'plana.goals',
  'plana.transactions',
  'plana.trash',
  'plana.teamConfig',
  'plana.theme',
  'plana.cloudOwner',
  'plana.accountCache',
]

const DEMO_RECORDS: Record<string, Array<{ id: number; title?: string; name?: string }>> = {
  'plana.tasks': [
    { id: 1, title: 'Finalize the quarterly presentation' },
    { id: 2, title: 'Morning workout' },
    { id: 3, title: 'Review project notes' },
    { id: 4, title: 'Buy groceries' },
    { id: 5, title: 'Call Mom' },
  ],
  'plana.habits': [
    { id: 1, title: 'Morning workout' },
    { id: 2, title: 'Read 20 pages' },
    { id: 3, title: 'Meditate' },
  ],
  'plana.goals': [
    { id: 1, title: 'Run 100 km' },
    { id: 2, title: 'Complete TypeScript course' },
  ],
  'plana.transactions': [
    { id: 1, name: 'Monthly salary' },
    { id: 2, name: 'Grocery shopping' },
    { id: 3, name: 'Electricity bill' },
    { id: 4, name: 'Emergency fund' },
  ],
}

const DEMO_CHECKLISTS = [
  {
    id: 1,
    title: 'Daily routine',
    items: [
      { id: 1, text: 'Drink water' },
      { id: 2, text: 'Make the bed' },
      { id: 3, text: 'Plan the day' },
      { id: 4, text: 'Read for 20 minutes' },
    ],
  },
  {
    id: 2,
    title: 'Weekly shopping',
    items: [
      { id: 5, text: 'Fruits and vegetables' },
      { id: 6, text: 'Oat milk' },
    ],
  },
]

const SecureStorageContext = createContext<SecureStorageContextValue | null>(null)

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Secure local storage failed.'
}

function clearLegacyData() {
  const failedKeys: string[] = []
  for (const key of LEGACY_KEYS) {
    try {
      localStorage.removeItem(key)
    } catch {
      failedKeys.push(key)
    }
  }
  return failedKeys
}

function readLocalValue<T>(key: string, initial: T): T {
  try {
    const stored = localStorage.getItem(key)
    return stored ? stripDemoRecords(key, JSON.parse(stored)) as T : initial
  } catch {
    return initial
  }
}

function stripDemoRecords(key: string, value: unknown): unknown {
  if (!Array.isArray(value)) return value
  if (key === 'plana.checklists') {
    return value.flatMap((checklist) => {
      if (!checklist || typeof checklist !== 'object') return [checklist]
      const current = checklist as { id?: unknown; title?: unknown; items?: unknown }
      const demo = DEMO_CHECKLISTS.find((item) => item.id === current.id && item.title === current.title)
      if (!demo || !Array.isArray(current.items)) return [checklist]
      const items = current.items.filter((item: unknown) =>
        !demo.items.some((seed) => {
          if (!item || typeof item !== 'object') return false
          const currentItem = item as { id?: unknown; text?: unknown }
          return seed.id === currentItem.id && seed.text === currentItem.text
        }),
      )
      return items.length ? [{ ...current, items }] : []
    })
  }
  const demoRecords = DEMO_RECORDS[key]
  return demoRecords
    ? value.filter((item) => {
        if (!item || typeof item !== 'object') return true
        const current = item as Record<string, unknown>
        return !demoRecords.some((demo) =>
          demo.id === current.id && (demo.title === current.title || demo.name === current.name),
        )
      })
    : value
}

function stripDemoData(data: SecureData): SecureData {
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, stripDemoRecords(key, value)]))
}

export function SecureStorageProvider({ children }: { children: ReactNode }) {
  const secureMode = typeof window !== 'undefined' && Boolean(window.planaSecureStorage)
  const [status, setStatus] = useState<StorageStatus>(secureMode ? 'checking' : 'unlocked')
  const [values, setValues] = useState<SecureData>({})
  const [password, setPassword] = useState('')
  const [location, setLocation] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const bridge = window.planaSecureStorage
    if (!bridge) return
    let active = true
    void bridge.status().then((result) => {
      if (!active) return
      setLocation(result.location)
      setStatus(result.configured ? 'locked' : 'setup')
    }).catch((requestError: unknown) => {
      if (!active) return
      setError(getErrorMessage(requestError))
      setStatus('locked')
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    const bridge = window.planaSecureStorage
    if (!secureMode || status !== 'unlocked' || !password || !bridge) return
    const timer = window.setTimeout(() => {
      void bridge.save(password, values).then(() => setError('')).catch((saveError: unknown) => {
        setError(`Could not save encrypted data: ${getErrorMessage(saveError)}`)
      })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [secureMode, status, password, values])

  const initialize = useCallback(async (nextPassword: string, initialData: SecureData) => {
    const bridge = window.planaSecureStorage
    if (!bridge) return
    setError('')
    try {
      const cleanedData = stripDemoData(initialData)
      await bridge.initialize(nextPassword, cleanedData)
      const result = await bridge.status()
      const failedKeys = clearLegacyData()
      setValues(cleanedData)
      setPassword(nextPassword)
      setStatus('unlocked')
      setLocation(result.location)
      setError(failedKeys.length ? 'Encrypted storage is active, but some old browser data could not be cleared.' : '')
    } catch (setupError) {
      setError(getErrorMessage(setupError))
    }
  }, [])

  const unlock = useCallback(async (nextPassword: string) => {
    const bridge = window.planaSecureStorage
    if (!bridge) return
    setError('')
    try {
      const loadedData = await bridge.unlock(nextPassword)
      const savedData = stripDemoData(loadedData)
      if (JSON.stringify(loadedData) !== JSON.stringify(savedData)) {
        await bridge.save(nextPassword, savedData)
      }
      const failedKeys = clearLegacyData()
      setValues(savedData)
      setPassword(nextPassword)
      setStatus('unlocked')
      setError(failedKeys.length ? 'Encrypted storage is active, but some old browser data could not be cleared.' : '')
    } catch (unlockError) {
      setError(getErrorMessage(unlockError))
    }
  }, [])

  const lock = useCallback(async () => {
    const bridge = window.planaSecureStorage
    if (!bridge || !password) return
    try {
      await bridge.save(password, values)
      setPassword('')
      setValues({})
      setError('')
      setStatus('locked')
    } catch (lockError) {
      setError(`Could not safely lock the app: ${getErrorMessage(lockError)}`)
    }
  }, [password, values])

  const updateValue = useCallback((key: string, update: (previous: unknown) => unknown) => {
    setValues((current) => ({ ...current, [key]: update(current[key]) }))
  }, [])

  const contextValue = useMemo(() => ({
    secureMode, status, values, location, error, initialize, unlock, lock, updateValue,
  }), [secureMode, status, values, location, error, initialize, unlock, lock, updateValue])

  return <SecureStorageContext.Provider value={contextValue}>{children}</SecureStorageContext.Provider>
}

export function useSecureStorage() {
  const storage = useContext(SecureStorageContext)
  if (!storage) throw new Error('Secure storage must be used within its provider.')
  return storage
}

export function useStoredState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const storage = useSecureStorage()
  const [localValue, setLocalValue] = useState(() => readLocalValue(key, initial))
  const hasSecureValue = Object.prototype.hasOwnProperty.call(storage.values, key)
  const value = storage.secureMode
    ? hasSecureValue ? storage.values[key] as T : initial
    : localValue
  const { secureMode, updateValue } = storage

  useEffect(() => {
    if (!secureMode) localStorage.setItem(key, JSON.stringify(localValue))
  }, [key, localValue, secureMode])

  const setValue = useCallback<Dispatch<SetStateAction<T>>>((update) => {
    if (!secureMode) {
      setLocalValue(update)
      return
    }
    updateValue(key, (previous) =>
      typeof update === 'function'
        ? (update as (previousValue: T) => T)(previous as T)
        : update,
    )
  }, [key, secureMode, updateValue])

  return [value, setValue]
}

export { readLocalValue }
