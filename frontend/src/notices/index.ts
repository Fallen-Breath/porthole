import { useToastManager } from 'reka-ui'

export interface Notice {
  key: string
  message: string
  name?: string
  path?: string
  label?: () => string
  retry?: () => void | Promise<void>
  retryLabel?: string
  resolved?: () => boolean
}

export function useNotices() {
  const manager = useToastManager<Notice>()

  function find(key: string) {
    return manager.toasts.value.find(item => item.open && item.data?.key === key)
  }

  function close(key: string) {
    const toast = find(key)
    if (toast) manager.close(toast.id)
  }

  function show(key: string, notice: Omit<Notice, 'key'>) {
    // A new occurrence needs its own stack position and timer, even within one render.
    close(key)
    manager.add({
      data: { key, ...notice },
      type: notice.retry ? 'foreground' : 'background',
      duration: notice.retry ? Infinity : 4000,
    })

    // A provider limit only hides older toasts. Once evicted they must not reappear.
    for (const toast of manager.toasts.value.filter(item => item.open).slice(4)) manager.close(toast.id)
  }

  return { show, close, has: (key: string) => !!find(key) }
}
