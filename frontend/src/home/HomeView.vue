<script setup lang="ts">
import { FolderOpen, ShieldOff } from '@lucide/vue'
import { DialogTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'

import Coast from '../Coast.vue'
import { session } from '../auth/session'

const { t } = useI18n()
</script>

<template>
  <main class="stage">
    <div class="panel">
      <Coast />
      <div class="panel-body">
        <h1 class="text-2xl">{{ t('browse') }}</h1>
        <p v-if="session.state === 'disabled'" class="mt-2 flex items-center gap-2 text-sm text-(--muted)">
          <ShieldOff :size="16" />{{ t('disabled') }}
        </p>
        <DialogTrigger class="primary-button">
          <FolderOpen :size="20" />{{ t('openFolder') }}
        </DialogTrigger>
      </div>
    </div>
  </main>
</template>
