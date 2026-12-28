# 音效来源与许可

音效素材全部来自 [Kenney](https://kenney.nl) 的 CC0 资源包，可自由使用、修改、分发，无需署名（本文件仅为记录来源）。

- card-deal.mp3 — https://kenney.nl/assets/casino-audio — CC0 — 原始文件：`card-shuffle.ogg`（取开头约 0.75 秒）叠 `card-slide-1.ogg`（延迟 0.6 秒混入、收尾淡出），合成约 1.2 秒的发牌声
- card-place-1.mp3 — https://kenney.nl/assets/casino-audio — CC0 — 原始文件：`card-place-1.ogg`（裁掉开头静音，取 0.065s 起约 0.21 秒的拍落段；出数字牌的变体 1）
- card-place-2.mp3 — https://kenney.nl/assets/casino-audio — CC0 — 原始文件：`card-place-2.ogg`（取开头约 0.32 秒，尾部静音裁掉；出数字牌的变体 2）
- card-place-3.mp3 — https://kenney.nl/assets/casino-audio — CC0 — 原始文件：`card-place-3.ogg`（裁掉开头 0.238 秒静音，取 0.225s 起约 0.37 秒；出数字牌的变体 3）
- card-place-4.mp3 — https://kenney.nl/assets/casino-audio — CC0 — 原始文件：`card-place-4.ogg`（整段约 0.6 秒，开头几段静音交给播放器裁；出数字牌的变体 4）
- ui-click.mp3 — https://kenney.nl/assets/interface-sounds — CC0 — 原始文件：`click_001.ogg`（整段，按钮按下音）
- ui-denied.mp3 — https://kenney.nl/assets/interface-sounds — CC0 — 原始文件：`error_005.ogg`（整段，点了不能出的牌的提示音）

## 转码做法

源格式为 OGG Vorbis（44.1kHz，多为立体声）。转成单声道 96kbps MP3：

```sh
ffmpeg -i 源.ogg -ac 1 -ar 44100 -b:a 96k 输出.mp3
```

裁剪用 `-ss`（起点）/ `-t`（时长），淡入淡出用 `afade`，多段叠合用 `amix` + `adelay`（先各自 `aformat=channel_layouts=mono` 转单声道）。转完后用 `ffmpeg -i 文件` 核对时长、`volumedetect` 核对峰值不削波。
