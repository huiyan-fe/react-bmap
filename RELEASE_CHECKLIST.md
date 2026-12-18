# 上线前检查清单（Release Checklist）

发版前逐项确认。前四步由 `preflight` 运行（无需 AK；消费者安装需要 npm registry），第 5 步为单独运行的本地真实浏览器冒烟。

## 一键自动门禁

```bash
# 跨平台
npm run preflight

# 本机一键（已内置 node PATH 修复）
./scripts/preflight.sh
```

`preflight` = `typecheck → test → test:presence → build → test:package`，任一步失败即停。
消费者检查默认使用公网 npm，可用 `REACT_BMAP_TEST_REGISTRY` 指定替代源。

## 逐项清单

### 1. 静态与类型（L0）
- [ ] `npm run typecheck` 通过（`tsc --noEmit`）
- [ ] `npm run build` 成功，并生成 ESM (`dist/index.d.ts`) 和 CJS (`dist/index.d.cts`) 声明

### 2. 单元测试（L1~L4）
- [ ] `npm run test` 全绿（当前 41 文件 / 303 用例）
- [ ] 导出快照 `src/__tests__/exports.test.ts` 未意外变动
- [ ] 驱动契约 `src/drivers/__tests__/driverContract.test.ts` 通过（v3/v4 方法集平价）

### 3. 反腐化门禁
- [ ] `npm run test:presence` 通过（每个 hook 都被测试引用）

### 4. 包出口自检
- [ ] `npm run test:package` 通过：在干净项目安装 tarball，验证 Node ESM/CJS、无 DOM 的服务端渲染、TypeScript NodeNext/Bundler 及 React 18/19
- [ ] （可选）`publint` + `@arethetypeswrong/cli`

### 5. 真实浏览器 E2E

- [ ] 发版前在本地运行 `npm run test:e2e` 并确认通过。
- [ ] SDK 升级、新图层或 GPU 相关改动：按改动范围用 `npm run test:manual` 补真机专项验证（如 Marker3D、Panorama）。

冒烟覆盖 v3、v4 默认模式和 v4 兼容模式的地图就绪与卸载、Provider 配置冲突后视角保留，以及 PointLayer 参数更新和画面像素。

首次运行先执行 `npx playwright install chromium`，然后将允许 `localhost` 的浏览器端 JSAPI AK 设置为环境变量 `E2E_BMAP_AK`，再执行 `npm run test:e2e`。没有 AK 时命令会报错，不会把跳过误报为通过。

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
