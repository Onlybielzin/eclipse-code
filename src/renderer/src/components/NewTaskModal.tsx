import { useEffect, useState, type FormEvent } from 'react'
import { DEFAULT_BRANCH_PREFIX, slugify } from '@shared/branch'
import { MAX_DESCRIPTION_CHARS, MAX_TASK_NAME_CHARS } from '@shared/schemas'
import { truncateAtWord } from '@shared/taskName'
import { useAppState, useStore } from '../store/context'
import { BaseBranchField, type BranchesState } from './BaseBranchField'
import { Scrim, useDialog } from './Modal'

type Kind = 'team' | 'term'

const KINDS: { id: Kind; icon: string; label: string; hint: string }[] = [
  {
    id: 'team',
    icon: 'L',
    label: 'Com Líder e time',
    hint: 'O Líder divide o trabalho em subtarefas.',
  },
  { id: 'term', icon: '$', label: 'Terminal', hint: 'Shell comum, sem agente.' },
]

const nf = new Intl.NumberFormat('pt-BR')

/** Contador "n/limite" ligado ao campo por aria-describedby; avisa a partir de 90%. */
function Counter({ id, used, max }: { id: string; used: number; max: number }) {
  return (
    <span id={id} className={`nt-count${used >= max * 0.9 ? ' warn' : ''}`}>
      <span aria-hidden="true">
        {nf.format(used)}/{nf.format(max)}
      </span>
      <span className="sr-only">
        {nf.format(used)} de {nf.format(max)} caracteres
      </span>
    </span>
  )
}

/** Modal "Nova tarefa": 2 cartões de tipo, nome, onde roda e prévia do que será criado. */
export function NewTaskModal({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const project = useAppState((s) => s.projects.find((p) => p.id === s.projectId) ?? null)
  const [kind, setKind] = useState<Kind>('team')
  // null = padrão do tipo; depois que o usuário escolhe, a escolha vale para os 2 tipos.
  const [picked, setPicked] = useState<boolean | null>(null)
  const worktree = picked ?? kind !== 'term'
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  // null = branch padrão do projeto (envia sem baseBranch).
  const [base, setBase] = useState<string | null>(null)
  const tasks = useAppState((s) => s.tasks)
  const projectId = project?.id ?? null
  const [branches, setBranches] = useState<BranchesState>({
    status: 'loading',
    defaultBranch: null,
    branches: [],
  })
  useEffect(() => {
    if (!projectId) return
    let live = true
    store
      .call('projects.branches', { projectId })
      .then((r) => live && setBranches({ status: 'ready', ...r }))
      .catch(() => live && setBranches((b) => ({ ...b, status: 'error' })))
    return () => {
      live = false
    }
  }, [store, projectId])
  const [busy, setBusy] = useState(false)
  // Sem título, a 1ª linha não vazia da descrição vira o nome (o Líder renomeia depois).
  const firstLine =
    description
      .split('\n')
      .find((l) => l.trim() !== '')
      ?.trim() ?? ''
  const name = title.trim() || truncateAtWord(firstLine)
  const baseBranch = base?.trim() ?? ''
  const canCreate = name !== '' && !busy

  const dialog = useDialog<HTMLFormElement>(onClose)

  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    if (!canCreate) return
    setBusy(true)
    try {
      const task = await store.createTask({
        title: name,
        ...(description.trim() ? { description: description.trim() } : {}),
        kind: kind === 'team' ? 'team' : 'solo',
        useWorktree: worktree,
        ...(worktree && baseBranch ? { baseBranch } : {}),
      })
      if (task) onClose()
    } finally {
      setBusy(false)
    }
  }

  const second =
    kind === 'team'
      ? 'Abre o Líder com o prompt da tarefa'
      : 'Abre só o shell. Não ocupa vaga de agente'

  return (
    <Scrim onDismiss={onClose}>
      <form
        ref={dialog}
        className="modal newtask-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-task-title"
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.ctrlKey) void submit()
        }}
      >
        <header className="modal-head">
          <h2 id="new-task-title">Nova tarefa</h2>
          <p>Projeto: {project?.name ?? ''}</p>
        </header>

        <div className="nt-types" role="radiogroup" aria-label="Tipo">
          {KINDS.map((k) => (
            <button
              key={k.id}
              type="button"
              className="nt-type"
              role="radio"
              aria-checked={kind === k.id}
              onClick={() => setKind(k.id)}
            >
              <span className={`nt-ic ${k.id}`} aria-hidden="true">
                {k.icon}
              </span>
              <b>{k.label}</b>
              <small>{k.hint}</small>
            </button>
          ))}
        </div>

        <div className="modal-field">
          <div className="nt-label">
            <label htmlFor="nt-title">Título</label>
            <Counter id="nt-title-count" used={title.length} max={MAX_TASK_NAME_CHARS} />
          </div>
          <input
            id="nt-title"
            aria-describedby="nt-title-count"
            className="field"
            data-autofocus
            value={title}
            maxLength={MAX_TASK_NAME_CHARS}
            placeholder="ex: relatório por oferta (opcional se houver descrição)"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className="modal-field">
          <div className="nt-label">
            <label htmlFor="nt-desc">Descrição</label>
            <Counter id="nt-desc-count" used={description.length} max={MAX_DESCRIPTION_CHARS} />
          </div>
          <textarea
            id="nt-desc"
            aria-describedby="nt-desc-count"
            className="field"
            rows={4}
            value={description}
            maxLength={MAX_DESCRIPTION_CHARS}
            placeholder="Detalhes do pedido (opcional). O agente lê o título e a descrição para nomear a tarefa."
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="nt-row">
          <div className="modal-field">
            <span id="nt-where">Onde roda</span>
            <div className="nt-seg" role="radiogroup" aria-labelledby="nt-where">
              <button
                type="button"
                role="radio"
                aria-checked={worktree}
                onClick={() => setPicked(true)}
              >
                Worktree nova
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={!worktree}
                onClick={() => setPicked(false)}
              >
                Pasta do projeto
              </button>
            </div>
          </div>
        </div>

        {worktree && (
          <BaseBranchField
            value={base}
            onChange={setBase}
            branches={branches}
            tasks={tasks}
            projectId={projectId}
          />
        )}

        <div className="nt-preview" data-testid="new-task-preview">
          <span>
            {worktree
              ? `Cria a branch ${DEFAULT_BRANCH_PREFIX}${slugify(name)} a partir de ${baseBranch || branches.defaultBranch || 'branch padrão'}`
              : `Roda em ${project?.rootPath ?? ''}, sem worktree`}
          </span>
          <span>{second}</span>
          {!worktree && kind === 'team' && (
            <span className="nt-warn">
              O Líder e os membros mexem direto na branch atual do projeto
            </span>
          )}
        </div>

        <footer className="modal-actions">
          <span className="nt-keys">Ctrl Enter cria · Esc fecha</span>
          <button type="button" className="ghost" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="primary" disabled={!canCreate}>
            {busy ? 'Criando...' : 'Criar tarefa'}
          </button>
        </footer>
      </form>
    </Scrim>
  )
}
