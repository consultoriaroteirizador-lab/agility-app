import { Box, Text, TextButton } from '@/components';
import { measure } from '@/theme';

interface CabecalhoDaConversaProps {
  headerSubtitle: string;
  rascunho: boolean;
  isChatClosed: boolean;
  isConnected: boolean;
  podeEncerrar: boolean;
  onEncerrar: () => void;
}

/**
 * Faixa abaixo do título: protocolo/serviço/conexão, status "Em aberto"/"Finalizado", "Conectado" e o
 * botão "Encerrar". `'use no memo'`: saiu da tela, que não é compilada pelo React Compiler.
 */
export function CabecalhoDaConversa({
  headerSubtitle,
  rascunho,
  isChatClosed,
  isConnected,
  podeEncerrar,
  onEncerrar,
}: CabecalhoDaConversaProps) {
  'use no memo';
  return (
    <Box
      backgroundColor="white"
      px="x16"
      py="y12"
      borderBottomWidth={measure.m1}
      borderBottomColor="gray200"
    >
      <Box flexDirection="row" alignItems="center" gap="x8">
        <Text preset="text12" color="gray500">
          {headerSubtitle}
        </Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="x8" mt="y8">

        {/* Rascunho: ainda não há protocolo, então não há status "Em aberto". */}
        {!rascunho && (
        <Box
          backgroundColor={isChatClosed ? 'gray300' : 'gray200'}
          px="x12"
          py="y4"
          borderRadius="s16"
        >
          <Text
            preset="text12"
            color={isChatClosed ? 'gray700' : 'gray600'}
            fontWeightPreset='semibold'
          >
            {isChatClosed ? 'Finalizado' : 'Em aberto'}
          </Text>
        </Box>
        )}

        {isConnected && !isChatClosed && (
          <Box flexDirection="row" alignItems="center" gap="x4">
            <Box
              width={measure.x8}
              height={measure.y8}
              borderRadius="s4"
              backgroundColor="greenSuccess"
            />
            <Text preset="text10" color="greenSuccess">
              Conectado
            </Text>
          </Box>
        )}

        {podeEncerrar && (
          <Box flex={1} alignItems="flex-end">
            <TextButton
              title="Encerrar"
              preset="textPrimaryUnderline"
              onPress={onEncerrar}
            />
          </Box>
        )}
      </Box>
    </Box>
  );
}
