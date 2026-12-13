import React from 'react'

import { useLocalSearchParams } from 'expo-router'

import { PreRotaFormulario } from './_components/PreRotaFormulario'

/** Formulário pré-rota (F2 item 14): aberto pelo "Iniciar Rota" quando o pré-rota está pendente. */
export default function PreRotaScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  return <PreRotaFormulario routeId={id} />
}
