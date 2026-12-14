import { useEffect } from 'react'
import { Confirm } from './components/Confirm'
import { MiddlePane } from './components/MiddlePane'
import { NoticeToasts } from './components/NoticeToasts'
import { SettingsPage } from './components/SettingsPage'
import { TeamPage } from './components/TeamPage'
import { PanelLayoutProvider, usePanelLayout, usePanelMove } from './components/PanelMoveMenu'
import { GitHubPanel } from './components/GitHubPanel'
import { ShortcutsPanel } from './components/ShortcutsPanel'
import { SidePanels } from './components/SidePanels'
import { SubtaskPanel } from './components/SubtaskPanel'
import { TaskList } from './components/TaskList'
import { BrainSection } from './brain/BrainSection'
import { DEFAULT_LAYOUT, type PanelId, type PanelSide } from './store/panelLayout'
import { TitleBar } from './components/TitleBar'
import type { AppStore } from './store/appStore'
import { StoreProvider, useAppState, useStore } from './store/context'
import { MobileNav } from './components/MobileNav'
import { isRemote, useIsPhone } from './remote'

function ErrorBar() {
  const store = useStore()
  const error = useAppState((s) => s.error)
  if (!error) return null
  return (
    <div className="errorbar" role="alert">
      {error}
      <button type="button" className="ghost" onClick={() => store.clearError()}>
        Fechar
      </button>
    </div>
  )
}

/** Pergunta única de sair de Time ou Configurações com alteração não salva. */
function LeaveConfirm() {
  const store = useStore()
  const ask = useAppState((s) => s.leaveAsk)
  const page = useAppState((s) => (s.teamOpen ? 'Time' : 'Configurações'))
  if (!ask) return null
  return (
    <Confirm
      title="Descartar alterações?"
      body={`A página ${page} tem alterações não salvas. Descartar apaga essas alterações.`}
      confirmLabel="Descartar"
      cancelLabel="Continuar editando"
      onConfirm={() => store.confirmLeave()}
      onCancel={() => store.cancelLeave()}
    />
  )
}

const BLOCKS: Record<PanelId, () => React.JSX.Element> = {
  tasks: TaskList,
  running: SidePanels,
  subtasks: SubtaskPanel,
  shortcuts: ShortcutsPanel,
  brain: () => <BrainSection />,
  github: GitHubPanel,
}

/** Coluna lateral: os blocos na ordem salva. Coluna sem bloco nem é desenhada. */
function SideColumn({ side }: { side: PanelSide }) {
  const layout = usePanelLayout() ?? DEFAULT_LAYOUT
  const ids = layout[side]
  const dragging = usePanelMove()?.dragging === true
  if (ids.length === 0 && !dragging) return null
  return (
    <div
      className={`col col-${side}${ids.includes('tasks') ? ' has-tasks' : ''}${ids.length === 0 ? ' drop-empty' : ''}`}
      data-side={side}
    >
      {ids.length === 0 && <div className="drop-empty-box">Solte aqui</div>}
      {ids.map((id) => {
        const Block = BLOCKS[id]
        return <Block key={id} />
      })}
    </div>
  )
}

function Shell() {
  const status = useAppState((s) => s.status)
  const hasProject = useAppState((s) => s.projectId !== null)
  const settingsOpen = useAppState((s) => s.settingsOpen)
  const teamOpen = useAppState((s) => s.teamOpen)
  const mobileCol = useAppState((s) => s.mobileCol)
  const phone = useIsPhone()
  const layout = usePanelLayout() ?? DEFAULT_LAYOUT
  // Celular: abas fixas Tarefas/Líder/Subtarefas, sempre com o layout padrão (o salvo é ignorado).
  const dragging = usePanelMove()?.dragging === true
  const tasksRight = layout.right.includes('tasks')
  const empty = `${tasksRight ? ' tasks-right' : ''}${layout.left.length === 0 && !dragging ? ' no-left' : ''}${layout.right.length === 0 && !dragging ? ' no-right' : ''}`
  return (
    <div className="app">
      <TitleBar />
      <ErrorBar />
      {settingsOpen && (status === 'loading' || !hasProject) ? (
        <div className="cols alone">
          <SettingsPage alone />
        </div>
      ) : status === 'loading' ? (
        <div className="empty">Carregando...</div>
      ) : !hasProject ? (
        <div className="empty empty-page">
          {isRemote()
            ? 'Nenhum projeto ainda. Adicione um projeto no app do computador.'
            : 'Nenhum projeto ainda. Abra o seletor de projeto (Ctrl+O), escolha "Adicionar projeto" e informe a pasta do repositório.'}
        </div>
      ) : (
        // Com Configurações aberta, o meio e a direita só ficam escondidos: o xterm do Líder continua montado.
        <div
          className={`cols ${settingsOpen ? 'settings-open' : ''} ${teamOpen ? 'team-open' : ''}${empty}`}
          data-col={mobileCol}
        >
          <SideColumn side="left" />
          <MiddlePane />
          <SideColumn side="right" />
          {settingsOpen && <SettingsPage />}
          {teamOpen && <TeamPage />}
        </div>
      )}
      {phone && status === 'ready' && hasProject && <MobileNav />}
      <LeaveConfirm />
      <NoticeToasts />
    </div>
  )
}

/** Tela de 3 colunas da maquete: tarefas, Líder ou entrega, subtarefas. */
export function App({ store }: { store: AppStore }) {
  useEffect(() => {
    void store.start()
    return () => store.stop()
  }, [store])
  const phone = useIsPhone()
  return (
    <StoreProvider store={store}>
      <PanelLayoutProvider layout={phone ? DEFAULT_LAYOUT : undefined}>
        <Shell />
      </PanelLayoutProvider>
    </StoreProvider>
  )
}
