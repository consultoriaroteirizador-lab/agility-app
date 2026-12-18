import { buildRoutingFormAnswers, decidirInicio, isPreRouteFormRequiredError, preRotaHref, temOutraEmAndamento } from '../preRota'

describe('temOutraEmAndamento', () => {
  it('outra rota IN_PROGRESS conta', () => {
    expect(temOutraEmAndamento('r-1', [{ id: 'r-2', status: 'IN_PROGRESS' }])).toBe(true)
  })

  it('a própria rota em andamento e outra só atribuída não contam', () => {
    expect(temOutraEmAndamento('r-1', [{ id: 'r-1', status: 'IN_PROGRESS' }, { id: 'r-2', status: 'ASSIGNED' }])).toBe(false)
  })

  it('sem rotas, não há outra', () => {
    expect(temOutraEmAndamento('r-1', [])).toBe(false)
  })
})

const pre = (status: 'PENDING' | 'ANSWERED' | 'WAIVED') => ({ formGroupId: 'fg-1', formGroupName: 'Saída', status })

describe('decidirInicio (item 14)', () => {
  const base = { routeId: 'r-1', routings: [] as { id: string; status: string }[] }

  it('outra rota em andamento bloqueia antes de tudo', () => {
    expect(
      decidirInicio({ ...base, routings: [{ id: 'r-2', status: 'IN_PROGRESS' }], preRouteForm: pre('PENDING') }),
    ).toBe('OUTRA_EM_ANDAMENTO')
  })

  it('PENDING abre o formulário pré-rota em vez de iniciar', () => {
    expect(decidirInicio({ ...base, preRouteForm: pre('PENDING') })).toBe('PRE_ROTA')
  })

  it.each([['ANSWERED', pre('ANSWERED')], ['WAIVED', pre('WAIVED')], ['sem pré-rota', null], ['backend antigo', undefined]])(
    '%s inicia direto',
    (_caso, preRouteForm) => {
      expect(decidirInicio({ ...base, preRouteForm })).toBe('INICIAR')
    },
  )

  it('a própria rota em andamento não conta como outra', () => {
    expect(decidirInicio({ ...base, routings: [{ id: 'r-1', status: 'IN_PROGRESS' }], preRouteForm: null })).toBe('INICIAR')
  })
})

describe('isPreRouteFormRequiredError', () => {
  const corpo = { code: 'PRE_ROUTE_FORM_REQUIRED', formGroupId: 'fg-1' }

  it.each([
    ['corpo direto', { response: { status: 409, data: corpo } }],
    ['envelope error', { response: { data: { error: corpo } } }],
    ['envelope message', { response: { data: { message: corpo } } }],
  ])('reconhece o 409 no %s', (_caso, erro) => {
    expect(isPreRouteFormRequiredError(erro)).toBe(true)
  })

  it.each([['outro 409', { response: { status: 409, data: { message: 'x' } } }], ['nulo', null]])('ignora %s', (_c, erro) => {
    expect(isPreRouteFormRequiredError(erro)).toBe(false)
  })
})

describe('buildRoutingFormAnswers', () => {
  const group = {
    id: 'fg-1',
    name: 'Saída',
    forms: [
      { id: 'f-1', formGroupId: 'fg-1', title: 'A', questions: [{ id: 'q-1', formId: 'f-1', text: 'Pneus?', responseType: 'TEXT', options: null }, { id: 'q-2', formId: 'f-1', text: 'Obs', responseType: 'TEXT', options: null, required: false }] },
      { id: 'f-2', formGroupId: 'fg-1', title: 'B', questions: [{ id: 'q-3', formId: 'f-2', text: 'Itens', responseType: 'MULTIPLE_CHOICE', options: ['x'] }] },
    ],
  } as any

  it('manda só as respostas não vazias, por formulário', () => {
    expect(buildRoutingFormAnswers(group, { 'q-1': 'Sim', 'q-2': '', 'q-3': [] })).toEqual([
      { formId: 'f-1', answers: [{ questionId: 'q-1', value: 'Sim' }] },
    ])
  })
})

it('preRotaHref aponta para a tela da rota', () => {
  expect(preRotaHref('r-1')).toEqual({ pathname: '/rotas-detalhadas/[id]/pre-rota', params: { id: 'r-1' } })
})
