import {defineConfig} from 'vite'
import dts from 'vite-plugin-dts'

export default defineConfig({
    build: {
        lib: {
            entry: './src/core.ts',
            name: 'effectCore',
            fileName: (format) => `effect-core.${format}.js`
        },
        rollupOptions: {
            external: [],
            output: {
                globals: {}
            }
        }
    },
    plugins: [
        dts({
            insertTypesEntry: true,
        })
    ]
})