/* Original musical score and commands for applying each lesson. */
(function () {
  'use strict';
  const hit = (track, positions, velocity = 100) => ({
    track, hits: positions.map((step, i) => ({ step: step - 1, vel: Array.isArray(velocity) ? velocity[i % velocity.length] : velocity }))
  });
  const keys = (track, positions) => ({
    track, notes: positions.flatMap(([step, pitches, beats, vel]) =>
      [].concat(pitches).map(note => ({ step: step - 1, note, gate: beats * 120, vel })))
  });
  const kick = hit(0, [1, 7, 9, 11], [108, 82, 108, 88]);
  const snare = hit(1, [5, 13], [104, 100]);
  const clap = hit(2, [13], 70);
  const hat = hit(3, [1, 3, 5, 7, 9, 11, 13, 15], [64, 86]);
  hat.hits.splice(4, 0, { step: 7, vel: 48 });
  const openHat = hit(4, [7, 15], 72);
  const perc = hit(5, [4, 10, 16], [66, 84, 69]);
  const answer = hit(6, [12], 72);
  const bass = keys(7, [[1, 45, 4, 96], [7, 45, 1.5, 86], [9, 45, 3, 98], [14, 52, 2, 82]]);
  const chord = keys(8, [[1, [57, 60, 64], 7, 64], [9, [57, 60, 67], 6, 56]]);
  const tune = keys(9, [[3, 72, 2, 83], [7, 76, 2, 79], [11, 79, 2, 78], [15, 76, 2, 72]]);
  const sample = keys(10, [[16, 66, 4, 88]]);
  const timing = [[3, 6, 'microTiming', 15], [5, 15, 'substep', 1], [6, 11, 'probability', 2]];
  const lock = [[5, 15, 'pitchLock', 71]];
  const mix = [[3, 7, 84], [6, 10, 88], [7, 7, 104], [8, 7, 82], [9, 94, 30], [10, 7, 86]];
  const tracks = [kick, snare, clap, hat, openHat, perc, answer, bass, chord, tune, sample];
  const b = tracks.map(row => ({ ...row, length: 32, [row.hits ? 'hits' : 'notes']:
    (row.hits || row.notes).flatMap(note => [note, { ...note, step: note.step + 16 }]) }));
  b[5].hits.push({ step: 29, vel: 83 }, { step: 30, vel: 73 });
  b[7] = { ...keys(7, [[1, 41, 6, 91], [9, 48, 5, 89], [17, 43, 6, 97], [25, 50, 5, 84]]), length: 32 };
  b[8] = { ...keys(8, [[1, [57, 60, 65], 13, 56], [17, [59, 62, 67], 13, 60]]), length: 32 };
  // Keep three notes of the original motif. Change the fourth note as an answer.
  b[9] = { ...keys(9, [[3, 72, 2, 81], [7, 76, 2, 79], [11, 79, 2, 78], [15, 77, 2, 72],
    [19, 72, 2, 80], [23, 76, 2, 77], [27, 79, 2, 75], [31, 74, 2, 68]]), length: 32 };
  const bDetails = [...timing, ...lock].flatMap(([track, step, field, value]) =>
    [[track, step, field, value], [track, step + 16, field, value]]);
  const c = [hit(0, [1, 9], 98), hit(3, [3, 11], 60), keys(7, [[1, 45, 7, 91]]),
    keys(8, [[1, [57, 60, 64], 12, 61]]), keys(9, [[1, 76, 2, 70], [5, 69, 8, 67]]),
    keys(10, [[14, 66, 3, 83]])];
  // Length is in steps. Muted tracks are part of the arrangement, so note placement stays intact.
  const scenes = [
    { title: '引子', p: 0, length: 32, mute: [2, 4, 5, 6, 8, 9, 10] },
    { title: '主段', p: 0, length: 32, mute: [] },
    { title: '变化', p: 1, length: 32, mute: [] },
    { title: '留白', p: 2, length: 16, mute: [1, 2, 4, 5, 6, 8, 9] },
    { title: '回归', p: 0, length: 32, mute: [] },
    { title: '尾声', p: 2, length: 16, mute: [0, 1, 2, 3, 4, 5, 6, 7, 10] }
  ];
  const lessons = [
    { title: '先做一小节底鼓', manual: '6.1',
      goal: '先放两个「咚」，让它们绕着同一小节反复响。听熟了，再往空当里添两下。',
      rows: [kick], commands: [['setBpm',{ bpm: 108 }],['setSwing',{ swing: 0 }]] },
    { title: '加上军鼓和拍手', manual: '6.1',
      goal: '底鼓负责稳住脚下的拍子，军鼓让人更容易跟着拍手。试试再把第四拍强调一点。',
      hear: '底鼓铺好了，现在添两个清脆的声音。跟着音乐数「一、二、三、四」，听听第二拍和第四拍。第四拍多了一下拍手，整小节听起来就有了结尾。', rows: [snare,clap] },
    { title: '让踩镲摇摆一点', manual: '4.5',
      goal: '在「咚」和「啪」之间加几声短短的「嗒」。然后只挪一点点时间，听节奏怎样变松。',
      hear: '踩镲就是节奏里细细的「嗒」声。想听出 Swing，交替点「试听本课」和「听直拍」，只留心第 7、8、9 格。第 8 格往后挪了一点，最后两下就挨得更近。', compare: 'straight',
      rows: [hat,openHat], commands: [['setSwing',{ swing: 16 }]] },
    { title: '让两种打击乐接话', manual: '6.5',
      goal: '两种打击乐可以像两个人轮着说话。把它们放在不同空当里，听谁先开口、谁接话。',
      hear: '先听 PERC 1 敲了哪几下，再找 PERC 2 插进来的那一下。你也可以只跟着这两种声音敲桌子，感受它们在军鼓的空当里怎么接上。', rows: [perc,answer] },
    { title: '让每一圈有点不同', manual: '6.3',
      goal: '让重复的节奏有细小的差别。试试让一声晚一点、另一声连响两下，还有一声偶尔不响。',
      hear: '先听一圈末尾的两声连敲。能听出来后，再留意第 12 格有没有响。第 7 格的闭镲只晚了一点，最后再试着听它，刚开始听不出来也很正常。', details: timing },
    { title: '给底鼓配一条低音', manual: '7.9',
      goal: '底鼓每次只响一下，低音可以拖一会儿。先听它们搭起来，再给下一下底鼓留点空位。',
      hear: '底鼓有了，给它找一个能搭在下面的音。先点「听长低音」，再点「试听本课」。两遍只有底鼓和低音，音高和起音时间都一样。听听短一些的低音在哪儿松开，把下一下底鼓让了出来。', compare: 'longBass',
      rows: [bass], commands: [['setKey',{ key: 9 }],['setScale',{ scale: 0 }]] },
    { title: '听听几个音叠起来的感觉', manual: '7.6',
      goal: '旋律有了，可以试着在它下面铺一层几个音一起响的声音。这个声音会给同一句旋律换一种感觉。',
      hear: '刚才一个音接一个音，这次让三个音一起响。第 1 格是 A、C、E，第 9 格把最上面的 E 换成 G。试试「听单音」，你就能听见拿走下面两个音后，声音变薄了多少。',
      compare: 'singleChord', rows: [chord], commands: [['setParam',{ track: 8, cc: 26, value: 1 }]] },
    { title: '写一句能哼出来的旋律', manual: '7.1',
      goal: '给这首曲子写四个容易记的音。先弹出来，能跟着哼了，再把它们放进节奏里。',
      hear: '底鼓和低音有了，给它们配一句能哼的旋律。DX 是这里用来弹旋律的那条轨，有四个短音。试着跟着哼一遍，先往上走两次，再落一点。后面写 B 的时候，我们会留下前三个音，只换最后一下。', rows: [tune] },
    { title: '把拍桌声录进曲子', manual: '8.2',
      goal: '给自己的曲子留一声自己录的声音。拍一下桌子试试，放在一句节奏快结束的地方。',
      hear: '这一小节的最后还空着，放一下拍桌声正好。网页用一声短敲击演示这里该在什么时候响。真机上可以拍桌子、拍手，也可以用琴键里已经有的声音。',
      rows: [sample] },
    { title: '只把最后一声调高', manual: '9.2',
      goal: '前三拍照常走，只把最后一声敲击调高。听听它会不会像一句话结尾扬了一下。',
      hear: '找 PERC 1 的三声，听完前两下，再等最后那一声。把最后一下单独调高，就像一句话在末尾挑了一下音。这个办法也能用来只改一格的其他声音参数。', details: lock },
    { title: '录下转旋钮的动作', manual: '9.3', listen: 'motion',
      goal: '同一句旋律反复出现时，可以让它先亮后闷。转一次旋钮，把这个变化留在后一圈。',
      hear: '先点「听原来的音色」，记住 DX 的四个音。再听本课，后半句会闷一点，下一圈开头又会亮回来。以后想让重复的旋律稍有起伏，就可以录一次这样的动作。', compare: 'still', focus: [9] },
    { title: '给旋律加一点混响', manual: '10.2', listen: 'fx',
      goal: '给旋律加一点房间里的回声。尾音留得刚刚好，旋律会更有空间，底鼓也还是清楚的。',
      hear: '混响就像声音在房间里留下的尾巴。两种试听来回点，留意 DX 的音停了之后还有多少声音。再点「整曲高通」，听听同时变轻的底鼓和低音，感受只处理一条轨和处理整首有什么区别。', compare: 'dry', focus: [9,0,7] },
    { title: '写一段听得出是从 A 变来的 B', manual: '5.5',
      goal: '有了一句能哼的旋律，就用它写第二种走法。先让人认得出来，再在句尾换一个音。',
      hear: 'A 已经有一句能哼的旋律了。给它做一个两小节的 B，鼓点大体照旧，低音第一小节从 F 起，第二小节从 G 起。旋律每次把前三个音唱完，到第四个音才换个走法。', pattern: 1, rows: b, details: bDetails, pages: 2 },
    { title: '给曲子留一小节空当', manual: '5.8',
      goal: '连续听两段都很满，耳朵容易累。给下一段少放几个声音，再把主旋律带回来试试。',
      hear: 'B 已经够热闹了，接下来试试少放几下。C 里先拿走军鼓和几种打击乐，其他声部可以听得更清楚。后面编排时，我们还会用一次 C，只打开两个旋律声部来收尾。', pattern: 2, rows: c },
    { title: '把抢耳朵的声音调轻一点', manual: '11.1', listen: 'mix',
      goal: '几条轨一起响时，先挑出最想让人听见的那句旋律。把盖住它的声音调轻一点。',
      hear: '两种声音都喜欢时，可以先调小那条抢耳朵的。先听调之前的版本，找闭镲和和弦，再听本课，把注意力放到 DX 上。如果四个音更容易跟着哼，这次调整就有用。', compare: 'unmixed', focus: [3,6,7,8,9,10],
      commands: mix.map(([track,cc,value]) => ['setParam',{ track,cc,value }]) },
    { title: '把几段排成一首歌', manual: '13.3',
      goal: '给听众一点时间认识鼓点，再把整句旋律带进来。中间有变化，最后也留一个听得出来的结束。',
      hear: 'A、B、C 都写好了，现在来决定它们什么时候响。引子只露出鼓和低音，主段才把和弦和旋律加进来。中间走一段变化，空一小节，再把熟悉的主段带回来。最后还有一句短短的尾声。',
      song: true },
    { title: '在主段回来前加个小动作', manual: '10.2',
      goal: '段落都排好了。试着在主段回来的前一拍动一下，让这份编排变成你自己演的一遍。',
      hear: '听到「留白」时数四拍。第四拍可以敲一声，也可以用真机轻扫一下高通。听见主段的底鼓回来，再把注意力交给最后两个旋律声部。等尾声自然落下，这首练习曲就完整了。',
      song: true, perform: true }
  ];
  const kickVariant = { ...kick, hits: [...kick.hits, { step: 14, vel: 84 }] };
  lessons.push({
    title: '给底鼓做个变化', manual: '5.5', focus: [0],
    goal: '底鼓现在每圈都一样。先把熟悉的节奏存好，再另做一份结尾多敲一下的版本。',
    hear: '两版的声音和速度一样。留意第二版在第四拍上又多了哪一下。等做整首歌时，就能在快要换段落的位置用上这种小变化。',
    examples: {
      original: { label: '听原版', rows: [kick] },
      extra: { label: '听结尾多一下', rows: [kickVariant] }
    }
  });
  lessons[0].examples = {
    single: { label: '听一下底鼓', rows: [hit(0, [1], 108)], length: 4 },
    two: { label: '听两下底鼓', rows: [{ ...kick, hits: kick.hits.filter(note => [0, 8].includes(note.step)) }] },
    four: { label: '听加了两下', rows: [kick] }
  };

  const course = [
    ['做鼓点', [0, 1, 2]],
    ['加低音和旋律', [5, 7, 6]],
    ['给音乐做变化', [17, 12, 13]],
    ['排成一首歌', [15]],
    ['调声音和收尾', [14, 8, 11, 16]],
    ['再试几种做法', [3, 4, 9, 10]]
  ].map(([title, ids]) => ({ title, steps: ids.map(id => ({ ...lessons[id], id })) }));

  window.UI.lessonScore = { chapters: course, scenes, mix };
})();
