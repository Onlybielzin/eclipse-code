import { useEffect } from 'react'
import { Confirm } from './components/Confirm'
import { MiddlePane } from './components/MiddlePane'
import { NoticeToasts } from './components/NoticeToasts'
import { SettingsPage } from './components/SettingsPage'
import { TeamPage } from './components/TeamPage'
import { SubtaskPanel } from './components/SubtaskPanel'
import { TaskList } from './components/TaskList'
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
  if (!ask) return null
  return (
    <Confirm
      fixed
      title="Descartar alterações?"
      body="Há alterações não salvas nesta página. Se você sair agora, elas serão perdidas."
      confirmLabel="Descartar"
      cancelLabel="Continuar editando"
      onConfirm={() => store.confirmLeave()}
      onCancel={() => store.cancelLeave()}
    />
  )
}

function Shell() {
  const status = useAppState((s) => s.status)
  const hasProject = useAppState((s) => s.projectId !== null)
  const settingsOpen = useAppState((s) => s.settingsOpen)
  const teamOpen = useAppState((s) => s.teamOpen)
  const mobileCol = useAppState((s) => s.mobileCol)
  const phone = useIsPhone()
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
        <div className="empty">
          {isRemote()
            ? 'Nenhum projeto ainda. Adicione um projeto no app do computador.'
            : 'Nenhum projeto ainda. Use "+ projeto" e informe a pasta do repositório.'}
        </div>
      ) : (
        // Com Configurações aberta, o meio e a direita só ficam escondidos: o xterm do Líder continua montado.
        <div
          className={`cols ${settingsOpen ? 'settings-open' : ''} ${teamOpen ? 'team-open' : ''}`}
          data-col={mobileCol}
        >
          <TaskList />
          <MiddlePane />
          <SubtaskPanel />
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
  return (
    <StoreProvider store={store}>
      <Shell />
    </StoreProvider>
  )
}
