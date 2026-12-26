<script setup lang="ts">
import { computed } from 'vue'

import SourceEditor from './SourceEditor.vue'
import { sourceDocument } from './editor'
import { wrap } from './reader'
import { detectLanguage } from './syntax'

const props = defineProps<{ wide: boolean }>()
const source = computed(() => {
  const line = props.wide
    ? 'fmt.Printf("Shelf %s has %d of %d items available to ship now.\\n", id, 30, 42)'
    : 'fmt.Printf("Shelf %s has %d items.\\n", id, 30)'
  return sourceDocument([
    'func report() {',
    '\tid := "O0-I1l"  ',
    '\t' + line,
    '}',
  ].join('\n'))
})
const syntax = detectLanguage('example.go', source.value.doc.line(1).text)
</script>

<template>
  <SourceEditor :key="source.text" :source :syntax :wrap preview />
</template>
