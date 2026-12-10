# 听说 · 儿童英语听说工具

一个场景四个词，每个词四步：**认 → 指 → 跟读 → 看图说**。

## 跑起来

```bash
cd wordbank/app
python -m http.server 8788 --bind 0.0.0.0
```

手机连同一个 WiFi，访问 `http://<电脑内网IP>:8788/`。

**但局域网 http 下用不了麦克风**（浏览器只允许 https 或 localhost 录音）。第 3、4 步会自动降级成"跟着说"，录音按钮消失。要在 iPad 上真用录音，必须发布到 https。

## 数据从哪来

`data.js` 由 `../build_app_data.py` 生成，不要手改。改了词库就重跑：

```bash
cd wordbank
python build_wordbank.py          # 核心 72 词
python build_verbs_adjectives.py  # 动词形容词 36 词
python build_audio.py --voice en-US-JennyNeural
python build_app_data.py          # 生成 data.js 并同步图片音频到 app/assets
python build_preview.py           # 素材总览（开发用，不是给孩子看的）
```

只有 `status=ready` 的词会进课程，缺图的自动跳过。

## 句型

统一在 `../sentences.py`。踩过的坑都写在里面：

- 元音开头用 an：`It's an apple.` 不是 `It's a apple.`
- 家人称谓用 `This is my mother.`
- 颜色说 `It's red.`，不说 `It's a red.`；orange 在词库里是颜色不是橘子
- 情绪说 `I'm happy.`，不是 `It's happy.`
- 模板里的 `__` 必须填实，否则录出来是残句

改完句子，删掉对应音频再跑 `build_audio.py` 就会重录（它按文件存在与否跳过）。

## 存档

`localStorage` 的 `tingshuo.save.v1`：

```js
{ voice: 'A', per: 4, heard: { cat: true }, said: { cat: true }, done: { animals: true } }
```

**听懂和说出分开记**。听完第 2 步算听懂，走完第 4 步才算说出。首页那两个数字的差就是这个产品要解决的问题。

## 改了代码看不到效果

`sw.js` 会缓存壳文件。改完把 `index.html` 里的 `?v=N` 加一，同时把 `sw.js` 的 `V` 换掉。

## 还缺什么

- 贴纸 / 奖励（识字工具那套没搬过来）
- 间隔复习（现在只有随机复习，没有 1/3/7/15/30 天排期）
- 发音评测（现在只录音回放，不打分——方案里定的先不做）
- 拼写、字母（这个产品不做）
- 家长统计页（现在只有设置里一行数字）
