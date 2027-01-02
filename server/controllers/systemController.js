'use strict';

const fs = require('fs');
const path = require('path');
const db = require('../services/dbService');
const queue = require('../services/queueService');
const ytdlp = require('../services/ytdlpService');
const { DOWNLOAD_DIR, TEMP_DIR } = ytdlp;
const { exec, execFile } = require('child_process');
const os = require('os');
const { isLocalRequest } = require('../middlewares/validator');

/** Remove the app's own files from its downloads folder — never anything else that lives there */
function removeOwnDownloads() {
  const rows = db.db.prepare('SELECT id, file_path FROM downloads').all();
  const ids = new Set(rows.map(r => r.id));
  let removed = 0;
  const remove = (file) => {
    try {
      fs.unlinkSync(file);
      removed++;
    } catch (e) {
      if (e.code !== 'ENOENT') console.error(`[System Reset] Failed to delete ${file}:`, e.message);
    }
  };

  for (const { file_path } of rows) {
    // Files saved to a folder the user picked are theirs to keep
    if (file_path && path.dirname(path.resolve(file_path)) === DOWNLOAD_DIR) remove(file_path);
  }
  // Older versions named files after the download id
  for (const f of fs.existsSync(DOWNLOAD_DIR) ? fs.readdirSync(DOWNLOAD_DIR) : []) {
    if (ids.has(f.slice(0, 36))) remove(path.join(DOWNLOAD_DIR, f));
  }
  return removed;
}

async function resetSystem(req, res) {
  try {
    if (!isLocalRequest(req)) {
      return res.status(403).json({ success: false, error: 'Reset is only possible on the computer running the app.' });
    }

    queue.cancelAll();
    const removed = removeOwnDownloads();
    for (const f of fs.readdirSync(TEMP_DIR)) {
      if (f.endsWith('.path')) fs.rmSync(path.join(TEMP_DIR, f), { force: true });
    }
    db.db.exec('DELETE FROM downloads; DELETE FROM settings; DELETE FROM daily_stats;');

    console.log(`[System Reset] Done — ${removed} file(s) deleted.`);
    res.json({ success: true, removed });
  } catch (err) {
    console.error('[System Reset] Error during reset:', err);
    res.status(500).json({ success: false, error: err.message });
  }
}

/** Show a finished download in Finder / Explorer / the file manager */
function revealFile(req, res) {
  if (!isLocalRequest(req)) return res.status(403).json({ success: false, error: 'Only possible on the computer running the app.' });
  const item = db.getDownload(req.params.id);
  if (!item?.file_path || !fs.existsSync(item.file_path)) {
    return res.status(404).json({ success: false, error: 'The file was moved or deleted.' });
  }
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-R', item.file_path]]
    : process.platform === 'win32' ? ['explorer.exe', [`/select,${item.file_path}`]]
    : ['xdg-open', [path.dirname(item.file_path)]];
  execFile(cmd, args, (err) => {
    // explorer.exe exits with 1 even when it worked
    if (err && process.platform !== 'win32') return res.status(500).json({ success: false, error: 'Could not open the folder.' });
    res.json({ success: true });
  });
}

function promptFolderDialog(req, res) {
  if (!isLocalRequest(req)) {
    return res.status(403).json({ success: false, error: 'PickerUnavailable' });
  }

  if (process.platform === 'darwin') {
    // macOS native folder picker via osascript
    exec(`osascript -e 'activate' -e 'POSIX path of (choose folder with prompt "Select Download Folder")'`, (err, stdout, stderr) => {
      // -128 is "User canceled"; anything else means the picker could not be shown
      if (err) return res.json({ success: false, error: /-128/.test(stderr) ? 'Cancelled' : 'PickerUnavailable' });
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


/** How many sites have a dedicated extractor, and (with ?q=) which of them match a name */
async function sites(req, res) {
  try {
    const all = await ytdlp.listSites();
    const q = String(req.query.q || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);
    const matches = q.length < 2 ? [] : all
      .filter(s => s.name.toLowerCase().replace(/[^a-z0-9]/g, '').includes(q))
      .sort((a, b) => a.name.length - b.name.length)
      .slice(0, 24);
    res.json({ success: true, count: all.length, version: await ytdlp.getVersion(), matches });
  } catch (err) {
    res.status(500).json({ success: false, error: 'The list of sites could not be read.' });
  }
}

module.exports = { resetSystem, revealFile, promptFolderDialog, sites };
