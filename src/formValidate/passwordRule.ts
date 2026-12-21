import { z } from 'zod';

/**
 * Regra da senha nova: a MESMA do backend (`NEW_PASSWORD_PATTERN` em
 * agility-services/src/auth/first-access-password.ts). 8 a 64 caracteres, com
 * maiúscula, minúscula e número. A política do realm no Keycloak continua sendo a
 * autoridade final, e a recusa dela chega como mensagem do back.
 */
export const NEW_PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,64}$/;
export const NEW_PASSWORD_MAX_LENGTH = 64;

/** Itens do checklist da tela (PasswordValidateUI). Todos true ⇔ a regex passa. */
export function passwordChecks(password: string) {
  return {
    length: password.length >= 8 && password.length <= NEW_PASSWORD_MAX_LENGTH,
    hasLowercase: /[a-z]/.test(password),
    hasUppercase: /[A-Z]/.test(password),
    hasNumber: /\d/.test(password),
  };
}

export const formNewPasswordSchema = z
  .object({
    newPassword: z
      .string()
      .min(1, 'Favor digitar a nova senha')
      .regex(NEW_PASSWORD_PATTERN, ''),
    newPasswordConfirmation: z.string(),
  })
  .refine(data => data.newPassword === data.newPasswordConfirmation, {
    message: 'As senhas não correspondem.',
    path: ['newPasswordConfirmation'],
  });

export type FormNewPasswordSchema = z.infer<typeof formNewPasswordSchema>;
