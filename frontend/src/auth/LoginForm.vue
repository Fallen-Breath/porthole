<script setup lang="ts">
import { Eye, EyeOff, LoaderCircle, LockKeyhole, LogIn, RefreshCw } from '@lucide/vue'
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BusyButton from '../BusyButton.vue'
import { checkStatus, lastStatus, session } from './session'

const { t } = useI18n()
const input = ref<HTMLInputElement>()
const visible = ref(false)

async function signIn() {
  if (!input.value) return
  await session.login(input.value.value)
  if (session.notice === 'incorrect') {
    await nextTick()
    input.value?.focus()
    input.value?.select()
  }
}
</script>

<template>
  <section v-if="session.state === 'unavailable' || session.notice === 'verifyLogin'">
    <p class="panel-content text-(--error)" role="alert">
      {{ t('auth.notice.' + lastStatus?.error) }}
    </p>
    <BusyButton class="primary-button" :busy="session.busy" @click="checkStatus">
      <span class="flex items-center gap-2"><RefreshCw :size="18" />{{ t('common.retry') }}</span>
    </BusyButton>
  </section>
  <form v-else method="post" @submit.prevent="signIn">
    <div class="panel-content">
      <div class="mb-2 flex h-5 items-baseline justify-between gap-x-2 text-sm font-medium">
        <label for="password" class="shrink-0">{{ t('auth.password') }}</label>
        <p v-if="session.notice" id="notice" role="alert" class="truncate text-(--error)">
          {{ t('auth.loginError.' + session.notice) }}
        </p>
      </div>
      <div class="password-field" :class="{ invalid: session.notice === 'incorrect' }">
        <LockKeyhole :size="18" class="ml-3.5 shrink-0" />
        <input id="password" ref="input" name="password" :type="visible ? 'text' : 'password'"
               autocomplete="current-password" required autocapitalize="off" :spellcheck="false"
               :readonly="!!session.pending" :aria-invalid="session.notice === 'incorrect'"
               :aria-describedby="session.notice ? 'notice' : undefined"
               @input="session.clearNotice()">
        <button type="button" class="toolbar-button mr-0.5"
                :aria-label="t(visible ? 'auth.hidePassword' : 'auth.showPassword')" @click="visible = !visible">
          <component :is="visible ? EyeOff : Eye" :size="19" />
        </button>
      </div>
    </div>
    <button class="primary-button" type="submit" :disabled="!!session.pending" :aria-busy="!!session.pending">
      <LoaderCircle v-if="session.pending" :size="18" class="animate-spin" />
      <LogIn v-else :size="18" />
      {{ t(session.pending ? 'auth.signingIn' : 'auth.signIn') }}
    </button>
  </form>
</template>

<style scoped>
.password-field {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--subtle);
  border: 1px solid var(--input-border);
  border-radius: 10px;
}

.password-field.invalid {
  border-color: var(--error);
}

.password-field:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
}

.password-field input {
  min-width: 0;
  flex: 1;
  height: 48px;
  color: var(--ink);
  outline: none;
  font-size: 16px;
}
</style>
