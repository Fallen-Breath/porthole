<script setup lang="ts">
import { LoaderCircle, LogOut, ShieldCheck, ShieldOff } from '@lucide/vue'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { session } from '../auth/session'

const { t } = useI18n()
const retrying = ref(false)

async function retry() {
  retrying.value = true
  try {
    await session.check()
  } finally {
    retrying.value = false
  }
}
</script>

<template>
  <section>
    <div class="panel-content session-status">
      <p v-if="session.notice" role="alert" class="notice">
        {{ t(session.notice) }}
        <button class="inline-flex items-center gap-1 underline" type="button" :disabled="retrying" @click="retry">
          <LoaderCircle v-if="retrying" :size="14" class="animate-spin" />
          {{ t('checkAgain') }}
        </button>
      </p>
      <template v-else-if="session.state === 'authenticated'">
        <span class="status-icon signed-in"><ShieldCheck :size="21" /></span>
        {{ t('signedIn') }}
      </template>
      <template v-else>
        <span class="status-icon"><ShieldOff :size="21" /></span>
        {{ t('disabled') }}
      </template>
    </div>
    <button v-if="session.state === 'authenticated'" type="button" class="secondary-button"
            :disabled="!!session.pending" @click="session.logout()">
      <LoaderCircle v-if="session.pending" :size="18" class="animate-spin" />
      <LogOut v-else :size="18" />
      {{ t(session.pending ? 'signingOut' : 'signOut') }}
    </button>
  </section>
</template>

<style scoped>
.session-status {
  display: flex;
  align-items: center;
  gap: 12px;
  border-top: 1px solid var(--border);
  font-size: 15px;
  font-weight: 500;
}

.session-status:only-child {
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  text-align: center;
}

.status-icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  color: var(--muted);
  background: var(--soft);
}

.status-icon.signed-in {
  color: #0c7864;
  background: #e2f6ee;
}

:root[data-theme="dark"] .status-icon.signed-in {
  color: #76dcc1;
  background: #173d3d;
}

.notice {
  font-size: 14px;
  color: var(--error);
}
</style>
