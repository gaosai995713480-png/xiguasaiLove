<script setup>
/**
 * 弹幕栏组件 — 从 HomeView 拆出
 * 完全自治：管理弹幕数据、DOM 操作、定时器
 */
import { computed, ref, onMounted, onUnmounted } from 'vue'
import { danmuApi } from '../api'
import { useToast } from '../composables/useToast'
import { useAuthStore } from '../stores/auth'

const { error: toastError } = useToast()
const authStore = useAuthStore()

const danmuInput = ref('')
const danmuList = ref([])
const MAX_LEN = 50
const settingsOpen = ref(false)
const danmuEnabled = ref(true)
const danmuPanelOpen = ref(false)
const danmuSpeed = ref(12)
const danmuDensity = ref(8)
const RESUME_WARMUP_MS = 4000
const RESUME_WARMUP_FACTOR = 1.8
const BAR_COLLAPSE_KEY = 'danmu_bar_collapsed'
let danmuMainTimer = null
let resumeWarmupTimer = null
let danmuIndex = 0
let visualViewport = null

const keyboardOffset = ref(0)
const barStyle = computed(() => (
  keyboardOffset.value > 0
    ? { bottom: `${keyboardOffset.value + 8}px` }
    : undefined
))

function syncKeyboardOffset() {
  if (typeof window === 'undefined') return
  const viewport = visualViewport
  keyboardOffset.value = viewport
    ? Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop))
    : 0
}

function readBarCollapsed() {
  try { return localStorage.getItem(BAR_COLLAPSE_KEY) === '1' } catch { return false }
}

const barCollapsed = ref(readBarCollapsed())

function persistBarCollapsed() {
  try { localStorage.setItem(BAR_COLLAPSE_KEY, barCollapsed.value ? '1' : '0') } catch { /* ignore */ }
}

function setBarCollapsed(collapsed) {
  barCollapsed.value = collapsed
  if (collapsed) {
    settingsOpen.value = false
    danmuPanelOpen.value = false
  }
  persistBarCollapsed()
}

function toggleBarCollapsed() {
  setBarCollapsed(!barCollapsed.value)
}

async function loadDanmu() {
  try { danmuList.value = await danmuApi.list(50) } catch { /* API layer handles toast */ }
}

function clearDanmuLayer() {
  const layer = document.getElementById('danmu-layer')
  if (layer) layer.replaceChildren()
}

function streamIntervalMs(warmup = false) {
  const baseMs = (danmuSpeed.value / danmuDensity.value) * 1000
  return warmup ? Math.round(baseMs * RESUME_WARMUP_FACTOR) : baseMs
}

function clearResumeWarmupTimer() {
  if (resumeWarmupTimer) {
    clearTimeout(resumeWarmupTimer)
    resumeWarmupTimer = null
  }
}

async function handleLike(item, likeEl) {
  if (item._liked) return
  try {
    const res = await danmuApi.like(item.id)
    const found = danmuList.value.find(d => d.id === item.id)
    if (found) {
      found.likes = res.likes
      if (res.liked === false) found._liked = true
    }
    item.likes = res.likes
    if (res.liked === false) item._liked = true
    if (likeEl) {
      likeEl.textContent = `❤️ ${res.likes}`
      likeEl.classList.add('is-pop')
      if (res.liked) likeEl.classList.add('is-liked')
      setTimeout(() => likeEl.classList.remove('is-pop'), 400)
    }
  } catch { /* API layer handles toast */ }
}

async function handlePanelLike(item, event) {
  const btn = event.currentTarget
  await handleLike(item, btn)
}

async function removeDanmu(item) {
  if (!authStore.isAdmin) return
  if (!confirm(`确定要删除这条弹幕吗？\n${item.text}`)) return
  try {
    await danmuApi.remove(item.id)
    clearDanmuLayer()
    await loadDanmu()
  } catch { /* API layer handles toast */ }
}

function spawnDanmu(item, fresh = false) {
  const layer = document.getElementById('danmu-layer')
  if (!layer) return
  const el = document.createElement('div')
  el.className = 'danmu-item' + (fresh ? ' is-fresh' : '')
  const isEmoji = /^[\p{Emoji}\s]+$/u.test(item.text)
  if (isEmoji) el.classList.add('is-emoji')
  el.style.top = (Math.random() * 70 + 5) + '%'
  el.style.setProperty('--duration', danmuSpeed.value + 's')

  const textEl = document.createElement('span')
  textEl.textContent = String(item.text ?? '')

  const likeEl = document.createElement('span')
  likeEl.className = 'danmu-like'
  likeEl.dataset.id = String(item.id ?? '')
  likeEl.textContent = `❤️ ${Number(item.likes) || 0}`
  likeEl.addEventListener('click', async (ev) => {
    ev.stopPropagation()
    await handleLike(item, likeEl)
  })

  el.append(textEl, likeEl)
  el.addEventListener('touchstart', () => {
    el.style.animationPlayState = 'paused'
  }, { passive: true })
  el.addEventListener('touchend', () => {
    el.style.animationPlayState = ''
  }, { passive: true })
  layer.appendChild(el)
  // 弹幕飘完后自动回收 DOM，无需全局清空
  setTimeout(() => el.remove(), danmuSpeed.value * 1000 + 500)
}

/** 启动连续流式弹幕引擎 */
function startStream({ warmup = false } = {}) {
  stopStream()
  if (!danmuEnabled.value) return
  if (!danmuList.value.length) return
  if (document.hidden) return
  // 每隔 (speed / density) 秒发射一条，形成均匀的弹幕流
  const intervalMs = streamIntervalMs(warmup)
  danmuMainTimer = setInterval(() => {
    if (!danmuList.value.length || !danmuEnabled.value) return
    const item = danmuList.value[danmuIndex % danmuList.value.length]
    danmuIndex++
    spawnDanmu(item)
  }, intervalMs)
  if (warmup) {
    resumeWarmupTimer = setTimeout(() => {
      resumeWarmupTimer = null
      if (!document.hidden && danmuEnabled.value) startStream()
    }, RESUME_WARMUP_MS)
  }
}

function stopStream() {
  if (danmuMainTimer) {
    clearInterval(danmuMainTimer)
    danmuMainTimer = null
  }
  clearResumeWarmupTimer()
}

function handleVisibilityChange() {
  if (document.hidden) {
    stopStream()
    clearDanmuLayer()
    return
  }
  if (danmuEnabled.value) {
    startStream({ warmup: true })
  }
}

function toggleDanmu(val) {
  danmuEnabled.value = val
  if (val) {
    if (!document.hidden) startStream()
  } else {
    stopStream()
    clearDanmuLayer()
  }
}

async function sendDanmu() {
  const text = danmuInput.value.trim()
  if (!text) return
  try {
    const res = await danmuApi.send(text)
    danmuInput.value = ''
    if (res.ok) spawnDanmu({ text, id: res.id, likes: 0 }, true)
    loadDanmu()
  } catch { /* API layer handles toast */ }
}

function cleanup() {
  stopStream()
  const layer = document.getElementById('danmu-layer')
  if (layer) layer.replaceChildren()
}

defineExpose({ cleanup })

onMounted(async () => {
  await loadDanmu()
  visualViewport = window.visualViewport || null
  syncKeyboardOffset()
  visualViewport?.addEventListener('resize', syncKeyboardOffset, { passive: true })
  visualViewport?.addEventListener('scroll', syncKeyboardOffset, { passive: true })
  window.addEventListener('resize', syncKeyboardOffset)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  if (!document.hidden) startStream()
})

onUnmounted(() => {
  visualViewport?.removeEventListener('resize', syncKeyboardOffset)
  visualViewport?.removeEventListener('scroll', syncKeyboardOffset)
  window.removeEventListener('resize', syncKeyboardOffset)
  visualViewport = null
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  cleanup()
})
</script>

<template>
  <div id="danmu-layer" class="danmu-layer"></div>

  <!-- 弹幕列表面板 -->
  <div
    class="danmu-panel"
    :class="{ 'is-open': danmuPanelOpen && !barCollapsed }"
    aria-label="弹幕列表"
    :aria-hidden="!danmuPanelOpen || barCollapsed"
    :inert="(!danmuPanelOpen || barCollapsed) ? '' : null"
  >
    <div class="danmu-panel-header">
      <h3>💬 弹幕列表</h3>
      <button class="danmu-panel-close" type="button" aria-label="关闭弹幕列表" @click="danmuPanelOpen = false">✕</button>
    </div>
    <div class="danmu-panel-body">
      <div v-if="!danmuList.length" class="danmu-panel-empty">还没有弹幕哦~</div>
      <div v-for="item in danmuList" :key="item.id" class="danmu-panel-item">
        <span class="danmu-panel-text">{{ item.text }}</span>
        <button
          class="danmu-panel-like"
          :class="{ 'is-liked': item._liked }"
          @click="handlePanelLike(item, $event)"
        >
          ❤️ {{ item.likes || 0 }}
        </button>
        <button
          v-if="authStore.isAdmin"
          class="danmu-panel-delete"
          type="button"
          :aria-label="`删除弹幕 ${item.text}`"
          title="删除弹幕"
          @click="removeDanmu(item)"
        >✕</button>
      </div>
    </div>
  </div>

  <button
    v-if="barCollapsed"
    type="button"
    class="danmu-bar-restore"
    aria-label="展开发送框"
    title="展开发送框"
    @click="setBarCollapsed(false)"
  >
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 14l6-6 6 6" />
    </svg>
    <span>弹幕</span>
  </button>

  <!-- 弹幕输入栏 -->
  <div
    class="danmu-bar"
    :class="{ 'is-collapsed': barCollapsed }"
    :style="barStyle"
    :aria-hidden="barCollapsed"
    :inert="barCollapsed ? '' : null"
  >
    <button
      type="button"
      class="danmu-settings-toggle danmu-collapse-toggle"
      aria-label="收起发送框"
      title="收起发送框"
      :disabled="barCollapsed"
      @click="toggleBarCollapsed"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M6 10l6 6 6-6" />
      </svg>
    </button>
    <button
      type="button"
      class="danmu-settings-toggle danmu-settings-open"
      aria-label="弹幕设置"
      :disabled="barCollapsed"
      @click="settingsOpen = !settingsOpen"
      title="弹幕设置"
    >⚙️</button>
    <button
      type="button"
      class="danmu-settings-toggle danmu-list-open"
      aria-label="弹幕列表"
      :disabled="barCollapsed"
      @click="danmuPanelOpen = !danmuPanelOpen"
      title="弹幕列表"
    >📋</button>
    <input
      v-model="danmuInput"
      :maxlength="MAX_LEN"
      placeholder="说点什么..."
      aria-label="弹幕内容"
      :disabled="barCollapsed"
      @keydown.enter="sendDanmu"
    />
    <small class="danmu-counter">{{ danmuInput.length }}/{{ MAX_LEN }}</small>
    <button type="button" class="danmu-send" :disabled="barCollapsed" @click="sendDanmu">发射 💕</button>
  </div>

  <!-- 弹幕设置面板 -->
  <div
    class="danmu-settings"
    :class="{ 'is-visible': settingsOpen && !barCollapsed }"
    aria-label="弹幕设置"
    :aria-hidden="!settingsOpen || barCollapsed"
    :inert="(!settingsOpen || barCollapsed) ? '' : null"
  >
    <h3>弹幕设置</h3>
    <div class="danmu-settings-row">
      <span>开关</span>
      <label class="danmu-switch">
        <input type="checkbox" :checked="danmuEnabled" @change="toggleDanmu($event.target.checked)" />
        <span class="danmu-switch-slider"></span>
      </label>
      <output>{{ danmuEnabled ? '开' : '关' }}</output>
    </div>
    <div class="danmu-settings-row">
      <span>速度</span>
      <input type="range" v-model.number="danmuSpeed" min="6" max="24" />
      <output>{{ danmuSpeed }}s</output>
    </div>
    <div class="danmu-settings-row">
      <span>密度</span>
      <input type="range" v-model.number="danmuDensity" min="2" max="15" />
      <output>{{ danmuDensity }}条</output>
    </div>
  </div>
</template>

<style scoped>
/* Danmu Layer */
:deep(.danmu-layer) {
  position: fixed; inset: 0; pointer-events: none; overflow: hidden; z-index: 3;
}

:deep(.danmu-item) {
  position: fixed; left: calc(100vw + 20px); top: 0;
  padding: 10px 18px; border-radius: 16px;
  /* 横穿屏幕的元素不能用 backdrop-filter：每帧都要重新模糊身后区域，改为半透明实色底 */
  background: rgba(0, 0, 0, 0.28);
  will-change: transform, opacity;
  border: 1px solid var(--glass-border); color: var(--text-primary);
  font-size: 15px; white-space: nowrap;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
  animation: danmu-move var(--duration, 12s) linear forwards;
  display: inline-flex; align-items: center; gap: 10px;
  pointer-events: auto; cursor: pointer;
}

:deep(.danmu-item:hover) {
  animation-play-state: paused;
  filter: brightness(1.2);
  transform: scale(1.05);
  z-index: 10;
  box-shadow: 0 0 20px rgba(255, 107, 157, 0.4), 0 4px 16px rgba(0, 0, 0, 0.3);
}
:deep(.danmu-item.is-emoji) { font-size: 16px; letter-spacing: 1px; }
:deep(.danmu-item.is-fresh) {
  background: linear-gradient(135deg, rgba(255, 107, 157, 0.2), rgba(196, 69, 105, 0.2));
  border-color: rgba(255, 107, 157, 0.4);
  box-shadow: 0 0 20px rgba(255, 107, 157, 0.5), 0 4px 16px rgba(0, 0, 0, 0.3);
}

:deep(.danmu-like) {
  font-size: 13px; color: var(--text-primary); opacity: 0.9; transition: all 0.3s;
  padding: 4px 8px; border-radius: 8px; cursor: pointer; user-select: none;
}
:deep(.danmu-like:hover) { background: rgba(255, 107, 157, 0.2); color: var(--accent); }
:deep(.danmu-like.is-pop) { transform: scale(1.3); color: var(--accent); }
:deep(.danmu-like.is-liked) { color: var(--accent); }

@keyframes danmu-move {
  0% { transform: translateX(0); opacity: 0; }
  3% { opacity: 1; }
  95% { opacity: 1; }
  100% { transform: translateX(calc(-100vw - 100% - 40px)); opacity: 0; }
}

/* Danmu Bar */
.danmu-bar {
  position: fixed; left: calc(24px + var(--safe-left)); right: calc(120px + var(--safe-right)); bottom: var(--fab-bottom); z-index: 4;
  display: flex; align-items: center; gap: 12px; padding: 14px 18px;
  border-radius: 20px; background: var(--glass-bg); backdrop-filter: blur(30px);
  border: 1px solid var(--glass-border); box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
  transform: translateY(0); opacity: 1;
  transition: opacity 0.22s ease, transform 0.22s ease;
}

.danmu-bar.is-collapsed {
  opacity: 0;
  pointer-events: none;
  transform: translateY(18px);
}

.danmu-bar input {
  flex: 1; min-width: 0; border: none; background: transparent;
  font-size: 15px; color: var(--text-primary); outline: none;
}
.danmu-bar input::placeholder { color: var(--text-secondary); }
.danmu-counter { font-size: 12px; color: var(--text-secondary); white-space: nowrap; }
.danmu-send {
  border: none; padding: 8px 20px; border-radius: 12px; flex-shrink: 0; white-space: nowrap;
  background: linear-gradient(135deg, var(--primary), var(--secondary));
  color: #fff; font-weight: 500; cursor: pointer;
  box-shadow: 0 4px 12px rgba(255, 107, 157, 0.3); transition: transform 0.2s;
}
.danmu-send:hover { transform: translateY(-2px); }
.danmu-send:focus-visible,
.danmu-settings-toggle:focus-visible,
.danmu-bar-restore:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

.danmu-settings-toggle {
  width: 40px; height: 40px; padding: 0; border-radius: 12px; flex-shrink: 0;
  font-size: 18px; display: flex; align-items: center; justify-content: center;
  border: none; background: transparent; color: #fff; cursor: pointer;
  transition: background 0.2s;
}
.danmu-settings-toggle:hover { background: rgba(255, 255, 255, 0.1); }
.danmu-settings-toggle svg {
  width: 20px; height: 20px; fill: none; stroke: currentColor;
  stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round;
}

.danmu-bar-restore {
  position: fixed; left: calc(24px + var(--safe-left)); bottom: var(--fab-bottom); z-index: 4;
  display: inline-flex; align-items: center; gap: 8px;
  min-height: var(--touch-min); padding: 0 16px 0 12px; border-radius: 16px;
  border: 1px solid var(--glass-border); background: var(--glass-bg);
  backdrop-filter: blur(30px); color: var(--text-primary);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4); cursor: pointer;
  font-size: 14px; font-weight: 500;
}
.danmu-bar-restore:hover { background: rgba(255, 255, 255, 0.14); }
.danmu-bar-restore svg {
  width: 18px; height: 18px; fill: none; stroke: currentColor;
  stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round;
}

/* Settings panel */
.danmu-settings {
  position: fixed; left: calc(24px + var(--safe-left)); bottom: calc(var(--fab-bottom) + 68px); z-index: 4;
  width: min(320px, 86vw); padding: 20px; border-radius: 20px;
  background: var(--glass-bg); backdrop-filter: blur(30px);
  border: 1px solid var(--glass-border);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
  opacity: 0; pointer-events: none; transform: translateY(10px);
  transition: all 0.3s;
}
.danmu-settings.is-visible { opacity: 1; pointer-events: auto; transform: translateY(0); }
.danmu-settings h3 { margin: 0 0 16px; font-size: 16px; font-weight: 600; }
.danmu-settings-row { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; font-size: 14px; }
.danmu-settings-row span { width: 60px; opacity: 0.85; font-weight: 500; }
.danmu-settings-row output { min-width: 52px; text-align: right; font-size: 13px; color: var(--text-secondary); }
.danmu-settings-row input[type="range"] {
  flex: 1; height: 6px; border-radius: 3px;
  background: rgba(255, 255, 255, 0.15); outline: none; appearance: none; -webkit-appearance: none;
}
.danmu-settings-row input[type="range"]::-webkit-slider-thumb {
  -webkit-appearance: none; width: 16px; height: 16px; border-radius: 50%;
  background: linear-gradient(135deg, var(--primary), var(--secondary));
  box-shadow: 0 2px 6px rgba(255, 107, 157, 0.4); cursor: pointer;
}

/* Toggle Switch */
.danmu-switch {
  position: relative; display: inline-block; width: 44px; height: 24px; flex-shrink: 0;
}
.danmu-switch input { opacity: 0; width: 0; height: 0; }
.danmu-switch-slider {
  position: absolute; inset: 0; cursor: pointer; border-radius: 24px;
  background: rgba(255, 255, 255, 0.12); transition: all 0.3s;
}
.danmu-switch-slider::before {
  content: ''; position: absolute; left: 3px; top: 3px;
  width: 18px; height: 18px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.6); transition: all 0.3s;
}
.danmu-switch input:checked + .danmu-switch-slider {
  background: linear-gradient(135deg, var(--primary), var(--secondary));
  box-shadow: 0 0 10px rgba(255, 107, 157, 0.4);
}
.danmu-switch input:checked + .danmu-switch-slider::before {
  transform: translateX(20px); background: #fff;
}

/* Danmu Panel */
.danmu-panel {
  position: fixed; left: calc(24px + var(--safe-left)); right: calc(120px + var(--safe-right)); bottom: calc(var(--fab-bottom) + 58px);
  max-height: 50vh; z-index: 5; border-radius: 20px;
  background: var(--glass-bg); backdrop-filter: blur(30px);
  border: 1px solid var(--glass-border);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4);
  opacity: 0; pointer-events: none; transform: translateY(20px);
  transition: all 0.3s ease; display: flex; flex-direction: column; overflow: hidden;
}
.danmu-panel.is-open { opacity: 1; pointer-events: auto; transform: translateY(0); }
.danmu-panel-header {
  display: flex; justify-content: space-between; align-items: center;
  padding: 16px 20px 12px; border-bottom: 1px solid var(--glass-border);
}
.danmu-panel-header h3 { margin: 0; font-size: 16px; font-weight: 600; }
.danmu-panel-close {
  background: none; border: none; color: var(--text-secondary);
  font-size: 16px; cursor: pointer; padding: 4px 8px; border-radius: 8px;
  transition: all 0.2s;
}
.danmu-panel-close:hover { background: rgba(255, 255, 255, 0.1); color: var(--text-primary); }
.danmu-panel-body { overflow-y: auto; padding: 12px 20px; flex: 1; }
.danmu-panel-empty { text-align: center; color: var(--text-secondary); padding: 24px; font-size: 14px; }
.danmu-panel-item {
  display: flex; justify-content: space-between; align-items: center;
  padding: 10px 12px; border-radius: 12px; transition: background 0.2s; gap: 12px;
}
.danmu-panel-item:hover { background: rgba(255, 255, 255, 0.05); }
.danmu-panel-text {
  flex: 1; font-size: 14px; color: var(--text-primary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.danmu-panel-like {
  background: none; border: 1px solid transparent; color: var(--text-secondary);
  font-size: 13px; cursor: pointer; padding: 6px 12px; border-radius: 10px;
  transition: all 0.2s; white-space: nowrap; flex-shrink: 0;
}
.danmu-panel-like:hover {
  background: rgba(255, 107, 157, 0.15);
  border-color: rgba(255, 107, 157, 0.3); color: var(--accent);
}
.danmu-panel-like.is-liked { color: var(--accent); }
.danmu-panel-delete {
  background: none; border: 1px solid transparent; color: rgba(255, 255, 255, 0.35);
  width: 32px; height: 32px; border-radius: 8px; cursor: pointer;
  flex-shrink: 0; font-size: 13px;
}
.danmu-panel-delete:hover {
  color: #fff; background: rgba(255, 80, 80, 0.25);
  border-color: rgba(255, 80, 80, 0.35);
}

@media (max-width: 720px) {
  .danmu-bar {
    left: calc(12px + var(--safe-left));
    right: calc(76px + var(--safe-right));
    padding: 10px 12px;
    gap: 8px;
    display: grid;
    grid-template-columns: repeat(3, var(--touch-min)) minmax(0, 1fr);
    grid-template-areas:
      "collapse settings list ."
      "input input input send";
    align-items: center;
  }

  .danmu-bar input {
    grid-area: input;
    width: 100%;
    height: var(--touch-min);
    min-height: var(--touch-min);
    padding: 0 12px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.07);
    font-size: 16px;
  }

  .danmu-collapse-toggle { grid-area: collapse; }
  .danmu-settings-open { grid-area: settings; }
  .danmu-list-open { grid-area: list; }

  .danmu-counter {
    display: none;
  }

  .danmu-send {
    grid-area: send;
    min-width: var(--touch-min);
    padding: 6px 14px;
    font-size: 13px;
    min-height: var(--touch-min);
  }

  .danmu-settings-toggle {
    width: var(--touch-min);
    height: var(--touch-min);
    font-size: 16px;
  }

  .danmu-bar-restore {
    left: calc(12px + var(--safe-left));
  }

  .danmu-settings {
    left: calc(12px + var(--safe-left));
    bottom: calc(var(--fab-bottom) + 128px);
    width: calc(100vw - 24px - var(--safe-left) - var(--safe-right));
  }

  .danmu-panel {
    left: calc(8px + var(--safe-left));
    right: calc(8px + var(--safe-right));
    bottom: calc(var(--fab-bottom) + 128px);
    max-height: 45dvh;
    border-radius: 16px;
  }

  .danmu-panel-header {
    padding: 12px 16px 10px;
  }

  .danmu-panel-body {
    padding: 8px 12px;
  }

  .danmu-panel-item {
    padding: 8px 10px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .danmu-bar,
  .danmu-send,
  .danmu-settings,
  .danmu-panel {
    transition: none;
  }
}
</style>
