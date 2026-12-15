module.exports = {
  extends: 'expo',
  plugins: ['import', 'unused-imports'],
  overrides: [
    {
      files: ['*.ts', '*.tsx'],
      rules: {
        'import/order': [
          'error',
          {
            groups: ['external', 'builtin', 'internal', 'parent', 'sibling'],
            pathGroups: [
              {
                pattern: 'react+(|-native)',
                group: 'external',
                position: 'before',
              },
              {
                pattern:
                  '@+(routes|screens|components|hooks|theme|store|functions)',
                group: 'internal',
                position: 'before',
              },
              {
                pattern: './',
                group: 'internal',
                position: 'before',
              },
            ],
            pathGroupsExcludedImportTypes: ['react+(|-native)'],
            alphabetize: {
              order: 'asc',
              caseInsensitive: true,
            },
            'newlines-between': 'always',
          },
        ],
        'unused-imports/no-unused-imports': 'error',
        'unused-imports/no-unused-vars': [
          'warn',
          { vars: 'all', varsIgnorePattern: '^_', args: 'after-used', argsIgnorePattern: '^_' },
        ],
        'no-restricted-properties': [
          'error',
          {
            object: 'Object',
            property: 'hasOwn',
            message:
              'O Hermes do app (RN 0.81) não tem Object.hasOwn: no aparelho isto quebra a tela, embora Jest, tsc e navegador passem. Use Object.prototype.hasOwnProperty.call(obj, chave).',
          },
        ],
      },
    },
  ],
};
