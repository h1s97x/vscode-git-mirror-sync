# Git Mirror Sync

一个克制的 VS Code 小扩展：给一个本地 Git 仓库里配置的任意两个 remote 对比状态，并在落后一侧能快进时帮你快进同步。

适合把同一个仓库镜像到多个托管平台（GitHub / GitLab / Gitee / CNB / 自建 Gitea、GitLab 等）的场景。

## 功能

- 侧栏列出你在设置里添加的本地仓库，按 URL host 自动识别每个 remote 的平台：
  - `github.com` → GitHub
  - `gitlab.com` 及自建 GitLab → GitLab（或 `GitLab (host)`）
  - `gitee.com` → Gitee
  - `cnb.cool` → CNB
  - 其他 git host / 本地路径 → 显示 host 名或「本地路径」
- 每个仓库至少两个 remote 即可对比，任意平台组合都行；默认对比 `origin` 与另一个不同平台的 remote，也可以对单个仓库手动切换任意两个 remote。
- 用 `git ls-remote` 读取两侧默认分支 SHA、全部分支与 tag（注解 tag 会剥离到指向的提交）并分类：
  - 一致 / 引用有差异（默认分支相同但 tag 或分支不同）
  - 一侧领先（可快进）/ 分叉（两侧各有独有提交）
  - 缺分支（一侧全新分支，可从另一侧快进创建）
  - 缺 remote / 错误 / 无法判断
- 对落后且可快进的一侧提供「快进同步」动作：只做 fast-forward 推送，不传 `--force`；分叉时只提示、不会推送。
- 检查过程不修改本地任何分支或远程跟踪引用（只把需要的提交对象拉到本地对象库用于判断祖先关系）。

明确不做的事：没有 PR / Issue、账号或 token 管理、图表看板、AI 功能、自动定时同步、镜像流水线；所有带网络访问的操作只由你点击触发，或由你本机的 git 凭据配置决定。

## 界面预览

活动栏「镜像同步」图标下只有一个原生 TreeView（视图名「仓库」），行高 22px、codicon 图标、只用 VS Code 主题色。

浅色：

![浅色侧栏](docs/screenshots/sidebar-light.png)

深色：

![深色侧栏](docs/screenshots/sidebar-dark.png)

（预览由脚本化 git 输出驱动的模拟仓库渲染：行数据与扩展内 TreeView 共用 `src/core/treeModel.ts`，配色取 VS Code Light / Dark Modern 主题值，图标为 `@vscode/codicons` 字体；是静态模拟而非真实 VS Code 窗口截屏。）

## 系统要求

- VS Code 1.85 或更高版本
- 本机可用的 `git`（默认取 PATH 中的 `git`，可在设置 `gitMirrorSync.gitPath` 指定路径）
- git 2.29 或更高版本（使用了 `--no-write-fetch-head` 与 `--is-shallow-repository`）
- 访问各 remote 所需的凭据由你本机的 git 配置 / credential helper / SSH 负责，插件本身不保存任何凭据

插件设置项：

- `gitMirrorSync.repositories`：要检查的本地仓库绝对路径列表
- `gitMirrorSync.pairOverrides`：按仓库手动指定的对比远端组合 `{ "仓库路径": ["左remote名", "右remote名"] }`
- `gitMirrorSync.gitPath`：git 可执行文件路径（默认 `git`）
- `gitMirrorSync.commandTimeoutSeconds`：单条 git 命令超时秒数（默认 45）

## 构建与安装

```bash
npm install
npm run build        # esbuild 打包到 dist/extension.js
npm run typecheck    # tsc --noEmit
npm test             # vitest 单元测试
npm run e2e          # 用本机真实 git + 本地裸仓库跑的端到端检查
npm run preview      # 重新生成预览 HTML 与浅/深色截图
npm run package:vsix # 打出 git-mirror-sync-<version>.vsix
```

安装 `.vsix`：

- 命令行：`code --install-extension git-mirror-sync-0.0.1.vsix`
- 或 VS Code 扩展面板右上角「…」→「从 VSIX 安装…」

调试运行：用 VS Code 打开本目录，按 `F5`（「运行扩展」配置会先执行构建任务），在新窗口的活动栏点击「镜像同步」图标。

使用：在活动栏点「镜像同步」打开侧栏「仓库」视图，点标题栏 `+`（或空视图里的「添加仓库」）选择本地 Git 仓库。每个仓库一行显示状态摘要，点击行展开：两侧远端（remote 名 · 默认分支 · 提交）、可快进方向、引用差异（tag / 分支）与提示。

- 悬停仓库行：`$(cloud-upload)` 快进同步（仅可快进时出现）、`$(git-compare)` 切换对比远端
- 右键仓库行：快进同步 / 切换对比远端 / 移除仓库（只从列表移除，不动本地文件与远端）
- 标题栏：刷新状态、添加仓库；视图标题旁的角标是当前可快进同步的仓库数
- 快进同步前会弹出确认框列出源、目标 remote、分支与提交；切换对比远端用两级 QuickPick 选择左右 remote，也可恢复默认组合

## 权限与隐私

- 不联网上报任何数据，不含遥测；只通过本机 `git` 访问你自己配置的 remote。
- 网络操作设置 `GIT_TERMINAL_PROMPT=0`，不会弹出交互式账号密码提示，避免界面卡住。
- 写操作只有一种：你确认后的 fast-forward `git push <目标remote> <sha>:refs/heads/<分支>`，不会 force push。

## 已知限制

- 只比较两侧的默认分支提交关系，以及分支/tag 引用的存在与指向差异；不判断其他分支的领先/落后，也不自动同步 tag 或其他分支。
- 默认分支以远端 `HEAD` 为准（优先 `main` > `master` > 唯一匹配）；少数不宣告 `HEAD` 的远端可能显示「无法判断」。
- 浅克隆仓库的提交计数可能偏低，会给出提示。
- 私有仓库需要你本机 git 已有可用凭据；token 过期、二次验证等交互式认证本插件不处理，会显示 git 错误信息。
- 对比时需要把两侧默认分支的对象拉到本地对象库（不更新任何本地 ref）；超大仓库首次检查可能较慢。
- 只在 Windows 上做过实际验证，其他平台未实测。
- 界面只有侧栏 TreeView 与原生 QuickPick / 确认框，没有自建网页面板。

## 许可证

[MIT](LICENSE)

## 致谢

- 状态分类与快进思路参考了作者自己的 `git-sync` / `git-sync-composite` 项目（仅作逻辑参考，未复制代码）。
