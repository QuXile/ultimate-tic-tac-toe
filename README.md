# 终极井字棋

[在线试玩](https://quxile.github.io/ultimate-tic-tac-toe/) · [下载 Windows x64](https://github.com/QuXile/ultimate-tic-tac-toe/releases/latest/download/uttt-windows.zip) · [其他发布包与校验值](https://github.com/QuXile/ultimate-tic-tac-toe/releases/latest) · [操作指南](docs/guide.md)

棋盘分九宫，每宫有九格。你落在第几格，对手下一步就去第几宫。目标宫无处可下时可自由选宫。标准玩法中，在宫内连成三子就占领该宫，先将三个已占的宫连成一线即胜。

支持同屏双人、AI 对战、局域网联机、[五种预设与自定义规则](docs/guide.md#预设与规则)。默认你执 × 先手，点击空格并确认「开始并落子」。

![标准规则下与中级 MCTS 对局，棋盘与右侧棋谱同步显示落子评级](docs/match.png)

评级默认在终局后显示。要像图中一样在对局时查看每一手的评级，在「设置 → 评估」中将「评级显示」设为「始终」，「历史落子评级」设为「全部」。

## AI 棋手

在「设置 → 常规 → 棋手」选择双方。**MCTS** 支持所有玩法，**Minimax** 针对内置玩法估值，**神经网络** 可直接选点或引导搜索。6 个[随包模型](docs/models.md)经过多轮训练和调优，并用独立局面、已解残局和换边对战检验。

## 运行方式

- **网页**　在线试玩或解压 `uttt-web-static.zip` 部署静态站点。静态版支持对局和复盘，联机需房间服务。
- **Windows**　解压后运行 `Ultimate-Tic-Tac-Toe.exe`，可在「联机对战」中开启局域网。
- **独立服务**　解压 `uttt-server.zip`，用 Node.js 24 运行 `node server.mjs`，打开 [localhost:5173](http://localhost:5173/)。

存档保存在当前浏览器和站点，迁移前请导出 JSON。[开房或向房间读档](docs/guide.md#联机与存档)会共享整局分支与备注。

## 开发与构建

在仓库根目录使用 Node.js 24 和 pnpm 12.3.4。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm start` 启动房间服务，与开发服务器默认共用端口 5173。用 `pnpm verify` 验证，`pnpm build:web` 构建网页，`pnpm release:build` 在 Windows x64 打包并覆盖同版本产物。

[界面设计](design.md) · [训练流程](docs/training-workflow.md) · [后续计划](docs/roadmap.md)
