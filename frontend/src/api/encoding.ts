export const textEncodings = ['utf-8', 'utf-16le', 'utf-16be', 'gbk', 'gb18030'] as const
export type TextEncoding = (typeof textEncodings)[number]

export function isTextEncoding(value: unknown): value is TextEncoding {
  return textEncodings.some(encoding => encoding === value)
}

function byteOrderMark(bytes: Uint8Array): TextEncoding | undefined {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
}

// Look at the alignment of printable ASCII and whitespace, discounting
// binary padding. Non-ASCII UTF-16 code units need not contain a zero.
function guessUTF16(bytes: Uint8Array): TextEncoding | undefined {
  function ascii(value: number) {
    return value === 9 || value === 10 || value === 13 || (value >= 32 && value <= 126)
  }
  let zeros = 0, le = 0, be = 0
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 0) continue
    zeros++
    if (i % 2 === 1 && ascii(bytes[i - 1]!)) le++
    if (i % 2 === 0 && i + 1 < bytes.length && ascii(bytes[i + 1]!)) be++
  }
  if (le >= 2 && le * 2 > zeros) return 'utf-16le'
  if (be >= 2 && be * 2 > zeros) return 'utf-16be'
}

// A sample may end inside a character. At true EOF, keep a truncated
// tail if the clean prefix already had evidence beyond plain ASCII.
function plausible(bytes: Uint8Array, encoding: TextEncoding, final: boolean) {
  const decoder = new TextDecoder(encoding, { fatal: true })
  try {
    const prefix = decoder.decode(bytes, { stream: true })
    if (final && !/[^\x00-\x7f]/.test(prefix)) decoder.decode()
    return true
  } catch {
    // Count only non-ASCII characters so a long ASCII prefix cannot
    // outweigh the evidence in a short comment.
    const text = new TextDecoder(encoding).decode(bytes, { stream: !final })
    let valid = 0, invalid = 0
    for (const char of text) {
      if (char === '\ufffd') invalid++
      else if (char.charCodeAt(0) >= 0x80) valid++
    }
    return valid > 10 * invalid
  }
}

export function guessEncoding(bytes: Uint8Array, final: boolean): TextEncoding | undefined {
  const signature = byteOrderMark(bytes)
  if (signature) return signature
  if (bytes.includes(0)) return guessUTF16(bytes)
  if (plausible(bytes, 'utf-8', final)) return 'utf-8'
  return plausible(bytes, 'gb18030', final) ? 'gb18030' : 'utf-8'
}

export interface DecodedText {
  text: string
  bom: boolean
  hadReplacement: boolean
  suspect: boolean
}

export function decodeText(
  bytes: Uint8Array, encoding: TextEncoding, start = 0, signature = start ? undefined : byteOrderMark(bytes),
): DecodedText {
  // A U+FEFF at a segment boundary inside the file is ordinary text.
  const ignoreBOM = start !== 0
  let text: string
  let hadReplacement = false
  try {
    text = new TextDecoder(encoding, { ignoreBOM, fatal: true }).decode(bytes)
  } catch {
    // A literal U+FFFD in valid text must not trigger the warning.
    text = new TextDecoder(encoding, { ignoreBOM }).decode(bytes)
    hadReplacement = true
  }
  const bom = signature === encoding
  const suspect = (!!signature && !bom) || text.includes('\0')
  return { text, bom, hadReplacement, suspect }
}
