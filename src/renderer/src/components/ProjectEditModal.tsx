import { useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Project } from '@shared/domain'
import {
  BG_COLORS,
  FG_COLORS,
  PANEL_HEX,
  contrastRatio,
  parseHexInput,
  type ColorChoice,
} from '@shared/projectColor'
import { useStore } from '../store/context'
import { Scrim, useDialog } from './Modal'
import { WorktreesFolderField } from './WorktreesFolderField'

/** Estado de uma fileira de cor: paleta ou "Personalizada" com campo hex. */
function useColorField(initial: string | null, choices: ColorChoice[]) {
  const [picked, setPicked] = useState(initial)
  const [custom, setCustom] = useState(
    initial !== null && !choices.some((c) => c.value === initial),
  )
  const [draft, setDraft] = useState(custom ? (initial ?? '') : '')
  // Cor gravada com alfa (#rrggbbaa) segue valida enquanto o texto nao muda.
  const parsed = draft === initial ? initial : parseHexInput(draft)
  const invalid = custom && parsed === null
  const value = custom ? parsed : picked
  return { value, custom, draft, invalid, setPicked, setCustom, setDraft, picked }
}
type ColorField = ReturnType<typeof useColorField>

const CUSTOM = 'Personalizada'

function ColorRow({
  id,
  label,
  choices,
  field,
  text,
}: {
  id: string
  label: string
  choices: ColorChoice[]
  field: ColorField
  /** Fileira do texto: a amostra mostra a letra "A" na cor. */
  text?: boolean
}) {
  const labels = [...choices.map((c) => c.label), CUSTOM]
  const current = field.custom
    ? CUSTOM
    : (choices.find((c) => c.value === field.picked)?.label ?? '')
  const choose = (name: string) => {
    if (name === CUSTOM) return field.setCustom(true)
    field.setCustom(false)
    field.setPicked(choices.find((c) => c.label === name)?.value ?? null)
  }
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement) return
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0
    if (step === 0) return
    e.preventDefault()
    const i = labels.indexOf(current)
    const next = (i + step + labels.length) % labels.length
    choose(labels[next]!)
    e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[next]?.focus()
  }
  const errId = `${id}-err`
  return (
    <div className="modal-field">
      <span id={`${id}-l`}>{label}</span>
      <div className="pc-row" role="radiogroup" aria-labelledby={`${id}-l`} onKeyDown={onKey}>
        {labels.map((name) => {
          const value = choices.find((c) => c.label === name)?.value ?? null
          const sample = name !== CUSTOM && value !== null
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={current === name}
              aria-label={name}
              tabIndex={current === name || (current === '' && name === labels[0]) ? 0 : -1}
              className={`pc-sw${sample ? '' : ' wide'}`}
              style={sample ? (text ? { color: value } : { background: value }) : undefined}
              onClick={() => choose(name)}
            >
              {sample ? (text ? 'A' : '') : name}
            </button>
          )
        })}
      </div>
      {field.custom && (
        <>
          <div className="pc-custom">
            <input
              className="field"
              value={field.draft}
              maxLength={9}
              placeholder="#rrggbb"
              spellCheck={false}
              aria-label={`${label}: valor hexadecimal`}
              aria-invalid={field.invalid}
              aria-describedby={field.invalid ? errId : undefined}
              onChange={(e) => field.setDraft(e.target.value)}
            />
            <span
              className="pc-sample"
              aria-hidden="true"
              style={{ background: field.value ?? 'transparent' }}
            />
          </div>
          {field.invalid && (
            <p id={errId} className="pc-err" role="alert">
              Cor inválida. Use o formato #rrggbb.
            </p>
          )}
        </>
      )}
    </div>
  )
}

/**
 * Modal "Editar projeto": renomeia e, numa area separada, exclui (com confirmacao).
 * So fecha quando o main aceita; se recusar, o erro do store aparece e a modal fica.
 */
export function ProjectEditModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const store = useStore()
  const [name, setName] = useState(project.name)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [worktreesPath, setWorktreesPath] = useState(project.worktreesPath)
  const fg = useColorField(project.textColor, FG_COLORS)
  const bg = useColorField(project.bgColor, BG_COLORS)

  const dialog = useDialog<HTMLFormElement>(onClose, input)

  const trimmed = name.trim()
  const run = async (work: () => Promise<boolean>) => {
    setBusy(true)
    try {
      if (await work()) onClose()
    } finally {
      setBusy(false)
    }
  }

  const save = (e: FormEvent) => {
    e.preventDefault()
    if (!canSave) return
    void run(() =>
      store.renameProject(project.id, trimmed, {
        ...(fg.value !== project.textColor && { textColor: fg.value }),
        ...(bg.value !== project.bgColor && { bgColor: bg.value }),
        ...(worktreesPath !== project.worktreesPath && { worktreesPath }),
      }),
    )
  }

  const colorsChanged =
    fg.value !== project.textColor ||
    bg.value !== project.bgColor ||
    worktreesPath !== project.worktreesPath
  const colorInvalid = fg.invalid || bg.invalid
  const canSave = !!trimmed && !colorInvalid && (trimmed !== project.name || colorsChanged)
  const ratio = contrastRatio(fg.value, bg.value, PANEL_HEX)
  const hasColor = fg.value !== null || bg.value !== null

  return (
    <Scrim onDismiss={onClose}>
      <form
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-project-title"
        onSubmit={save}
      >
        <header className="modal-head">
          <h2 id="edit-project-title">Editar projeto</h2>
          <p>{project.rootPath}</p>
        </header>

        <label className="modal-field">
          <span>Nome do projeto</span>
          <input
            ref={input}
            className="field"
            value={name}
            maxLength={200}
            onChange={(e) => setName(e.target.value)}
          />
        </label>

        <WorktreesFolderField
          value={worktreesPath}
          onChange={setWorktreesPath}
          disabled={busy}
          note="Vale para as tarefas novas. As worktrees que já existem ficam onde estão."
        />

        <ColorRow id="pc-fg" label="Cor do texto" choices={FG_COLORS} field={fg} text />
        <ColorRow id="pc-bg" label="Cor do fundo" choices={BG_COLORS} field={bg} />

        <div className="modal-field">
          <span>Prévia</span>
          <div className="pc-preview">
            {hasColor ? (
              <span
                className="rt-proj tag"
                style={{ color: fg.value ?? undefined, background: bg.value ?? undefined }}
              >
                {trimmed || project.name}
              </span>
            ) : (
              <span className="rt-proj">{trimmed || project.name}</span>
            )}
            <span className="pc-ratio">Contraste {ratio.toFixed(1).replace('.', ',')}:1</span>
          </div>
        </div>
        {!colorInvalid && ratio < 4.5 && (
          <p className="modal-note warn" role="status">
            Contraste baixo: o nome fica difícil de ler.
          </p>
        )}

        <section className="modal-danger" aria-label="Excluir projeto">
          <b>Excluir projeto</b>
          {confirming ? (
            <>
              <p className="modal-note bad" role="alert">
                O projeto, as tarefas e o histórico saem do app. A pasta e as worktrees no disco
                ficam como estão.
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="ghost"
                  disabled={busy}
                  onClick={() => setConfirming(false)}
                >
                  Voltar
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => void run(() => store.removeProject(project.id))}
                >
                  Excluir de vez
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Excluir projeto
            </button>
          )}
        </section>

        <footer className="modal-actions">
          <button type="button" className="ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || !canSave}
            aria-describedby={colorInvalid ? 'pc-fg-err pc-bg-err' : undefined}
          >
            Salvar
          </button>
          {colorInvalid && <span className="pc-err">Salvar indisponível: corrija a cor.</span>}
        </footer>
      </form>
    </Scrim>
  )
}
