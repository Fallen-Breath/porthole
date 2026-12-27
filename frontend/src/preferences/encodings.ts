import { isTextEncoding, type TextEncoding } from '../api/file'
import { absolutePath, type Location } from '../files/directory'
import { preference } from '.'

// Like the temporary language choice, this survives closing a reading tab.
const encodings = preference<Record<string, TextEncoding>>('porthole.reader.encodings', saved => {
  const entries = JSON.parse(saved)
  if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
    return Object.fromEntries(Object.entries(entries).filter((entry): entry is [string, TextEncoding] => isTextEncoding(entry[1])))
  }
}, {}, JSON.stringify, 'sessionStorage')

export function encodingFor(location: Location) {
  return encodings.value[absolutePath(location)]
}

export function rememberEncoding(location: Location, encoding?: TextEncoding) {
  const next = { ...encodings.value }
  const key = absolutePath(location)
  if (encoding) next[key] = encoding
  else delete next[key]
  encodings.value = next
}
