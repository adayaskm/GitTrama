import { useEffect, useMemo, useState } from 'react'
import { assemble, parseConflicts, resolveBlock, type Choice, type ConflictPart } from '../conflict.ts'
import type { Action, Repository } from '../contracts.ts'
import { highlight, languageFor } from '../highlight.ts'

type Block = Extract<ConflictPart, { kind: 'conflict' }>

function Lines({ text, language, tone }: { text: string | null; language: string | null; tone: string }) {
  if (text === null) return <div className="merge-code empty">Sem versão base (use merge.conflictStyle=diff3 para vê-la).</div>
  const lines = text.replace(/\n$/, '').split('\n')
  return <div className={'merge-code ' + tone}>
    {text === '' ? <div className="merge-line muted">(vazio)</div> : lines.map((line, index) => <div className="merge-line" key={index}>
      {highlight(line.replace(/\r$/, ''), language).map((token, tokenIndex) => <span key={tokenIndex} className={token.kind === 'plain' ? undefined : 'tok-' + token.kind}>{token.text}</span>)}
      {!line && ' '}
    </div>)}
  </div>
}

const choiceLabels: [Exclude<Choice, null>, string][] = [
  ['ours', 'Atual'], ['theirs', 'Outra'], ['ours-theirs', 'Atual + outra'], ['theirs-ours', 'Outra + atual'], ['base', 'Base'],
]

export function MergeEditor({ repo, path, busy, act, ask }: {
  repo: Repository; path: string; busy: boolean; act: (action: Action) => void;
  ask: (title: string, description: string, run: () => void) => void
}) {
  const [content, setContent] = useState<string | null>(null)
  const [failure, setFailure] = useState('')
  const [choices, setChoices] = useState<Choice[]>([])
  const [custom, setCustom] = useState<(string | null)[]>([])
  const [free, setFree] = useState<string | null>(null)
  useEffect(() => {
    let stale = false
    setContent(null); setFailure(''); setChoices([]); setCustom([]); setFree(null)
    window.marco.diff(repo.path, { source: 'conflict', path, side: 'working' }).then(result => {
      if (stale) return
      if (result.ok) setContent(result.value)
      else setFailure(result.message)
    }).catch(() => { if (!stale) setFailure('Não foi possível ler o arquivo em conflito.') })
    return () => { stale = true }
  }, [repo, path])
  const parts = useMemo(() => content === null ? null : parseConflicts(content), [content])
  const blocks = useMemo(() => (parts ?? []).filter((part): part is Block => part.kind === 'conflict'), [parts])
  const language = languageFor(path)
  if (failure) return <div className="alert" role="alert">{failure}</div>
  if (content === null) return <div className="diff-empty">Carregando conflito…</div>

  const result = free ?? (parts ? assemble(parts, choices, custom) : content)
  const pending = parts ? blocks.filter((_, index) => !choices[index] && custom[index] == null).length : 0
  const save = () => ask('Salvar e marcar como resolvido', path + (pending ? ' ainda tem ' + pending + ' bloco(s) sem escolha; os marcadores continuarão no arquivo.' : ' será salvo e incluído no stage.'),
    () => act({ type: 'editConflict', path, expected: content, content: result }))
  const pickAll = (choice: Choice) => { setChoices(blocks.map(() => choice)); setCustom([]); setFree(null) }

  return <div className="merge-editor">
    <div className="merge-toolbar">
      <strong>{parts ? blocks.length + (blocks.length === 1 ? ' conflito' : ' conflitos') : 'Sem marcadores de conflito'}</strong>
      {parts && <span className={pending ? 'status danger' : 'status good'}>{pending ? pending + ' pendente(s)' : 'Tudo escolhido'}</span>}
      <span className="spacer" />
      {parts && <>
        <button className="plain" disabled={busy} onClick={() => pickAll('ours')}>Tudo atual</button>
        <button className="plain" disabled={busy} onClick={() => pickAll('theirs')}>Tudo da outra</button>
      </>}
      <button className="plain" onClick={() => setFree(free === null ? result : null)}>{free === null ? 'Editar resultado' : 'Voltar aos blocos'}</button>
    </div>
    {free === null && parts ? <div className="merge-blocks">
      {(() => {
        let conflict = -1
        return parts.map((part, partIndex) => {
          if (part.kind === 'text') {
            const lines = part.text.replace(/\n$/, '').split('\n')
            const shown = lines.length > 6 ? [...lines.slice(0, 3), '⋯ ' + (lines.length - 6) + ' linhas iguais ⋯', ...lines.slice(-3)] : lines
            return <pre key={partIndex} className="merge-context">{shown.join('\n')}</pre>
          }
          conflict++
          const index = conflict
          const chosen = choices[index] ?? null
          const edited = custom[index]
          const setChoice = (choice: Choice) => {
            setChoices(list => { const next = [...list]; next[index] = choice; return next })
            setCustom(list => { const next = [...list]; next[index] = null; return next })
          }
          return <section key={partIndex} className={'merge-block' + (chosen || edited != null ? ' resolved' : '')} aria-label={'Conflito ' + (index + 1)}>
            <header>
              <strong>Conflito {index + 1}</strong>
              <span className="merge-choices" role="group" aria-label="Escolher resultado">
                {choiceLabels.filter(([choice]) => choice !== 'base' || part.base !== null).map(([choice, label]) =>
                  <button key={choice} className="plain" aria-pressed={chosen === choice && edited == null} onClick={() => setChoice(choice)}>{label}</button>)}
                <button className="plain" aria-pressed={edited != null} onClick={() => setCustom(list => {
                  const next = [...list]
                  next[index] = edited != null ? null : resolveBlock(part, chosen) ?? part.ours + part.theirs
                  return next
                })}>Editar</button>
              </span>
            </header>
            <div className={'merge-columns' + (part.base === null ? ' two' : '')}>
              <div><h4>Atual <small>{part.oursLabel}</small></h4><Lines text={part.ours} language={language} tone="ours" /></div>
              {part.base !== null && <div><h4>Base</h4><Lines text={part.base} language={language} tone="base" /></div>}
              <div><h4>Outra <small>{part.theirsLabel}</small></h4><Lines text={part.theirs} language={language} tone="theirs" /></div>
            </div>
            {edited != null
              ? <textarea className="merge-custom" aria-label={'Texto do conflito ' + (index + 1)} value={edited}
                onChange={event => setCustom(list => { const next = [...list]; next[index] = event.target.value; return next })} />
              : chosen && <div className="merge-preview"><h4>Resultado</h4><Lines text={resolveBlock(part, chosen) ?? ''} language={language} tone="result" /></div>}
          </section>
        })
      })()}
    </div> : <textarea className="conflict-editor" aria-label="Resultado do arquivo" value={result} onChange={event => setFree(event.target.value)} />}
    <div className="merge-footer">
      <button className="secondary" disabled={busy} onClick={() => ask('Usar a versão atual inteira', path, () => act({ type: 'resolve', path, side: 'ours' }))}>Arquivo atual</button>
      <button className="secondary" disabled={busy} onClick={() => ask('Usar a outra versão inteira', path, () => act({ type: 'resolve', path, side: 'theirs' }))}>Arquivo da outra</button>
      <span className="spacer" />
      <button className="primary" disabled={busy} onClick={save}>Salvar resolução</button>
    </div>
  </div>
}
