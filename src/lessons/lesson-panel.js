/* Use the machine artwork for each demonstration. The live panel keeps its own controls. */
(function () {
  'use strict';
  const SVG = 'http://www.w3.org/2000/svg';
  const colors = { drum:'var(--yel)', locked:'var(--lock-light)', note:'var(--note-light)',
    scene:'#f5f4ee', 'scene-current':'var(--lock-light)', 'scene-repeat':'var(--note-light)' };
  const { $, h } = window.UI;
  const source = $('machine').querySelector('.mx');
  const panelArtwork = source.cloneNode(true);

  window.UI.drawLessonPanel = function (host, instruction) {
    if (!source.getBoundingClientRect().width) return;
    const shadow = host.shadowRoot || host.attachShadow({ mode:'open' });
    const art = panelArtwork.cloneNode(true), view = source.viewBox.baseVal;
    art.setAttribute('aria-hidden','true');
    art.querySelectorAll('[tabindex],[role],.hl,.ph,.down,.latch,.sel,.lit,.ping,.out,.kit-selected,.kit-muted,.muted').forEach(el => {
      el.removeAttribute('tabindex'); el.removeAttribute('role');
      el.classList.remove('hl','ph','down','latch','sel','lit','ping','out','kit-selected','kit-muted','muted');
    });
    for (const led of art.querySelectorAll('.mled,.idx,#hw-REC')) {
      led.classList.remove('on','page','focused','pending'); led.style.removeProperty('fill');
    }
    const preview = instruction.preview, parentMatrix = source.getCTM().inverse();
    const effectScope = preview?.fxScope ?? instruction.fxScope;
    if (effectScope) {
      const slot = art.querySelector('#hw-MS .slot'), knob = art.querySelector('#ms-dot');
      const radius = knob.r.baseVal.value, left = slot.x.baseVal.value;
      knob.cx.baseVal.value = effectScope === 'single' ? left + slot.width.baseVal.value - radius : left + radius;
    }
    const panelPage = preview?.page ?? (preview?.steps?.length ? Math.floor((preview.steps[0] - 1) / 16) : 0);
    const expected = new Map((instruction.marks || []).filter(mark => mark.lamp != null).map(mark => [mark.key,mark.lamp]));
    if (preview?.steps) {
      for (let key = 0; key < 16; key++) expected.set('pad'+key,'');
      for (const step of preview.steps) {
        const key = step - 1 - panelPage * 16;
        if (key >= 0 && key < 16) expected.set('pad'+key,preview.lamp || 'drum');
      }
    }
    for (const key of art.querySelectorAll('[data-lamp]')) {
      const lamp = expected.get(key.id.slice(3)) || '';
      key.dataset.lamp = lamp;
      key.classList.toggle('on',Boolean(lamp));
      key.style.setProperty('--step-light', colors[lamp] || 'var(--lock-light)');
    }
    if (preview?.track != null) {
      for (const knob of art.querySelectorAll('.mk.sel')) knob.classList.remove('sel');
      art.querySelector('#hw-k'+preview.track)?.classList.add('sel');
    }
    if (instruction.meter != null) {
      for (let i=0;i<8;i++) {
        const led = art.querySelector('#gm-'+i), on = i === instruction.meter;
        led.classList.toggle('on',on); led.classList.toggle('page',on);
      }
    }

    const overlay = document.createElementNS(SVG,'g');
    function bounds(id) {
      const control = id.startsWith('gm-') ? $(id) : $('hw-'+id);
      if (!control) return null;
      const shape = control.querySelector('.kface,.ktop,.bface,.strip,.slot') || control;
      const box = shape.getBBox(), matrix = parentMatrix.multiply(shape.getCTM());
      const a = new DOMPoint(box.x,box.y).matrixTransform(matrix);
      const b = new DOMPoint(box.x+box.width,box.y+box.height).matrixTransform(matrix);
      return { x:Math.min(a.x,b.x), y:Math.min(a.y,b.y), w:Math.abs(a.x-b.x), h:Math.abs(a.y-b.y) };
    }
    const ids = [...new Set([...instruction.controls,...(instruction.marks || []).map(mark=>mark.key)])];
    if (instruction.meter != null) ids.push('gm-'+instruction.meter);
    const boxes = ids.map(bounds).filter(Boolean);
    for (const box of boxes) {
      const ring = document.createElementNS(SVG,'rect');
      for (const [key,value] of Object.entries({ x:box.x-5, y:box.y-5, width:box.w+10, height:box.h+10, rx:6 })) ring.setAttribute(key,value);
      ring.setAttribute('class','focus-ring'); overlay.append(ring);
    }
    instruction.numbers?.forEach((label,i) => {
      const box = boxes[i];
      if (!box || !label) return;
      const text = document.createElementNS(SVG,'text');
      text.setAttribute('x',Math.min(view.width-28,Math.max(28,box.x+box.w/2)));
      text.setAttribute('y',Math.max(22,box.y-11));
      text.setAttribute('class','gesture-tag');
      text.textContent = label; overlay.append(text);
    });
    for (const [group,count,offset] of [['pad',16,panelPage*16],['key',7,0]]) {
      if (!ids.some(id => id.startsWith(group) && /\d$/.test(id)) && !(group === 'pad' && preview?.steps)) continue;
      for (let key=0;key<count;key++) {
        const box = bounds(group+key), number = document.createElementNS(SVG,'text');
        number.setAttribute('x',box.x+8); number.setAttribute('y',box.y+16);
        number.setAttribute('class','key-number');
        number.textContent = offset + key + 1; overlay.append(number);
      }
    }
    art.append(overlay);

    if (boxes.length && instruction.viewport !== 'full') {
      const left = Math.min(...boxes.map(box=>box.x)), right = Math.max(...boxes.map(box=>box.x+box.w));
      const top = Math.min(...boxes.map(box=>box.y)), bottom = Math.max(...boxes.map(box=>box.y+box.h));
      const height = Math.min(view.height,Math.max(155,bottom-top+85,(right-left+75)/3.2));
      const width = Math.min(view.width,Math.max(390,right-left+75,height*2.6));
      const x = Math.max(view.x,Math.min(left+(right-left-width)/2,view.x+view.width-width));
      const y = Math.max(view.y,Math.min(top+(bottom-top-height)/2,view.y+view.height-height));
      art.setAttribute('viewBox',[x,y,width,height].join(' '));
    }
    if (!shadow.firstChild) {
      shadow.append(h('link',{ rel:'stylesheet',href:'src/machine/machine.css' }),h('style',null,
        '.mx{width:100%;height:100%;overflow:hidden;pointer-events:none}' +
        '.focus-ring{fill:none;stroke:var(--selection-edge);stroke-width:1.35;vector-effect:non-scaling-stroke}' +
        '.key-number{fill:#4b4f55;font:600 11px var(--pf);font-variant-numeric:tabular-nums}' +
        '.gesture-tag{fill:var(--warm-ink);font:700 14px var(--pf);text-anchor:middle;paint-order:stroke;stroke:var(--body);stroke-width:4px;stroke-linejoin:round}'));
    } else {
      shadow.querySelector('svg')?.remove();
    }
    shadow.append(art);
  };
})();
