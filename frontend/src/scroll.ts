export function scrollHorizontally(event: WheelEvent) {
  if (event.ctrlKey || event.shiftKey || event.deltaX || !event.deltaY) return
  const element = event.currentTarget as HTMLElement
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
    : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? element.clientWidth : 1
  const previous = element.scrollLeft
  element.scrollLeft += event.deltaY * unit
  if (element.scrollLeft !== previous) event.preventDefault()
}
