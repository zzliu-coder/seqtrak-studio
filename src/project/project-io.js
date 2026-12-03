/* Per-project file transfer, verification and status. */
(function () {
  'use strict';
  window.createSeqtrakProjectIO = function ({
    model, transfer, needDuplex, getProjectContext, hasCurrentProject, connection,
    withWifiContent, sleep, emit, progress, setInlineProgress
  }) {
    async function withWifiProjectRead(operation) {
      try {
        return await withWifiContent(operation);
      } catch (error) {
        if (error.code !== 'SEQTRAK_PROJECT_STREAM_INTERRUPTED') throw error;
      }
      // Reopen only the read after the device leaves content mode.
      await sleep(2200);
      return withWifiContent(operation);
    }

    var projectSync = { sequence: [], arrangement: [] };
    function open(project, label, section, quiet = false) {
      var context = getProjectContext(), route = connection.files('auto', true), wifi = route.wifi;
      var prepared, original, phase = '';
      function report(text, detail, failed, active = false) {
        if (!section) return;
        projectSync[section][project] = { text: text, detail: detail || text, failed: !!failed, active: active };
        emit('projectSync', { project: project, section: section, quiet: quiet });
      }
      function stage(text, fraction) {
        phase = text;
        var link = { wifi: 'Wi-Fi', usb: 'USB', midi: 'MIDI' }[route.kind];
        report(text, label + ' · 工程 ' + (project + 1) + (link ? ' · ' + link : ''), false, true);
        if (!quiet) progress(label, fraction, text);
      }
      function assertTarget() {
        needDuplex();
        if (context !== getProjectContext() || !hasCurrentProject() || project !== model.project) throw new Error('工程或连接已切换');
        if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播并结束录音或采样');
      }
      async function read(from, to, purpose = '正在读取工程') {
        stage(purpose, from);
        if (route.problem) throw new Error(route.problem);
        if (context !== getProjectContext()) throw new Error('连接已切换，请重新读取');
        if (wifi) {
          if (model.playing || model.recording || model.recordPending || model.sampling) throw new Error('请停播并结束录音或采样后读取工程');
        }
        if (purpose === '读回核对') {
          assertTarget();
          var verified = wifi ? await withWifiProjectRead(prepared ? prepared.read : function () { return wifi.readProject(project + 1); }) :
            await transfer.backup(project, quiet ? '' : label, from, to);
          assertTarget();
          return verified;
        }
        if (purpose === '写入前读取' && wifi) {
          prepared = await withWifiProjectRead(function () { return wifi.prepareProject(project + 1); });
          original = prepared.image;
        } else {
          original = wifi ? await withWifiProjectRead(function () { return wifi.readProject(project + 1); }) :
            await transfer.backup(project, quiet ? '' : label, from, to);
        }
        if (context !== getProjectContext()) throw new Error('连接已切换，请重新读取');
        return original;
      }
      async function write(image, from, verifyAt, { beforeWrite, readBack } = {}) {
        stage('正在写入机器', from);
        var submitted = false, warning;
        var start = function () {
          assertTarget();
          beforeWrite?.();
          submitted = true;
        };
        try {
          if (wifi) await withWifiContent(function () { return prepared.write(image, start); });
          else await transfer.restore(image, label, from, verifyAt, project, start, { reuseAssetsFrom: original });
        } catch (error) {
          if (!submitted) throw error;
          warning = error.message;
        }
        try {
          if (prepared) await sleep(2200); // Allow the instrument to reload the written project.
          assertTarget();
          const readProject = () => read(verifyAt, 0.99, '读回核对');
          if (readBack) stage('读回核对', verifyAt);
          const readback = readBack ? await readBack(readProject) : await readProject();
          assertTarget();
          return { readback, warning };
        } catch (error) { return { readback: null, warning: [warning, error.message].filter(Boolean).join(' · ') }; }
      }
      return { read: read, write: write, report: report, stage: stage, assertTarget: assertTarget, run: async function (operation) {
        setInlineProgress(section);
        try { return await operation(); }
        catch (error) {
          var failed = { '正在读取工程': '读取失败', '写入前读取': '写入前读取失败', '正在合并草稿': '草稿未写入',
            '正在发送鼓格': '鼓格发送未完成', '正在写入机器': '写入未完成', '读回核对': quiet ? '鼓格待核对' : '写入待确认' }[phase];
          report(failed || '同步失败', error.message, true);
          throw error;
        } finally {
          if (!quiet) progress(label, 1, '');
          setInlineProgress(null);
        }
      } };
    }

    return {
      open: open,
      readWifi: withWifiProjectRead,
      status: function (section, project = model.project) { return projectSync[section][project]; }
    };
  };
})();
