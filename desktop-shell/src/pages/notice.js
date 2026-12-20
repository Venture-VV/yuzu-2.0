// 外壳的提示页：连接中、连不上（主进程每几秒自动重试）、实例不符（拦住，要人到设置里重新核对）、还没设地址。
(function () {
  const q = new URLSearchParams(location.search);
  const kind = q.get('kind') || 'connecting';
  const message = q.get('message') || '';
  const server = q.get('server') || '';
  const retry = q.get('retry') || '5';
  const $ = (id) => document.getElementById(id);
  const texts = {
    connecting: ['正在连接门店系统…', server],
    offline: ['连不上门店系统', `每 ${retry} 秒自动重试，连上就打开。先看网线、Wi-Fi，或问一下服务器是不是开着。`],
    mismatch: ['门店系统的实例对不上，已拦住', '为免把数据记错地方，这台电脑先不打开页面。'],
    setup: ['还没设门店系统地址', '在设置里填好地址并确认是哪套实例，就会打开。'],
  };
  const [title, lead] = texts[kind] || texts.connecting;
  $('title').textContent = title;
  $('lead').textContent = lead;
  if (message) {
    $('detail').hidden = false;
    $('detail').textContent = message;
    if (kind === 'mismatch') $('detail').classList.add('warn');
  }
  $('retry').hidden = kind === 'connecting' || kind === 'setup';
  $('retry').textContent = kind === 'mismatch' ? '再核对一次' : '再试一次';
  $('retry').addEventListener('click', () => window.yuzuShell && window.yuzuShell.retry());
  $('setup').addEventListener('click', () => window.yuzuShell && window.yuzuShell.openSetup());
})();
