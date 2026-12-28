<script setup lang="ts">
import { LoaderCircle, X } from '@lucide/vue'
import { Compartment, EditorState, type ChangeSet } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TextEncoding } from '../../api/file'
import { locate, readSegment, type BinaryFile, type SegmentRef, type TextPosition } from '../../api/segment'
import { session } from '../../auth/session'
import { absolutePath, type Location } from '../../files/directory'
import { useNotices } from '../../notices'
import { associations, temporaryLanguages } from '../../preferences/associations'
import { encodingFor, rememberEncoding } from '../../preferences/encodings'
import UnsupportedView from '../UnsupportedView.vue'
import { focusSource, readingCenter } from '../editor'
import { encodingLabel, wrap, type EncodingControl } from '../reader'
import { useSourceExtensions } from '../sourceExtensions'
import { languageMode } from '../syntax'
import { editorClasses } from '../typography'
import { appendChanges, approachingEdge, atBottom, destinationOffset, gutter, reveal, updateWindow } from './display'
import { messageFor, useReadOperation } from './requests'
import {
  firstPart, lastPart, locationAt, openWindow, originalPosition, resolveStart,
  type Destination, type Direction, type TextWindow,
} from './window'

const props = defineProps<{ location: Location; wide: boolean; initial?: Destination }>()
const { t } = useI18n()
const notices = useNotices()
const host = useTemplateRef('host')
const { location } = props
const path = absolutePath(location)
const current = shallowRef<TextWindow>()
const binary = shallowRef<BinaryFile>()
const changed = ref(false)
const action = useReadOperation(changed)
const adjacent = useReadOperation(changed)
const operation = computed(() => action.state.value ? action : adjacent)
const status = computed(() => action.state.value ?? (adjacent.state.value?.cancelled ? undefined : adjacent.state.value))
const cursor = ref<TextPosition>()
const selected = ref(0)
const percentage = ref(0)
const place = computed(() => {
  if (percentage.value === 0) return t('reader.segment.beginning')
  if (percentage.value === 100) return t('reader.segment.end')
  return t('reader.segment.approximate', { percent: percentage.value })
})
const shebang = ref('')
const mode = computed(() => languageMode(path, shebang.value, associations.value, temporaryLanguages.value))
const control = computed<EncodingControl>(() => {
  const window = current.value
  const file = window && {
    encoding: window.source.encoding, bom: firstPart(window).bom, manual: !!window.source.manualEncoding,
  }
  const warning = window?.parts.some(p => p.hadReplacement) ? t('reader.encoding.damaged')
    : window?.parts.some(p => p.suspect) ? t('reader.encoding.suspect') : undefined
  return {
    name: location.path.split('/').pop()!, file, warning,
    busy: action.state.value?.kind === 'open' && !!action.state.value.controller,
    select: encoding => open(current.value ? here() : props.initial ?? { offset: 0 }, encoding, true),
  }
})
const lineEnding = computed(() => {
  const newline = current.value?.source.newline
  return !newline || newline === 'none' ? '' : newline === 'mixed' ? t('reader.info.mixed') : newline
})

let view: EditorView | undefined
let frame: number | undefined
const numbers = new Compartment()
const extensions = useSourceExtensions(
  () => view, () => current.value!.source, () => current.value ? mode.value.syntax : null,
  () => wrap.value, () => notices.show('syntax', { message: 'reader.error.syntax' }),
)

function updateCursor(state: EditorState) {
  const window = current.value!
  const [line, column, count] = window.source.cursorPosition(state)
  const point = originalPosition(window, line, column)
  cursor.value = point?.column ? { line: point.line, column: point.column } : undefined
  selected.value = count
}

function adopt(window: TextWindow) {
  if (!firstPart(window).ref.start) {
    const line = window.source.doc.line(1).text
    shebang.value = line.startsWith('#!') ? line : ''
  }
  current.value = window
}

function replace(window: TextWindow, target: Destination) {
  const offset = destinationOffset(window, target)
  if (offset === undefined) return 'outOfRange'
  adjacent.clear()
  adopt(window)
  binary.value = undefined
  const state = EditorState.create({
    doc: window.source.doc, selection: { anchor: offset },
    extensions: [
      extensions(numbers.of(gutter(window))),
      EditorView.domEventObservers({ scroll: schedule }),
      EditorView.updateListener.of(update => {
        if (update.docChanged || update.selectionSet) updateCursor(update.state)
        if (update.viewportChanged || update.geometryChanged) schedule()
      }),
    ],
  })
  if (view) view.setState(state)
  else view = new EditorView({ parent: host.value!, state })
  reveal(view, offset, target)
  updateCursor(view.state)
  schedule()
}

function apply(next: TextWindow, changes?: ChangeSet) {
  const previous = current.value!
  adopt(next)
  const effects = previous.start?.line === next.start?.line ? [] : [numbers.reconfigure(gutter(next))]
  if (changes || effects.length) updateWindow(view!, previous, effects, changes)
  updateCursor(view!.state)
  schedule()
}

function here() {
  if (!view || !current.value) return { offset: 0 }
  if (!firstPart(current.value).ref.start &&
    view.scrollDOM.scrollTop <= view.documentPadding.top + view.defaultLineHeight / 2) return { offset: 0 }
  const last = lastPart(current.value)
  if (last.ref.end === last.size && atBottom(view)) return 'end' as const
  return { offset: locationAt(current.value, readingCenter(view)).offset }
}

function open(target: Destination, encoding?: TextEncoding, remember = false, base?: SegmentRef) {
  const kind = !base ? 'open' : target === 'end' ? 'jumpEnd' : 'jump'
  void action.run(kind, async (signal, allowLongScan) => {
    const request = { ...location, encoding, base }
    const result = target !== 'end' && 'line' in target
      ? await locate({ ...request, mode: 'line', ...target }, signal)
      : await readSegment({
        ...request, ...(target === 'end' ? { mode: 'end' } : { mode: 'at', offset: target.offset }), allowLongScan,
      }, signal)
    if (signal.aborted) return
    // Reopening at the old viewport can overshoot a truncated file.
    if (result === 'outOfRange' && !base && current.value && target !== 'end' && 'offset' in target) {
      open('end', encoding, remember)
      return
    }
    if (typeof result === 'string') return result
    if ('error' in result) {
      adjacent.clear()
      view?.destroy()
      view = undefined
      current.value = undefined
      binary.value = result
    } else {
      const part = 'ref' in result ? result : result.segment!
      const start = 'ref' in result ? undefined : result.start
      const previous = base ? current.value : undefined
      const window = openWindow(part, !!(previous ? previous.source.manualEncoding : encoding), start, previous?.total)
      if (!base) shebang.value = ''
      const error = replace(window, target)
      if (error) return error
    }
    changed.value = false
    if (remember) rememberEncoding(location, encoding)
  })
}

function navigate(target: Destination) {
  const window = current.value!
  const offset = destinationOffset(window, target)
  if (offset !== undefined) {
    action.clear()
    reveal(view!, offset, target)
    return
  }
  open(target, undefined, false, locationAt(window, readingCenter(view!)).part.ref)
}

function jump(line: number, column: number) {
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) || line < 1 || column < 1) return false
  if (current.value?.total && line > current.value.total) return false
  navigate({ line, column })
  return true
}

function percent(value: number) {
  const size = firstPart(current.value!).size
  navigate(value === 100 ? 'end' : { offset: Math.floor(size * value / 100) })
}

function resolve(count = false) {
  const window = current.value!
  const part = firstPart(window)
  // At EOF the start of this window also determines the total.
  const mode = count && lastPart(window).ref.end !== part.size ? 'count' : 'start'
  void action.run(mode === 'count' ? 'count' : 'resolve', async signal => {
    const result = await locate({ ...location, mode, base: part.ref }, signal)
    if (signal.aborted) return
    if (typeof result === 'string') return result
    if ('error' in result) return 'unavailable'
    const currentWindow = current.value!
    if (result.start) apply(resolveStart(currentWindow, window, result.start))
    else apply({ ...currentWindow, total: result.lines })
  })
}

function extend(direction: Direction) {
  const base = (direction === 'before' ? firstPart : lastPart)(current.value!).ref
  void adjacent.run(direction, async (signal, allowLongScan) => {
    const part = await readSegment({ ...location, mode: direction, base, allowLongScan }, signal)
    if (signal.aborted) return
    if (typeof part === 'string') return part
    if ('error' in part) return 'unavailable'
    const { next, changes } = appendChanges(view!, current.value!, direction, part)
    apply(next, changes)
  })
}

function schedule() {
  if (frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    const window = current.value
    if (!view || !window) return
    const target = here()
    const offset = target === 'end' ? 0 : target.offset
    const size = firstPart(window).size
    percentage.value = target === 'end' ? 100 : offset ? Math.max(1, Math.min(99, Math.round(offset * 100 / size))) : 0
    const direction = approachingEdge(view, window)
    const edge = adjacent.state.value
    if (!direction && edge?.cancelled) adjacent.clear()
    if (direction && direction !== edge?.kind && session.state !== 'expired' && !changed.value) extend(direction)
  })
}

function cancel() {
  if (action.state.value && (current.value || binary.value)) action.clear()
  else operation.value.cancel()
}

function retry() {
  if (status.value?.error === 'changed') open(here(), current.value?.source.manualEncoding)
  else operation.value.retry()
}

onMounted(() => open(props.initial ?? { offset: 0 }, encodingFor(location)))
onBeforeUnmount(() => {
  if (frame !== undefined) cancelAnimationFrame(frame)
  view?.destroy()
})

defineExpose({
  path: location.path, mode, control, cursor, selected, lineEnding, jump, focus: () => view && focusSource(view),
  encoding: computed(() => control.value.file ? encodingLabel(control.value.file) : ''),
  lineCount: computed(() => current.value?.total),
  metadata: computed(() => binary.value ?? (current.value && firstPart(current.value))),
  segment: computed(() => {
    const window = current.value
    if (!window) return
    return {
      first: firstPart(window).ref.start, end: lastPart(window).ref.end, size: firstPart(window).size,
      place: place.value, percentage: percentage.value, percent, resolve,
    }
  }),
})
</script>

<template>
  <div class="segment-view">
    <UnsupportedView v-if="binary" :location :file="binary" :wide :encoding="control" />
    <div v-show="!binary" ref="host" class="source-editor code-editor" :class="editorClasses" />
    <span v-if="control.warning" class="sr-only" role="status">{{ control.warning }} {{ t('reader.encoding.reopen') }}</span>
    <div v-if="status?.error === 'scanLimitExceeded'" class="scan-notice notice-card" role="status"
         :class="{ empty: !current && !binary }">
      <div class="message">
        <strong>{{ t(messageFor(status.error, status.kind)) }}</strong>
        {{ t('reader.segment.scan.reason') }}
      </div>
      <button class="retry" @click="retry">
        {{ t(status.kind === 'jump' || status.kind === 'jumpEnd' ? 'reader.segment.continueJump' : 'reader.segment.continue') }}
      </button>
      <button class="notice-close" :aria-label="t('common.cancel')" :title="t('common.cancel')" @click="cancel">
        <X :size="18" />
      </button>
    </div>
    <div v-else-if="status" class="segment-status" role="status" :class="{ pending: status.controller, empty: !current && !binary }">
      <template v-if="status.controller">
        <LoaderCircle class="animate-spin" :size="16" />
        {{ t('reader.segment.' + status.kind) }}
        <button @click="cancel">{{ t('common.cancel') }}</button>
      </template>
      <template v-else>
        <span>{{ status.cancelled ? t('reader.segment.stopped') : t(messageFor(status.error!, status.kind)) }}</span>
        <button v-if="status.error !== 'outOfRange' || !current" @click="retry">
          {{ t(status.error === 'changed' ? 'common.refresh'
            : status.error === 'unauthenticated' && session.state === 'expired' ? 'auth.signInAgain' : 'common.retry') }}
        </button>
        <button v-if="current || binary" :aria-label="t('common.close')" @click="cancel"><X :size="16" /></button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.segment-view { position: relative; display: flex; flex: 1; min-width: 0; min-height: 0; }
.scan-notice {
  position: absolute;
  inset-inline: 12px;
  bottom: 12px;
  margin: auto;
  width: min(440px, 100% - 24px);
  max-height: calc(100% - 24px);
  overflow-y: auto;
  padding-block: 10px;
}
.scan-notice .message {
  min-width: 0;
  padding-right: 8px;
  color: var(--muted);
  line-height: 1.55;
  overflow-wrap: anywhere;
}
.scan-notice strong { display: block; color: var(--ink); font-weight: 650; margin-bottom: 3px; }
.segment-status {
  position: absolute;
  inset-inline: 8px;
  bottom: 10px;
  margin: auto;
  width: fit-content;
  max-width: calc(100% - 16px);
  padding: 4px 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  background: var(--notice-bg);
  color: var(--ink);
  border: 1px solid var(--border);
  box-shadow: var(--shadow);
  border-radius: 10px;
}
.empty { top: 0; bottom: 0; height: fit-content; }
.pending:not(.empty) { animation: appear .15s step-end; }
@keyframes appear { from { visibility: hidden; } }
.segment-status button { color: var(--accent); font-weight: 550; min-height: var(--control-size); flex: none; }
</style>
