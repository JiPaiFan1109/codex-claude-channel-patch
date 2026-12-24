# 给在这个仓库里工作的 AI

- 用户要安装、还原、验收或卸载协作通道：照 [RESTORE.md](RESTORE.md) 做。没有这样的要求，就不要运行 `check-channel.ps1 -Repair`，它会改用户两边的全局设置。
- 用户要了解这个项目：读 [README.md](README.md)。原理在 `RESTORE.md` 的“各部分做什么”。
- 改代码：改完运行 `tests\verify.ps1`，改到安装流程时再加 `-Install`。试安装只能用模拟的用户文件夹，不要拿用户真实的 `~/.claude`、`~/.codex` 做试验。
- `check-channel.ps1` 和 `tests\verify.ps1` 要能在 Windows PowerShell 5.1 里运行，保持 UTF-8 带 BOM。
- 改了 `section/` 里的补丁内容，先把新产物的摘要加进 `apply-companion.mjs` 的 `shipped`，否则以后认不出这一版。
- 用户原来装的插件和自己写的规则一律不替他换。检查结果的编号以 `-kept`、`-user` 结尾的就是这种，只有加了 `-Replace` 而且标着可以换的才动。
- `tests/checker.test.mjs` 里“全部组合”的测试，预期是照 README 的承诺写的，不是照代码写的。它没通过时改代码，不要改预期。
- 不要把用户名、邮箱、账号编号、对话内容或密钥写进仓库。
