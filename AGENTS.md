# 给在这个仓库里工作的 AI

- 用户要安装、还原、验收、更新或卸载协作通道：照 [RESTORE.md](RESTORE.md) 做。没有这样的要求，就不要运行 `check-channel.ps1 -Repair`，它会改用户两边的全局设置。
- 用户要了解这个项目：读 [README.md](README.md)。原理在 `RESTORE.md` 的“各部分做什么”。
- 改代码：改完运行 `tests\verify.ps1`，改到安装流程时再加 `-Install`。试安装只能用模拟的用户文件夹，不要拿用户真实的 `~/.claude`、`~/.codex` 做试验。
- `check-channel.ps1` 和 `tests\verify.ps1` 要能在 Windows PowerShell 5.1 里运行，保持 UTF-8 带 BOM。
- 改了 `section/` 里的补丁内容，先把新产物的摘要加进 `apply-companion.mjs` 的 `shipped`，否则以后认不出这一版。
- 用户原来装的插件和自己写的规则一律不替他换。代码里结果的 `Id` 以 `-kept`、`-user` 结尾的就是这种，只有用户在 `-Replace` 后面写了那一行给的编号，而且来源、版本和里面的文件都没有变过，才动。
- `tests/checker.test.mjs` 里“全部组合”的测试，预期是照 README 的承诺写的，不是照代码写的。它没通过时改代码，不要改预期。
- 改了会装到用户电脑上的文件，就要出新版本。版本号写在 `plugin/codex-review/scripts/update-state.mjs`、`plugin.json`、`check-channel.ps1`、`RESTORE.md` 的检查示例和 `CHANGELOG.md` 最上面一段，测试会核对它们一致。`CHANGELOG.md` 用大白话写，更新以后要用户自己动手的事单独写明。
- 从 1.3.0 起，公开版和维护者自用版同步发版。改动共用功能时要在两边同步实现和测试。一边特有的安装、路径、更新提醒、账号处理和用户配置分别维护，不能整包互相覆盖。版本号一起升，保留各自的配置。禁止把私人路径、用户数据或本机配对记录提交到公开仓库。
- 维护者在配对的开发环境里发布时，先运行 `node tests/release.mjs --paired`，它会验证两版版本号和共用模块，成功时输出版本标签。配对路径只写在本机的 `work/paired-project.txt`。普通用户安装、更新和独立测试不需要另一个仓库。
- 发布要先得到维护者同意。两边验证通过后，用本次核对产生的标签，一起推送提交和标签。PowerShell 中运行 `$tag = node tests/release.mjs --paired`，确认成功后运行 `git tag $tag`，再运行 `git push --atomic origin HEAD:main $tag`。每步失败都要停下检查。别人的 AI 只看标签，更新也只取标着版本号的那个提交。已发布的提交和标签不要改写，版本号也不要重用。
- 旧版更新时只做三件事：下载新版，核对 `plugin/codex-review/.claude-plugin/plugin.json` 里的版本号，运行新版的 `check-channel.ps1 -Into 旧文件夹`。换文件由新版来做，换好再运行 `-Repair`。用户原有的规则也不会跟着改。发布出去的旧版改不了，所以下面这些要一直不变：
  - 那个 `plugin.json` 的位置和写版本号的办法。
  - `-Into` 和它的退出码：0 换好了，3 本来就是这一版，2 没有换，1 新旧混在一起。`-Repair` 的 0、1、2 也是。
  - `pinned\update-unfinished.json` 的写法：`from`、`to`、`head`、`commit`、`kept`，还有 `before`、`after` 里每个文件的 SHA-256，空着表示没有这个文件。上次换到一半的，可能由另一个版本来换回去。
  - 规则里的送审命令，还有旧版的规则和提示里写到的文件：`RESTORE.md`（里面要有“更新”一节）、`安装或修复.cmd`、`更新.cmd`。
- 同一个路径，不要这一版是文件、下一版是文件夹，文件名也不要只改大小写，否则旧文件夹更新不了。
- 不要把用户名、邮箱、账号编号、对话内容或密钥写进仓库。
