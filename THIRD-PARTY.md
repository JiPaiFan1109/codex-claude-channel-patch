# 用到的第三方项目

本项目自己的代码按 [MIT](LICENSE) 授权。下面两个插件不在仓库里，安装脚本从它们的原仓库下载固定的提交，放进 `pinned` 文件夹。提交号或者任何一个文件对不上，就不用。

- 桥接插件：Claude 直接从 `pinned` 运行它，Codex 从 `pinned` 复制一份到自己的缓存。
- 官方插件：Claude 自己按 v1.0.6 这个标签再下载一份。安装脚本会先确认标签仍然指向下面的提交，不是就不装。装好后再核对全部文件，对不上就不打补丁，并提示你。

两个都不会自动更新。

| 插件 | 作者 | 固定版本 | 许可证 | 用来做什么 |
| --- | --- | --- | --- | --- |
| [multi-agent-bridge](https://github.com/KeeVeeG/multi-agent-bridge) | KeeVeeG | v2.1.1，`555cd1e9d34d179094a047224bbf3b9eaea5a671` | MIT | 让 Claude 对话和 Codex 聊天互相发消息 |
| [codex-plugin-cc](https://github.com/openai/codex-plugin-cc) | OpenAI | v1.0.6，`db52e28f4d9ded852ab3942cea316258ae4ef346` | Apache-2.0 | 在 Claude 里用 `/codex:` 命令把任务交给 Codex |

`section/apply-companion.mjs` 会改动装在你电脑上的 codex-plugin-cc。为了找到要改的位置，它引用了原文件里的少量代码，这些片段的版权归 OpenAI，按 Apache-2.0 使用，许可证和声明见 [licenses](licenses)。改了什么写在 [RESTORE.md](RESTORE.md) 的“各部分做什么”一节，随时可以还原。

本项目是个人作品，与 OpenAI、Anthropic 和 KeeVeeG 都没有关系，也没有得到它们的认可。Codex、Claude 是各自公司的商标。
