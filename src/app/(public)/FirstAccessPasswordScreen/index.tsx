import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';

import {
    ActivityIndicator,
    Box,
    Button,
    PasswordValidateUI,
    ScreenBase,
    Text,
} from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import { FormInput } from '@/components/Form/FormInput';
import {
    formNewPasswordSchema,
    FormNewPasswordSchema,
    NEW_PASSWORD_MAX_LENGTH,
} from '@/formValidate/passwordRule';

import { useFirstAccessPasswordController } from './_hooks/useFirstAccessPasswordController';

/**
 * Primeiro acesso: o login com a senha provisória trouxe o motorista até aqui
 * (403 PASSWORD_CHANGE_REQUIRED). Ele define a senha definitiva e entra direto.
 * Substitui a antiga ChanceTemporaryPasswordScreen, que nunca abria: ela esperava
 * uma sessão que o Keycloak não emite enquanto a troca está pendente.
 */
export default function FirstAccessPasswordScreen() {
    const controller = useFirstAccessPasswordController();

    const { formState, handleSubmit, control, watch } = useForm<FormNewPasswordSchema>({
        mode: 'onChange',
        resolver: zodResolver(formNewPasswordSchema),
        defaultValues: { newPassword: '', newPasswordConfirmation: '' },
    });
    const passwordValue = watch('newPassword');

    function onSubmit({ newPassword }: FormNewPasswordSchema) {
        controller.submit(newPassword);
    }

    if (!controller.hasPending) {
        return <Box justifyContent='center' alignItems='center' flex={1}><ActivityIndicator /></Box>;
    }

    return (
        <ScreenBase
            buttonLeft={<ButtonBack />}
            title={<Text preset="textTitleScreen">Defina sua nova senha</Text>}
        >
            <Box justifyContent="space-between" paddingBottom="b12" flex={1} mt='t40'>
                <Box alignItems="center">
                    <Text preset="textParagraph" textAlign="center" mb="b16">
                        Este é o seu primeiro acesso. Troque a senha provisória por uma senha só sua.
                    </Text>
                    <Box marginVertical='y20'>
                        <FormInput
                            borderType='bottom'
                            control={control}
                            name="newPassword"
                            placeholder="Informe sua nova senha"
                            title="Nova senha"
                            maxLength={NEW_PASSWORD_MAX_LENGTH}
                            autoCapitalize="none"
                            secureTextEntry
                            textContentType="newPassword"
                            autoComplete="password-new"
                        />
                        <PasswordValidateUI
                            password={passwordValue ?? ''}
                            alignSelf="flex-start"
                            mt="t10"
                            mb="b16"
                        />
                    </Box>

                    <FormInput
                        borderType='bottom'
                        control={control}
                        name="newPasswordConfirmation"
                        placeholder="Confirme sua nova senha"
                        title="Confirmar senha"
                        maxLength={NEW_PASSWORD_MAX_LENGTH}
                        autoCapitalize="none"
                        secureTextEntry
                        textContentType="newPassword"
                        autoComplete="password-new"
                        contextMenuHidden
                    />

                    {controller.errorMessage ? (
                        <Text preset="textParagraph" color="redError" textAlign="center" mt="t20">
                            {controller.errorMessage}
                        </Text>
                    ) : null}
                </Box>
                <Box alignItems="center" gap="y16">
                    <Button
                        title={controller.isLoading ? 'Salvando...' : 'Salvar e entrar'}
                        onPress={handleSubmit(onSubmit)}
                        disabled={!formState.isValid || controller.isLoading}
                    />
                </Box>
            </Box>
        </ScreenBase>
    );
}
