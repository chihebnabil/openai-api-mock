import { defineConfig } from 'vite';
import { builtinModules } from 'module';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
const builtins = builtinModules.filter(m => !m.startsWith('_'));
// Runtime dependencies stay external: npm installs them once, instead of a
// second bundled copy inside dist.
const dependencies = Object.keys(pkg.dependencies ?? {});

export default defineConfig({
  build: {
    lib: {
      entry: './src/index.js',
      name: 'openai-api-mock',
      formats: ['es', 'cjs'],
      fileName: format => `index.${format === 'es' ? 'js' : 'cjs'}`,
    },
    rollupOptions: {
      external: id =>
        id.startsWith('node:') ||
        builtins.includes(id) ||
        dependencies.some(dep => id === dep || id.startsWith(`${dep}/`)),
      output: { exports: 'auto' },
    },
    target: 'node20',
    sourcemap: false,
    minify: false,
  },
});
