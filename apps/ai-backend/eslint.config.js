// Layer rules from ARCHITECTURE.md, as import restrictions. Rule numbers refer
// to that document.

import { defineConfig } from 'eslint/config'
import { importX } from 'eslint-plugin-import-x'
import { createTypeScriptImportResolver } from 'eslint-import-resolver-typescript'
import tseslint from 'typescript-eslint'

const CORE_FILES = ['src/core/**/*.ts']
const CORE_TEST_FILES = ['src/core/**/__tests__/**/*.ts']

/** Rule 9: `import { env } from 'node:process'` reads the environment as `process.env` does. */
const ENV_IMPORTS = ['node:process', 'process'].map((name) => ({
    name,
    importNames: ['env'],
    message: 'Read the environment only in src/server.ts and pass settings down (rule 9).',
}))

/**
 * Rule 1: core imports only relative modules (kept inside core by the zones
 * below) and the pure `@rst0070/content` entry. An allowlist, so Node
 * builtins, `@rst0070/content/node` and every other package are all refused.
 */
function coreImports(allowedPackages) {
    const allowed = allowedPackages.map((name) => `${name.replace(/[/.]/g, '\\$&')}$`).join('|')
    return ['error', {
        patterns: [{
            regex: `^(?!\\.|${allowed})`,
            message: `src/core may import only core modules and ${allowedPackages.join(', ')} (rule 1).`,
        }],
    }]
}

export default defineConfig(
    { ignores: ['node_modules/', 'dist/'] },
    tseslint.configs.recommended,
    {
        files: ['**/*.ts', '**/*.js'],
        plugins: { 'import-x': importX },
        settings: {
            'import-x/resolver-next': [createTypeScriptImportResolver({ project: import.meta.dirname })],
        },
        rules: {
            'import-x/no-restricted-paths': ['error', {
                basePath: import.meta.dirname,
                zones: [
                    {
                        target: './src/core',
                        from: '.',
                        except: ['./src/core'],
                        message: 'src/core must not import from outside src/core (rule 1).',
                    },
                    {
                        target: './src/adapter',
                        from: './src',
                        except: ['./adapter', './core/entity', './core/port', './core/error'],
                        message: 'Adapters import only core/entity, core/port and core/error (rule 6).',
                    },
                    {
                        target: './src/http',
                        from: './src',
                        except: ['./http', './core/usecase', './core/entity', './core/error'],
                        message: 'http/ consumes usecases (plus core entities and errors) only (rule 7).',
                    },
                    {
                        target: './script',
                        from: './src',
                        except: ['./core/entity', './core/service'],
                        message: 'Scripts may import only core/entity and core/service from src (rule 10).',
                    },
                    {
                        // Every file but src/server.ts, src/diContainer.ts itself and its test.
                        target: [
                            './script/**',
                            './src/!(server|diContainer).ts',
                            './src/!(__tests__)/**',
                            './src/__tests__/!(diContainer.test).ts',
                        ],
                        from: './src/diContainer.ts',
                        message: 'Only src/server.ts (and the container test) may import the container (rule 12).',
                    },
                ],
            }],
        },
    },
    {
        // Rule 9: settings reach code through the container, never `process.env`.
        files: ['src/**/*.ts'],
        ignores: ['src/server.ts'],
        rules: {
            'no-restricted-imports': ['error', { paths: ENV_IMPORTS }],
            'no-restricted-properties': ['error', {
                object: 'process',
                property: 'env',
                message: 'Read the environment only in src/server.ts and pass settings down (rule 9).',
            }],
        },
    },
    {
        files: CORE_FILES,
        ignores: CORE_TEST_FILES,
        rules: { 'no-restricted-imports': coreImports(['@rst0070/content']) },
    },
    {
        files: CORE_TEST_FILES,
        rules: { 'no-restricted-imports': coreImports(['@rst0070/content', 'vitest']) },
    },
)
