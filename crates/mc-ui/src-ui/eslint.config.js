import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

// Slices whose texts are still in the code (docs/i18n.md). Only ever shorten it.
const NOT_TRANSLATED_YET = [
  'src/features/{app-update,auto-label,compose-message,edit-contact,edit-event,keyboard-shortcuts}/**',
  'src/features/{manage-accounts,manage-folders,manage-labels,manage-server,message-actions}/**',
  'src/features/{open-deep-link,search-messages,server-autostart,sync-dav,watch-mailbox}/**',
  'src/{entities,pages,widgets}/**',
  'src/shared/{lib,ui}/**',
];

const LETTERS = '/\\p{L}{2}/u';
const SHOWN = 'JSXAttribute[name.name=/^(title|label|placeholder|alt|description|aria-(label|description|roledescription|valuetext))$/]';
const message = 'Text on screen belongs in src/shared/i18n/locales.';

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'src-tauri'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  reactHooks.configs.flat.recommended,
  {
    languageOptions: {
      globals: globals.browser,
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: NOT_TRANSLATED_YET,
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `JSXText[value=${LETTERS}]`, message },
        { selector: `${SHOWN} > Literal[value=${LETTERS}]`, message },
        // Also inside a condition: {failed ? 'Retry' : 'Send'}.
        { selector: `:matches(JSXElement, JSXFragment, ${SHOWN}) > JSXExpressionContainer > :matches(Literal[value=${LETTERS}], TemplateLiteral:has(TemplateElement[value.raw=${LETTERS}]))`, message },
        { selector: `:matches(JSXElement, JSXFragment, ${SHOWN}) > JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > :matches(Literal[value=${LETTERS}], TemplateLiteral:has(TemplateElement[value.raw=${LETTERS}]))`, message },
        { selector: `CallExpression:matches([callee.name='toast'], [callee.object.name='toast']) > :matches(Literal[value=${LETTERS}], TemplateLiteral:has(TemplateElement[value.raw=${LETTERS}]))`, message },
      ],
    },
  },
);
