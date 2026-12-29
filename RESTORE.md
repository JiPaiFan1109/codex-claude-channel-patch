# 给 AI 的还原指南

这份文件写给 Claude、Codex 或其他能运行命令的 AI 助手。

- 用户让你“装好”或“还原”这个协作通道：从头照做。
- 用户让你更新它，或者看到新版提醒后同意更新：做“更新”一节。
- 用户只是让你分析、评价这个项目：读就行，不要运行安装。

## 要还原成什么样

下面几条全部做到，才算还原完成。

| 编号 | 用户看到的效果 |
| --- | --- |
| A | 在 Codex 里说“审核”“复核”“让 Claude 看看”或“交给 Claude”，Codex 不再询问，直接送审 |
| B | Claude 自动打开对话「项目名 协作复核」，放进侧栏的「协作复核」分区，只读检查。Claude 没开着时先自动打开它。前提是第 3 步已经建好分区 |
| C | 结论自动发回发起审核的那个 Codex 聊天，第一行是“同意”或“不同意” |
| D | 同一个项目再次送审，续用同一个对话。用户说另开时才新开。按回车开始的备用对话没有登记，不会被续用 |
| E | 在 Claude 里说“让 Codex 复核一下”，结果自动带回来。留下的 `Codex Companion Task…` 任务自动放进 Codex 侧栏的「协作复核」分区 |
| F | 两边可以互相发消息，按规则每方最多 5 条。发布、删除、付款、改权限和对外发送，仍要用户亲口说 |
| G | 换 Claude 账号或 Codex 账号后不用重装 |
| H | 本项目在 GitHub 上有新版时，Claude 或 Codex 会告诉用户，问要不要更新。每天最多说一次，用户同意了才更新 |

## 动手之前

安装会改用户两边的全局设置，还会写入长期有效的授权。先做这三件事，得到用户明确同意再往下：

1. 用大白话告诉用户会改什么，内容见 `README.md` 的“装之前要知道的”。
2. 请用户看 `rules/collaboration.md`，它会原样写进两边的全局规则。特别指出两条长期授权：用户说“审核”时 Codex 直接送审，不再询问；用户要求协作时，两边可以互相发消息。
3. 提醒用户：每次审核两边都花额度，项目内容会同时发给两家公司的 AI。

整个过程中：

- 登录、信任文件夹、权限提示，都由用户自己点。不要替用户点，也不要为了少弹提示去改权限模式。
- 命令被权限或沙箱拦下时，按正常流程申请许可。申请不到就请用户双击 `安装或修复.cmd`，不要换写法绕过去。
- 不要手工改 `settings.json`、`config.toml`、`registry.json` 和插件缓存。脚本会先核对、再备份、再改，手工改会让检查结果失真。下面写明要改的除外。
- 不要顺手把插件升级到新版本。补丁只核对过固定的版本。

## 第 1 步：检查准备工作

在 PowerShell 里运行：

```powershell
node --version
git --version
(Get-Command node, git -ErrorAction SilentlyContinue).Source
Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\bin\*\codex.exe" -ErrorAction SilentlyContinue
Get-ChildItem "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe", "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\claude.exe", "$env:APPDATA\Claude\claude-code\*\claude.exe" -ErrorAction SilentlyContinue
"CLAUDE_CONFIG_DIR=$env:CLAUDE_CONFIG_DIR  CODEX_HOME=$env:CODEX_HOME  CLAUDE_CODE_PLUGIN_CACHE_DIR=$env:CLAUDE_CODE_PLUGIN_CACHE_DIR"
```

| 应该看到 | 不是这样时 |
| --- | --- |
| `node.exe` 和 `git.exe` 的位置里没有 `codex-runtimes`，也没有 `OpenAI` | 那是 Codex 桌面版自带的，Claude 用不到，等于没装，照下面两行处理。你就是 Codex 时最容易遇到 |
| Node 是 v20 或更高 | 经用户同意安装 Node.js 长期支持版，再重启 Claude 和 Codex |
| 有 Git 版本号 | 经用户同意安装 Git |
| 至少一个 `codex.exe` | 请用户安装 Codex 桌面版，登录并打开一次 |
| 至少一个 `claude.exe` | 请用户安装 Claude 桌面版，登录并打开一次 Code 页，等它准备好 |
| 三个变量都是空的，或者就是默认的 `~/.claude`、`~/.codex`、`~/.claude/plugins` | 这套通道只支持默认位置，停下来告诉用户。写在 `~/.claude/settings.json` 的 `env` 里也一样，安装脚本会查 |

电脑上不一定有 `claude` 这个命令。后面要用 `claude plugin …` 时，就换成上面找到的 `claude.exe` 的完整路径，前面加 `&`。

## 第 2 步：下载并安装

先在本机硬盘上定一个以后不会移动的文件夹，网络位置不行。用户的规则写了项目放哪里，就按规则来，没写就问。不要放在临时文件夹或当前对话的临时工作目录，Claude 会直接从这里的 `pinned` 文件夹运行桥接插件。

```powershell
git clone https://github.com/JiPaiFan1109/codex-claude-channel-patch.git '目标文件夹'
powershell -NoProfile -ExecutionPolicy Bypass -File '目标文件夹\check-channel.ps1' -Repair
```

第二条命令要联网，还要写用户文件夹。一般一两分钟，连不上 GitHub 时会自动再试两次，所以超时留到 10 分钟。第一条命令连不上、浏览器却打得开 GitHub 的，多半是代理只设在 Windows 里，Git 自己不看：运行 `[Net.WebRequest]::GetSystemWebProxy().GetProxy('https://github.com').AbsoluteUri` 看代理的地址，再在 `git` 后面加上 `-c http.proxy=地址`。显示的还是 github.com，就是没有设代理。第二条命令自己会用这个代理。它可以重复运行，只处理有“异常”的项目。顺序是先装插件，最后才写规则。哪一步失败就停在那里，后面的都不做。

| 退出码 | 意思 | 接下来 |
| --- | --- | --- |
| 0 | 没有“异常”，可能还有“注意” | 做第 3 步。刚装完时“审核台”和“Claude 侧栏的「协作复核」分区”两行可能是“注意”，属于正常，做完第 3 步再看 |
| 1 | 有“异常”，或者停在了某一步 | 看“停在这一步”和“异常”后面的原因，处理后再运行一次，会接着做完 |
| 2 | 没有做任何改动：还缺东西，有要用户先决定的事，项目文件夹不完整或者在网络位置上，设置文件夹不在默认位置，参数写得不对，`-Replace` 后面的编号对不上，或者另一个窗口正在安装或更新 | 看红字写的原因。“先处理好”下面列的，一条条和用户商量，再运行一次。另一个窗口在装的，等它做完再检查 |

**用户自己装过、写过的东西，不要替他换。** 检查结果写着“没有改动”的，先把那一行告诉用户，再按他的决定做：

- 写着“想换成核对过的固定版，运行 … -Replace p1a2b3c4d”的：说清楚会把哪个插件从哪个来源、哪个版本换成固定版。插件的数据文件夹会留下。官方插件是先卸再装，用户在它里面改过的内容会没有，它在 Claude 设置里的选项也会被清掉（1.0.5 和 1.0.6 没有选项）。桥接插件的选项会留下。
  - 用户同意换哪一个，才把那一行的编号写在命令末尾：`-Repair -Replace p1a2b3c4d`。几个都同意，编号之间用逗号隔开，不要有空格：`-Replace p1a2b3c4d,p5e6f7a8b`。
  - 一个编号只认检查时看到的那一份。来源、版本或者里面任何一个文件变过，编号就跟着变，会写着“没有编号 …”，什么都不换。装到一半才发现变了，也会停下来。这时把新的结果告诉用户，重新问一次，不要直接拿新编号去换。来源是用户电脑上的一个文件夹时，编号不看那个文件夹里后来的改动，因为换的时候只改登记，不会动那个文件夹。
- 那一行是“注意”、写着“一般也能用”的，留着不换也行。官方插件不是 1.0.6 时，只是做不到上面 E 的自动归类，G 里换 Codex 账号后要重开 Claude。
- 那一行是“注意”、写着“但 Claude 说 … 有错”的：写出名字的那一份多半用不了。问用户要重新装好、换成固定版，还是先留着。
  - 重新装：从 GitHub 装的，再运行一次 `claude plugin install 插件名@来源名 --scope user`，会重新下载来源。不要移走来源，那样会连数据一起删掉。
  - 换成固定版：那一行写着 `-Replace` 的照它做。没写的，先用 `claude plugin uninstall 插件名@来源名 --scope user --keep-data` 卸掉那一份，再安装一次。
- 那一行是“注意”、写着“/codex: 开头的命令现在用不了”的，A 到 D 不受影响，E 做不到。要不要处理由用户决定。
- 那一行是“异常”的，说明插件没有装好，不处理就装不下去。
- 写着“装着旧版 …，两版不能同时用”的：桥接插件以前的名字。经用户同意，由你卸掉那一个，保留它的数据，再安装一次。它的数据文件夹会由安装脚本收好。
- 写着“设置里开着 …，但它没有装好”的：多半是从别的电脑带过来的设置，或者插件文件被清掉了。问用户还要不要它。不要就去掉那条开关，要就先把它装好，再安装一次。
- 写着“所以这里不会替你换”的：同一个来源还有别的插件，或者同一个插件另外装在某个项目里，移走来源会连带卸掉它们并删掉数据。不要手工移走来源，问用户还要不要那一个。不要就先卸掉它，再安装一次，还要就不换。
- 写着“Claude 还没有读过登记的来源”的：请用户把 Claude 完全退出再打开，再检查一次。
- 写着“现在看不了 … 里面”的：多半是这个 Windows 账号没有权限看那个文件夹，或者它里面的某一处，也可能有程序正占着里面的文件。里面可能有用户改过的内容，不要替他改权限，也不要手工卸了重装。告诉他是哪个文件夹，由他处理好，再来一次。
- 写着“用大写和小写各写了一遍”的：`~/.claude/settings.json` 的 `env` 里，同一个变量有两种写法，值还不一样，Windows 分不出大小写。把两个值给用户看，问他留哪一个，先备份再改。
- 被关掉的、只装在某个项目里的，照那一行后面的说明做。那个项目的文件夹已经删掉时，在原来的位置建一个同名的空文件夹，在里面运行 `claude plugin uninstall 插件名@来源名 --scope project --keep-data`，再把空文件夹删掉。`claude plugin list` 里写着 `local` 的，`--scope` 后面也写 `local`。
- 写着“关掉了全部钩子”或者“插件功能整个关掉了”的：多半是用户有意关的，打开以后别的钩子、别的插件也会跟着恢复。先告诉用户这一点，他同意了再改。
- 写着“Claude 没有加载它”的：设置文件里有一处写法 Claude 不认，它就会忽略整个文件。先运行 `claude doctor`，看 Invalid settings 下面写的是哪一处。那里没有，再看 `claude plugin list` 里的 Error。还找不到，就查 `~/.claude/settings.json`、`~/.claude/plugins/installed_plugins.json` 和 `known_marketplaces.json`。先备份，只修不认的那一处，改之前给用户看。
- 规则里已经有用户自己写的“Claude 与 Codex 协作”一节：把两份内容的差别讲给用户听，由他决定改标题、合并还是不装。
- 规则文件“不是 UTF-8 编码”：经用户同意，先备份，再转成 UTF-8，内容不变。“现在读不出来”：多半有别的程序正在用它，请用户关掉那个程序再来。
- 有 `~/.codex/AGENTS.override.md`：Codex 只读这个文件，不读 `AGENTS.md`。和用户商量把内容并进 `AGENTS.md`，原文件改名留着。
- 规则里 `codex-claude-channel` 的开头和结尾标记对不上，或者送审命令不见了：给用户看那一节。用户在里面加过内容的，先记下来。用户同意后，把那一节连同标记删掉，再安装一次，最后把记下的内容补到两行标记之间。

## 第 3 步：请用户做的事

这几步必须由用户完成，一次说清楚：

1. **重开两个应用。** 把 Codex 和 Claude 完全退出再打开，只关窗口不算。这会打断你自己，所以先把后面的步骤告诉用户，请他重开以后回到这个对话说“继续”。
2. **信任审核台。** 在 Claude 的 Code 页新开一个对话，文件夹选 `C:\Users\用户名\.local\share\codex-review\desk`，弹出提示时点“信任”。还没被 Claude 信任的项目都在这个空文件夹里审，这样不会加载项目自带的设置。
3. **建 Claude 分区。** 在这个对话里说：“在侧栏建一个名叫 协作复核 的分区”。
   如果你就是 Claude 桌面版里的对话，可以自己用侧栏工具做：先用 `list_sections` 查，确认没有同名的分区才用 `create_section` 建。不要建出两个同名分区，那样两个都不会用。
   这一步要在第一次送审之前做。建分区之前开的复核对话不会自动补进去，要请用户手动移一次。

Codex 的分区由安装脚本建好，重开 Codex 后应该出现在侧栏。用户说没看到时，不要让他再建一个同名的，两个同名分区会让自动归类停下来。先运行第 4 步的检查，看“Codex 侧栏的「协作复核」分区”那一行：

- “正常”：分区已经有了，只是侧栏没显示。请用户完全退出 Codex 再打开，核对 Codex 的版本是不是不低于 `README.md` 里“核对时的版本”。还是没有，可能是这个账号的 Codex 已经把分区改存到云端，本机建的不显示（代码里有这个开关，还没有实际遇到过）。如实告诉用户，任务照常能用。
- “还没有这个分区”：再运行一次安装，由脚本来建。

正在进行的旧聊天还记着旧规则。要在旧聊天里用，先让它“重新读一遍全局规则”。

## 第 4 步：验收

先检查设置：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File '目标文件夹\check-channel.ps1'
```

应该有 15 行，全部是“正常”。检查时要在 Claude 的 Code 页开着至少一个对话，下面这一行才会是“正常”。它说明扩展真的在运行，分区也找到了：

```text
[正常] Claude 侧栏的「协作复核」分区：Claude 复核扩展 1.2.0，「协作复核」可见，共 0 条。
```

如果写的是“现在没有打开的 Claude 对话，没有检查”，说明还没有验证到，请用户打开一个对话再检查一次。

再真实走一遍。这会花两边的额度，先问用户愿不愿意，用一个小项目：

| 请用户做 | 应该看到 | 对应 |
| --- | --- | --- |
| 在 Codex 里打开小项目，说“审核” | Codex 说“已在 Claude 里自动打开对话「… 协作复核」，正在审核。已放进「协作复核」分区。” | A、B |
| 看 Claude 侧栏 | 「协作复核」里多了这个对话，正在检查 | B |
| 等它审完 | 结论出现在原来的 Codex 聊天，第一行是“同意”或“不同意” | C |
| 在 Codex 里再说一次“审核” | Codex 说“已交给 Claude 现有的复核对话” | D |
| 在 Claude 里说“让 Codex 用一句话介绍这个文件夹” | 结果带回 Claude，Codex 的「协作复核」里多一条 `Codex Companion Task…` | E |

不要用 `codex exec` 之类的命令冒充用户去触发审核，那样验证不了 A 和 C。

汇报时分清楚：哪些实际看到了，哪些没有试。

## 检查结果对照

| 那一行 | 不正常时怎么办 |
| --- | --- |
| 这个文件夹里的协作通道补丁 | “注意”：GitHub 上有新版，问用户要不要更新，同意了做“更新”一节。“没有换完”：上次更新到一半停下了，见“更新”一节。“运行不了”：文件夹里的文件少了或者坏了。照第 2 步重新下载到一个新的文件夹，从那里安装，不要拿新文件去盖旧的。旧文件夹先留着，看看里面有没有用户改过、加过的东西（用 Git 下载的，`git status` 会列出来），问过他再删。写着没有查到、没有查的，是连不上 GitHub 或者还没有装 Node，不影响使用。写着关着的，是用户自己关掉的，或者 `skipped.json` 认不出来。写着说过不更新的，不用再问 |
| Node 运行环境 | 装 Node.js 20 或更高的长期支持版，重启两个应用。Codex 自带的那一份不算 |
| 第三方插件的固定版本 | 没下载成，或者 `pinned` 里的文件被改过。确认能打开 github.com，再运行一次安装，会重新下载，原来的留作备份。浏览器打得开、安装时却一直连不上的，请用户在 VPN 软件里打开“系统代理”再来。“另外加了别的插件”：用户自己放进去的，问他还要不要。要的，移到本项目外面的文件夹，从那里重新登记，原来那里的两份 `marketplace.json` 里也去掉它，再安装一次 |
| Codex 的设置 | 平时没有这一行，出现就是读不出 Codex 的设置，这时什么都不会改。写着“没有 Node”的，先装 Node，不要动 `config.toml`。其他的先再检查一次。还是这样，就备份 `~/.codex/config.toml`，只修坏掉的格式，改之前给用户看 |
| Codex 里的桥接插件 | “没有改动”：见第 2 步。其他情况运行安装。提示文件正在使用或者不让写时，请用户完全退出 Codex 再来。还是这样，看看 `~/.codex/config.toml` 是不是只读 |
| Claude 里的桥接插件 | 同上 |
| Claude 里的 Codex 官方插件 | 同上 |
| codex 命令 | “找不到”：运行安装，它会补一个转发到桌面版的小程序。“运行不了，或者版本太旧”：多半是以前用 npm 装过，留下了坏的或者旧的一份。经用户同意，运行 `npm uninstall -g @openai/codex`，再安装一次 |
| 说“审核”自动开 Claude 对话 | “已经有同名的扩展”：先问用户留哪一个。其他“没有改动”：见第 2 步。其余情况运行安装 |
| Claude 侧栏的「协作复核」分区 | “没有找到同名分区”：做第 3 步的第 3 点。“存在重名分区”：请用户改掉多余的名字。“已隐藏”：请用户在侧栏显示它。“没有已加载分区功能的 Claude 对话响应”：在 Claude 的 Code 页打开任意一个对话，刚装完就重开 Claude。重开过、也开着对话，还是这一句，可能是这个 Claude 账号还没有开放个人安装的扩展模块（Claude 在分批开放），如实告诉用户：说“审核”时会改用备用办法，在 Claude 里填好一条消息，等他按回车。上一行不正常时没有这一行 |
| Claude 的“审核台”文件夹 | 做第 3 步的第 2 点 |
| Claude 交给 Codex 的任务自动归类 | “这次没有打补丁”：官方插件的版本或内容不同，见第 2 步。以前打过的可能还在，要还原就运行“卸载”里还原补丁的那一条。官方插件没装好、被关掉时没有这一行。其他情况运行安装。安装时写着“没有给官方插件打补丁”的，是 Claude 那一次没有回答装着哪些插件，过一会儿再安装一次。安装以后还是“没有查成”，运行 `node "目标文件夹\section\apply-companion.mjs" check` 看原因 |
| Codex 侧栏的「协作复核」分区 | 没有分区：运行安装。重名：请用户改掉多余的名字。用户说看不见：见第 3 步，不要再建一个。有任务没进分区：可能是用户自己移走的，不要擅自整理 |
| 旧版残留 | 运行安装，会把旧版桥接插件的数据文件夹收好。提示正在使用时，请用户完全退出两个应用再来。写着位置是用户用环境变量或链接指定的，是他自己安排的，不要移动。“两边对不上”：`~/.claude/settings.json` 的 `env` 只对 Claude 起作用，Codex 看不到，两边会各用各的消息记录。问用户想用哪个位置，再照那一行后面的办法改成一样，改之前先备份。旧名字的变量单独设着，新版也会拒绝工作。按桥接插件仓库里 [docs/REFERENCE.md](https://github.com/KeeVeeG/multi-agent-bridge/blob/v2.1.1/docs/REFERENCE.md) 的“Upgrading from 1.x or 0.x”一节和用户商量 |
| Claude 的设置文件 | 平时没有这一行，出现就是那一行里写的文件坏了，都在 `~/.claude` 或者 `~/.claude/plugins` 里。先备份那个文件，只修坏掉的格式，改之前给用户看，修好再运行一次 |
| Claude 接收开关 | 被关掉了，结论和回信可能送不到，先问用户是不是有意的。要打开的话，先备份 `~/.claude/settings.json`，再把里面桥接插件的 `receivePeerMessages` 改成 `true`，或者去掉写着 `hold`、`refuse` 的 `crossSessionInbound` |
| 两边的协作规则 | 缺了或工具位置变了：运行安装。两边不一样：问用户以哪边为准，再同步。写着“没有改动”的：见第 2 步 |

送审时扩展怎么做，见 [plugin/codex-review/README.md](plugin/codex-review/README.md)。每种提示的原文和含义，在 `plugin/codex-review/scripts/ask-claude.mjs` 的 `report` 里。

## 各部分做什么

**Codex 找 Claude**

```text
用户在 Codex 说“审核”
→ ~/.codex/AGENTS.md 里的规则，让 Codex 运行 ask-claude.mjs，要审的内容从标准输入传进去
→ 脚本在 ~/.local/share/codex-review/requests 写一个请求文件
→ 每个打开着的 Claude 桌面对话都加载了 codex-review 扩展，每 1.5 秒看一次，第一个抢到的负责处理
   ├ registry.json 里记着这个项目的对话：把请求发给它
   └ 没有：新开对话「项目名 协作复核」，移进「协作复核」分区，再读回来确认
→ 复核对话按 ~/.claude/CLAUDE.md 里同样的规则只读检查，用桥接插件的 send 把结论发回原来的 Codex 聊天
```

没有对话响应时，脚本用 `claude://` 链接打开 Claude。还是不行，就在 Claude 里填好一条草稿，等用户按回车。

结论能自动发回，靠的是 Codex 运行命令时自带的 `CODEX_THREAD_ID`。没有它（例如在普通终端里手动运行脚本）也能送审，但结论只留在 Claude 的对话里。

**Codex 关闭时的回信**

Claude 的 `hooks/resend.mjs` 只在桥接明确告知没有送出且可以稍后再试时，才把消息存入 `~/.local/share/codex-review/outbox`。提醒用户留一个 Code 对话开着，在 Codex 里打开任意一个聊天。未确认时先核对原聊天。不要因为没有收到回执就重复发送。用 `-Repair` 无法找回旧版没有存下的消息。详见[补发规则](plugin/codex-review/README.md#codex-没打开时自动补发)。

**Claude 找 Codex**

```text
用户在 Claude 说“让 Codex 复核一下”
→ Claude 按规则用官方插件的 /codex: 功能
→ 官方插件通过 Codex 自带的 app-server 建任务
→ 补丁在任务建好、还没开始跑的时候，把它放到唯一的「协作复核」分区最上面，再读回来确认
→ 任务完成，官方插件把结果带回 Claude
```

**发现新版**

```text
扩展每小时看一次 state.json，离上次查满了一天，就在后台运行 update.mjs --look
→ 脚本用 git ls-remote 读 GitHub 上的版本标签，只认 v1.2.3 这样的，把最新的版本号写进 state.json。连不上时，三小时后再查
  这时的 Git 不读用户的设置，登录信息、Cookie 和自定义的请求头都不会带出去，只交给它连接要用的：代理、证书和 http(s) 镜像
→ 它比装着的新，用户又没有说过不要，扩展就在用户发下一条消息时把提醒附在旁边，Claude 答完后转告用户
  或者 Codex 送审，ask-claude.mjs 把提醒打印在结果后面，Codex 转告用户
```

谁先建出当天的 `told-日期` 文件谁来说，所以两边合起来一天最多一次。别的对话、定时任务和程序发来的消息不附。提醒的文字写在本机的脚本里，从 GitHub 只取版本号，标签里写了别的内容也传不到 AI 那里。用户说过的“不要这一版”记在 `skipped.json`，“不要查”就是有一个 `off.json`，查新版不会碰它们。

**更新**

```text
check-channel.ps1 -Update
→ 上次没有换完的，先把原来的文件换回去，这一步不用联网
→ 从 GitHub 下载标着版本号的那一版，核对里面写的版本号是不是同一个
→ 运行下载来的 check-channel.ps1 -Into 这个文件夹，由新版来换文件
   ├ 有不能动的东西：说出是哪几个，什么都不换
   ├ 先在 pinned\update-unfinished.json 里记下每个文件原来是什么、要换成什么，再一个一个换，原来的放进 pinned\before-update-…
   └ 逐个核对，都对了才删掉那份记录。有一个不对，就全部换回去
→ 换好以后运行 -Repair，和安装一样
```

主分支上没发布的内容不会装。那份记录还在，文件夹里又不全是同一版时，检查会写“没有换完”，也不从这里安装。Git 会用这个文件夹自己的 Git 设置和钩子，“信任这个文件夹”只对那几条命令有效，不写进用户的 Git 设置。能改这些设置的程序，也能直接改这里的脚本，所以没有另外拦。

**给官方插件打的补丁**（`section/apply-companion.mjs`，四个文件都在插件的 `scripts` 文件夹里）

| 文件 | 改了什么 |
| --- | --- |
| `lib/codex.mjs` | 新建的长期任务放到分区最上面。分区由这台电脑上的各个 Codex 账号共用，找最上面的位置时不分账号。分区操作最多等 2.5 秒，失败也不影响任务。任务已经建出来以后出错，不再换方式重建，避免跑两遍 |
| `app-server-broker.mjs` | 从建任务到开始运行之间，不让别的请求插进来 |
| `lib/broker-lifecycle.mjs` | 后台服务只在启动时读一次登录信息，所以每次用它之前先核对账号。账号变了：服务空闲就换一个新的，还在忙就不打扰它，新任务单独启动 Codex。认不出账号（没有 `auth.json`，或者 `config.toml` 里的 `cli_auth_credentials_store` 不是规规矩矩写着 `"file"`；`C:\ProgramData\OpenAI\Codex` 里给所有用户的 `config.toml` 和 `requirements.toml` 也看）：不共用服务，每个任务都单独启动。启动等待从 2 秒加长到 12 秒，启动失败时结束它自己启动的进程 |
| `codex-companion.mjs` | 在 Windows 上取消任务时，进程恰好已经退出，不再误报失败 |

打补丁前，会用整体摘要核对整个插件是不是那次提交的内容。改过、少了或者多了一个文件，都不打。只放过 Claude 自己放的 `.in_use` 和 `.orphaned_at`。四个文件有一个写不进去，就把已经换的还原。连还原也写不进去时会报出是哪几个文件，再运行一次会接着处理。

**其他文件**

- `plugin/`：装到 `~/.claude/codex-claude-channel`，由 Claude 从那里加载。
- `rules/collaboration.md`：写进两边全局规则的模板，`{{TOOL}}` 会换成本项目所在的文件夹。第一行和最后一行是标记，脚本只认、只改标记之间的内容。规则文件是链接的，直接写进原文件，链接不会断开。用户在里面改过的内容会留下，只要送审那条命令还在。
- `shim/codex-shim.cs`：桌面版自带的 `codex.exe` 每次更新都换文件夹，这个小程序总是转发到最新的一份。
- `pinned/`：安装时下载，见 [THIRD-PARTY.md](THIRD-PARTY.md)。每次检查都会核对里面全部文件的摘要。桥接插件自带的 Codex 清单会跟着主分支自动更新，所以安装脚本另写一份只指向本机文件夹的清单。

**限制和保护**

| 项目 | 数值 |
| --- | --- |
| 自动新开的对话 | 每小时最多 6 个，结果不明的也算 |
| 一次送审的说明 | 最多 20000 字 |
| 没人处理的请求 | 最多等 90 秒，然后作废，不会过后突然冒出来 |
| 结果不明的请求 | 不自动重发，避免重复开对话 |
| 由哪个对话来开 | 自动模式的对话优先，其他模式的多等 4 秒 |

**数据放在哪**

| 位置 | 内容 |
| --- | --- |
| `~/.local/share/codex-review/registry.json` | 每个项目对应哪个复核对话。读不出来时不要清空，先问用户 |
| `~/.local/share/codex-review/requests` | 送审请求和回执，明文。下一次送审时清掉超过一天的，以后不再送审就一直留着 |
| `~/.local/share/codex-review/desk` | 审核台，空文件夹 |
| `~/.local/share/codex-review/update` | `state.json` 是上次查新版的时间和结果。`skipped.json` 是用户不要的那一版，认不出来时当作“不要查”。有 `off.json` 就是“不要查” |
| `~/.local/share/codex-review/rules` | 两边规则文件的完整副本，修复时用。规则正常时，每次检查都会更新，上一版也各留一份，在 `previous` 里。用户想彻底去掉里面的内容，先从规则里删掉，再把整个 `rules` 文件夹删掉，检查一次。`~/.claude` 和 `~/.codex` 里的备份 `*.bak-channel-日期时间` 也要看一遍 |
| `~/.local/share/codex-review/user-path.bak-channel-*.txt` | 改 PATH 之前的原值 |
| `~/.local/share/multi-agent-bridge` | 桥接插件的消息记录，明文 |
| `~/.local/share/old-codex-claude-desktop-bridge-*`、`old-claude-codex-bridge-*` | 安装时收起来的旧版消息记录，明文。多数人没有 |

## 换账号

都保存在本机，不用重装。

- 换了 Claude 账号：侧栏分区跟着账号走，重做第 3 步的第 3 点。旧账号的复核对话在新账号里打不开，下次送审会自动另开。
- 换了 Codex 账号：官方插件是打过补丁的 1.0.6 时不用做什么，下一个任务自动用新账号，分区也不用重建。是别的版本时，请用户把 Claude 完全退出再打开。
- 清理、重装过 Claude 或 Codex：运行安装，再重开两个应用。

## 更新

这里说的是更新本项目。用户让你更新，或者看到提醒后同意了，才往下做。

1. 定下更新到哪一版。提醒里写了版本号的，就是那一版。没有写的，先运行一次检查，看第一行。写着检查关着的，不要替用户打开，运行下面这条，显示的就是最新发布的一版。连不上就看 GitHub 上的标签页，只认 `v1.2.3` 这样三段数字的，后面带 `-beta` 之类的不算。

   ```powershell
   git ls-remote --tags --refs https://github.com/JiPaiFan1109/codex-claude-channel-patch | Select-String '/v(\d{1,4}\.\d{1,4}\.\d{1,4})$' | ForEach-Object { [version]$_.Matches[0].Groups[1].Value } | Sort-Object | Select-Object -Last 1 | ForEach-Object { "$_" }
   ```

2. 告诉用户那一版改了什么，有没有要用户自己动手的。看 GitHub 上那一版的更新记录，地址是 `https://github.com/JiPaiFan1109/codex-claude-channel-patch/blob/v1.2.0/CHANGELOG.md`，把 `v1.2.0` 换成那一版。只讲比现在装的更新的那几段。用户还想更新，再往下。
3. 运行，最后写用户同意的那一版：

   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File '本项目的文件夹\check-channel.ps1' -Update -To 1.2.0
   ```

   它从 GitHub 只取这一版，换掉文件夹里的文件，接着照第 2 步的办法安装。超时，还有“用户自己装过、写过的东西，不要替他换”，都和第 2 步一样。

   被权限或沙箱拦下，又申请不到许可时，把这条命令原样给用户，请他自己打开 PowerShell 粘贴运行。不要让他改成双击 `更新.cmd`，那是更新到最新的一版，可能比他同意的还新。他说更新到最新的也行，再请他双击。
4. 请用户把 Codex 和 Claude 都完全退出再打开。这会打断你自己，所以先请他重开以后回到这个对话说“继续”。
5. 照第 4 步检查一次。三处都应该是新的版本号：第一行、「说“审核”自动开 Claude 对话」那一行、写着“Claude 复核扩展”的那一行。只有最后一处还是旧的，说明 Claude 没有完全退出过。

| 退出码 | 意思 |
| --- | --- |
| 0 | 文件夹是那一版，也装好了 |
| 1 | 写着“已经换成新版，但是”的：文件夹已经是新版，安装没有做完。写着“新旧混在一起”的：没有换完，也没有安装。本来就是那一版、没有换文件的：和第 2 步的 1 一样 |
| 2 | 写着“没有更新”的：文件都没有变，也没有安装。本来就是那一版、没有换文件的：和第 2 步的 2 一样 |

| 遇到什么 | 怎么办 |
| --- | --- |
| “有改动还没有提交” | 把列出来的文件给用户看。有意改的，商量怎么把改动带到新版里，或者先不更新。他同意先收起来，才运行提示里的那条 `git … stash push`，再更新一次。以后用 `git stash pop` 拿回来，和新版有冲突就和他一起看 |
| “已经有你自己的东西了” | 用户放进来的文件或文件夹，和新版的同名。问他要不要留，要留的改个名字或者移到别处，再更新一次 |
| “接不上，多半是里面有你自己的提交” | 和用户商量怎么办，不要替他改写或者丢掉提交 |
| “后面还有别的提交”“已经是更新的 …” | 文件夹里的比那一版还新：下载的时候 GitHub 的主分支比发布的那一版新，或者用户自己提交过。什么都没换，也没有安装。告诉用户，他要装里面现有的内容，再运行第 2 步的安装 |
| “有文件和发布的不一样” | 用 ZIP 装的，写着的版本号就是那一版，列出来的文件却不同：用户改过，没有解压完整，或者下载的时候 GitHub 的主分支比发布的那一版新。最后一种不用管。给用户看，他要留着改动也不用管。要恢复原样，就把那几个文件先复制到别处，再从新下载的一份里复制过来 |
| “现在读不了” | 有程序正在用那几个文件。请用户关掉它，再更新一次 |
| “换文件的时候停下了” | 多半是有程序正在用那个文件，请用户关掉它，再更新一次。写着“都换回去了”的，文件夹和更新之前一样。写着别的，看下一行 |
| “没能换回去”“没有改回去”“没有换完”，或者更新到一半窗口被关、断电 | 更新成功之前不要安装。关掉正在用那些文件的程序，再更新一次就好：它先换回原来的，再换成新版。Git 说有 `index.lock` 或 `HEAD.lock` 的，等别的 Git 做完，确认没有 Git 在运行，再问用户能不能删掉它。用户改主意不更新了，`-To` 后面就写 `pinned\update-unfinished.json` 里 `from` 的那一版，它同样会先换回原来的，不会换成新版 |
| “原来的文件不在了，换不回去” | `pinned` 里的 `before-update-…` 被移走或者删掉了，或者停下以后又有人把新下载的文件直接盖在了上面。找得到就放回原处，再更新一次。找不到，就照第 2 步重新下载到一个新的文件夹，从那里安装，旧文件夹先留着 |
| “后来又用 Git 换过版本” | 上次停下以后，有人用 Git 把这个文件夹挪到了别的版本，或者把换到一半的样子提交了。把 `git status` 和 `git log -3` 的结果给用户看，问他要停在哪一版，更新之前的是记录里 `head` 的那个提交。经他同意，用 Git 把这个文件夹恢复成那一版，记录里 `after` 写着、那一版却没有的新文件也删掉，再更新一次。还是这句，就照第 2 步重新下载到一个新的文件夹 |
| “有文件写到一半，或者在这中间又被改过” | 换回去的时候，那个文件已经不是更新写进去的样子，所以另外留了一份，名字后面多了 `.now`。拿给用户看，里面有他改的内容就带回来 |
| “已经换成新版，但是还没有开始安装”“安装没有全部完成” | 照前面写的原因处理好，运行第 2 步的安装就行，不用再更新。没有全部完成的，两个应用里可能已经有一部分是新的，以最后那次检查的结果为准，照实告诉用户 |
| “换下来的文件留在 …” | 每次更新都有。用 ZIP 装的分不出哪些文件被改过，把位置告诉用户，问他改过里面的文件没有。改过的，商量怎么带到新版里。用 Git 下载的，里面都是旧版原来的文件 |
| “从 GitHub 下载没有成功” | 看后面 Git 的原话。多半是连不上，过一会儿再来。浏览器却打得开 GitHub 的，请用户在 VPN 软件里打开“系统代理”再来 |
| “没有发布过” | 版本号写错了，或者那一版已经收回。再查一次最新的是哪一版，重新问用户 |
| “里面写的不是这个版本号” | 那一版发布时出了错，先不要更新，告诉用户 |
| 参数 `-Update` 不认识 | 装的是 1.0.0，还不会自己更新。照 `README.md` 的“更新”里写给 1.0.0 的办法先换到 1.2.0，再从第 1 步开始。`-Into` 的退出码：0 是换好了，3 是本来就是那一版，2 是没有换，1 是新旧混在一起，再运行一次同一条命令 |
| 找不到本项目的文件夹 | 两边的全局规则里写着它的位置。文件夹已经没有了，就照第 2 步重新下载、安装 |

脚本自己也运行不了，用户又要换回原来的，才手工来。记录是 `pinned\update-unfinished.json`：`kept` 是原来的文件在 `pinned` 里的哪个文件夹，`before` 和 `after` 是每个文件换之前、换之后的 SHA-256，空着表示没有这个文件。

1. `before` 不是空的文件：`kept` 里有原件的，先看现在的这一份。和 `before`、`after` 都不一样的，是后来又改过的，先复制到别处留着。再把原件复制回来。`kept` 里没有的，还没有换到它，不要动。
2. `before` 是空的文件：和 `after` 一样的，是更新加进来的，移走。不一样的是用户自己的，留着。
3. 用 Git 下载的，`git status` 里还有改动，就给用户看，问他怎么办。
4. 全部核对过，再把这份记录移走，检查一次。

用户不想更新时：

- 不要这一版：在 PowerShell 里运行 `node "$HOME\.claude\codex-claude-channel\codex-review\scripts\update.mjs" --skip 1.2.0`，最后写他不要的那一版。出了更新的版本才会再提醒。
- 以后都不要查：把 `--skip 1.2.0` 换成 `--off`。想恢复就用 `--on`。
- 只是现在没空：什么都不用运行，第二天会再提醒。

## 换用更新的插件版本

这里说的是两个第三方插件。不要直接改版本号。先读新旧两版的差别，再改 `check-channel.ps1` 里的标签、提交和摘要，`section/apply-companion.mjs` 里的摘要和修改位置，跑完全部测试再装。`check-channel.ps1` 里判断“是不是本项目装的”那几处，要同时认得旧版本，否则别人更新本项目以后，插件会停在旧版。

## 卸载

先征得用户同意，再请用户等两边的任务都停下来。

**1. 看哪些是本项目装的。** 先运行一次检查，再列出两边的来源。每次新开命令窗口，都要先重新运行给变量赋值的那几行。

```powershell
$tool = '本项目的文件夹'
$claude = (Get-Command claude.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
if (!$claude) { $claude = Get-ChildItem "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\*\claude.exe", "$env:LOCALAPPDATA\Claude-Data\*\claude-code\*\claude.exe", "$env:APPDATA\Claude\claude-code\*\claude.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName }
$codex = Get-ChildItem "$env:LOCALAPPDATA\OpenAI\Codex\bin\*\codex.exe" | Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName

& $claude plugin marketplace list
& $codex plugin marketplace list
```

检查结果里有“Claude 没有加载它”的，先照第 2 步修好设置，再检查一次，不然来源移不走。

然后看来源。下面两种是本项目装的，不管检查结果里那一行写着什么，都要卸，来源也要移走：

- `keeveeg` 指向本项目 `pinned` 文件夹的，那一边的桥接插件。Codex 的插件功能关着时，列出来是空的，改看 `~/.codex/config.toml` 里 `[marketplaces.keeveeg]` 的 `source`，下面看还有没有 `…@keeveeg` 也一样。
- Claude 里的来源 `codex-claude-channel` 指向 `~/.claude/codex-claude-channel` 的，自动开对话的扩展。指向别处的不一定是，先问用户。

其余的，两边的桥接插件、官方插件和扩展在检查结果里各有一行，照那一行写的决定：

| 那一行写着 | 怎么办 |
| --- | --- |
| “固定版” | 本项目装的，要卸 |
| “没有安装” | 跳过。安装中途停下、不想装了，也是这样卸 |
| 官方插件“被关掉了”，或者那一行提到另一份 `codex@…` | 分不出是谁装的。Claude 的来源里有 `openai-codex` 就问用户，没有就跳过 |
| 其他带“没有改动”“没有另装一份”“已经有同名的扩展”“你原来登记的来源”的 | 用户自己的，跳过它的卸载和移走来源 |
| 剩下的“异常” | 先安装一次修好，再回来看 |

**2. 卸插件。** 第一条总是先运行，后面的只运行上面决定要卸的：

```powershell
node "$tool\section\apply-companion.mjs" restore                     # 还原官方插件的四个文件
& $claude plugin uninstall codex-review@codex-claude-channel --scope user
& $claude plugin uninstall multi-agent-bridge@keeveeg --scope user --keep-data
& $codex plugin remove multi-agent-bridge@keeveeg
& $claude plugin list
& $codex plugin list --json
```

第一条不用看检查结果，写着“没有打补丁”或者没有那一行时，以前打过的也可能还在。它不动用户改过的内容：

- 显示 `stock`：还原好了，或者本来就没有打。
- 显示 `different`：四个文件里有用户改过的，都没有还原，先给他看。
- 提示“分区适配未执行”，后面写着“固定版原件内容不符”，或者找不到 `pinned` 里的文件：先运行 `check-channel.ps1 -DownloadOnly`，再运行一次。
- 提示“分区适配未执行”，后面写着别的“未改动”“没有改动”，或者找不到 `installed_plugins.json`：官方插件没有装，或者不是能打补丁的那一份，接着往下做。写着别的原因的，先解决，再运行一次。

提示文件正在使用时，请用户完全退出 Codex，再运行那一条。

官方插件可以留着单独用，问用户要不要一起卸。要的话运行 `& $claude plugin uninstall codex@openai-codex --scope user --keep-data`，再列一次插件。

用户自己加的、想留下来的插件，要是从 `~/.claude/codex-claude-channel` 或者本项目的 `pinned` 加载的，先把它们移到别的文件夹，从那里重新登记、装好，看到能用了再往下做。

然后移走来源。移走一个来源，会把从它装的插件全部卸掉，连数据也删掉，所以逐个看最后列出的插件：还有以 `@` 加这个来源名结尾的，就不移走它，包括装在某个项目里的和已经关掉的。Claude 和 Codex 分开看，Codex 只看 `installed` 里列出的。只运行确认过的那几条，要移走的来源一定要在删本项目的文件夹之前移走。

```powershell
& $claude plugin marketplace remove codex-claude-channel --scope user   # Claude 里没有 …@codex-claude-channel 了
& $claude plugin marketplace remove keeveeg --scope user                # Claude 里没有 …@keeveeg 了
& $codex plugin marketplace remove keeveeg                              # Codex 的 installed 里没有 …@keeveeg 了
& $claude plugin marketplace remove openai-codex --scope user           # Claude 里没有 …@openai-codex 了
```

**3. 重开两个应用。** 请用户把 Claude 和 Codex 都完全退出再打开，再回到这个对话。桥接插件还在运行时，它的数据文件夹删不干净，或者会被重新建出来。

**4. 删文件。** 逐项问用户，同意的才删：

- `~/.claude/CLAUDE.md` 和 `~/.codex/AGENTS.md` 里，从 `<!-- codex-claude-channel:start` 那一行到 `<!-- codex-claude-channel:end -->` 那一行，连同这两行。其余内容不动。用户改过这一节的，先给他看一眼。
- `~/.claude/codex-claude-channel` 和 `~/.local/share/codex-review`。前一个还有插件从那里加载时，不要删。后一个的 `outbox` 可能有未送达的结论和未读回执，先请用户核对。
- `~/.local/share/multi-agent-bridge`，两边互发的消息记录，删了找不回来。桥接插件还留着的（Claude 和 Codex 任何一边），不要删，它还在用。旁边有 `old-codex-claude-desktop-bridge-…` 或 `old-claude-codex-bridge-…` 的，是旧版的消息记录。
- `~/.claude/plugins/data` 里的 `multi-agent-bridge-keeveeg` 和 `codex-openai-codex`，插件自己保存的数据，后一个是 Codex 任务记录。插件还留着的，不要删它的。
- `~/.claude/plugins/cache` 里的 `codex-claude-channel`、`keeveeg` 和 `openai-codex`，Claude 留下的插件副本。从那个来源装的插件都卸掉了才删。
- `~/.local/bin/codex.exe`，如果是安装时补的。补的那个只有几 KB，真正的有几百 MB。官方插件还留着的，不要删它，否则 `/codex:` 开头的命令用不了。
- PATH 里的 `~/.local/bin` 留着没有影响。Claude 的命令行和别的程序也可能装在这个文件夹里。用户想去掉，就请他在 Windows 的“编辑帐户的环境变量”里自己删那一行，不要用命令改写整个 PATH。
- 安装时留下的备份 `*.bak-channel-日期时间`，在 `~/.claude`、`~/.claude/plugins` 和 `~/.codex` 里。用 `-Replace` 换掉过用户原来的插件时，原来的版本和来源记在这些备份里，用户想装回去就先照着装，再删。
- 本项目的文件夹，连同里面下载的 `pinned`，最后才删。两边的来源里还有指向它的，先不要删，那些插件会用不了。里面有用户自己的东西的，先问他要不要移出来：他改过的文件，另外加进 `pinned` 的插件，还有 `pinned` 里的 `before-update-…`（更新时留下的旧文件）。

侧栏的「协作复核」分区和里面的对话由用户自己决定。

## 运行测试

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tests\verify.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File tests\verify.ps1 -Install
```

第二条会再在空白的模拟用户文件夹里完整安装、修复、替换、更新和卸载一遍，约八分钟。测试不改用户的设置，不联系模型，也不花额度。
