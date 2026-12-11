import { defineConfig } from 'vitest/config'

// Plain Node: core tests use fakes, and adapter and container tests run
// against a local stub of the model server.
export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/**/__tests__/**/*.test.ts'],
    },
})
