const path = require('node:path');
const { spawn } = require('node:child_process');

// Windows voice typing inserts IME text at the caret. Send only its fixed system
// shortcut, after both Electron and the native foreground window confirm focus.
const shortcutScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class VoiceTyping {
    [StructLayout(LayoutKind.Sequential)]
    struct Keyboard { public ushort key, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct Mouse { public int x, y; public uint data, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct InputData {
        [FieldOffset(0)] public Keyboard keyboard;
        [FieldOffset(0)] public Mouse mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint type; public InputData data; }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] inputs, int size);
    static Input Key(ushort key, bool up) {
        var ev = new Input();
        ev.type = 1;
        ev.data.keyboard.key = key;
        ev.data.keyboard.flags = (up ? 2u : 0u) | (key == 0x5b ? 1u : 0u);
        return ev;
    }
    public static int Start(long target) {
        if (target == 0 || GetForegroundWindow().ToInt64() != target) return 2;
        foreach (int key in new int[] {0x10, 0x11, 0x12, 0x5b, 0x5c, 0x48}) {
            if ((GetAsyncKeyState(key) & 0x8000) != 0) return 3;
        }
        Input[] keys = {Key(0x5b,false), Key(0x48,false), Key(0x48,true), Key(0x5b,true)};
        return SendInput(4, keys, Marshal.SizeOf(typeof(Input))) == 4 ? 0 : 4;
    }
}
'@
[Console]::WriteLine('ready')
[Console]::Out.Flush()
if ([Console]::ReadLine() -ne 'start') { exit 2 }
exit [VoiceTyping]::Start([long]$env:HANAMA_VOICE_WINDOW)
`;

const manual = '请点回助手输入框，按 Win + H 使用 Windows 语音键入。';
const lostFocus = '输入位置已改变。' + manual;
function invokeShortcut(handle, canStart, launch = spawn) {
  return new Promise((resolve, reject) => {
    const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = launch(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', shortcutScript], {
      windowsHide:true, stdio:['pipe', 'pipe', 'ignore'], env:{...process.env, HANAMA_VOICE_WINDOW:handle}
    });
    const timeout = setTimeout(() => {
      child.kill();
      reject(Error('启动系统语音键入超时。' + manual));
    }, 12000);
    let response = '', ready = false;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', async chunk => {
      if (ready) return;
      response += chunk;
      if (!response.includes('ready\n') && !response.includes('ready\r\n')) return;
      ready = true;
      let allowed = false;
      try { allowed = await canStart(); } catch { /* window closed while starting */ }
      if (!child.stdin.destroyed) child.stdin.end(allowed ? 'start\n' : 'cancel\n');
    });
    child.stdin.on('error', () => {}); // Windows can close the pipe before the focus check finishes.
    child.once('error', () => { clearTimeout(timeout); reject(Error('无法打开系统语音键入。' + manual)); });
    child.once('close', code => {
      clearTimeout(timeout);
      if (code === 0 && ready) resolve(true);
      else if (code === 2) reject(Error(lostFocus));
      else if (code === 3) reject(Error('请松开键盘上的组合键，再点语音输入。'));
      else reject(Error('无法启动系统语音键入。' + manual));
    });
  });
}

const active = new WeakSet();
async function start(window, isCurrentStory, invoke = invokeShortcut, platform = process.platform) {
  if (platform !== 'win32') throw Error('此桌面版的语音输入需要 Windows 10 或 11。');
  const focused = () => window && !window.isDestroyed() && window.isFocused() && isCurrentStory();
  if (!focused()) throw Error(lostFocus);
  if (active.has(window)) throw Error('正在打开系统语音键入，请稍候。');
  active.add(window);
  try {
    const buffer = window.getNativeWindowHandle();
    const handle = buffer.length === 8 ? buffer.readBigUInt64LE() : buffer.readUInt32LE();
    return await invoke(handle.toString(), async () => focused() && await window.webContents.executeJavaScript(
      "document.hasFocus() && document.activeElement?.id === 'chatInput' && !document.activeElement.readOnly && !document.activeElement.disabled && !!document.activeElement.getClientRects().length"
    ) && focused());
  } finally { active.delete(window); }
}
module.exports = {start, invokeShortcut};
