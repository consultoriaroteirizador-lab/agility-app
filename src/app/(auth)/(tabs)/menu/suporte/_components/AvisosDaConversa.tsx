import { Box, Button, Text } from '@/components';
import { CHAT_OFFLINE_POLL_MS } from '@/domain/agility/chat/useCase/useGetChatMessages';
import { measure } from '@/theme';

interface AvisosDaConversaProps {
  typingIndicatorText: string | null;
  showOfflineNotice: boolean;
  isChatClosed: boolean;
  avisoEncerrado: string;
  onNovoAtendimento: () => void;
}

/**
 * Faixas entre a lista e o campo: digitação, sem tempo real (polling) e atendimento encerrado com
 * "Novo atendimento". `'use no memo'`: saiu da tela, que não é compilada pelo React Compiler.
 */
export function AvisosDaConversa({
  typingIndicatorText,
  showOfflineNotice,
  isChatClosed,
  avisoEncerrado,
  onNovoAtendimento,
}: AvisosDaConversaProps) {
  'use no memo';
  return (
    <>
        {/* Typing indicator */}
        {typingIndicatorText && (
          <Box px="x16" py="y8" backgroundColor="gray50">
            <Text preset="text12" color="gray500">
              {typingIndicatorText}
            </Text>
          </Box>
        )}

        {/* Sem tempo real: avisa e segue pelo polling REST */}
        {showOfflineNotice && (
          <Box backgroundColor="gray100" px="x16" py="y8" accessibilityRole="alert">
            <Text preset="text13" color="gray700" textAlign="center">
              {`Sem conexão em tempo real. Atualizando a cada ${CHAT_OFFLINE_POLL_MS / 1000} segundos.`}
            </Text>
          </Box>
        )}

        {/* Chat finalizado */}
        {isChatClosed && (
          <Box backgroundColor="gray100" px="x16" py="y12" alignItems="center" gap="y8">
            <Text preset="text13" color="gray600" textAlign="center">
              {avisoEncerrado}
            </Text>
            <Button
              title="Novo atendimento"
              preset="outline"
              onPress={onNovoAtendimento}
              width={measure.x300}
            />
          </Box>
        )}
    </>
  );
}
