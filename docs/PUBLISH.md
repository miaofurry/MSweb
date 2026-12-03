# 发布流程 / Publishing to GitHub

从零把这套代码变成一个能下载的 GitHub Release。每一步都给出命令和「网页操作」
两种方式，任选其一。

---

## 0. 准备

| 需要 | 说明 |
|---|---|
| Node.js 18+ | 打包脚本和测试都靠它 |
| Git | <https://git-scm.com/download/win> |
| GitHub 账号 | 免费账号即可 |
| （可选）GitHub CLI | `gh`，能省掉很多点击 |

先在 Windows 上把项目跑通一次：

```bat
node app\main.mjs --console --no-services --no-browser
node tests\smoke_test.mjs
```

114 项全绿再发布。

---

## 1. 整理仓库

### 1.1 加一个 `.gitignore`

仓库里**不要**提交 `data/`（用户数据）、`components/` 里的二进制、`build/dist/`、
`build/.cache/`。新建 `.gitignore`：

```gitignore
# runtime data — never commit
data/
runtime/

# downloaded third-party binaries
components/nginx/
components/mysql/
components/redis/
components/php/
components/frp/
components/cloudflared/
components/manifest.json

# build output
build/dist/
build/.cache/
build/.stage/
build/.iexpress/
build/msweb.ico
web/assets/img/logo*.png

# os / editor
Thumbs.db
.DS_Store
.idea/
.vscode/
*.log
```

> 想连 `build/msweb.ico` 一起发布的话，删掉对应那两行 —— 图标是脚本生成的，
> 提交进去方便别人直接用。

### 1.2 确认版本号

改 `app/version.mjs`：

```js
export const VERSION = '1.0.1';
export const BUILD = 'pro-2026.02';
export const GITHUB_URL = 'https://github.com/<你的用户名>/msweb-pro';
```

`GITHUB_URL` 会出现在面板「关于」页和更新检查里，记得换成真实地址。

### 1.3 本地第一次提交

```bat
git init
git add .
git commit -m "feat: MSweb-Lite 1.0.1 — portable web hosting panel"
git branch -M main
```

---

## 2. 创建远程仓库

### 方式 A：网页

1. 打开 <https://github.com/new>
2. Repository name：`msweb-pro`
3. 选 **Public**（要发 Release 给别人下载）
4. **不要**勾选 “Add a README / .gitignore / license”（本地已经有了）
5. Create repository

然后：

```bat
git remote add origin https://github.com/<你的用户名>/msweb-pro.git
git push -u origin main
```

### 方式 B：gh CLI

```bat
gh auth login
gh repo create msweb-pro --public --source=. --remote=origin --push
```

### 2.1 仓库设置建议

- **About**：填 `Portable Windows web hosting panel — Nginx · MySQL · Redis · PHP · AI site builder`，
  Website 留空或填文档地址。
- **Topics**：`nginx` `mysql` `redis` `php` `windows` `portable` `control-panel` `localhost` `ai` `mit-license`
- **Settings → General → Features**：关掉 Wiki（文档在 `docs/`），保留 Issues。
- 如果想让别人能提 PR：Settings → Actions → General → Fork pull request workflows 保持默认即可。

---

## 3. 构建发布包

在 Windows（或任意装了 Node 的机器）上：

```bat
REM 1) 图标（可选，仓库里已有就跳过）
node build\make_icon.mjs

REM 2) 打包（Lite 默认零组件，不需要联网）
node build\package.mjs
```

产物：

```
build\dist\MSweb-Lite-1.0.1-win64\
build\dist\MSweb-Lite-1.0.1-win64.zip
build\dist\MSweb-Lite-1.0.1-win64.zip.sha256
```

打包脚本会自动：

- 复制 `app/ web/ docs/ build/ start.bat stop.bat MSweb.vbs MSweb.exe package.json README.md LICENSE CHANGELOG.md`
- `components/` 保持空目录（只带 README）—— 组件由用户在面板里在线安装
- 为**将要发布的那份文件**重新生成 `data/integrity.json`
- 计算 zip 的 SHA-256

### 3.1 要不要带 node.exe？

`--with-runtime` 会把 `runtime\` 一起打进去，用户就不需要装 Node：

```bat
node build\package.mjs --with-runtime
```

前提是你自己把 [Node.js Windows 便携版](https://nodejs.org/en/download)（zip）里的
`node.exe` 放到 `runtime\`。注意 Node 的许可证要求随附 LICENSE，建议一起放进去。

### 3.2 要不要带组件？

Lite 的默认答案是「不带」：整包约 1 MB，用户在「设置 → 组件下载」里按需安装，
下载源与版本集中在 `app/components.mjs`：默认基址是 `MSWEB_MIRROR`（公网 `https://dawn.mscraft.top`）
与 `MSWEB_MIRROR_LAN`（局域网 `http://192.168.1.59:13141`），每个组件带 `sha256` 校验；
镜像上的文件清单见 `components/README.md`。

如果确实想发一个离线整包（例如内网用户），先预取再显式打包：

```bat
node build\fetch_components.mjs
node build\package.mjs --with-components
```

### 3.3 编译 MSweb.exe（可选）

托盘启动器有两种产物：

- **不想编译**：直接发 `MSweb.vbs`（静默启动）+ `start.bat`（看日志），零依赖。
- **想要 exe**（Lite 默认就是这种）：

  ```powershell
  powershell -ExecutionPolicy Bypass -File build\build_exe.ps1 -Root "$PWD" -Force
  ```

  脚本用系统自带的 `csc.exe`（.NET Framework 4.x）编译 `build\launcher.cs`，
  产物是根目录的原生 `MSweb.exe`（约 80 KB），**不需要 ps2exe、不弹控制台**。
  它负责：找 Node（`runtime\node.exe` → PATH → Program Files），没有就提示下载便携版
  Node 到 `runtime\`；启动面板、等健康检查、开浏览器、常驻托盘（启动/停止/目录/退出）。
  编译完**重新运行 `node build\package.mjs`** 把它带进包里。

  只有 csc 不可用时才会退回 ps2exe / IExpress。源码就是 `build\launcher.cs`，
  可审计、可自行重编。

---

## 4. 打标签

```bat
git add .
git commit -m "chore: release 1.0.1"
git tag -a v1.0.1 -m "MSweb-Lite 1.0.1"
git push origin main
git push origin v1.0.1
```

---

## 5. 创建 Release

### 方式 A：网页

1. 仓库页右侧 **Releases** → **Draft a new release**
2. **Choose a tag**：`v1.0.1`（刚推上去的那个）
3. **Release title**：`MSweb-Lite 1.0.1`
4. **Describe this release**：把 `CHANGELOG.md` 里 1.0.0 那段粘过来（见下方模板）
5. 拖入附件：
   - `MSweb-Lite-1.0.1-win64.zip`
   - `MSweb-Lite-1.0.1-win64.zip.sha256`
6. **Publish release**

### 方式 B：gh CLI

```bat
gh release create v1.0.1 ^
  "build\dist\MSweb-Lite-1.0.1-win64.zip" ^
  "build\dist\MSweb-Lite-1.0.1-win64.zip.sha256" ^
  --title "MSweb-Lite 1.0.1" ^
  --notes-file CHANGELOG.md
```

### 5.1 Release 说明模板

```markdown
## MSweb-Lite 1.0.1

便携式 Windows 网站托管面板：Nginx · MySQL · Redis · PHP + AI 建站助手。
解压即用，不写注册表，整个文件夹就是你的服务器。

### 下载
- `MSweb-Lite-1.0.1-win64.zip` — 完整包（含组件）
- 校验：`certutil -hashfile MSweb-Lite-1.0.1-win64.zip SHA256`

### 首次使用
1. 解压到任意目录（建议非系统盘、非 `Program Files`）
2. 安装 Node.js 18+，或把 `node.exe` 放进 `runtime\`
3. 双击 `start.bat`
4. 控制台会打印 **只显示一次** 的初始账号 `MSweb` 和随机 8 位密码
5. 登录后强制修改用户名与密码

### 亮点
- 零 npm 依赖，前端无 CDN，完全离线可用
- 本地 CA 签发受信任证书（装到「当前用户」即可，不需要管理员）
- 内置 MySQL / Redis 管理器，不需要 phpMyAdmin
- SakuraFrp / MeFrp / 自定义 FRPS + Cloudflare Tunnel
- AI 助手带权限围栏、diff 审批、快照回滚、全量审计

### 已知限制
- 只提供 Windows 组件包；其它平台可跑面板但需自备二进制
- 托盘 exe 为可选产物，未签名，部分杀软可能提示
```

### 5.2 校验和怎么写

```bat
certutil -hashfile build\dist\MSweb-Lite-1.0.1-win64.zip SHA256
```

把输出贴到 Release 说明里，或者把 `.sha256` 文件一起上传（脚本已经生成好了）。

---

## 6.（可选）GitHub Actions 自动构建

`.github/workflows/release.yml`：

```yaml
name: release

on:
  push:
    tags: ['v*']
  workflow_dispatch:

jobs:
  build:
    runs-on: windows-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Smoke test
        run: node tests/smoke_test.mjs

      - name: Icon
        run: node build/make_icon.mjs

      - name: Fetch components
        run: node build/fetch_components.mjs --only=nginx,redis,php
        continue-on-error: true

      - name: Package
        run: node build/package.mjs

      - name: Upload artifact
        uses: actions/upload-artifact@v4
        with:
          name: MSweb-Lite-win64
          path: build/dist/*.zip*

      - name: Attach to release
        if: startsWith(github.ref, 'refs/tags/')
        uses: softprops/action-gh-release@v2
        with:
          files: |
            build/dist/*.zip
            build/dist/*.sha256
```

提交后：

```bat
git add .github
git commit -m "ci: build release on tag"
git push
```

之后每次 `git tag v1.0.1 && git push origin v1.0.1` 都会自动跑测试、打包、发 Release。

> 只想验证 CI 能不能过，用 **Actions → release → Run workflow**（`workflow_dispatch`）。

---

## 7. 发布后检查

- [ ] Release 页能下载 zip，大小正常
- [ ] 下载下来的 zip 在**干净**目录解压后能 `start.bat` 起来
- [ ] 首次启动打印了账号密码，登录后强制改账密
- [ ] `data/integrity.json` 校验通过（没有报「篡改」）
- [ ] README 里的链接都能点开
- [ ] `LICENSE` 是 MIT，`components/README.md` 说明了第三方许可证
- [ ] 在 32 位系统 / 没有 Node 的机器上试一次，确认提示友好

---

## 8. 版本号与分支约定

- `app/version.mjs` 的 `VERSION` 是唯一事实来源，`package.json` 与 tag 保持一致
- `BUILD` 是给人看的构建标记，可以自由一点（`pro-2026.02`）
- 修 bug 发 `1.0.x`，加功能发 `1.x.0`，破坏性改动发 `2.0.0`
- 主干 `main` 常绿，功能分支 `feat/xxx`，合并用 squash

---

## 9. 第三方组件与许可证

仓库**不分发**任何第三方二进制，只提供下载脚本。如果你在 Release 里附带了
Nginx / MySQL / Redis / PHP / frpc / cloudflared，请：

- 保留各自目录里的 `LICENSE` / `COPYING` 文件（下载脚本解压时会带出来）
- 在 Release 说明里注明各组件版本与来源
- 注意 MySQL 是 GPLv2（作为独立进程分发通常没问题，但请自行确认合规）
- 不要修改组件的二进制文件

面板自身代码是 MIT，见 [LICENSE](../LICENSE)。

---

## 10. 常见发布问题

**`git push` 报 `remote: Support for password authentication was removed`**
：GitHub 不再接受账号密码。用 Personal Access Token（Settings → Developer settings →
Personal access tokens → Fine-grained tokens，勾 `Contents: Read and write`）当密码，
或改用 `gh auth login` / SSH key。

**上传附件超过 100 MB 失败**
：GitHub 网页拖拽对 >100 MB 的大文件不友好，改用 `gh release upload v1.0.1 <file>`。
单文件硬上限 2 GB。

**Release 里的 zip 解压后 `data/integrity.json` 报篡改**
：说明打包后又改了组件文件。重新跑 `node build/package.mjs`，它会基于当前文件重建基线。

**Windows Defender 报毒**
：多半是 `MSweb.exe`（ps2exe 产物）。可以只发 `.vbs`，或对 exe 做代码签名。

**别人下载后说「打不开」**
：90% 是没装 Node。README 第一段和 Release 说明都把 Node 要求写在最前面，
也可以在包里放一个 `runtime\`（`--with-runtime`）彻底免除这个依赖。


