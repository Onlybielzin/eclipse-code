import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Task } from '@shared/domain'
import type {
  ReviewChanges,
  ReviewDiff,
  ReviewFile,
  ReviewFileContent,
  ReviewTree,
} from '@shared/review'
import { useStore } from '../store/context'
import { SidePanel } from './SidePanels'
import { Tip, useTooltip } from './tooltip'

type Selection = { kind: 'diff'; file: ReviewFile } | { kind: 'file'; path: string } | null

type Shown =
  | { kind: 'diff'; data: ReviewDiff }
  | { kind: 'file'; data: ReviewFileContent }
  | { kind: 'error'; message: string }
  | null

interface TreeNode {
  name: string
  path: string
  children: Map<string, TreeNode> | null // null = arquivo
}

function buildTree(paths: string[]): TreeNode {
  const root: TreeNode = { name: '', path: '', children: new Map() }
  for (const p of paths) {
    let node = root
    const parts = p.split('/')
    parts.forEach((part, i) => {
      const last = i === parts.length - 1
      const path = parts.slice(0, i + 1).join('/')
      let child = node.children?.get(part)
      if (!child) {
        child = { name: part, path, children: last ? null : new Map() }
        node.children?.set(part, child)
      }
      node = child
    })
  }
  return root
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function TreeRows({
  node,
  depth,
  open,
  toggle,
  selected,
  onPick,
}: {
  node: TreeNode
  depth: number
  open: Set<string>
  toggle: (path: string) => void
  selected: string | null
  onPick: (path: string) => void
}) {
  const kids = [...(node.children?.values() ?? [])].sort((a, b) => {
    const da = a.children ? 0 : 1
    const db = b.children ? 0 : 1
    return da - db || a.name.localeCompare(b.name)
  })
  return (
    <>
      {kids.map((k) => {
        const pad = { paddingLeft: 12 + depth * 12 }
        if (!k.children) {
          return (
            <li key={k.path}>
              <button
                type="button"
                className={`side-row review-row${selected === k.path ? ' on' : ''}`}
                style={pad}
                data-testid={`tree-file-${k.path}`}
                onClick={() => onPick(k.path)}
              >
                <span className="side-name">{k.name}</span>
              </button>
            </li>
          )
        }
        const isOpen = open.has(k.path)
        return (
          <li key={k.path}>
            <button
              type="button"
              className="side-row review-row"
              style={pad}
              aria-expanded={isOpen}
              data-testid={`tree-dir-${k.path}`}
              onClick={() => toggle(k.path)}
            >
              <span className="side-chev" aria-hidden="true">
                {isOpen ? '⌄' : '›'}
              </span>
              <span className="side-name">{k.name}</span>
            </button>
            {isOpen && (
              <ul className="side-list">
                <TreeRows
                  node={k}
                  depth={depth + 1}
                  open={open}
                  toggle={toggle}
                  selected={selected}
                  onPick={onPick}
                />
              </ul>
            )}
          </li>
        )
      })}
    </>
  )
}

/** Aba Revisão: arquivos mudados, árvore e leitura de diff ou arquivo. Só leitura. */
export function ReviewTab({ task }: { task: Task }) {
  const store = useStore()
  const [changes, setChanges] = useState<ReviewChanges | null>(null)
  const [tree, setTree] = useState<ReviewTree | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection>(null)
  const [wholeFile, setWholeFile] = useState(false)
  const [shown, setShown] = useState<Shown>(null)
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [rev, setRev] = useState(0)

  useEffect(() => {
    let alive = true
    setError(null)
    Promise.all([
      store.call('review.changes', { taskId: task.id }),
      store.call('review.tree', { taskId: task.id }),
    ]).then(
      ([c, t]) => {
        if (!alive) return
        setChanges(c)
        setTree(t)
      },
      (e: unknown) => alive && setError(message(e)),
    )
    return () => {
      alive = false
    }
  }, [store, task.id, rev])

  const path = selection ? (selection.kind === 'diff' ? selection.file.path : selection.path) : null
  const showFile = selection?.kind === 'file' || wholeFile
  const pathTip = useTooltip(path, { placement: 'bottom' })
  useEffect(() => {
    if (!path) return
    let alive = true
    const done = (s: Shown) => alive && setShown(s)
    const fail = (e: unknown) => done({ kind: 'error', message: message(e) })
    if (showFile) {
      store
        .call('review.file', { taskId: task.id, path })
        .then((data) => done({ kind: 'file', data }), fail)
    } else {
      store
        .call('review.diff', { taskId: task.id, path })
        .then((data) => done({ kind: 'diff', data }), fail)
    }
    return () => {
      alive = false
    }
  }, [store, task.id, path, showFile, rev])

  const root = useMemo(() => buildTree(tree?.paths ?? []), [tree])
  const toggleDir = useCallback(
    (p: string) =>
      setOpen((prev) => {
        const next = new Set(prev)
        if (!next.delete(p)) next.add(p)
        return next
      }),
    [],
  )
  const togglePanel = (id: string) => setCollapsed((c) => ({ ...c, [id]: !c[id] }))
  const pickFile = (p: string) => {
    setShown(null)
    setSelection({ kind: 'file', path: p })
  }
  const pickChange = (file: ReviewFile) => {
    setShown(null)
    setWholeFile(false)
    setSelection({ kind: 'diff', file })
  }

  const files = changes?.files ?? []
  return (
    <div className="review" data-testid="review-tab">
      <div className="review-bar">
        {changes && !changes.hasWorktree && (
          <span className="review-warn" data-testid="review-no-worktree">
            Tarefa sem worktree: a mudança vem da raiz do projeto e mistura outras tarefas.
          </span>
        )}
        <button type="button" className="ghost sp" onClick={() => setRev((n) => n + 1)}>
          Atualizar
        </button>
      </div>
      {error && <div className="empty">{error}</div>}
      <div className="review-body">
        <div className="review-side">
          <SidePanel
            id="review-changes"
            title="Mudados"
            count={files.length}
            countLabel={`${files.length} arquivos mudados`}
            collapsed={collapsed['changes'] === true}
            onToggle={() => togglePanel('changes')}
          >
            {changes && files.length === 0 ? (
              <p className="side-empty" data-testid="review-empty">
                Nenhuma mudança contra {changes.base}.
              </p>
            ) : (
              <ul className="side-list" aria-label="Arquivos mudados">
                {files.map((f) => (
                  <li key={f.path}>
                    <button
                      type="button"
                      className={`side-row review-row${path === f.path && selection?.kind === 'diff' ? ' on' : ''}`}
                      data-testid={`change-${f.path}`}
                      onClick={() => pickChange(f)}
                    >
                      <span className={`review-st st-${f.status}`}>{f.status}</span>
                      <Tip
                        className="side-name"
                        text={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path}
                      >
                        {f.path}
                      </Tip>
                      <span className="review-num">
                        {f.binary ? (
                          'bin'
                        ) : (
                          <>
                            <span className="review-add">+{f.added}</span>{' '}
                            <span className="review-del">-{f.removed}</span>
                          </>
                        )}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SidePanel>
          <SidePanel
            id="review-tree"
            title="Arquivos"
            count={tree?.paths.length ?? 0}
            countLabel={`${tree?.paths.length ?? 0} arquivos`}
            collapsed={collapsed['tree'] === true}
            onToggle={() => togglePanel('tree')}
          >
            <ul className="side-list" aria-label="Árvore de arquivos">
              <TreeRows
                node={root}
                depth={0}
                open={open}
                toggle={toggleDir}
                selected={selection?.kind === 'file' ? selection.path : null}
                onPick={pickFile}
              />
            </ul>
            {tree?.truncated && <p className="side-empty">Lista cortada: há arquivos demais.</p>}
          </SidePanel>
        </div>
        <div className="review-main" data-testid="review-main">
          {!selection && (
            <div className="empty">Escolha um arquivo para ver o diff ou o conteúdo.</div>
          )}
          {selection && (
            <div className="review-file-head">
              <span className="review-path" {...pathTip.props}>
                {path}
                {pathTip.tip}
              </span>
              {selection.kind === 'diff' && (
                <button
                  type="button"
                  className="ghost sp"
                  aria-pressed={wholeFile}
                  onClick={() => {
                    setShown(null)
                    setWholeFile((w) => !w)
                  }}
                >
                  {wholeFile ? 'Ver diff' : 'Arquivo inteiro'}
                </button>
              )}
            </div>
          )}
          {shown?.kind === 'error' && <div className="empty">{shown.message}</div>}
          {shown?.kind === 'diff' && <DiffBody diff={shown.data} />}
          {shown?.kind === 'file' && <FileBody file={shown.data} />}
        </div>
      </div>
    </div>
  )
}

function DiffBody({ diff }: { diff: ReviewDiff }) {
  if (diff.binary) return <div className="empty">Arquivo binário: sem diff de texto.</div>
  if (diff.lines.length === 0) return <div className="empty">Sem diferença de texto.</div>
  return (
    <div className="review-code" data-testid="review-diff">
      {diff.lines.map((l, i) => (
        <div key={i} className={`review-line ${l.kind}`} data-kind={l.kind}>
          <span className="review-no">{l.oldNo ?? ''}</span>
          <span className="review-no">{l.newNo ?? ''}</span>
          <span className="review-text">
            {l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : l.kind === 'ctx' ? ' ' : ''}
            {l.text}
          </span>
        </div>
      ))}
      {diff.truncated && <div className="review-note">Diff cortado em 1 MB.</div>}
    </div>
  )
}

function FileBody({ file }: { file: ReviewFileContent }) {
  const rows = useMemo(() => file.content.split('\n'), [file.content])
  if (file.binary) return <div className="empty">Arquivo binário: o conteúdo não é mostrado.</div>
  return (
    <div className="review-code" data-testid="review-file">
      {rows.map((t, i) => (
        <div key={i} className="review-line ctx">
          <span className="review-no">{i + 1}</span>
          <span className="review-text">{t}</span>
        </div>
      ))}
      {file.truncated && <div className="review-note">Arquivo cortado em 1 MB.</div>}
    </div>
  )
}
