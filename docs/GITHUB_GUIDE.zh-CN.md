# GitHub 下载、反馈、贡献与发布教程

[返回首页](../README.md) · [软件图文教程](USER_GUIDE.zh-CN.md)

**v0.3.0 · Windows x64 源码版**　[zxy12138/hanama-reader](https://github.com/zxy12138/hanama-reader) · [本版更新和迁移](../CHANGELOG.md) · [源码 ZIP](https://github.com/zxy12138/hanama-reader/archive/refs/heads/main.zip)

## 第一次用 GitHub：先认清入口

```mermaid
flowchart LR
  A[仓库首页 README] --> B[Code → Download ZIP\n下载源码]
  A --> C[Releases\n查看已发布版本]
  A --> D[Issues\n反馈问题]
  A --> E[Fork → 分支 → Pull request\n贡献修改]
  B --> F[解压 → runtime:check → npm start]
```

上图是操作路线图；软件实际界面截图在[使用教程](USER_GUIDE.zh-CN.md)。GitHub 按钮一般使用英文，README 文档可直接在网页阅读。Star 是收藏/关注项目，不会安装软件；Fork 是复制一份仓库到自己的账号，不是升级程序。

## 普通用户：下载与启动

1. 打开项目的真实 GitHub 仓库地址，先看 README 中支持的平台、启动方式和已知限制。
2. 若 Releases 有维护者提供的安装包，先阅读该版本说明并核对文件。只有 Source code ZIP 时，它是源码，不是安装器。
3. 下载当前源码可选 **Code → Download ZIP**；下载历史版本可在 Releases/Tags 选择对应版本。ZIP 不包含 Git 历史。[GitHub 源码归档说明](https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives)
4. 解压到普通可写目录，不要在 ZIP 预览里直接运行。按[首次启动教程](USER_GUIDE.zh-CN.md#安装与首次启动)配置已有 Electron，再启动。
5. 自己填写模型与绘图服务凭据。开源软件不附带别人的 API Key 或付费服务余额。助手目录初始为“尚未授权”，需要时选择自己的文件夹；不要为了启动复制别人的 settings.json。

如果习惯 Git，可以克隆后启动：

```powershell
git clone https://github.com/zxy12138/hanama-reader.git
Set-Location hanama-reader
$env:HANAMA_ELECTRON_PATH = 'D:\Tools\electron-44.4.5\electron.exe'
npm run runtime:check
npm start
```

更新前先[备份用户数据与图片目录](PRIVACY.md#备份与恢复)，正常关闭应用。ZIP 用户解压新版本到新目录，继续复用运行时；Git 用户先 `git status`，确认自己的修改已处理，再 `git pull --ff-only`。不要用强制重置解决不理解的冲突，也不要删除用户数据来“升级”。旧版已保存的助手目录会保留；需要撤销时到设置点击“清除授权”，不影响目录文件。

## 出问题：怎样提交 Issue

先在 Issues 搜索是否已有相同问题，再用 Bug report 模板创建。写清：软件版本、Windows 版本、在线/本地引擎、模型名称、操作步骤、预期和实际结果、脱敏后的错误文本。尽量用三五段虚构文本复现，说明是否正在运行整书任务。

截图先裁掉账号、密钥、个人目录、小说正文、提示词或余额等不想公开的部分。不要上传配置、数据库、整本小说、聊天记录、内存快照或完整网络抓包。即使内容位于折叠区，也会公开给别人。

功能建议说明“想完成什么、现在在哪一步麻烦”，不要只写“不能用”。Discussions 只有仓库启用时才可使用。发现凭据泄漏或安全问题，不要发公开 Issue，见 [SECURITY.md](../SECURITY.md)。

## 开发者：Fork 与 Pull request

1. Fork 项目到自己的账号，克隆自己的 Fork。
2. 新建分支，例如 `git switch -c fix/gallery-position`。
3. 按 [贡献指南](../CONTRIBUTING.md)修改和测试，保留已有用户数据。
4. 提交前看 `git status`、`git diff` 与 `git diff --cached`，确认没有私人文件。不要提交模型、运行时、依赖目录或测试产生的数据。
5. 推送自己的分支，在 GitHub 创建 Pull request，描述触发条件、改动和测试结果。遵循项目 MIT 许可证，保留第三方署名。

本项目使用 Node 内置测试与现有 Electron。完整测试运行 `npm test`；只改文档时先检查图片、相对链接与发布校验即可，不需要真实调用付费 API。

## 维护者发布新版本

使用项目根目录下的 **`npm run release:github`**。它可以在没有 `.git` 的开发目录运行。默认只在本机检查，不连接 GitHub、不提交。发布目标固定为本项目的 `main`。其他仓库请先调整目标、作者和工作流守卫。

### 1. 整理变更与教程

- 先查看 GitHub 上最新的 main 提交，核对与本机的差异。若远端有独立改动，先合并。请保留完整的 40 位提交号，作为本次审核的基线。
- 同步更新 `package.json`、`package-lock.json`、[更新记录](../CHANGELOG.md)、首页、本教程和[使用教程](USER_GUIDE.zh-CN.md)。三篇入口文档前八行都应标注同一版本。更新记录最上方用 `## v版本号 · 日期`，下设 `### 新功能` 和 `### 升级`，写清实际操作、限制和备份方法。
- 若增加代码、测试、截图或文档，在 [发布文件清单](../scripts/release-files.json) 中逐项登记。不要添加个人数据或凭据。核对[素材许可](../THIRD_PARTY_NOTICES.md)。导出时旧模板由首页和[发布检查清单](../RELEASE_CHECKLIST.md)自动生成。

### 2. 运行本地检查

```powershell
npm run release:github
```

命令先验证现有的 Electron 44.4.5，再按文件清单生成全新的 `dist/source-candidate-*`。密钥、个人路径、邮箱、手机号、网络地址、图片元数据、损坏链接和哈希校验失败都会阻止发布。完整测试在单独的 `dist/qa-*` 中运行，包含桌面模拟操作，不要求真实模型账号。

成功时记录 `destination` 和 `manifest`。检查候选目录中的 `SOURCE_AUDIT.json` 与 `SOURCE_MANIFEST.json`，复核差异、提交身份和每张截图。请特别检查书名、真实正文、文件路径、账号、余额、提示词和人物照片。自动扫描不能识别所有隐私。

若只需制作候选，运行 `npm run release:prepare`，切换到它输出的目录后执行 `npm run release:verify`。不要在要上传的候选目录直接启动应用或测试，生成的文件会使校验失败。修正源文件后重新生成候选。

### 3. 推送已审核的源码

需要 Git 及仓库写入权限，使用本机 Git 凭据管理器登录。请勿把令牌写进命令、仓库地址或源码。下面的两处内容分别替换为第二步的 64 位摘要和第一步审核的 40 位提交号。

```powershell
$manifest = '替换为本次审核的清单摘要'
$base = '替换为已核对的远端提交号'
npm run release:github -- "--publish=$manifest" "--base=$base"
```

命令重新生成候选并跑测试。在空目录构建 Git 暂存区，逐文件比对 Git 对象和已审核内容，使用项目维护者的 GitHub noreply 邮箱，基于已有历史追加一个提交。它会一起推送 main 和版本标签，并读回二者的提交号。摘要、远端提交或版本不符，或有远端文件不在发布清单中，都会停止。遇到冲突请先核查差异，避免强行覆盖远端。

### 4. 核对 GitHub Release

[源码发布工作流](../.github/workflows/source-release.yml) 在 main 上收到版本文件变更且提交标题为 `Release Hanama Reader v版本号` 时运行。也可在 **Actions → Hanama Reader source release → Run workflow** 选择 main 手动调用，或从本仓库其他工作流通过 `workflow_call` 调用。

工作流复查远端源码清单与版本，从更新记录提取本版说明，创建源码 Release。只在目标为当前 main 时运行，遇到已有的不同提交标签会停止，不覆盖已有 Release。它只处理已在 GitHub 上的源码，无法代替上传前的本地隐私核查。

发布后查看 [main](https://github.com/zxy12138/hanama-reader)、[Releases](https://github.com/zxy12138/hanama-reader/releases) 和 [Actions](https://github.com/zxy12138/hanama-reader/actions)。下载 ZIP 到新目录，先执行 `npm run release:verify`，再执行 `npm run runtime:check` 和 `npm start`。检查教程链接、截图、版本和空白测试书架。请用隔离的 Windows 用户配置验证首次启动，保留个人书架。

## 如果发现误上传秘密

先撤销或轮换泄漏的密钥，再按服务方流程检查使用记录。仅删除当前文件或改成私有，不能保证历史、Fork 和缓存里的内容消失；按 GitHub 官方敏感数据清理说明处理历史，必要时联系支持。[删除仓库敏感数据](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)

普通 Issues 不适合发送秘密。清理后的配置仍应只留在本机，不能再次进入提交。
