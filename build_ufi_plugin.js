const fs = require('fs');
const path = require('path');

const root = __dirname;
const indexText = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let serverText = fs.readFileSync(path.join(root, 'server.py'), 'utf8');

serverText = serverText
  .replace('host = "127.0.0.1"', 'host = os.environ.get("HOST", "0.0.0.0")')
  .replace('print(f"Grok Video Local: http://{host}:{port}")', 'print(f"Grok Video Local: http://{host}:{port}")');

const scriptSafeString = (value) => JSON.stringify(value).replace(/<\//g, '<\\/');

const serviceText = `#!/system/bin/sh
ROOT=/data/grok_video_local
SERVER=$ROOT/server.py
INDEX=$ROOT/index.html
PID=$ROOT/grok_video.pid
PORT_FILE=$ROOT/port
DOWNLOAD_DIR_FILE=$ROOT/download_dir
RUN_LOG=$ROOT/run.log
SERVICE_LOG=$ROOT/service.log
BOOT_SH=/sdcard/ufi_tools_boot.sh
BOOT_BEGIN=#GROK_VIDEO_LOCAL_BOOT_BEGIN#
BOOT_END=#GROK_VIDEO_LOCAL_BOOT_END#
DEFAULT_PORT=8787

log(){ mkdir -p "$ROOT"; echo "[$(date '+%F %T' 2>/dev/null)] $*" >> "$SERVICE_LOG"; }
port(){ p=$(cat "$PORT_FILE" 2>/dev/null | tr -dc 0-9 | head -c 5); [ -n "$p" ] && echo "$p" || echo "$DEFAULT_PORT"; }
download_dir(){
  d=$(cat "$DOWNLOAD_DIR_FILE" 2>/dev/null | head -n 1)
  [ -n "$d" ] && { echo "$d"; return 0; }
  detect_download_dir
}
detect_download_dir(){
  for d in \
    /sdcard/GrokVideoLocal \
    /storage/emulated/0/GrokVideoLocal \
    /storage/sdcard1/GrokVideoLocal \
    /mnt/sdcard/GrokVideoLocal \
    /mnt/media_rw/*/GrokVideoLocal \
    /storage/*/GrokVideoLocal
  do
    parent=$(dirname "$d")
    [ -d "$parent" ] || continue
    mkdir -p "$d" 2>/dev/null || continue
    testfile="$d/.write_test"
    echo test > "$testfile" 2>/dev/null || continue
    rm -f "$testfile" 2>/dev/null || true
    echo "$d"
    return 0
  done
  echo "$ROOT/downloads"
}
set_download_dir(){
  d="$1"
  [ -n "$d" ] || d=$(detect_download_dir)
  mkdir -p "$d" 2>/dev/null || { echo "无法创建保存目录：$d"; return 1; }
  testfile="$d/.write_test"
  echo test > "$testfile" 2>/dev/null || { echo "保存目录不可写：$d"; return 1; }
  rm -f "$testfile" 2>/dev/null || true
  echo "$d" > "$DOWNLOAD_DIR_FILE"
  echo "保存位置已设置：$d"
}
pybin(){
  if command -v python3 >/dev/null 2>&1; then command -v python3; return 0; fi
  if command -v python >/dev/null 2>&1; then command -v python; return 0; fi
  for p in /data/data/com.termux/files/usr/bin/python3 /data/data/com.termux/files/usr/bin/python /usr/bin/python3 /system/bin/python3; do
    [ -x "$p" ] && { echo "$p"; return 0; }
  done
  return 1
}
installed(){ [ -f "$SERVER" ] && [ -f "$INDEX" ]; }
running(){ [ -f "$PID" ] && pid=$(cat "$PID" 2>/dev/null) && [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; }
boot_remove(){
  [ -f "$BOOT_SH" ] || return 0
  tmp="$ROOT/boot.tmp"
  sed "/$BOOT_BEGIN/,/$BOOT_END/d" "$BOOT_SH" > "$tmp" 2>/dev/null && cat "$tmp" > "$BOOT_SH"
  rm -f "$tmp"
}
boot_enable(){
  mkdir -p "$ROOT"
  touch "$BOOT_SH" 2>/dev/null || { echo "无法写入 $BOOT_SH"; return 1; }
  boot_remove
  {
    echo "$BOOT_BEGIN"
    echo "sh $SERVICE start"
    echo "$BOOT_END"
  } >> "$BOOT_SH"
  chmod 755 "$BOOT_SH" 2>/dev/null || true
  echo "已设置开机自启"
}
boot_disable(){
  boot_remove
  echo "已取消开机自启"
}
boot_status(){
  [ -f "$BOOT_SH" ] && grep -q "$BOOT_BEGIN" "$BOOT_SH" 2>/dev/null && echo 已开启 || echo 未开启
}
install(){
  mkdir -p "$ROOT" || { echo "无法创建 $ROOT"; return 1; }
  [ -f "$PORT_FILE" ] || echo "$DEFAULT_PORT" > "$PORT_FILE"
  [ -f "$DOWNLOAD_DIR_FILE" ] || set_download_dir "$(detect_download_dir)" >/dev/null 2>&1 || true
  chmod 755 "$SERVICE" 2>/dev/null || true
  py=$(pybin) || {
    echo "缺少 python3/python，文件已写入 $ROOT，但当前随身 WiFi 系统不能直接运行这个 Python 服务。"
    echo "请在插件里点日志查看；需要先给随身 WiFi 安装可执行的 Python3 环境。"
    return 2
  }
  "$py" -m py_compile "$SERVER" >/dev/null 2>>"$SERVICE_LOG" || { echo "server.py 语法校验失败，请看日志"; return 1; }
  echo "安装/修复完成：Python=$py，目录=$ROOT，端口=$(port)"
}
start(){
  mkdir -p "$ROOT"
  installed || { echo "未安装，请先点安装/修复"; return 1; }
  py=$(pybin) || { echo "缺少 python3/python，无法启动"; return 2; }
  if running; then echo "Grok 视频服务已运行：http://192.168.0.1:$(port)/"; return 0; fi
  p=$(port)
  d=$(download_dir)
  mkdir -p "$d" 2>/dev/null || { echo "无法创建保存目录：$d"; return 1; }
  log "start port=$p python=$py"
  cd "$ROOT" || return 1
  HOST=0.0.0.0 PORT="$p" DOWNLOAD_DIR="$d" nohup "$py" "$SERVER" >> "$RUN_LOG" 2>&1 &
  echo $! > "$PID"
  sleep 2
  if running; then echo "Grok 视频服务启动成功：http://192.168.0.1:$p/"; return 0; fi
  echo "启动失败，请查看日志：$RUN_LOG"; return 1
}
stop(){
  log "stop"
  if running; then kill "$(cat "$PID" 2>/dev/null)" >/dev/null 2>&1; sleep 1; fi
  if running; then kill -9 "$(cat "$PID" 2>/dev/null)" >/dev/null 2>&1; fi
  rm -f "$PID"
  echo "Grok 视频服务已停止"
}
status(){
  p=$(port)
  if installed; then inst=已安装; else inst=未安装; fi
  if running; then run=运行中; else run=未运行; fi
  py=$(pybin 2>/dev/null || true)
  [ -n "$py" ] || py=未找到
  boot=$(boot_status)
  d=$(download_dir)
  echo "$inst / $run / 自启:$boot / Python:$py / 保存:$d / 页面:http://192.168.0.1:$p/"
}
logs(){
  echo "---- status ----"
  status
  echo "---- service.log ----"
  tail -80 "$SERVICE_LOG" 2>/dev/null
  echo "---- run.log ----"
  tail -120 "$RUN_LOG" 2>/dev/null
}
uninstall(){
  stop >/dev/null 2>&1 || true
  boot_disable >/dev/null 2>&1 || true
  rm -rf "$ROOT"
  echo "已卸载 Grok 视频服务"
}
case "$1" in
  install) install ;;
  start) start ;;
  stop) stop ;;
  restart) stop; start ;;
  status) status ;;
  logs) logs ;;
  boot-on) boot_enable ;;
  boot-off) boot_disable ;;
  save-dir) set_download_dir "$2" ;;
  auto-save-dir) set_download_dir "$(detect_download_dir)" ;;
  uninstall) uninstall ;;
  *) echo "用法: $0 install|start|stop|restart|status|logs|boot-on|boot-off|save-dir 路径|auto-save-dir|uninstall" ;;
esac
`;

const pluginScript = `
(async () => {
  const ROOT = '/data/grok_video_local';
  const SERVICE = ROOT + '/service.sh';
  const SERVER = ROOT + '/server.py';
  const INDEX = ROOT + '/index.html';
  const PORT = '8787';
  const TIMEOUT_SHORT = 30000;
  const TIMEOUT_MID = 60000;
  const TIMEOUT_LONG = 120000;
  const INDEX_TEXT = ${scriptSafeString(indexText)};
  const SERVER_TEXT = ${scriptSafeString(serverText)};
  const SERVICE_TEXT = ${scriptSafeString(serviceText)};
  const q = (s) => "'" + String(s).replace(/'/g, "'\\\\''") + "'";
  const html = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function toast(s, c, t) { try { createToast(String(s), c || '', t || 3500); } catch (e) {} }
  async function run(cmd, timeout) {
    try {
      const r = await runShellWithRoot(cmd, timeout || TIMEOUT_SHORT);
      return { ok: !!(r && r.success), text: String((r && (r.content || r.result)) || '') };
    } catch (e) {
      return { ok: false, text: String((e && (e.message || e.name)) || e) };
    }
  }
  async function rootOk() {
    const r = await run('whoami', TIMEOUT_SHORT);
    return r.ok && /root/.test(r.text);
  }
  async function upload(name, content, dest, mode) {
    try {
      const fd = new FormData();
      fd.append('file', new File([content], name, { type: 'text/plain' }));
      const resp = await fetch(KANO_baseURL + '/upload_img', { method: 'POST', headers: common_headers, body: fd });
      const raw = await resp.text();
      let up = {};
      try { up = raw ? JSON.parse(raw) : {}; } catch (e) {}
      if (!up.url) return { ok: false, text: '上传失败：' + raw };
      const tmp = '/data/data/com.minikano.f50_sms/files' + up.url;
      const chmod = mode ? ' && chmod ' + mode + ' ' + q(dest) : '';
      const mv = await run('mkdir -p ' + q(ROOT) + ' && mv ' + q(tmp) + ' ' + q(dest) + chmod, TIMEOUT_MID);
      return mv.ok ? { ok: true, text: dest } : mv;
    } catch (e) {
      return { ok: false, text: String((e && e.message) || e) };
    }
  }
  function pageUrl() {
    const host = location.hostname || '192.168.0.1';
    return location.protocol + '//' + host + ':' + PORT + '/';
  }
  function setStatus(text) {
    const el = document.querySelector('#grok_video_status_text');
    if (el) el.textContent = text;
  }
  function logBox(text) {
    let el = document.querySelector('#grok_video_logbox');
    if (!el) {
      el = document.createElement('div');
      el.id = 'grok_video_logbox';
      el.style.cssText = 'padding:10px;margin:8px 0;border-radius:6px;background:var(--dark-card-bg);color:var(--dark-text-color);box-shadow:0 0 10px rgba(135,207,235,.22);font-size:12px;';
      const panel = document.querySelector('#grok_video_body') || document.body;
      panel.appendChild(el);
    }
    el.innerHTML = '<pre style="white-space:pre-wrap;max-height:52vh;overflow:auto;margin:0;pointer-events:all;">' + html(text) + '</pre>';
  }
  async function ensureFiles() {
    if (!await rootOk()) {
      toast('请先在 UFI-TOOLS 后台登录并开启高级/root 权限', 'red', 6500);
      return false;
    }
    setStatus('正在写入服务文件...');
    const files = [
      ['index.html', INDEX_TEXT, INDEX, '644'],
      ['server.py', SERVER_TEXT, SERVER, '644'],
      ['service.sh', SERVICE_TEXT, SERVICE, '755'],
    ];
    for (const [name, content, dest, mode] of files) {
      const r = await upload(name, content, dest, mode);
      if (!r.ok) {
        setStatus('写入失败：' + r.text);
        toast('写入 ' + name + ' 失败', 'red', 6500);
        return false;
      }
    }
    return true;
  }
  async function doInstall() {
    if (!await ensureFiles()) return;
    setStatus('正在安装/校验运行环境...');
    const r = await run('sh ' + q(SERVICE) + ' install', TIMEOUT_LONG);
    logBox(r.text);
    setStatus(r.text || '安装命令已返回');
    if (/缺少 python|未找到/.test(r.text)) toast('随身 WiFi 里缺 Python3，服务文件已放好但还不能启动', 'red', 8000);
    else toast('安装/修复完成');
  }
  async function service(action, label, timeout) {
    const exists = await run('[ -f ' + q(SERVICE) + ' ] && echo ok || echo missing', TIMEOUT_SHORT);
    if (/missing/.test(exists.text)) {
      toast('还没安装，先点安装/修复', 'red');
      return;
    }
    setStatus('正在' + label + '...');
    const r = await run('sh ' + q(SERVICE) + ' ' + action, timeout || TIMEOUT_MID);
    logBox(r.text);
    setStatus(r.text || (label + '完成'));
    if (action === 'start' || action === 'restart') await wait(700);
    await status();
  }
  async function status() {
    const r = await run('[ -f ' + q(SERVICE) + ' ] && sh ' + q(SERVICE) + ' status || echo 未安装', TIMEOUT_SHORT);
    setStatus(r.text || '状态未知');
    return r;
  }
  async function configureSaveDir() {
    const cur = await run('[ -f ' + q(SERVICE) + ' ] && sh ' + q(SERVICE) + ' status || echo 未安装', TIMEOUT_SHORT);
    const match = String(cur.text || '').match(new RegExp('保存:([^ ]+)'));
    const current = match ? match[1] : '/sdcard/GrokVideoLocal';
    const next = prompt('视频保存位置。建议填内存卡目录，例如 /sdcard/GrokVideoLocal 或 /mnt/media_rw/卡ID/GrokVideoLocal', current);
    if (next == null) return;
    const value = next.trim();
    if (!value || value[0] !== '/') {
      toast('保存位置必须是绝对路径', 'red');
      return;
    }
    const r = await run('sh ' + q(SERVICE) + ' save-dir ' + q(value), TIMEOUT_SHORT);
    logBox((r.text || '') + '\\n\\n改完后请点“重启Grok”让服务使用新位置。');
    await status();
  }
  async function autoSaveDir() {
    const r = await run('sh ' + q(SERVICE) + ' auto-save-dir', TIMEOUT_SHORT);
    logBox((r.text || '') + '\\n\\n改完后请点“重启Grok”让服务使用新位置。');
    await status();
  }
  function btn(parent, text, fn) {
    const b = document.createElement('button');
    b.classList.add('btn');
    b.textContent = text;
    b.onclick = async () => {
      if (b.dataset.busy === '1') return;
      b.dataset.busy = '1';
      try { await fn(); } finally { b.dataset.busy = '0'; }
    };
    parent.appendChild(b);
    return b;
  }
  function inject() {
    if (document.querySelector('#grok_video_IFRAME_KANO')) return;
    const container = document.querySelector('.functions-container');
    const fallback = document.querySelector('.actions-buttons');
    if (!container && !fallback) return false;
    const box = document.createElement('div');
    box.id = 'grok_video_IFRAME_KANO';
    box.style.cssText = 'width:100%;margin-top:10px;';
    box.innerHTML = \`
      <div class="title" style="margin:6px 0;">
        <strong>Grok视频生成</strong>
        <div style="display:inline-block;" id="collapse_grok_video_btn"></div>
      </div>
      <div class="collapse" id="collapse_grok_video" data-name="close" style="height:0px;overflow:hidden;">
        <div class="collapse_box">
          <div style="margin-bottom:8px;font-size:.82rem;opacity:.86;">
            状态：<span id="grok_video_status_text">未检查</span>
          </div>
          <div id="grok_video_action_box" style="margin-bottom:8px;display:flex;gap:10px;flex-wrap:wrap"></div>
        </div>
      </div>\`;
    if (container) container.insertAdjacentElement('afterend', box);
    else fallback.appendChild(box);
    const panel = document.querySelector('#grok_video_action_box');
    btn(panel, '安装/修复Grok', doInstall);
    btn(panel, '启动Grok', () => service('start', '启动', TIMEOUT_MID));
    btn(panel, '重启Grok', () => service('restart', '重启', TIMEOUT_MID));
    btn(panel, '停止Grok', () => service('stop', '停止', TIMEOUT_SHORT));
    btn(panel, '打开页面', () => window.open(pageUrl(), '_blank'));
    btn(panel, '保存位置', configureSaveDir);
    btn(panel, '自动检测存储', autoSaveDir);
    btn(panel, '开机自启', () => service('boot-on', '设置自启', TIMEOUT_SHORT));
    btn(panel, '取消自启', () => service('boot-off', '取消自启', TIMEOUT_SHORT));
    btn(panel, '状态', async () => logBox((await status()).text));
    btn(panel, '日志', () => service('logs', '读取日志', TIMEOUT_SHORT));
    btn(panel, '卸载Grok', async () => {
      if (!confirm('确认卸载 Grok 视频服务？这会删除 /data/grok_video_local。')) return;
      await service('uninstall', '卸载', TIMEOUT_MID);
    });
    if (typeof collapseGen === 'function') {
      collapseGen('#collapse_grok_video_btn', '#collapse_grok_video', '#collapse_grok_video', async (newVal) => {
        if (newVal === 'open') await status();
      });
    } else {
      const toggle = document.createElement('button');
      toggle.classList.add('btn');
      toggle.textContent = '展开';
      document.querySelector('#collapse_grok_video_btn').appendChild(toggle);
      toggle.onclick = async () => {
        const c = document.querySelector('#collapse_grok_video');
        const open = c.style.height === 'auto';
        c.style.height = open ? '0px' : 'auto';
        toggle.textContent = open ? '展开' : '收起';
        if (!open) await status();
      };
    }
    status();
    return true;
  }
  async function waitAndInject() {
    for (let i = 0; i < 240; i++) {
      if (inject()) return;
      await wait(250);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', waitAndInject);
  else waitAndInject();
})();
`;

const plugin = `<!-- [KANO_PLUGIN_START] Grok视频生成API插件.txt -->
<script>${pluginScript}</script>
<!-- [KANO_PLUGIN_END] Grok视频生成API插件.txt -->
`;

const out = path.join(path.dirname(root), 'Grok视频生成API插件.txt');
fs.writeFileSync(out, plugin, 'utf8');
console.log(out);
