<script setup lang="ts">
import { LoaderCircle, LogIn, LogOut } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { session } from './auth/session'
import { instanceName, siteName } from './instance'
import ConnectionNotice from './notices/ConnectionNotice.vue'
import { appearance } from './preferences'
import PreferenceControls from './preferences/PreferenceControls.vue'

const { t } = useI18n()
</script>

<template>
  <header class="site-header">
    <slot>
      <div class="brand flex min-w-0 items-center gap-2 pr-2">
        <img class="shrink-0" :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
        <bdi class="truncate ms-(--title-spacing)" :title="instanceName">{{ siteName }}</bdi>
      </div>
    </slot>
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
