<script setup lang="ts">
import { LoaderCircle, LogIn, LogOut } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { session } from './auth/session'
import { appearance } from './preferences'
import PreferenceControls from './preferences/PreferenceControls.vue'

const { t } = useI18n()
</script>

<template>
  <header class="site-header">
    <slot>
      <div class="brand flex items-center gap-2">
        <img :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
        Porthole
      </div>
    </slot>
    <div class="flex shrink-0 items-center gap-1 sm:gap-3">
      <PreferenceControls />
      <button v-if="session.state === 'authenticated'" class="toolbar-button" :disabled="!!session.pending"
              :title="t('signOut')" :aria-label="t('signOut')" @click="session.logout()">
        <LoaderCircle v-if="session.pending" :size="18" class="animate-spin" />
        <LogOut v-else :size="18" />
        <span class="hidden sm:inline">{{ t(session.pending ? 'signingOut' : 'signOut') }}</span>
      </button>
      <button v-else-if="session.state === 'expired'" class="toolbar-button" :title="t('signInAgain')"
              :aria-label="t('signInAgain')" @click="session.prompt = true">
        <LogIn :size="18" />
        <span class="hidden sm:inline">{{ t('signInAgain') }}</span>
      </button>
    </div>
  </header>
  <div v-if="session.state === 'authenticated' && session.notice" role="alert" class="connection-notice">
    {{ t(session.notice) }}
    <button class="underline" @click="session.check()">{{ t('checkAgain') }}</button>
  </div>
</template>
