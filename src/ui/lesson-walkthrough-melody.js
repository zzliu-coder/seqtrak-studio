/* 实体操作依据 Yamaha OS 2.0 用户指南 §7–10、§18.5。音符与 lesson-score.js 共用同一份编曲。 */
(function () {
  'use strict';
  const preview = (track, steps, lamp = 'note') => ({ track, steps, pattern: 0, lamp });
  window.UI.lessonWalkthrough = Object.assign(window.UI.lessonWalkthrough || {}, {
    5: [
      {
        action: '如果鼓还在响，先按 PLAY 停一下。找到上排右边数过来第 2 颗灰色旋钮 SYNTH 1，往下按一下。我们用它弹一条低音。',
        expect: '看一眼网页，选中的是 SYNTH 1。鼓还是原来的几条轨。接下来三步把琴键设好，之后就可以开始摆音。',
        controls: ['PLAY', 'k7'], viewport: 'full'
      },
      {
        action: '先把琴键的起点定在 A。按住机身背边的 KEY 不放，再慢慢转左上角的 ALL。这时 ALL 用来选调的起点。看到右边竖灯条从上数第 3 颗亮，就是 A，松开 KEY。',
        expect: '这下选的是 A。等会儿用琴键弹 A 时，可以先记住它的声音。之前摆好的音不会跟着变。',
        controls: ['KEY', 'ALL'], viewport: 'full', meter: 2
      },
      {
        action: '选一套琴键可以弹的音。按住背边的 SCALE，它在 KEY 左边。再转 ALL，切换这套音里有哪些音。右侧竖灯条最上面那颗亮起来，就选到了第一档，可以松手。',
        expect: '原厂这档是小调 Minor，五线谱看不懂也没关系，接下来按指定的琴键就能弹。如果练习工程改过这档音阶，可以去网页钢琴卷帘，照后面给的音名摆。',
        controls: ['SCALE', 'ALL'], viewport: 'full', meter: 0
      },
      {
        action: '把 SYNTH 1 的琴键音区降两个八度，方便弹低音。按住 SCALE 左边的 OCTAVE，转 ALL，让灯条从下数第 2 颗亮，也就是 −2。然后分别弹右边的琴键 1 和琴键 5。1 在圆点旁，5 在下排左数第 2 颗。',
        expect: '用原厂 A 小调时，这两下是 A1 和 E2。两声都很低，E2 稍高一点。后面的音名以 Studio 钢琴卷帘里的写法为准。',
        controls: ['OCT', 'ALL', 'key0', 'key4'], viewport: 'full', meter: 6
      },
      {
        action: '要把音摆到指定的格子，先打开逐格输入。按住左侧 PAGE，短按灰色的 SYNTH 1 旋钮，再松开 PAGE。现在先短按右边的琴键 1 选 A1，再用左边的方键选响的时间，依次短按第 1、7、9 颗。如果格里已有音，可以先去钢琴卷帘看一眼。',
        expect: '这三个位置响的都是 A1。可以记成两步。右边琴键选弹什么音，左边的方键选什么时候弹。',
        controls: ['PAGE', 'k7', 'key0', 'pad0', 'pad6', 'pad8'], viewport: 'full', preview: preview(7, [1, 7, 9])
      },
      {
        action: '句尾要在第 14 格放 E2。短按琴键 5 选 E2，松手后再点下排从左数第 6 颗方键，把这声放进第 14 格。',
        expect: '现在前三下都是 A1，第 14 格换成 E2。先记住「A、A、A、E」这四下。',
        controls: ['key4', 'pad13'], preview: preview(7, [1, 7, 9, 14])
      },
      {
        action: '接下来只改每个音响多久。按住某颗亮着的方键，把目标定在那一格，再转 ALL 调它里面的音长。第 1、7、9、14 格依次留约 4 格、1 格半、3 格、2 格。用网页也可以打开「编曲 → 音序 → 钢琴卷帘」，拖音符的右边缘。',
        expect: '卷帘上的长条是音拖了多久，左头才是它从哪一格开始。第一下差不多能撑一整拍，第二下短一点，给后面的鼓留了空当。',
        controls: ['pad0', 'pad6', 'pad8', 'pad13', 'ALL'], preview: preview(7, [1, 7, 9, 14])
      },
      {
        action: '摆完可以退出逐格输入，恢复琴键试弹的用法。按住 PAGE、短按 SYNTH 1，再松手，就是刚才打开它的同一组合。按 PLAY 听一圈再停。想比长短，就来回点「听长低音」和「试听本课」。',
        expect: '两个网页例子只有底鼓和低音。先听着底鼓数四拍，再留意长低音是不是填满了原来能听到的空隙。',
        controls: ['PAGE', 'k7', 'PLAY'], viewport: 'full', preview: preview(7, [1, 7, 9, 14])
      }
    ],
    6: [
      {
        action: '把和弦放在低音上面。短按上排最右的灰色旋钮 SYNTH 2，选这条轨。按住 OCTAVE，转 ALL，把它的琴键音区调成 −1。竖灯条从下数第 3 颗亮时松手。',
        expect: '用刚才的 A 小调，琴键 1、3、5、7 各自是 A2、C3、E3、G3。都比那条低音高，叠在低音上比较容易听清。',
        controls: ['k8', 'OCT', 'ALL'], viewport: 'full', meter: 5
      },
      {
        action: '先找「一次能响几个音」的设置。短按橙色音色旋钮下方边缘的三点键，每按一下就翻一页。看见 SOUND、MONO/POLY、PAN、VOLUME 这组字亮起，就翻到了第 1 页。',
        expect: '这是音色的第 1 页。数右边那列橙色旋钮，从上数第 2 颗，用来选择一次响一个音、响多个音，或弹预设和弦。',
        controls: ['SDPG', 'sd1']
      },
      {
        action: '要让几个音一起响，把第 2 颗橙色旋钮转到 POLY，也就是复音。网页上也可以在「编曲 → 音序」选 SYNTH 2，打开「参数面板 → 效果 → 当前轨」，找到 MONO/POLY，再选 POLY。',
        expect: '机身灯条从上数第 2 颗对应 POLY。一起按琴键 1、3、5，能听到几个音同时响，就可以往下做了。',
        controls: ['sd1', 'key0', 'key2', 'key4'], meter: 1
      },
      {
        action: '要让第 1 格同时响三个音，先按住 PAGE、短按 SYNTH 2，再松手打开逐格输入。一起按琴键 1、3、5，告诉机器这次要放一组音。松手后短按第 1 颗方键，整组就会放进同一格。手够不到三个琴键时，也能按住第 1 颗方键，再逐个短按这三个琴键。',
        expect: '在钢琴卷帘里，第 1 格有 A2、C3、E3 三条竖着叠在一起的音。三个音同一刻响起来，听到的就是一个和弦。',
        controls: ['PAGE', 'k8', 'key0', 'key2', 'key4', 'pad0'], viewport: 'full', preview: preview(8, [1])
      },
      {
        action: '后半小节换一个音就够了。一起按琴键 1、3、7，松手后点第 9 格。第 9 格在方键下排最左边，琴键 7 在右侧琴键区下排最右边。',
        expect: '第 9 格也有三个音。下面两个 A2、C3 留着，只把最高的 E3 换成 G3。听听一个音的变化能有多明显。',
        controls: ['key0', 'key2', 'key6', 'pad8'], preview: preview(8, [1, 9])
      },
      {
        action: '要让和弦多响一会，按住第 1 颗方键，转 ALL，把这一格的三个音一起拉到约 7 格长。第 9 格也这样做，调到 6 格左右。再用 PAGE 加 SYNTH 2 退出逐格输入。按 PLAY 听一圈，或者去网页点「听单音」作比较。',
        expect: '单音的试听只剩 E3 和 G3。换回完整版本，底下两个音还在，但响的时间和位置都一样。',
        controls: ['pad0', 'pad8', 'ALL', 'PAGE', 'k8', 'PLAY'], viewport: 'full', preview: preview(8, [1, 9])
      }
    ],
    7: [
      {
        action: '按灰色区右下方的 DX，它在 SAMPLER 左边。按住 OCTAVE，把 ALL 转到八度 0。先不管节奏，慢慢试弹琴键 3、5、7、5。',
        expect: '用 A 小调弹出来是 C4、E4、G4、E4。琴键 3 在上排最右，5 在下排第 2 颗，7 是下排最右。',
        controls: ['k9', 'OCT', 'ALL', 'key2', 'key4', 'key6'], viewport: 'full', meter: 4
      },
      {
        action: '按 PLAY 让鼓先走起来。圆点录音键先别碰。盯着方键上跑的灯，跑到 3、7、11、15 格时，分别弹刚才那四下。试一两圈，再按 PLAY 停。',
        expect: '每拍弹一下，都在那一拍的中间。熟悉这个间隔后再录。刚才试弹的声音不会留在工程里。',
        controls: ['PLAY', 'pad2', 'pad6', 'pad10', 'pad14', 'key2', 'key4', 'key6'], viewport: 'full', preview: preview(9, [3, 7, 11, 15])
      },
      {
        action: '让机器帮你把新弹的音对到最近的一小格。在「编曲 → 音序」把「录音量化」选成 1/16。真机默认开着量化。如果想切换开关，在录音中按住 ALL，再短按圆点录音键，这时圆点键管的是量化开关。',
        expect: '在真机切开关时，竖灯条亮白表示开着。手早了一点或晚了一点，新弹的音也会吸到附近的格子，之前录好的音照旧。',
        controls: ['ALL', 'REC'], viewport: 'full'
      },
      {
        action: '现在把试弹的四下录进 DX。PLAY 让节奏走起来，琴键区上排左端的圆点键负责开始录音。短按它，看到红闪后等下一圈从头走，再按原来的间隔弹 3、5、7、5。弹完先点圆点键停录，再按 PLAY 停播。',
        expect: '停下后，在网页上找 DX 这一行。先看看是不是录了四个音。稍微弹早或弹晚都不要紧，下一步可以挪。',
        controls: ['PLAY', 'REC', 'key2', 'key4', 'key6'], viewport: 'full', preview: preview(9, [3, 7, 11, 15])
      },
      {
        action: '在「编曲 → 音序」选 DX，再点「钢琴卷帘」。把四个音拖到 3、7、11、15 格，顺序是 C4、E4、G4、E4。再拖它们的右端，让每个音大约响 2 格。',
        expect: '放一遍，四个短音之间能听到空当。来不及跟着录，也可以按住 PAGE 短按 DX，像之前摆低音一样把四个音逐格放进去。',
        controls: ['k9', 'pad2', 'pad6', 'pad10', 'pad14', 'PAGE'], preview: preview(9, [3, 7, 11, 15])
      },
      {
        action: '想试试像钢琴那样弹半音，可以把左侧 16 颗方键临时切成小键盘。先停播，按住 ALL，再短按机身背边的 KEY。看到方键灯排成键盘的样子，就弹下排最左的 C，然后弹上排左数第 2 颗 C♯。试完用同一组合退出。',
        expect: 'C♯ 比 C 高半音。上排两端的蓝灯还能换一片音区。退出后，方键又能用来摆节奏和音符。',
        controls: ['ALL', 'KEY', 'pad1', 'pad8'], viewport: 'full',
        marks: [{ key: 'pad0', lamp: 'note' }, { key: 'pad7', lamp: 'note' }, { key: 'pad1', lamp: 'scene' }]
      }
    ],
    8: [
      {
        action: '先听听要用的采样。停下来，短按最右下的 SAMPLER，选中采样轨。长按右侧下排最右的琴键 7，试听分给这颗琴键的声音。',
        expect: '琴键 7 像一个放声音的小格子。喜欢它现在的声音，就跳到把声音放进格子的那一步。想换成自己的拍桌声，可以继续往下。',
        controls: ['PLAY', 'k10', 'key6'], viewport: 'full'
      },
      {
        action: '录自己拍桌子的声音，先点网页顶部的「设备设置」。在「采样」里把「采样源」选成「麦克风 / AUDIO IN」。右边的 AUDIO IN 接口空着，机器就用内置的麦克风。',
        expect: 'USB 线可以一直插着。想按下就开录，在同一页把「预备拍」关掉，机器就不用先数拍。',
        controls: ['RECS', 'k10']
      },
      {
        action: '录之前先打开监听，看麦克风收声有多大。按住机身背边最右的 REC SAMPLE，短按左侧 VOL＋，然后松手。这个组合会把收音的大小显示在右侧竖灯条上。拍一下桌子看看，试完再用相同的按法关闭监听。',
        expect: '监听时，SAMPLER 旁三颗灯闪白。你拍桌时，右边灯条也跟着跳，说明麦克风听到了。',
        controls: ['RECS', 'VOLp', 'k10'], viewport: 'full'
      },
      {
        action: '把拍桌声录到第 7 颗琴键里。先确认可以替换这颗琴键原来的声音，再按 SAMPLER、短按琴键 7 来选录进去的位置。短按背边的 REC SAMPLE 开录，拍一下桌子，再按同一颗键停录。',
        expect: '录制前琴键 7 会闪红。录完先按住它听一声，确认听到的是刚才拍桌子的声音。',
        controls: ['k10', 'key6', 'RECS']
      },
      {
        action: '短按听不清，就把键按久一点。想改它的播放方式，在「编曲 → 音序」选 SAMPLER，再打开「参数面板 → 音色」，选琴键 7，展开「采样设置」。这里也有「试听」。',
        expect: '选「触发」，点一下就会接着播完。选「按住」，松手就停。录音开头有一小截安静时，按久一点就容易听清。',
        controls: ['k10', 'key6']
      },
      {
        action: '把琴键 7 的声音放到第 16 格。按住 PAGE，短按 SAMPLER 后松手，进入逐格输入。短按琴键 7 选采样，再短按方键下排最右的一颗，决定它在第 16 格响。想拉长这个采样音符，可以按住第 16 颗方键转 ALL。最后再用 PAGE 加 SAMPLER 退出，放一圈听。',
        expect: '这一圈快结束时，会多出来你录的那声拍桌子。方键在逐格输入时只显示琴键 7 的音序。网页示例会用一声短敲击替它。',
        controls: ['PAGE', 'k10', 'key6', 'pad15', 'ALL', 'PLAY'], viewport: 'full', preview: preview(10, [16])
      }
    ],
    9: [
      {
        action: '先选下排第 3 颗灰色旋钮 PERC 1。看看下排最右边那颗方键，也就是第 16 格，有没有亮。',
        expect: '我们之前在第 4、10、16 格各放过一下。最后一格有声音，下面才能只改那一下。',
        controls: ['k5', 'pad3', 'pad9', 'pad15'], preview: preview(5, [4, 10, 16], 'drum')
      },
      {
        action: '用橙色旋钮下方的三点键翻到第 1 页。确认还选着 PERC 1，然后找亮着的 PITCH。',
        expect: 'PITCH 就是音有多高。普通鼓轨这页从上数第 2 颗橙色旋钮管它。',
        controls: ['SDPG', 'sd1', 'k5']
      },
      {
        action: '只调高 PERC 1 的第 16 格。按住下排最右的第 16 颗方键不放，再把第 2 颗橙色旋钮轻轻向右转，最后松手。按住方键把改动限定在这一格，这叫锁定音高。在网页上可按住 Shift 点第 16 格，在「参数锁」选「音高」，点「锁定音高」，再调到 +7 半音。',
        expect: '第 16 格可能早就因为别的设置亮紫了。可以用耳朵来确认。听 PERC 1 的三声，应该只有最后一声升高。',
        controls: ['pad15', 'sd1'], preview: preview(5, [16], 'locked')
      },
      {
        action: '来回听一下刚才的音高改动。先按 PLAY 听一圈，短按背边的 UNDO / REDO，撤回刚才那次调高。再短按一次就能恢复。比较的时候先别动别的旋钮，方便听出这一声的差异。',
        expect: '这颗键能来回比较最近改过的声音参数。第 16 格原来的双击还能听见，这样容易听出最后一下的音高怎么变。',
        controls: ['PLAY', 'UNDO', 'pad15'], viewport: 'full', preview: preview(5, [16], 'locked')
      },
      {
        action: '要让第 16 格恢复原来的音高，可以清掉这一个音高锁。一只手同时按住第 16 颗方键和左侧 DELETE，另一只手短按第 2 颗橙色旋钮，再松手。在网页上，选中这一格的音高锁后点「清除此锁」也是这个作用。想留着升高的声音，可以再锁一次。',
        expect: '鼓点还在，同一格里的双击也还在，最后一声恢复到原来的音高。网页本课示例保留了调高的版本。',
        controls: ['DELETE', 'pad15', 'sd1'], viewport: 'full', preview: preview(5, [16], 'drum')
      }
    ],
    10: [
      {
        action: '先选 DX，并确认这条轨在有四个短音的 A。短按橙色区前沿的三点键翻页，直到 ATTACK、DECAY、FILTER、RESONANCE 这一组字亮起。第 3 颗橙色旋钮在这一页用来调滤波。',
        expect: '轻轻转一下，听到的是同样的音高，音色会变亮或变闷。',
        controls: ['k9', 'SDPG', 'sd2'], preview: preview(9, [3, 7, 11, 15])
      },
      {
        action: '按 PLAY，轻轻转一下第 3 颗旋钮，听一会儿，再转回原来的位置。先熟悉一下这个声音，下一步再录。',
        expect: '四个音还在 3、7、11、15 格。它们弹的还是原来的旋律，变的是声音有多亮。',
        controls: ['PLAY', 'sd2'], viewport: 'full', preview: preview(9, [3, 7, 11, 15])
      },
      {
        action: '现在把转滤波旋钮的动作录下来。等下一圈，听到第三个音时按住圆点录音键，一边把第 3 颗橙色旋钮向左转一点，句尾转回去。最后才松开圆点键。圆点键按住的这段时间，机器记下的是旋钮怎么转。',
        expect: '下一圈不用再碰旋钮。听到 DX 到原来的位置又变闷、又亮回来，就是机器把你刚才那下转动记住了。',
        controls: ['REC', 'sd2'], preview: preview(9, [3, 7, 11, 15])
      },
      {
        action: '多听一圈再停。网页能点「听原来的音色」作比较。想重录的话，可以先删掉 DX 在 A 里录下的滤波变化。按住 DELETE，再短按第 3 颗橙色旋钮。选中轨和当前音色页决定要删哪一项。',
        expect: '清掉动作后，四个音依然在。同一格的同一个参数，手动设过又录一次旋钮时，会用后面录到的值。',
        controls: ['PLAY', 'DELETE', 'sd2'], viewport: 'full', preview: preview(9, [3, 7, 11, 15])
      }
    ],
    11: [
      {
        action: '先只给 DX 加效果，好听清它自己怎么变。按一下 DX，再按 PLAY。把橙色 FX 旋钮下方的小开关拨到右边的 SINGLE。这个开关决定 FX 旋钮在调单轨还是整机。',
        expect: 'SINGLE 就是只管当前这一轨。现在转 FX，改的是 DX 的效果。',
        controls: ['k9', 'PLAY', 'MS'], viewport: 'full', preview: { fxScope: 'single' }
      },
      {
        action: '给 DX 选个小房间混响。转真机的 FX 旋钮换预设，找到 REVERB 那组里的第 1 个 SMALL ROOM 1。也可以到网页「参数面板 → 效果 → 当前轨 → 预设模板」搜英文名，再点「应用」。选好后，轻滑真机左边的 FX LEVEL，调进来多少混响。',
        expect: 'DX 的音停了，能听见一点延续下来的房间声。用网页试听时，来回点「试听本课」和「听没加混响的版本」，从同一句旋律里找这个区别。',
        controls: ['MS', 'FX', 'sl0'], fxScope: 'single'
      },
      {
        action: '要让接下来的效果作用到整首，把 FX 下的小开关拨到左边 MASTER。最左触摸条下方、机身前沿有两排共六个点的小键。短按一次显示当前效果页。灯条第 2 颗亮时，趁它还亮再短按一次，切回第 1 页。',
        expect: '灯条亮第 1 颗就是效果第 1 页。这一页的中间、右边两条，可以拿来做暂时的演奏效果。',
        controls: ['MS', 'FXPG'], preview: { fxScope: 'master' }
      },
      {
        action: '来试两个松手就会关闭的现场效果。指尖在中间的 HIGH PASS 往上滑一点再抬手，会临时削弱低频。再试最右的 REPEATER，听一小截声音怎么在原处反复。网页的「整曲高通」是点一下打开，再点一下关上。',
        expect: '在默认设置下，高通会把底鼓和低音变薄。最右边会把一小段声音反复播。试真机时，手一离开触摸条，音乐就恢复。',
        controls: ['sl1', 'sl2'], fxScope: 'master'
      },
      {
        action: '好奇第 2 页的话，再按六点键看页码，趁灯亮按一下切过去。中间和右边这两条现在管 MASTER 预设的第 2、3 个参数。看完用一样的方法切回第 1 页。',
        expect: '如果把开关拨回 SINGLE 再在第 2 页试，DX 的小房间混响可以调尾音拖多久、听起来有多亮。结束时拨回 MASTER。',
        controls: ['FXPG', 'sl1', 'sl2'], fxScope: 'master'
      },
      {
        action: '手先离开触摸条，再按 PLAY 停下。如果想把当前效果的参数降到最低，可以点 FX 旋钮上方的 CLEAR FX。最后留在 MASTER 的第 1 页。',
        expect: '下一次用中间的 HIGH PASS，可以直接练主段回来前的转场。',
        controls: ['CLRFX', 'PLAY', 'MS', 'FXPG'], viewport: 'full'
      }
    ]
  });
})();
