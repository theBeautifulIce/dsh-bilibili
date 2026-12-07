# dsh-bilibili · DSH 本地插件包

本目录是插件市场应选择的包；运行时还需要同一份发行版的上级目录（含 bili.mjs、转写与截图模块、vendor）。**不要仅复制本目录，不需要在 DSH profile 执行 npm/pnpm install。**

见[完整安装、工具调用示例、可选模型配置及故障排查](https://github.com/theBeautifulIce/dsh-bilibili/blob/v0.5.0/README.md)。本地解压版也可以直接阅读 [../README.md](../README.md)。

默认 CLI 路径是插件目录上一级的 bili.mjs；若宿主采用复制安装，可在配置中用 scriptPath 指向 CLI 的绝对路径。重启 DSH 并开新会话后，使用 bili_analyze 分析视频，bili_subtitle 核对原文，bili_frames 按需补图。登录须由用户本人扫码，截图默认关闭。
