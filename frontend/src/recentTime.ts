import { computed, ref, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { foreground } from './connection'
import { modifiedDate } from './files/display'

// History rows share a minute clock. A single refresh time can tick at its own second boundaries.
export function useRecentTime(active: () => boolean, secondsSince?: () => number) {
  const { t, locale } = useI18n()
  const now = ref(Date.now())

  watchEffect(onCleanup => {
    if (!active() || !foreground.value) return
    const start = secondsSince?.()
    let timer: number
    function tick() {
      const time = Date.now()
      now.value = time
      const age = start === undefined ? 0 : Math.max(0, time - start)
      let step = 60_000
      if (start !== undefined && age < 60_000) step = age < 10_000 ? 10_000 : 1000
      timer = window.setTimeout(tick, step - (age % step))
    }
    tick()
    onCleanup(() => window.clearTimeout(timer))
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

  function relativeTime(timestamp: number) {
    const seconds = Math.floor((now.value - timestamp) / 1000)
    if (secondsSince && seconds >= 10 && seconds < 60) return t('recent.time.secondsAgo', { seconds })
    const minutes = Math.floor(seconds / 60)
    if (minutes < 1) return t('recent.time.justNow')
    if (minutes < 60) return times.value.relative.format(-minutes, 'minute')
    if (timestamp >= calendar.value.today) return times.value.relative.format(-Math.floor(minutes / 60), 'hour')
    const time = times.value.clock.format(timestamp)
    if (timestamp >= calendar.value.yesterday) return t('recent.time.yesterdayAt', { time })
    if (new Date(timestamp).getFullYear() !== calendar.value.year) return modifiedDate.value.format(timestamp)
    return t('recent.time.dateAtTime', { date: times.value.monthDay.format(timestamp), time })
  }

  return { relativeTime, times }
}
