import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from './common.tsx'

export type MenuItem = { label: string; icon?: string; danger?: boolean; disabled?: boolean; hint?: string; run: () => void } | 'separator'
export type MenuState = { x: number; y: number; title?: string; items: MenuItem[] }

// Menu do botão direito: fecha com Esc, clique fora, rolagem ou perda de foco da janela.
export function ContextMenu({ menu, close }: { menu: MenuState; close: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: menu.x, top: menu.y })
  const enabled = menu.items.map((item, index) => item !== 'separator' && !item.disabled ? index : -1).filter(index => index >= 0)
  const [active, setActive] = useState(enabled[0] ?? -1)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const { width, height } = element.getBoundingClientRect()
    setPosition({
      left: Math.max(4, Math.min(menu.x, window.innerWidth - width - 4)),
      top: Math.max(4, menu.y + height > window.innerHeight - 4 ? menu.y - height : menu.y),
    })
    element.focus()
  }, [menu])
  useEffect(() => {
    const outside = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) close() }
    const blur = () => close()
    window.addEventListener('mousedown', outside, true)
    window.addEventListener('wheel', blur, true)
    window.addEventListener('blur', blur)
    window.addEventListener('resize', blur)
    return () => {
      window.removeEventListener('mousedown', outside, true)
      window.removeEventListener('wheel', blur, true)
      window.removeEventListener('blur', blur)
      window.removeEventListener('resize', blur)
    }
  }, [close])
  const run = (item: MenuItem | undefined) => {
    if (!item || item === 'separator' || item.disabled) return
    close()
    item.run()
  }
  return <div ref={box} className="context-menu" role="menu" tabIndex={-1} aria-label={menu.title ?? 'Ações'}
    style={{ left: position.left, top: position.top }} onContextMenu={event => event.preventDefault()}
    onKeyDown={event => {
      const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (step && enabled.length) {
        event.preventDefault()
        const at = enabled.indexOf(active)
        setActive(enabled[(at + step + enabled.length) % enabled.length])
      } else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); run(menu.items[active]) }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
    }}>
    {menu.title && <div className="context-title" title={menu.title}>{menu.title}</div>}
    {menu.items.map((item, index) => item === 'separator'
      ? <div key={index} className="context-separator" role="separator" />
      : <button key={index} role="menuitem" type="button" disabled={item.disabled}
        className={'context-item' + (item.danger ? ' danger-text' : '') + (index === active ? ' active' : '')}
        onMouseEnter={() => !item.disabled && setActive(index)} onClick={() => run(item)}>
        <span className="context-icon">{item.icon && <Icon name={item.icon} size={14} />}</span>
        <span className="context-label">{item.label}</span>
        {item.hint && <kbd>{item.hint}</kbd>}
      </button>)}
  </div>
}

// Tamanho de painel arrastável, lembrado entre sessões.
export function usePaneSize(key: string, initial: number, min: number, max: number) {
  const [size, setSize] = useState(() => {
    const saved = Number(localStorage.getItem('gittrama.pane.' + key))
    return Number.isFinite(saved) && saved >= min && saved <= max ? saved : initial
  })
  const update = (value: number) => {
    const next = Math.round(Math.min(max, Math.max(min, value)))
    setSize(next)
    localStorage.setItem('gittrama.pane.' + key, String(next))
  }
  return [size, update, () => update(initial)] as const
}

// Divisória vertical: arraste para redimensionar, duplo clique restaura, setas ajustam pelo teclado.
export function Splitter({ value, change, reset, invert, label, limit }: {
  value: number; change: (value: number) => void; reset: () => void; invert?: boolean; label: string; limit?: () => number
}) {
  const sign = invert ? -1 : 1
  const apply = (next: number) => change(limit ? Math.min(limit(), next) : next)
  return <div className="splitter" role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={value} tabIndex={0}
    title="Arraste para redimensionar · duplo clique restaura"
    onDoubleClick={reset}
    onKeyDown={event => {
      const step = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0
      if (step) { event.preventDefault(); apply(value + sign * step) }
    }}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.preventDefault()
      const handle = event.currentTarget
      const startX = event.clientX
      const startValue = value
      try { handle.setPointerCapture(event.pointerId) } catch { /* evento sintético */ }
      document.body.classList.add('resizing')
      const move = (moved: PointerEvent) => apply(startValue + sign * (moved.clientX - startX))
      const stop = () => {
        document.body.classList.remove('resizing')
        handle.removeEventListener('pointermove', move)
        handle.removeEventListener('pointerup', stop)
        handle.removeEventListener('pointercancel', stop)
      }
      handle.addEventListener('pointermove', move)
      handle.addEventListener('pointerup', stop)
      handle.addEventListener('pointercancel', stop)
    }}><span /></div>
}
