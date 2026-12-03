/* Sound, effects and active tab for the sequencer inspector. */
(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, h = UI.h;
  var edit = UI.arrangementEdit;

  UI.createSequenceInspector = function ({ visible, hasSelection, renderDetail, onLayout }) {
    var inspectorSlot = $('inspectorSlot'), inspectorPanel = null;
    var inspectorTabs = Array.from(document.querySelectorAll('[data-inspector]'));
    var effectScope = 'single';
    var fxScopes = h('div', { class: 'seg' });
    [['single', '当前轨'], ['master', '整机']].forEach(function ([scope, label]) {
      var button = h('button', { class: scope === effectScope ? 'on' : '' }, label);
      button.onclick = function () { effectScope = scope; renderDrawer(); };
      fxScopes.appendChild(button);
    });
    fxScopes.classList.add('fx-scopes');
    fxScopes.setAttribute('role', 'group');
    fxScopes.setAttribute('aria-label', '效果范围');
    var fxPreset = h('button', { id: 'fxPreset', type: 'button', class: 'btn ghost', 'aria-haspopup': 'dialog', 'aria-controls': 'fxPicker' });
    var fxPresetName = h('span', { class: 'fx-preset-name' });
    fxPreset.append(h('span', null, '预设模板'), fxPresetName, h('span', { class: 'disclosure-chevron', 'aria-hidden': 'true' }));
    fxPreset.onclick = function () {
      UI.openEffectEditor(effectScope === 'master' ? { scope: 'master' } : { scope: 'single', track: UI.sequenceEditTrack() });
    };
    $('drawer').querySelector('.drawer-heading').appendChild(fxScopes);
    $('drawerBody').before(fxPreset);
    var soundHistory = h('div', { class: 'inspector-history', role: 'group', 'aria-label': '音色和效果历史', hidden: '' });
    var soundActions = ['undo', 'redo'].map(function (action) {
      var label = action === 'undo' ? '撤销' : '重做';
      var control = edit.historyButton(action, label + '音色或效果改动', UI.soundHistory[action], false);
      soundHistory.append(control);
      return { control, action, label };
    });
    function paintSoundUndo() {
      soundActions.forEach(function ({ control, action, label }) {
        var undo = action === 'undo';
        var change = undo ? UI.soundHistory.undoLabel() : UI.soundHistory.redoLabel();
        var available = undo ? UI.soundHistory.canUndo() : UI.soundHistory.canRedo();
        control.disabled = !!M.busy || !available;
        control.title = change ? label + '：' + change : '暂无可' + label + '的音色或效果改动';
        control.setAttribute('aria-label', change ? control.title : label + '音色或效果改动');
      });
    }
    $('closeInspector').before(soundHistory);
    UI.soundHistory.onChange(paintSoundUndo);
    paintSoundUndo();

    var toggle = h('button', { type: 'button', class: 'btn ghost', id: 'inspectorToggle', 'aria-controls': 'seqInspector', 'aria-expanded': 'false', title: '显示或收起格子、音色和效果面板' }, '参数面板');
    toggle.onclick = function () {
      open(inspectorPanel ? null : hasSelection() ? 'detail' : 'soundPane');
      if (inspectorPanel && $('seqInspector').getBoundingClientRect().top > window.innerHeight - 120) {
        $('seqInspector').scrollIntoView({ block: 'nearest' });
      }
    };
    function open(panel) {
      if (panel !== 'soundPane') UI.closeLibraryPicker?.();
      inspectorPanel = panel;
      inspectorSlot.hidden = !panel;
      inspectorTabs.forEach(function (tab) {
        var id = tab.dataset.inspector, active = id === panel;
        tab.classList.toggle('on', active);
        tab.setAttribute('aria-pressed', String(active));
        $(id).hidden = !active;
      });
      soundHistory.hidden = panel !== 'soundPane' && panel !== 'drawer';
      toggle.setAttribute('aria-expanded', String(!!panel));
      paint();
      onLayout();
    }

    /* ---------- parameter drawer ---------- */
    var COMMON = [[7, '音量'], [10, '声像'], [74, '截止'], [71, '共振'], [73, '起音'], [75, '衰减'], [91, '混响'], [94, '延迟'], [20, 'EQ 高', 40, 88], [21, 'EQ 低', 40, 88]];
    var DRUMP = [[25, '鼓音高', 40, 88]];
    var SYNP = [[26, 'MONO/POLY', 0, 2], [5, '滑音时间'], [27, '琶音类型'], [28, '琶音门限'], [29, '琶音速度']];
    var DXP = [[116, 'FM 算法'], [117, '调制量'], [118, '频率'], [119, '反馈']];
    var drawerFor = '', refreshSound;
    function soundNumberControls(fields) {
      var details = h('details', { class: 'sound-numbers' });
      details.append(h('summary', null, '音色编号'), fields);
      return details;
    }
    function muteKeyButton(track, key) {
      var button = h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': 'false' }, '静音');
      button.onclick = function () {
        UI.run(track === 10 ? 'setSamplerMute' : 'setDrumKitMute', { track: track, key: key, on: !ST.keyMute(track, key) });
      };
      return button;
    }

    function paintKeyMutes(chooser, button, track, key) {
      chooser.querySelectorAll('button').forEach(function (choice, index) {
        var on = ST.keyMute(track, index) === true;
        choice.classList.toggle('kit-muted', on);
        choice.setAttribute('aria-label', '选琴键 ' + (index + 1) + (on ? '（已静音）' : ''));
      });
      paintKeyMute(button, track, key);
    }
    function paintKeyMute(button, track, key) {
      var muted = ST.keyMute(track, key);
      button.setAttribute('aria-pressed', String(muted === true));
      button.disabled = !!M.busy || ST.isConnected() && (!ST.isDuplex() || muted == null);
    }

    function renderDrawer() {
      var t = UI.sequenceEditTrack();
      var kit = ST.isDrumKit(t), kind = kit ? 'kit' : ST.isDrum(t) ? 'drum' : 'note';
      var key = kit ? M.tracks[t].drumKitKey : t === 10 ? M.samplerKey : -1, scope = [M.project, t, kind, key, ST.isConnected()].join(':');
      if (inspectorPanel === 'soundPane' && visible()) {
        UI.openLibraryPicker?.(t, key < 0 ? undefined : key);
      }
      var master = effectScope === 'master';
      var effect = ST.isDuplex() && ST.hasCurrentProject()
        ? ST.currentEffect(master ? { scope: 'master' } : { scope: 'single', track: t }) : null;
      fxPresetName.textContent = effect ? UI.effectName(effect) : '';
      Array.from(fxScopes.children).forEach(function (button, i) {
        var active = master === (i === 1);
        button.classList.toggle('on', active);
        button.setAttribute('aria-pressed', String(active));
      });
      $('drawerTrack').textContent = master ? 'ALL' : ST.TRACKS[t].name;
      $('drawerBody').hidden = master;
      var type = $('trackType');
      type.hidden = t >= 7 || !ST.isDuplex();
      type.disabled = !!M.busy || M.playing || M.recording || M.sampling;
      type.value = ST.project().types[t];
      type.onchange = async function () {
        var requested = type.value, slot = M.project + 1;
        var name = type.selectedOptions[0].text;
        type.value = ST.project().types[t];
        if (!await UI.confirmAction({
          title: '把 ' + ST.TRACKS[t].name + ' 切为' + name + '？',
          detail: '这会清空真机工程 ' + slot + ' 中这条轨的 6 个 Pattern。Studio 会先下载当前工程的备份，以便恢复。',
          action: '备份并切换轨型'
        }) || M.project + 1 !== slot) return;
        try {
          await ST.changeTrackType({ project: slot - 1, track: t, type: requested, onBackup: async function (frames) {
            UI.downloadFile(await window.SeqtrakProjectArchive.encode([{ slot: slot, frames: frames }]));
          } });
        } catch (error) { UI.error(error.message); }
      };
      var body = $('drawerBody'), soundSettings = $('soundSettings');
      if (drawerFor === scope) {
        body.querySelectorAll('.kn[data-cc]').forEach(function (k) { k.setValue(UI.ccVal(t, +k.dataset.cc)); });
        if (refreshSound) refreshSound();
        return;
      }
      drawerFor = scope; refreshSound = null; body.replaceChildren(); soundSettings.replaceChildren();
      var list = kit ? COMMON.slice(0, 2) : t === 10 ? COMMON.filter(function (d) { return ![7, 10, 73, 75].includes(d[0]); }) :
        COMMON.concat(ST.isDrum(t) ? DRUMP : SYNP).concat(t === 9 ? DXP : []);
      var box = h('div', { class: 'pknobs' });
      list.forEach(function (d) {
        var k = UI.knob({ label: d[1], min: d[2] == null ? 0 : d[2], max: d[3] == null ? 127 : d[3], value: UI.ccVal(t, d[0]), size: 48, showVal: true,
          fmt: d[0] === 26 ? function (v) { return ['MONO', 'POLY', 'CHORD'][v] || v; } : null,
          onChange: UI.soundHistory.parameter(t, d[0], d[1]) });
        k.dataset.cc = d[0]; box.appendChild(k);
      });
      if (t !== 10) body.appendChild(box);
      if (kit) {
        var form = h('div', { class: 'sound kit-sound' });
        var audition = h('button', { type: 'button', class: 'btn ghost' }, '试听');
        audition.onclick = function () { ST.preview({ track: t, note: ST.DRUMKIT_NOTES[key] }); };
        var mute = muteKeyButton(t, key);
        var bank = h('input', { type: 'number', min: 0, max: 47, 'aria-label': 'Bank' });
        var program = h('input', { type: 'number', min: 0, max: 127, 'aria-label': 'Program' });
        var apply = h('button', { type: 'button', class: 'btn ghost' }, '换音色');
        var retry = h('button', { type: 'button', class: 'btn ghost', hidden: '' }, '读取音色');
        var fields = h('div', { class: 'row' }), heading = h('div', { class: 'kit-heading' });
        var attempted = false, busy = false, displayedSound;
        function readSound() {
          attempted = busy = true; retry.hidden = true;
          ST.readDrumKitSound({ track: t, key: key }).then(function () {
            busy = false; refresh();
          }, function () { busy = false; retry.hidden = false; refresh(); });
        }
        function refresh() {
          if (!form.isConnected || drawerFor !== scope) return;
          var sound = ST.project().kitSounds[t][key], connected = ST.isConnected();
          if (inspectorPanel !== 'soundPane' || !visible()) return;
          paintKeyMute(mute, t, key);
          if (connected && !sound && !attempted && !M.busy) readSound();
          if (sound && sound !== displayedSound) {
            displayedSound = sound;
            bank.value = sound.bank;
            program.value = sound.program;
          }
          bank.disabled = program.disabled = apply.disabled = !connected || !sound || busy || !!M.busy;
          audition.disabled = !connected || busy;
        }
        retry.onclick = readSound;
        apply.onclick = function () {
          busy = true; apply.disabled = true; audition.disabled = true;
          UI.soundHistory.sound({ track: t, key: key, bank: Number(bank.value), program: Number(program.value) }, true)
            .catch(function (e) { UI.error(e.message); }).finally(function () { busy = false; refresh(); });
        };
        [['Bank', bank], ['Program', program]].forEach(function (field) {
          var label = h('label', { class: 'sound-field' }, field[0]); label.appendChild(field[1]); fields.appendChild(label);
        });
        heading.append(audition, mute);
        fields.appendChild(apply);
        form.append(heading, soundNumberControls(fields), retry);
        soundSettings.appendChild(form); refreshSound = refresh; refresh();
        return;
      }
      var snd = h('div', { class: 'sound' });
      var retry = h('button', { type: 'button', class: 'btn ghost', hidden: '' }, '读取音色');
      var sampleMode, auditionSample, playbackRow, sampleMute, sampleEdit, sampleTone, keys, settingMode = false;
      var saveSound = t < 10 && h('button', { type: 'button', id: 'saveTrackSound', class: 'btn ghost sound-save' }, '另存为真机音色');
      var saving = false;
      if (saveSound) saveSound.onclick = async function () {
        saving = true; updateSound();
        try {
          await ST.saveTrackSound({ track: t });
          UI.success('已另存到真机素材库');
          await window.SeqtrakLibrary.refresh(true);
        } catch (error) { UI.error(error.message); }
        finally { saving = false; updateSound(); }
      };
      function currentSound() { return (t === 10 ? M.samplerSounds[key] : M.tracks[t].sound) ?? null; }
      if (t === 10) {
        keys = h('div', { class: 'kit-keys seg', 'aria-label': 'SAMPLER 琴键' });
        for (let index = 0; index < 7; index++) {
          var button = h('button', { type: 'button', class: key === index ? 'on' : '', 'aria-pressed': String(key === index), 'aria-label': '选琴键 ' + (index + 1) }, index + 1);
          button.onclick = function () { UI.run('selectSamplerKey', { key: index }); };
          keys.appendChild(button);
        }
        sampleMode = h('select', { 'aria-label': '采样播放方式', title: '触发：点一下播放。按住：松开结束。' });
        sampleMode.add(new Option('触发', '0'));
        sampleMode.add(new Option('按住', '1'));
        sampleMode.onchange = async function () {
          settingMode = true;
          updateSound();
          try { await ST.setSamplerPlaybackMode({ key: key, value: Number(sampleMode.value) }); }
          catch (error) { UI.error(error.message); }
          finally { settingMode = false; updateSound(); }
        };
        auditionSample = h('button', { type: 'button', class: 'btn ghost' }, '试听');
        auditionSample.onclick = function () { ST.preview({ track: t, note: ST.SAMPLER_NOTES[key], ms: 1200 }); };
        sampleMute = muteKeyButton(t, key);
        playbackRow = h('div', { class: 'sample-playback' });
        playbackRow.append(sampleMode, auditionSample, sampleMute);
        sampleEdit = UI.createSamplerEdit(key);
        sampleTone = UI.createSamplerTone(key);
        body.append(keys, sampleTone.root, box);
      }
      var cur = currentSound() || { bank: '', program: '' };
      var row = h('div', { class: 'row' });
      var bi = h('input', { type: 'number', min: 0, max: t === 10 ? 11 : 47, value: cur.bank, 'aria-label': 'Bank', title: t === 10 ? 'Bank 0–3 预置，4–11 用户' : 'Bank 0–31 预置，32–47 用户' });
      var pi = h('input', { type: 'number', min: 0, max: 127, value: cur.program, 'aria-label': 'Program' });
      var pendingSound = false, attemptedSound, displayedSound;
      async function requestSound(write) {
        if (pendingSound) return;
        pendingSound = true; attemptedSound = currentSound(); retry.hidden = true;
        updateSound();
        try {
          if (write) {
            await UI.soundHistory.sound({ track: t, key: key, bank: Number(bi.value), program: Number(pi.value), _local: !ST.isConnected() });
            if (t !== 10) ST.preview({ track: t, note: ST.isDrum(t) ? 60 : UI.lastNote, ms: 350 });
          } else await ST.readTrackSound({ track: t, key: key });
        } catch (error) {
          retry.hidden = !!currentSound()?.name;
          displayedSound = undefined;
          if (write) UI.error(error.message);
        } finally {
          pendingSound = false;
          updateSound();
        }
      }
      function updateSound() {
        if (!snd.isConnected || drawerFor !== scope || (inspectorPanel !== 'soundPane' && inspectorPanel !== 'drawer') || !visible()) return;
        var sound = currentSound(), connected = ST.isConnected();
        if (sound?.name != null) attemptedSound = undefined;
        var unavailable = connected && (!sound || pendingSound || M.busy);
        if (saveSound) saveSound.disabled = !ST.isDuplex() || !!unavailable || saving || M.playing ||
          M.recording || M.recordPending || M.sampling || !!ST.pendingWrites();
        if (sampleMode) {
          sampleMode.disabled = !ST.isDuplex() || !!unavailable || settingMode || sound?.playbackMode == null;
          if (!settingMode) sampleMode.value = sound?.playbackMode ?? '';
          auditionSample.disabled = !connected || !!M.busy;
          paintKeyMutes(keys, sampleMute, t, key);
          sampleEdit.paint();
          sampleTone.paint();
        }
        bi.disabled = pi.disabled = !!unavailable;
        if (sound !== displayedSound) {
          displayedSound = sound;
          bi.value = sound?.bank ?? (connected ? '' : 0);
          pi.value = sound?.program ?? (connected ? '' : 0);
        }
        pv.disabled = unavailable || (+bi.value === 0 && +pi.value === 0);
        nx.disabled = unavailable || (t === 10 ? +bi.value === 11 && +pi.value === 71 : +bi.value === 47 && +pi.value === 127);
        if (connected && !pendingSound && !M.busy && sound?.name == null && sound !== attemptedSound) requestSound(false);
      }
      var pv = h('button', { type: 'button', class: 'btn ghost sound-nav', 'aria-label': '上一个音色' },
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m10 3.5-4.5 4.5 4.5 4.5"/></svg>');
      var nx = h('button', { type: 'button', class: 'btn ghost sound-nav', 'aria-label': '下一个音色' },
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3.5 4.5 4.5-4.5 4.5"/></svg>');
      function browse(delta) {
        var number = Number(bi.value) * 128 + Number(pi.value) + delta;
        bi.value = Math.floor(number / 128); pi.value = number % 128;
        requestSound(true);
      }
      pv.onclick = function () { browse(-1); };
      nx.onclick = function () { browse(1); };
      bi.onchange = pi.onchange = function () { requestSound(true); };
      retry.onclick = function () { requestSound(false); };
      [['Bank', bi], ['Program', pi]].forEach(function (field) {
        var label = h('label', { class: 'sound-field' }, field[0]); label.appendChild(field[1]); row.appendChild(label);
      });
      row.appendChild(pv); row.appendChild(nx);
      if (sampleEdit) {
        var options = h('details', { class: 'sound-numbers' });
        options.append(h('summary', null, '采样设置'), playbackRow, sampleEdit.root);
        snd.appendChild(options);
      }
      if (saveSound) snd.append(saveSound);
      snd.append(soundNumberControls(row), retry);
      soundSettings.appendChild(snd);
      refreshSound = updateSound; updateSound();
    }

    inspectorTabs.forEach(function (button) {
      button.onclick = function () { open(button.dataset.inspector); };
    });
    UI.openSoundEditor = function () {
      UI.showTab('seq');
      UI.showWorkspace('sequence');
      open('soundPane');
      inspectorTabs.find(function (tab) { return tab.dataset.inspector === 'soundPane'; }).focus();
    };
    UI.repaintSoundEditor = renderDrawer;
    $('closeInspector').onclick = function () { open(null); toggle.focus({ preventScroll: true }); };
    function isSoundOpen() { return inspectorPanel === 'drawer' || inspectorPanel === 'soundPane'; }
    function paint() {
      if (inspectorPanel === 'detail') renderDetail();
      else if (isSoundOpen()) renderDrawer();
    }
    function paintAvailability() {
      fxPreset.disabled = !ST.isDuplex() || !ST.hasCurrentProject() || !!M.busy;
      paintSoundUndo();
    }
    return { toggle: toggle, open: open, isOpen: function () { return !!inspectorPanel; },
      isSoundOpen: isSoundOpen, paint: paint, paintAvailability: paintAvailability };
  };
})();
