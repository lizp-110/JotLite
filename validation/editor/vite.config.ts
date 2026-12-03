import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  plugins: [vue()],
  resolve: {
    dedupe: [
      'vue', 'katex', '@tiptap/core', '@tiptap/pm', '@tiptap/vue-3', '@tiptap/starter-kit',
      '@tiptap/extension-image', '@tiptap/extension-list', '@tiptap/extension-mathematics', '@tiptap/markdown',
    ],
  },
})
