<script setup lang="ts">
import { LoaderCircle, RefreshCw } from '@lucide/vue'
import { computed, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

import Coast from './Coast.vue'
import LoginForm from './auth/LoginForm.vue'
import { monitorSession, session } from './auth/session'
import { appearance } from './preferences'
import PreferenceControls from './preferences/PreferenceControls.vue'

const { t } = useI18n()
onUnmounted(monitorSession())

const showLogin = computed(() => session.state === 'unauthenticated' || session.pending === 'login')
const title = computed(() => {
  if (showLogin.value) return t('signIn')
  if (session.state === 'authenticated' || session.state === 'disabled') return t('home')
  return ''
})
</script>

<template>
  <header class="site-header">
    <div class="brand flex items-center gap-2">
      <img :src="`/logo.svg#${appearance}`" width="32" height="32" alt="">
      Porthole
    </div>
    <PreferenceControls />
  </header>

  <main class="stage" :aria-busy="session.state === 'checking'">
    <div class="panel">
      <Coast />
      <div class="panel-body">
        <div class="panel-heading">
          <h1 v-if="title">{{ title }}</h1>
        </div>
        <LoginForm v-if="showLogin" />
        <div v-else-if="session.state === 'checking'" class="panel-wait">
          <LoaderCircle :size="22" class="animate-spin" />
        </div>
        <section v-else-if="session.state === 'unavailable'">
          <p class="panel-content text-(--error)" role="alert">{{ t(session.notice ?? 'connection') }}</p>
          <button class="primary-button" @click="session.check()">
            <RefreshCw :size="18" />{{ t('retry') }}
          </button>
        </section>
        <RouterView v-else />
      </div>
    </div>
  </main>
</template>
