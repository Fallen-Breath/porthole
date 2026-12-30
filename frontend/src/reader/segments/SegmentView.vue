<script setup lang="ts">
import { LoaderCircle, X } from '@lucide/vue'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TextEncoding } from '../../api/file'
import {
  locate, readHead, readSegment, type BinaryFile, type FileSegment, type TextPosition,
} from '../../api/segment'
import { session } from '../../auth/session'
import { absolutePath, type Location } from '../../files/directory'
import { useNotices } from '../../notices'
import { associations, temporaryLanguages } from '../../preferences/associations'
import { encodingFor, rememberEncoding } from '../../preferences/encodings'
import UnsupportedView from '../UnsupportedView.vue'
import { focusSource } from '../editor'
import { encodingLabel, wrap, type EncodingControl } from '../reader'
import { useSourceExtensions } from '../sourceExtensions'
import { languageMode } from '../syntax'
import { editorClasses } from '../typography'
import LineActions from './LineActions.vue'
import {
  appendChanges, createLineEdges, destinationOffset, dragFromStart, gutter, truncatedStart, updateWindow, type WindowEdit,
} from './display'
import { messageFor, readDirection, useReadOperation, type AdjacentRead } from './requests'
import {
  approachingEdge, layoutViewport, measureViewport, readingTarget, reveal, segmentCenter, wrapPosition,
} from './viewport'
import {
  firstPart, includesLastLine, isPartialLine, lastPart, loadedRange, locationAt, openWindow, originalPosition, resolveStart,
  type Destination, type TextWindow,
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
const layout = new Compartment()
const edges = createLineEdges()
const atLeft = ref(true)
const lastLine = computed(() => !!current.value && includesLastLine(current.value))
const pendingLineAction = computed(() => {
  const op = action.state.value
  return op?.controller && (op.kind === 'readingLeft' || op.kind === 'lineStart' || op.kind === 'nextLine')
})
const extensions = useSourceExtensions(
  () => view, () => current.value!.source, () => current.value ? mode.value.syntax : null,
  () => notices.show('syntax', { message: 'reader.error.syntax' }),
)

function lineLayout(window: TextWindow) {
  return [
    wrap.value ? EditorView.lineWrapping : edges.controls(window),
    firstPart(window).startsMidLine ? truncatedStart : [],
  ]
}

watch(wrap, () => {
  if (!view || !current.value) return
  const anchor = wrapPosition(view, current.value)
  view.dispatch({ effects: layout.reconfigure(lineLayout(current.value)) })
  view.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: 'center', x: 'center' }) })
  schedule()
})

function updateCursor(state: EditorState) {
  const window = current.value!
  const [line, column, count] = window.source.cursorPosition(state)
  const point = originalPosition(window, line, column)
  cursor.value = point?.column ? { line: point.line, column: point.column } : undefined
  selected.value = count
}

function warnPartialLine() {
  const { selection, doc } = view!.state
  if (!selection.main.empty) return
  if (isPartialLine(current.value!, doc.lineAt(selection.main.head))) {
    notices.show('partialLine', { message: 'reader.segment.partialLine' })
  }
}

function warnPartialSelection(state: EditorState) {
  const { from, to } = state.selection.main
  if (from || !to || to !== state.doc.length) return
  if (loadedRange(current.value!).partial) {
    notices.show('partialSelection', { message: 'reader.segment.partialSelection' })
  }
}

function adopt(window: TextWindow) {
  if (window.source.limitedTabs && !current.value?.source.limitedTabs) {
    notices.show('tabs', { message: 'reader.narrowTabs' })
  }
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
      layout.of(lineLayout(window)),
      EditorView.mouseSelectionStyle.of((editor, event) =>
        firstPart(current.value!).ref.start ? dragFromStart(editor, event) : null),
      EditorView.domEventObservers({ scroll: schedule, copy: warnPartialLine }),
      EditorView.updateListener.of(update => {
        if (update.docChanged || update.selectionSet) updateCursor(update.state)
        if (update.selectionSet && !update.docChanged) warnPartialSelection(update.state)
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

function apply(next: TextWindow, edit?: WindowEdit) {
  const previous = current.value!
  adopt(next)
  const effects = previous.start?.line === next.start?.line ? [] : [numbers.reconfigure(gutter(next))]
  if (edit && (!wrap.value || firstPart(previous).startsMidLine !== firstPart(next).startsMidLine)) {
    effects.push(layout.reconfigure(lineLayout(next)))
  }
  if (edit || effects.length) updateWindow(view!, previous, effects, edit)
  updateCursor(view!.state)
  schedule()
}

function here() {
  return view && current.value ? readingTarget(measureViewport(view), current.value) : { offset: 0 }
}

function open(target: Destination, choice?: TextEncoding, remember = false, anchor?: FileSegment) {
  const base = anchor?.ref
  const kind = !base ? 'open' : target === 'end' ? 'jumpEnd' : 'jump'
  const offset = target !== 'end' && 'offset' in target ? target.offset : undefined
  const reopen = !base && !!current.value && offset !== undefined
  let encoding = choice ?? anchor?.encoding

  function display(part: FileSegment, start?: TextPosition) {
    const previous = base ? current.value : undefined
    const window = openWindow(part, !!(previous ? previous.source.manualEncoding : choice), start, previous?.total)
    // A truncated file can fit entirely in the sample, including its new end.
    const error = replace(window, reopen && offset > part.size ? 'end' : target)
    if (error) return error
    if (!base && part.ref.start) shebang.value = ''
    changed.value = false
    if (remember) rememberEncoding(location, choice)
  }

  void action.run(kind, async (signal, allowLongScan) => {
    if (!encoding) {
      const head = await readHead(location, signal)
      if (signal.aborted) return
      if (typeof head === 'string') return head
      if ('error' in head) {
        adjacent.clear()
        view?.destroy()
        view = undefined
        current.value = undefined
        binary.value = head
        changed.value = false
        if (remember) rememberEncoding(location, choice)
        return
      }
      const { first } = head
      if (first) {
        if (first.ref.end === first.size || (offset !== undefined && offset < first.ref.end)) return display(first)
        // A line link near the top can already be resolved in the sample.
        if (target !== 'end' && 'line' in target) {
          const error = display(first)
          if (!error) return
        }
      }
      // Keep only the guess for a remote target, including a long-scan retry.
      // Nothing from the sample is being appended to the new window.
      encoding = head.encoding
    }
    const request = { ...location, encoding, base }
    const result = target !== 'end' && 'line' in target
      ? await locate({ ...request, mode: 'line', ...target }, signal)
      : await readSegment({
        ...request, ...(target === 'end' ? { mode: 'end' } : { mode: 'at', offset: target.offset }), allowLongScan,
      }, signal)
    if (signal.aborted) return
    // Reopening at the old viewport can overshoot a truncated file.
    if (result === 'outOfRange' && reopen) {
      open('end', choice, remember)
      return
    }
    if (typeof result === 'string') return result
    return 'ref' in result ? display(result) : display(result.segment!, result.start)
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
  const center = segmentCenter(measureViewport(view!))
  open(target, undefined, false, locationAt(window, center).part)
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
    const result = await locate({ ...location, mode, encoding: part.encoding, base: part.ref }, signal)
    if (signal.aborted) return
    if (typeof result === 'string') return result
    const currentWindow = current.value!
    if (result.start) apply(resolveStart(currentWindow, window, result.start))
    else apply({ ...currentWindow, total: result.lines })
  })
}

function jumpFromEdge(mode: 'lineStart' | 'nextLine') {
  focusSource(view!)
  const window = current.value!
  const next = mode === 'nextLine'
  const { ref: base, encoding } = (next ? lastPart : firstPart)(window)
  void action.run(mode, async signal => {
    const result = await locate({ ...location, mode, encoding, base }, signal)
    if (signal.aborted) return
    if (typeof result === 'string') return result
    if (result.lastLine) {
      current.value = { ...current.value!, noBreakAfter: base.end }
      return
    }
    const part = result.segment!
    // At EOF the returned line break belongs to the preceding line.
    const line = window.start && window.start.line + (next ? window.source.doc.lines : 0)
    const start = line ? (result.atEnd ? { line: line - 1 } : { line, column: 1 }) : undefined
    const opened = openWindow(part, !!window.source.manualEncoding, start, window.total, result.previous)
    return replace(opened, result.atEnd ? 'end' : { offset: part.ref.start })
  })
}

function extend(kind: AdjacentRead) {
  const request = kind === 'readingLeft' ? action : adjacent
  if (kind === 'readingLeft') {
    focusSource(view!)
    adjacent.clear()
  }
  const mode = readDirection(kind)
  const { ref: base, encoding } = (mode === 'before' ? firstPart : lastPart)(current.value!)
  void request.run(kind, async (signal, allowLongScan) => {
    const part = await readSegment({ ...location, mode, encoding, base, allowLongScan }, signal)
    if (signal.aborted) return
    if (typeof part === 'string') return part
    const { next, edit } = appendChanges(view!, current.value!, kind, part)
    apply(next, edit)
  })
}

function schedule() {
  if (frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    const window = current.value
    if (!view || !window) return
    const edgeHost = edges.widgets.some(row => row.host.value) ? host.value! : undefined
    const viewport = layoutViewport(view, edgeHost)
    if (edgeHost) atLeft.value = view.scrollDOM.scrollLeft < 1
    const target = readingTarget(viewport, window)
    const offset = target === 'end' ? 0 : target.offset
    const size = firstPart(window).size
    percentage.value = target === 'end' ? 100 : offset ? Math.max(1, Math.min(99, Math.round(offset * 100 / size))) : 0
    // A retry still needs the same first segment, even while showing an error.
    if (action.state.value?.kind === 'readingLeft') return
    const direction = approachingEdge(viewport, window)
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
      ...loadedRange(window), place: place.value, percentage: percentage.value, percent, resolve,
    }
  }),
})
</script>

<template>
  <div class="segment-view">
    <UnsupportedView v-if="binary" :location :file="binary" :wide :encoding="control" />
    <div v-show="!binary" ref="host" class="source-editor code-editor" :class="editorClasses" />
    <template v-for="row in edges.widgets" :key="row.side">
      <Teleport v-if="row.host.value" :to="row.host.value">
        <LineActions :side="row.side" :at-left :last-line :line="current?.start?.line"
                     :class="{ invisible: pendingLineAction }"
                     @jump="jumpFromEdge" @read-left="extend('readingLeft')" />
      </Teleport>
    </template>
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
        <button class="density-aware" @click="cancel">{{ t('common.cancel') }}</button>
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
/* A leading inline box can wrap onto its own row before a long token. */
.segment-view :deep(.truncated-start)::before {
  content: '';
  float: inline-start;
  width: 1.43em;
  height: 1lh;
  margin-inline-end: 1ch;
  background: var(--muted);
  mask: url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 14'><path d='M5.5 3 1.5 7l4 4' fill='none' stroke='black' stroke-width='1.55' stroke-linecap='round' stroke-linejoin='round'/><circle cx='9' cy='7' r='1.25'/><circle cx='13.5' cy='7' r='1.25'/><circle cx='18' cy='7' r='1.25'/></svg>") center / contain no-repeat;
  pointer-events: none;
  user-select: none;
}
/* Extend the controls across CodeMirror's sticky gutter, as in the Diff reader. */
.segment-view :deep(.line-edge) {
  position: relative;
  margin-left: calc(-1 * var(--edge-inset, 0px));
  z-index: 201;
  user-select: none;
  -webkit-user-select: none;
}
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
.pending:not(.empty) {
  bottom: 8px;
  padding-block: 0;
  animation: appear .15s step-end;
}
@keyframes appear { from { visibility: hidden; } }
.segment-status button { color: var(--accent); font-weight: 550; min-height: var(--control-size); flex: none; }
</style>
