// src/app/(auth)/(tabs)/menu/abastecimento/historico.tsx

import React, { useRef } from 'react';
import { FlatList, RefreshControl } from 'react-native';

import { ActivityIndicator, Box, ScreenBase, Text, TouchableOpacityBox } from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import {
    FUEL_LABEL,
    discardPendingFuelEntry,
    formatFilledAt,
    formatLiters,
    inconsistencyText,
    reimbursementText,
    toPendingFuelEntry,
    useInfiniteMyFuelEntries,
    type FuelEntry,
    type PendingFuelEntry,
} from '@/domain/agility/fuelEntry';
import { requestOutboxDrain, useOutboxItems } from '@/services/outbox';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';
import { formatCurrency } from '@/utils/formatCurrency';

function Linha({ item }: { item: FuelEntry }) {
    const aviso = inconsistencyText(item);
    const anulado = item.status === 'VOIDED';
    return (
        <Box py="y12" borderBottomWidth={1} borderColor="gray200" opacity={anulado ? 0.6 : 1}>
            <Box flexDirection="row" justifyContent="space-between">
                <Text fontWeightPreset="semibold">{formatFilledAt(item.filledAt)}</Text>
                <Text fontWeightPreset="semibold">{formatCurrency(item.totalValue, true)}</Text>
            </Box>
            <Text mt="t4" color="colorTextSecondary">{`${FUEL_LABEL[item.fuelType]} · ${formatLiters(item.liters)}`}</Text>
            {anulado && (
                <Text mt="t4" fontSize={measure.m12} color="colorTextSecondary">
                    {item.voidReason ? `Anulado pela central: ${item.voidReason}` : 'Anulado pela central'}
                </Text>
            )}
            {item.reimbursement && (
                <Text mt="t4" fontSize={measure.m12} color="colorTextSecondary">
                    {reimbursementText(item.reimbursement)}
                </Text>
            )}
            {!anulado && aviso && (
                <Text mt="t4" fontSize={measure.m12} color="colorTextWarning">
                    {aviso}
                </Text>
            )}
        </Box>
    );
}

/** Lançamento que ainda está na fila do aparelho: esperando a rede, ou recusado pelo back (aí só resta descartar). */
function LinhaPendente({ item }: { item: PendingFuelEntry }) {
    const { showToast } = useToastService();
    const descartando = useRef(false);
    const { detail } = item;

    async function descartar() {
        if (descartando.current) return;
        descartando.current = true;
        try {
            await discardPendingFuelEntry(item.id);
        } catch {
            showToast({ message: 'Não foi possível descartar. Tente de novo.', type: 'error' });
        } finally {
            descartando.current = false;
        }
    }

    return (
        <Box py="y12" borderBottomWidth={1} borderColor="gray200">
            {detail ? (
                <>
                    <Box flexDirection="row" justifyContent="space-between">
                        <Text fontWeightPreset="semibold">{formatFilledAt(detail.filledAt)}</Text>
                        <Text fontWeightPreset="semibold">{formatCurrency(detail.totalValue, true)}</Text>
                    </Box>
                    <Text mt="t4" color="colorTextSecondary">{`${FUEL_LABEL[detail.fuelType]} · ${formatLiters(detail.liters)}`}</Text>
                </>
            ) : (
                <Text fontWeightPreset="semibold">Lançamento sem detalhes</Text>
            )}
            {item.failed ? (
                <Text mt="t4" fontSize={measure.m12} color="colorTextWarning">
                    {`Não enviado: ${item.lastError ?? 'erro desconhecido'}`}
                </Text>
            ) : (
                <Text mt="t4" fontSize={measure.m12} color="colorTextSecondary">
                    Aguardando envio
                </Text>
            )}
            {(item.failed || !detail) && (
                <TouchableOpacityBox testID={`descartar-${item.id}`} accessibilityRole="button" mt="t4" py="y8" alignSelf="flex-start" onPress={descartar}>
                    <Text color="redError" fontWeightPreset="semibold">
                        Descartar
                    </Text>
                </TouchableOpacityBox>
            )}
        </Box>
    );
}

export default function MeusAbastecimentosScreen() {
    const pendentes = useOutboxItems('FUEL_ENTRY').map(toPendingFuelEntry);
    const { items, isLoading, isError, isFetchNextPageError, isFetchingNextPage, loadMore, refetch, isRefreshing } = useInfiniteMyFuelEntries();
    const titulo = <Text preset="textTitleScreen">Meus abastecimentos</Text>;
    // Primeiro o que ainda não chegou ao servidor; a lista do servidor segue igual logo abaixo.
    const pendentesNoTopo = pendentes.length > 0 ? <Box>{pendentes.map((p) => <LinhaPendente key={p.id} item={p} />)}</Box> : null;
    // Puxar para atualizar também tenta mandar o que está na fila: é o gesto de quem acha que algo ficou para trás.
    const atualizar = () => {
        requestOutboxDrain();
        refetch();
    };

    // A primeira página pode levar até o timeout: a fila do aparelho já está à mão e aparece desde já.
    if (isLoading) {
        return (
            <ScreenBase buttonLeft={<ButtonBack />} title={titulo}>
                {pendentesNoTopo}
                <Box flex={1} justifyContent="center" alignItems="center">
                    <ActivityIndicator size="large" />
                </Box>
            </ScreenBase>
        );
    }

    // Falhou a primeira página: "nenhum abastecimento" mentiria.
    if (isError && items.length === 0) {
        return (
            <ScreenBase buttonLeft={<ButtonBack />} title={titulo}>
                {pendentesNoTopo}
                <Box flex={1} justifyContent="center" alignItems="center" p="m24">
                    <Text color="colorTextSecondary" textAlign="center">
                        Não foi possível carregar seus abastecimentos.
                    </Text>
                    <TouchableOpacityBox testID="historico-erro" accessibilityRole="button" mt="t16" p="m12" onPress={refetch}>
                        <Text color="colorTextPrimary" fontWeightPreset="semibold">
                            Tentar novamente
                        </Text>
                    </TouchableOpacityBox>
                </Box>
            </ScreenBase>
        );
    }

    return (
        <ScreenBase buttonLeft={<ButtonBack />} title={titulo}>
            <FlatList
                data={items}
                keyExtractor={(i) => i.id}
                renderItem={({ item }) => <Linha item={item} />}
                ListHeaderComponent={pendentesNoTopo}
                onEndReached={loadMore}
                onEndReachedThreshold={0.4}
                refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={atualizar} />}
                ListEmptyComponent={
                    pendentes.length > 0 ? null : (
                        <Box py="y40" alignItems="center">
                            <Text color="colorTextSecondary">Nenhum abastecimento registrado ainda.</Text>
                        </Box>
                    )
                }
                ListFooterComponent={
                    isFetchingNextPage ? (
                        <ActivityIndicator />
                    ) : isFetchNextPageError ? (
                        <TouchableOpacityBox p="m12" alignItems="center" onPress={loadMore}>
                            <Text color="colorTextPrimary">Falha ao carregar mais. Tocar para tentar de novo.</Text>
                        </TouchableOpacityBox>
                    ) : null
                }
            />
        </ScreenBase>
    );
}
