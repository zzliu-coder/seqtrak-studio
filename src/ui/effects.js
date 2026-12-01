/* The machine knob follows the panel; the sequencer opens an explicit effect block. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, h = UI.h;
  var picker = $('fxPicker'), list = $('fxChoice'), search = $('fxSearch'), categories = $('fxCategories');
  var submit = $('fxPickerApply'), status = $('fxPickerStatus');
  var destination, effectKey, followPanel = false, version = 0, pending = false;
  var currentKey = '', selectedKey = '', category = '', choices = [];

  var labels = {
    '0000': '直通', '0102': 'SPX 大厅混响', '0112': 'SPX 房间混响', '0130': 'SPX 舞台混响',
    '0D50': '早期反射', '0150': '门限混响', '0158': '反向混响', '0103': 'HD 大厅混响',
    '0113': 'HD 房间混响', '0121': 'HD 板式混响', '0100': 'REV-X 大厅混响', '0110': 'REV-X 房间混响',
    '0101': 'R3 大厅混响', '0111': 'R3 房间混响', '0120': 'R3 板式混响', '0140': '空间模拟',
    '0200': '交叉延迟', '0210': '节拍同步交叉延迟', '0220': '节拍同步单声道延迟',
    '0228': '节拍同步立体声延迟', '0230': '可控延迟', '0240': '左右声道延迟',
    '0250': '左中右声道延迟', '0260': '复古模拟延迟', '0268': '现代模拟延迟',
    '0C28': '可控滤波', '0D29': 'VCM 微型滤波', '0D2F': '低通／高通滤波',
    '0800': 'VCM 376 压缩', '0810': '经典压缩', '0820': '多段压缩', '0830': '单段下行压缩',
    '0838': '单段上行压缩', '0840': '并行压缩',
    '0700': '音箱模拟 1', '0710': '音箱模拟 2', '0720': '压缩失真', '0730': '压缩失真延迟',
    '0740': '美式一体音箱', '0741': '爵士一体音箱', '0742': '美式高增益', '0743': '英式主奏音箱',
    '0744': '复合效果', '0745': '小型立体声音箱', '0746': '英式一体音箱', '0747': '经典英式音箱',
    '0B00': '低保真', '0B10': '噪声染色', '0B20': '数码唱盘', '0B30': '位深压碎', '0D28': '波形折叠',
    '0300': 'G 合唱', '0310': '双调制器', '0320': 'SPX 合唱', '0330': '交响合唱', '0340': '群奏微失谐',
    '0400': 'VCM 镶边', '0410': '经典镶边', '0420': '节拍同步镶边', '0430': '动态镶边', '0408': '可控镶边',
    '0500': 'VCM 单声道移相', '0510': 'VCM 立体声移相', '0520': '节拍同步移相', '0530': '动态移相', '0518': '可控移相',
    '0600': '自动声像', '0610': '颤音', '0A00': 'VCM 自动哇音', '0A10': 'VCM 触控哇音', '0A20': 'VCM 踏板哇音',
    '0C00': '环形调制', '0C10': '动态环形调制', '0C38': '螺旋效果 P', '0C39': '节拍同步螺旋 P',
    '0C3A': '螺旋效果 F', '0C3B': '节拍同步螺旋 F', '0C60': '电子调制',
    '0620': '旋转扬声器 1', '0630': '旋转扬声器 2', '0C20': '动态滤波', '0C30': '自动合成',
    '0C40': '频段隔离', '0C50': '节奏切片', '0C70': '黑胶刹车', '0C7C': '节拍重复', '0D00': 'VCM 501 均衡',
    '0D08': '临场感增强', '0D10': '谐波增强', '0D18': '立体声优化', '0D20': '人声调制',
    '0D2A': 'VCM 微型增益器', '0D30': '制音器共鸣', '0D40': '变调', '0D70': '噪声门＋压缩＋均衡'
  };
  var presetLabels = {
    'STAGE': '舞台', 'GATED REVERB': '门限混响', 'REVERSE REVERB': '反向混响',
    'WAVE FOLDER - SATURATION': '波形折叠 · 饱和'
  };
  var categoryLabels = {
    'REVERB': '混响', 'DELAY': '延迟', 'FILTER': '滤波', 'COMPRESSOR / DUCKER': '压缩与闪避',
    'DISTORTION': '失真', 'MODULATION': '调制', 'OTHER': '其他'
  };
  var titles = { master: '整机', reverb: '发送混响', delay: '发送延迟' };
  var optionKey = function (effect) { return effect.type + ':' + effect.template; };
  var scopeKey = function (target) { return [M.project, target.scope, target.track].join(':'); };

  UI.effectName = function (effect) {
    var name = presetLabels[effect.preset] || labels[effect.type] || effect.name;
    return effect.template && !effect.preset ? name + ' · 模板 ' + effect.template : name;
  };

  function message(text) {
    status.hidden = !text;
    status.textContent = text;
  }
  function paintControls() {
    var locked = pending || !!M.busy;
    list.inert = categories.inert = locked;
    search.disabled = locked || !choices.length;
    submit.disabled = locked || !currentKey || !selectedKey || selectedKey === currentKey || M.recording || M.recordPending || M.sampling;
  }
  function paintSelection() {
    list.querySelectorAll('button').forEach(function (card) {
      card.setAttribute('aria-pressed', String(card.dataset.effectKey === selectedKey));
    });
    paintControls();
  }
  function renderChoices() {
    var tokens = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var named = new Set(choices.filter(function (effect) { return effect.preset; }).map(function (effect) { return effect.preset; }));
    var visible = choices.filter(function (effect) {
      return (!category || effect.category === category) &&
        tokens.every(function (token) { return [UI.effectName(effect), effect.name, effect.preset].join(' ').toLowerCase().includes(token); });
    });
    list.replaceChildren(...visible.map(function (effect) {
      var key = optionKey(effect);
      var name = UI.effectName(effect);
      var english = effect.preset || effect.name;
      if (!effect.preset && !effect.template && named.has(english)) name += ' · 模板 0';
      var card = h('button', { class: 'btn fx-choice', type: 'button', 'data-effect-key': key, 'aria-pressed': String(selectedKey === key) });
      var title = h('strong'), subtitle = h('small');
      title.textContent = name;
      subtitle.textContent = english;
      card.append(title, subtitle);
      card.onclick = function () { selectedKey = key; paintSelection(); };
      return card;
    }));
    if (choices.length && !visible.length) list.append(h('p', { class: 'fx-empty' }, '没有符合条件的效果'));
    paintControls();
  }
  function renderCategories() {
    var keys = [...new Set(choices.map(function (effect) { return effect.category; }).filter(function (value) { return categoryLabels[value]; }))];
    categories.replaceChildren(...['', ...keys].map(function (key) {
      var chip = h('button', { class: 'btn ghost', type: 'button', 'aria-pressed': String(category === key) }, categoryLabels[key] || '全部');
      chip.onclick = function () {
        category = key;
        categories.querySelectorAll('button').forEach(function (button) { button.setAttribute('aria-pressed', String(chip === button)); });
        list.scrollTop = 0;
        renderChoices();
      };
      return chip;
    }));
  }
  function showCurrent(effect) {
    var key = optionKey(effect);
    if (key === currentKey) return;
    currentKey = selectedKey = key;
    if (!choices.some(function (entry) { return optionKey(entry) === key; })) choices.push(effect);
    renderChoices();
  }
  async function load(target) {
    var id = ++version;
    destination = target; effectKey = scopeKey(target); currentKey = selectedKey = category = ''; pending = true;
    $('fxPickerTitle').textContent = (titles[target.scope] ?? ST.TRACKS[target.track].name) + ' · 效果预设';
    choices = [];
    search.value = '';
    list.replaceChildren();
    categories.replaceChildren();
    message('读取真机…'); paintControls();
    try {
      var result = await ST.readEffect(target);
      if (id !== version) return;
      choices = result.choices.slice();
      showCurrent(result.current);
      renderCategories();
      message('');
    } catch (error) {
      if (id === version) message(error.message);
    } finally {
      if (id === version) {
        pending = false;
        paintControls();
        if (!search.disabled) search.focus({ preventScroll: true });
      }
    }
  }
  function open(target) {
    if (!ST.isDuplex()) { UI.toast('连接真机后可切换效果'); return; }
    followPanel = !target;
    if (followPanel) target = ST.effectPanelTarget();
    if (!target) { UI.toast(M.mode === 1 ? '先选混音的混响发送或延迟发送' : '请在音序模式中选择效果'); return; }
    picker.showModal();
    load(target);
  }
  UI.openEffects = function () { open(); };
  UI.openEffectEditor = function (target) { open(target); };
  $('fxPickerClose').onclick = function () { picker.close(); };
  picker.onclose = function () { version++; };
  search.oninput = function () { list.scrollTop = 0; renderChoices(); };
  search.onkeydown = function (event) {
    if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
    if (event.key === 'Escape') picker.close();
  };
  list.onkeydown = function (event) {
    var shift = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }[event.key];
    if (shift == null || !event.target.matches('.fx-choice')) return;
    var cards = Array.from(list.querySelectorAll('.fx-choice'));
    var next = cards[cards.indexOf(event.target) + shift];
    if (next) { event.preventDefault(); next.focus(); }
  };
  $('fxPickerForm').onsubmit = async function (event) {
    event.preventDefault();
    if (submit.disabled) return;
    var [effect, template] = selectedKey.split(':'), id = version;
    pending = true; paintControls(); message('写入真机…');
    try {
      await UI.soundHistory.effect({ ...destination, effect: effect, template: Number(template) });
      if (id === version) picker.close();
    } catch (error) {
      if (id !== version) return;
      var actual = ST.currentEffect(destination);
      if (actual) showCurrent(actual);
      message(error.message);
    } finally {
      if (id === version) { pending = false; paintControls(); }
    }
  };
  ST.on(function (event) {
    if (!picker.open) return;
    if (event.type === 'progress') paintControls();
    if (event.type !== 'change') return;
    if (event.what === 'connection' && (!ST.isDuplex() || !ST.hasCurrentProject())) { picker.close(); return; }
    if (!followPanel && event.what === 'project') { picker.close(); return; }
    if (followPanel && ['project', 'selectedTrack', 'mode', 'masterFx', 'mixerControl'].includes(event.what)) {
      var target = ST.effectPanelTarget();
      if (!target) picker.close();
      else if (scopeKey(target) !== effectKey) load(target);
      return;
    }
    if (!pending && event.what === 'effect') {
      var current = ST.currentEffect(destination);
      if (current) showCurrent(current);
      paintControls();
    }
    if (['recording', 'sampling'].includes(event.what)) paintControls();
  });
})();
