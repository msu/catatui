// The ESLint rules for the health report (report.mjs). They measure size and complexity only.
import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';

export default [{ ignores: ['**/*.d.{ts,cts,mts}'] }, {
	files: ['**/*.{ts,cts,tsx,js,mjs,cjs,jsx}'],
	languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
	plugins: { sonarjs },
	rules: {
		'sonarjs/cognitive-complexity': ['warn', 15],
		complexity: ['warn', 15],
		'max-depth': ['warn', 4],
		'max-lines-per-function': ['warn', { max: 80, skipBlankLines: true, skipComments: true, IIFEs: true }],
		'max-params': ['warn', 5],
	},
}];
