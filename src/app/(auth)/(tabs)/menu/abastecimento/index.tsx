// src/app/(auth)/(tabs)/menu/abastecimento/index.tsx

import React, { useState } from 'react';
import { ScrollView, Switch } from 'react-native';

import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import { useRouter } from 'expo-router';

import { erroDeRede } from '@/api/apiErrorMessage';
import { ActivityIndicator, Box, BRLInput, Button, Input, ScreenBase, Text, TouchableOpacityBox } from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import Modal from '@/components/Modal/Modal';
import { MultiPhotoPicker } from '@/components/MultiPhotoPicker';
import {
    CONFIRM_PRICE_FIX,
    CONFIRM_PRICE_SEND,
    CONFIRM_PRICE_TITLE,
    confirmPriceMessage,
    FUEL_LABEL,
    FUEL_TYPES,
    formatHours,
    formatKm,
    fuelContextErrorMessage,
    fuelEntryErrorMessage,
    entryDiffersFromPayload,
    FUEL_QUEUED_TOAST,
    fuelEntrySuccessToast,
    isPricePerLiterPlausible,
    pricePerLiterCents,
    pricePerLiterText,
    pricePerLiterWarningText,
    REPLAYED_ENTRY_MESSAGE,
    TOTAL_VALUE_LABEL,
    compressReceipt,
    enqueueFuelEntry,
    useCreateFuelEntry,
    useFuelEntryContext,
    validateFuelForm,
    type FuelEntrySendInput,
    type FuelFormState,
    type FuelPayer,
    type FuelType,
} from '@/domain/agility/fuelEntry';
import { useSubmitLock } from '@/hooks/useSubmitLock';
import { getCurrentCoords } from '@/services/location/getCurrentCoords';
import { useOutboxOwner } from '@/services/outbox';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

type Campos = Omit<FuelFormState, 'fuelType'>;
const INICIAL: Campos = { litersText: '', totalValueCents: null, odometerText: '', hourMeterText: '', fullTank: true, paidBy: 'COMPANY', stationName: '', photo: null, odometerPhoto: null };
const PAGADORES: { value: FuelPayer; label: string }[] = [
    { value: 'COMPANY', label: 'Empresa' },
    { value: 'DRIVER', label: 'Eu' },
];

function Chip({ selected, label, onPress }: { selected: boolean; label: string; onPress: () => void }) {
    return (
        <TouchableOpacityBox
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={onPress}
            px="x16"
            py="y8"
            borderRadius="s8"
            borderWidth={1}
            borderColor={selected ? 'primary100' : 'gray200'}
            backgroundColor={selected ? 'primary10' : undefined}
        >
            <Text>{label}</Text>
        </TouchableOpacityBox>
    );
}

export default function AbastecerScreen() {
    const router = useRouter();
    const { showToast } = useToastService();
    const { context, isLoading, error, refetch } = useFuelEntryContext();
    const { createFuelEntry } = useCreateFuelEntry();
    const owner = useOutboxOwner();
    const { run, isSubmitting } = useSubmitLock();
    const [campos, setCampos] = useState<Campos>(INICIAL);
    // Uma chave por tentativa de lançar: o segundo toque depois de um erro de rede a reenvia igual (o back
    // devolve o lançamento já gravado, não um segundo). Só o sucesso troca a chave.
    const [idempotencyKey, setIdempotencyKey] = useState(() => Crypto.randomUUID());
    const [confirmandoPreco, setConfirmandoPreco] = useState(false);
    const [escolhido, setEscolhido] = useState<FuelType | null>(null);
    const update = (patch: Partial<Campos>) => setCampos((c) => ({ ...c, ...patch }));

    const titulo = <Text preset="textTitleScreen">Abastecer</Text>;

    if (isLoading) {
        return (
            <ScreenBase buttonLeft={<ButtonBack />} title={titulo}>
                <Box flex={1} justifyContent="center" alignItems="center">
                    <ActivityIndicator size="large" />
                </Box>
            </ScreenBase>
        );
    }

    // Sem contexto não há placa nem veículo: o 422 do back diz o motivo (sem veículo, outra filial, elétrico).
    // Só sem contexto, nunca por `isError`: o envio invalida a chave, e sem rede a nova busca falha com o
    // contexto antigo ainda em `data`. Trocar o formulário pelo painel aí some com o que foi digitado.
    if (!context) {
        return (
            <ScreenBase buttonLeft={<ButtonBack />} title={titulo}>
                <Box flex={1} justifyContent="center" alignItems="center" p="m24">
                    <Ionicons name="alert-circle" size={40} color="#F44336" />
                    <Text mt="t16" color="colorTextSecondary" textAlign="center">
                        {fuelContextErrorMessage(error)}
                    </Text>
                    <TouchableOpacityBox testID="abastecer-contexto-erro" accessibilityRole="button" mt="t16" p="m12" onPress={() => refetch()}>
                        <Text color="colorTextPrimary" fontWeightPreset="semibold">
                            Tentar novamente
                        </Text>
                    </TouchableOpacityBox>
                </Box>
            </ScreenBase>
        );
    }

    const fuelType = escolhido ?? context.defaultFuelType;
    // F3 item 19: o veículo L/h lança o horímetro do painel no lugar do odômetro.
    const porHora = context.efficiencyType === 'L_H';
    const { payload, problem } = validateFuelForm({ ...campos, fuelType }, porHora ? 'L_H' : 'KM_L');

    const precoLitro = pricePerLiterCents(campos.litersText, campos.totalValueCents);
    const precoSuspeito = precoLitro !== null && !isPricePerLiterPlausible(precoLitro);

    // Preço por litro fora da faixa: confirma antes de enviar. A chave de idempotência e o lock ficam em enviar().
    function handleEnviar() {
        if (!payload || !campos.photo || !campos.odometerPhoto) return Promise.resolve();
        if (precoSuspeito) {
            setConfirmandoPreco(true);
            return Promise.resolve();
        }
        return enviar();
    }

    async function enviar() {
        setConfirmandoPreco(false);
        if (!payload || !campos.photo || !campos.odometerPhoto) return;
        const photo = campos.photo;
        const odometerPhoto = campos.odometerPhoto;
        await run(async () => {
            // O instante do toque, uma vez: o envio direto, a fila e o replay pela mesma chave levam o mesmo horário.
            const filledAt = new Date().toISOString();
            let input: FuelEntrySendInput | undefined;
            try {
                // F3 item 20: a posição vai junto quando o GPS responde (best-effort, nunca lança, desiste em 5 s).
                const posicao = await getCurrentCoords();
                const coords = posicao ? { latitude: posicao.latitude, longitude: posicao.longitude } : undefined;
                // Comprime aqui: o que vai à fila é o mesmo arquivo que iria ao back, e não a foto original da câmera.
                const [receiptUri, odometerUri] = await Promise.all([compressReceipt(photo), compressReceipt(odometerPhoto)]);
                input = { payload, receiptUri, odometerUri, idempotencyKey, filledAt, coords };
                const entry = await createFuelEntry(input);
                setIdempotencyKey(Crypto.randomUUID());
                // A mesma chave devolve o lançamento da tentativa anterior: se o motorista editou depois, avisa.
                showToast(
                    entryDiffersFromPayload(entry, payload) ? { message: REPLAYED_ENTRY_MESSAGE, type: 'success' } : fuelEntrySuccessToast(entry),
                );
                // `replace`: voltar não reabre o formulário preenchido.
                router.replace('/menu/abastecimento/historico');
            } catch (e) {
                // Sem rede ou timeout: o lançamento vai para a fila com a mesma chave (se a request chegou ao back, o
                // envio da fila é o replay dela). Se nem a fila guarda (disco cheio), cai no erro e o formulário fica.
                if (input && owner && erroDeRede(e)) {
                    try {
                        await enqueueFuelEntry(input, owner);
                        setIdempotencyKey(Crypto.randomUUID());
                        showToast({ message: FUEL_QUEUED_TOAST, type: 'success' });
                        router.replace('/menu/abastecimento/historico');
                        return;
                    } catch {
                        // segue para o erro abaixo
                    }
                }
                // O que foi digitado fica: a tela não sai daqui no erro.
                showToast({ message: fuelEntryErrorMessage(e), type: 'error' });
            }
        });
    }

    return (
        <ScreenBase buttonLeft={<ButtonBack />} title={titulo}>
            <ScrollView keyboardShouldPersistTaps="handled">
                <Box pt="t16" gap="y16">
                    <Box>
                        <Text fontSize={measure.m14} color="colorTextSecondary">
                            Veículo
                        </Text>
                        <Text fontSize={measure.m20} fontWeightPreset="bold">
                            {context.plate}
                        </Text>
                    </Box>

                    <Box>
                        <Text fontSize={measure.m14} fontWeightPreset="semibold" mb="b8">
                            Combustível
                        </Text>
                        <Box flexDirection="row" gap="x8">
                            {FUEL_TYPES.map((f) => (
                                <Chip key={f} selected={fuelType === f} label={FUEL_LABEL[f]} onPress={() => setEscolhido(f)} />
                            ))}
                        </Box>
                    </Box>

                    <Input
                        title="Litros"
                        placeholder="Ex.: 45,5"
                        keyboardType="decimal-pad"
                        value={campos.litersText}
                        onChangeText={(litersText: string) => update({ litersText })}
                    />

                    <Box>
                        <Text fontSize={measure.m14} fontWeightPreset="semibold" mb="b8">
                            {TOTAL_VALUE_LABEL}
                        </Text>
                        <BRLInput valueCents={campos.totalValueCents} onChangeCents={(totalValueCents: number | null) => update({ totalValueCents })} placeholder="R$ 0,00" />
                        {precoLitro !== null && (
                            <Text mt="t4" fontSize={measure.m12} color={precoSuspeito ? 'colorTextWarning' : 'colorTextSecondary'}>
                                {precoSuspeito ? pricePerLiterWarningText(precoLitro) : pricePerLiterText(precoLitro)}
                            </Text>
                        )}
                    </Box>

                    {porHora ? (
                    <Box>
                        <Input
                            title="Horímetro do painel (h)"
                            placeholder="Ex.: 1010,5"
                            keyboardType="decimal-pad"
                            value={campos.hourMeterText}
                            onChangeText={(hourMeterText: string) => update({ hourMeterText })}
                        />
                        {context.lastHourMeter != null && (
                            <Text mt="t4" fontSize={measure.m12} color="colorTextSecondary">
                                {`Último registrado: ${formatHours(context.lastHourMeter)}`}
                            </Text>
                        )}
                    </Box>
                    ) : (
                    <Box>
                        <Input
                            title="Odômetro do painel (km)"
                            placeholder="Ex.: 48210"
                            keyboardType="number-pad"
                            value={campos.odometerText}
                            onChangeText={(odometerText: string) => update({ odometerText })}
                        />
                        {context.lastOdometerKm !== null && (
                            <Text mt="t4" fontSize={measure.m12} color="colorTextSecondary">
                                {`Último registrado: ${formatKm(context.lastOdometerKm)}`}
                            </Text>
                        )}
                    </Box>
                    )}

                    <MultiPhotoPicker
                        label={porHora ? 'Foto do horímetro' : 'Foto do odômetro'}
                        maxPhotos={1}
                        allowGallery={false}
                        photos={campos.odometerPhoto ? [campos.odometerPhoto as never] : []}
                        onPhotosChange={(fotos) =>
                            update({ odometerPhoto: fotos[0] ? { uri: fotos[0].uri, width: fotos[0].width, height: fotos[0].height } : null })
                        }
                    />

                    <Box flexDirection="row" alignItems="center" justifyContent="space-between">
                        <Text fontSize={measure.m14} fontWeightPreset="semibold">
                            Tanque cheio
                        </Text>
                        <Switch value={campos.fullTank} onValueChange={(fullTank) => update({ fullTank })} />
                    </Box>

                    <Box>
                        <Text fontSize={measure.m14} fontWeightPreset="semibold" mb="b8">
                            Quem pagou
                        </Text>
                        <Box flexDirection="row" gap="x8">
                            {PAGADORES.map((p) => (
                                <Chip key={p.value} selected={campos.paidBy === p.value} label={p.label} onPress={() => update({ paidBy: p.value })} />
                            ))}
                        </Box>
                        {campos.paidBy === 'DRIVER' && context.reimbursable && (
                            <Text mt="t4" fontSize={measure.m12} color="colorTextSecondary">
                                Vira um pedido de reembolso, aprovado pela central.
                            </Text>
                        )}
                    </Box>

                    <Input
                        title="Posto (opcional)"
                        placeholder="Nome do posto"
                        maxLength={120}
                        value={campos.stationName}
                        onChangeText={(stationName: string) => update({ stationName })}
                    />

                    <MultiPhotoPicker
                        label="Foto da nota"
                        maxPhotos={1}
                        allowGallery={false}
                        photos={campos.photo ? [campos.photo as never] : []}
                        onPhotosChange={(fotos) => update({ photo: fotos[0] ? { uri: fotos[0].uri, width: fotos[0].width, height: fotos[0].height } : null })}
                    />

                    <Box mt="t8">
                        <Button title="Enviar" onPress={handleEnviar} isLoading={isSubmitting} disabled={!payload || isSubmitting} />
                    </Box>

                    {problem && (
                        <Text fontSize={measure.m12} color="colorTextSecondary" textAlign="center">
                            {problem}
                        </Text>
                    )}

                    <TouchableOpacityBox testID="abastecer-historico" mb="b24" alignItems="center" onPress={() => router.push('/menu/abastecimento/historico')}>
                        <Text color="colorTextPrimary">Meus abastecimentos</Text>
                    </TouchableOpacityBox>
                </Box>
            </ScrollView>

            <Modal
                preset="action"
                isVisible={confirmandoPreco && !isSubmitting}
                title={CONFIRM_PRICE_TITLE}
                text={precoLitro !== null ? confirmPriceMessage(precoLitro) : ''}
                buttonActionTitle={CONFIRM_PRICE_SEND}
                buttonCloseTitle={CONFIRM_PRICE_FIX}
                onPress={enviar}
                onClose={() => setConfirmandoPreco(false)}
            />
        </ScreenBase>
    );
}
