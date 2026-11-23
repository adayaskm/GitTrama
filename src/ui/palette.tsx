import { useMemo, useState } from 'react'
import { suggestFolder } from '../shared.ts'
import { Icon, Modal } from './common.tsx'

export type Command = { id: string; label: string; group: string; icon?: string; shortcut?: string; disabled?: boolean; run: () => void }

// Pontuação simples: todas as letras na ordem, premiando início de palavra e sequência.
function score(text: string, query: string) {
  if (!query) return 1
  const source = text.toLowerCase()
  let position = -1
  let total = 0
  for (const letter of query.toLowerCase()) {
    if (letter === ' ') continue
    const found = source.indexOf(letter, position + 1)
    if (found < 0) return 0
    total += found === position + 1 ? 3 : 1
    if (found === 0 || /[\s/:-]/.test(source[found - 1])) total += 2
    position = found
  }
  return total
}

export function CommandPalette({ commands, close }: { commands: Command[]; close: () => void }) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useMemo(() => commands
    .map(command => ({ command, score: score(command.group + ' ' + command.label, query.trim()) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 60)
    .map(item => item.command), [commands, query])
  const run = (command: Command | undefined) => {
    if (!command || command.disabled) return
    close()
    command.run()
  }
  return <Modal label="Paleta de comandos" close={close}>
    <div className="palette">
      <div className="palette-input"><Icon name="search" /><input autoFocus placeholder="Digite um comando…" aria-label="Comando" value={query}
        role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={list[active] ? 'cmd-' + list[active].id : undefined}
        onChange={event => { setQuery(event.target.value); setActive(0) }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown') { event.preventDefault(); setActive(value => Math.min(list.length - 1, value + 1)) }
          else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(value => Math.max(0, value - 1)) }
          else if (event.key === 'Enter') { event.preventDefault(); run(list[active]) }
        }} /></div>
      <ul className="palette-list" id="palette-list" role="listbox">
        {list.map((command, index) => <li key={command.id} id={'cmd-' + command.id} role="option" aria-selected={index === active}
          aria-disabled={command.disabled || undefined} className={(index === active ? 'active' : '') + (command.disabled ? ' disabled' : '')}
          onMouseEnter={() => setActive(index)} onClick={() => run(command)}>
          <Icon name={command.icon ?? 'command'} size={15} />
          <span className="palette-group">{command.group}</span>
          <span className="palette-label">{command.label}</span>
          {command.shortcut && <kbd>{command.shortcut}</kbd>}
        </li>)}
        {!list.length && <li className="palette-empty">Nenhum comando encontrado.</li>}
      </ul>
    </div>
  </Modal>
}

export function CloneDialog({ close, clone }: { close: () => void; clone: (url: string, folder: string) => void }) {
  const [url, setUrl] = useState('')
  const [folder, setFolder] = useState('')
  const [edited, setEdited] = useState(false)
  const name = edited ? folder : url.trim() ? suggestFolder(url) : ''
  return <Modal label="Clonar repositório" close={close}>
    <form className="prompt" onSubmit={event => {
      event.preventDefault()
      if (!url.trim() || !name.trim()) return
      close()
      clone(url.trim(), name.trim())
    }}>
      <h2>Clonar repositório</h2>
      <p>Cole o endereço do repositório. Depois você escolhe a pasta onde a cópia será criada. Para repositórios privados, o Git pode abrir a janela de login.</p>
      <label>Endereço<input autoFocus value={url} onChange={event => setUrl(event.target.value)} placeholder="https://github.com/usuario/projeto.git" required /></label>
      <label>Nome da pasta<input value={name} onChange={event => { setEdited(true); setFolder(event.target.value) }} required /></label>
      <div className="dialog-actions">
        <button type="button" className="secondary" onClick={close}>Cancelar</button>
        <button className="primary">Escolher destino e clonar</button>
      </div>
    </form>
  </Modal>
}
