import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // 默认测源码；REACT_BMAP_DIST=1 时改测构建产物（先 npm run build），覆盖按模块输出与 driver 动态加载
      '@baidumap/react-bmap': process.env.REACT_BMAP_DIST
        ? resolve(__dirname, '../dist/index.js')
        : resolve(__dirname, '../src/index.ts'),
    },
  },
  root: __dirname,
  // 从仓库根目录读取 .env（单一 ak 来源 VITE_BMAP_AK），与 examples 应用共用同一份
  envDir: resolve(__dirname, '..'),
  server: {
    port: 8092,
  },
});
