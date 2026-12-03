import type { ObjectDirective } from 'vue'

const edge = 8
const gap = 4

export function placeMenuAtPoint(menu: HTMLElement, x: number, y: number) {
  const { clientWidth, clientHeight } = document.documentElement
  const { width, height } = menu.getBoundingClientRect()
  menu.style.left = Math.max(edge, Math.min(x, clientWidth - width - edge)) + 'px'
  menu.style.top = Math.max(edge, Math.min(y, clientHeight - height - edge)) + 'px'
  menu.dataset.positioned = ''
}

function placeMenu(menu: HTMLElement, anchor: HTMLElement, alignStart: boolean) {
  const target = anchor.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  const above = Math.max(0, target.top - gap - edge)
  const below = Math.max(0, clientHeight - target.bottom - gap - edge)
  const desiredHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight
  const opensBelow = desiredHeight <= below || below >= above

  menu.style.setProperty('--menu-available-height', (opensBelow ? below : above) + 'px')
  const { width, height } = menu.getBoundingClientRect()
  const left = alignStart ? target.left : target.right - width
  const top = opensBelow ? target.bottom + gap : target.top - gap - height
  menu.style.left = Math.max(edge, Math.min(left, clientWidth - width - edge)) + 'px'
  menu.style.top = Math.max(edge, Math.min(top, clientHeight - height - edge)) + 'px'
  menu.dataset.positioned = ''
}

const menus = new WeakMap<HTMLElement, {
  update: (anchor?: HTMLElement | null) => void
  dispose: () => void
}>()

export const vAnchorMenu: ObjectDirective<HTMLElement, HTMLElement | undefined | null> = {
  mounted(menu, binding) {
    let anchor = binding.value
    let frame = 0
    const position = () => {
      if (anchor?.isConnected && menu.matches(':popover-open')) placeMenu(menu, anchor, Boolean(binding.modifiers.start))
    }
    const schedule = () => {
      if (!menu.matches(':popover-open') || frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        position()
      })
    }
    const reset = () => { delete menu.dataset.positioned }
    menu.addEventListener('beforetoggle', reset)
    menu.addEventListener('toggle', position)
    window.addEventListener('resize', schedule)
    window.addEventListener('scroll', schedule, true)
    menus.set(menu, {
      update(next) {
        anchor = next
        schedule()
      },
      dispose() {
        cancelAnimationFrame(frame)
        menu.removeEventListener('beforetoggle', reset)
        menu.removeEventListener('toggle', position)
        window.removeEventListener('resize', schedule)
        window.removeEventListener('scroll', schedule, true)
      },
    })
  },
  updated(menu, binding) {
    menus.get(menu)?.update(binding.value)
  },
  beforeUnmount(menu) {
    menus.get(menu)?.dispose()
    menus.delete(menu)
  },
}
