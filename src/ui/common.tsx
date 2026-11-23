import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Action } from '../contracts.ts'
import { hue, initials } from '../shared.ts'

const paths: Record<string, string> = {
  plus: 'M12 5v14M5 12h14',
  clone: 'M8 8h11v11H8zM5 16V5h11',
  folder: 'M3 7h6l2 2h10v10H3z',
  fetch: 'M12 4v11m-4-4 4 4 4-4M5 20h14',
  pull: 'M12 3v12m-5-5 5 5 5-5M4 20h16',
  push: 'M12 20V8m-5 5 5-5 5 5M4 4h16',
  branch: 'M6 4v12M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8c0 6-12 4-12 8',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z',
  command: 'M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z',
  refresh: 'M20 11a8 8 0 0 0-14.5-4.5L4 8m0-5v5h5M4 13a8 8 0 0 0 14.5 4.5L20 16m0 5v-5h-5',
  close: 'M6 6l12 12M18 6 6 18',
  expand: 'M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7',
  history: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  file: 'M6 2h9l5 5v15H6zM14 2v6h6',
  commit: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 12h6M16 12h6',
  stash: 'M4 7h16v4H4zM6 11v8h12v-8M10 15h4',
  tree: 'M6 3v18M6 8h8M6 15h8M14 6h6v4h-6zM14 13h6v4h-6z',
  cloud: 'M7 18a5 5 0 0 1-.5-10A7 7 0 0 1 20 10a4 4 0 0 1-1 8z',
  review: 'M6 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM6 7v14M18 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 17V9a3 3 0 0 0-3-3h-4m2-2-2 2 2 2',
  changes: 'M12 3v18M3 12h18',
}

export function Icon({ name, size = 16 }: { name: keyof typeof paths | string; size?: number }) {
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name] ?? ''} /></svg>
}

export function Avatar({ name, email, size = 22 }: { name: string; email?: string; size?: number }) {
  const tone = hue((email || name).toLowerCase())
  return <span className="avatar" title={name + (email ? ' <' + email + '>' : '')} aria-hidden="true"
    style={{ width: size, height: size, fontSize: Math.round(size * 0.42), background: `hsl(${tone} 46% 46%)` }}>{initials(name)}</span>
}

export type PromptSpec = {
  title: string; description?: string; label?: string; initial?: string; multiline?: boolean;
  option?: { label: string; initial?: string };
  choices?: { label: string; action: Action; danger?: boolean }[];
  build?: (value: string, checked: boolean) => Action | null
  run?: () => void
  info?: boolean
}

export function Modal({ label, close, children, wide }: { label: string; close: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const first = box.current?.querySelector<HTMLElement>('[autofocus], input, textarea, select, button')
    first?.focus()
    return () => previous?.focus?.()
  }, [])
  return <div className="dialog-overlay" onMouseDown={event => { if (event.target === event.currentTarget) close() }}
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
    <div ref={box} role="dialog" aria-modal="true" aria-label={label} className={'modal' + (wide ? ' modal-wide' : '')}>{children}</div>
  </div>
}

export function Prompt({ spec, close, act }: { spec: PromptSpec; close: () => void; act: (action: Action) => void }) {
  const [value, setValue] = useState(spec.initial ?? '')
  const [checked, setChecked] = useState(false)
  const submit = () => {
    if (spec.run || spec.info) { close(); spec.run?.(); return }
    const action = spec.build?.(value.trim(), checked)
    if (!action) return
    close()
    act(action)
  }
  return <Modal label={spec.title} close={close}>
    <form className="prompt" onSubmit={event => { event.preventDefault(); submit() }}>
      <h2>{spec.title}</h2>
      {spec.description && <p>{spec.description}</p>}
      {spec.label && <label>{spec.label}{spec.multiline
        ? <textarea autoFocus rows={6} value={value} onChange={event => setValue(event.target.value)} required
          onKeyDown={event => { if (event.key === 'Enter' && event.ctrlKey && value.trim()) { event.preventDefault(); submit() } }} />
        : <input autoFocus value={value} onChange={event => setValue(event.target.value)} required />}</label>}
      {spec.option && <label className="check-option"><input type="checkbox" checked={checked} onChange={event => {
        setChecked(event.target.checked)
        if (event.target.checked && !value.trim() && spec.option?.initial) setValue(spec.option.initial)
      }} />{spec.option.label}</label>}
      {spec.multiline && <small className="hint">Ctrl+Enter confirma.</small>}
      <div className="dialog-actions">
        {!spec.info && <button type="button" className="secondary" onClick={close}>Cancelar</button>}
        {spec.choices
          ? spec.choices.map(choice => <button key={choice.label} type="button" className={choice.danger ? 'danger' : 'primary'}
            onClick={() => { close(); act(choice.action) }}>{choice.label}</button>)
          : <button className="primary" autoFocus={!spec.label}>{spec.info ? 'Entendi' : 'Confirmar'}</button>}
      </div>
    </form>
  </Modal>
}
