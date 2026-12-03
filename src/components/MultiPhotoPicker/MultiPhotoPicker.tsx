import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Dimensions, Image as RNImage, TouchableOpacity, View } from 'react-native';

import * as ImagePicker from 'expo-image-picker';

import { UploadProgress } from '@/domain/agility/service/serviceUploadUtils';
import { useAppTheme } from '@/hooks/useAppTheme';
import { Theme, measure } from '@/theme';

import { Box } from '../BoxBackGround/BoxBackGround';
import { Icon } from '../Icon/Icon';
import { Text } from '../Text/Text';


export type MultiPhotoPickerProps = {
  photos: ImagePicker.ImagePickerAsset[];
  onPhotosChange: (photos: ImagePicker.ImagePickerAsset[]) => void;
  maxPhotos?: number;
  uploadProgress?: Map<number, UploadProgress>;
  label?: string;
  allowCamera?: boolean;
  /** false esconde o "+" da galeria: a foto só sai da câmera (nota do abastecimento). */
  allowGallery?: boolean;
  labelPreset?: keyof Theme['textVariants'];
  padding?: string;
  backgroundColor?: string;
  /** Lado do quadrado de cada foto/botão em px. Default: (largura da tela - 64) / 3. */
  photoSize?: number;
  /** Passa SÓ a foto da câmera por aqui antes de `onPhotosChange` (carimbo do comprovante). */
  processCapture?: (asset: ImagePicker.ImagePickerAsset) => Promise<ImagePicker.ImagePickerAsset>;
  /** `true` enquanto `processCapture` roda: a tela trava avançar/voltar até a foto entrar. */
  onBusyChange?: (busy: boolean) => void;
};

const SCREEN_WIDTH = Dimensions.get('window').width;
const PHOTO_SIZE = (SCREEN_WIDTH - 64) / 3;

export default function MultiPhotoPicker({
  photos,
  onPhotosChange,
  maxPhotos = 5,
  uploadProgress,
  label = 'Fotos',
  allowCamera = true,
  allowGallery = true,
  labelPreset = 'textParagraph',
  padding = 'm12',
  backgroundColor = 'transparent',
  photoSize = PHOTO_SIZE,
  processCapture,
  onBusyChange,
}: MultiPhotoPickerProps) {
  const { colors, borderRadii } = useAppTheme();

  // Ícone proporcional ao quadrado, e não fixo em 32: com `photoSize` menor um
  // ícone fixo ocuparia metade do botão. A razão 0.32 foi escolhida porque
  // reproduz exatamente o tamanho de hoje no default (~99dp * 0.32 ≈ 32), então
  // nenhuma tela que não passa `photoSize` muda de aparência.
  const iconSize = Math.round(photoSize * 0.32);

  // `processCapture` leva segundos (GPS + desenho do carimbo): nesse meio-tempo a
  // câmera fica bloqueada e a foto entra na lista ATUAL, não na de quando o
  // motorista tocou — senão uma foto removida voltaria ou outra se perderia.
  const [carimbando, setCarimbando] = useState(false);
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  // A tela saiu com o carimbo pendente: o stamper devolve a foto ORIGINAL (sem
  // carimbo), e `onPhotosChange` pode ser de um estado que sobrevive à tela
  // (`ParadaContext.setPhotos`). Essa foto é descartada, não anexada.
  const montadoRef = useRef(true);
  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
    };
  }, []);

  const requestPermission = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      alert('Precisamos de permissão para acessar suas fotos');
      return false;
    }
    return true;
  };

  const pickPhotos = async () => {

    const hasPermission = await requestPermission();
    if (!hasPermission) return;

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsMultipleSelection: true,
      selectionLimit: maxPhotos - photos.length,
      quality: 0.8,
      orderedSelection: true,
    });

    if (!result.canceled && result.assets) {
      onPhotosChange([...photos, ...result.assets]);
    }
  };

  const takePhoto = async () => {
    if (!allowCamera || carimbando) return;

    const { status } = await ImagePicker.requestCameraPermissionsAsync();
    if (status !== 'granted') {
      alert('Precisamos de permissão para acessar sua câmera');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
      allowsEditing: false,
    });

    if (!result.canceled && result.assets && result.assets[0]) {
      if (!processCapture) {
        onPhotosChange([...photos, result.assets[0]]);
        return;
      }
      setCarimbando(true);
      onBusyChange?.(true);
      try {
        const foto = await processCapture(result.assets[0]);
        if (montadoRef.current) onPhotosChange([...photosRef.current, foto]);
      } finally {
        // A tela é avisada mesmo com o picker desmontado: não pode ficar travada.
        if (montadoRef.current) setCarimbando(false);
        onBusyChange?.(false);
      }
    }
  };

  const removePhoto = (index: number) => {
    const newPhotos = [...photos];
    newPhotos.splice(index, 1);
    onPhotosChange(newPhotos);
  };

  const renderPhoto = ({
    item,
    index
  }: {
    item: ImagePicker.ImagePickerAsset & { __uploadStatus?: 'uploading' | 'uploaded' | 'failed' };
    index: number;
  }) => {
    const progress = uploadProgress?.get(index);
    const status = item.__uploadStatus;
    const showUploadingOverlay = !progress && status === 'uploading';
    const showFailedBadge = status === 'failed';

    return (
      <View
        style={{
          width: photoSize,
          height: photoSize,
          position: 'relative',
          // Mesmo espaço que separa os botões de câmera/galeria da primeira foto.
          marginRight: 8,
        }}
      >
        <RNImage
          source={{ uri: item.uri }}
          style={{
            width: '100%',
            height: '100%',
            borderRadius: borderRadii.s8,
          }}
        />

        {!progress && !showUploadingOverlay && (
          <View
            style={{
              position: 'absolute',
              top: 4,
              right: 4,
            }}
          >
            <TouchableOpacity
              style={{
                width: measure.x24,
                height: measure.y24,
                borderRadius: 12,
                justifyContent: 'center',
                alignItems: 'center',
                backgroundColor: colors.redError,
              }}
              onPress={() => removePhoto(index)}
            >
              <Icon name="close" size={16} color="white" />
            </TouchableOpacity>
          </View>
        )}

        {progress && (
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              borderRadius: borderRadii.s8,
              justifyContent: 'center',
              alignItems: 'center',
              backgroundColor: colors.overlayBlack70,
            }}
          >
            <Text color="white" fontWeightPreset="bold" preset="text14">
              {progress.percentage}%
            </Text>
          </View>
        )}

        {showUploadingOverlay && (
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              borderRadius: borderRadii.s8,
              justifyContent: 'center',
              alignItems: 'center',
              backgroundColor: colors.overlayBlack70,
            }}
          >
            <Text color="white" fontWeightPreset="bold" preset="text12">
              Enviando…
            </Text>
          </View>
        )}

        {showFailedBadge && (
          <View
            style={{
              position: 'absolute',
              bottom: 4,
              left: 4,
              right: 4,
              backgroundColor: colors.redError,
              borderRadius: borderRadii.s8,
              paddingVertical: 2,
              paddingHorizontal: 4,
              alignItems: 'center',
            }}
          >
            <Text color="white" fontWeightPreset="bold" preset="text12">
              Falhou
            </Text>
          </View>
        )}
      </View>
    );
  };

  const renderAddButton = () => {
    if (!allowGallery || photos.length >= maxPhotos) return null;

    return (
      <TouchableOpacity
        onPress={pickPhotos}
        style={{
          width: photoSize,
          height: photoSize,
          backgroundColor: colors.gray50,
          borderWidth: measure.m2,
          borderColor: colors.gray200,
          borderRadius: borderRadii.s8,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Icon name="add" size={iconSize} color="gray700" />
      </TouchableOpacity>
    );
  };

  const renderCameraButton = () => {
    if (!allowCamera || photos.length >= maxPhotos) return null;

    return (
      <TouchableOpacity
        onPress={takePhoto}
        disabled={carimbando}
        style={{
          width: photoSize,
          height: photoSize,
          backgroundColor: colors.gray50,
          borderWidth: measure.m2,
          borderColor: colors.gray200,
          borderRadius: borderRadii.s8,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        {carimbando ? (
          <ActivityIndicator color={colors.gray700} />
        ) : (
          <Icon name="photo-camera" size={iconSize} color="gray700" />
        )}
      </TouchableOpacity>
    );
  };

  return (
    <Box
      backgroundColor={backgroundColor as never}
      padding={padding as never}
    >
      <Text
        preset={labelPreset as never}
        marginBottom="y4"
        color="colorTextPrimary"
        fontWeightPreset="bold"
      >
        {label} ({photos.length}/{maxPhotos})
      </Text>

      <FlatList
        horizontal
        data={photos}
        renderItem={renderPhoto}
        keyExtractor={(item, index) => index.toString()}
        ListHeaderComponent={
          <View style={{ flexDirection: 'row', gap: 8, marginRight: 8 }}>
            {renderAddButton()}
            {renderCameraButton()}
          </View>
        }
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingRight: 16 }}
      />
    </Box>
  );
}
