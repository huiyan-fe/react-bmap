import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { readFile, writeFile } from 'node:fs/promises';
import dts from 'vite-plugin-dts';

export default defineConfig({
  plugins: [
    react(),
    dts({
      insertTypesEntry: true,
      rollupTypes: true,
      outDir: 'dist',
      // 测试文件不产 .d.ts（vite-plugin-dts 默认无 exclude，会把 src 下所有 .ts 生成声明）
      exclude: ['**/*.test.ts', '**/*.test.tsx', '**/__tests__/**'],
      // 引用 ambient 类型包（@baidumap/jsapi-v4-types）时，插件会按解析到的每个声明
      // 文件各插一行 reference，同一指令会重复上百行。这里按行去重，只保留首次出现。
      beforeWriteFile(filePath, content) {
        const seen = new Set<string>();
        const deduped = content
          .split('\n')
          .filter((line) => {
            if (!line.startsWith('/// <reference')) return true;
            if (seen.has(line)) return false;
            seen.add(line);
            return true;
          })
          .join('\n');
        return { filePath, content: deduped };
      },
      async afterBuild() {
        // The bundled declaration has no relative imports and describes both runtime builds.
        // NodeNext still needs a separate .d.cts file to identify the CommonJS entry.
        const path = resolve(__dirname, 'dist/index.d.ts');
        const bundle = await readFile(path, 'utf8');
        const reference = '/// <reference types="@baidumap/jsapi-v4-types" />';
        // The official 4.0.6 declarations refer to these two undeclared types.
        // Supply mergeable placeholders without guessing unsupported SDK signatures.
        const shim = `
declare global {
    namespace BMap {
        interface MapTypeOptions {}
        interface Projection {}
    }
}
`;
        const declaration = `${reference}\n${bundle.replace(/^\/\/\/ <reference types="@baidumap\/jsapi-v4-types" \/>\r?\n/gm, '')}${shim}`;
        await Promise.all([
          writeFile(path, declaration),
          writeFile(resolve(__dirname, 'dist/index.d.cts'), declaration),
        ]);
      },
    }),
  ],
  build: {
    lib: {
      entry: resolve(__dirname, 'src/index.ts'),
      name: 'ReactBMap',
      formats: ['es', 'cjs'],
      // 保留源码模块结构（dist/index.js、dist/components/Map/Map.js…）。
      // 打成单文件时，组件都是顶层工厂调用（createOverlayComponent(...)），打包工具判断不了
      // 能否删除，用户只用 Map 也会带上全部组件；按模块输出后 sideEffects:false 才能整模块摇掉。
      fileName: (format, entryName) => `${entryName}.${format === 'es' ? 'js' : 'cjs'}`,
    },
    rollupOptions: {
      external: ['react', 'react-dom', 'react/jsx-runtime', '@baidumap/jsapi-loader'],
      output: {
        preserveModules: true,
        preserveModulesRoot: 'src',
        globals: {
          react: 'React',
          'react-dom': 'ReactDOM',
        },
      },
    },
    sourcemap: true,
    // lib 模式下 vite 默认不清空 outDir，旧产物会残留并被 files:["dist"] 一起发包
    emptyOutDir: true,
  },
});
