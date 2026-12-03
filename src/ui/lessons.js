/* The lesson observes the same project, track selection and playback clock as the editor. */
(function () {
  'use strict';
  const ST = window.ST, UI = window.UI, M = ST.model, $ = UI.$, h = UI.h;
  const { chapters, scenes, mix } = UI.lessonScore;
  const comparisons = {
    straight: '听直拍', longBass: '听长低音', singleChord: '听单音',
    still: '听原来的音色', dry: '听没加混响的版本', unmixed: '听调之前的版本'
  };
  const steps = chapters.flatMap(chapter => chapter.steps);
  const scoreOrder = [...steps].sort((a,b) => a.id-b.id);
  const guide = $('learnMachine'), nav = $('stepper'), lesson = $('lesson'), monitor = $('lessonMonitor');
  const panelWrap = $('machineWrap'), largePanel = $('lessonPanelLarge'), panelModes = [...document.querySelectorAll('[data-panel-mode]')];
  const fxHint = h('p',{ class:'lesson-fx-hint',role:'status',hidden:true });
  const storage = 'seqtrak-studio-lesson-v3';
  let index = 0, actionIndex = 0, page = 0, applying = false, reading = false, audition = null, highPass = false, frame = 0, lastHead = '', liveScroll = 0;
  try {
    const saved = JSON.parse(localStorage.getItem(storage));
    const id = saved?.lessonId ?? saved?.lesson ?? (Number(localStorage.getItem('seqtrak-studio-lesson-v2')) || 0);
    index = steps.findIndex(step => step.id === id);
    actionIndex = saved?.lessonId != null || id !== 0 ? saved?.action ?? 0 : 0;
  } catch (_) {}
  index = Math.min(steps.length - 1, Math.max(0,index));

  const button = (label, cls, action, attrs) => h('button', { type:'button', class:cls, onclick:action, ...attrs }, label);
  function navigate(next, action = 0) {
    if (applying || next < 0 || next >= steps.length) return;
    UI.lessonAudio.stop();
    index = next; page = 0; actionIndex = action;
    render();
  }
  function instructions() {
    return UI.lessonWalkthrough[steps[index].id];
  }
  function activeInstruction() {
    const actions = instructions();
    return actions[Math.min(actionIndex,actions.length-1)];
  }
  function renderDiagrams() {
    if (!$('tab-machine').classList.contains('on')) return;
    const action = activeInstruction();
    UI.drawLessonPanel($('lessonDiagram'),action);
    if (!largePanel.hidden) UI.drawLessonPanel(largePanel,{...action,viewport:'full'});
  }
  function showPanel(mode) {
    const teaching = mode === 'lesson';
    const wasTeaching = !largePanel.hidden;
    if (teaching && !wasTeaching) liveScroll = panelWrap.scrollLeft;
    panelWrap.classList.toggle('teaching',teaching);
    $('machine').inert = teaching || !!M.busy;
    largePanel.hidden = !teaching;
    panelModes.forEach(control => {
      const selected = control.dataset.panelMode === mode;
      control.classList.toggle('on',selected);
      control.setAttribute('aria-pressed',String(selected));
    });
    $('lessonPanelToggle').textContent = teaching ? '返回真机' : '放大教学图';
    renderDiagrams();
    if (teaching && panelWrap.scrollWidth > panelWrap.clientWidth) {
      const control = $('hw-'+activeInstruction().controls[0]);
      if (control) {
        const target = control.getBoundingClientRect(), bounds = panelWrap.getBoundingClientRect();
        panelWrap.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
      }
    } else if (wasTeaching) panelWrap.scrollLeft = liveScroll;
  }
  panelModes.forEach(control => control.onclick = () => showPanel(control.dataset.panelMode));
  function read() {
    reading = true; paintActions(); renderMonitor();
    return ST.readProjectSynth({}).catch(error => UI.error(error.message)).finally(() => {
      reading = false; paintActions(); renderMonitor();
    });
  }
  async function apply() {
    const step = steps[index], online = ST.isConnected(), project = M.project, p = step.pattern ?? 0;
    if (online && (M.playing || M.recording || M.recordPending || M.sampling)) {
      UI.toast('先停播，再应用到工程'); return;
    }
    if (step.song) {
      const rows = scenes.map(scene => ({
        length:scene.length, patterns:ST.TRACKS.map(() => scene.p),
        muted:ST.TRACKS.map((_,track) => scene.mute.includes(track)), flags:0
      }));
      UI.previewArrangementRows(rows);
      return;
    }
    const pr = ST.project();
    const incompatible = (step.rows || []).find(row => row.hits ? !ST.isDrum(row.track) : !ST.isNote(row.track));
    if (incompatible) {
      UI.toast(ST.TRACKS[incompatible.track].name + ' 的轨型与示例不同。可以继续手动练习。'); return;
    }
    if (online && (step.rows || step.details) && !(pr.drumLoaded && pr.synthLoaded)) {
      UI.toast('先读取真机工程，再应用这一步'); return;
    }
    if (!step.rows && step.details?.some(([track,s]) => !(s in pr.drum[track][p]))) {
      UI.toast('先把这一格的鼓点放进去'); return;
    }
    applying = true; paintActions();
    try {
      const device = { _local: !online };
      for (const [method, args] of step.commands || []) await ST[method]({ ...args, ...device });
      for (const row of step.rows || []) {
        if (M.project !== project || ST.isConnected() !== online) throw new Error('工程或连接已切换');
        const track = row.track;
        if (M.tracks[track].pattern !== p) await ST.setPattern({ track, pattern:p, ...device });
        // Keep notes already placed by the musician in the target pattern.
        const length = Math.max(pr.len[track][p],row.length || 16);
        if (row.hits) {
          if (length > pr.len[track][p]) await ST.setPatternLength({ track, pattern:p, length, ...device });
          const missing = row.hits.filter(note => !(note.step in pr.drum[track][p]));
          if (missing.length) await ST.setDrumSteps({ track, pattern:p, steps:missing, ...device });
        } else {
          const current = pr.notes[track][p] || [];
          const notes = row.notes.filter(note => !current.some(n => n.step === note.step && n.note === note.note));
          if (notes.length || length > pr.len[track][p]) await ST.setSynthNotes({ track, pattern:p, length, notes, ...device });
        }
      }
      for (const [track,s,field,value] of step.details || []) {
        if (M.project !== project || ST.isConnected() !== online) throw new Error('工程或连接已切换');
        if (M.tracks[track].pattern !== p) await ST.setPattern({ track, pattern:p, ...device });
        await ST.setDrumStepDetail({ track, step:s, field, value, ...device });
      }
      const target = step.rows?.[0]?.track ?? step.details?.[0]?.[0];
      if (target != null && M.project === project) ST.selectTrack({ track:target, ...device });
      UI.success(online ? '已应用本课到练习工程 ' + (project + 1) : '已加到网页工程');
    } catch (error) { UI.error(error.message); }
    finally { applying = false; paintActions(); renderMonitor(); }
  }

  function startListening(variant = 'lesson') {
    if (audition?.variant === variant) { UI.lessonAudio.stop(); return; }
    if (M.playing) { UI.toast('先停一下正在播放的工程，再试听'); return; }
    const step = steps[index], whole = step.song || variant === 'song';
    const example = step.examples?.[variant];
    const lessons = whole ? scoreOrder : steps.slice(0,index+1);
    const pattern = [0,1,2].map(p => {
      const content = lessons.filter(lesson => (lesson.pattern ?? 0) === p);
      return { p, rows:content.flatMap(lesson => lesson.rows || []), details:content.flatMap(lesson => lesson.details || []) };
    });
    if (!whole && step.compare === 'longBass') {
      pattern[0].rows = pattern[0].rows.filter(row => [0,7].includes(row.track));
      if (variant === 'longBass') {
        const bass = pattern[0].rows.find(row => row.track === 7);
        const gates = [6,2,5,3];
        pattern[0].rows = pattern[0].rows.map(row => row !== bass ? row : {
          ...row, notes:row.notes.map((note,i) => ({...note, gate:gates[i]*120}))
        });
      }
    }
    if (variant === 'singleChord') {
      pattern[0].rows = pattern[0].rows.map(row => row.track !== 8 ? row : {
        ...row, notes:row.notes.filter(note => note.note !== 57 && note.note !== 60)
      });
    }
    const sections = whole ? scenes.map(scene => ({
      ...pattern[scene.p], ...scene, rows:pattern[scene.p].rows.filter(row => !scene.mute.includes(row.track))
    })) : example ? [{ p:0, details:[], length:example.length ?? 32, rows:example.rows }] :
      [{ ...pattern[step.pattern ?? 0], length:32 }];
    UI.lessonAudio.play(sections, {
      swing:!example && variant !== 'straight' && lessons.some(lesson => lesson.compare === 'straight') ? 16 : 0,
      fx:variant !== 'dry' && lessons.some(lesson => lesson.listen === 'fx'),
      motion:variant !== 'still' && lessons.some(lesson => lesson.listen === 'motion'),
      mix:variant !== 'unmixed' && lessons.some(lesson => lesson.listen === 'mix') ? mix : [],
      end() {
        audition = null; highPass = false; lastHead = '';
        if (variant === 'song' || example) renderMonitor();
        paintActions(); paintHead();
      },
      step(count) {
        let position = count, scene = 0;
        while (scene < sections.length - 1 && position >= sections[scene].length) {
          position -= sections[scene++].length;
        }
        const started = !audition, cue = step.perform && scene === 3 && position >= 12;
        const changed = started || audition.scene !== scene || audition.cue !== cue;
        audition = { variant, whole, scene, position, cue };
        if (started && (variant === 'song' || example)) renderMonitor();
        if (changed) paintActions();
        paintHead();
      }
    }).catch(error => UI.error(error.message));
  }

  function targets(step) {
    return step.rows?.map(row => row.track) || [...new Set(step.details?.map(d => d[0]) || step.focus || [])];
  }
  function renderMonitor() {
    const step = steps[index], project = ST.project(), connected = ST.isConnected();
    const loaded = project.drumLoaded && project.synthLoaded;
    const bar = h('div',{ class:'lesson-monitor-bar' });
    const showingSong = step.song || audition?.whole;
    const heading = h('span',{ class:'lbl' },showingSong ? '示例段落' : '工程音序');
    bar.append(heading);
    if (showingSong) {
      if (step.song) bar.append(button('打开编排', 'machine-tool', () => {
        UI.showTab('seq'); UI.showWorkspace('arrangement');
      }));
      const current = connected ? project.song || [] : UI.arrangementRows();
      const strip = h('ol',{ class:'lesson-scenes', 'aria-label':'示例段落' });
      const actual = h('ol',{ class:'lesson-scenes lesson-scenes-live', 'aria-label':'当前工程段落' });
      scenes.forEach((scene, i) => strip.append(h('li',{ 'data-example-scene':i },
        '<b>' + scene.title + '</b><span>' + UI.PAT[scene.p] + ' · ' + scene.length/16 + ' 小节</span>')));
      current.forEach((scene,i) => {
        const pattern = scene.patterns.every(p => p === scene.patterns[0]) ? UI.PAT[scene.patterns[0]] : '混合';
        actual.append(h('li',{ 'data-live-scene':i },'<b>' + (i+1) + '</b><span>' + pattern + ' · ' + (scene.length ? scene.length/16 + ' 小节' : '自动') + '</span>'));
      });
      monitor.replaceChildren(bar,strip);
      if (step.song) {
        monitor.append(h('p',{ class:'lesson-caption' },current.length ? '当前工程的段落' : '当前工程还没有编排'));
        if (current.length) monitor.append(actual);
      }
      lastHead = ''; paintHead();
      return;
    }
    const example = activeInstruction().preview;
    const focusTrack = example?.track;
    const trackIds = [...new Set([...targets(step),...(focusTrack == null ? [] : [focusTrack]),M.selectedTrack])].sort((a,b) => a-b);
    const pages = Math.max(step.pages || 1,...trackIds.map(t => Math.ceil(UI.len(t)/16)));
    page = Math.min(page,pages-1);
    if (pages > 1) {
      const seg = h('div',{ class:'seg lesson-pages', 'aria-label':'音序页' });
      for (let i=0;i<pages;i++) seg.append(button(String(i+1),i===page?'on':'',() => { page=i; renderMonitor(); monitor.querySelector('.lesson-pages button.on')?.focus({preventScroll:true}); },{ 'aria-pressed':String(i===page) }));
      bar.append(seg);
    }
    if (ST.isDuplex() && M.masterFxConfirmed && step.listen === 'fx') {
      const fxPage = ST.fxPage();
      bar.append(h('span',{class:'lesson-readout'},(M.masterFx ? 'MASTER' : 'SINGLE') + (fxPage == null ? '' : ' · 第 ' + (fxPage+1) + ' 页')));
    }
    if (connected && step.listen === 'mix' && M.mode === 1) {
      const value = ST.mixer.value(M.selectedTrack);
      if (value != null) bar.append(h('span',{class:'lesson-readout'},ST.mixer.controls[ST.mixer.selected].label + ' ' + value));
    }
    if (connected && step.listen === 'motion' && M.tracks[9].cc[74] != null) {
      bar.append(h('span',{class:'lesson-readout'},'FILTER ' + M.tracks[9].cc[74]));
    }
    const offset = page*16;
    const scroller = h('div',{ class:'lesson-grid-scroll', tabindex:0, 'aria-label':'当前工程音序' });
    const previousScroll = monitor.querySelector('.lesson-grid-scroll')?.scrollLeft ?? 0;
    const grid = h('div',{ class:'lesson-grid' });
    grid.append(h('span'));
    for (let s=0;s<16;s++) grid.append(h('span',{class:'lesson-count'},s%4===0 ? String(offset+s+1) : '·'));
    for (const t of trackIds) {
      const p = M.tracks[t].pattern, name = ST.TRACKS[t].name, kit = ST.isDrumKit(t), drum = ST.isDrum(t);
      const exampleRows = step.id === 17 ? step.examples[p === 1 ? 'extra' : 'original'].rows : step.rows;
      const wanted = (example?.pattern ?? step.pattern ?? 0) === p && t === focusTrack ? exampleRows?.find(row => row.track===t) : null;
      const target = new Set((wanted?.hits || wanted?.notes || [])
        .filter(event => !example?.steps || example.steps.includes(event.step+1)).map(event => event.step));
      const notes = project.notes[t][p] || [];
      const lead = h('span',{class:'lesson-track' + (t===M.selectedTrack ? ' on' : '')},name + '<i>' + UI.PAT[p] + '</i>');
      if (M.tracks[t].muted || M.solo >= 0 && M.solo !== t) lead.classList.add('muted');
      grid.append(lead);
      for (let s=offset;s<offset+16;s++) {
        const here = drum ? [] : notes.filter(note => note.step===s);
        const out = s >= UI.len(t), known = !connected || (drum ? project.drumLoaded : project.synthLoaded);
        const on = known && (drum ? s in project.drum[t][p] : here.length > 0);
        const missing = known && target.has(s) && (drum ? !on : wanted?.notes.some(event => event.step===s && !here.some(note => note.note===event.note)));
        const css = 'cell ' + (drum || kit ? 'drum' : 'syn') + (on?' on':'') + (kit?' kit':'') + (out && !missing?' out':'') + (missing ? ' target' : '');
        const detail = drum ? project.drumDetails[t][p][s] : null;
        const expected = wanted?.notes?.filter(event => event.step===s) || [];
        const label = here.map(note => ST.noteName(note.note)).join('、');
        const suggestion = expected.map(note => t === 10 ? '琴键 ' + (ST.SAMPLER_NOTES.indexOf(note.note)+1) : ST.noteName(note.note)).join('、');
        const attributes = [];
        if (detail?.microTiming) attributes.push((detail.microTiming > 0 ? '+' : '') + detail.microTiming + ' tick');
        if (detail?.probability) attributes.push('概率 ' + (8-detail.probability) + '/8');
        if (UI.hasDrumLocks(detail)) attributes.push('参数锁');
        const title = [name + ' ' + UI.PAT[p], '第 ' + (s+1) + ' 格', label, ...attributes, missing ? '示例' + (suggestion ? ' ' + suggestion : '') : ''].filter(Boolean).join(' · ');
        const pitches = on ? here : missing ? expected : [];
        const text = drum || !pitches.length ? '' : kit ? String(pitches.length) :
          t === 10 ? String(ST.SAMPLER_NOTES.indexOf(pitches[0].note)+1) :
          ST.noteName(pitches[0].note).replace(/-?\d+$/,'') + (pitches.length>1?'<small>+' + (pitches.length-1) + '</small>':'');
        const cell = h('span',{ class:css, title, 'aria-label':title, 'data-lamp':known && !out?UI.panelRules.stepLamp(t,s,here):'', 'data-track':t, 'data-step':s, 'data-length':UI.len(t) },text);
        if (drum && detail?.substep) cell.append(h('small',null,'×' + [1,2,3,3,4][detail.substep]));
        if (drum && on && !out) cell.append(h('i',{class:'v',style:'width:' + Math.round(project.drum[t][p][s]/127*100) + '%'}));
        grid.append(cell);
      }
    }
    scroller.append(grid);
    monitor.replaceChildren(bar,scroller); scroller.scrollLeft = previousScroll;
    const heard = step.examples?.[audition?.variant];
    if (heard) {
      const strip = h('div',{class:'lesson-example-steps',role:'img','aria-label':'示例试听的鼓点'});
      const hits = heard.rows[0].hits;
      for (let s=0; s<(heard.length ?? 16); s++) {
        strip.append(h('span',{'data-preview-step':s,class:hits.some(note => note.step === s) ? 'on' : ''},
          (s % 4 === 0 ? String(s/4+1) : '·')));
      }
      const playingExample = h('div',{class:'lesson-example-strip'});
      playingExample.append(h('p',{class:'lesson-caption'},'正在试听 · ' + heard.label.slice(1)),strip);
      monitor.prepend(playingExample);
    }
    if (connected && !loaded) monitor.append(h('p',{class:'lesson-caption'},reading ? '正在读回真机音序…' : '点「从机器读取」，就能在这里看见真机里的音序。'));
    else if (example?.track != null && example.pattern !== M.tracks[focusTrack].pattern && (step.rows || step.id === 17)) {
      monitor.append(h('p',{class:'lesson-caption'},'这一步请先把 ' + ST.TRACKS[focusTrack].name + ' 切到 ' + UI.PAT[example.pattern]));
    } else if (grid.querySelector('.target')) {
      monitor.append(h('p',{class:'lesson-caption'}, focusTrack != null && ST.isDrum(focusTrack) ? '照着虚线提示，把鼓点放进还空着的格子。' : '虚线圈着要放音的格子。想看音拖了多长，打开钢琴卷帘。'));
    }
    lastHead = ''; paintHead();
  }

  function paintHead() {
    const live = M.playing ? UI.stepNow() : -1;
    const signature = [live,M.scene,M.mode,audition?.scene,audition?.position].join(':');
    if (signature === lastHead) return;
    lastHead = signature;
    monitor.querySelectorAll('.cell').forEach(cell => {
      cell.classList.toggle('ph',live >= 0 && Number(cell.dataset.step) === live % Number(cell.dataset.length));
    });
    monitor.querySelectorAll('[data-preview-step]').forEach(cell => {
      cell.classList.toggle('ph',Number(cell.dataset.previewStep) === audition?.position % 16);
    });
    monitor.querySelectorAll('[data-example-scene]').forEach(s => {
      const i = Number(s.dataset.exampleScene), active = audition?.whole && i===audition.scene;
      s.classList.toggle('on',active);
      s.style.setProperty('--scene-progress',active ? Math.max(0,Math.min(100,(audition.position+1)/scenes[i].length*100))+'%' : '0%');
    });
    monitor.querySelectorAll('[data-live-scene]').forEach(s => s.classList.toggle('on',M.mode===2 && Number(s.dataset.liveScene)===M.scene));
  }

  function paintActions() {
    const applyButton = $('lessonApply'), readButton = $('lessonRead'), tap = $('lessonTap');
    const expectedScope = activeInstruction().fxScope;
    const actualScope = M.masterFx ? 'master' : 'single';
    const hint = expectedScope && expectedScope !== actualScope && ST.isDuplex() && M.masterFxConfirmed
      ? '把真机拨到 ' + expectedScope.toUpperCase() : '';
    if (fxHint.textContent !== hint) {
      fxHint.textContent = hint;
      fxHint.hidden = !hint;
    }
    if (applyButton) {
      applyButton.hidden = steps[index].id === 0 && actionIndex < instructions().length - 1;
      applyButton.disabled = applying || reading || !!M.busy || ST.isConnected() && (!ST.isDuplex() || !ST.hasCurrentProject());
      applyButton.textContent = applying ? '应用中…' : steps[index].song ? '预览课程编排' :
        ST.isConnected() ? '应用到工程 ' + (M.project+1) : '加到网页工程';
      applyButton.title = steps[index].song ? '在编排页预览课程段落，确认后可应用到真机' :
        '把这节课的例子加进去，已有的同格鼓点和同音高的音符会保留';
    }
    if (readButton) readButton.paintReadState(reading || applying);
    lesson.querySelectorAll('[data-lesson-listen]').forEach(control => {
      const active = audition?.variant === control.dataset.lessonListen;
      control.setAttribute('aria-pressed',String(active));
      control.classList.toggle('on',active);
      control.textContent = active ? '停止试听' : control.dataset.label;
    });
    const filter = $('lessonHighPass');
    if (filter) {
      filter.disabled = !audition;
      filter.setAttribute('aria-pressed',String(highPass));
      filter.classList.toggle('on',highPass);
    }
    if (tap) {
      tap.disabled = !audition;
      tap.classList.toggle('on',!!audition?.cue);
    }
    nav.querySelectorAll('button').forEach(control => { control.disabled=applying; });
    if ($('lessonNext')) $('lessonNext').disabled = applying || index===steps.length-1;
    if ($('lessonPrev')) $('lessonPrev').disabled = applying || index===0;
    lesson.querySelectorAll('.lesson-action-nav button,.lesson-action-next').forEach(control => { control.disabled = applying; });
  }
  function renderInstruction() {
    const list = instructions();
    actionIndex = Math.max(0,Math.min(actionIndex,list.length-1));
    const action = list[actionIndex], final = actionIndex === list.length - 1;
    const chooser = h('div',{ class:'lesson-action-nav', role:'group', 'aria-label':'本课操作' });
    list.forEach((_,i) => chooser.append(button(String(i+1),i===actionIndex?'on':'',() => {
      actionIndex=i; renderInstruction(); chooserFocus(i);
    },{ 'aria-label':'操作 '+(i+1), 'aria-current':i===actionIndex?'step':'false' })));
    function chooserFocus(i) {
      lesson.querySelectorAll('.lesson-action-nav button')[i]?.focus({ preventScroll:true });
    }
    const advance = button(final ? '下一课' : '下一步','btn lesson-action-next',() => {
      if (final) { navigate(index+1); $('lessonInstructionTitle').focus({ preventScroll:true }); }
      else { actionIndex++; renderInstruction(); lesson.querySelector('.lesson-action-next')?.focus({ preventScroll:true }); }
    });
    advance.hidden = final && index===steps.length-1;
    const text = h('p',{ class:'lesson-action-text', 'aria-live':'polite' });
    text.textContent = action.action;
    const links = h('div',{class:'lesson-instruction-links'});
    if (action.exercise) links.append(button(action.exercise,'machine-tool',() => UI.openLessonReference(action.exercise)));
    if (action.editor) links.append(button('打开音序','machine-tool',() => { UI.showTab('seq'); UI.showWorkspace('sequence'); }));
    links.append(advance);
    $('lessonInstruction').replaceChildren(chooser,text,fxHint,links);
    const step = steps[index];
    const examples = $('lessonStepExamples');
    if (examples) {
      if (audition && !audition.whole && !action.listens?.includes(audition.variant)) UI.lessonAudio.stop();
      examples.replaceChildren(...(action.listens ?? []).map((variant,i) =>
        listeningButton(step.examples[variant].label,variant,i ? 'lessonCompare' : 'lessonListen')));
    }
    $('lessonOutcome').textContent = action.expect;
    $('lessonOutcome').hidden = !action.expect;
    try { localStorage.setItem(storage,JSON.stringify({lessonId:step.id,action:actionIndex})); } catch (_) {}
    if (action.preview?.steps?.length) page = action.preview.page ?? Math.floor((action.preview.steps[0]-1)/16);
    renderDiagrams(); renderMonitor(); paintActions();
  }
  function listeningButton(label, variant, id) {
    return button(label,'btn ghost',() => startListening(variant),{
      id, 'data-lesson-listen':variant, 'data-label':label, 'aria-pressed':'false', title:'用网页自带的声音试听'
    });
  }
  UI.openCourseLesson = (id, action = 0) => {
    const next = steps.findIndex(step => step.id === id);
    if (next < 0 || applying) return;
    navigate(next, action);
    $('lessonInstructionTitle').focus();
  };

  function render() {
    let start = 0;
    nav.replaceChildren(...chapters.map(chapter => {
      const first = start; start += chapter.steps.length;
      const active = index>=first && index<start;
      const tab = button(chapter.title,'machine-tool'+(active?' on':''),() => navigate(first),active ? {'aria-current':'step'} : {});
      return tab;
    }));
    const step = steps[index], top = h('div',{ class:'lesson-step-top' });
    const title = h('h3',{id:'lessonInstructionTitle',tabindex:'-1'},step.title);
    const arrows = h('div',{class:'seg lesson-arrows'});
    arrows.append(
      button('‹','',() => { navigate(index-1); ($('lessonPrev').disabled ? $('lessonNext') : $('lessonPrev')).focus({preventScroll:true}); },{id:'lessonPrev','aria-label':'上一课'}),
      button('下一课','next',() => { navigate(index+1); ($('lessonNext').disabled ? $('lessonListen') : $('lessonNext'))?.focus({preventScroll:true}); },{id:'lessonNext','aria-label':'下一课'})
    );
    top.append(title,arrows);
    const watch = button(largePanel.hidden ? '放大教学图' : '返回真机','machine-tool',() => {
      showPanel(largePanel.hidden ? 'lesson' : 'live');
      const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
      panelWrap.scrollIntoView({ block:'center', behavior });
      panelModes.find(control => control.getAttribute('aria-pressed') === 'true').focus({ preventScroll:true });
    },{id:'lessonPanelToggle','aria-controls':'machineWrap'});
    const audio = h('div',{class:'lesson-actions lesson-listening',role:'group','aria-label':'示例试听'});
    if (index === 0) audio.append(listeningButton('先听整首','song','lessonListenSong'));
    if (step.examples) audio.append(h('div',{id:'lessonStepExamples',class:'lesson-step-examples'}));
    else audio.append(listeningButton(step.song ? '试听整首' : '试听本课','lesson','lessonListen'));
    if (step.compare) audio.append(listeningButton(comparisons[step.compare],step.compare,'lessonCompare'));
    if (step.listen === 'fx') audio.append(button('整曲高通','btn ghost lesson-tap',() => {
      highPass = !highPass; UI.lessonAudio.highPass(highPass); paintActions();
    },{id:'lessonHighPass','aria-pressed':'false'}));
    if (step.perform) audio.append(button('敲一下','btn ghost lesson-tap',() => UI.lessonAudio.tap(),{id:'lessonTap'}));
    const actions = h('div',{ class:'lesson-actions' });
    if (step.rows || step.details || step.commands || step.song && !step.perform) actions.append(button('应用','btn',apply,{id:'lessonApply'}));
    actions.append(UI.machineReadButton('lessonRead','在下方网格里查看真机的音序',read));
    const instruction = h('div',{id:'lessonInstruction',class:'lesson-instruction'});
    const hear = h('p',{class:'lesson-hear'},step.hear);
    lesson.replaceChildren(top,h('p',{class:'lesson-goal'},step.goal),instruction,audio,watch,actions);
    if (step.id !== 0) audio.before(hear);
    renderInstruction();
  }
  window.addEventListener('ui-tab',event => {
    if (event.detail !== 'machine') UI.lessonAudio.stop();
    renderDiagrams();
    if (event.detail === 'machine') { renderMonitor(); paintActions(); }
  });
  window.addEventListener('machine-page',event => { page = event.detail; renderMonitor(); });
  ST.on(event => {
    if (event.type === 'progress' || event.type === 'ports') paintActions();
    if (event.type !== 'change' || frame) return;
    if (event.what === 'playing' && M.playing && audition) UI.lessonAudio.stop();
    frame = requestAnimationFrame(() => { frame = 0; if (guide.closest('.tab.on')) { renderMonitor(); paintActions(); } });
  });
  UI.onFrame(() => { if (guide.closest('.tab.on') && (M.playing || lastHead)) paintHead(); });
  render();
})();
