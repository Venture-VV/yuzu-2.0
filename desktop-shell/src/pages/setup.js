// 外壳设置页：地址核对（读 /api/ping 看实例，确认才记下）、读卡器、打印中转、开机自启 / 自动更新 / 全屏。校验在主进程（core/config.ts）。
(function () {
  const api = window.yuzuShell;
  const $ = (id) => document.getElementById(id);
  const BAUDS = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
  let probed = null;
  let filled = false;

  for (const b of BAUDS) $('baud').add(new Option(String(b), String(b)));

  async function fillPorts(selected) {
    const ports = await api.serialPorts();
    const sel = $('serialPath');
    sel.textContent = '';
    sel.add(new Option('自动（常见 USB 转串口芯片）', ''));
    for (const p of ports) sel.add(new Option(p.label, p.path));
    if (selected && !ports.some((p) => p.path.toLowerCase() === selected.toLowerCase())) sel.add(new Option(`${selected}（没插）`, selected));
    sel.value = selected || '';
  }

  function fill(c) {
    for (const k of ['terminal', 'readerKey', 'relayMap', 'relayAllow']) $(k).value = c[k];
    $('baud').value = String(c.baud);
    $('cardFormat').value = c.cardFormat;
    $('bridgePort').value = String(c.bridgePort);
    for (const k of ['autostart', 'autoUpdate', 'fullscreen']) $(k).checked = c[k];
    $('server').value = c.server;
    void fillPorts(c.serialPath);
  }

  function render(s) {
    $('version').textContent = `外壳 ${s.version}${s.packaged ? '' : '（开发运行）'}`;
    const cur = $('current');
    cur.textContent = '';
    if (s.config.server) {
      cur.append(`现在：${s.config.server} `);
      if (s.config.instance) {
        const b = document.createElement('span');
        b.className = s.counted ? 'badge' : 'badge uncounted';
        b.textContent = s.instanceLabel;
        cur.append(b);
      }
      if (s.serverVersion) cur.append(` ${s.serverVersion}`);
    } else cur.textContent = '还没设门店系统地址';
    const br = s.bridge;
    $('bridgeStatus').textContent = [
      br.error || (br.running ? `本机设备服务开着：ws://127.0.0.1:${br.port}，${br.clients} 个页面连着` : '本机设备服务没开（先设门店系统地址）'),
      br.lastRejected ? `最近${br.lastRejected}` : '',
      s.serial,
    ]
      .filter(Boolean)
      .join('\n');
    $('bridgeStatus').classList.toggle('warn', Boolean(br.error));
    const log = $('relayLog');
    log.hidden = s.relay.log.length === 0;
    log.textContent = (s.relay.running ? '中转开着\n' : '') + s.relay.log.join('\n');
    $('updateStatus').textContent = s.packaged ? `外壳更新：${s.update.status}` : '开发运行不查更新（装好的外壳才查）';
    $('installUpdate').hidden = !s.update.pending;
  }

  async function refresh() {
    const s = await api.state();
    if (!filled) {
      fill(s.config);
      filled = true;
    }
    render(s);
  }

  $('probe').addEventListener('click', async () => {
    const box = $('probeResult');
    box.hidden = false;
    box.classList.remove('warn');
    box.textContent = '正在核对…';
    $('confirmRow').hidden = true;
    probed = null;
    const r = await api.probe($('server').value);
    if (!r.ok) {
      box.classList.add('warn');
      box.textContent = r.reason;
      return;
    }
    probed = r;
    box.textContent = r.lines.join('\n');
    box.classList.toggle('warn', Boolean(r.warn));
    $('confirmRow').hidden = false;
  });

  $('confirm').addEventListener('click', async () => {
    if (!probed) return;
    $('confirm').disabled = true;
    const r = await api.confirmServer(probed.origin, probed.instance);
    $('confirm').disabled = false;
    if (!r.ok) {
      $('probeResult').classList.add('warn');
      $('probeResult').textContent = r.reason;
      return;
    }
    $('confirmRow').hidden = true;
    $('probeResult').textContent = '已记下，正在打开门店系统。';
    void refresh();
  });

  $('printers').addEventListener('click', async () => {
    const chips = $('printerChips');
    chips.textContent = '正在列…';
    const names = await api.printers();
    chips.textContent = names.length ? '' : '没列出打印机（只在 Windows 上列）';
    for (const n of names) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = n;
      b.title = '点一下加到映射里，端口自己改';
      b.addEventListener('click', () => {
        const map = $('relayMap');
        const used = map.value
          .split(';')
          .map((p) => Number(p.split('=')[0]))
          .filter(Boolean);
        let port = 9101;
        while (used.includes(port)) port++;
        map.value = (map.value.trim() ? `${map.value.trim().replace(/;$/, '')};` : '') + `${port}=${n}`;
      });
      chips.append(b);
    }
  });

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    for (const el of document.querySelectorAll('[data-err]')) el.textContent = '';
    const data = {};
    for (const k of ['terminal', 'readerKey', 'serialPath', 'cardFormat', 'relayMap', 'relayAllow']) data[k] = $(k).value;
    data.baud = Number($('baud').value);
    data.bridgePort = Number($('bridgePort').value);
    for (const k of ['autostart', 'autoUpdate', 'fullscreen']) data[k] = $(k).checked;
    const r = await api.save(data);
    if (!r.ok) {
      for (const [k, msg] of Object.entries(r.errors)) {
        const el = document.querySelector(`[data-err="${k}"]`);
        if (el) el.textContent = msg;
      }
      $('saved').textContent = '有几项不对，见上面';
      return;
    }
    $('saved').textContent = '已保存';
    void refresh();
  });

  $('checkUpdate').addEventListener('click', () => void api.checkUpdate());
  $('installUpdate').addEventListener('click', () => void api.installUpdate());
  $('close').addEventListener('click', () => void api.closeSetup());

  void refresh();
  setInterval(() => void refresh(), 2000);
})();
