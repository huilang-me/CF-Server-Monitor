<template>
  <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name]" />
  </svg>
</template>

<script>
const paths = {
  servers: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h1m-1 10h1',
  settings: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0m6 10a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  database: 'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0',
  themeStore: 'M3 4h18v16H3zM3 9h18m-11 0v11',
  donation: 'M12 21 3.5 12.2A5.5 5.5 0 0 1 12 5.3a5.5 5.5 0 0 1 8.5 6.9Z',
  logout: 'M10 3H4v18h6M9 12h12m-5-5 5 5-5 5',
  refresh: 'M20 10a8.2 8.2 0 1 0-.7 6M20 4v6h-6',
  plus: 'M5 12h14M12 5v14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  copy: 'M9 8h11v13H9zM5 16H4V3h11v1',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M4 12l5 5L20 6',
  edit: 'M4 16 16 4l4 4L8 20H4ZM13 7l4 4',
  remove: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  chevron: 'm6 9 6 6 6-6',
  key: 'M14 14a6 6 0 1 0-4-4l-7 7v4h4v-3h3v-2zM16 8h.1',
  eye: 'M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  eyeOff: 'M3 3l18 18M9 5q7-2 13 7l-3 4M6 7l-4 5q6 9 13 7',
  cpu: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  online: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM8 12l3 3 5-6',
  offline: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9l6 6m0-6-6 6',
  command: 'm4 6 6 6-6 6m9 0h7',
  upload: 'M4 16v4h16v-4M12 15V3m-5 5 5-5 5 5',
  download: 'M4 16v4h16v-4M12 3v12m-5-5 5 5 5-5'
}
</script>

<script setup>
defineProps({ name: { type: String, required: true }, size: { type: Number, default: 16 } })
</script>
