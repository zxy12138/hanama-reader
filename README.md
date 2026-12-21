# 花间序 · Hanama Reader

**v0.3.0 · Windows x64 源码版**　[下载 main 源码 ZIP](https://github.com/zxy12138/hanama-reader/archive/refs/heads/main.zip) · [更新说明](CHANGELOG.md) · [完整图文教程](docs/USER_GUIDE.zh-CN.md) · [问题反馈](https://github.com/zxy12138/hanama-reader/issues)

花间序可以把 TXT 小说和酒馆聊天记录整理成书。导入后，直接在正文中改稿，按章节阅读，把插图拖到段落间，最后导出一份可离线打开的图文 HTML。阅读、编辑和常用符号清理都可以离线完成。

![花间序阅读工作区，虚构示例书](docs/images/03-reader.png)

## v0.3.0 有什么新功能

| 我想做的事 | 操作入口 |
| --- | --- |
| 把聊天记录整理成可继续编辑的书稿 | [直接编辑与另存净稿](docs/USER_GUIDE.zh-CN.md#直接编辑书稿与另存副本)，可绑定 TXT。酒馆 JSONL / JSON 支持自动追加新消息 |
| 给长篇插入章名 | [让助手按原文定位和分章](docs/USER_GUIDE.zh-CN.md#插入章节标题和继续任务)。记录分书保存，中断后按提示继续 |
| 从已有插图之后接着画 | [配图工作台 → 一键配图](docs/USER_GUIDE.zh-CN.md#一键配图与后台任务)，核对起点、张数和费用，也可只给新增章节配图 |
| 多本书一起画 | [调整同时绘图书数](docs/USER_GUIDE.zh-CN.md#同时给多本书配图)，按书暂停、恢复和重试 |
| 固定角色外观或给一批图片改词 | [外貌确认与试画](docs/USER_GUIDE.zh-CN.md#一键配图前先定原创角色的长相) · [批量改词重绘](docs/USER_GUIDE.zh-CN.md#给多张图统一修改光线服装或画风) |

**从 0.2.0 升级前先备份。** 暂停任务并退出应用，复制 `%APPDATA%\hanama-reader`、**设置与连接 → 图片存储** 显示的目录，以及绑定的 TXT、词库和助手文件夹。新版本图片默认放在项目的 `data/generated-images`，已有设置可能仍指向旧目录。解压到新目录，确认书架、插图和阅读进度都正常后再处理旧目录。[备份与恢复](docs/PRIVACY.md#备份与恢复)

## 第一次启动

需要 Node.js **≥ 22.13** 和完整的 **Electron 44.4.5 / Windows x64**。下载源码后解压，进入含有 `package.json` 的目录，在 PowerShell 中运行。第一行请替换成已有的 Electron 路径。

```powershell
$env:HANAMA_ELECTRON_PATH = 'D:\Tools\electron-44.4.5\electron.exe'
npm run runtime:check
npm start
```

无需安装额外 npm 依赖。启动器也会查找项目同级的 `_shared/runtimes/electron/44.4.5/win32-x64` 和项目里的 `node_modules/electron/dist`。保留运行时的完整目录。缺少运行时可参考[安装与首次启动](docs/USER_GUIDE.zh-CN.md#安装与首次启动)，启动器不会自行下载。

1. 点 **导入书籍**，用一份短篇副本确认编码、合并顺序和正文。
2. 调整屏蔽规则、搜索或添加书签，直接改稿。若要同步到外部文件，选择 **另存净稿并继续编辑**，先选一个新的 TXT。
3. 需要 AI 时再到 **设置与连接** 配置文字模型和 NovelAI。可以连接 OpenAI 兼容服务或已有的本地推理服务。GGUF 模型需另备推理引擎。

助手文件夹默认未授权。选择文件夹后，系统提示词只附带授权状态。工具返回、命令输出及你主动发送的文本仍可能包含私人信息。**清除授权** 会撤销访问，目录中的文件会保留。

在线任务会将必要的文本、设置或参考图发送给所选服务，可能产生费用。生成结果或扣费情况不明时，先核对图库和余额。源码不随附书稿、账号、模型、词库数据库、桌面安装器或运行时。目前支持 TXT 和单文件图文 HTML，尚未提供 EPUB / PDF 导出。

## 开发与发布

```powershell
npm run release:github
```

默认只在本地检查运行时、按清单导出源码、扫描隐私、核对版本与教程，并在隔离副本中运行测试。通过后会列出待复核目录和清单摘要。正式发布需明确指定已复核的摘要及远端提交，详见[发布流程](docs/GITHUB_GUIDE.zh-CN.md#维护者发布新版本)。

[隐私与备份](docs/PRIVACY.md) · [下载与贡献](docs/GITHUB_GUIDE.zh-CN.md) · [发布检查清单](RELEASE_CHECKLIST.md) · [贡献指南](CONTRIBUTING.md) · [安全报告](SECURITY.md)

代码采用 [MIT](LICENSE)。外部服务、模型、数据和素材适用各自许可，详见[第三方与素材说明](THIRD_PARTY_NOTICES.md)。
