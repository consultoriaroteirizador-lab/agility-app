import React, { useRef, useState } from 'react';
import { TouchableOpacity, View, StyleSheet } from 'react-native';

import { useTheme } from '@shopify/restyle';
import SignatureScreen from 'react-native-signature-canvas';

import { TextVariantsPreset, Theme } from '@/theme';
import { measure } from '@/theme/spacing';

import { ActivityIndicator } from '../ActivityIndicator/ActivityIndicator';
import { Box } from '../BoxBackGround/BoxBackGround';
import { TouchableOpacityBox } from '../RestyleComponent/RestyleComponent';
import { Text } from '../Text/Text';

/** Menos que isso não é uma imagem: o cabeçalho de um PNG válido sozinho já passa de 60 bytes. */
const MIN_BYTES_DA_IMAGEM = 100;

/**
 * A assinatura que o quadro devolveu tem desenho. Recusa o que não é imagem: com o quadro sem tamanho (a WebView
 * ainda sem layout), o canvas devolve `data:,` ou uma imagem de poucos bytes, e isso chegava ao servidor como
 * assinatura (em 17/12 subiram PNGs de 3 bytes).
 */
export function assinaturaTemDesenho(dataUrl: string | null | undefined): boolean {
  const base64 = /^data:image\/[a-z+.-]+;base64,(.*)$/i.exec(dataUrl ?? '')?.[1] ?? '';
  return Math.floor((base64.replace(/=+$/, '').length * 3) / 4) >= MIN_BYTES_DA_IMAGEM;
}

export const ASSINATURA_VAZIA = 'Assine no quadro antes de confirmar.';

type SignatureCanvasProps = {
  onClear: () => void;
  onSave: (signatureUri: string) => void;
  onEmpty?: () => void;
  height?: number;
  penColor?: string;
  backgroundColor?: keyof Theme['colors'];
  preset?: TextVariantsPreset;
  padding?: keyof Theme['spacing'];
  borderWidth?: number;
  borderColor?: keyof Theme['colors'];
  borderRadius?: keyof Theme['borderRadii'];
};

export default function SignatureCanvas({
  onClear,
  onSave,
  onEmpty,
  height = 200,
  penColor = 'black',
  backgroundColor = 'white',
  preset = 'textParagraph',
  padding = 'm12',
  borderWidth = 1,
  borderColor,
  borderRadius = 's20',
}: SignatureCanvasProps) {
  const ref = useRef<any>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [vazia, setVazia] = useState(false);
  const theme = useTheme<Theme>();

  const handleOK = async (signature: string) => {
    if (!assinaturaTemDesenho(signature)) {
      handleEmpty();
      return;
    }
    setIsLoading(true);
    try {
      await onSave(signature);
    } finally {
      setIsLoading(false);
    }
  };

  // Confirmar sem desenho: avisa no próprio quadro, e quem usa o quadro não recebe nada para salvar.
  const handleEmpty = () => {
    setVazia(true);
    onEmpty?.();
  };

  const handleClear = () => {
    setVazia(false);
    ref.current?.clearSignature();
    onClear();
  };

  const handleConfirm = () => {
    ref.current?.readSignature();
  };

  // Webview style - hide footer but keep canvas interactive
  const style = `
    .m-signature-pad--footer {
      display: none;
    }
    .m-signature-pad {
      border: none;
    }
    .m-signature-pad--body {
      border: none;
    }
    .m-signature-pad--canvas {
      touch-action: none;
    }
  `;

  // Get actual color values for the signature canvas
  const backgroundColorValue = theme.colors[backgroundColor];

  return (
    <Box
      backgroundColor={backgroundColor}
      height={height}
      borderWidth={borderWidth}
      borderColor={borderColor}
      borderRadius={borderRadius}
      overflow="hidden"
    >
      {/* Container View para garantir touch events funcionem corretamente */}
      <View style={styles.canvasContainer}>
        <SignatureScreen
          ref={ref}
          onOK={handleOK}
          onEmpty={handleEmpty}
          onBegin={() => setVazia(false)}
          onClear={handleClear}
          autoClear={false}
          descriptionText=""
          clearText="Limpar"
          confirmText="Confirmar"
          webStyle={style}
          penColor={penColor}
          dataURL=""
          backgroundColor={backgroundColorValue}
        />
      </View>

      {isLoading && (
        <TouchableOpacityBox
          position="absolute"
          top={measure.t0}
          right={measure.r0}
          bottom={measure.b0}
          left={measure.l0}
          backgroundColor="overlayBlack50"
          justifyContent="center"
          alignItems="center"
        >
          <ActivityIndicator />
          <Text
            marginTop="y4"
            color="white"
            preset={preset}
          >
            Salvando assinatura...
          </Text>
        </TouchableOpacityBox>
      )}

      {vazia && (
        <Text color="colorTextError" preset="text14" textAlign="center" paddingTop="y4">
          {ASSINATURA_VAZIA}
        </Text>
      )}

      <TouchableOpacityBox
        backgroundColor="grayLight95"
        padding={padding}
        flexDirection="row"
        justifyContent="space-around"
      >
        <TouchableOpacity
          onPress={handleClear}
          disabled={isLoading}
        >
          <Text color="primary100" preset="text14">
            Limpar
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={handleConfirm}
          disabled={isLoading}
        >
          <Text
            color="primary100"
            preset="text14"
          >
            Confirmar
          </Text>
        </TouchableOpacity>
      </TouchableOpacityBox>
    </Box>
  );
}

const styles = StyleSheet.create({
  canvasContainer: {
    flex: 1,
    width: '100%',
  },
});
