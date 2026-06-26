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

async function resetSystem(req, res) {
  try {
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
    // Windows: Modern Vista-style IFileOpenDialog via PowerShell COM
    const script = `
[System.Reflection.Assembly]::LoadWithPartialName("System.windows.forms") | Out-Null
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.InitialDirectory = [Environment]::GetFolderPath("Desktop")
$dialog.Filter = "Folders|*.neverexists"
$dialog.CheckFileExists = $false
$dialog.CheckPathExists = $true
$dialog.FileName = "Save here"
$dialog.Title = "Select Download Destination Folder"
$dialog.ValidateNames = $false

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class NativeDialog {
    [DllImport("shell32.dll", CharSet=CharSet.Auto)]
    public static extern IntPtr SHBrowseForFolder(ref BROWSEINFO lpbi);
    [DllImport("shell32.dll", CharSet=CharSet.Auto)]
    public static extern bool SHGetPathFromIDList(IntPtr pidl, System.Text.StringBuilder pszPath);
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Auto)]
    public struct BROWSEINFO {
        public IntPtr hwndOwner; public IntPtr pidlRoot;
        public string pszDisplayName; public string lpszTitle;
        public uint ulFlags; public IntPtr lpfn; public IntPtr lParam; public int iImage;
    }
}
"@

$bi = New-Object NativeDialog+BROWSEINFO
$bi.lpszTitle = "Select Download Destination Folder"
$bi.ulFlags = 0x00000001 -bor 0x00000040
$pidl = [NativeDialog]::SHBrowseForFolder([ref]$bi)
if ($pidl -ne [IntPtr]::Zero) {
    $sb = New-Object System.Text.StringBuilder(260)
    [NativeDialog]::SHGetPathFromIDList($pidl, $sb) | Out-Null
    Write-Output $sb.ToString()
} else {
    Write-Output "CANCELLED"
}
    `;
    const tempScript = path.join(os.tmpdir(), 'ytsonic-folder-dialog.ps1');
    fs.writeFileSync(tempScript, script, 'utf8');

    exec(`powershell -NoProfile -ExecutionPolicy Bypass -STA -File "${tempScript}"`, { timeout: 60000 }, (err, stdout, stderr) => {
      const resultPath = (stdout || '').trim();
      if (err || !resultPath || resultPath === 'CANCELLED') {
        return res.json({ success: false, error: 'Cancelled' });
      }
      res.json({ success: true, path: resultPath });
    });
    return;
  }

  // Linux fallback: zenity
  exec(`zenity --file-selection --directory --title="Select Download Folder"`, (err, stdout) => {
    if (err) return res.json({ success: false, error: 'Cancelled' });
    const resultPath = stdout.trim();
    if (!resultPath) return res.json({ success: false, error: 'Cancelled' });
    res.json({ success: true, path: resultPath });
  });
}


module.exports = { resetSystem, promptFolderDialog };
