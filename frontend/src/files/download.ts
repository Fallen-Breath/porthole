import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { checkDownload } from '../api/download'
import { onLoginDismissed, session } from '../auth/session'
import type { Location } from './directory'

export function downloadFile(name: string, source: string | Blob) {
  const link = document.createElement('a')
  link.href = typeof source === 'string' ? source : URL.createObjectURL(source)
  link.download = name
  link.click()
  if (source instanceof Blob) setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}

export function useDownload(location: Location, onDownload?: () => void) {
  const { t } = useI18n()
  const downloading = ref(false)
  const downloadLabel = computed(() => t(downloading.value ? 'files.cancelDownload' : 'files.download'))
  const failure = ref('')

  onLoginDismissed(() => { downloading.value = false })

  watch([downloading, () => session.state], async ([active, state], _, onCleanup) => {
    if (!active) return
    if (state === 'expired') return session.requestLogin()
    if (state !== 'authenticated' && state !== 'disabled') return
    failure.value = ''
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    const { signal } = controller
    try {
      const result = await checkDownload(location, signal)
      if (signal.aborted) return
      if (result === 'unauthenticated') return session.expire()
      downloading.value = false
      if (typeof result === 'string') {
        failure.value = result === 'unavailable' || result === 'invalidPath' ? 'downloadFailed' : result
        return
      }
      downloadFile(location.path.split('/').pop()!, result.url)
      onDownload?.()
    } catch (error) {
      if (!signal.aborted) throw error
    }
  })

  return { downloading, downloadLabel, failure }
}
