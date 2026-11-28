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

## 首次运行向导

独立版/桌面版首次启动会显示向导：选择 DeepSeek 官方 API、本地 OpenAI 兼容服务或离线演示；本地服务可填写 Base URL、模型 ID、上下文窗口与可选 Key，并先做能力探测。完成状态写入 `AppSettings.standaloneSetupCompleted`，换端口或重启不会重复出现；可随时跳过。

## 能力探测与降级

`POST /api/providers/probe` 会检查连接、流式输出、原生工具调用与上下文元数据，结果保存在模型的 `capabilities` 中。

- 支持工具调用：正常进入多步读取/候选/审阅流程。
- 不支持工具调用：降级为单轮回复，不自动改动书稿。
- 仅支持非流式：Provider 自动改用非流式补全，再按原事件流返回界面。
- 官方 DeepSeek 地址要求 Key；本地/自定义兼容端点允许空 Key。

## 便携模式

桌面版「设置 → 数据」提供便携模式开关（通过 preload 的窄 IPC 桥）：

- 启用：用 SQLite `VACUUM INTO` 将当前库一致复制到程序旁 `data/yanfield.db`，写入 `portable-mode.json`，然后重启。
- 禁用：删除标记并重启，恢复使用系统用户数据目录；便携文件夹与原数据都保留。
- 开发模式目录在 Electron userData 下；测试可用 `YANFIELD_PORTABLE_DIR` / `YANFIELD_PORTABLE_MARKER` 覆盖。

## 定时备份

「设置 → 数据 → 定时备份」支持每天/每周、执行时间、保留 3/7/14/30 份与立即备份。应用运行时每分钟检查一次；备份写入数据目录的 `backups/`，原子写入并自动清理旧文件。

定时备份**不包含 API Key**；完整迁移仍使用手动加密备份。

## 全文检索（FTS5）

全书搜索使用 SQLite FTS5 trigram 索引，支持中文子串与 BM25 排序；触发器在小说、章节、角色、设定、地点、伏笔、档案写入时同步更新。两字以内查询回退到 LIKE，避免 trigram 的最短长度限制。编辑器 `Ctrl/⌘ + K` 命令面板直接消费同一检索接口。

## 本地 RAG

「设置 → AI 与上下文 → 本地 RAG」可配置 OpenAI 兼容 embedding 服务、模型与召回条数，并按作品重建语义索引。

- 正文按约 900 字分块并重叠召回；向量以 TEXT JSON 存储，保持备份格式兼容。
- 索引时正文分块会发送到所选 embedding 服务，UI 有明确提示。
- 检索默认只召回当前章节之前的内容，避免未来剧情泄漏；过期分块按内容哈希过滤。
- Agent 初始上下文与写作子调用都会收到语义参考资料；无索引或服务不可用时自动退回原流程。

## 知识图谱与时间线

编辑器左栏新增「图谱」页签：展示角色关系、设定/地点层级、伏笔埋设/回收等有明确结构依据的边；悬空引用、孤儿档案与重复档案会列入数据提示。时间线按当前卷章顺序组织，保留档案内的故事时间与事件。第一版只读，不推断自由文本关系。

## 多模型对比

AI 面板顶部新增「多模型对比」Sheet：选择 2–4 个模型，对同一提示词并行生成并并排展示。结果仅临时保存在当前页面，不写会话、不自动改稿；每路独立错误/超时，失败路不影响其他路，停止会取消全部在途请求。

## 高频写作增强（M4.1）

- **闪念收件箱**：全局/作品/章节三级归属，手动输入或口述灵感，可编辑、标记处理、删除、一键存入金句库；支持离线与备份迁移。
- **口述灵感**：使用浏览器/系统 SpeechRecognition，不支持时自动降级为文字输入；界面明确提示可能使用在线识别服务，不会自动发送给 AI。
- **氛围与冲刺**：本地 Web Audio 生成雨声/海浪/书房白噪音，支持 15/25/45/60 分钟冲刺与新增字数目标；计时基于单调时钟，后台恢复不漂移。
- **听稿校对**：按句朗读当前实时草稿，可调语速、系统音色与人物音色轮换；单击句子跳读，停止/切章自动取消。
- **撕离参考窗**：章纲、资料包、档案、金句可撕离为可拖拽/缩放/最小化的 FloatWindow；窗口属于写作台生命周期，不随左栏抽屉卸载。
- **文风资产**：全局文风 DNA、禁用词与私有金句库注入智能体和写作子调用；总提示长度受限，金句只参考风格、不覆盖作者指令。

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
- `npm run test:standalone`：独立服务、FTS 触发器、定时备份与 M3 冒烟。
- `npm run smoke:m3`：FTS、RAG 索引/检索/Agent 注入、关系图/时间线、多模型并行与错误隔离。
- `npm run smoke:m4`：闪念 CRUD/校验、文风资产持久化、Agent 提示词注入。
- `npm run test:desktop`：Electron 运行时、OS 加密、备份暂存、单实例锁、便携迁移。
- 向导与能力探测：用 mock OpenAI 服务验证流式/工具/非流式/无工具降级；定时备份验证立即执行与保留份数。
- 打包产物额外建议用 CDP 验证窗口渲染、第二次启动退出、`.yanfield` 握手与导入弹窗。

## 许可

沿用 PolyForm Noncommercial 1.0.0：可自用、学习、修改与分享，不可商用；写出的作品版权归作者。
