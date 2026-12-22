<script setup lang="ts">
import { LoaderCircle, RefreshCw, X } from '@lucide/vue'
import { DialogClose, DialogOverlay, DialogPortal, DialogRoot, DialogTitle, ToastProvider } from 'reka-ui'
import { computed, onUnmounted } from 'vue'
import { useI18n } from 'vue-i18n'

import Coast from './Coast.vue'
import LoginForm from './auth/LoginForm.vue'
import { monitorSession, session } from './auth/session'
import NoticeStack from './notices/NoticeStack.vue'
import SiteHeader from './SiteHeader.vue'
import { DialogContent } from './overlays'
import { monitorUpdates } from './updates'

const { t } = useI18n()
onUnmounted(monitorSession())
onUnmounted(monitorUpdates())

const active = computed(() => ['authenticated', 'disabled', 'expired'].includes(session.state))
const showLogin = computed(() => session.state === 'unauthenticated' || session.pending === 'login')
const checking = computed(() => session.state === 'checking' && !showLogin.value)
</script>

<template>
  <main v-if="checking" class="panel-wait" aria-busy="true">
    <LoaderCircle :size="22" class="animate-spin" />
  </main>
  <template v-else-if="active">
    <ToastProvider disable-swipe :label="t('notices.title')">
      <RouterView />
      <NoticeStack id="page-notices" />
    </ToastProvider>
    <DialogRoot v-if="session.prompt" open @update:open="session.closePrompt()">
      <DialogPortal>
        <DialogOverlay class="dialog-overlay reauth-overlay" />
        <DialogContent class="dialog panel reauth" :aria-describedby="undefined">
          <div class="panel-body">
            <div class="panel-heading flex items-center justify-between">
              <DialogTitle>{{ t('auth.signInAgain') }}</DialogTitle>
              <DialogClose class="toolbar-button" :aria-label="t('common.close')">
                <X :size="20" />
              </DialogClose>
            </div>
            <LoginForm />
          </div>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
  </template>
  <template v-else>
    <SiteHeader />
    <main class="stage">
      <div class="panel">
        <Coast />
        <div class="panel-body">
          <div class="panel-heading">
            <h1 v-if="showLogin">{{ t('auth.signIn') }}</h1>
          </div>
          <LoginForm v-if="showLogin" />
          <section v-else>
            <p class="panel-content text-(--error)" role="alert">
              {{ t('auth.notice.' + (session.notice ?? 'connection')) }}
            </p>
            <button class="primary-button" @click="session.check()">
              <RefreshCw :size="18" />{{ t('common.retry') }}
            </button>
          </section>
        </div>
      </div>
    </main>
  </template>
</template>
