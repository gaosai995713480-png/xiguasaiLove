<script setup>
defineProps({
  notices: {
    type: Array,
    default: () => [],
  },
})

const emit = defineEmits(['dismiss', 'action'])
</script>

<template>
  <div class="upload-notice-region" role="region" aria-label="上传通知" aria-live="polite" aria-atomic="false">
    <TransitionGroup name="upload-notice">
      <article
        v-for="notice in notices"
        :key="notice.id"
        class="upload-notice"
        :class="`is-${notice.type || 'progress'}`"
        :role="notice.type === 'progress' ? 'group' : 'status'"
        :aria-live="notice.type === 'progress' ? 'off' : 'polite'"
      >
        <span class="notice-icon" aria-hidden="true">
          <svg v-if="notice.type === 'success'" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9"></circle>
            <path d="m8 12 2.5 2.5L16 9"></path>
          </svg>
          <svg v-else-if="notice.type === 'warning'" viewBox="0 0 24 24">
            <path d="M12 4 3.8 19h16.4L12 4Z"></path>
            <path d="M12 9v4"></path>
            <path d="M12 16.5h.01"></path>
          </svg>
          <svg v-else-if="notice.type === 'error'" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="9"></circle>
            <path d="m9 9 6 6M15 9l-6 6"></path>
          </svg>
          <svg v-else viewBox="0 0 24 24">
            <path d="M12 16V4"></path>
            <path d="m7 9 5-5 5 5"></path>
            <path d="M5 15v4h14v-4"></path>
          </svg>
        </span>

        <div class="notice-copy">
          <strong>{{ notice.title }}</strong>
          <span v-if="notice.detail">{{ notice.detail }}</span>
          <progress
            v-if="typeof notice.progress === 'number'"
            class="notice-progress"
            :value="notice.progress"
            max="100"
            :aria-label="notice.progressLabel || `上传进度 ${notice.progress}%`"
          ></progress>
        </div>

        <div class="notice-actions">
          <button
            v-if="notice.actionLabel"
            class="notice-action"
            type="button"
            @click="emit('action', notice.id)"
          >{{ notice.actionLabel }}</button>
          <button
            class="notice-close"
            type="button"
            aria-label="关闭上传提示"
            @click="emit('dismiss', notice.id)"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m7 7 10 10M17 7 7 17"></path>
            </svg>
          </button>
        </div>
      </article>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.upload-notice-region {
  position: fixed;
  z-index: 120;
  top: calc(var(--topbar-actual-height) + 12px);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(430px, calc(100vw - 24px));
  max-height: min(48dvh, 360px);
  overflow-y: auto;
  overscroll-behavior: contain;
  pointer-events: none;
}

.upload-notice {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 13px 13px 12px;
  border: 1px solid var(--glass-border);
  border-radius: 18px;
  background:
    linear-gradient(100deg, rgba(255, 255, 255, 0.06), transparent 44%),
    rgba(24, 17, 33, 0.9);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(22px);
  pointer-events: auto;
}

.upload-notice.is-success {
  border-color: rgba(82, 217, 139, 0.34);
  background:
    linear-gradient(100deg, rgba(82, 217, 139, 0.12), transparent 44%),
    rgba(24, 17, 33, 0.92);
}

.upload-notice.is-warning {
  border-color: rgba(245, 158, 11, 0.36);
  background:
    linear-gradient(100deg, rgba(245, 158, 11, 0.12), transparent 44%),
    rgba(24, 17, 33, 0.92);
}

.upload-notice.is-error {
  border-color: rgba(251, 113, 133, 0.38);
  background:
    linear-gradient(100deg, rgba(251, 113, 133, 0.12), transparent 44%),
    rgba(24, 17, 33, 0.92);
}

.notice-icon {
  display: inline-grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  border-radius: 11px;
  background: rgba(255, 107, 157, 0.14);
  color: var(--primary);
}

.is-success .notice-icon {
  background: rgba(82, 217, 139, 0.14);
  color: #52d98b;
}

.is-warning .notice-icon {
  background: rgba(245, 158, 11, 0.14);
  color: #fbbf24;
}

.is-error .notice-icon {
  background: rgba(251, 113, 133, 0.14);
  color: #fb7185;
}

.notice-icon svg,
.notice-close svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.upload-notice.is-progress .notice-icon svg {
  animation: upload-notice-pulse 1.6s ease-in-out infinite;
}

.notice-copy {
  min-width: 0;
  flex: 1;
}

.notice-copy strong {
  display: block;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}

.notice-copy span {
  display: block;
  margin-top: 2px;
  overflow: hidden;
  color: var(--text-secondary);
  font-size: 11px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notice-progress {
  width: 100%;
  height: 5px;
  margin-top: 9px;
  appearance: none;
  border: 0 solid;
  border-radius: 999px;
  overflow: clip;
  background: rgba(255, 255, 255, 0.12);
}

.notice-progress::-webkit-progress-bar {
  background: transparent;
}

.notice-progress::-webkit-progress-value {
  border-radius: 999px;
  background: linear-gradient(90deg, var(--primary), var(--secondary));
}

.notice-progress::-moz-progress-bar {
  border-radius: 999px;
  background: linear-gradient(90deg, var(--primary), var(--secondary));
}

.is-success .notice-progress::-webkit-progress-value {
  background: #52d98b;
}

.is-success .notice-progress::-moz-progress-bar {
  background: #52d98b;
}

.is-warning .notice-progress::-webkit-progress-value {
  background: #fbbf24;
}

.is-warning .notice-progress::-moz-progress-bar {
  background: #fbbf24;
}

.notice-actions {
  display: flex;
  align-items: center;
  gap: 3px;
  flex: 0 0 auto;
}

.notice-action,
.notice-close {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.notice-action {
  min-height: 32px;
  padding: 4px 7px;
  border-radius: 9px;
  color: #52d98b;
  font-size: 12px;
  font-weight: 600;
}

.notice-action:hover {
  background: rgba(82, 217, 139, 0.12);
}

.notice-close {
  display: inline-grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 9px;
}

.notice-close:hover {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-primary);
}

.notice-action:focus-visible,
.notice-close:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 2px;
}

.upload-notice-enter-active,
.upload-notice-leave-active {
  transition: opacity 0.2s ease, transform 0.2s ease;
}

.upload-notice-enter-from,
.upload-notice-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

@keyframes upload-notice-pulse {
  0%, 100% { transform: translateY(0); opacity: 0.8; }
  50% { transform: translateY(-2px); opacity: 1; }
}

@media (max-width: 720px) {
  .upload-notice-region {
    top: calc(var(--topbar-actual-height) + 8px);
    width: calc(100vw - 20px);
  }

  .upload-notice {
    border-radius: 16px;
  }
}

@media (pointer: coarse) {
  .notice-close {
    width: 44px;
    height: 44px;
  }

  .notice-action {
    min-height: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .upload-notice.is-progress .notice-icon svg {
    animation: none;
  }

  .upload-notice-enter-active,
  .upload-notice-leave-active {
    transition: none;
  }
}
</style>
