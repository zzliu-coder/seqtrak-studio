/* Yamaha OS 2.0 user guide §§4.6, 5.1–5.8, 10.1–10.2, 11, 12 and 13. */
(function () {
  'use strict';
  window.UI.lessonWalkthrough = Object.assign(window.UI.lessonWalkthrough || {}, {
    12: [
      {
        action: '刚才只给底鼓做了第二版。现在把整个小节也做个第二版，其他声部会保留它们各自的 A。先停播，到「编曲 → 音序」点「Pattern · 全部轨」里的 B，看看各轨的 B 能不能用来练。看过后切回 A，下一步要从 A 复制。',
        expect: 'A 是你现在熟悉的那一段。B 是给它做的另一版。分开放的好处是，改了 B，随时还能切回原来的 A。',
        controls: ['PLAY','PROJ','ALL'], viewport: 'full'
      },
      {
        action: '先把各轨的 A 收到剪贴板。停播时按住左上的 ALL，连按两下上排最左的方键，切到 A 后松手。再按住 ALL，把同一颗方键按住至少两秒。方键短按两下是切换，长按才是复制。等右侧灯条闪白，再都松开。',
        expect: '灯条闪白表示复制成功。现在只是存好了要贴的内容，下一步再把这些音序贴到 B。',
        controls: ['ALL','pad0']
      },
      {
        action: '把刚复制的音序贴进 B。先同时按住 ALL 和左侧 PAGE，再短按上排第 2 颗方键，最后都松开。ALL 指全部轨，PAGE 让这次按键执行粘贴，第 2 颗指定贴到 B。贴好后，再按住 ALL 连按两下第 2 颗方键，才把各轨切到 B。',
        expect: '上排第 2 颗方键闪一下表示粘贴完成。KICK B 也会重新用 A 的鼓点，想留住练习里那一下，可以切过去后再补。切到 B 后，网页各轨都显示 B，能看到从 A 复制来的鼓点和音符。',
        controls: ['ALL','PAGE','pad1'], viewport: 'full'
      },
      {
        action: '把每条要用的 B 延长到两小节，留出后半段做变化。短按一条轨的旋钮选它，再短按机身背边的 BAR LENGTH，切换这条轨当前 Pattern 的长度。网页显示 32 格后，就可以换下一条。也可以直接在网页点该轨旁的长度数字。',
        expect: '32 格就够放两小节。后一小节原来是空的，真机会把前一小节重复一遍。接下来就在这份 B 上做改动。',
        controls: ['BAR','k0','k5','k7','k8','k9'], viewport: 'full'
      },
      {
        action: '这两下填花要落在第 30、31 格，所以先按下排左数第 3 颗旋钮 PERC 1，停播时听听它的敲击声。再短按左侧 PAGE 翻到第 2 页。方键现在显示第 17 到 32 格。点下排第 6、7 颗，已经亮的就留着。',
        expect: '翻页后，同样的方键显示后 16 格。刚点的两颗在网页上是第 30、31 格，第二小节收尾时会多两下。如果想先用手头的鼓和旋律把整段排出来，这两下可以先留空。',
        controls: ['k5','PAGE','pad13','pad14'], preview: { track:5, steps:[30,31], pattern:1, lamp:'drum', page:1 }
      },
      {
        action: '打开 SYNTH 1 的 B，再打开「钢琴卷帘」。确认是 B 后，把复制来的低音删掉。第 1、9、17、25 格分别放 F1、C2、G1、D2。四条横线各拖到约 6、5、6、5 格长。',
        expect: '试着只听两小节的开头。第一小节从 F1 起，第二小节从 G1 起。鼓还是刚才熟悉的样子，低音已经把曲子带去了别处。',
        controls: ['k7','pad0','pad8'], preview: { track:7, steps:[1,9,17,25], pattern:1, lamp:'note' }
      },
      {
        action: '给 SYNTH 2 的 B 换两组和弦。第 1 格叠 A2、C3、F3，第 17 格叠 B2、D3、G3，各约 13 格。DX 保留每小节开头的 C4、E4、G4，只把第 15 格改成 F4，把第 31 格改成 D4。',
        expect: '如果还能跟着哼前三个音，就说明听得出它是从 A 变来的。想先听到改完的样子，可以跳过这里的手动编辑，直接把本课例子加到空白的 B。',
        controls: ['k8','k9','PAGE'], preview: { track:8, steps:[1,17], pattern:1, lamp:'note' }
      }
    ],
    13: [
      {
        action: '让所有轨切到 C，另做一小节。真机停播后按住 ALL，连续短按上排第 3 颗方键两下，再松开。第 3 颗对应 C，连按两下是立即切换。在网页「编曲 → 音序」点「Pattern · 全部轨」的 C，效果一样。练习用 16 格。',
        expect: 'A、B 还在各自的位置。C 可以从头另做，这里故意少放一点声音。',
        controls: ['PLAY','ALL','pad2'], viewport: 'full'
      },
      {
        action: '先按 KICK，在第 1、9 格放底鼓。再按 HAT 1，在第 3、11 格放闭镲。每换一轨，先看一眼旋钮上的名字。',
        expect: '两条轨各响两下。把军鼓、拍手、开镲和两条 PERC 都留空，放一遍就知道声音少了多少。',
        controls: ['k0','pad0','pad8','k3','pad2','pad10'], preview: { track:0, steps:[1,9], pattern:2, lamp:'drum' }
      },
      {
        action: '在卷帘里添几个音。SYNTH 1 的第 1 格放 A1，留 7 格。SYNTH 2 的第 1 格叠 A2、C3、E3，各留 12 格。DX 第 1 格放 E4，响 2 格。第 5 格放 A3，拖到 8 格。',
        expect: '这次 DX 先弹一个短音，接着落到 A3，停得稍久一点。记住这两个音，编排时会拿它们和 SYNTH 2 一起做尾声。',
        controls: ['k7','k8','k9','pad0','pad6'], preview: { track:7, steps:[1], pattern:2, lamp:'note' }
      },
      {
        action: '想给留白的段落加一声自己的拍桌声，可以回来做这一步。手上还没录过采样时，先把这格留空。让琴键 7 的采样在第 14 格接一下。按住 PAGE，短按 SAMPLER 再松手，打开逐格输入。点右侧最右下的琴键 7 选采样，再点方键下排第 6 颗，决定它在第 14 格响。已经亮的留着。最后用 PAGE 加 SAMPLER 退出。',
        expect: '第 14 格有一声采样。要直接听完整的例子，也能把本课加进空白的 C。',
        controls: ['PAGE','k10','key6','pad13'], preview: { track:10, steps:[14], pattern:2, lamp:'note' }
      },
      {
        action: '想听听去掉闭镲会怎样，先按 PLAY 听一圈。按住左侧 MUTE，再短按 HAT 1 旋钮后松手。MUTE 指静音，HAT 1 指要静音的那条轨。在音序里点 HAT 1 行的 M，也能做到。再做一次就把闭镲打开。',
        expect: '静音时，HAT 1 旁边亮绿灯，网页那一轨会淡下来。再按一次恢复，闭镲还是从第 3、11 格响。',
        controls: ['PLAY','MUTE','k3'], preview: { track:3, steps:[3,11], pattern:2, lamp:'drum' }
      },
      {
        action: '想只听 SYNTH 1 的低音，就按住左侧 SOLO，短按 SYNTH 1 旋钮再松手。SOLO 让这一轨独奏，其他轨先安静下来，相当于点音序中 SYNTH 1 行的 S。练完用同一按法取消，再按 PLAY 停下。',
        expect: '独奏时只有 A1 响，SYNTH 1 的指示灯亮青蓝。关掉独奏后，各条轨一起回来。',
        controls: ['SOLO','k7','PLAY'], viewport: 'full'
      }
    ],
    14: [
      {
        action: '先切回 A，按 PLAY 听听每种声音有多响。接下来要打开混音模式，才能用各轨的旋钮调混音。按住左上角 ALL，短按左侧最上面的 VOL＋，再松开 ALL。',
        expect: '橙色区的 MIXER 亮了。现在可以单独调一轨有多响、从左边还是右边出来，也能给它添一点回声。',
        controls: ['ALL','VOLp','PLAY'], viewport: 'full'
      },
      {
        action: '先把闭镲和和弦调轻一点。短按第 2 颗橙色音色旋钮选 VOLUME，也就是各轨的音量。选好后，灰色旋钮调的是各自那一轨的音量。先把 HAT 1 左转一点，听一圈，再把 SYNTH 2 左转一点。',
        expect: '闭镲和和弦轻下来后，DX 这句会好找一些。用网页可以从 HAT 1 的 84 和 SYNTH 2 的 82 开始试。',
        controls: ['sd1','k3','k8']
      },
      {
        action: '让 PERC 2 稍微偏右。短按第 1 颗橙色旋钮选 PAN。现在转灰色旋钮是在改那条轨的左右位置，练过打击乐的话，把 PERC 2 往右轻转一点。只跟到主课时，可以改转 CLAP，听第四拍的拍手偏向一边。用耳机容易听出变化。',
        expect: 'PAN 就是这个声音从左边还是右边出来。网页把声像调到 88，可以听到声音偏右。底下的低音留在中间，两边听起来仍有个重心。',
        controls: ['sd0','k2','k6']
      },
      {
        action: '给 DX 添一点回声。短按第 4 颗橙色旋钮选 DELAY SEND，再轻轻右转 DX 的灰色旋钮，让这一轨多送一点声音去做延迟。听起来太响，就转回一点。',
        expect: 'SEND 是这条轨要送多少声音去做效果。第 4 颗管延迟，第 3 颗管混响。这一步只转 DX。转 ALL 会改工程的效果返回量。',
        controls: ['sd3','k9']
      },
      {
        action: '听够了，用同一组合退出混音模式。按住 ALL，短按 VOL＋，再松开。退出后，灰色旋钮恢复平常选轨和切 Pattern 的用法。按 PLAY 停播，或到网页比较「听调之前的版本」和「试听本课」。',
        expect: 'MIXER 的字熄了。比较时，音符没换过，听到的差别来自各轨音量、左右位置和回声。',
        controls: ['ALL','VOLp','PLAY'], viewport: 'full'
      }
    ],
    15: [
      {
        action: '停下来，先在「编曲 → 音序」看一眼 A、B、C。A 是刚开始写的节奏和旋律，B 有句尾的变化，C 留了更多空当。打开「编排」，决定三种短句什么时候出现。有些轨在某个字母下可以是空的。',
        expect: '编排表的一行就是一段 Scene。它决定哪些轨响、各播哪个 Pattern、这一段有多长。把几行从头播到底，就得到一首 Song。',
        controls: ['PLAY','PROJ'], viewport: 'full'
      },
      {
        action: '先让真机进入 Song 模式，这样方键才能用来选段落。按住左上角 ALL，不放手，短按右侧最靠前的 PROJECT↑，再松开 ALL。等橙区的 SONG 亮起，短按上排第 1 颗方键，选中编排的第一段。若第一格还没亮，按一下会先加出第一段。',
        expect: 'Song 模式里，方键从音序格变成段落位置。第 1 颗对应编排表第一行，选中的段落亮紫。',
        controls: ['ALL','PROJ','pad0'], viewport: 'full', marks: [{ key:'pad0', lamp:'scene-current' }]
      },
      {
        action: '把编排加到六段。依次短按上排第 2 到第 6 颗未亮的方键。每按一个空位，就会把当前选中的段落复制过去。然后逐段短按方键来选段，转左上的 ALL，给这一段的所有轨选 Pattern。六段依次是 A、A、B、C、A、C。',
        expect: '从头数是引子、主段、变化、留白、回归、尾声。两次 C 都用同一份音序。打开不同的轨，听到的就是两种编法。',
        controls: ['ALL','pad0','pad1','pad2','pad3','pad4','pad5'], viewport: 'full', marks: [
          { key:'pad0', lamp:'scene' }, { key:'pad1', lamp:'scene' }, { key:'pad2', lamp:'scene' },
          { key:'pad3', lamp:'scene' }, { key:'pad4', lamp:'scene' }, { key:'pad5', lamp:'scene-current' }
        ]
      },
      {
        action: '给选中的段落定播放时长。先短按对应的方键选段，再按住左侧 PAGE，接着把 ALL 向下压住，边压边转。这样每转一档就改一小节。第 1、2、3、5 段各设 2 小节，第 4、6 段各设 1 小节。网页上对应的是编排表右边的「长度」。',
        expect: '网页上的格数依次是 32、32、32、16、32、16。加起来一共十小节。要是某段太早切掉，先回来看看它的长度。',
        controls: ['PAGE','ALL','pad0','pad1','pad2','pad3','pad4','pad5'], viewport: 'full'
      },
      {
        action: '给每段决定哪些轨出声。引子只留 KICK、SNARE、HAT 1、SYNTH 1。留白只留 KICK、HAT 1、SYNTH 1、SAMPLER。尾声只留 SYNTH 2、DX。其他三段全开。真机先选中段落，按住 MUTE 再短按要静音的轨道旋钮。网页里给那一轨选「—」也是静音这一段里的该轨。',
        expect: '把鼓和低音先摆出来，等主段再让和弦、旋律一起进来。尾声只开 SYNTH 2 和 DX，最后一个 A 会听得特别清楚。',
        controls: ['MUTE','k0','k1','k3','k7','k8','k9','k10','pad0','pad3','pad5'], viewport: 'full'
      },
      {
        action: '想直接排好这六段，就点「生成编排草稿」。核对每行的长度和哪些轨会响，确认是练习工程，再在编排页点「写入机器」，把草稿交给真机。写好后选第 1 段，再点「顺播」。真机对应的按法是短按第 1 颗方键选起点，再按 PLAY 从这段开始播。',
        expect: '生成草稿用的是练习工程里已有的 A、B、C。关掉整曲循环时，六段播完就会停下来。',
        controls: ['pad0','PLAY'], viewport: 'full'
      },
      {
        action: '练习播放中换段。第 1 段正在播时，短按第 3 颗方键一次，是预约第 3 段，让当前这段先播完。要单独反复听某段，就连按那段的方键两下，开启单段循环。再短按一次就解除循环，接着往下播。',
        expect: '预约换段时，当前这段会先播完。某段循环时，它的灯在紫色和青蓝之间交替，方便你一眼认出来。',
        controls: ['pad0','pad2','PLAY'], viewport: 'full'
      }
    ],
    16: [
      {
        action: '先设好整曲高通。把橙色区的开关拨到左边 MASTER，让滑条作用在整首上。短按 FX LEVEL 下方的六点键看效果页。灯条第 2 颗亮，就趁它还亮再按一次，切回第 1 页。',
        expect: '效果的第 1 页，中间的 HIGH PASS 能暂时把整首低频减掉一些。可以先轻轻滑一下，听清楚它在松手时怎么恢复。',
        controls: ['MS','FXPG','sl1'], preview: { fxScope: 'master' }
      },
      {
        action: '在编排里选第 4 段「留白」再点「顺播」。真机上短按第 4 颗方键后按 PLAY 也是从这里开始。数到第四拍时，手指在中间的 HIGH PASS 上往上轻滑，先别松手，这样低音会暂时变薄。',
        expect: '第 4 颗段落键亮紫时，底下的低音会薄一点。动作小一些，主段接回来时也能听出区别。',
        controls: ['pad3','PLAY','sl1'], fxScope: 'master', viewport: 'full', marks: [{ key:'pad3', lamp:'scene-current' }]
      },
      {
        action: '第 5 颗段落灯一亮就抬手。盯灯容易忙不过来也没关系，听见主段的第一下底鼓再松手。接着放完这一段，听第 6 段怎么结束。',
        expect: '手一抬，完整的鼓和低音就回来了。再过一段，鼓停下来，和弦和 DX 把最后的 A 留住一会儿。',
        controls: ['pad4','sl1','pad5'], viewport: 'full', marks: [{ key:'pad4', lamp:'scene-current' },{ key:'pad5', lamp:'scene' }]
      },
      {
        action: '也可以在第四拍补一声采样。先停播，按 SAMPLER 选采样轨，短按最右下的琴键 7 确认有声音。从第 4 段开播，数到「四」时敲琴键 7，它就会当场响一声。网页点「试听整首」后，「敲一下」亮起时按它，就能听到示例里的临时敲击。',
        expect: '只练熟其中一个动作就够了。最后从第一段放一次，听完鼓和低音怎么进、主段怎么回来、尾声怎么停。到这里可以先把这一版存下来。',
        controls: ['k10','key6','pad3','PLAY'], viewport: 'full'
      },
      {
        action: '再做一个只有你会这么排的结尾。保留前五段，只试着改第六段的长度，或者给尾声留一两条你喜欢的轨。每次只改一件事，从第五段听到结束。',
        expect: '能听出结尾在哪里落下，就可以选其中的一版。你已经走过从摆节奏、写旋律到排段落、调声音的全过程了。',
        controls: ['pad4','pad5','PAGE','ALL','PLAY'], viewport: 'full'
      },
      {
        action: '想改很多之前，给这首歌留一份备份。停播，在机器视图下方点「导出 8 个工程」，收好下载的文件。只用机身时，换工程或正常关机会保存当前这版。',
        expect: '你能在电脑上找到刚下好的工程备份。以后可以用「恢复工程」把想要的那一槽找回来。要试恢复，可以先从练习槽开始。',
        controls: ['PLAY','PROJ'], exercise: '演练备份恢复'
      }
    ]
  });
})();
