'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../services/dbService');
const queue = require('../services/queueService');
const cache = require('../services/cacheService');
const { DOWNLOAD_DIR, TEMP_DIR } = require('../services/ytdlpService');
const { exec } = require('child_process');
const os = require('os');

function cleanDirectory(dirPath) {
  if (!fs.existsSync(dirPath)) return;
  const files = fs.readdirSync(dirPath);
  for (const file of files) {
    if (file === '.' || file === '..') continue;
    const fullPath = path.join(dirPath, file);
    try {
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        fs.rmSync(fullPath, { recursive: true, force: true });
      } else {
        fs.unlinkSync(fullPath);
      }
    } catch (e) {
      console.error(`[System Reset] Failed to delete ${fullPath}:`, e.message);
    }
  }
}

// On Vercel every request reaches Node through a local proxy, so the IP checks
// below would see 127.0.0.1 for remote visitors. Refuse these routes outright there.
const IS_VERCEL = !!process.env.VERCEL;

async function resetSystem(req, res) {
  try {
    if (IS_VERCEL) {
      return res.status(403).json({ success: false, error: 'Forbidden: Reset is disabled on the hosted deployment.' });
    }
    const clientIp = req.ip || req.connection.remoteAddress || req.socket.remoteAddress;
    if (clientIp !== '127.0.0.1' && clientIp !== '::1' && clientIp !== '::ffff:127.0.0.1') {
      console.warn(`[Security] Blocked remote reset attempt from IP: ${clientIp}`);
      return res.status(403).json({ success: false, error: 'Forbidden: Reset endpoint is restricted to localhost.' });
    }

    console.log('[System Reset] Starting complete application reset...');

    // 1. Cancel active queue downloads
    const activeIds = [...queue.active.keys()];
    for (const id of activeIds) {
      try {
        queue.cancel(id);
      } catch (e) {
        console.error(`[System Reset] Failed to cancel active download ${id}:`, e.message);
      }
    }
    queue.queue = [];
    queue.paused.clear();

    // 2. Clear in-memory cache
    cache.clear();

    // 3. Delete downloaded files
    cleanDirectory(DOWNLOAD_DIR);

    // 4. Delete temp files
    cleanDirectory(TEMP_DIR);

    // 5. Truncate database tables
    db.db.exec("DELETE FROM downloads");
    db.db.exec("DELETE FROM settings");
    db.db.exec("DELETE FROM daily_stats");

    console.log('[System Reset] Application reset completed successfully.');
    
    res.json({
      success: true,
      message: 'Application has been successfully reset to its fresh-install state.'
    });
  } catch (err) {
    console.error('[System Reset] Error during reset:', err);
    res.status(500).json({ success: false, error: err.message });
  }
}

function promptFolderDialog(req, res) {
  // No desktop on a server — the client then falls back to the default downloads folder
  if (IS_VERCEL) return res.json({ success: false, error: 'PickerUnavailable' });

  const clientIp = req.ip || req.connection.remoteAddress || req.socket.remoteAddress;
  if (clientIp !== '127.0.0.1' && clientIp !== '::1' && clientIp !== '::ffff:127.0.0.1') {
    return res.status(403).json({ success: false, error: 'Remote UI invocation blocked.' });
  }

  if (process.platform === 'darwin') {
    // macOS native folder picker via osascript
    exec(`osascript -e 'POSIX path of (choose folder with prompt "Select Download Folder")'`, (err, stdout) => {
      if (err) return res.json({ success: false, error: 'Cancelled' });
      const resultPath = stdout.trim().replace(/\/$/, '');
      if (!resultPath) return res.json({ success: false, error: 'Cancelled' });
      res.json({ success: true, path: resultPath });
    });
    return;
  }

  if (process.platform === 'win32') {
    // Windows: Modern IFileOpenDialog (Vista+ Explorer-shell folder picker) via PowerShell COM interop.
    // This gives users the full modern shell experience: breadcrumb address bar, favourites/libraries
    // panel, search box, thumbnail previews, and proper DPI scaling — identical to what File Explorer
    // and every modern Windows application shows.
    const script = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

[ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr hwnd);
    void SetFileTypes(uint cFileTypes, IntPtr rgFilterSpec);
    void SetFileTypeIndex(uint iFileType);
    void GetFileTypeIndex(out uint piFileType);
    void Advise(IntPtr pfde, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOptions(uint fos);
    void GetOptions(out uint pfos);
    void SetDefaultFolder(IntPtr psi);
    void SetFolder(IntPtr psi);
    void GetFolder(out IntPtr ppsi);
    void GetCurrentSelection(out IntPtr ppsi);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string pszName);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string pszTitle);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string pszText);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string pszLabel);
    void GetResult(out IntPtr ppsi);
    void AddPlace(IntPtr psi, int fdap);
    void SetDefaultExtension([MarshalAs(UnmanagedType.LPWStr)] string pszDefaultExtension);
    void Close(int hr);
    void SetClientGuid([In] ref Guid guid);
    void ClearClientData();
    void SetFilter(IntPtr pFilter);
    void GetResults(out IntPtr ppenum);
    void GetSelectedItems(out IntPtr ppsai);
}

[ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IShellItem {
    void BindToHandler(IntPtr pbc, [In] ref Guid bhid, [In] ref Guid riid, out IntPtr ppv);
    void GetParent(out IntPtr ppsi);
    void GetDisplayName(uint sigdnName, [MarshalAs(UnmanagedType.LPWStr)] out string ppszName);
    void GetAttributes(uint sfgaoMask, out uint psfgaoAttribs);
    void Compare(IntPtr psi, uint hint, out int piOrder);
}

public static class FolderPicker {
    private static readonly Guid CLSID_FileOpenDialog = new Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7");
    private const uint FOS_PICKFOLDERS    = 0x00000020;
    private const uint FOS_FORCEFILESYSTEM = 0x00000040;
    private const uint FOS_PATHMUSTEXIST  = 0x00000800;
    private const uint SIGDN_FILESYSPATH  = 0x80058000;

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetConsoleWindow();

    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    public static string Pick(string title, string initialPath) {
        IntPtr consoleWnd = GetConsoleWindow();
        if (consoleWnd != IntPtr.Zero) {
            ShowWindow(consoleWnd, 0); // SW_HIDE = 0
        }

        Type dialogType = Type.GetTypeFromCLSID(CLSID_FileOpenDialog);
        IFileOpenDialog dialog = (IFileOpenDialog)Activator.CreateInstance(dialogType);
        try {
            dialog.SetTitle(title);
            dialog.SetOptions(FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST);
            IntPtr owner = GetForegroundWindow();
            int hr = dialog.Show(owner);
            if (hr != 0) return null; // S_OK = 0; user cancelled = 0x800704C7
            IntPtr ppsi;
            dialog.GetResult(out ppsi);
            IShellItem item = (IShellItem)Marshal.GetTypedObjectForIUnknown(ppsi, typeof(IShellItem));
            string resultPath;
            item.GetDisplayName(SIGDN_FILESYSPATH, out resultPath);
            Marshal.ReleaseComObject(item);
            return resultPath;
        } finally {
            Marshal.ReleaseComObject(dialog);
        }
    }
}
"@ -Language CSharp

$result = [FolderPicker]::Pick("Select Download Destination Folder", [Environment]::GetFolderPath("Desktop"))
if ([string]::IsNullOrEmpty($result)) {
    Write-Output "CANCELLED"
} else {
    Write-Output $result
}
`;
    const tempScript = path.join(os.tmpdir(), 'ytsonic-folder-dialog.ps1');
    fs.writeFileSync(tempScript, script, 'utf8');

    exec(
      `powershell -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -STA -File "${tempScript}"`,
      { timeout: 5 * 60 * 1000, windowsHide: true },
      (err, stdout, stderr) => {
        try { if (fs.existsSync(tempScript)) fs.unlinkSync(tempScript); } catch (_) {}
        const resultPath = (stdout || '').trim().split(/\r?\n/).pop().trim();
        if (resultPath === 'CANCELLED') {
          return res.json({ success: false, error: 'Cancelled' });
        }
        if (err || !resultPath || !path.isAbsolute(resultPath)) {
          console.error('[FolderDialog] Picker failed:', (err && err.message) || stderr || 'no output');
          return res.json({ success: false, error: 'PickerUnavailable' });
        }
        res.json({ success: true, path: resultPath });
      }
    );
    return;
  }

  // Linux fallback: zenity
  exec(`zenity --file-selection --directory --title="Select Download Folder"`, (err, stdout) => {
    // zenity exits 1 on cancel; anything else (127 = not installed, no display, ...) means no picker
    if (err) return res.json({ success: false, error: err.code === 1 ? 'Cancelled' : 'PickerUnavailable' });
    const resultPath = stdout.trim();
    if (!resultPath) return res.json({ success: false, error: 'Cancelled' });
    res.json({ success: true, path: resultPath });
  });
}


module.exports = { resetSystem, promptFolderDialog };
