// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppStore } from '../store/appStore'
import { StoreProvider } from '../store/context'
import { FakeApi, mockupData } from '../test/fakeApi'
import { SettingsPage } from './SettingsPage'

afterEach(cleanup)

let store: AppStore
function setup() {
  const api = new FakeApi(mockupData())
  api.agentLimits = {
    maxLiveAgents: 12,
    maxLiveMembersPerTask: null,
    idleStandbyHours: 0,
    releasedDoneHours: 24,
    leaderMode: 'chat',
  }
  store = new AppStore(api)
  render(
    <StoreProvider store={store}>
      <SettingsPage />
    </StoreProvider>,
  )
  return api
}
const menu = () => within(screen.getByRole('navigation', { name: 'Seções' }))
const field = async () => {
  const f = await screen.findByLabelText('Máximo de agentes vivos no app')
  await waitFor(() => expect(f).toHaveProperty('value', '12'))
  return f
}

describe('SettingsPage (menu e salvar por seção)', () => {
  it('começa em Agentes e troca de seção pelo menu, marcando a atual com aria-current', async () => {
    setup()
    expect(
      menu().getByRole('button', { name: 'Limites e Líder' }).getAttribute('aria-current'),
    ).toBe('page')
    expect(screen.getByRole('heading', { level: 2, name: 'Limites e Líder' })).toBeTruthy()
    fireEvent.click(menu().getByRole('button', { name: 'Cérebro' }))
    expect(screen.getByRole('heading', { level: 2, name: 'Cérebro' })).toBeTruthy()
    expect(menu().getByRole('button', { name: 'Cérebro' }).getAttribute('aria-current')).toBe(
      'page',
    )
    expect(
      menu().getByRole('button', { name: 'Limites e Líder' }).getAttribute('aria-current'),
    ).toBeNull()
    expect(screen.queryByLabelText('Máximo de agentes vivos no app')).toBeNull()
  })

  it('Salvar só aparece com mudança; mostra "Alterado: era X", marca o menu e chama o IPC', async () => {
    const api = setup()
    const input = await field()
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Descartar' })).toBeNull()
    fireEvent.change(input, { target: { value: '8' } })
    expect(screen.getByText('Alterado: era 12')).toBeTruthy()
    expect(
      within(menu().getByRole('button', { name: /Limites e Líder/ })).getByText('Alterado'),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() =>
      expect(api.callsTo('settings.save')).toEqual([expect.objectContaining({ maxLiveAgents: 8 })]),
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull())
    expect(screen.queryByText(/Alterado: era/)).toBeNull()
  })

  it('Descartar volta ao valor salvo e some com o pé', async () => {
    const api = setup()
    const input = await field()
    fireEvent.change(input, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }))
    expect(input).toHaveProperty('value', '12')
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    expect(api.callsTo('settings.save')).toEqual([])
  })

  it('trocar de seção com mudança pergunta antes; Cancelar fica, Descartar e trocar segue', async () => {
    const api = setup()
    fireEvent.change(await field(), { target: { value: '3' } })
    fireEvent.click(menu().getByRole('button', { name: 'Status' }))
    const ask = screen.getByRole('alertdialog', { name: 'Alterações não salvas' })
    expect(ask.textContent).toContain('Limites e Líder')
    expect(ask.textContent).toContain('Status')
    expect(screen.getByRole('heading', { level: 2, name: 'Limites e Líder' })).toBeTruthy()
    fireEvent.click(within(ask).getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByLabelText('Máximo de agentes vivos no app')).toHaveProperty('value', '3')
    fireEvent.click(menu().getByRole('button', { name: 'Status' }))
    fireEvent.click(screen.getByRole('button', { name: 'Descartar e trocar' }))
    expect(screen.getByRole('heading', { level: 2, name: 'Status' })).toBeTruthy()
    expect(api.callsTo('settings.save')).toEqual([])
    // Voltar a Agentes mostra o valor salvo, sem a mudança descartada.
    fireEvent.click(menu().getByRole('button', { name: 'Limites e Líder' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(await field()).toHaveProperty('value', '12')
  })

  it('sem mudança, trocar de seção não pergunta', async () => {
    setup()
    await field()
    fireEvent.click(menu().getByRole('button', { name: 'Menu Seguir' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Status no menu Seguir' })).toBeTruthy()
  })

  it('interruptor do Cérebro vale na hora, sem Salvar', async () => {
    const api = setup()
    fireEvent.click(menu().getByRole('button', { name: 'Cérebro' }))
    const sw = screen.getByRole('switch', { name: 'Cintilar' })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Salvar' })).toBeNull()
    expect(api.callsTo('settings.save')).toEqual([])
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('lista própria do Cérebro: setas e Enter escolhem; Esc fecha só a lista, Tab também', async () => {
    const api = setup()
    const esc = vi.spyOn(store, 'setSettingsOpen')
    void api
    fireEvent.click(menu().getByRole('button', { name: 'Cérebro' }))
    const btn = screen.getByRole('combobox', { name: 'Cor' })
    fireEvent.keyDown(btn, { key: 'ArrowDown' })
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    const list = screen.getByRole('listbox', { name: 'Cor' })
    expect(btn.getAttribute('aria-controls')).toBe(list.id)
    expect(list.getAttribute('aria-activedescendant')).toBeNull()
    const active = btn.getAttribute('aria-activedescendant')!
    expect(document.getElementById(active)?.getAttribute('role')).toBe('option')
    fireEvent.keyDown(btn, { key: 'ArrowDown' })
    expect(btn.getAttribute('aria-activedescendant')).not.toBe(active)
    fireEvent.keyDown(btn, { key: 'Enter' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(btn.textContent).toContain('Projeto')

    fireEvent.keyDown(btn, { key: 'ArrowDown' })
    fireEvent.keyDown(btn, { key: 'Escape' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    expect(esc).not.toHaveBeenCalled() // Esc não chegou à página

    fireEvent.keyDown(btn, { key: 'ArrowDown' })
    fireEvent.keyDown(btn, { key: 'Tab' })
    expect(btn.getAttribute('aria-expanded')).toBe('false')

    fireEvent.keyDown(btn, { key: 'Escape' }) // lista fechada: Esc fecha a página
    expect(esc).toHaveBeenCalledWith(false)
  })

  it('Abrir Time fica desabilitado sem projeto e diz o motivo', () => {
    setup()
    expect((screen.getByRole('button', { name: 'Abrir Time' }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(screen.getByText('Selecione um projeto para abrir o Time.')).toBeTruthy()
  })

  it('Abrir Time fecha Configurações e abre o Time', async () => {
    setup()
    await store.start()
    store.setSettingsOpen(true)
    const btn = await screen.findByRole('button', { name: 'Abrir Time' })
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false))
    expect(screen.queryByText('Selecione um projeto para abrir o Time.')).toBeNull()
    fireEvent.click(btn)
    expect(store.getState().teamOpen).toBe(true)
    expect(store.getState().settingsOpen).toBe(false)
  })

  it('Abrir Time com alteração não salva pergunta antes de sair', async () => {
    setup()
    await store.start()
    store.setSettingsOpen(true)
    fireEvent.change(await field(), { target: { value: '8' } })
    await waitFor(() => expect(store.getState().unsaved).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'Abrir Time' }))
    expect(store.getState().leaveAsk).toBe(true)
    expect(store.getState().teamOpen).toBe(false)
  })
})
