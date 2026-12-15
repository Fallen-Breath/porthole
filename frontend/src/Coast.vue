<script setup lang="ts">
import { computed } from 'vue'
import { appearance } from './preferences'

const night = computed(() => appearance.value === 'dark')
</script>

<template>
  <svg class="coast" viewBox="0 0 500 184" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="sky" x2="0" y2="1">
        <stop :stop-color="night ? '#0b204b' : '#8dd5ff'" />
        <stop offset=".7" :stop-color="night ? '#365ba4' : '#e5f7ff'" />
      </linearGradient>
      <linearGradient id="sea" x2=".25" y2="1">
        <stop :stop-color="night ? '#527cc9' : '#6bd3ee'" />
        <stop offset="1" :stop-color="night ? '#0d295b' : '#2086ce'" />
      </linearGradient>
      <radialGradient id="glow">
        <stop stop-color="#fff9ce" stop-opacity=".85" />
        <stop offset="1" stop-color="#fff" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="beam">
        <stop stop-color="#ffeba6" stop-opacity="0" />
        <stop offset="1" stop-color="#ffedb4" stop-opacity=".8" />
      </linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h500v130H0z" />
    <g v-if="night" fill="#f4f4ff">
      <circle v-for="n in 74" :key="n" :cx="n*173%500" :cy="n*n*37%97"
              :r="n%7 ? .75 : 1.25" :opacity="0.3 + n%5*.16" />
      <path d="m53 32 1 5 4 1-4 1-1 5-1-5-4-1 4-1zm233-12 1 4 3 1-3 1-1 4-1-4-3-1 3-1zm177 37 1 5 4 1-4 1-1 5-1-5-4-1 4-1z" />
      <g class="light">
        <circle cx="192" cy="62" r="56" fill="url(#glow)" opacity=".45" />
        <path fill="#fff9dd" d="M197 41a22 22 0 1 0 17 31 20 20 0 0 1-17-31" />
      </g>
    </g>
    <g v-else>
      <g class="light">
        <circle cx="192" cy="80" r="75" fill="url(#glow)" />
        <circle cx="192" cy="80" r="33" fill="#fff9da" />
      </g>
      <path fill="#fff" opacity=".73" d="M-5 54q20-12 35-11 23-23 51 0 12-4 23 4l26 7zm267-14 23-6q13-14 35-4 19-1 32 10zm153 32q18-8 28-7 18-18 39-1 11-2 23 5v3z" />
      <path fill="#fff" opacity=".55" d="M4 63h58l11 3H18zm248-16h40l-15 2h-36z" />
      <path d="M85 78q6-1 10 6 1-8 9-9m4-13q6 0 10 6 1-7 9-8m6-11q4 0 6 4 2-5 7-5" fill="none" stroke="#3876a2" stroke-linecap="round" stroke-width="1.7" />
    </g>
    <path :fill="night ? '#284882' : '#b0ddf2'" d="m0 82 31 5 27-6 37 13 30-5 35 15 51 9 36-4 54-24 32 6 71-28 54 24 42-1v44H0z" />
    <path :fill="night ? '#1f396f' : '#78bfe2'" d="m0 89 30-2 25 8 27 1 28 13 39 8h88l28-5 44-12 25 2 61-12 49 7 56-19v54H0z" />
    <path :fill="night ? '#122b57' : '#4c9cce'" d="m0 96 31 3 24 10 29 5 33 8H0zm294 26 25-10 41-6 31 2 46-13 28 2 35-11v39z" />
    <path fill="url(#sea)" d="M0 119h500v65H0z" />
    <g fill="none" stroke-linecap="round">
      <path class="light" stroke="#fffbd9" stroke-width="2" :opacity="night ? .64 : .95" d="M156 121h72m-57 4h40m-50 4h28m9 0h18m-38 5h28m-21 6h17m-30 5h19m11 1h6m-27 6h18m-7 8h12m-23 8h11" />
      <path stroke="#dcf9ff" opacity=".62" d="M4 125h60m43 12h45m-82 20h18m-65 6h32m20-33h15m135 6h15m35-11h51m-17 14h28m-47 18h25m-106 18h46m-141-8h34m-93-21h92m101-17h22" />
      <path stroke="#195391" stroke-width="2" opacity=".38" d="M-8 151h51m20 25h28m5-36h21m109 22h39m-160 12h60m56-35h9m70-6h22" />
    </g>
    <g v-if="night">
      <path fill="url(#beam)" d="M381 53 239 6v67l142-15z" />
      <path fill="url(#glow)" d="M356 29h55v55h-55z" />
    </g>
    <g :transform="night ? 'translate(251 89)' : 'translate(82 108) scale(.66)'">
      <path d="M12 66h29l-8 2H5zM19 71h21l-4 2H16z" fill="#113961" opacity=".4" />
      <path d="M25 0Q3 28 4 53l21 3zm4 12v44l20-2z" fill="#fffcf2" />
      <path d="M25 0Q11 25 14 54L4 53Q3 28 25 0m4 12 3 43-3 1" fill="#bbd6f7" />
      <path d="M0 58h55l-8 6H9z" fill="#153667" />
      <path d="M8 60h33" stroke="#6da3dd" />
    </g>
    <g :fill="night ? '#142951' : '#23639a'">
      <path d="m275 184 24-15 20-14 14-5 13-20 30-9 17 2 11-9 38 4 28-12 30-3v81z" />
      <path :fill="night ? '#315594' : '#509acf'" d="m263 184 43-32 19-3 17-21 32-8 19 1 8 3-48 7-19 22-14 2-35 29" />
      <path :fill="night ? '#5773a0' : '#69ad9c'" d="m342 128 28-10 21 1 31-11 26 3-38 12-18-1z" />
      <path :fill="night ? '#0b1c40' : '#154a82'" d="m327 184 29-28 22-3 25-17 23-3 16-13 27 1 31-13v76z" />
      <path :fill="night ? '#091730' : '#103564'" d="m382 184 28-14 14-15 20-3 24-13 32-7v52z" />
    </g>
    <g fill="#103461">
      <path d="M375 62h16l5 58-26 1z" :fill="night ? '#c1d6ff' : '#fffdf0'" />
      <path d="M386 62h5l5 58-9 1z" :fill="night ? '#6c87c4' : '#bbd9f2'" />
      <path d="M373 81h20l1.3 14H372z" fill="#1956aa" />
      <path d="M387 81h6l1.3 14h-7z" fill="#163976" />
      <path d="M378 107h5v13h-5zm2-36h3v6h-3zm-9-11h24v4h-24zm4-10h16v10h-16z" />
      <path d="M377 51h5v9h-5zm7 0h5v9h-5z" :fill="night ? '#ffe48e' : '#b8eaff'" />
      <path d="M372 50l11-9 11 9zm10-14h2v7h-2z" />
      <path d="M370 60v-5h26v5m-22-5v5m18-5v5" fill="none" stroke="#18375e" stroke-width="1" />
      <path d="M397 104h20v10l-20 5z" :fill="night ? '#7798ca' : '#e1f2ff'" />
      <path d="M395 105l6-7h13l6 7z" />
      <path d="M402 107h3v5h-3zm7 0h3v5h-3z" :fill="night ? '#ffe597' : '#3270a7'" />
    </g>
  </svg>
</template>

<style scoped>
.light {
  transform: translateX(var(--light-offset, 0px));
}
</style>
