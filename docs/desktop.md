# 独立版与桌面版（本 fork）

本文对应 `duxiangli/dsh-yanfield` 的 M0/M1 增量。上游 DSH 插件的构建、安装与发布流程保持不变；桌面版是同一领域核心的另一种运行形态。

## 构建与运行

要求：Node.js ≥ 22.19。当前锁定 Electron 45.5.0（内置 Node 24.22.3，`node:sqlite` 可用）与 electron-builder 26.18.0。

- `npm ci`：安装依赖。
- `npm run build:desktop`：构建插件、独立 Web 版与桌面壳；产物在 `dist/desktop/` 与 `dist/standalone/`。
- `npm run start:desktop`：开发模式启动 Electron 窗口。
- `npm run test:desktop`：构建并跑桌面冒烟（OS 加密、Key 编解码、备份暂存、单实例锁）。
- `npm run dist:win`：生成 Windows NSIS 安装包到 `release/`。

纯本地服务仍可用 `npm run build:standalone` 后运行 `npm run start:standalone`，浏览器打开 `http://127.0.0.1:4780`。

## 桌面壳行为

- 主进程内启动仅绑定 `127.0.0.1` 的本地服务；渲染进程使用系统 Chromium，开启上下文隔离与沙箱，页面没有 Node 权限。
- 单实例锁：第二次启动会聚焦已有窗口；Windows 文件参数与 macOS `open-file` 都会转发给已有实例。
- 关闭窗口默认最小化到托盘；托盘菜单或应用菜单「退出」才结束进程。
- 应用菜单提供打开备份、重新加载、缩放、全屏、检查更新、文档与关于。
- 默认数据目录与独立版一致：Windows `%APPDATA%\Yanfield`；`YANFIELD_DB_PATH` 可覆盖。

## API Key 加密

桌面壳安装 `safeStorage` 编解码器（Windows DPAPI / macOS Keychain / Linux libsecret），Provider 写入 SQLite 前加密为 `yf-enc:v1:` 前缀的密文，读取时透明解密。插件与纯独立服务仍使用默认恒等编解码器，行为不变。

- 旧库的明文 Key 继续可读，下一次写入时升级为密文。
- 含 Key 的备份导出的是可移植的明文 Key（备份格式不变）；导入后由目标系统重新加密。
- 跨机器恢复时，源机器的 DPAPI/Keychain 密文无法在目标机器解密，需要重新填写 API Key。
- Electron 45 废弃同步 `safeStorage` API；当前固定主版本使用同步接口，后续升级应迁移到异步 codec。

## `.yanfield` 文件关联

NSIS 安装包注册 `.yanfield`。双击文件后：

1. 已有实例收到文件路径；若未运行则直接启动。
2. 主进程把文件暂存在内存（不可猜测 ID、5 个条目上限、10 分钟 TTL，不落盘）。
3. 渲染器通过 `#import-backup=<id>` 取回文件并打开「设置 → 数据 → 导入备份」。
4. 仍按原流程预览、核对指纹、确认后才写入；不会自动恢复。

插件环境没有暂存内容，对应接口返回 404。

## 自动更新与签名

- 使用 `electron-updater`，发布渠道配置为 GitHub Releases：`duxiangli/dsh-yanfield`。
- 打包版启动 10 秒后自动检查；也可从「帮助 → 检查更新」手动检查。默认不自动下载，由用户确认。
- 目前仓库没有发布 Release，因此更新链路尚未端到端验证。发布、打 Tag、推送 npm 都必须由仓库所有者明确决定。
- 当前没有代码签名证书，Windows 安装包跳过签名，可能出现 SmartScreen 提示。正式分发前应配置签名与公证。

## 网络受限环境

Electron 与 electron-builder 的二进制默认从 GitHub 下载。国内网络可设置：

- `ELECTRON_MIRROR=https://cdn.npmmirror.com/binaries/electron/`
- `ELECTRON_BUILDER_BINARIES_MIRROR=https://cdn.npmmirror.com/binaries/electron-builder-binaries/`

## 验证清单

- `npm test`：插件构建、清单、i18n、备份与完整冒烟。
- `npm run smoke:standalone`：独立服务静态壳、作品 CRUD、演示 Provider、跨站拒绝。
- `npm run test:desktop`：Electron 运行时、OS 加密、备份暂存、单实例锁。
- 打包产物额外建议用 CDP 验证窗口渲染、第二次启动退出、`.yanfield` 握手与导入弹窗。

## 许可

沿用 PolyForm Noncommercial 1.0.0：可自用、学习、修改与分享，不可商用；写出的作品版权归作者。
