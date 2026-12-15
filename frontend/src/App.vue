<script setup lang="ts">
import { LoaderCircle, RefreshCw, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogRoot, DialogTitle } from 'reka-ui'
import { computed, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

import Coast from './Coast.vue'
import LoginForm from './auth/LoginForm.vue'
import { monitorSession, session } from './auth/session'
import SiteHeader from './SiteHeader.vue'

const { t } = useI18n()
onUnmounted(monitorSession())

const active = computed(() => ['authenticated', 'disabled', 'expired'].includes(session.state))
const showLogin = computed(() => session.state === 'unauthenticated' || session.pending === 'login')
</script>

<template>
  <SiteHeader v-if="!active" />
  <template v-if="active">
    <RouterView />
    <DialogRoot v-if="session.prompt" open @update:open="session.closePrompt()">
      <DialogPortal>
        <DialogOverlay class="dialog-overlay reauth-overlay" />
        <DialogContent class="dialog panel reauth" :aria-describedby="undefined">
          <div class="panel-body">
            <div class="panel-heading flex items-center justify-between">
              <DialogTitle>{{ t('signInAgain') }}</DialogTitle>
              <DialogClose class="toolbar-button" :aria-label="t('close')">
                <X :size="20" />
              </DialogClose>
            </div>
            <LoginForm />
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </template>
  <main v-else class="stage" :aria-busy="session.state === 'checking'">
    <div class="panel">
      <Coast />
      <div class="panel-body">
        <div class="panel-heading">
          <h1 v-if="showLogin">{{ t('signIn') }}</h1>
        </div>
        <LoginForm v-if="showLogin" />
        <div v-else-if="session.state === 'checking'" class="panel-wait">
          <LoaderCircle :size="22" class="animate-spin" />
        </div>
        <section v-else>
          <p class="panel-content text-(--error)" role="alert">{{ t(session.notice ?? 'connection') }}</p>
          <button class="primary-button" @click="session.check()">
            <RefreshCw :size="18" />{{ t('retry') }}
          </button>
        </section>
      </div>
    </div>
  </main>
</template>
