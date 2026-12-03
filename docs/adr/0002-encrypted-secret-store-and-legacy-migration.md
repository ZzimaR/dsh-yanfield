# ADR-0002：加密凭据库与失效历史凭据非阻塞迁移

- **状态**：已实施
- **关联文件**：`src/yanfield/lib/secrets/store.ts`、`src/yanfield/lib/secrets/provider-credentials.ts`、`src/yanfield/components/settings/LegacyCredentialNotice.tsx`、`desktop/main.ts`、`src/yanfield/lib/app-mode.ts`

## 背景

API Key 等敏感凭据存储在 `secrets.enc.json`（AES-256-GCM 加密）。在早期逻辑中：

1. 若 `providers` 表遗留了旧版本加密或跨机密钥无法解密的密文，`getDb()` 启动迁移阶段会直接抛错，导致整个数据库无法打开；
2. 测试或运行期切换主密钥环境变量后，内存缓存的主密钥快照若不失效，会误用旧密钥解/加密；
3. 桌面便携版将 `.yanfield-data` 放在可移动目录，但凭据文件受限于当前系统账号 / `safeStorage` 机器密钥，跨机拷贝后无法透明解密，作者却不知情。

## 决策

1. **非阻塞迁移清理 + 明确状态暴露**：
   - `provider-credentials.ts` 在启动迁移遇到无法解密的遗留密文时，将其置空而非中断初始化，并记录不可恢复数量到 `unrecoverableLegacyCredentials`。
   - `/api/system`（`SystemInfo`）将该计数暴露给前端；当计数大于 0 时，`LegacyCredentialNotice` 横幅在 UI 顶部提醒作者前往「模型服务」重新填写 API Key（支持手动关闭）。
2. **主密钥环境快照失效**：`secrets/store.ts` 缓存密钥时同步记录 `YANFIELD_SECRET_KEY` / 主密钥来源快照，一旦运行期环境变化即自动失效重算。
3. **便携模式隔离元数据与双语提示**：桌面便携模式在数据清单中标记 `secretsMigrated: false`，`app-mode.ts` 与设置「数据」页明确提示“便携目录跨机使用时需重新输入模型 API 密钥”。

## 后果

- **正面**：彻底消除跨机迁移、密钥轮换或损坏密文导致整库打不开的 `P0` 故障，同时避免静默丢凭据的困惑。
- **代价 / 约束**：跨机迁移便携版数据时，需要作者重新填入一次 API Key；书稿正文、设置与历史会话不受任何影响。

## 验证

- 通过 `scripts/p1-secret-store.test.mjs`、`npm run test:p0`、`npm run test:desktop` 与 `scripts/check-i18n.mjs`。
