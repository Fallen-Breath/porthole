<script setup lang="ts">
import { Download, FileExclamationPoint, LoaderCircle } from '@lucide/vue'
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { UnsupportedFile } from '../api/file'
import type { Location } from '../files/directory'
import { formatSize } from '../files/display'
import { useDownload } from '../files/download'
import EncodingButton from './EncodingButton.vue'
import { fileError, type EncodingControl, type ReadingTarget } from './reader'

const props = defineProps<{
  location: Location; file: Pick<UnsupportedFile, 'size' | 'error'>; target?: ReadingTarget; wide: boolean; encoding?: EncodingControl
}>()
const { t } = useI18n()
const { downloading, downloadLabel, failure } = useDownload(props.location)

watch(() => props.target, target => target?.arrived(), { immediate: true })
</script>

<template>
  <div class="unsupported">
    <div class="m-auto">
      <FileExclamationPoint class="file-icon" :size="48" :stroke-width="1.5" />
      <p>{{ t(fileError(file.error)) }}</p>
      <EncodingButton v-if="encoding" :wide :control="encoding">
        <button class="toolbar-button mt-1.5" :disabled="encoding.busy">{{ t('reader.encoding.reopen') }}</button>
      </EncodingButton>
      <button class="toolbar-button mt-1.5" :aria-busy="downloading" @click="downloading = !downloading">
        <LoaderCircle v-if="downloading" class="animate-spin" :size="17" />
        <Download v-else :size="17" />
        {{ downloadLabel }}
        <span class="size">{{ formatSize(file.size) }}</span>
      </button>
      <p v-if="failure" role="alert" class="text-(--error)">{{ t('files.error.' + failure) }}</p>
    </div>
  </div>
</template>

<style scoped>
.unsupported {
  flex: 1;
  display: flex;
  container-type: size;
  overflow: auto;
  padding: 8px;
  text-align: center;
  font-size: 15px;
}

.file-icon {
  margin: 0 auto 14px;
  color: var(--muted);
}

@container (height < 160px) {
  .file-icon { display: none; }
}

.unsupported button {
  gap: 4px;
  color: var(--accent);
}

.size {
  margin-left: 8px;
  font-size: 13px;
  font-weight: 400;
  color: var(--muted);
}
</style>
