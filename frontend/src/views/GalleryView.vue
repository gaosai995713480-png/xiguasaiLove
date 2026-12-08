<script setup>
import { computed, reactive, ref, onMounted, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import TopBar from '../components/TopBar.vue'
import GlassModal from '../components/GlassModal.vue'
import GalleryIcon from '../components/GalleryIcon.vue'
import UploadNoticeStack from '../components/UploadNoticeStack.vue'
import { photoApi, galleryApi } from '../api'
import { useContextStore } from '../stores/context'
import { photoDay } from '../utils/dayDate'
import {
  confirmUploadedPhoto,
  photoNameKey,
  photoNamesFromPayload,
} from '../utils/galleryUpload'
import { normalizeImageForUpload } from '../utils/imageUpload'

const contextStore = useContextStore()

const router = useRouter()
const photos = ref([])
const currentIndex = ref(0)
const lightboxActive = ref(false)
const actionError = ref('')
const actionNotice = ref('')
const page = ref(1)
const pageSize = ref(24)
const total = ref(0)
const albums = ref([])
const albumFilter = ref('')
const searchKeyword = ref('')
const sortOrder = ref('time_desc')
const selectionMode = ref(false)
const selectedFilenames = ref([])
const uploading = ref(false)
const uploadProgress = ref('')
const uploadNotices = ref([])
const editModalVisible = ref(false)
const editingPhoto = ref(null)
const editForm = reactive({
  description: '',
  album_category: 'default',
})
const UPLOAD_RECONCILE_NAME_LIMIT = 200
const UPLOAD_RECONCILE_QUERY_TIMEOUT_MS = 5_000
let uploadNoticeSeq = 0

const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
const selectedCount = computed(() => selectedFilenames.value.length)
const allVisibleSelected = computed(() => (
  photos.value.length > 0
  && photos.value.every(photo => selectedFilenames.value.includes(photo.filename))
))

// ===== 密码锁 =====
const STORAGE_KEY = 'gallery_unlocked'
const unlocked = ref(sessionStorage.getItem(STORAGE_KEY) === '1')
const lockPassword = ref('')
const lockError = ref('')
const lockLoading = ref(false)

async function verifyPassword() {
  if (!lockPassword.value.trim()) return
  lockLoading.value = true
  lockError.value = ''
  try {
    const data = await galleryApi.verify(lockPassword.value)
    if (data.ok) {
      unlocked.value = true
      sessionStorage.setItem(STORAGE_KEY, '1')
      await loadPhotos()
    } else {
      lockError.value = data.error || '密码错误'
    }
  } catch {
    lockError.value = '验证失败，请重试'
  } finally {
    lockLoading.value = false
  }
}

function onLockKeydown(e) {
  if (e.key === 'Enter') verifyPassword()
}

// ===== 画廊 =====
function updateGalleryContext() {
  if (lightboxActive.value) {
    const photo = photos.value[currentIndex.value]
    if (photo) {
      contextStore.setPageState(`正在大图预览相片，上传时间: ${photo.created_at || '未知'}`)
    }
  } else {
    contextStore.setPageState(`正在浏览相册列表，共 ${total.value} 张照片`)
  }
}

function normalizePhotoPayload(payload) {
  if (Array.isArray(payload)) {
    return {
      items: payload,
      total: payload.length,
      page: 1,
      page_size: payload.length || pageSize.value,
      albums: [],
    }
  }
  const items = Array.isArray(payload?.items) ? payload.items : []
  return {
    items,
    total: Number(payload?.total) || items.length,
    page: Number(payload?.page) || page.value,
    page_size: Number(payload?.page_size) || pageSize.value,
    albums: Array.isArray(payload?.albums) ? payload.albums : [],
  }
}

async function loadPhotos({ resetPage = false } = {}) {
  if (resetPage) page.value = 1
  try {
    const payload = await photoApi.page({
      page: page.value,
      page_size: pageSize.value,
      album: albumFilter.value,
      q: searchKeyword.value.trim(),
      sort: sortOrder.value,
    })
    const data = normalizePhotoPayload(payload)
    photos.value = data.items
    total.value = data.total
    pageSize.value = data.page_size
    albums.value = data.albums
    actionError.value = ''
    const maxPage = Math.max(1, Math.ceil(total.value / pageSize.value))
    if (page.value > maxPage) {
      page.value = maxPage
      return loadPhotos()
    }
    updateGalleryContext()
  } catch (e) {
    photos.value = []
    total.value = 0
    const message = e?.message || '照片加载失败'
    if (message === '画廊未解锁') {
      unlocked.value = false
      sessionStorage.removeItem(STORAGE_KEY)
      lockError.value = '画廊已锁定，请重新输入密码'
      return
    }
    actionError.value = message
  }
}

function albumLabel(name) {
  return name === 'default' ? '未分类' : (name || '未分类')
}

function applyFilters() {
  page.value = 1
  selectedFilenames.value = []
  loadPhotos()
}

function clearFilters() {
  albumFilter.value = ''
  searchKeyword.value = ''
  applyFilters()
}

function goToPage(nextPage) {
  const target = Math.min(pageCount.value, Math.max(1, nextPage))
  if (target === page.value) return
  page.value = target
  selectedFilenames.value = []
  loadPhotos()
}

function toggleSelectionMode() {
  selectionMode.value = !selectionMode.value
  if (!selectionMode.value) selectedFilenames.value = []
}

function toggleSelected(filename) {
  if (selectedFilenames.value.includes(filename)) {
    selectedFilenames.value = selectedFilenames.value.filter(name => name !== filename)
  } else {
    selectedFilenames.value = [...selectedFilenames.value, filename]
  }
}

function selectAllVisible() {
  if (allVisibleSelected.value) {
    selectedFilenames.value = []
    return
  }
  selectedFilenames.value = photos.value.map(photo => photo.filename)
}

function openLightbox(index) {
  if (selectionMode.value) {
    const photo = photos.value[index]
    if (photo) toggleSelected(photo.filename)
    return
  }
  currentIndex.value = index
  lightboxActive.value = true
  document.body.style.overflow = 'hidden'
  updateGalleryContext()
}

function goPhotoDay(photo) {
  const date = photoDay(photo?.created_at)
  if (date) router.push(`/day/${date}`)
}

function closeLightbox() {
  lightboxActive.value = false
  document.body.style.overflow = ''
  updateGalleryContext()
}

function navigate(dir) {
  if (!photos.value.length) return
  currentIndex.value = (currentIndex.value + dir + photos.value.length) % photos.value.length
  updateGalleryContext()
}

function onKeydown(e) {
  if (!lightboxActive.value) return
  if (e.key === 'Escape') closeLightbox()
  if (e.key === 'ArrowLeft') navigate(-1)
  if (e.key === 'ArrowRight') navigate(1)
}

// Touch swipe：只响应从始至终的单指横向手势。
let touchGesture = null
function onTouchStart(e) {
  if (e.touches?.length !== 1) {
    touchGesture = null
    return
  }
  touchGesture = {
    x: e.touches[0].clientX,
    y: e.touches[0].clientY,
  }
}

function onTouchEnd(e) {
  if (!touchGesture || e.changedTouches?.length !== 1) {
    touchGesture = null
    return
  }
  const touch = e.changedTouches[0]
  const dx = touch.clientX - touchGesture.x
  const dy = touch.clientY - touchGesture.y
  touchGesture = null

  const isHorizontal = Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.25
  if (isHorizontal) navigate(dx > 0 ? -1 : 1)
}

function onTouchCancel() {
  touchGesture = null
}

// ===== 删除 =====
const deleting = ref(false)
async function handleDelete() {
  const photo = photos.value[currentIndex.value]
  if (!photo) return
  if (!confirm(`确定要永久删除这张照片吗？\n${photo.filename}`)) return
  deleting.value = true
  try {
    await photoApi.delete(photo.filename)
    selectedFilenames.value = selectedFilenames.value.filter(name => name !== photo.filename)
    closeLightbox()
    await loadPhotos()
    actionNotice.value = '照片已删除'
  } catch (e) {
    actionError.value = e?.message || '删除失败'
  } finally {
    deleting.value = false
  }
}

// ===== 上传/导入 =====
const uploadInput = ref(null)
const importInput = ref(null)

function addUploadNotice(notice) {
  const id = ++uploadNoticeSeq
  if (uploadNotices.value.length >= 3) uploadNotices.value.shift()
  uploadNotices.value.push({ id, ...notice })
  return id
}

function updateUploadNotice(id, patch) {
  const notice = uploadNotices.value.find(item => item.id === id)
  if (notice) Object.assign(notice, patch)
}

function dismissUploadNotice(id) {
  uploadNotices.value = uploadNotices.value.filter(item => item.id !== id)
}

function handleUploadNoticeAction(id) {
  dismissUploadNotice(id)
  sortOrder.value = 'time_desc'
  page.value = 1
  selectedFilenames.value = []
  loadPhotos()
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

async function loadUploadBaseline() {
  try {
    const payload = await listRecentPhotoNames()
    return photoNamesFromPayload(payload)
  } catch (error) {
    console.warn('建立上传对账基线失败，异常时将提示手动刷新相册', error)
    return null
  }
}

function listRecentPhotoNames() {
  return photoApi.names({
    limit: UPLOAD_RECONCILE_NAME_LIMIT,
  }, {
    timeoutMs: UPLOAD_RECONCILE_QUERY_TIMEOUT_MS,
    timeoutMessage: '核对上传结果超时',
    suppressErrorToast: true,
  })
}

async function handleUpload(e) {
  const files = [...(e.target.files || [])]
  if (!files || !files.length) return
  uploading.value = true
  actionError.value = ''
  actionNotice.value = ''
  uploadProgress.value = ''
  let uploadedCount = 0
  let reconciledCount = 0
  const failures = []
  const uncertain = []
  const progressNoticeId = addUploadNotice({
    type: 'progress',
    title: `正在准备上传 ${files.length} 张`,
    detail: '正在读取相册，用于核对上传结果',
    progress: 0,
  })
  const knownPhotoNames = await loadUploadBaseline()
  try {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]
      uploadProgress.value = `${index + 1}/${files.length}`
      updateUploadNotice(progressNoticeId, {
        title: `正在上传 ${index + 1}/${files.length} 张`,
        detail: `正在处理 ${file.name}`,
        progress: Math.round((index / files.length) * 100),
      })
      let uploadName = file.name
      try {
        const uploadFile = await normalizeImageForUpload(file)
        uploadName = uploadFile.name
        updateUploadNotice(progressNoticeId, {
          detail: `正在上传 ${uploadFile.name}`,
        })
        const result = await photoApi.upload(uploadFile, uploadFile.name)
        uploadedCount += 1
        if (result?.name) {
          knownPhotoNames?.add(photoNameKey(result.name))
        }
      } catch (error) {
        if (error?.isUploadUncertain) {
          updateUploadNotice(progressNoticeId, {
            title: `正在核对 ${index + 1}/${files.length} 张`,
            detail: `服务器可能已保存 ${uploadName}，正在确认结果`,
          })
          const confirmed = await confirmUploadedPhoto({
            uploadName,
            knownNames: knownPhotoNames,
            listPhotos: listRecentPhotoNames,
          })
          if (confirmed) {
            uploadedCount += 1
            reconciledCount += 1
            knownPhotoNames?.add(photoNameKey(confirmed.filename))
          } else {
            uncertain.push(`${file.name}: ${error.message || '上传结果未确认'}`)
          }
        } else {
          failures.push(`${file.name}: ${error?.message || '上传失败'}`)
        }
      }
      updateUploadNotice(progressNoticeId, {
        progress: Math.round(((index + 1) / files.length) * 100),
      })
    }
  }
  finally {
    dismissUploadNotice(progressNoticeId)
    if (failures.length || uncertain.length) {
      actionError.value = [...failures, ...uncertain].join('；')
    }
    uploading.value = false
    uploadProgress.value = ''
    if (uploadInput.value) uploadInput.value.value = ''
  }

  if (uploadedCount || uncertain.length) {
    const issueCount = failures.length + uncertain.length
    let title = uploadedCount
      ? `${uploadedCount} 张照片上传成功`
      : '上传结果未确认'
    if (uploadedCount && failures.length && uncertain.length) {
      title = `上传完成：成功 ${uploadedCount} 张，失败 ${failures.length} 张，结果未确认 ${uncertain.length} 张`
    } else if (uploadedCount && failures.length) {
      title = `上传完成：成功 ${uploadedCount} 张，失败 ${failures.length} 张`
    } else if (uploadedCount && uncertain.length) {
      title = `上传完成：成功 ${uploadedCount} 张，结果未确认 ${uncertain.length} 张`
    }
    addUploadNotice({
      type: issueCount ? 'warning' : 'success',
      title,
      detail: uncertain.length
        ? '已自动核对服务器但暂未查到，请刷新相册确认后再重试'
        : failures.length
          ? failures[0]
          : reconciledCount
            ? `已自动核对服务器，${reconciledCount} 张照片已保存`
            : '已加入相册',
      progress: 100,
      progressLabel: '上传完成',
      actionLabel: '查看',
    })
    page.value = 1
    void loadPhotos()
  } else {
    addUploadNotice({
      type: 'error',
      title: '照片上传失败',
      detail: failures[0] || '请稍后重试',
    })
  }
}

async function handleImport(e) {
  const file = e.target.files?.[0]
  if (!file) return
  uploading.value = true
  actionError.value = ''
  const progressNoticeId = addUploadNotice({
    type: 'progress',
    title: '正在导入照片...',
    detail: file.name,
  })
  try {
    const result = await photoApi.importZip(file)
    const saved = Number(result?.saved) || 0
    const skipped = Number(result?.skipped) || 0
    dismissUploadNotice(progressNoticeId)
    if (saved > 0) {
      addUploadNotice({
        type: skipped ? 'warning' : 'success',
        title: `导入完成：成功 ${saved} 张`,
        detail: skipped ? `跳过 ${skipped} 个非图片文件` : '已加入相册',
        progress: 100,
        progressLabel: '导入完成',
        actionLabel: '查看',
      })
      page.value = 1
      void loadPhotos()
    } else {
      addUploadNotice({
        type: 'warning',
        title: 'ZIP 中没有可导入的图片',
        detail: skipped ? `已跳过 ${skipped} 个非图片文件` : '请检查压缩包内容',
      })
    }
  } catch (e) {
    dismissUploadNotice(progressNoticeId)
    actionError.value = e?.message || '导入失败'
    addUploadNotice({
      type: 'error',
      title: '照片导入失败',
      detail: e?.message || '请稍后重试',
    })
  }
  finally {
    dismissUploadNotice(progressNoticeId)
    uploading.value = false
    if (importInput.value) importInput.value.value = ''
  }
}

function openEditPhoto(photo) {
  editingPhoto.value = photo
  editForm.description = photo.description || ''
  editForm.album_category = photo.album_category || 'default'
  editModalVisible.value = true
}

async function savePhotoMeta() {
  if (!editingPhoto.value) return
  try {
    await photoApi.update(editingPhoto.value.filename, {
      description: editForm.description,
      album_category: editForm.album_category,
    })
    editModalVisible.value = false
    editingPhoto.value = null
    await loadPhotos()
    if (lightboxActive.value) closeLightbox()
    actionNotice.value = '照片信息已更新'
  } catch (e) {
    actionError.value = e?.message || '照片信息更新失败'
  }
}

async function bulkDeleteSelected() {
  const filenames = [...selectedFilenames.value]
  if (!filenames.length) return
  if (!confirm(`确定要永久删除选中的 ${filenames.length} 张照片吗？`)) return
  deleting.value = true
  try {
    const result = await photoApi.bulkDelete(filenames)
    const problems = [...(result?.not_found || []), ...(result?.failed || [])]
    selectedFilenames.value = []
    selectionMode.value = false
    await loadPhotos()
    actionNotice.value = `已删除 ${result?.deleted?.length || 0} 张照片`
    if (problems.length) actionError.value = `有 ${problems.length} 张照片未删除`
  } catch (e) {
    actionError.value = e?.message || '批量删除失败'
  } finally {
    deleting.value = false
  }
}

function downloadUrl(filename) {
  return photoApi.downloadUrl(filename)
}

onMounted(() => {
  if (unlocked.value) loadPhotos()
  document.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <!-- 密码锁遮罩 -->
  <div v-if="!unlocked" class="lock-screen">
    <div class="lock-card">
      <div class="lock-icon">🔒</div>
      <h2 class="lock-title">这里是私密空间</h2>
      <p class="lock-hint">请输入画廊密码以继续</p>
      <div class="lock-input-wrap">
        <input
          v-model="lockPassword"
          type="password"
          class="lock-input"
          placeholder="请输入密码"
          autofocus
          @keydown="onLockKeydown"
        />
      </div>
      <p v-if="lockError" class="lock-error">{{ lockError }}</p>
      <button
        class="lock-btn"
        :disabled="lockLoading || !lockPassword.trim()"
        @click="verifyPassword"
      >
        {{ lockLoading ? '验证中...' : '解锁' }}
      </button>
      <button class="lock-back" @click="router.push('/')">← 返回首页</button>
    </div>
  </div>

  <!-- 画廊主体 -->
  <template v-else>
    <UploadNoticeStack
      :notices="uploadNotices"
      @dismiss="dismissUploadNotice"
      @action="handleUploadNoticeAction"
    />

    <TopBar title="💕 心动画廊" @back="router.push('/')">
      <input ref="uploadInput" type="file" accept="image/*,.heic,.heif" multiple hidden @change="handleUpload" />
      <input ref="importInput" type="file" accept=".zip" hidden @change="handleImport" />
      <div class="gallery-top-actions" role="group" aria-label="照片操作">
        <button
          class="gallery-action-btn has-label is-primary"
          type="button"
          aria-label="上传照片"
          :disabled="uploading"
          @click="uploadInput?.click()"
        >
          <GalleryIcon name="upload" />
          <span class="gallery-action-label">{{ uploading && uploadProgress ? `上传 ${uploadProgress}` : '上传' }}</span>
        </button>
        <button
          class="gallery-action-btn has-label"
          type="button"
          aria-label="导入 ZIP"
          :disabled="uploading"
          @click="importInput?.click()"
        >
          <GalleryIcon name="folder-up" />
          <span class="gallery-action-label">导入</span>
        </button>
        <button
          class="gallery-action-btn is-icon"
          :class="{ 'is-active': selectionMode }"
          type="button"
          :aria-label="selectionMode ? '退出照片管理' : '管理照片'"
          :aria-pressed="selectionMode ? 'true' : 'false'"
          :title="selectionMode ? '退出照片管理' : '管理照片'"
          @click="toggleSelectionMode"
        >
          <GalleryIcon name="sliders" />
        </button>
      </div>
      <span class="photo-count">{{ total ? `共 ${total} 张` : '' }}</span>
    </TopBar>

    <p class="upload-hint">
      解锁画廊后即可上传、编辑和删除照片；支持手机相册多选，iPhone HEIC 会自动转换为 JPG。
    </p>

    <div class="gallery-toolbar" role="toolbar" aria-label="相册筛选与排序">
      <label class="gallery-search-shell">
        <GalleryIcon name="search" />
        <input
          v-model="searchKeyword"
          type="search"
          class="gallery-search"
          placeholder="搜索照片"
          aria-label="搜索照片"
          @change="applyFilters"
          @keydown.enter="applyFilters"
        />
      </label>
      <label class="gallery-select-shell">
        <select v-model="albumFilter" class="gallery-select" aria-label="按相册筛选" @change="applyFilters">
          <option value="">全部相册</option>
          <option v-for="album in albums" :key="album.name" :value="album.name">
            {{ albumLabel(album.name) }}（{{ album.count }}）
          </option>
        </select>
        <GalleryIcon name="chevron-down" />
      </label>
      <label class="gallery-select-shell">
        <select v-model="sortOrder" class="gallery-select" aria-label="照片排序" @change="applyFilters">
          <option value="time_desc">最新上传</option>
          <option value="time_asc">最早上传</option>
          <option value="filename">文件名</option>
        </select>
        <GalleryIcon name="chevron-down" />
      </label>
      <button
        v-if="albumFilter || searchKeyword"
        class="gallery-clear-btn"
        type="button"
        @click="clearFilters"
      >清除</button>
    </div>

    <div v-if="selectionMode" class="manage-bar" role="toolbar" aria-label="照片批量操作">
      <span class="manage-summary">已选 {{ selectedCount }} 张</span>
      <button class="gallery-action-btn" type="button" @click="selectAllVisible">
        <GalleryIcon name="check-square" />
        <span>{{ allVisibleSelected ? '取消全选' : '全选本页' }}</span>
      </button>
      <button
        class="gallery-action-btn is-danger"
        type="button"
        :disabled="!selectedCount || deleting"
        @click="bulkDeleteSelected"
      >
        <GalleryIcon name="trash" />
        <span>删除选中（{{ selectedCount }}）</span>
      </button>
    </div>

    <p v-if="actionError" class="gallery-error">{{ actionError }}</p>
    <p v-if="actionNotice" class="gallery-notice" role="status">{{ actionNotice }}</p>

    <div class="gallery" v-if="photos.length">
      <div
        v-for="(photo, i) in photos"
        :key="photo.id || i"
        class="gallery-item"
        :class="{ 'is-selected': selectedFilenames.includes(photo.filename) }"
        @click="openLightbox(i)"
      >
        <span
          v-if="selectionMode"
          class="select-badge"
          :class="{ 'is-selected': selectedFilenames.includes(photo.filename) }"
          aria-hidden="true"
        >{{ selectedFilenames.includes(photo.filename) ? '✓' : '' }}</span>
        <button
          v-if="!selectionMode"
          class="photo-edit-btn"
          type="button"
          :aria-label="`编辑照片 ${photo.filename}`"
          title="编辑照片信息"
          @click.stop="openEditPhoto(photo)"
        ><GalleryIcon name="pencil" /></button>
        <img :src="photo.thumbnail_url || photo.url" :alt="photo.description || `照片 ${i + 1}`" loading="lazy" />
        <div class="photo-info" v-if="photo.description || photo.created_at || photo.album_category">
          <button
            v-if="photoDay(photo.created_at)"
            class="photo-date"
            type="button"
            :aria-label="`查看 ${photoDay(photo.created_at)} 这一天的记录`"
            @click.stop="goPhotoDay(photo)"
          >📅 {{ photoDay(photo.created_at) }}</button>
          <span v-if="photo.album_category" class="album-tag">{{ albumLabel(photo.album_category) }}</span>
          <p class="photo-desc" v-if="photo.description">{{ photo.description }}</p>
        </div>
      </div>
    </div>

    <div class="empty-state" v-else>还没有照片哦，快去上传吧 📸</div>

    <div class="pagination" v-if="pageCount > 1">
      <button class="gallery-action-btn" type="button" :disabled="page <= 1" @click="goToPage(page - 1)">上一页</button>
      <span>第 {{ page }} / {{ pageCount }} 页</span>
      <button class="gallery-action-btn" type="button" :disabled="page >= pageCount" @click="goToPage(page + 1)">下一页</button>
    </div>

    <!-- Lightbox -->
    <Teleport to="body">
      <div class="lightbox" :class="{ 'is-active': lightboxActive }" @click.self="closeLightbox">
        <button class="lightbox-close" @click="closeLightbox">✕</button>
        <button class="lightbox-nav lightbox-prev" @click="navigate(-1)">‹</button>
        <div class="lightbox-content" v-if="photos.length">
          <img
            :key="currentIndex"
            :src="photos[currentIndex]?.url"
            :alt="photos[currentIndex]?.description || '大图'"
            @touchstart="onTouchStart"
            @touchend="onTouchEnd"
            @touchcancel="onTouchCancel"
          />
          <div
            v-if="photos[currentIndex]?.description || photos[currentIndex]?.created_at"
            class="lightbox-caption"
            tabindex="0"
            aria-label="照片说明，可滚动查看"
          >
            <span class="caption-date" v-if="photos[currentIndex]?.created_at">{{ photos[currentIndex].created_at }}</span>
            <p class="caption-desc" v-if="photos[currentIndex]?.description">{{ photos[currentIndex].description }}</p>
          </div>
        </div>
        <button class="lightbox-nav lightbox-next" @click="navigate(1)">›</button>
        <div class="lightbox-bottom">
          <div class="lightbox-counter">{{ currentIndex + 1 }} / {{ photos.length }}</div>
          <a
            v-if="photos[currentIndex]"
            class="lightbox-download"
            :href="downloadUrl(photos[currentIndex].filename)"
            download
          >
            <GalleryIcon name="download" />
            <span>下载原图</span>
          </a>
          <button
            v-if="photoDay(photos[currentIndex]?.created_at)"
            class="lightbox-day"
            @click.stop="goPhotoDay(photos[currentIndex])"
          >
            <GalleryIcon name="calendar" />
            <span>这一天</span>
          </button>
          <button
            v-if="photos[currentIndex]"
            class="lightbox-edit"
            @click.stop="openEditPhoto(photos[currentIndex])"
          >
            <GalleryIcon name="pencil" />
            <span>编辑</span>
          </button>
          <button
            v-if="photos[currentIndex]"
            class="lightbox-delete"
            :disabled="deleting"
            @click.stop="handleDelete"
          >
            <GalleryIcon name="trash" />
            <span>{{ deleting ? '删除中...' : '删除' }}</span>
          </button>
        </div>
      </div>
    </Teleport>

    <GlassModal v-model="editModalVisible" title="✏️ 编辑照片信息">
      <div class="photo-edit-form">
        <label>
          <span>照片说明</span>
          <textarea
            v-model="editForm.description"
            rows="4"
            maxlength="10000"
            placeholder="写下这张照片的故事..."
          ></textarea>
        </label>
        <label>
          <span>相册分类</span>
          <input
            v-model="editForm.album_category"
            type="text"
            maxlength="100"
            list="gallery-album-options"
            placeholder="例如：旅行、日常"
          />
          <datalist id="gallery-album-options">
            <option v-for="album in albums" :key="album.name" :value="album.name">{{ albumLabel(album.name) }}</option>
          </datalist>
        </label>
        <div class="photo-edit-actions">
          <button class="gallery-action-btn" type="button" @click="editModalVisible = false">取消</button>
          <button class="btn-primary" type="button" @click="savePhotoMeta">保存</button>
        </div>
      </div>
    </GlassModal>
  </template>
</template>

<style scoped>
/* ===== 密码锁 ===== */
.lock-screen {
  position: fixed;
  inset: 0;
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  background: linear-gradient(135deg, #0a0a1a 0%, #1a1035 50%, #0d0d2b 100%);
}

.lock-card {
  width: 92%;
  max-width: 380px;
  background: rgba(30, 30, 55, 0.85);
  backdrop-filter: blur(40px);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 28px;
  padding: 48px 32px 36px;
  text-align: center;
  animation: lockCardIn 0.5s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes lockCardIn {
  from { opacity: 0; transform: scale(0.92) translateY(20px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

.lock-icon {
  font-size: 56px;
  margin-bottom: 16px;
  animation: lockPulse 2s ease-in-out infinite;
}

@keyframes lockPulse {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.08); }
}

.lock-title {
  font-size: 22px;
  font-weight: 700;
  margin-bottom: 8px;
  background: linear-gradient(135deg, #ff6b9d, #c084fc);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
  background-clip: text;
}

.lock-hint {
  font-size: 14px;
  color: rgba(255, 255, 255, 0.45);
  margin-bottom: 28px;
}

.lock-input-wrap {
  margin-bottom: 12px;
}

.lock-input {
  width: 100%;
  padding: 14px 18px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.06);
  color: #fff;
  font-size: 16px;
  outline: none;
  transition: border-color 0.2s, box-shadow 0.2s;
  box-sizing: border-box;
}

.lock-input:focus {
  border-color: rgba(192, 132, 252, 0.5);
  box-shadow: 0 0 0 3px rgba(192, 132, 252, 0.15);
}

.lock-input::placeholder {
  color: rgba(255, 255, 255, 0.25);
}

.lock-error {
  color: #ff6b6b;
  font-size: 13px;
  margin-bottom: 8px;
  animation: shakeError 0.4s ease;
}

@keyframes shakeError {
  0%, 100% { transform: translateX(0); }
  20%, 60% { transform: translateX(-6px); }
  40%, 80% { transform: translateX(6px); }
}

.lock-btn {
  width: 100%;
  padding: 14px;
  border: none;
  border-radius: 14px;
  background: linear-gradient(135deg, #ff6b9d, #c084fc);
  color: #fff;
  font-size: 16px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
  margin-bottom: 12px;
}

.lock-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 8px 24px rgba(192, 132, 252, 0.3);
}

.lock-btn:active:not(:disabled) {
  transform: translateY(0);
}

.lock-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.lock-back {
  background: none;
  border: none;
  color: rgba(255, 255, 255, 0.35);
  font-size: 13px;
  cursor: pointer;
  padding: 8px;
  transition: color 0.2s;
}

.lock-back:hover {
  color: rgba(255, 255, 255, 0.6);
}

/* ===== 画廊 ===== */
.photo-count { font-size: 13px; color: var(--text-secondary); margin-left: auto; }

.gallery-error {
  max-width: 1400px;
  margin: var(--page-pad-top) auto 0;
  padding: 0 var(--page-pad-x);
  color: #ff7b7b;
  font-size: 14px;
}

.gallery-notice {
  max-width: 1400px;
  margin: 8px auto 0;
  padding: 0 var(--page-pad-x);
  color: #86efac;
  font-size: 14px;
}

.upload-hint {
  max-width: 1400px;
  margin: var(--page-pad-top) auto 0;
  padding: 0 var(--page-pad-x);
  color: var(--text-secondary);
  font-size: 12px;
}

.gallery-top-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.gallery-toolbar,
.manage-bar {
  max-width: 1400px;
  margin: 0 auto;
  padding: 0 var(--page-pad-x);
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.gallery-toolbar {
  margin-top: 10px;
}

.manage-bar {
  margin-top: 10px;
}

.gallery-search-shell,
.gallery-select-shell {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: var(--touch-min);
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.065);
  color: var(--text-secondary);
}

.gallery-search-shell {
  min-width: 0;
  flex: 1 1 240px;
  max-width: 420px;
}

.gallery-search-shell .gallery-icon,
.gallery-select-shell .gallery-icon {
  width: 16px;
  height: 16px;
  flex: 0 0 auto;
}

.gallery-search {
  min-width: 0;
  flex: 1;
  min-height: var(--touch-min);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  outline: none;
}

.gallery-search::placeholder {
  color: var(--text-secondary);
}

.gallery-select-shell {
  position: relative;
  min-width: 144px;
}

.gallery-select-shell .gallery-icon {
  position: absolute;
  right: 11px;
  pointer-events: none;
}

.gallery-select {
  width: 100%;
  min-height: var(--touch-min);
  padding: 0 26px 0 0;
  border: 0;
  background: transparent;
  color: var(--text-primary);
  font: inherit;
  font-size: 12px;
  outline: none;
  appearance: none;
}

.gallery-select option {
  color: #1a1022;
}

.gallery-search-shell:focus-within,
.gallery-select-shell:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px rgba(255, 107, 157, 0.13);
}

.gallery-clear-btn {
  min-height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.gallery-clear-btn:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-primary);
}

.manage-summary {
  padding: 0 5px;
  color: var(--text-secondary);
  font-size: 12px;
  white-space: nowrap;
}

.gallery {
  min-width: 0;
  padding: var(--page-pad-top) var(--page-pad-x) var(--page-pad-bottom);
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 20px;
  max-width: 1400px;
  margin: 0 auto;
}

.gallery-item {
  position: relative;
  min-width: 0;
  border-radius: 16px;
  overflow: hidden;
  cursor: pointer;
  transition: transform 0.3s, box-shadow 0.3s;
  background: rgba(25, 25, 40, 0.4);
  display: flex;
  flex-direction: column;
}

.gallery-item.is-selected {
  box-shadow: 0 0 0 3px rgba(255, 107, 157, 0.8);
}

.select-badge {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 2;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
  border: 1px solid rgba(255, 255, 255, 0.5);
  color: #fff;
  font-size: 15px;
  font-weight: 700;
}

.select-badge.is-selected {
  background: var(--primary);
  border-color: var(--primary);
}

.photo-edit-btn {
  position: absolute;
  top: 8px;
  right: 8px;
  z-index: 2;
  display: inline-grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border: 1px solid var(--glass-border);
  border-radius: 12px;
  background: rgba(10, 6, 15, 0.58);
  color: #fff;
  cursor: pointer;
  opacity: 0;
  backdrop-filter: blur(12px);
  transition: opacity 0.2s, background 0.2s;
}

.photo-edit-btn .gallery-icon {
  width: 18px;
  height: 18px;
}

.gallery-item:hover .photo-edit-btn,
.photo-edit-btn:focus-visible {
  opacity: 1;
}

.photo-edit-btn:hover {
  border-color: rgba(255, 107, 157, 0.5);
  background: rgba(255, 107, 157, 0.7);
}

.photo-edit-btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}

.gallery-item:hover {
  transform: translateY(-4px);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.4);
}

.gallery-item img {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
  display: block;
}

.photo-info {
  min-width: 0;
  padding: 12px 14px;
  background: rgba(25, 25, 40, 0.9);
  border-top: 1px solid rgba(255, 255, 255, 0.04);
}

.photo-date {
  display: inline-flex;
  align-items: center;
  width: 100%;
  min-height: 44px;
  padding: 0 4px;
  border: none;
  background: transparent;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.35);
  margin: 0 0 2px 0;
  letter-spacing: 0.5px;
  cursor: pointer;
  text-align: left;
}

.photo-date:hover {
  color: var(--accent, #ffd6e7);
}

.album-tag {
  display: inline-block;
  max-width: 100%;
  margin: 2px 0 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 107, 157, 0.16);
  color: rgba(255, 255, 255, 0.75);
  font-size: 11px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.photo-desc {
  min-width: 0;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.85);
  margin: 0;
  line-height: 1.5;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.empty-state {
  text-align: center;
  padding: 120px 24px;
  font-size: 18px;
  color: var(--text-secondary);
}

/* Lightbox */
.lightbox {
  position: fixed; inset: 0; z-index: 100;
  background: rgba(0, 0, 0, 0.92);
  backdrop-filter: blur(20px);
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px;
  padding: calc(64px + var(--safe-top)) calc(12px + var(--safe-right)) calc(12px + var(--safe-bottom)) calc(12px + var(--safe-left));
  opacity: 0; pointer-events: none;
  transition: opacity 0.3s;
}

.lightbox.is-active { opacity: 1; pointer-events: auto; }

.lightbox-content {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  width: 100%;
  max-width: min(92vw, 900px);
  min-width: 0;
  min-height: 0;
  flex: 1 1 auto;
  gap: 10px;
  overflow: hidden;
}

.lightbox-content img {
  display: block;
  width: auto;
  max-width: 100%;
  max-height: 100%;
  min-height: 0;
  flex: 0 1 auto;
  border-radius: 12px;
  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6);
  object-fit: contain;
}

.lightbox-caption {
  width: 100%;
  max-width: 100%;
  max-height: min(26dvh, 180px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 6px 6px;
  text-align: center;
}

.caption-date {
  display: block;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.5);
  margin-bottom: 6px;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.caption-desc {
  font-size: 15px;
  color: #fff;
  margin: 0;
  line-height: 1.6;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.lightbox-close {
  position: absolute; top: calc(12px + var(--safe-top)); right: calc(16px + var(--safe-right));
  width: 44px; height: 44px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.15); border: none;
  color: #fff; font-size: 22px; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.2s;
}

.lightbox-close:hover { background: rgba(255, 255, 255, 0.25); transform: scale(1.1); }

.lightbox-nav {
  position: absolute; top: 50%; transform: translateY(-50%);
  width: 48px; height: 48px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.12); border: none;
  color: #fff; font-size: 22px; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
  transition: all 0.2s;
}

.lightbox-nav:hover { background: rgba(255, 255, 255, 0.25); }
.lightbox-prev { left: max(12px, var(--safe-left)); }
.lightbox-next { right: max(12px, var(--safe-right)); }

.lightbox-bottom {
  position: static;
  display: flex; align-items: center; justify-content: center; flex-wrap: wrap;
  gap: 8px 12px;
  width: 100%;
  max-width: min(92vw, 900px);
  flex: 0 0 auto;
}

.lightbox-counter {
  padding: 6px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  font-size: 12px;
  color: rgba(255, 255, 255, 0.82);
}

.lightbox-download,
.lightbox-edit,
.lightbox-day,
.lightbox-delete {
  min-height: 44px;
  padding: 6px 14px;
  border: 1px solid var(--glass-border);
  border-radius: 999px;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  white-space: nowrap;
  transition: background 0.2s, border-color 0.2s, color 0.2s;
}

.lightbox-download .gallery-icon,
.lightbox-edit .gallery-icon,
.lightbox-day .gallery-icon,
.lightbox-delete .gallery-icon {
  width: 16px;
  height: 16px;
}

.lightbox-download,
.lightbox-edit,
.lightbox-day {
  background: rgba(255, 255, 255, 0.1);
}

.lightbox-download:hover,
.lightbox-edit:hover,
.lightbox-day:hover {
  background: rgba(255, 255, 255, 0.18);
}

.lightbox-delete {
  border-color: rgba(251, 113, 133, 0.34);
  background: rgba(251, 113, 133, 0.14);
  color: #ffd4dc;
}

.lightbox-delete:hover:not(:disabled) {
  border-color: rgba(251, 113, 133, 0.55);
  background: rgba(251, 113, 133, 0.24);
}

.lightbox-delete:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 0 var(--page-pad-x) var(--page-pad-bottom);
  color: var(--text-secondary);
  font-size: 13px;
}

.photo-edit-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.photo-edit-form label {
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--text-secondary);
  font-size: 13px;
}

.photo-edit-form textarea,
.photo-edit-form input {
  width: 100%;
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.07);
  color: var(--text-primary);
  padding: 11px 13px;
  font: inherit;
  outline: none;
}

.photo-edit-form textarea {
  resize: vertical;
  min-height: 100px;
}

.photo-edit-form textarea:focus,
.photo-edit-form input:focus {
  border-color: var(--primary);
}

.photo-edit-actions {
  display: flex;
  gap: 10px;
}

.photo-edit-actions > * {
  flex: 1;
}

@media (max-width: 1100px) { .gallery { grid-template-columns: repeat(3, 1fr); } }
@media (max-width: 720px) { .gallery { grid-template-columns: repeat(2, 1fr); gap: 10px; } }
/* ===== 通用相册按钮 ===== */
.gallery-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 40px;
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.075);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s, transform 0.2s;
  white-space: nowrap;
}

.gallery-action-btn .gallery-icon {
  width: 16px;
  height: 16px;
}

.gallery-action-btn:hover {
  border-color: rgba(255, 255, 255, 0.26);
  background: rgba(255, 255, 255, 0.13);
}

.gallery-action-btn.is-primary {
  border-color: transparent;
  background: linear-gradient(135deg, var(--primary), var(--secondary));
  box-shadow: 0 8px 18px rgba(255, 107, 157, 0.26);
}

.gallery-action-btn.is-primary:hover {
  filter: brightness(1.08);
}

.gallery-action-btn.is-icon {
  width: 40px;
  min-width: 40px;
  padding: 0;
}

.gallery-action-btn.is-active {
  border-color: rgba(255, 107, 157, 0.5);
  background: rgba(255, 107, 157, 0.22);
  color: #fff;
}

.gallery-action-btn.is-danger {
  border-color: rgba(251, 113, 133, 0.34);
  background: rgba(251, 113, 133, 0.13);
  color: #ffd4dc;
}

.gallery-action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
  transform: none;
}

.gallery-action-btn:focus-visible,
.gallery-clear-btn:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}

@media (max-width: 720px) {
  .gallery-error { font-size: 13px; }
  .gallery-toolbar,
  .manage-bar {
    gap: 6px;
  }
  .gallery-search-shell {
    flex-basis: 100%;
    max-width: none;
  }
  .gallery-select-shell {
    flex: 1;
    min-width: 0;
  }
  .gallery-action-label {
    display: none;
  }
  .gallery-action-btn {
    min-height: var(--touch-min);
  }
  .gallery-action-btn.has-label,
  .gallery-action-btn.is-icon {
    width: var(--touch-min);
    min-width: var(--touch-min);
    padding: 0;
  }
  .gallery-notice { font-size: 13px; }
  .gallery-item { border-radius: 12px; }
  .lock-card { padding: 36px 20px 28px; }
  .photo-edit-btn { opacity: 0.75; }
  .photo-count { display: none; }
  .empty-state { padding: var(--page-pad-top) 24px var(--page-pad-bottom); }
  .lightbox-caption { max-height: min(24dvh, 150px); }
  .lightbox-bottom { gap: 6px 8px; }
  .lightbox-download,
  .lightbox-edit,
  .lightbox-day,
  .lightbox-delete {
    padding: 6px 12px;
    font-size: 12px;
  }
  .pagination { gap: 8px; }
}
</style>
