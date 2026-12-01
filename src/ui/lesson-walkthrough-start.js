/* The first five lessons. Step numbers are printed as the player counts them. */
(function () {
  'use strict';
  const UI = window.UI;
  UI.lessonWalkthrough = Object.assign(UI.lessonWalkthrough || {}, {
    // Yamaha OS 2.0 guide §§2, 3.2, 4.1, 4.5, 5.1, 6.1.
    0: [
      {
        action: '先听一下底鼓。手边有真机，就让它停着，短按上排从左数第 2 颗灰色旋钮 KICK。只用网页，就点「听一下底鼓」。跟着做时，先在空白练习工程里动手。',
        expect: '你听到一声低低的「咚」。KICK 是底鼓，在整首歌里负责把拍子撑住。点了一下旋钮以后，左边两排方键就用来摆底鼓了。',
        controls: ['k0'], listens: ['single'], exercise: '选练习工程'
      },
      {
        action: '给底鼓找两个位置。短按上排最左一颗，再短按下排最左一颗。上排从左往右数 1 到 8，下排接着数 9 到 16，所以按的是第 1、9 格。用网页做，可以在「编曲 → 音序」点 KICK 那行的第 1、9 格。',
        expect: '头两下鼓点已经放好了。在真机看两排最左的方键，在网页看 KICK 那行的第 1、9 格。按到多余的格子，就再按同一颗把它关掉。',
        controls: ['pad0', 'pad8'], numbers: ['第 1 格', '第 9 格'], listens: ['two'], editor: true,
        preview: { track: 0, steps: [1, 9], pattern: 0, lamp: 'drum' }
      },
      {
        action: '短按机身左侧靠前的 PLAY，或点网页的「听两下底鼓」。跟着数「一、二、三、四」。每拍占四格，从第 1、5、9、13 格起头。用真机听好两圈后，再短按 PLAY 停下。例子用的是 108 BPM，想跟试听一样快，可以点「调 BPM」。',
        expect: '数到「一」和「三」各响一下，另外两拍留空。灯走完 16 格以后回到开头，数完的这四拍就叫一小节。',
        controls: ['PLAY', 'pad0', 'pad4', 'pad8', 'pad12'], numbers: ['', '一', '二', '三', '四'], exercise: '调 BPM',
        listens: ['two'], preview: { track: 0, steps: [1, 9], pattern: 0, lamp: 'drum' }
      },
      {
        action: '在原来的两下之间添点变化。停播后，短按上排从左数第 7 颗，再按下排从左数第 3 颗。用网页做，就在 KICK 那行点第 7、11 格。按完用 PLAY 放一遍，或者交替点下面两种试听。',
        expect: '现在 KICK 在第 1、7、9、11 格响。原来「一、三」上的两下还在。添上的一声把你带向第三拍，另一声在第三拍之后接上。',
        controls: ['pad6', 'pad10'], numbers: ['第 7 格', '第 11 格'], listens: ['two', 'four'], editor: true,
        preview: { track: 0, steps: [1, 7, 9, 11], pattern: 0, lamp: 'drum' }
      }
    ],
    17: [
      {
        action: '先听两个版本。然后看「编曲 → 音序」里 KICK 那行旁边的字母。A 放刚才那段底鼓，B 留给新版本。如果真机上还没切回 A，按住 KICK，快速短按上排最左的方键两下，再松开 KICK。',
        expect: '两下短按会让 KICK 立即用 A 里的内容，其他轨照旧。在这台机器上，每条轨都能记住几种可以反复播放的短句。机器把每种叫 Pattern，用 A、B、C 等字母来找。字母给位置做记号。',
        controls: ['k0','pad0'], numbers: ['按住','短按两下'], listens: ['original','extra'],
        preview: { track: 0, steps: [1, 7, 9, 11], pattern: 0, lamp: 'drum' }
      },
      {
        action: '把原版复制一份。停播后按住 KICK，再按住上排最左的方键至少两秒。看到灯条闪白再松手。接着同时按住 KICK 和左侧 PAGE，短按上排第 2 颗方键，最后松开。已连接真机时，在网页打开 KICK 行的 A 菜单，选「复制到…」，也能复制到 KICK 的 B。',
        expect: '灯条闪白说明复制好了。第 2 颗方键闪一下，说明 A 的底鼓已经粘到了 B。原来 A 的四下还留着，可以随时回去听。',
        controls: ['k0','pad0','PAGE','pad1'], numbers: ['按住','2 秒','粘贴时按住','短按'],
        listens: ['original']
      },
      {
        action: '只改 B。按住 KICK，快速短按上排第 2 颗方键两下，松开后再短按下排从左数第 7 颗方键。网页里可以在 KICK 那行选 B，再点第 15 格。对照下面两段试听，找结尾多出来的那一下。',
        expect: 'KICK 的 B 比 A 多了第 15 格。换回 A 时，这一格就没有了。其他轨也各有自己的 A、B，刚才只动了 KICK。下一课会把这个做法用到整段音乐上。',
        controls: ['k0','pad1','pad14'], numbers: ['按住','短按两下','松手后点 15'], listens: ['original','extra'],
        editor: true, preview: { track: 0, steps: [1, 7, 9, 11, 15], pattern: 1, lamp: 'drum' }
      }
    ],
    1: [
      {
        action: '让军鼓在第二拍和第四拍响。按上排第 3 颗旋钮 SNARE，把方键切到军鼓轨。接着短按上、下两排各自的第 5 颗，也就是第 5、13 格。',
        expect: 'SNARE 是军鼓，声音比底鼓脆。看网页，军鼓在第二拍和第四拍。原来的四下底鼓还在 KICK 那行。',
        controls: ['k1', 'pad4', 'pad12'], numbers: ['', '5', '13'], preview: { track: 1, steps: [5, 13], pattern: 0, lamp: 'drum' }
      },
      {
        action: '给第四拍叠一下拍手。按 SNARE 右边的 CLAP，把方键切到拍手轨。再短按下排第 5 颗，也就是第 13 格。',
        expect: '网页上，SNARE 和 CLAP 的第 13 格都亮。真机已经切到拍手轨，所以它只显示其中一条。',
        controls: ['k2', 'pad12'], numbers: ['', '13'], preview: { track: 2, steps: [13], pattern: 0, lamp: 'drum' }
      },
      {
        action: '放两圈，跟着数四拍。先听到「二」是什么声，再听「四」比它多了什么。听清后按 PLAY 停下。',
        expect: '数到「二」时是军鼓。数到「四」，同样的军鼓上面多了一下拍手，这一拍会更突出。',
        controls: ['PLAY']
      }
    ],
    // The even eighth step lets the player compare straight and swung playback.
    2: [
      {
        action: '把闭镲铺到前半小节。按左下角的 HAT 1 选中闭镲轨，再短按上排第 1、3、5、7、8 颗方键。亮着的格就留着。',
        expect: '闭镲就是短短的「嗒」。上排五格亮好后，先听其中第 7、8 格挨在一起的那两下。',
        controls: ['k3', 'pad0', 'pad2', 'pad4', 'pad6', 'pad7'],
        preview: { track: 3, steps: [1, 3, 5, 7, 8], pattern: 0, lamp: 'drum' }
      },
      {
        action: 'HAT 1 还选着。到下排点第 1、3、5、7 颗，编号就是 9、11、13、15。',
        expect: '两排看起来大多隔一格亮一下。我们在第 8 格另添了一下，等调 Swing 时，就拿这附近的三下作比较。',
        controls: ['pad8', 'pad10', 'pad12', 'pad14'], numbers: ['9', '11', '13', '15'],
        preview: { track: 3, steps: [1, 3, 5, 7, 8, 9, 11, 13, 15], pattern: 0, lamp: 'drum' }
      },
      {
        action: '接着添两下拖得更长的开镲。按 HAT 1 右边的 HAT 2，再短按上、下排各自的第 7 颗方键，对应第 7、15 格。',
        expect: '这条是开镲，声音拖得比闭镲久一点。真机只亮这两格。网页还能同时看上一条闭镲放在哪里。',
        controls: ['k4', 'pad6', 'pad14'], numbers: ['', '7', '15'], preview: { track: 4, steps: [7, 15], pattern: 0, lamp: 'drum' }
      },
      {
        action: '先把摇摆归零，听间隔都一样的直拍。在网页顶部把 Swing 填 0。真机上按住左侧 DELETE，短按右侧 SWING，再松手，就会把 Swing 复位到 0。然后按 PLAY 听两圈。只用网页就点「听直拍」。',
        expect: 'Swing 为 0 时，第 7、8、9 格之间的距离是一样的。记住这三下紧挨着响的感觉。',
        controls: ['DELETE', 'SWING', 'PLAY'], numbers: ['按住', '短按', '播放'], viewport: 'full'
      },
      {
        action: '把 Swing 调到 16，让偶数格稍晚一点。在真机上按住 SWING，就能用左上角的 ALL 调摇摆量。边转边看网页，显示 16 后松手，保持原来的 BPM 听两圈。网页上点「试听本课」也能直接听这一版。',
        expect: '现在第 8 格稍晚，后两下挨近了。鼓格还是原来的位置。来回比较时，你可以只盯住第 8 格。',
        controls: ['SWING', 'ALL'], numbers: ['按住', '轻转'], viewport: 'full'
      }
    ],
    3: [
      {
        action: '按 HAT 2 右边的 PERC 1。PERC 就是打击乐，这里要的是一声短敲击。先在网页看一下轨道类型。显示 Drum，就可以接着摆鼓点。显示 DrumKit 或 Synth 时，拿另一个普通鼓轨的练习工程来做，或者先听本课。',
        expect: '停着的时候按一下 PERC 1，就能听见它自己的声音。它在下排，从左数第 3 颗灰色旋钮。',
        controls: ['k5']
      },
      {
        action: '在 PERC 1 里摆三下。第一下点上排第 4 颗，另外两下点下排第 2、8 颗。',
        expect: '网页里是第 4、10、16 格。第 16 格就是这一圈结束前的最后一格。',
        controls: ['pad3', 'pad9', 'pad15'], numbers: ['4', '10', '16'], preview: { track: 5, steps: [4, 10, 16], pattern: 0, lamp: 'drum' }
      },
      {
        action: '给 PERC 2 留一句回答。按 PERC 1 右边的 PERC 2，把方键切到这条打击乐轨。确认它也是普通 Drum，再短按下排第 4 颗，也就是第 12 格。',
        expect: 'PERC 2 在第 12 格响，正好夹在 PERC 1 最后两下中间。两条轨在不同时间响，听起来像接话。',
        controls: ['k6', 'pad11'], numbers: ['', '12'], preview: { track: 6, steps: [12], pattern: 0, lamp: 'drum' }
      },
      {
        action: '如果想像敲鼓一样随手敲，可以切到「实时输入」，让右边的琴键分别敲响七条鼓轨。先停播，按住 PERC 1 旋钮，再短按右侧下排第 3 颗琴键，也就是琴键 6，最后松手。分别试一下 6 和它右边的 7。',
        expect: '在鼓轨的实时输入模式里，琴键 6 敲的是 PERC 1，7 敲的是 PERC 2。圆点录音键没闪红时，你只是在试声。',
        controls: ['k5', 'key5', 'key6'], numbers: ['按住', '6', '7']
      },
      {
        action: '要把你敲的那一下记进音序，先按 PLAY，再短按右边的圆点录音键。看到它闪红，就敲一下琴键 6。机器会记下你敲的时刻，开启量化时会就近对到格子上。再按圆点停录，按 PLAY 停播。想保留刚才摆好的例子，可以跳过。',
        expect: '停下来后，在 PERC 1 那行找刚录下的鼓点。点「试听本课」仍会听到课程里预先摆好的版本。',
        controls: ['PLAY', 'REC', 'key5'], numbers: ['播放', '录音', '敲一下']
      },
      {
        action: '刚才开过实时输入，就再按住 PERC 1、短按琴键 6 后松手。这个组合负责开关实时输入，做第二次就会让琴键退出敲鼓的用法。没打开过可以直接下一课。',
        expect: '面板回到平常的用法。下一章要弹旋律时，会先选一条合成器轨，再按右边的琴键。',
        controls: ['k5', 'key5'], numbers: ['按住', '短按']
      }
    ],
    // Yamaha OS 2.0 guide §§6.3–6.6. Keep the target down while applying its detail.
    4: [
      {
        action: '让 HAT 1 的第 7 格晚一点响。选 HAT 1，按住亮着的第 7 颗方键不放，再轻轻向右转 HAT 1。手按着第 7 格时，转旋钮就在调这一格的早晚。用网页也可以按住 Shift 点音序里的第 7 格，在「格子」把「微时序」调到 +15 tick。',
        expect: '一格分成 120 小份，每份叫一个 tick。+15 就是稍微晚八分之一格。看起来仍是第 7 格，声音比原来晚一点。',
        controls: ['pad6', 'k3'], numbers: ['按住 7', '轻转'], preview: { track: 3, steps: [7], pattern: 0, lamp: 'drum' }
      },
      {
        action: '让 PERC 1 在最后一格连敲两下。按住下排最右那颗亮着的方键，也就是第 16 格，等至少两秒。对面一排亮的五颗键现在是「一格里怎么敲」的选项。保持按住第 16 格，再短按上排第 2 颗选两下，最后松手。',
        expect: '网页第 16 格显示 ×2。这里的一格里会响两下，网页把这个设置叫「子步」。',
        controls: ['k5', 'pad15', 'pad1'], numbers: ['', '按住 2 秒', '选双击'], preview: { track: 5, steps: [16], pattern: 0, lamp: 'drum' }
      },
      {
        action: '让 PERC 2 的第 12 格偶尔跳过。按住这颗亮着的方键，再短按左侧 MUTE，每按一下就把这一格响的机会降一档。从最高档按两下，就是 6 / 8。调完松手。如果这格调过，可以在网页「格子」里直接把「触发概率」设成 6 / 8。',
        expect: '6 / 8 就是这声大多数时候会响。听四圈，平均大概会响三圈，哪圈会空着由机器决定。',
        controls: ['k6', 'pad11', 'MUTE'], numbers: ['', '按住 12', '短按两次'], preview: { track: 6, steps: [12], pattern: 0, lamp: 'drum' }
      },
      {
        action: '放几圈，先找最后两声连敲，再留意 PERC 2 是哪圈没响。如果想听出闭镲晚了多少，可以回到第一项，先改回 0 听一遍，再调到 +15。',
        expect: '三次改动都发生在原来的鼓点上。能听出其中一种，就可以拿它去做下一段的小变化。',
        controls: ['PLAY']
      }
    ]
  });
})();
