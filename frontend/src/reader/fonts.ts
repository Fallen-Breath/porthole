import { computed, reactive, watch } from 'vue'

import { preference } from '../preferences'

export const bundledFonts = ['JetBrains Mono', 'Ubuntu Mono'] as const

// local() matches a full face name or PostScript name. Render with the family
// name so the browser can also select the installed bold and italic faces.
const localFaces = {
  Consolas: 'local("Consolas")',
  'Cascadia Mono': 'local("Cascadia Mono Regular"), local("CascadiaMono-Regular"), local("Cascadia Mono")',
  Menlo: 'local("Menlo Regular"), local("Menlo-Regular")',
  'Source Code Pro': 'local("Source Code Pro"), local("SourceCodePro-Regular")',
  'DejaVu Sans Mono': 'local("DejaVu Sans Mono"), local("DejaVuSansMono")',
}
type LocalFont = keyof typeof localFaces
const localFonts = Object.keys(localFaces) as LocalFont[]
const options = ['system', ...bundledFonts, ...localFonts] as const
export const codeFont = preference('porthole.reader.font', options, 'system')

const available = reactive(new Map<LocalFont, boolean>())
export const availableLocalFonts = computed(() => localFonts.filter(name => available.get(name)))

function isLocal(name: string): name is LocalFont {
  return Object.hasOwn(localFaces, name)
}

export function unavailableFont(name: string) {
  return isLocal(name) && available.get(name) === false
}

async function checkLocalFont(name: LocalFont) {
  if (available.has(name)) return
  const face = new FontFace(name, localFaces[name])
  available.set(name, await face.load().then(() => true, () => false))
}

export function checkLocalFonts() {
  for (const name of localFonts) void checkLocalFont(name)
}

watch(codeFont, name => {
  if (isLocal(name)) void checkLocalFont(name)
}, { immediate: true })

export const selectedFont = computed(() => {
  const name = codeFont.value
  return isLocal(name) && !available.get(name) ? 'system' : name
})
