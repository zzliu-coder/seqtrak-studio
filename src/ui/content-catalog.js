(function () {
  'use strict';
  var ST = window.ST, UI = window.UI, M = ST.model, h = UI.h, $ = UI.$;
  var library = window.SeqtrakLibrary, audition = window.SeqtrakLibraryAudition, wifi = window.SeqtrakWifi;
  var pageRoot = $('libraryPage'), pickerRoot = $('libraryPicker');
  var fileInput = $('soundFile'), importing = false, applying = false, playing = '', turn = 0, previousBusy = M.busy;
  var draggedSound, dropTarget;
  var typeNames = { Drum: '鼓', Synth: '合成器', DX: 'DX', Sampler: '采样' };
  var drumCategories = ['Kick', 'Snare', 'Clap', 'Closed HiHat', 'Open HiHat'];
  var categoryNames = {
    Kick: '底鼓', Snare: '军鼓', Rim: '鼓边', Clap: '拍手', Snap: '响指',
    'Closed HiHat': '闭镲', 'Open HiHat': '开镲', 'Shaker / Tambourine': '沙锤与铃鼓', Ride: '叮叮镲',
    Crash: '碎音镲', Tom: '嗵鼓', Bell: '铃音', 'Conga / Bongo': '康加与邦戈鼓', World: '世界乐器', SFX: '音效',
    Bass: '贝斯', 'Synth Lead': '主奏合成音', Piano: '钢琴', Keyboard: '键盘', Organ: '风琴', Pad: '铺底音色',
    Strings: '弦乐', Brass: '铜管', Woodwind: '木管', Guitar: '吉他', Mallet: '槌击乐器', Rhythmic: '节奏音色',
    'Vocal Count': '人声数拍', 'Vocal Phrase / Chant': '人声短句', 'Singing Vocal': '歌声',
    'Robotic Vocal / Effect': '机械人声', Riser: '上升音效', 'Laser / Sci-Fi': '激光与科幻', Impact: '冲击音效',
    'Noise / Distorted Sound': '噪音与失真', 'Ambient / Soundscape': '氛围与声景', Scratch: '刮碟',
    'Nature / Animals': '自然与动物', 'Hit / Stab / Musical Instrument Sound': '乐器短音',
    Percussion: '打击乐', 'Recorded Sound': '录音'
  };
  var searchCategories = Object.fromEntries(Object.entries(categoryNames).map(function ([name, label]) { return [label, name]; }));
  var categoryOrder = Array.from(new Set(library.rows().map(function (row) { return row.category; })));
  var trackNumbers = Array.from({ length: ST.TRACKS.length }, function (_, i) { return i; });

  function button(text, cls, label) {
    var control = h('button', { type: 'button', class: 'btn ' + cls });
    control.textContent = text;
    if (label) control.setAttribute('aria-label', label);
    return control;
  }
  function stopAudition() {
    turn++;
    audition.stop();
    setPlaying('');
  }
  function requestCatalog(force) {
    return library.refresh(force).catch(function (error) { UI.error(error.message); });
  }
  function pickerOpen() { return !pickerRoot.hidden; }
  function paint() {
    if ($('tab-library').classList.contains('on')) page.render();
    if (pickerOpen()) picker.render();
  }

  function paintDevice() {
    if ($('tab-library').classList.contains('on')) page.updateDevice();
    if (pickerOpen()) picker.updateDevice();
  }
  function setPlaying(key) {
    if (playing === key) return;
    var previous = playing;
    playing = key;
    for (var view of [page, picker]) {
      view.paintCard(previous);
      view.paintCard(key);
    }
  }
  async function preview(asset, target) {
    if (playing === asset.key) { stopAudition(); return; }
    var current = ++turn;
    audition.stop();
    setPlaying(asset.key);
    try { await audition.play(asset, target); }
    catch (error) { if (current === turn) UI.error(error.message); }
    finally { if (current === turn) setPlaying(''); }
  }
  async function useAsset(asset, target) {
    if (applying) return;
    stopAudition();
    applying = true;
    paintDevice();
    try {
      var result = await library.apply(asset, target, UI.soundHistory.sound);
      if (pickerOpen()) UI.repaintSoundEditor();
      UI.toast(target.name + ' · ' + result.name);
    } catch (error) { UI.error(error.message); }
    finally { applying = false; paintDevice(); }
  }
  function canApplySound(asset) {
    return !applying && ST.isDuplex() && M.transportKnown && ST.hasCurrentProject() &&
      !M.busy && !M.recording && !M.recordPending && !M.sampling && library.usable(asset);
  }
  function paintDropTarget(target) {
    if (dropTarget === target) return;
    dropTarget?.classList.remove('library-drop-target');
    dropTarget = target;
    dropTarget?.classList.add('library-drop-target');
  }
  function finishSoundDrag() {
    draggedSound = null;
    paintDropTarget(null);
  }
  function soundDestination(element) {
    if (!draggedSound || draggedSound.project !== M.project || !pickerOpen() || !canApplySound(draggedSound.asset)) return null;
    var key = element.closest('#libraryPicker .library-keys:not([hidden]) .library-key');
    var name = element.closest('#grid .grow:not(.hdr) .gname');
    var track = key?.parentElement.dataset.soundTrack ?? name?.parentElement.querySelector('.cell').dataset.track;
    if (track == null) return null;
    var target = library.target(+track, key ? +key.dataset.soundKey : undefined);
    return library.compatible(draggedSound.asset, target) ? { element: key || name, target } : null;
  }
  var sequence = $('sequence');
  sequence.addEventListener('dragover', function (event) {
    var destination = soundDestination(event.target);
    paintDropTarget(destination?.element);
    if (!destination) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  sequence.addEventListener('dragleave', function (event) {
    if (dropTarget?.contains(event.target) && !dropTarget.contains(event.relatedTarget)) paintDropTarget(null);
  });
  sequence.addEventListener('drop', function (event) {
    if (!draggedSound) return;
    var destination = soundDestination(event.target), asset = draggedSound.asset;
    finishSoundDrag();
    if (!destination) return;
    event.preventDefault();
    useAsset(asset, destination.target);
  });

  function build(root, compact) {
    var query = h('input', { type: 'search', placeholder: '搜索名称或标签', 'aria-label': '搜索名称或标签', autocomplete: 'off' });
    var globalSearch = button('全库', 'ghost');
    var favorites = button('收藏', 'ghost library-favorites');
    var refresh = button('刷新素材', 'ghost library-refresh'), upload = button('导入', 'ghost'), download = button('导出', 'ghost');
    var removeSample = button('删除采样', 'ghost');
    removeSample.hidden = true;
    refresh.title = '从机器重新读取素材目录';
    upload.title = '从电脑选择 WAV 或 SYX 文件导入机器';
    var sources = h('div', { class: 'seg library-sources', role: 'group', 'aria-label': '素材来源' });
    var sourceButtons = [['', '全部'], ['factory', '出厂内置'], ['installed', '后来添加']].map(function ([value, label]) {
      var control = button(label, '');
      control.onclick = function () { source = value; resetResults(); };
      sources.appendChild(control);
      return [value, control];
    });

    var nav = h('nav', { class: 'library-nav', 'aria-label': '素材分类' });
    var controls = h('div', { class: 'library-controls' });
    controls.append(query);
    if (!compact) controls.append(globalSearch, sources);
    controls.appendChild(favorites);
    var toolbar = h('div', { class: 'library-toolbar' });
    toolbar.appendChild(controls);
    var content = h('div', { class: 'library-content' });
    var options, optionsTrigger;
    var heading = h('div', { class: 'library-picker-heading' }), destination = h('strong');
    if (compact) {
      options = h('details', { class: 'library-options' });
      optionsTrigger = h('summary', { 'aria-label': '音色选项', title: '音色选项' }, '…');
      var optionsPanel = h('div', { class: 'library-options-panel' });
      var trackType = h('label', { class: 'library-track-type' }, '轨型');
      trackType.appendChild($('trackType'));
      optionsPanel.append(trackType, $('soundSettings'));
      options.append(optionsTrigger, optionsPanel);
      options.onkeydown = function (event) {
        if (event.key !== 'Escape' || !options.open) return;
        event.stopPropagation();
        options.open = false;
        optionsTrigger.focus();
      };
      document.addEventListener('pointerdown', function (event) {
        if (options.open && !options.contains(event.target)) options.open = false;
      });
      heading.append(destination, options);
      content.appendChild(heading);
    } else {
      var transfer = h('div', { class: 'library-transfer' });
      var files = h('div', { class: 'seg library-files', role: 'group', 'aria-label': '素材文件' });
      files.append(upload, download, removeSample);
      transfer.append(refresh, files);
      toolbar.appendChild(transfer);
      root.appendChild(nav);
    }

    var tagsBar = h('div', { class: 'library-tagbar', role: 'group', 'aria-label': '标签筛选' });
    var list = h('ul', { class: 'library-rows', 'aria-label': '素材' });
    var more = h('div', { class: 'library-load-edge', 'aria-hidden': 'true', hidden: '' });
    var empty = h('div', { class: 'library-empty' });
    var results = h('div', { class: 'library-results' });
    results.append(list, empty, more);
    var footer = h('div', { class: 'library-footer' });
    var keys = h('div', { class: 'library-keys', role: 'group', 'aria-label': '目标琴键' });
    var keyButtons = Array.from({ length: 7 }, function (_, key) {
      var control = button(String(key + 1), 'library-key', '琴键 ' + (key + 1));
      if (compact) control.dataset.soundKey = key;
      control.onclick = function () {
        targetKey = key;
        if (compact) UI.run(fixed.kit ? 'selectDrumKitKey' : 'selectSamplerKey', { track: fixed.track, key: key });
        updateDevice();
      };
      keys.appendChild(control);
      return control;
    });
    var apply = button('应用', 'acc');
    var changeTarget = button('', 'acc library-target-menu', '更换目标轨道');
    changeTarget.setAttribute('aria-haspopup', 'menu');
    changeTarget.appendChild(h('span', { class: 'disclosure-chevron', 'aria-hidden': 'true' }));
    var applyGroup = h('div', { class: 'library-apply-group' });
    applyGroup.append(apply);
    if (!compact) applyGroup.append(changeTarget);
    var actions = h('div', { class: 'library-actions' });
    actions.append(keys, applyGroup);
    var live = h('div', { class: 'library-status', role: 'status' });
    var visibleCount = h('span', { class: 'library-count', 'aria-live': 'polite' });
    footer.append(visibleCount, actions);
    content.append(toolbar, tagsBar, live, results, footer);
    root.appendChild(content);

    var saved = !compact && localStorage.getItem('seqtrak-library-directory');
    var [family, category] = saved ? saved.split('|') : ['Drum', 'Kick'];
    if (!Object.hasOwn(typeNames, family)) { family = 'Drum'; category = 'Kick'; }
    var source = '', acrossLibrary = false, onlyFavorites = false, tagFilters = new Map();
    var batchSize = compact ? 12 : 48, limit = batchSize, selected = '', fixed = null;
    var targetTrack = null, shownTrack = null, targetKey = null;
    var resultRows = [], resultTarget, cards = new Map();
    var scrollEdge = new IntersectionObserver(function (entries) {
      if (!entries.some(function (entry) { return entry.isIntersecting; }) || more.hidden) return;
      var start = limit;
      limit += batchSize;
      list.append(...resultRows.slice(start, limit).map(assetCard));
      scrollEdge.unobserve(more);
      more.hidden = limit >= resultRows.length;
      if (!more.hidden) scrollEdge.observe(more);
    }, { root: results, rootMargin: '0px 0px 24px' });

    function resetResults(focus) {
      limit = batchSize;
      results.scrollTop = 0;
      render(focus);
    }
    function selectCategory(type, name, focus) {
      family = type;
      category = name;
      acrossLibrary = false;
      tagFilters.clear();
      if (!compact) {
        targetTrack = null;
        localStorage.setItem('seqtrak-library-directory', family + '|' + category);
      }
      resetResults(focus);
    }
    function toggleTag(label) {
      var tag = label.toLowerCase();
      if (tagFilters.has(tag)) tagFilters.delete(tag);
      else tagFilters.set(tag, label);
      resetResults('tag:' + tag);
    }
    query.oninput = function () {
      if (!query.value.trim()) acrossLibrary = false;
      resetResults();
    };
    globalSearch.onclick = function () { acrossLibrary = !acrossLibrary; tagFilters.clear(); resetResults(); };
    favorites.onclick = function () { onlyFavorites = !onlyFavorites; resetResults(); };
    refresh.onclick = function () { requestCatalog(true); };
    upload.onclick = function () { fileInput.click(); };

    function renderDirectory(catalog) {
      var categories = new Set(catalog.filter(function (row) { return row.type === family; }).map(function (row) { return row.category; }).filter(Boolean));
      var group = Array.from(categories).sort(function (a, b) { return categoryOrder.indexOf(a) - categoryOrder.indexOf(b); });
      nav.replaceChildren(...Object.entries(typeNames).map(function ([type, label]) {
        var open = type === family;
        var section = h('div', { class: 'library-family' });
        var control = button(label, 'library-family-button');
        control.dataset.libraryFocus = 'family:' + type;
        control.setAttribute('aria-expanded', String(open));
        if (open && !category && !acrossLibrary) control.setAttribute('aria-current', 'true');
        control.onclick = function () { selectCategory(type, ''); };
        section.appendChild(control);
        if (open) {
          var children = h('div', { class: 'library-categories' });
          group.forEach(function (name) {
            var child = button(categoryNames[name] || name, 'library-category');
            child.dataset.libraryFocus = 'category:' + name;
            if (category === name && !acrossLibrary) child.setAttribute('aria-current', 'true');
            child.onclick = function () { selectCategory(type, name); };
            children.appendChild(child);
          });
          section.appendChild(children);
        }
        return section;
      }));
    }

    function renderTags(rows) {
      var counts = new Map();
      rows.forEach(function (row) {
        row.tags.forEach(function (label) {
          var tag = label.toLowerCase();
          if (tag === row.category?.toLowerCase()) return;
          var record = counts.get(tag);
          if (record) record.count++;
          else counts.set(tag, { label: label, count: 1 });
        });
      });
      var shown = new Map(tagFilters);
      Array.from(counts).sort(function (a, b) {
        return b[1].count - a[1].count || a[1].label.localeCompare(b[1].label);
      }).slice(0, compact ? 2 : 8).forEach(function ([tag, item]) { shown.set(tag, item.label); });
      var chips = [];
      if (compact && category) {
        var scope = categoryNames[category] || category;
        var clearCategory = button(scope + ' ×', 'library-tag library-tag-active', '清除分类筛选 ' + scope);
        clearCategory.onclick = function () { selectCategory(family, '', 'search'); };
        chips.push(clearCategory);
      }
      shown.forEach(function (label, tag) {
        var active = tagFilters.has(tag);
        var control = button(active ? label + ' ×' : label, 'library-tag', (active ? '清除标签筛选 ' : '筛选标签 ') + label);
        control.setAttribute('aria-pressed', String(active));
        control.dataset.libraryFocus = 'tag:' + tag;
        control.onclick = function () { toggleTag(label); };
        chips.push(control);
      });
      tagsBar.replaceChildren(...chips);
      tagsBar.hidden = !chips.length;
    }

    function controlsFor(asset) {
      var targets = asset ? (fixed ? [fixed] : trackNumbers.map(function (track) { return library.target(track); })
        .filter(function (target) { return library.compatible(asset, target); })) : [];
      var base = targets.find(function (target) { return target.track === targetTrack; }) ||
        targets.find(function (target) { return asset.type === 'Drum' && target.track === drumCategories.indexOf(asset.category); }) ||
        targets.find(function (target) { return target.track === M.selectedTrack; }) || targets[0];
      if (base && base.track !== shownTrack) {
        shownTrack = base.track;
        if (!fixed) targetKey = null;
      }
      var to = base && (targetKey == null ? base : library.target(base.track, targetKey));
      if (!compact) {
        apply.textContent = to ? '应用到 ' + ST.TRACKS[to.track].name : '应用';
        changeTarget.hidden = targets.length < 2;
        changeTarget.disabled = applying;
        changeTarget.onclick = function (event) {
          UI.arrangementEdit.openMenu(event, applyGroup, targets.map(function (target) {
            return { name: ST.TRACKS[target.track].name, current: target.track === to.track, run: function () {
              targetTrack = target.track;
              resultTarget = controlsFor(asset);
              paintCard(selected);
            } };
          }), function () { changeTarget.focus({ preventScroll: true }); }, '应用目标轨道');
        };
      }
      keys.hidden = !to || to.key == null;
      if (compact && to?.key != null) keys.dataset.soundTrack = to.track;
      keyButtons.forEach(function (control, key) { control.setAttribute('aria-pressed', String(to?.key === key)); });
      apply.disabled = !asset || !to || !canApplySound(asset);
      apply.title = asset && to ? asset.name + ' → ' + to.name : '选择目标轨道';
      apply.onclick = asset && to ? function () {
        useAsset(asset, to);
      } : null;
      var exportable = asset && (asset.source === 'installed' || asset.kind === 'sample' && asset.fromDevice);
      download.disabled = !exportable || !ST.isDuplex() || !library.stopped() || !library.usable(asset);
      download.title = exportable ? '导出 ' + asset.name : '选择后来添加的素材或真机录音后可导出';
      download.onclick = exportable ? async function () {
        try {
          if (wifi && !ST.hasUsbMidi()) { UI.downloadFile(await wifi.exportFile(asset)); return; }
          var frames = await ST[asset.kind === 'sample' ? 'exportElement' : 'exportSound'](asset);
          UI.downloadFile(window.SeqtrakContentCatalog.assetFile(frames, asset));
        } catch (error) { UI.error(error.message); }
      } : null;
      var removable = asset?.kind === 'sample' && asset.source === 'installed' && asset.number < 1480 && asset.uuid;
      removeSample.hidden = !removable;
      removeSample.disabled = applying || !ST.hasUsbMidi() || !library.stopped() || !removable || !library.usable(asset);
      removeSample.title = ST.hasUsbMidi() ? '检查工程引用后从真机素材库删除' : '连接 USB 后可删除采样';
      removeSample.onclick = removable ? async function () {
        if (!await UI.confirmAction({
          title: '删除采样「' + asset.name + '」？',
          detail: 'Studio 会先检查真机上的工程。只要有工程还在用它，这份采样就会保留。删除后可用原始文件重新导入。',
          action: '检查引用并删除'
        })) return;
        stopAudition();
        applying = true;
        paintDevice();
        try {
          var { results: [result] } = await ST.deleteSamples({ samples: [{ number: asset.number, uuid: asset.uuid }] });
          if (result.status === 'referenced') UI.toast('工程 ' + result.projects.join('、') + ' 正在使用，采样已保留');
          else if (result.status === 'deleted' || result.status === 'absent') UI.success(result.status === 'deleted' ? '已删除「' + asset.name + '」' : '这份采样已不在真机上');
          else if (result.status === 'replaced') { UI.toast('采样编号已重新分配，请刷新素材'); await requestCatalog(true); }
          else UI.toast('未确认删除，请刷新素材后再查看');
        } catch (error) { UI.error(error.message); }
        finally { applying = false; paintDevice(); }
      } : null;
      return to;
    }

    function paintCard(key) { cards.get(key)?.paint(); }

    function assetCard(row) {
      var item = h('li', { class: 'library-row' });
      var marked = library.favorite(row), target, unavailable;
      var play = button('', 'ghost library-icon library-play');
      play.dataset.libraryFocus = 'play:' + row.key;
      play.onclick = function () { if (unavailable) UI.toast(play.title); else preview(row, target); };
      var select = button('', 'library-name', row.name);
      select.dataset.libraryFocus = 'row:' + row.key;
      function paintState() {
        var chosen = row.key === selected, isPlaying = row.key === playing;
        target = (fixed || chosen) ? resultTarget : library.target(M.selectedTrack);
        if (target && !library.compatible(row, target)) target = null;
        unavailable = !isPlaying && (!library.usable(row) || !audition.canPlay(row, target));
        select.draggable = compact && canApplySound(row);
        select.title = select.draggable ? row.name + ' · 拖到兼容轨道或琴键' : row.name;
        item.classList.toggle('on', chosen);
        if (select.getAttribute('aria-pressed') !== String(chosen)) select.setAttribute('aria-pressed', String(chosen));
        var symbol = isPlaying ? '■' : '▶';
        if (play.textContent !== symbol) {
          play.textContent = symbol;
          play.setAttribute('aria-label', (isPlaying ? '停止 ' : '试听 ') + row.name);
        }
        var hint = unavailable ? (!ST.isDuplex() ? '连接真机后可试听' : !library.stopped() || M.busy ? '停播并等同步结束后可试听' :
          row.source === 'factory' ? '先应用到轨道或琴键，再用真机试听' : '刷新真机素材后可试听') : '';
        if (hint !== play.title) play.title = hint;
        if (unavailable && !play.hasAttribute('aria-disabled')) play.setAttribute('aria-disabled', 'true');
        else if (!unavailable) play.removeAttribute('aria-disabled');
      }
      cards.set(row.key, { row: row, paint: paintState });
      paintState();
      var name = h('strong');
      name.textContent = row.name || '未命名';
      select.appendChild(name);
      if (compact) {
        select.ondragstart = function (event) {
          if (!canApplySound(row)) { event.preventDefault(); return; }
          draggedSound = { asset: row, project: M.project };
          event.dataTransfer.setData('application/x-seqtrak-sound', row.key);
          event.dataTransfer.effectAllowed = 'copy';
        };
        select.ondragend = finishSoundDrag;
      }
      select.onclick = function () {
        if (selected === row.key) return;
        var previous = selected;
        selected = row.key;
        resultTarget = controlsFor(row);
        paintCard(previous);
        paintState();
      };

      var info = h('div', { class: 'library-item-info' });
      var tags = h('div', { class: 'library-tags' });
      if (row.category && (acrossLibrary || !category)) {
        var group = categoryNames[row.category] || row.category;
        var categoryTag = button(group, 'library-tag library-tag-category', '筛选分类 ' + group);
        categoryTag.onclick = function () { selectCategory(row.type, row.category, compact ? 'search' : 'category:' + row.category); };
        tags.appendChild(categoryTag);
      }
      var seen = new Set([row.category?.toLowerCase()]);
      row.tags.filter(function (label) {
        var tag = label.toLowerCase();
        if (seen.has(tag) || tagFilters.has(tag)) return false;
        seen.add(tag);
        return true;
      }).slice(0, 2).forEach(function (label) {
        var filter = button(label, 'library-tag', '筛选标签 ' + label);
        filter.onclick = function () { toggleTag(label); };
        tags.appendChild(filter);
      });
      info.appendChild(select);
      if (tags.childElementCount) info.appendChild(tags);
      if (row.pack) {
        var pack = h('small', { class: 'library-pack' });
        pack.textContent = row.pack;
        info.appendChild(pack);
      }
      var star = button(marked ? '★' : '☆', 'ghost library-icon library-star', (marked ? '取消收藏 ' : '收藏 ') + row.name);
      star.dataset.libraryFocus = 'favorite:' + row.key;
      star.setAttribute('aria-pressed', String(marked));
      star.onclick = function () { library.toggleFavorite(row); };
      item.append(play, info, star);
      return item;
    }

    function render(focus) {
      var focused = focus || root.contains(document.activeElement) && document.activeElement.dataset.libraryFocus;
      var catalog = library.rows();
      var hasQuery = !!query.value.trim();
      globalSearch.hidden = !hasQuery;
      globalSearch.setAttribute('aria-pressed', String(acrossLibrary));
      favorites.setAttribute('aria-pressed', String(onlyFavorites));
      sourceButtons.forEach(function ([value, control]) { control.setAttribute('aria-pressed', String(source === value)); });
      if (!compact) renderDirectory(catalog);
      var scoped = catalog.filter(function (asset) {
        return (fixed ? library.compatible(asset, fixed) : acrossLibrary || asset.type === family) &&
          (acrossLibrary || !category || asset.category === category) && (!source || asset.source === source) &&
          (!onlyFavorites || library.favorite(asset));
      });
      var search = query.value.replace(/[^\s]+/g, function (word) { return searchCategories[word] || word; });
      var candidates = library.search(scoped, search);
      renderTags(candidates);
      var activeTags = Array.from(tagFilters.keys());
      var rows = candidates.filter(function (asset) {
        return activeTags.every(function (tag) {
          return asset.tags.some(function (label) { return label.toLowerCase() === tag; });
        });
      });
      var visible = rows.slice(0, limit);
      var asset = visible.find(function (row) { return row.key === selected; }) || visible[0];
      selected = asset?.key || '';
      resultTarget = controlsFor(asset);
      destination.textContent = fixed ? ST.TRACKS[fixed.track].name : '';
      actions.hidden = !asset;
      footer.hidden = !asset;
      visibleCount.textContent = compact ? '' : rows.length + ' 个';
      visibleCount.hidden = compact;
      list.hidden = !asset;
      cards.clear();
      list.replaceChildren(...visible.map(assetCard));
      resultRows = rows;
      scrollEdge.unobserve(more);
      more.hidden = visible.length >= rows.length;
      if (!more.hidden) scrollEdge.observe(more);
      if (focused) {
        var next = root.querySelector('[data-library-focus="' + CSS.escape(focused) + '"]');
        (next && !next.disabled ? next : query).focus({ preventScroll: true });
      }
      paintTransfer();
    }

    function paintTransfer() {
      empty.hidden = cards.size > 0 || library.loading();
      empty.textContent = source === 'installed' && !library.ready() ?
        (ST.isDuplex() ? '停播后可刷新素材' : '连接后可读取真机素材') :
        onlyFavorites ? '这里还没有符合条件的收藏' : '没有符合条件的素材';
      var canRead = ST.isDuplex() && library.stopped();
      refresh.disabled = !canRead || library.loading();
      upload.disabled = !canRead || importing || (!ST.hasUsbMidi() && !wifi);
      live.textContent = library.loading() && !cards.size ? '正在读取真机素材…' : '';
    }

    function updateDevice() {
      resultTarget = controlsFor(cards.get(selected)?.row);
      cards.forEach(function (card) { card.paint(); });
      paintTransfer();
    }

    query.dataset.libraryFocus = 'search';
    return { render, paintCard, updateDevice, close: function () { if (options) options.open = false; }, open: function (target, reopening) {
      var changed = fixed?.track !== target.track || fixed?.project !== target.project || fixed?.type !== target.type || fixed?.kit !== target.kit;
      if (changed) {
        options.open = false;
        family = target.type;
        category = target.type === 'Drum' ? drumCategories[target.track] || '' : '';
        tagFilters.clear();
        query.value = '';
        selected = '';
        onlyFavorites = false;
      }
      if (!reopening && !changed && fixed.key === target.key) return;
      fixed = target;
      targetTrack = target.track;
      targetKey = target.key ?? null;
      if (changed) resetResults();
      else if (reopening) render();
      else updateDevice();
    } };
  }

  var page = build(pageRoot, false), picker = build(pickerRoot, true);
  UI.openLibraryPicker = function (track, key) {
    var reopening = !pickerOpen();
    pickerRoot.hidden = false;
    picker.open(library.target(track, key), reopening);
    if (reopening) requestCatalog(false);
  };
  UI.closeLibraryPicker = function () {
    if (!pickerOpen()) return;
    finishSoundDrag();
    stopAudition();
    picker.close();
    pickerRoot.hidden = true;
  };
  window.addEventListener('ui-tab', function (event) {
    if (event.detail !== 'seq') UI.closeLibraryPicker();
    stopAudition();
    if (event.detail === 'library') { page.render(); requestCatalog(false); }
  });
  library.on(paint);
  audition.factoryReady.then(paintDevice);
  ST.on(function (event) {
    var visible = $('tab-library').classList.contains('on') || pickerOpen();
    if (event.type === 'progress') {
      if (M.busy === previousBusy) return;
      previousBusy = M.busy;
      if (!library.loading()) paintDevice();
      return;
    }
    if (event.type === 'ports') {
      finishSoundDrag();
      if (visible) requestCatalog(false);
      paintDevice();
    }
    if (event.type === 'change' &&
        ['playing', 'recording', 'sampling', 'sound', 'kitSound', 'selectedTrack', 'trackType', 'project', 'samplerKey', 'drumKitKey'].includes(event.what)) {
      if (event.what === 'project' || event.what === 'trackType') finishSoundDrag();
      if (pickerOpen() && ['project', 'trackType', 'selectedTrack', 'samplerKey', 'drumKitKey'].includes(event.what)) UI.repaintSoundEditor();
      if (visible && ['playing', 'recording', 'sampling'].includes(event.what)) requestCatalog(false);
      paintDevice();
    }
  });
  fileInput.onchange = async function () {
    var file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    importing = true;
    stopAudition();
    paintDevice();
    try {
      var wav = /\.wav$/i.test(file.name);
      if (!wav && !/\.syx$/i.test(file.name)) throw new Error('请选择 WAV 或 SYX 文件');
      var result = ST.hasUsbMidi() ?
        await ST[wav ? 'importSampleWav' : 'importSoundSyx'](new Uint8Array(await file.arrayBuffer()), file.name) :
        await wifi.importFile(file, wav);
      library.invalidate(wav ? result : undefined);
      await requestCatalog(true);
      UI.success((wav ? '采样 ' : '音色 ') + result.number + ' 已导入');
    } catch (error) { UI.error(error.message); }
    finally { importing = false; paintDevice(); }
  };
})();
