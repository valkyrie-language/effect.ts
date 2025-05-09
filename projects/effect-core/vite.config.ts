import {defineConfig} from 'vite'

export default defineConfig({
    build: {
        lib: {
            entry: './src/index.ts',
            name: 'effectCore',
            fileName: (format) => `effect-core.${format}.js`,
            formats: ['es', 'umd']
        },
        rollupOptions: {
            external: [],
            output: {
                globals: {},
                preserveModules: true,
                entryFileNames: '[name].js',
                exports: 'named'
            }
        }
    }
})