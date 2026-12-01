// Read the same OS 2 factory catalog as Studio. This command never opens MIDI.
const path = require('node:path');
const { parseArgs } = require('node:util');
const bands = require('../assets/preview-bands.json');
global.window = {};
require(path.resolve(__dirname, '../../../../src/device/factory-sounds.js'));
const catalog = global.window.SeqtrakFactorySounds;

const names = {
  Drum: '鼓', Synth: '合成器', DX: 'DX', Sampler: '采样',
  Kick: '底鼓', Snare: '军鼓', Rim: '鼓边', Clap: '拍手', Snap: '响指',
  'Closed HiHat': '闭镲', 'Open HiHat': '开镲', 'Shaker / Tambourine': '沙锤 铃鼓',
  Ride: '叮叮镲', Crash: '碎音镲', Tom: '嗵鼓', Bell: '铃音', 'Conga / Bongo': '康加 邦戈',
  World: '世界乐器', SFX: '音效', Bass: '贝斯 低音', 'Synth Lead': '主奏合成音',
  Piano: '钢琴', Keyboard: '键盘', Organ: '风琴', Pad: '铺底 铺垫', Strings: '弦乐',
  Brass: '铜管', Woodwind: '木管', Guitar: '吉他', Mallet: '槌击', Rhythmic: '节奏音色',
  'Vocal Count': '人声数拍', 'Vocal Phrase / Chant': '人声短句', 'Singing Vocal': '歌声',
  'Robotic Vocal / Effect': '机械人声', Riser: '上升音效', 'Laser / Sci-Fi': '激光 科幻',
  Impact: '冲击音效', 'Noise / Distorted Sound': '噪音 失真', 'Ambient / Soundscape': '氛围 声景',
  Scratch: '刮碟', 'Nature / Animals': '自然 动物', 'Hit / Stab / Musical Instrument Sound': '乐器短音',
  Percussion: '打击乐', 'Recorded Sound': '录音'
};
const { values, positionals } = parseArgs({allowPositionals: true, options: {
  sort: {type: 'string'}, id: {type: 'string'}, limit: {type: 'string', default: '8'},
  families: {type: 'boolean'}, distinct: {type: 'boolean'}
}});
const all = [...catalog.sounds, ...catalog.samples];
if (values.families) {
  for (const type of ['Drum', 'Synth', 'DX', 'Sampler']) {
    const rows = all.filter(row => row.type === type);
    console.log(type, rows.length, [...new Set(rows.map(row => row.category))].join(' / '));
  }
  process.exit(0);
}
const order = {'偏暗': [1, 1], '偏亮': [1, -1], '低频多': [0, -1], '低频少': [0, 1], '紧凑': [2, 1], '绵长': [2, -1]};
if (values.sort && !Object.hasOwn(order, values.sort)) throw Error('排序可选 ' + Object.keys(order).join('、'));
const limit = Number(values.limit);
if (!Number.isInteger(limit) || limit < 1) throw Error('--limit 需要正整数');
const terms = positionals.flatMap(term => term.toLowerCase().split(/\s+/)).filter(Boolean);
let rows = all.filter(row => {
  if (values.id && values.id !== row.kind + ':' + row.number) return false;
  const text = [row.type, names[row.type], row.category, names[row.category], row.name, ...row.tags].join(' ').toLowerCase();
  return terms.every(term => text.includes(term));
}).map(row => ({...row, id: row.kind + ':' + row.number, profile: bands[row.kind + ':' + row.number]}));
if (values.sort) {
  const [band, direction] = order[values.sort];
  rows = rows.filter(row => row.profile).sort((a, b) => direction * (a.profile[band] - b.profile[band]));
}
console.log('匹配', rows.length, '项。频段占比来自展示片段。');
const seen = new Set();
let count = 0;
for (const row of rows) {
  const family = row.type + '/' + row.name.replace(/\s+\d+$/, '').toLowerCase();
  if (values.distinct && seen.has(family)) continue;
  seen.add(family);
  const metric = row.profile ? '低频 ' + row.profile[0] + '% · 高频 ' + row.profile[1] + '% · 主体 ' + row.profile[2] + ' ms' : '缺试听测量';
  console.log([row.id, row.type + '/' + row.category, row.name, 'Bank ' + row.bank + ' Program ' + row.program,
    row.tags.length ? row.tags.join(', ') : '无名称标签', metric].join(' | '));
  if (++count === limit) break;
}
