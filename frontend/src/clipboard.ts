export async function copyText(text: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // The browser may still allow the copy command during the user's click.
    }
  }

  // Plain HTTP on a LAN does not expose the asynchronous Clipboard API.
  let handled = false
  function copy(event: ClipboardEvent) {
    if (!event.clipboardData) return
    event.clipboardData.setData('text/plain', text)
    event.preventDefault()
    event.stopPropagation()
    handled = true
  }
  document.addEventListener('copy', copy, true)
  try {
    return document.execCommand('copy') && handled
  } catch {
    return false
  } finally {
    document.removeEventListener('copy', copy, true)
  }
}
