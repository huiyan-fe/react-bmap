# 上线前检查清单（Release Checklist）

发版前逐项确认。前四步由 `preflight` 运行（无需 AK；消费者安装需要 npm registry），第 5 步为单独运行的本地真实浏览器冒烟。

## 一键自动门禁

```bash
# 跨平台
npm run preflight

# 本机一键（已内置 node PATH 修复）
./scripts/preflight.sh
```

`preflight` = `typecheck → test → test:presence → build → test:bundle → test:package`，任一步失败即停。
消费者检查默认使用公网 npm，可用 `REACT_BMAP_TEST_REGISTRY` 指定替代源。

## 逐项清单

### 1. 静态与类型（L0）
- [ ] `npm run typecheck` 通过（`tsc --noEmit`）
- [ ] `npm run build` 成功，并生成 ESM (`dist/index.d.ts`) 和 CJS (`dist/index.d.cts`) 声明

### 2. 单元测试（L1~L4）
- [ ] `npm run test` 全绿（当前 43 文件 / 386 用例）
- [ ] 导出快照 `src/__tests__/exports.test.ts` 未意外变动
- [ ] 全量组件生命周期契约 `src/__tests__/componentLifecycle.test.tsx` 通过（每个导出组件在 StrictMode 下挂载/改 props/卸载后，overlay/layer/control 与事件监听全部释放）
- [ ] 驱动契约 `src/drivers/__tests__/driverContract.test.ts` 通过（v3/v4 方法集平价）

### 3. 反腐化门禁
- [ ] `npm run test:presence` 通过（每个 hook 都被测试引用）

### 4. 包出口自检
- [ ] `npm run test:package` 通过：在干净项目安装 tarball，验证 Node ESM/CJS、无 DOM 的服务端渲染、TypeScript NodeNext/Bundler 及 React 18/19
- [ ] `npm run test:bundle` 通过：模拟只用 `BMapProvider` + `Map` 的项目打包 `dist`，断言首屏不含其他组件、v3/v4 driver 都是按需加载的动态 chunk，并打印体积
- [ ] （可选）`publint` + `@arethetypeswrong/cli`
- [ ] （可选）`REACT_BMAP_DIST=1 npm run test:e2e:chrome`：让 E2E 改测构建产物而不是源码（先 `npm run build`）

### 5. 真实浏览器 E2E

- [ ] 发版前在本地运行 `npm run test:e2e:chrome`（用本机 Chrome）或 `npm run test:e2e`（用 Playwright 自带 Chromium）并确认通过。
- [ ] 只有需要肉眼判断画面是否正确的改动（新 GL 图层、样式/动画效果）才用 `npm run test:manual` 补看。

E2E 包含两部分：
- `test/e2e/sdk.spec.ts` 冒烟：v3、v4 默认模式和 v4 兼容模式的地图就绪与卸载、Provider 配置冲突后视角保留，以及 PointLayer 参数更新和画面像素。
- `test/e2e/pages.spec.ts` 用例页巡检：`test/src/config.ts` 里登记的每个手动测试页 × v3/v4，打开后依次点一遍面板上的按钮、复选框和下拉框，断言没有未捕获异常、`console.error`、`[react-bmap] … 调用失败` 告警，渲染树没有崩溃。新增测试页登记进 `PAGES` 即自动纳入。已知问题记在该文件的 `KNOWN_ISSUES`，只放行匹配的那条错误，修好后删掉条目。默认 4 个并行，全量约 11 分钟；`E2E_WORKERS=1` 串行约 27 分钟。

日常改代码用 `npm run test:e2e:affected:chrome`（或 `test:e2e:affected`）：`scripts/e2e-affected.mjs` 按 `git diff`（默认对比 HEAD，含未跟踪文件）只跑受影响的用例页加冒烟，改一两个组件通常不到 1 分钟。改到 drivers/utils/provider、测试工程骨架、E2E 配置或依赖时自动跑全量。`--base <ref>` 换对比基准，`--dry-run` 只看会跑哪些页。它是提速手段，发版前仍跑全量。

AK 默认读根目录 `.env` / `.env.local` 的 `VITE_BMAP_AK`（需允许 `localhost`），也可用环境变量 `E2E_BMAP_AK` 覆盖。用 `test:e2e` 前需先执行一次 `npx playwright install chromium`；`test:e2e:chrome` 不需要。没有 AK 时命令会报错，不会把跳过误报为通过。

## 改动时的联动纪律

- [ ] 改了公开导出（`src/index.ts`）→ 已 `npx vitest -u` 更新导出快照，并在提交里说明增删原因
- [ ] 新增了 hook → 已补测试；或临时加入 `scripts/check-test-presence.mjs` 的 `ALLOWLIST` 并留 TODO
- [ ] 改了 driver 方法 → v3/v4 两侧都已同步

## 发布动作（确认门禁全绿后）

- [ ] 版本号已按 semver 更新（`package.json` version）
- [ ] `CHANGELOG` / release notes 已更新（如有）
- [ ] 确认发布 registry 与账号正确（公网 npm 用对应账号，勿误发到内网镜像）
- [ ] `npm publish`（`prepublishOnly` 会自动运行完整 `preflight`）

> 覆盖率非硬门槛：`npm run test:cov` 仅统计 `utils/loader/drivers/const` 等纯逻辑目录，
> 组件层不计入阈值，属设计取舍。目标是「每个公开 API 都有至少一条断言接住」，而非追行覆盖数字。
