<script setup>
import { ref, computed, onMounted, watch, nextTick } from 'vue'
import { useRouter } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import GlassModal from '../components/GlassModal.vue'
import { useMusicStore } from '../stores/music'
import { useContextStore } from '../stores/context'
import { useAuthStore } from '../stores/auth'
import { musicApi, configApi, bgmApi } from '../api'

const router = useRouter()
const musicStore = useMusicStore()
const contextStore = useContextStore()
const authStore = useAuthStore()

const showAddModal = ref(false)
const searchKeyword = ref('')
const searchResults = ref([])
const searchLoading = ref(false)
const addById = ref('')
const lyricContainer = ref(null)

// 音乐时光目前只接网易云，其他平台不再开放新增。
const MUSIC_PLATFORM = 'netease'

async function searchSongs() {
  if (!searchKeyword.value.trim()) return
  searchLoading.value = true
  try {
    searchResults.value = await musicApi.search(searchKeyword.value, MUSIC_PLATFORM)
  } catch { searchResults.value = [] }
  searchLoading.value = false
}

async function addSong(song) {
  try {
    await musicApi.add({
      netease_id: song.id,
      title: song.name,
      artist: song.artist?.join?.(' / ') || song.artist || '',
      album: song.album || '',
      platform: MUSIC_PLATFORM,
    })
    showAddModal.value = false
    musicStore.loadSongs()
  } catch { alert('添加失败') }
}

async function addSongById() {
  const id = addById.value.trim()
  if (!id) return
  try {
    await musicApi.add({ netease_id: id, platform: MUSIC_PLATFORM })
    showAddModal.value = false
    addById.value = ''
    musicStore.loadSongs()
  } catch { alert('添加失败') }
}

async function removeSong(id) {
  if (!confirm('确定要删除这首歌吗？')) return
  const removedIndex = musicStore.songs.findIndex(s => s.id === id)
  try {
    await musicApi.remove(id)
    await musicStore.loadSongs()
    // B4: 删除后修正播放索引
    if (removedIndex >= 0) musicStore.handleSongRemoved(removedIndex)
  } catch { /* ignore */ }
}

function playSong(index) { musicStore.play(index) }

const progressPercent = computed(() => {
  if (!Number.isFinite(musicStore.duration) || musicStore.duration <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((musicStore.currentTime / musicStore.duration) * 100)))
})

function onProgressClick(e) {
  const rect = e.currentTarget.getBoundingClientRect()
  const pct = ((e.clientX - rect.left) / rect.width) * 100
  musicStore.seekTo(pct)
}

function seekByPercent(delta) {
  if (!Number.isFinite(musicStore.duration) || musicStore.duration <= 0) return
  musicStore.seekTo(Math.min(100, Math.max(0, progressPercent.value + delta)))
}

function onProgressKeydown(e) {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
    e.preventDefault()
    seekByPercent(-5)
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
    e.preventDefault()
    seekByPercent(5)
  } else if (e.key === 'Home') {
    e.preventDefault()
    seekByPercent(-100)
  } else if (e.key === 'End') {
    e.preventDefault()
    seekByPercent(100)
  }
}

const isUserInteracting = ref(false)
let interactTimeout = null

function onUserInteract() {
  isUserInteracting.value = true
  if (interactTimeout) clearTimeout(interactTimeout)
  interactTimeout = setTimeout(() => {
    isUserInteracting.value = false
    scrollToActiveLyric()
  }, 3000)
}

function scrollToActiveLyric() {
  if (!lyricContainer.value) return
  const el = lyricContainer.value.querySelector('.lyric-active')
  if (!el) return
  const container = lyricContainer.value
  const containerRect = container.getBoundingClientRect()
  const elRect = el.getBoundingClientRect()
  // 当前高亮行相对容器顶部的偏移 + 当前滚动位置 - 居中修正
  const targetScrollTop = container.scrollTop + elRect.top - containerRect.top - container.clientHeight / 2 + el.clientHeight / 2
  container.scrollTo({ top: targetScrollTop, behavior: 'smooth' })
}

// 自动滚动歌词（仅在歌词容器内滚动，不影响页面）
watch(() => musicStore.currentLyricIndex, async (idx) => {
  if (idx < 0) return
  await nextTick()
  if (!isUserInteracting.value) {
    scrollToActiveLyric()
  }
})

// 注入当前播放状态给 AI 上下文
watch(
  () => [musicStore.currentSong, musicStore.isPlaying],
  ([song, isPlaying]) => {
    if (song && isPlaying) {
      contextStore.setPageState(`正在播放：[${musicStore.currentPlatformName}] ${song.title} - ${song.artist}`)
    } else if (song && !isPlaying) {
      contextStore.setPageState(`已暂停播放：[${musicStore.currentPlatformName}] ${song.title} - ${song.artist}`)
    } else {
      contextStore.setPageState('')
    }
  },
  { deep: true, immediate: true }
)

// ===== Cookie 设置 =====
const showCookieModal = ref(false)
const cookieList = ref([])
const cookieSaving = ref(false)

async function loadCookies() {
  try {
    cookieList.value = await configApi.getCookies()
  } catch { cookieList.value = [] }
}

async function saveCookies() {
  cookieSaving.value = true
  try {
    const data = {}
    cookieList.value.forEach(c => {
      // 只有用户输入了新值，才发送给后端更新
      if (c.value && c.value.trim()) {
        data[c.key] = c.value.trim()
      }
    })
    // 如果没有任何更新，直接关闭弹窗
    if (Object.keys(data).length > 0) {
      await configApi.updateCookies(data)
    }
    showCookieModal.value = false
  } catch { /* ignore */ }
  cookieSaving.value = false
}

function openCookieModal() {
  showCookieModal.value = true
  loadCookies()
}

// ===== 首页背景音乐（仅管理员）=====
const showBgmModal = ref(false)
const bgmCurrent = ref(null)
const bgmSaving = ref(false)
const bgmFileInput = ref(null)

async function loadBgm() {
  try {
    const data = await bgmApi.get()
    bgmCurrent.value = data.enabled ? data : null
  } catch { bgmCurrent.value = null }
}

function openBgmModal() {
  showBgmModal.value = true
  loadBgm()
}

// 把歌单里的某首歌设为首页 BGM
async function setBgmFromSong(song) {
  bgmSaving.value = true
  try {
    await bgmApi.set({
      source: 'meting',
      song_id: song.netease_id,
      platform: song.platform || 'netease',
      title: song.title,
      artist: song.artist,
    })
    await loadBgm()
  } catch { /* 错误已由 api 层 Toast */ }
  bgmSaving.value = false
}

// 上传本地音频并直接设为首页 BGM
async function uploadBgmFile(e) {
  const file = e.target.files?.[0]
  if (!file) return
  bgmSaving.value = true
  try {
    const up = await bgmApi.upload(file)
    await bgmApi.set({
      source: 'local',
      audio_key: up.audio_key,
      storage: up.storage,
      title: up.filename.replace(/\.[^.]+$/, ''),
      artist: '本地音乐',
    })
    await loadBgm()
  } catch { /* 错误已由 api 层 Toast */ }
  bgmSaving.value = false
  if (bgmFileInput.value) bgmFileInput.value.value = ''
}

async function clearBgm() {
  if (!confirm('确定关闭首页背景音乐吗？')) return
  bgmSaving.value = true
  try {
    await bgmApi.clear()
    bgmCurrent.value = null
  } catch { /* ignore */ }
  bgmSaving.value = false
}

onMounted(() => musicStore.loadSongs())
</script>

<template>
  <TopBar title="🎵 音乐时光" @back="router.push('/')">
    <button v-if="authStore.isAdmin" class="btn-icon setting-btn" type="button" aria-label="Cookie 设置" @click="openCookieModal" title="Cookie 设置">⚙️</button>
    <button v-if="authStore.isAdmin" class="btn-icon setting-btn" type="button" aria-label="首页背景音乐" @click="openBgmModal" title="首页背景音乐">🏠</button>
    <button v-if="authStore.isAdmin" class="btn-primary add-btn" type="button" @click="showAddModal = true">+ 添加歌曲</button>
  </TopBar>

  <div class="music-container">
    <!-- Player Card -->
    <div class="player-card" v-if="musicStore.currentSong">
      <div class="disc" :class="{ spinning: musicStore.isPlaying }">
        <div class="disc-inner">🎵</div>
      </div>
      <div class="song-info">
        <div class="song-title">{{ musicStore.currentSong.title }}</div>
        <div class="song-artist">{{ musicStore.currentSong.artist }}</div>
        <div class="song-platform">{{ musicStore.currentPlatformName }}</div>
      </div>
      <div class="controls">
        <button class="ctrl-btn" @click="musicStore.prev" title="上一曲">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>
        </button>
        <button class="ctrl-btn play-btn" @click="musicStore.togglePlay">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path v-if="musicStore.isPlaying" d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/>
            <path v-else d="M8 5v14l11-7z"/>
          </svg>
        </button>
        <button class="ctrl-btn" @click="musicStore.next" title="下一曲">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>
        </button>
      </div>
      <div
        class="progress-control"
        role="slider"
        tabindex="0"
        aria-label="播放进度"
        :aria-valuemin="0"
        :aria-valuemax="100"
        :aria-valuenow="progressPercent"
        :aria-valuetext="`${musicStore.fmtTime(musicStore.currentTime)} / ${musicStore.fmtTime(musicStore.duration)}`"
        @click="onProgressClick"
        @keydown="onProgressKeydown"
      >
        <div class="progress-wrap">
          <div class="progress-bar" :style="{ width: (musicStore.duration ? (musicStore.currentTime / musicStore.duration * 100) : 0) + '%' }"></div>
        </div>
      </div>
      <div class="time-row">
        <span>{{ musicStore.fmtTime(musicStore.currentTime) }}</span>
        <span>{{ musicStore.fmtTime(musicStore.duration) }}</span>
      </div>
      <div class="play-error" v-if="musicStore.playError">⚠️ {{ musicStore.playError }}</div>
    </div>

    <!-- Lyrics -->
    <div class="lyrics-card" v-if="musicStore.lyricLines.length" ref="lyricContainer"
         @wheel="onUserInteract" @touchmove="onUserInteract" @mousedown="onUserInteract"
    >
      <p
        v-for="(line, i) in musicStore.lyricLines"
        :key="i"
        class="lyric-line"
        :class="{ 'lyric-active': i === musicStore.currentLyricIndex }"
      >{{ line.text }}</p>
    </div>

    <!-- Song List -->
    <div class="song-list">
      <div
        v-for="(song, i) in musicStore.songs"
        :key="song.id"
        class="song-item"
        :class="{ 'is-playing': i === musicStore.currentIndex }"
        @click="playSong(i)"
      >
        <div class="song-num">{{ i + 1 }}</div>
        <div class="song-meta">
          <div class="song-name">{{ song.title }}</div>
          <div class="song-detail">{{ song.artist }}</div>
        </div>
        <button
          v-if="authStore.isAdmin"
          class="song-del"
          type="button"
          :aria-label="`删除歌曲 ${song.title}`"
          title="删除歌曲"
          @click.stop="removeSong(song.id)"
        >✕</button>
      </div>
    </div>
  </div>

  <!-- Add Modal -->
  <GlassModal v-model="showAddModal" title="🎵 添加歌曲">
    <p class="platform-hint">当前仅支持网易云音乐</p>
    <!-- Search -->
    <div class="search-row">
      <input v-model="searchKeyword" placeholder="搜索歌曲名..." @keydown.enter="searchSongs" />
      <button class="btn-primary" @click="searchSongs" :disabled="searchLoading">搜索</button>
    </div>
    <div class="search-results" v-if="searchResults.length">
      <div
        v-for="r in searchResults"
        :key="r.id"
        class="search-item"
      >
        <div class="sr-meta">
          <div class="sr-title">{{ r.name }}</div>
          <div class="sr-artist">{{ r.artist?.join?.(' / ') || r.artist }}</div>
        </div>
        <button
          class="sr-add-btn"
          type="button"
          :aria-label="`添加歌曲 ${r.name}`"
          title="添加到歌单"
          @click="addSong(r)"
        >+</button>
      </div>
    </div>
    <!-- Or by ID -->
    <div class="divider">或直接输入歌曲 ID</div>
    <div class="search-row">
      <input v-model="addById" placeholder="输入网易云歌曲 ID" />
      <button class="btn-primary" @click="addSongById">添加</button>
    </div>
  </GlassModal>

  <!-- Cookie Settings Modal -->
  <GlassModal v-model="showCookieModal" title="🔑 音乐平台 Cookie">
    <p class="cookie-tip">配置网易云 VIP Cookie 后可播放完整会员歌曲（而非 30 秒试听）</p>
    <div v-for="c in cookieList" :key="c.key" class="cookie-item">
      <label class="cookie-label">{{ c.label }}</label>
      <textarea
        v-model="c.value"
        class="cookie-input"
        :placeholder="c.has_value ? '已配置（输入新值覆盖）' : '粘贴 Cookie 值...'"
        rows="2"
      ></textarea>
    </div>
    <div class="cookie-actions">
      <button class="btn-primary" @click="saveCookies" :disabled="cookieSaving">
        {{ cookieSaving ? '保存中...' : '💾 保存' }}
      </button>
    </div>
    <p class="cookie-help">获取方式：浏览器登录网易云音乐 → F12 → Application → Cookies，复制完整 Cookie</p>
  </GlassModal>

  <!-- 首页背景音乐设置（仅管理员）-->
  <GlassModal v-model="showBgmModal" title="🏠 首页背景音乐">
    <p class="cookie-tip">设置后，任何账号登录进入首页都会自动播放这首音乐</p>

    <div class="bgm-current">
      <template v-if="bgmCurrent">
        <div class="bgm-now">
          <div class="sr-title">{{ bgmCurrent.title || '未命名' }}</div>
          <div class="sr-artist">{{ bgmCurrent.artist }}（{{ bgmCurrent.source === 'local' ? '本地音频' : '在线音乐' }}）</div>
        </div>
        <button
          class="song-del"
          type="button"
          aria-label="关闭首页背景音乐"
          :disabled="bgmSaving"
          title="关闭背景音乐"
          @click="clearBgm"
        >✕</button>
      </template>
      <span v-else class="sr-artist">当前未设置背景音乐</span>
    </div>

    <div class="divider">从歌单中选择</div>
    <div class="search-results" v-if="musicStore.songs.length">
      <div v-for="song in musicStore.songs" :key="song.id" class="search-item">
        <div class="sr-meta">
          <div class="sr-title">{{ song.title }}</div>
          <div class="sr-artist">{{ song.artist }}</div>
        </div>
        <button
          class="sr-add-btn"
          type="button"
          :aria-label="`将 ${song.title} 设为首页背景音乐`"
          :disabled="bgmSaving"
          title="设为首页背景音乐"
          @click="setBgmFromSong(song)"
        >✓</button>
      </div>
    </div>
    <p v-else class="cookie-help">歌单还是空的，先去添加歌曲，或直接上传本地音频</p>

    <div class="divider">或上传本地音频</div>
    <input
      ref="bgmFileInput"
      type="file"
      accept=".mp3,.m4a,.aac,.wav,audio/mpeg,audio/mp4,audio/aac,audio/wav"
      class="bgm-file"
      :disabled="bgmSaving"
      @change="uploadBgmFile"
    />
    <p class="cookie-help">支持 mp3/m4a/aac/wav，单文件不超过 30MB</p>
  </GlassModal>
</template>

<style scoped>
.add-btn { margin-left: auto; font-size: 14px; padding: 8px 18px; }

.music-container { max-width: 600px; margin: 0 auto; padding: var(--page-pad-top) var(--page-pad-x) var(--page-pad-bottom); }

.player-card {
  background: var(--glass-bg); backdrop-filter: blur(26px);
  border: 1px solid var(--glass-border); border-radius: 24px;
  padding: 30px; text-align: center; margin-bottom: 24px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.3);
}

.disc {
  width: 100px; height: 100px; border-radius: 50%; margin: 0 auto 16px;
  background: linear-gradient(135deg, rgba(255, 107, 157, 0.3), rgba(196, 69, 105, 0.3));
  border: 3px solid rgba(255, 255, 255, 0.15);
  display: flex; align-items: center; justify-content: center;
}

.disc.spinning { animation: spin 8s linear infinite; }
.disc-inner { font-size: 36px; }

.song-title { font-size: 20px; font-weight: 700; margin-bottom: 4px; }
.song-artist { font-size: 14px; color: var(--text-secondary); }
.song-platform { font-size: 12px; color: var(--accent); margin-top: 4px; }

.controls { display: flex; justify-content: center; align-items: center; gap: 16px; margin: 24px 0; }
.ctrl-btn {
  width: 48px; height: 48px; border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.18);
  background: rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: #fff; cursor: pointer;
  transition: all 0.2s ease;
  display: flex; align-items: center; justify-content: center;
}
.ctrl-btn svg { width: 20px; height: 20px; }
.ctrl-btn:hover { background: rgba(255, 255, 255, 0.18); border-color: rgba(255,255,255,0.35); transform: scale(1.1); }
.ctrl-btn:active { transform: scale(0.96); }
.play-btn {
  width: 64px; height: 64px;
  background: linear-gradient(135deg, var(--primary), #c44569);
  border: none;
  box-shadow: 0 6px 24px rgba(255, 107, 157, 0.5);
}
.play-btn svg { width: 26px; height: 26px; }
.play-btn:hover { transform: scale(1.12); box-shadow: 0 8px 32px rgba(255, 107, 157, 0.7); }
.play-btn:active { transform: scale(0.96); }

.progress-control {
  width: 100%;
  height: var(--touch-min);
  border-radius: 12px;
  display: flex;
  align-items: center;
  cursor: pointer;
  touch-action: manipulation;
  outline: none;
}
.progress-control:focus-visible {
  box-shadow: 0 0 0 3px rgba(255, 107, 157, 0.4);
}
.progress-wrap {
  width: 100%;
  height: 6px;
  border-radius: 3px;
  background: rgba(255, 255, 255, 0.1);
  pointer-events: none;
}
.progress-bar { height: 100%; border-radius: 3px; background: linear-gradient(90deg, var(--primary), var(--accent)); transition: width 0.1s; }
.time-row { display: flex; justify-content: space-between; font-size: 12px; color: var(--text-secondary); }
.play-error { margin-top: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(255, 80, 80, 0.15); color: #ff6b6b; font-size: 13px; text-align: center; }

/* Lyrics */
.lyrics-card {
  background: var(--glass-bg); backdrop-filter: blur(20px);
  border: 1px solid var(--glass-border); border-radius: 20px;
  padding: 24px; margin-bottom: 24px; max-height: 300px; overflow-y: auto;
  text-align: center;
}

/* 定制歌词滚动条：霓虹流光悬浮式 */
.lyrics-card::-webkit-scrollbar {
  width: 8px;
}
.lyrics-card::-webkit-scrollbar-track {
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
}
.lyrics-card::-webkit-scrollbar-thumb {
  background: linear-gradient(180deg, var(--primary), var(--accent));
  border-radius: 8px;
  box-shadow: 0 0 8px rgba(255, 107, 157, 0.5);
}
.lyrics-card::-webkit-scrollbar-thumb:hover {
  filter: brightness(1.15);
}

.lyric-line { padding: 8px; font-size: 14px; color: rgba(255, 255, 255, 0.4); transition: all 0.3s; }
.lyric-active { color: var(--accent); font-size: 16px; font-weight: 600; transform: scale(1.05); }

/* Song List */
.song-list { display: flex; flex-direction: column; gap: 8px; }
.song-item {
  display: flex; align-items: center; gap: 14px; padding: 14px 16px;
  border-radius: 14px; background: var(--glass-bg); backdrop-filter: blur(16px);
  border: 1px solid var(--glass-border); cursor: pointer; transition: all 0.2s;
}
.song-item:hover { background: rgba(255, 255, 255, 0.12); }
.song-item.is-playing { border-color: var(--primary); box-shadow: 0 0 12px rgba(255, 107, 157, 0.2); }
.song-num { width: 24px; text-align: center; font-size: 13px; color: var(--text-secondary); }
.song-meta { flex: 1; }
.song-name { font-size: 15px; font-weight: 600; }
.song-detail { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
.song-del { width: var(--touch-min); height: var(--touch-min); border-radius: 50%; border: none; background: transparent; color: rgba(255, 255, 255, 0.3); font-size: 14px; cursor: pointer; opacity: 0; transition: all 0.2s; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.song-item:hover .song-del { opacity: 1; }
@media (hover: none) { .song-del { opacity: 0.6; } }
.song-del:hover { background: rgba(255, 80, 80, 0.25); color: #fff; }

/* Modal content */
.platform-hint { margin: 0 0 12px; font-size: 12px; color: var(--text-secondary); text-align: center; }
.search-row { display: flex; gap: 8px; margin-bottom: 12px; }
.search-row input { flex: 1; padding: 10px 14px; border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.06); color: #fff; font-size: 14px; outline: none; }
.search-row input:focus { border-color: var(--primary); }
.search-row .btn-primary { padding: 10px 18px; }
.search-results { max-height: 200px; overflow-y: auto; margin-bottom: 16px; }
.search-item { padding: 10px 14px; border-radius: 10px; display: flex; align-items: center; gap: 10px; transition: background 0.15s; }
.search-item:hover { background: rgba(255, 255, 255, 0.08); }
.sr-meta { flex: 1; min-width: 0; }
.sr-title { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sr-artist { font-size: 12px; color: var(--text-secondary); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sr-add-btn {
  width: var(--touch-min); height: var(--touch-min); border-radius: 50%; border: 1px solid rgba(255,255,255,0.2);
  background: rgba(255,255,255,0.08); color: #fff; font-size: 18px;
  cursor: pointer; display: flex; align-items: center; justify-content: center;
  transition: all 0.2s; flex-shrink: 0;
}
.sr-add-btn:hover { background: var(--primary); border-color: var(--primary); transform: scale(1.1); }
.divider { text-align: center; font-size: 12px; color: rgba(255, 255, 255, 0.35); margin: 16px 0; position: relative; }
.divider::before, .divider::after { content: ''; position: absolute; top: 50%; width: 30%; height: 1px; background: rgba(255, 255, 255, 0.1); }
.divider::before { left: 0; }
.divider::after { right: 0; }

/* Setting button */
.setting-btn {
  margin-left: auto;
  width: var(--touch-min);
  height: var(--touch-min);
  padding: 0;
  background: transparent;
  border: none;
  font-size: 20px;
  cursor: pointer;
  transition: transform 0.2s;
  flex-shrink: 0;
}
.setting-btn:hover { transform: rotate(45deg); }

/* Cookie Modal */
.cookie-tip { font-size: 13px; color: var(--text-secondary); margin-bottom: 16px; text-align: center; }
.cookie-item { margin-bottom: 14px; }
.cookie-label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; color: var(--accent); }
.cookie-input {
  width: 100%; padding: 10px 12px; border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.15); background: rgba(255, 255, 255, 0.06);
  color: #fff; font-size: 12px; font-family: monospace; resize: vertical; outline: none;
  box-sizing: border-box;
}
.cookie-input:focus { border-color: var(--primary); }
.cookie-actions { text-align: center; margin: 16px 0 8px; }
.cookie-actions .btn-primary { padding: 10px 32px; }
.cookie-help { font-size: 11px; color: rgba(255, 255, 255, 0.3); text-align: center; margin-top: 8px; }

.bgm-current {
  display: flex; align-items: center; gap: 12px;
  padding: 12px 14px; border-radius: 14px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid var(--glass-border);
}
.bgm-now { flex: 1; min-width: 0; text-align: left; }
.bgm-file {
  width: 100%; font-size: 13px; color: var(--text-secondary);
  padding: 10px; border-radius: 12px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px dashed var(--glass-border);
}

@media (max-width: 720px) {
  .player-card {
    padding: 20px 16px;
    border-radius: 20px;
  }

  .disc {
    width: 80px;
    height: 80px;
    margin-bottom: 12px;
  }

  .disc-inner {
    font-size: 28px;
  }

  .song-title {
    font-size: 17px;
  }

  .controls {
    gap: 16px;
    margin: 16px 0;
  }

  .ctrl-btn {
    width: var(--touch-min);
    height: var(--touch-min);
    font-size: 16px;
  }

  .play-btn {
    width: 56px;
    height: 56px;
    font-size: 20px;
  }

  .song-item {
    padding: 12px 14px;
    gap: 10px;
  }

  .song-name {
    font-size: 14px;
  }

  .song-del {
    opacity: 0.5;
  }

  .add-btn {
    font-size: 13px;
    padding: 6px 14px;
  }

  .setting-btn {
    font-size: 18px;
  }

  .search-row .btn-primary {
    padding: 10px 14px;
    font-size: 13px;
  }

  .cookie-input {
    font-size: 11px;
  }
}
</style>
