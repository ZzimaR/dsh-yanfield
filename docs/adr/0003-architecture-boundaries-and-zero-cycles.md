# ADR-0003：全仓严格类型检查与架构依赖边界守卫

- **状态**：已实施
- **关联文件**：`tsconfig.json`、`scripts/check-arch.mjs`、`src/yanfield/lib/db/path.ts`、`src/yanfield/lib/types.ts`、`src/yanfield/lib/repo.ts`

## 背景

随着功能演进，项目前期积累了三类结构性隐患：

1. 客户端构建仅依赖 esbuild 打包，缺乏全仓 `tsc --noEmit` 严格类型门禁，隐式 `any` 和跨文件契约漂移难以及时暴露；
2. 缺乏自动化的客户端/服务端隔离检查，UI 组件一旦意外引入服务端模块或 `node:sqlite`，就会污染浏览器包或破坏构建；
3. `db/index.ts` 与 `secrets/*` 之间曾存在文件级循环依赖，且部分领域聚合文件膨胀过千行。

## 决策

1. **全仓严格 TypeScript 门禁**：根目录引入 `tsconfig.json`（`strict: true`、`noEmit: true`、`allowJs: true`），在 `package.json` 的 `npm run check` 中强制执行 `npm run typecheck`。
2. **自动化架构边界检查（`scripts/check-arch.mjs`）**：作为 `npm run check` 的固定一环，检查三条红线：
   - 浏览器入口与 UI 组件目录（`client/`、`standalone/main.tsx`、`src/yanfield/components/`）不得直接或传递引入 `node:sqlite`、`node:fs`、`node:child_process` 及服务端核心文件；
   - API 路由文件（`src/yanfield/app/api/**/route.ts`）不得直接导入 `node:sqlite`，SQL 统一沉淀到领域仓储；
   - `src/yanfield/lib/` 目录保持 **零循环依赖**（`KNOWN_CYCLES` 清零为 `Set()`）。
3. **拆离底层路径与领域子模块门面**：
   - 将数据库路径解析下沉到 `src/yanfield/lib/db/path.ts`，由 `db/index.ts` 通过依赖注入向 `provider-credentials.ts` 注册数据库获取器，打破 `db <-> secrets` 双向环；
   - 对超大热点文件采用“按领域子模块拆分 + 保留原入口门面（`export *`）”策略，保证零环依赖同时不破坏既有导入路径。

## 后果

- **正面**：所有类型回归、服务端依赖泄露和新增循环导入都会在本地 `npm run check` 与 CI 第一时间失败暴露。
- **代价 / 约束**：新增模块或拆分文件时必须维持有向无环依赖（DAG），若类型-值分离不当或目录名与 `.ts` 门面冲突（如禁止在保留 `types.ts` 时再新建 `types/index.ts`），会触发构建或 `check-arch.mjs` 拦截。

## 验证

- `npm run check`（依次执行 `check.mjs`、`check-i18n.mjs`、`check-arch.mjs`、`tsc --noEmit`）保持 0 错误、`0 known cycles`。
