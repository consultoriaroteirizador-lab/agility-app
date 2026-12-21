import { BoxProps } from '@shopify/restyle';

import { passwordChecks } from '@/formValidate/passwordRule';
import { measure, Theme } from '@/theme';

import { Box } from '../BoxBackGround/BoxBackGround';
import { LocalIcon } from '../Icon/LocalIcon';
import { Text } from '../Text/Text';

interface PasswordValidateUIProps extends BoxProps<Theme> {
  password: string;
}

export function PasswordValidateUI({
  password,
  ...rest
}: PasswordValidateUIProps) {
  // A mesma regra do zod e do backend (formValidate/passwordRule): o checklist
  // fica todo verde exatamente quando a senha é aceita.
  const passwordValidation = passwordChecks(password);

  return (
    <Box {...rest}>
      <Box flexDirection="row" alignItems="center" gap="x4">
        <LocalIcon
          iconName={passwordValidation.length ? 'check' : 'circleClose'}
          size={measure.x10}
          color={passwordValidation.length ? 'greenSuccess' : 'redError'}
        />
        <Text color="gray300" preset="textParagraphSuperSmall">
          De 8 a 64 caracteres
        </Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="x4">
        <LocalIcon
          iconName={passwordValidation.hasLowercase ? 'check' : 'circleClose'}
          size={measure.x10}
          color={passwordValidation.hasLowercase ? 'greenSuccess' : 'redError'}
        />
        <Text color="gray300" preset="textParagraphSuperSmall">
          Letra minúscula
        </Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="x4">
        <LocalIcon
          iconName={passwordValidation.hasUppercase ? 'check' : 'circleClose'}
          size={measure.x10}
          color={passwordValidation.hasUppercase ? 'greenSuccess' : 'redError'}
        />
        <Text color="gray300" preset="textParagraphSuperSmall">
          Letra maiúscula
        </Text>
      </Box>
      <Box flexDirection="row" alignItems="center" gap="x4">
        <LocalIcon
          iconName={passwordValidation.hasNumber ? 'check' : 'circleClose'}
          size={measure.x10}
          color={passwordValidation.hasNumber ? 'greenSuccess' : 'redError'}
        />
        <Text color="gray300" preset="textParagraphSuperSmall">
          Número
        </Text>
      </Box>
    </Box>
  );
}
