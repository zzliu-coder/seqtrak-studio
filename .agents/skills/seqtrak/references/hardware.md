# 面板与连接

## 先确认连接

- **USB**。用可传数据的 USB-C 线连 Mac。Studio 的输入和输出都选 SEQTRAK USB。真机身份与工程号读回后可以走 MIDI 操作。若要回录声音，Mac 录音输入另外选 SEQTRAK USB 音频。换线前先结束读写，拔下后至少等 6 秒再插。
- **蓝牙 MIDI**。已有设备端口时先让 Studio 使用已连接的端口。要进入配对，用户按住机身左上 `ALL`，短按 `SWING` 后松开。电平灯白色亮约 2 秒，接下来有 30 秒可在 Mac 的蓝牙 MIDI 选择器连接 `SEQTRAK_…`。青蓝亮约 2 秒表示蓝牙已经连接。以 Studio 实际读到设备与工程为准。
- **Wi-Fi 文件传输**。先连蓝牙 MIDI，通过 Studio 设备连接里的 Wi-Fi 设置让真机加入 2.4 GHz 网络。传文件时用两端的 SEQTRAK 蓝牙 MIDI 端口唤起 Wi-Fi，最终以 Wi-Fi 读到设备数据为准。蓝牙 MIDI 在线只证明 MIDI 路径可用。

[Yamaha 面板说明](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_002.html) · [Yamaha 连接说明](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_015.html)

## 什么时候需要用户按键

- **能从 Studio 或 MCP 做的动作**，例如切工程、停播、写 Pattern、换音色、导入已有 WAV，直接走现成工具。连接正确时，用户通常可以全程不用按键。
- **第一次蓝牙配对、设备断电或 USB 未连接**，先用当前系统设备状态定位缺的那一步，再请用户开机、接线或按配对组合键。内容管理模式断线时，Yamaha 手册说明可以按 `ALL` 退出。先确认传输已停且确实卡在该模式。
- **要录一段新的声音**，电脑先读工程、采样源和目标键位，可用 MCP 设置采样源、预备拍和自动标准化。用户按 `SAMPLER` 轨旋钮，再按要录到的合成器琴键 1–7，目标键会红闪。短按机身上沿 `KEY` 旁的 `REC SAMPLE` 开始，再短按一次结束，采样最长 16 秒。按指定琴键试听，或由电脑触发并回录。按键前说明它会把声音分配给当前工程的指定键位。
- **要从面板切工程**，停播后让用户按住右侧 `PROJECT↑`，短按工程对应的鼓键 1–8 后松开。需要删除整个槽时，Yamaha 的组合键是同时按住 `PROJECT↑` 和 `DELETE` 再按对应鼓键，动作会删除该槽内容并留下默认的一颗 KICK。只在用户指定要删除整个工程后提出此操作。

向用户一次给齐准备条件、具体键位、短按或长按、灯或屏幕的成功提示、做完后该停在哪里。涉及录音如果要等电脑送声，先准备好监听再请用户按。用户说按得不准时，先读回观察到的变化，再确定是否真的需要重做。

[Yamaha 采样说明](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_008.html) · [Yamaha 工程操作](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_004.html) · [Yamaha 内容管理模式](https://manual.yamaha.com/mi/de/seqtrak/en/SEQTRAK_user_guide_En_D0_014.html)
