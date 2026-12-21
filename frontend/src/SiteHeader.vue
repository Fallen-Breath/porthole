<script setup lang="ts">
import { LoaderCircle, LogIn, LogOut } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { session } from './auth/session'
import { instanceName, siteName } from './instance'
import ConnectionNotice from './notices/ConnectionNotice.vue'
import { appearance } from './preferences'
import PreferenceControls from './preferences/PreferenceControls.vue'

defineProps<{ canGoHome?: boolean }>()
const emit = defineEmits<{ home: [] }>()
const { t } = useI18n()
</script>

<template>
  <header class="site-header">
    <div class="flex min-w-0 items-center">
      <button class="home-button shrink-0 min-h-(--control-size) pr-2" :disabled="!canGoHome"
              :title="canGoHome ? t('home.title') : undefined" :aria-label="t('home.title')" @click="emit('home')">
        <img :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
      </button>
      <slot>
        <bdi class="brand truncate ms-(--title-spacing) pr-2" :title="instanceName">{{ siteName }}</bdi>
      </slot>
    </div>
    <div class="flex shrink-0 items-center gap-1 sm:gap-3">
      <button v-if="session.state === 'authenticated'" class="toolbar-button" :disabled="!!session.pending" :aria-busy="!!session.pending"
              :title="t('auth.signOut')" :aria-label="t('auth.signOut')" @click="session.logout()">
        <LoaderCircle v-if="session.pending" :size="18" class="animate-spin" />
        <LogOut v-else :size="18" />
        <span class="hidden sm:inline">{{ t(session.pending ? 'auth.signingOut' : 'auth.signOut') }}</span>
      </button>
      <button v-else-if="session.state === 'expired'" class="toolbar-button" :title="t('auth.signInAgain')"
              :aria-label="t('auth.signInAgain')" @click="session.requestLogin()">
        <LogIn :size="18" />
        <span class="hidden sm:inline">{{ t('auth.signInAgain') }}</span>
      </button>
      <PreferenceControls />
    </div>
  </header>
  <ConnectionNotice v-if="session.state === 'authenticated' && session.notice"
                    :reason="session.notice" :busy="session.busy"
                    @retry="session.notice === 'signOutFailed' ? session.logout() : session.check()" />
</template>
