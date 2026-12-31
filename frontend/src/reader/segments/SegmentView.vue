<script setup lang="ts">
import { LoaderCircle, X } from '@lucide/vue'
import { foldState } from '@codemirror/language'
import { Compartment, EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { locate, readSegment, type TextPosition } from '../../api/segment'
import { session } from '../../auth/session'
import { absolutePath, type Location } from '../../files/directory'
import { useNotices } from '../../notices'
import { associations, temporaryLanguages } from '../../preferences/associations'
import { focusSource, readingY, restorePosition, snapshotScroll, type ViewPosition } from '../editor'
import { encodingLabel, wrap, type ReadingTarget, type Source } from '../reader'
import { useSourceExtensions } from '../sourceExtensions'
import { languageMode } from '../syntax'
import { editorClasses, editorFont } from '../typography'
import LineActions from './LineActions.vue'
import ScanNotice from './ScanNotice.vue'
import {
  appendChanges, createLineEdges, dragFromStart, gutter, truncatedStart, updateWindow, type WindowEdit,
} from './display'
import { readAt, shebang, viewportTarget } from './open'
import { restoreViewport, scrollToAnchor, segmentPosition, selectPosition, snapshotWindow } from './position'
import { messageFor, readDirection, useReadOperation, type AdjacentRead } from './requests'
import {
  approachingEdge, layoutViewport, measureViewport, readingTarget, reveal, wrapPosition,
} from './viewport'
import {
  canJoin, destinationOffset, firstPart, includesLastLine, isPartialLine, lastPart, loadedRange, openWindow,
  originalPosition, resolvePosition, type Destination, type SegmentAppend, type SegmentedFile, type TextWindow,
} from './window'

const props = defineProps<{
  tabId: symbol
  location: Location
  source: Source
  file: SegmentedFile
  target?: ReadingTarget
  hideStatus: boolean
}>()
const emit = defineEmits<{ jump: [before: ViewPosition, after: ViewPosition]; refresh: [] }>()
const { t } = useI18n()
const notices = useNotices()
const host = useTemplateRef('host')
const { location } = props
const path = absolutePath(location)
const current = computed(() => props.file.window)
const action = useReadOperation()
const adjacent = useReadOperation()
// Replacing CodeMirror's state ends an active drag. Let the subscription
// wait just as it does when the user is opening or refreshing this tab.
const holding = ref(false)
const interacting = computed(() => holding.value || !!action.state.value?.controller)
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
const mode = computed(() => languageMode(path, props.file.shebang, associations.value, temporaryLanguages.value))
const lineEnding = computed(() => {
  const newline = current.value.source.newline
  return newline === 'none' ? '' : newline === 'mixed' ? t('reader.info.mixed') : newline
})

let view: EditorView | undefined
let frame: number | undefined
const numbers = new Compartment()
const layout = new Compartment()
const edges = createLineEdges()
const atLeft = ref(true)
const lastLine = computed(() => includesLastLine(current.value))
const pendingLineAction = computed(() => {
  const op = action.state.value
  return op?.controller && (op.kind === 'readingLeft' || op.kind === 'lineStart' || op.kind === 'nextLine')
})
const extensions = useSourceExtensions(
  () => view, () => current.value.source, () => mode.value.syntax,
  () => notices.show('syntax', { message: 'reader.error.syntax' }),
)

function lineLayout(window: TextWindow) {
  return [
    wrap.value ? EditorView.lineWrapping : edges.controls(window),
    firstPart(window).startsMidLine ? truncatedStart : [],
  ]
}

watch(wrap, () => {
  if (!view) return
  const anchor = wrapPosition(view, current.value)
  view.dispatch({ effects: layout.reconfigure(lineLayout(current.value)) })
  view.dispatch({ effects: EditorView.scrollIntoView(anchor, { y: 'center', x: 'center' }) })
  schedule()
})

function updateCursor(state: EditorState) {
  const window = current.value
  const [line, column, count] = window.source.cursorPosition(state)
  const point = originalPosition(window, line, column)
  cursor.value = point?.column ? { line: point.line, column: point.column } : undefined
  selected.value = count
}

function warnPartialLine() {
  const { selection, doc } = view!.state
  if (!selection.main.empty) return
  if (isPartialLine(current.value, doc.lineAt(selection.main.head))) {
    notices.show('partialLine', { message: 'reader.segment.partialLine' })
  }
}

function warnPartialSelection(state: EditorState) {
  const { from, to } = state.selection.main
  if (from || !to || to !== state.doc.length) return
  if (loadedRange(current.value).partial) {
    notices.show('partialSelection', { message: 'reader.segment.partialSelection' })
  }
}

function adopt(window: TextWindow) {
  if (window.source.limitedTabs && (!view || !current.value.source.limitedTabs)) {
    notices.show('tabs', { message: 'reader.narrowTabs' })
  }
  if (!firstPart(window).start) props.file.shebang = shebang(firstPart(window).text)
  props.file.window = window
}

function install(window: TextWindow, saved?: Source['position']) {
  adjacent.clear()
  const previous = saved && 'viewport' in saved ? saved : undefined
  const near = previous && destinationOffset(window, viewportTarget(previous.viewport))
  const snapshot = previous && previous.manualEncoding === window.source.manualEncoding && near !== undefined
    ? restorePosition(previous, window.source, near) : undefined
  const y = view && previous && snapshot && !snapshot.scroll ? readingY(view, previous.center) : undefined
  adopt(window)
  const state = EditorState.create({
    doc: window.source.doc, selection: snapshot?.selection,
    extensions: [
      snapshot ? foldState.init(() => snapshot.folds) : [],
      extensions(numbers.of(gutter(window))),
      layout.of(lineLayout(window)),
      EditorView.mouseSelectionStyle.of((editor, event) =>
        firstPart(current.value).start ? dragFromStart(editor, event) : null),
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
  if (snapshot?.scroll) {
    view.dispatch({ effects: snapshotScroll(snapshot, wrap.value ? host.value!.clientWidth : 0, editorFont.value) })
  } else if (snapshot) {
    scrollToAnchor(view, snapshot.center, snapshot.scrollLeft, y)
  } else if (saved) {
    restoreViewport(view, window, 'viewport' in saved ? saved.viewport : saved)
  }
  updateCursor(view.state)
  schedule()
}

function position() {
  return segmentPosition(view!, current.value)
}

function snapshot() {
  return snapshotWindow(view!, current.value)
}

function landed(before: ViewPosition) {
  emit('jump', before, position())
}

function apply(next: TextWindow, edit?: WindowEdit) {
  const previous = current.value
  adopt(next)
  const effects = previous.start?.line === next.start?.line ? [] : [numbers.reconfigure(gutter(next))]
  if (edit && (!wrap.value || firstPart(previous).startsMidLine !== firstPart(next).startsMidLine)) {
    effects.push(layout.reconfigure(lineLayout(next)))
  }
  if (edit || effects.length) updateWindow(view!, previous, effects, edit)
  updateCursor(view!.state)
  schedule()
}

function navigate(target: Destination, visit?: ReadingTarget) {
  const window = current.value
  const before = position()
  // The cached EOF may now be the start of an appended line.
  const offset = target === 'end' ? undefined : destinationOffset(window, target)
  function arrive(at: number) {
    const saved = visit?.position
    if (saved && 'left' in saved) restoreViewport(view!, current.value, saved, at)
    else reveal(view!, at, target)
    if (visit) visit.arrived(position())
    else landed(before)
  }
  if (offset !== undefined && (visit || offset < window.source.doc.length)) {
    action.clear()
    return arrive(offset)
  }
  const { encoding, manual } = window.info
  void action.run(target === 'end' ? 'jumpEnd' : 'jump', async (signal, allowLongScan) => {
    const result = target === 'end'
      ? await readSegment({ ...location, encoding, mode: 'end', allowLongScan }, signal)
      : 'line' in target
        ? await locate({ ...location, encoding, mode: 'line', ...target }, signal)
        : await readAt(location, encoding, target.offset, signal, allowLongScan)
    if (signal.aborted || (visit && props.target !== visit)) return
    if (typeof result === 'string') return result
    const next = 'end' in result ? openWindow(result, manual, { from: window })
      : openWindow(result.segment!, manual, { from: window, start: result.start })
    const beyondEnd = target !== 'end' && 'offset' in target && target.offset >= next.info.size
    const at = destinationOffset(next, beyondEnd ? 'end' : target)
    if (at === undefined && !visit) {
      notices.show('position', { message: 'reader.jump.outOfRange' })
      return
    }
    install(next)
    arrive(at ?? next.source.doc.length)
  })
}

function showTarget(visit?: ReadingTarget) {
  if (!visit) return
  const saved = visit.position
  if (saved && 'left' in saved) {
    // History is an explicit return to a visit. Use the original line
    // and column when known, even if its window has been released.
    const target = 'center' in saved && saved.center ? saved.center : viewportTarget(saved)
    return navigate(target, visit)
  } else if (saved && !selectPosition(view!, current.value, saved)) {
    return visit.arrived()
  }
  visit.arrived(position())
}

function jump(line: number, column: number) {
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) || line < 1 || column < 1) return false
  navigate({ line, column })
  return true
}

function percent(value: number) {
  const size = current.value.info.size
  navigate(value === 100 ? 'end' : { offset: Math.floor(size * value / 100) })
}

function resolve(count = false) {
  const window = current.value
  const { encoding } = window.info
  void action.run(count ? 'count' : 'resolve', async signal => {
    const result = await locate(count ? { ...location, mode: 'count', encoding }
      : { ...location, mode: 'start', encoding, offset: firstPart(window).start }, signal)
    if (signal.aborted) return
    if (typeof result === 'string') return result
    if (lastPart(current.value).end > result.file!.size) return 'outOfRange'
    apply(resolvePosition(current.value, window, result))
  })
}

function jumpFromEdge(mode: 'lineStart' | 'nextLine') {
  focusSource(view!)
  const window = current.value
  const before = position()
  const next = mode === 'nextLine'
  const { encoding, manual } = window.info
  const offset = next ? lastPart(window).end : firstPart(window).start
  void action.run(mode, async signal => {
    const result = await locate({ ...location, mode, encoding, offset }, signal)
    if (signal.aborted) return
    if (typeof result === 'string') return result
    if (result.lastLine) {
      if (lastPart(current.value).end > result.file!.size) return 'outOfRange'
      apply({ ...resolvePosition(current.value, window, result), noBreakAfter: offset })
      return
    }
    const part = result.segment!
    // At EOF the returned line break belongs to the preceding line.
    const line = window.start && part.fileState === window.info.fileState
      ? window.start.line + (next ? window.source.doc.lines : 0) : undefined
    const start = line ? (result.atEnd ? { line: line - 1 } : { line, column: 1 }) : undefined
    const opened = openWindow(part, manual, { start, from: window, previous: result.previous })
    const target = result.atEnd ? 'end' : { offset: part.start }
    install(opened)
    reveal(view!, destinationOffset(opened, target)!, target)
    landed(before)
  })
}

function extend(kind: AdjacentRead) {
  const request = kind === 'readingLeft' ? action : adjacent
  if (kind === 'readingLeft') {
    focusSource(view!)
    adjacent.clear()
  }
  const mode = readDirection(kind)
  const { encoding } = current.value.info
  const offset = mode === 'before' ? firstPart(current.value).start : lastPart(current.value).end
  void request.run(kind, async (signal, allowLongScan) => {
    const part = await readSegment({ ...location, mode, encoding, offset, allowLongScan }, signal)
    if (signal.aborted) return
    if (typeof part === 'string') return part
    const last = lastPart(current.value)
    const contiguous = mode === 'before' ? canJoin(part, firstPart(current.value)) : canJoin(last, part)
    if (last.end > part.size || !contiguous) return 'outOfRange'
    const { next, edit } = appendChanges(view!, current.value, kind, part)
    apply(next, edit)
  })
}

function appendTail(update: SegmentAppend) {
  const window = current.value
  if (!view || interacting.value || lastPart(window) !== update.previous) return false
  // A pending prefetch observed the old EOF. Let schedule reconsider it
  // against the new window instead of treating the old size as a truncate.
  adjacent.clear()
  const { next, edit } = appendChanges(view, window, 'after', update)
  apply(next, edit)
  return true
}

function schedule() {
  if (frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    const window = current.value
    if (!view) return
    const edgeHost = edges.widgets.some(row => row.host.value) ? host.value! : undefined
    const viewport = layoutViewport(view, edgeHost)
    if (edgeHost) atLeft.value = view.scrollDOM.scrollLeft < 1
    const target = readingTarget(viewport, window)
    const offset = target === 'end' ? 0 : target.offset
    const size = window.info.size
    percentage.value = target === 'end' ? 100 : offset ? Math.max(1, Math.min(99, Math.round(offset * 100 / size))) : 0
    // A retry still needs the same first segment, even while showing an error.
    if (action.state.value?.kind === 'readingLeft') return
    const direction = approachingEdge(viewport, window)
    const edge = adjacent.state.value
    if (!direction && edge?.cancelled) adjacent.clear()
    if (direction && direction !== edge?.kind && session.state !== 'expired') {
      extend(direction)
    }
  })
}

function release() {
  holding.value = false
}

function cancel() {
  if (action.state.value) {
    action.clear()
    props.target?.dismiss()
  } else adjacent.cancel()
}

onMounted(() => {
  window.addEventListener('pointerup', release, true)
  window.addEventListener('pointercancel', release, true)
  window.addEventListener('blur', release)
  install(props.file.window, props.target?.position ? undefined : props.source.position)
  props.source.position = undefined
  showTarget(props.target)
  watch([() => props.file, () => props.target], ([file, visit], [previous]) => {
    if (file !== previous) {
      const saved = visit?.position ? undefined : snapshotWindow(view!, previous.window)
      action.clear()
      install(file.window, saved)
    }
    showTarget(visit)
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerup', release, true)
  window.removeEventListener('pointercancel', release, true)
  window.removeEventListener('blur', release)
  if (frame !== undefined) cancelAnimationFrame(frame)
  if (view && props.source.content && !('error' in props.source.content)) props.source.position = snapshot()
  view?.destroy()
})

defineExpose({
  tabId: props.tabId, path: location.path, interacting, mode, cursor, selected, lineEnding, jump, position, snapshot, appendTail,
  focus: () => view && focusSource(view),
  encoding: computed(() => encodingLabel(firstPart(current.value))),
  lineCount: computed(() => current.value.total),
  segment: computed(() => {
    const window = current.value
    return {
      ...loadedRange(window), place: place.value, percentage: percentage.value, percent, resolve,
    }
  }),
})
</script>

<template>
  <div class="segment-view">
    <div ref="host" class="source-editor code-editor" :class="editorClasses" @pointerdown.left="holding = true" />
    <template v-for="row in edges.widgets" :key="row.side">
      <Teleport v-if="row.host.value" :to="row.host.value">
        <LineActions :side="row.side" :at-left :last-line :line="current.start?.line"
                     :class="{ invisible: pendingLineAction }"
                     @jump="jumpFromEdge" @read-left="extend('readingLeft')" />
      </Teleport>
    </template>
    <template v-if="status && !hideStatus">
      <ScanNotice v-if="status.error === 'scanLimitExceeded'" class="scan"
                  :message="messageFor(status.error, status.kind)" :jump="status.kind === 'jump' || status.kind === 'jumpEnd'"
                  @proceed="operation.retry" @cancel="cancel" />
      <div v-else class="segment-status" role="status" :class="{ pending: status.controller }">
        <template v-if="status.controller">
          <LoaderCircle class="animate-spin" :size="16" />
          {{ t('reader.segment.' + status.kind) }}
          <button class="density-aware" @click="cancel">{{ t('common.cancel') }}</button>
        </template>
        <template v-else>
          <span>{{ status.cancelled ? t('reader.segment.stopped') : t(messageFor(status.error!, status.kind)) }}</span>
          <button v-if="status.error === 'outOfRange'" @click="emit('refresh')">
            {{ t('common.refresh') }}
          </button>
          <button v-else @click="operation.retry">
            {{ t(status.error === 'unauthenticated' && session.state === 'expired' ? 'auth.signInAgain' : 'common.retry') }}
          </button>
          <button :aria-label="t('common.close')" @click="cancel"><X :size="16" /></button>
        </template>
      </div>
    </template>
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
.scan {
  position: absolute;
  inset-inline: 12px;
  bottom: 12px;
  margin: auto;
  width: min(440px, 100% - 24px);
  max-height: calc(100% - 24px);
  overflow-y: auto;
}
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
.pending {
  bottom: 8px;
  padding-block: 0;
  animation: appear .15s step-end;
}
@keyframes appear { from { visibility: hidden; } }
.segment-status button { color: var(--accent); font-weight: 550; min-height: var(--control-size); flex: none; }
</style>
