<script setup lang="ts">
import { FileCode2 } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

import { compactDensity, densities, density, theme, themes } from '.'
import SettingName from './SettingName.vue'
import { settings } from './settings'

const { t } = useI18n()
const sampleFiles = [
  { name: 'catalog.go', size: '3.2 KB' },
  { name: 'format.go', size: '860 B' },
  { name: 'main.go', size: '1.8 KB' },
]
</script>

<template>
  <fieldset>
    <legend><SettingName :item="settings.appearance.theme" /></legend>
    <div class="theme-options">
      <label v-for="option in themes" :key="option">
        <input v-model="theme" type="radio" name="settings-theme" :value="option">
        <span class="thumbnail" aria-hidden="true">
          <svg v-for="variant in option === 'system' ? ['light', 'dark'] : [option]" :key="variant"
               viewBox="0 0 160 96" :class="variant" fill="none" stroke-linecap="round">
            <rect width="160" height="96" fill="var(--paper)" />
            <path d="M0 22h50v74H0z" fill="var(--sidebar)" />
            <path d="M0 22h160M50 22v74" stroke="var(--edge)" />
            <circle cx="15" cy="11" r="3.5" fill="var(--blue)" />
            <g stroke-width="4">
              <path d="M27 11h22M14 38h22M14 64h22M80 51h44" stroke="var(--line)" />
              <path d="M14 51h19" stroke="var(--blue)" />
              <path d="M65 38h39M65 77h22" stroke="var(--purple)" />
              <path d="M80 64h60" stroke="var(--green)" />
            </g>
          </svg>
        </span>
        {{ t('preferences.theme.' + option) }}
      </label>
    </div>
  </fieldset>

  <div class="density" role="group">
    <h4><SettingName :item="settings.appearance.density" /></h4>
    <div class="segmented-control" role="radiogroup" :aria-label="settings.appearance.density.title">
      <label v-for="option in densities" :key="option">
        <input v-model="density" type="radio" name="density" :value="option">
        {{ t('preferences.density.' + option) }}
      </label>
    </div>
  </div>
  <figure>
    <figcaption>
      {{ t('preferences.preview') }}
      <span v-if="density === 'auto'">
        {{ t(compactDensity ? 'preferences.density.compact' : 'preferences.density.comfortable') }}
      </span>
    </figcaption>
    <ul :class="{ compact: compactDensity }">
      <li v-for="file in sampleFiles" :key="file.name">
        <FileCode2 :size="17" />
        {{ file.name }}
        <span class="ml-auto text-(--muted) text-[13px]">{{ file.size }}</span>
      </li>
    </ul>
  </figure>
</template>

<style scoped>
legend, h4 { font-weight: 600; }

.theme-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: clamp(11px, 2vw, 18px);
  padding-block: 16px 22px;
  border-bottom: 1px solid var(--border);
}

.theme-options label {
  position: relative;
  display: grid;
  gap: 9px;
  text-align: center;
  font-size: 14px;
  cursor: pointer;
}

.theme-options input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.thumbnail {
  display: grid;
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
  pointer-events: none;
}

.thumbnail svg {
  grid-area: 1 / 1;
  width: 100%;
  --paper: #fff;
  --sidebar: #f3f7fc;
  --edge: #dae4f1;
  --line: #b8c9df;
  --blue: #5593e9;
  --purple: #996fbe;
  --green: #40926f;
}

.thumbnail .dark {
  --paper: #172338;
  --sidebar: #101b2d;
  --edge: #30435f;
  --line: #526785;
  --blue: #81baff;
  --purple: #c7a3ff;
  --green: #87d9a8;
}

.thumbnail svg + svg { clip-path: polygon(58% 0, 100% 0, 100% 100%, 42% 100%); }
.theme-options label:has(:checked) { color: var(--accent); font-weight: 600; }
input:checked + .thumbnail { outline: 2px solid var(--accent); outline-offset: 2px; }
input:focus-visible + .thumbnail { outline: 3px solid var(--accent); outline-offset: 5px; }

.density {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 20px;
}
.segmented-control { font-size: 14px; }
.segmented-control label { min-width: 80px; }

figcaption {
  display: flex;
  justify-content: space-between;
  color: var(--muted);
  font-size: 13px;
  margin-bottom: 8px;
}
ul { overflow: hidden; border: 1px solid var(--border); border-radius: 11px; }
li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-inline: 14px;
  min-height: 54px;
  font-size: 14px;
}
li svg { color: var(--muted); }
li:last-child { background: var(--soft); }
.compact li { min-height: 36px; }

@media (max-width: 30rem) {
  .density { flex-direction: column; align-items: stretch; }
}

@media (hover: hover) {
  .theme-options label:hover { color: var(--accent); }
}
</style>
