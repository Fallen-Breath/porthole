import {
  DialogContent as RekaDialogContent, DropdownMenuContent as RekaDropdownMenuContent,
  PopoverContent as RekaPopoverContent, injectDialogRootContext, injectDropdownMenuRootContext, injectPopoverRootContext,
} from 'reka-ui'
import { defineComponent, h, nextTick, watch, type Ref } from 'vue'

import { onHistoryRestore } from './router/navigation'

// Only the workspace provides this hook. The sign-in prompt belongs to the session.
function closeOnRestore({ open, onOpenChange }: { open: Readonly<Ref<boolean>>; onOpenChange: (open: boolean) => void }) {
  onHistoryRestore(() => {
    if (open.value) onOpenChange(false)
  })
}

export const PopoverContent = defineComponent<InstanceType<typeof RekaPopoverContent>['$props']>((_, { slots }) => {
  closeOnRestore(injectPopoverRootContext())
  return () => h(RekaPopoverContent, null, slots)
})

export const DropdownMenuContent = defineComponent<InstanceType<typeof RekaDropdownMenuContent>['$props']>((_, { slots }) => {
  closeOnRestore(injectDropdownMenuRootContext())
  return () => h(RekaDropdownMenuContent, null, slots)
})

// The browser may group several watchers and close them together. Share one so a
// sign-in prompt over the directory picker gets the first request on its own.
type CloseWatcher = EventTarget & { destroy(): void }
const { CloseWatcher, navigation } = window as Window & { CloseWatcher?: new () => CloseWatcher }
const dialogs = new Set<() => void>()
let watcher: CloseWatcher | undefined

function closeTopDialog() {
  Array.from(dialogs).at(-1)?.()
}

// Some WebView hosts send Back straight to history even when CloseWatcher exists.
function onNavigate(event: NavigateEvent) {
  if (event.navigationType !== 'traverse' || !event.cancelable || event.defaultPrevented) return
  const { index, sameDocument } = event.destination
  if (!sameDocument || index < 0 || navigation.currentEntry?.index !== index + 1) return
  event.preventDefault()
  if (event.defaultPrevented) closeTopDialog()
}

function syncWatcher() {
  if (!dialogs.size) {
    watcher?.destroy()
    watcher = undefined
  } else if (CloseWatcher && !watcher) {
    watcher = new CloseWatcher()
    watcher.addEventListener('close', () => {
      watcher = undefined
      closeTopDialog()
      // A close request consumes the watcher even if the dialog stays open.
      nextTick(syncWatcher)
    })
  }
}

type DialogProps = InstanceType<typeof RekaDialogContent>['$props'] & { onBack?: () => void }

export const DialogContent = defineComponent<DialogProps>((props, { slots }) => {
  const root = injectDialogRootContext()
  closeOnRestore(root)
  // Back and Escape can return to a parent view. Explicit dismissal still closes the dialog.
  const close = () => props.onBack ? props.onBack() : root.onOpenChange(false)
  if (CloseWatcher || navigation) watch(root.open, (open, _, onCleanup) => {
    if (!open) return
    dialogs.add(close)
    if (dialogs.size === 1) navigation?.addEventListener('navigate', onNavigate)
    syncWatcher()
    onCleanup(() => {
      dialogs.delete(close)
      if (!dialogs.size) navigation?.removeEventListener('navigate', onNavigate)
      syncWatcher()
    })
  }, { immediate: true })

  function onEscapeKeyDown(event: KeyboardEvent) {
    if (event.defaultPrevented) return
    // Reka picked the top layer. Don't also send this Escape to the browser watcher.
    event.preventDefault()
    close()
  }

  return () => h(RekaDialogContent, { onEscapeKeyDown }, slots)
}, { props: ['onBack'] })
