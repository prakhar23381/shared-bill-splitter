import { z } from 'zod'
import { type Home, homeSchema } from './schemas'

// There is no "list homes" endpoint, so the browser remembers homes it created or opened.
// localStorage can be full, disabled, or hold junk from an older version: every access is
// guarded and validated, and failure just means an empty list.

const STORAGE_KEY = 'bill-splitter:recent-homes'
const MAX_RECENT = 8
const recentSchema = z.array(homeSchema)

export function readRecentHomes(): Home[] {
  try {
    const parsed = recentSchema.safeParse(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]'))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}

export function rememberHome(home: Home): void {
  try {
    const others = readRecentHomes().filter((recent) => recent.id !== home.id)
    const next = [{ id: home.id, name: home.name }, ...others].slice(0, MAX_RECENT)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Not being able to remember a home is not worth showing an error for.
  }
}
