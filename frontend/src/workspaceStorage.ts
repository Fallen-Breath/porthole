import { onScopeDispose } from 'vue'

import type { BrowserSnapshot } from './files/browser'
import type { ListSnapshot } from './git/changeRows'
import type { NavigationSnapshot, Sidebar } from './router/navigation'
import type { SearchSnapshot } from './search/search'
import type { Direction } from './tabs/layout'
import type { SavedTab } from './tabs/tabs'

const key = 'porthole.workspace'
const schemaVersion = 2

export interface WorkspaceSnapshot {
  root: string
  browser: BrowserSnapshot
  sidebar: Sidebar
  search?: SearchSnapshot
  repository?: { path: string; root: string; list?: ListSnapshot }
  navigation: NavigationSnapshot
  tabs: SavedTab[][]
  hadPausedTabs?: boolean
  active: number
  reading: boolean
  direction?: Direction
  solo: boolean
  ratio?: number
  sidebarWidth?: number
  collapsed: boolean
}

export function clearWorkspace() {
  try {
    sessionStorage.removeItem(key)
  } catch {
    // Storage may be disabled.
  }
}

export function readWorkspace(): WorkspaceSnapshot | undefined {
  try {
    const data = sessionStorage.getItem(key)
    if (!data) return
    const saved = JSON.parse(data)
    if (saved?.schemaVersion === schemaVersion && saved.navigation && saved.browser &&
        saved.tabs?.length === 2 && saved.tabs.every(Array.isArray) && (saved.active === 0 || saved.active === 1)) {
      return saved
    }
  } catch {
    // Continue from the URL and browser visit.
  }
}

export function saveOnHide(snapshot: () => WorkspaceSnapshot) {
  function save() {
    const data = snapshot()
    try {
      sessionStorage.setItem(key, JSON.stringify({ schemaVersion, ...data }))
    } catch {
      clearWorkspace()
    }
  }

  function onVisibility() {
    if (document.hidden) save()
  }

  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', save)
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', save)
  })
}
