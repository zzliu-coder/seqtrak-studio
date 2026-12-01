# 机内选音

先用一句听得懂的话定角色。例如「轻轻铺在主旋律下面，右手一停还能听见一点尾音」。把它换成试音条件：用原和弦的音区与力度，听琴起音会不会盖住主旋律、松键之后能不能接到下一句。钢琴、电钢琴、弦乐和 Pad 都可能完成这件事。

## 去哪里找

Studio 的 OS 2 出厂表覆盖 855 个鼓音色、1,077 个 Synth 音色、100 个 DX 音色及 392 个 SAMPLER 采样。名称、类别和选音地址来自 Yamaha Data List。Studio 的出厂搜索标签从名称提取，设备回报的标签另有来源。用户导入和已安装扩展应通过 `read_content_catalog` 按 `kind` 查询；同名条目用设备实际返回的标识区分。[Yamaha 手册与 Data List](https://usa.yamaha.com/products/contents/music_production/downloads/manuals/index.html?c=music_production&k=seqtrak&l=en)

在本 Skill 目录运行以下只读查询。脚本与 Studio 共用出厂目录，在同一类候选里可以按试听片段的明暗或低频占比排序。`--distinct` 可以先略过同系列的连续编号，找到喜欢的系列后再比较编号。对单个条目，可用 `--id` 精确查询。普通音色和 SAMPLER 各用一套编号。

```sh
node scripts/find-sounds.cjs --families
node scripts/find-sounds.cjs 底鼓 Acoustic --sort 低频多 --distinct --limit 5
node scripts/find-sounds.cjs DX 钢琴 --sort 偏亮
node scripts/find-sounds.cjs 军鼓 --sort 紧凑 --distinct --limit 4
node scripts/find-sounds.cjs 采样 刮碟
node scripts/find-sounds.cjs --id sound:74
```

结果给出音色原名、类型、类别、Bank、Program、名称标签和展示片段的测量。「低频」「高频」分别取 40–150 Hz 和 2–16 kHz，相对于片段 30 Hz–16 kHz 的能量。「主体」是片段能量从累计 10% 到 90% 所用的时间。对单击鼓很有用，短而集中的军鼓比较容易给下一拍让位置。合成器展示片段可能含多个音符或和弦，音区、奏法也会改变明暗和时长。把这些排序用于同类初选，琴的释放时间要用同音高和同样长短的按键再判断。预置里含 `[Chord]` 时，用歌曲里实际要弹的单音和和弦检查叠音。要确认一个具体音色的来源或演奏手法，可搜精确英文名加 SEQTRAK，优先听 Yamaha 的演示或可核对的独奏。只找到家族介绍时，把相应描述当成试听假设。

## 挑哪几个，怎么听

| 用户说的感觉 | 可从哪几类开始 | 在歌里比较什么 |
| --- | --- | --- |
| 鼓想再沉一点 | 同类找 Acoustic、Muffled、Fat 或 Sub，留原鼓作对照 | 与贝斯一起听重拍。确认要的是鼓身更厚、敲击声更圆，还是尾巴更低更长。小音箱上也听一下落点。 |
| 琴要远，旋律要靠前 | 铺底候选比较 Piano、Keyboard、Pad；主旋律可另选带清楚起音的 Piano、DX 或 Lead | 两轨用实际音区合奏。听第一下谁先冒出来、长和弦是否盖住短旋律、句末有没有空间。 |
| 贝斯要暖，低音又要听得出音符 | 在 Bass 找原声、单振荡器和带谐波的候选 | 用实际最低音、短音和一次换音，和底鼓合起来听轮廓；留意音尾是否拖进下一拍。 |
| 鼓要松，镲别扎耳 | 选 Snare、Rim、Closed HiHat 或 Shaker，同一节奏试强弱两种力度 | 听弱拍能否辨清，主拍有没有刺耳的边，镲尾会不会掩住下一下军鼓。 |
| 弦乐慢慢起来，副歌再打开 | 试 Strings、Pad 及合成 Brass，比较慢起音与更快的候选 | 用实际和弦换位，一次短按、一次跨拍保持，区分音色本身的尾巴与效果器混响。 |
| 过门有刮碟或环境声 | 在 SAMPLER 找 Scratch、Impact、Ambient 等，用户包也按键位查 | 对齐实际切入的那一拍，听开头有没有空白、尾巴是否顶住下一句。 |

先留少数有区别的声音，例如同一段鼓比较「圆、尾巴短」和「厚、尾巴长」。设备未接时，用素材库展示片段选方向；用户自制素材有原 WAV 时直接听。没有可听片段的条目保留名称、分类和声音假设。进入实际制作后，用同一短句、音高、力度、门长比较候选，先对齐听感响度，再听它与最容易抢位置的声部一起演奏。屏幕端引导音可核对音符和节奏，机内发声与效果取真机 USB 回录。

素材浏览用预览。若比较需要实际换音色，沿用本次任务授权的轨或练习工程，保留原音色和参数以便撤回。只做研究时可全程离线。选定后用一句话说清理由，例如「底鼓原本在耳机里很深，换这颗以后，贝斯还在的时候也能听出每一脚」；标明依据是目录、展示片段还是真机同段对照。已经做过真机比较的项目，可在交付笔记中留候选地址、测试条件和适用场景，供下次查找。

**底鼓的实际例子。** 工程 7 的底鼓与 Upright 贝斯一起演奏。用 MIDI 60、力度 108 录下单击，`Acoustic Kick - Standard 3`（Bank 0 / Program 74）和 `Acoustic Kick - Rock 1`（0 / 76）的低频峰都在 73–75 Hz 附近。前者的声音主体约 21 毫秒，后者约 74 毫秒。如果「再厚一点」说的是每一脚都要更有分量，这两颗允许在相似的音高上比较鼓身长短。再把贝斯加回来听。

**钢琴的实际分轨。** 自然的三角钢琴从 Synth/Piano 的 AWM2 音色里找；DX/Piano 提供 FM 钢琴。先看两条原生 Synth 轨的占用情况。OS 2 可以把闲置鼓轨转成 Synth，使主旋律和伴奏继续独立可改。转换会清除这条轨的六个 Pattern，照用户授权使用已经核实的空轨。把原旋律各 Pattern 的长度、音符、力度、音长和微时序移过去，再同步 Song 每段的轨道引用和静音；用正常音序和 Song 两种入口确认只有一份旋律在发声。[Yamaha 的轨型说明](https://yamahasynth.com/learn/seqtrak/blakes-take-seqtrak-os-v2-0/)

本索引的测量来自本机 Studio 的 2,424 个出厂展示 WAV。更新预览库时，用已装 NumPy 的 Python 运行 `scripts/profile-previews.py <试听缓存目录> assets/preview-bands.json` 可重建。普通查询只需 Node。
