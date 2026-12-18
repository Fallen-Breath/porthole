import { computed, ref, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { modifiedDate } from './files/display'

// Share one clock across all rows in a visible history list.
export function useRecentTime(active: () => boolean) {
  const { t, locale } = useI18n()
  const now = ref(Date.now())

  watchEffect(onCleanup => {
    if (!active()) return
    const tick = () => { now.value = Date.now() }
    let timer: number | undefined
    function sync() {
      clearInterval(timer)
      if (document.hidden) return
      tick()
      timer = window.setInterval(tick, 60_000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    onCleanup(() => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    })
  })

  const times = computed(() => ({
    relative: new Intl.RelativeTimeFormat(locale.value),
    clock: new Intl.DateTimeFormat(locale.value, { timeStyle: 'short' }),
    monthDay: new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' }),
    full: new Intl.DateTimeFormat(locale.value, { dateStyle: 'medium', timeStyle: 'medium' }),
  }))

  const calendar = computed(() => {
    const date = new Date(now.value)
    const year = date.getFullYear()
    const month = date.getMonth()
    const day = date.getDate()
    return {
      year,
      today: new Date(year, month, day).getTime(),
      yesterday: new Date(year, month, day - 1).getTime(),
    }
  })

  function openedTime(openedAt: number) {
    const minutes = Math.floor((now.value - openedAt) / 60_000)
    if (minutes < 1) return t('recent.time.justNow')
    if (minutes < 60) return times.value.relative.format(-minutes, 'minute')
    if (openedAt >= calendar.value.today) return times.value.relative.format(-Math.floor(minutes / 60), 'hour')
    const time = times.value.clock.format(openedAt)
    if (openedAt >= calendar.value.yesterday) return t('recent.time.yesterdayAt', { time })
    if (new Date(openedAt).getFullYear() !== calendar.value.year) return modifiedDate.value.format(openedAt)
    return t('recent.time.dateAtTime', { date: times.value.monthDay.format(openedAt), time })
  }

  return { openedTime, times }
}
