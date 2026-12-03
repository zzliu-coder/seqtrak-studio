/* One searchable directory and one set of favorites for the page, Inspector and MCP. */
(function () {
  'use strict';
  var ST = window.ST, M = ST.model;
  var favoriteKey = 'seqtrak-library-favorites-v1';
  var samplesKey = 'seqtrak-library-wav-receipts-v1';
  var preferences = {}, importedSamples = {};
  try { preferences = JSON.parse(localStorage.getItem(favoriteKey)) || {}; } catch (_) {}
  try { importedSamples = JSON.parse(localStorage.getItem(samplesKey)) || {}; } catch (_) {}
  var listeners = new Set(), directory = [], loading = null, loadedSession = null, dirty = false;
  var factory = window.SeqtrakFactorySounds;
  var stopped = function () {
    return M.transportKnown && !M.busy && !M.playing && !M.recording && !M.recordPending && !M.sampling;
  };
  function ready() {
    return ST.isDuplex() && loadedSession != null && ST.connection.session === loadedSession;
  }

  function entry(row, kind, preset) {
    var source = preset ? 'factory' : 'installed';
    var key = kind + ':' + (source === 'factory' ? row.number : row.uuid || row.number + ':' + row.name);
    var type = row.type || (kind === 'sample' ? 'Sampler' : '');
    return {
      ...row, kind, source, key, type,
      bank: row.number >> 7, program: row.number & 127,
      search: [row.name, type, row.category, ...row.tags].filter(Boolean).join(' ').toLowerCase()
    };
  }
  var stock = (factory?.sounds || []).map(function (row) { return entry(row, 'sound', true); })
    .concat((factory?.samples || []).map(function (row) { return entry(row, 'sample', true); }));
  directory = stock;
  function changed() { listeners.forEach(function (listen) { listen(); }); }
  function favorite(asset) { return preferences[asset.key] ?? !!asset.favorite; }
  function merge(catalog) {
    var rows = new Map(stock.map(function (row) { return [row.key, row]; }));
    [['sound', catalog.sounds], ['sample', catalog.elements]].forEach(function ([kind, list]) {
      list.forEach(function (row) {
        var builtIn = row.number < (kind === 'sample' ? 512 : 4096);
        var original = builtIn ? rows.get(kind + ':' + row.number) : null;
        var asset = entry({
          ...original, ...row, fromDevice: true, type: original?.type || row.type, category: original?.category || row.category,
          name: original?.name || row.name,
          tags: Array.from(new Set([...(row.tags || []), ...(original?.tags || [])]))
        }, kind, builtIn);
        rows.set(asset.key, asset);
      });
    });
    return Array.from(rows.values()).sort(function (a, b) {
      return Number(a.source === 'factory') - Number(b.source === 'factory') ||
        a.kind.localeCompare(b.kind) || a.number - b.number;
    });
  }
  function refresh(force = false) {
    if (loading) return loading;
    if (!ST.isDuplex() || !stopped() || !force && !dirty && ready()) return Promise.resolve();
    var session = ST.connection.session;
    dirty = false;
    var request = ST.readContentCatalog().then(function (catalog) {
      if (session !== ST.connection.session) return;
      directory = merge(catalog);
      loadedSession = session;
    }).catch(function (error) {
      if (session === ST.connection.session) { dirty = true; throw error; }
    }).finally(function () {
      if (request === loading) { loading = null; changed(); }
    });
    loading = request;
    changed();
    return request;
  }
  function target(track, key) {
    var type = track === 10 ? 'Sampler' : track === 9 ? 'DX' : ST.isDrumKit(track) || ST.isDrum(track) ? 'Drum' : 'Synth';
    var kit = ST.isDrumKit(track);
    if (kit || track === 10) key = key ?? (kit ? M.tracks[track].drumKitKey : M.samplerKey);
    else key = undefined;
    var name = ST.TRACKS[track].name;
    return { track, key, kit, type, project: M.project, name: key == null ? name : name + ' · ' + (key + 1) };
  }
  function compatible(asset, to) {
    return asset.type === to.type && (asset.kind === 'sound' || asset.number < 1480);
  }
  function usable(asset) {
    return asset.source === 'factory' || ready() && directory.some(row => row.key === asset.key && row.number === asset.number);
  }
  async function apply(asset, to, changeSound) {
    if (!ST.isDuplex() || !M.transportKnown || !ST.hasCurrentProject()) throw new Error('连接机器并完成同步后可应用音色');
    if (M.busy || M.recording || M.recordPending || M.sampling) throw new Error('录音、采样或同步期间无法更换音色');
    if (M.project !== to.project || target(to.track, to.key).type !== to.type || ST.isDrumKit(to.track) !== to.kit) {
      throw new Error('工程或轨型已变化，请重新选择目标');
    }
    if (!compatible(asset, to) || !usable(asset)) throw new Error('这份素材暂时无法用于 ' + to.name);
    var args = { track: to.track, bank: asset.bank, program: asset.program };
    if (to.key != null) args.key = to.key;
    var write = to.track === 10 ? function ({ bank, program }) {
      var number = bank * 128 + program;
      var row = directory.find(function (candidate) { return candidate.kind === 'sample' && candidate.number === number; });
      var sample = row?.uuid && importedSamples[row.uuid];
      return sample ? ST.assignImportedSample({ ...sample, number: number, key: to.key, project: to.project }) :
        ST.changeSound({ ...args, bank: bank, program: program });
    } : undefined;
    var actual = await (changeSound ? changeSound(args, to.kit, write) :
      write ? write(args) : ST[to.kit ? 'changeDrumKitSound' : 'changeSound'](args));
    if (M.project !== to.project || !actual?.name) throw new Error('未读回音色名称，请查看真机');
    return actual;
  }
  function search(rows, query) {
    var terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
    return terms.length ? rows.filter(function (asset) {
      return String(asset.number) === query.trim() || terms.every(function (term) { return asset.search.includes(term); });
    }) : rows;
  }
  ST.on(function (e) {
    if (e.type === 'samplesRemoved' && e.samples.length) {
      var removed = new Set(e.samples.map(function (row) { return row.number + ':' + row.uuid; }));
      directory = directory.filter(function (asset) { return asset.kind !== 'sample' || !removed.has(asset.number + ':' + asset.uuid); });
      changed();
      return;
    }
    if (e.what !== 'connection') return;
    loadedSession = null;
    loading = null;
    changed();
  });
  window.SeqtrakLibrary = {
    rows: function () { return directory; }, search, target, compatible, apply, usable, stopped, refresh, favorite,
    invalidate: function (sample) {
      if (sample?.uuid) {
        importedSamples[sample.uuid] = { waveform: sample.waveform, frames: sample.frames };
        try { localStorage.setItem(samplesKey, JSON.stringify(importedSamples)); } catch (_) {}
      }
      dirty = true;
    },
    loading: function () { return !!loading; },
    ready: ready,
    on: function (listener) { listeners.add(listener); },
    toggleFavorite: function (asset) {
      preferences[asset.key] = !favorite(asset);
      try { localStorage.setItem(favoriteKey, JSON.stringify(preferences)); } catch (_) {}
      changed();
      return favorite(asset);
    }
  };
  ST.readMediaLibrary = async function ({ kind, query = '', offset = 0, limit = 30 }) {
    if (ST.isDuplex()) await refresh();
    var deviceVerified = ready();
    var matches = search((deviceVerified ? directory : stock).filter(function (asset) { return !kind || asset.kind === kind; }), query);
    return { total: matches.length, offset, deviceVerified, entries: matches.slice(offset, offset + limit).map(function (asset) {
      var { kind, number, name, tags, type, category, source, bank, program, uuid } = asset;
      return { kind, number, name, tags, type, category, source, bank, program, uuid, favorite: favorite(asset) };
    }) };
  };
})();
