<script setup>
defineProps({
  name: {
    type: String,
    required: true,
  },
})
</script>

<template>
  <svg
    class="gallery-icon"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'upload'">
      <path d="M12 16V4"></path>
      <path d="m7 9 5-5 5 5"></path>
      <path d="M5 15v4h14v-4"></path>
    </template>
    <template v-else-if="name === 'folder-up'">
      <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"></path>
      <path d="M12 17v-5"></path>
      <path d="m9.5 14.5 2.5-2.5 2.5 2.5"></path>
    </template>
    <template v-else-if="name === 'sliders'">
      <path d="M4 6h16"></path>
      <path d="M4 12h16"></path>
      <path d="M4 18h16"></path>
      <path d="M8 4v4"></path>
      <path d="M16 10v4"></path>
      <path d="M10 16v4"></path>
    </template>
    <template v-else-if="name === 'search'">
      <path d="M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z"></path>
      <path d="m16 16 5 5"></path>
    </template>
    <template v-else-if="name === 'x'">
      <path d="m6 6 12 12"></path>
      <path d="M18 6 6 18"></path>
    </template>
    <template v-else-if="name === 'pencil'">
      <path d="m4 20 4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z"></path>
      <path d="m13.5 6.5 4 4"></path>
    </template>
    <template v-else-if="name === 'download'">
      <path d="M12 4v11"></path>
      <path d="m7 11 5 5 5-5"></path>
      <path d="M5 20h14"></path>
    </template>
    <template v-else-if="name === 'calendar'">
      <path d="M6 4v3"></path>
      <path d="M18 4v3"></path>
      <path d="M4 9h16"></path>
      <path d="M5 6h14a1 1 0 0 1 1 1v12H4V7a1 1 0 0 1 1-1Z"></path>
    </template>
    <template v-else-if="name === 'trash'">
      <path d="M4 7h16"></path>
      <path d="M9 7V5h6v2"></path>
      <path d="m6 7 1 13h10l1-13"></path>
      <path d="M10 11v5"></path>
      <path d="M14 11v5"></path>
    </template>
    <template v-else-if="name === 'check-square'">
      <path d="M4 5h16v14H4z"></path>
      <path d="m8 12 2.5 2.5L16 9"></path>
    </template>
    <template v-else-if="name === 'chevron-down'">
      <path d="m6 9 6 6 6-6"></path>
    </template>
  </svg>
</template>

<style scoped>
.gallery-icon {
  width: 1em;
  height: 1em;
  flex: 0 0 auto;
}
</style>
