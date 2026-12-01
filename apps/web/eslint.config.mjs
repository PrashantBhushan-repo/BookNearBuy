import next from '@next/eslint-plugin-next';
import reactHooks from 'eslint-plugin-react-hooks';
import root from '../../eslint.config.mjs';

const config = [...root, next.configs['core-web-vitals'], reactHooks.configs.flat.recommended];

export default config;
