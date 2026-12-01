/* Web MIDI 权限、端口和原始报文。 */
(function () {
  'use strict';
  window.createSeqtrakMidi = function (onMessage, onPorts) {
    var access = null, out = null, inp = null, outId = '', inId = '';
    var autoOut = true, autoIn = true;
    function listPorts() {
      var o = [], n = [];
      if (access) {
        access.outputs.forEach(function (p) { if (p.state !== 'disconnected') o.push({ id: p.id, name: p.name }); });
        access.inputs.forEach(function (p) { if (p.state !== 'disconnected') n.push({ id: p.id, name: p.name }); });
      }
      return { outputs: o, inputs: n, outId: outId, inId: inId };
    }
    function bind(oid, iid) {
      if (!access) return;
      var no = oid ? access.outputs.get(oid) : null, ni = iid ? access.inputs.get(iid) : null;
      if (inp && inp !== ni) inp.onmidimessage = null;
      var changedOut = no !== out, changedIn = ni !== inp;
      out = no || null; inp = ni || null; outId = out ? out.id : ''; inId = inp ? inp.id : '';
      if (inp) inp.onmidimessage = onMessage;
      onPorts(listPorts(), out ? out.name : ni ? ni.name : '', changedOut, changedIn);
    }
    function autoBind() {
      var ps = listPorts(), o = outId, n = inId;
      var outHere = ps.outputs.some(function (port) { return port.id === o; });
      var inHere = ps.inputs.some(function (port) { return port.id === n; });
      if (autoOut && autoIn && (!outHere || !inHere)) {
        var choices = ps.outputs.filter(function (port) { return /seqtrak/i.test(port.name); });
        choices.sort(function (a, b) { return Number(b.name === 'SEQTRAK') - Number(a.name === 'SEQTRAK'); });
        for (var choice of choices) {
          var input = ps.inputs.find(function (port) { return port.name === choice.name; });
          if (input) { bind(choice.id, input.id); return; }
        }
        var output = outHere ? o : choices[0]?.id;
        bind(output, output ? '' : inHere ? n : ps.inputs.find(function (port) { return /seqtrak/i.test(port.name); })?.id);
        return;
      }
      if (autoOut && !outHere) o = '';
      if (autoIn && !inHere) n = '';
      bind(o, n);
    }
    function connect() {
      if (access) { autoBind(); return Promise.resolve(listPorts()); }
      if (!navigator.requestMIDIAccess) return Promise.reject(new Error('这个浏览器不支持 Web MIDI，请用 Chrome 打开'));
      return navigator.requestMIDIAccess({ sysex: true }).then(function (a) {
        access = a;
        access.onstatechange = function () { autoBind(); };
        autoBind();
        return listPorts();
      });
    }

    return {
      connect: connect,
      bind: function (oid, iid) {
        autoOut = !!oid; autoIn = !!iid;
        bind(oid, iid);
      },
      isDuplex: function () { return !!out && !!inp; },
      listPorts: listPorts,
      isConnected: function () { return !!out; },
      hasMidiAPI: function () { return !!navigator.requestMIDIAccess; },
      send: function (data) { if (!out) return false; out.send(data); return true; }
    };
  };
})();
