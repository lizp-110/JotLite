<script setup lang="ts">
import { Capacitor } from '@capacitor/core'
import { onMounted, ref, shallowRef } from 'vue'
import DesktopPrototype from './DesktopPrototype.vue'
import { desktopStore, desktopWindow } from './desktop-platform'
import { loadPrototype, type PrototypeData } from './prototype'

const isMobileApp = Capacitor.isNativePlatform()
const initial = shallowRef<PrototypeData | null>(isMobileApp || desktopStore ? null : loadPrototype())
const loadError = ref(false)
const profileNotice = ref('')

async function openNotes(message?: string) {
  if (!desktopStore || isMobileApp) return
  if (message) profileNotice.value = message
  loadError.value = false
  initial.value = null
  try {
    initial.value = await desktopStore.load() ?? await desktopStore.initialize(loadPrototype())
  } catch {
    loadError.value = true
  }
}

onMounted(openNotes)
</script>

<template>
  <main v-if="isMobileApp" class="welcome">
    <h1>JotLite</h1>
    <p>个人笔记应用的开发预览已启动。</p>
  </main>
  <DesktopPrototype v-else-if="initial" :initial="initial" :profile-notice="profileNotice" @profile-change="openNotes" />
  <main v-else class="welcome">
    <h2>{{ loadError ? '无法打开本地笔记' : '正在打开本地笔记…' }}</h2>
    <div v-if="loadError">
      <button @click="openNotes()">重试</button>
      <button v-if="desktopWindow" @click="desktopWindow.action('close')">关闭</button>
    </div>
  </main>
</template>
