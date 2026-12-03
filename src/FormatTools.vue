<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { vAnchorMenu } from './anchor-menu'
import { formatTools, optionGroups, tableActions, type FormatId, type FormatTool, type FormatValue } from './format-tools'
import UiIcon from './UiIcon.vue'

const props = defineProps<{
  pressed: (id: FormatId) => boolean | undefined
  canUseTableAction: (action: typeof tableActions[number][1]) => boolean
}>()
const emit = defineEmits<{ apply: [id: FormatId, value?: FormatValue] }>()
const strip = ref<HTMLElement>()
const overflow = ref<HTMLElement>()
const overflowButton = ref<HTMLButtonElement>()
const picker = ref<HTMLElement>()
const selected = ref<FormatTool>()
const width = ref(0)
const count = computed(() => {
  const capacity = Math.floor(width.value / 30)
  return capacity >= formatTools.length ? formatTools.length : Math.max(0, capacity - 1)
})
const observer = new ResizeObserver(([entry]) => { width.value = entry.contentRect.width })
onMounted(() => { if (strip.value) observer.observe(strip.value) })
onBeforeUnmount(() => observer.disconnect())

type Color = { label: string; value: string }
const colors: Color[] = [
  { label: '红色', value: '#b73036' }, { label: '橙色', value: '#a34b14' },
  { label: '棕金色', value: '#8b6504' }, { label: '绿色', value: '#26724d' },
  { label: '蓝色', value: '#275eae' }, { label: '紫色', value: '#7952b3' },
]
const backgrounds: Color[] = [
  { label: '粉色', value: '#ffd9d9' }, { label: '橙色', value: '#ffdec3' },
  { label: '黄色', value: '#ffefaa' }, { label: '绿色', value: '#d5f1cb' },
  { label: '蓝色', value: '#d8e9ff' }, { label: '紫色', value: '#ebdeff' },
]
const palette = computed(() => selected.value?.id === 'color' ? colors : backgrounds)
const emoji = ['😀', '😊', '👍', '✅', '⭐', '📌', '💡', '🎯', '⚠️', '❌', '🎉', '❤️', '📝', '📅', '🔥', '👀']
const tableSize = ref({ rows: 3, cols: 3, withHeaderRow: true })
const customColor = ref('#275eae')
const inTable = computed(() => props.pressed('table') === true)
const options = computed(() => {
  const id = selected.value?.id
  return id && id in optionGroups ? optionGroups[id as keyof typeof optionGroups] : []
})

function title(item: FormatTool) {
  return 'hint' in item ? `${item.name}（${item.hint}）` : item.name
}

async function choose(item: FormatTool, event: MouseEvent) {
  overflow.value?.hidePopover()
  if (!(item.id in optionGroups) && !['color', 'highlight', 'table', 'emoji'].includes(item.id)) {
    emit('apply', item.id)
    return
  }
  if (item.id === 'table') tableSize.value = { rows: 3, cols: 3, withHeaderRow: true }
  if (item.id === 'color' || item.id === 'highlight') {
    customColor.value = item.id === 'color' ? '#275eae' : '#ffefaa'
  }
  selected.value = item
  await nextTick()
  if (!picker.value?.isConnected) return
  picker.value.showPopover()
  if (event.detail === 0) picker.value.querySelector<HTMLElement>('button:not(:disabled), input')?.focus()
}

function apply(value: FormatValue) {
  if (!selected.value) return
  picker.value?.hidePopover()
  emit('apply', selected.value.id, value)
}

function insertTable() {
  apply({ ...tableSize.value })
}
</script>

<template>
  <div ref="strip" class="format-strip" role="group" aria-label="格式工具">
    <button v-for="item in formatTools.slice(0, count)" :key="item.id" type="button"
      class="format-button" :title="title(item)" :aria-label="item.name" :aria-pressed="pressed(item.id)"
      @mousedown.prevent @click="choose(item, $event)"><UiIcon :name="item.id"/></button>
    <template v-if="count < formatTools.length">
      <button ref="overflowButton" type="button" class="format-button" aria-label="更多格式" title="更多格式"
        popovertarget="format-overflow" @mousedown.prevent><UiIcon name="more"/></button>
      <div id="format-overflow" ref="overflow" v-anchor-menu="overflowButton" popover class="action-menu format-overflow">
        <button v-for="item in formatTools.slice(count)" :key="item.id" type="button" :title="title(item)"
          :aria-pressed="pressed(item.id)" @mousedown.prevent @click="choose(item, $event)">
          <UiIcon :name="item.id"/>{{ item.name }}
        </button>
      </div>
    </template>

    <div ref="picker" v-anchor-menu.start="strip" popover class="action-menu format-picker" :aria-label="selected?.name">
      <template v-if="selected?.id === 'color' || selected?.id === 'highlight'">
        <div class="format-swatches">
          <button v-for="color in palette" :key="color.value" type="button"
            :aria-label="color.label" :title="color.label" :style="{ '--swatch': color.value }"
            @mousedown.prevent @click="apply(color.value)"></button>
        </div>
        <form class="format-custom-color" @submit.prevent="apply(customColor)">
          <label><input v-model="customColor" type="color"> 自定义颜色</label>
          <button type="submit" class="button outline">应用</button>
        </form>
        <button type="button" @mousedown.prevent @click="apply('')">清除颜色</button>
      </template>
      <template v-else-if="selected?.id === 'table'">
        <form v-if="!inTable" class="format-table-size" @submit.prevent="insertTable">
          <label>行数 <input v-model.number="tableSize.rows" type="number" min="1" max="30" required></label>
          <label>列数 <input v-model.number="tableSize.cols" type="number" min="1" max="20" required></label>
          <label class="format-table-header"><input v-model="tableSize.withHeaderRow" type="checkbox"> 包含表头</label>
          <button type="submit" class="button primary">插入表格</button>
        </form>
        <template v-else>
          <button v-for="[label, action] in tableActions" :key="action" type="button"
            :disabled="!canUseTableAction(action)" @mousedown.prevent @click="apply(action)">{{ label }}</button>
        </template>
      </template>
      <div v-else-if="selected?.id === 'emoji'" class="format-emoji">
        <button v-for="symbol in emoji" :key="symbol" type="button" @mousedown.prevent @click="apply(symbol)">{{ symbol }}</button>
      </div>
      <template v-else>
        <div v-for="(group, index) in options" :key="index" class="format-option-group">
          <span v-if="'label' in group" class="format-option-label">{{ group.label }}</span>
          <button v-for="option in group.options" :key="option.value" type="button"
            @mousedown.prevent @click="apply(option.value)">{{ option.label }}</button>
        </div>
      </template>
    </div>
  </div>
</template>
