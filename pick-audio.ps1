# Open a native Windows audio file picker (STA WinForms) and print UTF-8 JSON to stdout.
# Pure ASCII without BOM for PowerShell 5.1 safety.
param()

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }

function Write-PickerJson([hashtable]$Obj) {
  $json = ($Obj | ConvertTo-Json -Compress)
  [Console]::Out.WriteLine($json)
  [Console]::Out.Flush()
}

$owner = $null
$dialog = $null
try {
  if ([System.Threading.Thread]::CurrentThread.GetApartmentState() -ne [System.Threading.ApartmentState]::STA) {
    Write-PickerJson @{ ok = $false; error = 'sta-required' }
    exit 1
  }
  Add-Type -AssemblyName System.Windows.Forms
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $false
  $owner.Opacity = 0
  $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
  $owner.Size = New-Object System.Drawing.Size(1, 1)
  $owner.Show()
  $owner.Activate()

  $dialog = New-Object System.Windows.Forms.OpenFileDialog
  $dialog.Title = 'Select Notification Audio File'
  $dialog.Filter = 'Audio Files (*.wav;*.mp3;*.m4a;*.wma;*.aac;*.flac;*.ogg;*.opus)|*.wav;*.mp3;*.m4a;*.wma;*.aac;*.flac;*.ogg;*.opus'
  $dialog.Multiselect = $false
  $dialog.CheckFileExists = $true
  $dialog.RestoreDirectory = $true

  $result = $dialog.ShowDialog($owner)
  if ($result -eq [System.Windows.Forms.DialogResult]::OK -and -not [string]::IsNullOrWhiteSpace($dialog.FileName)) {
    Write-PickerJson @{ ok = $true; path = [string]$dialog.FileName }
  } else {
    Write-PickerJson @{ ok = $true; cancelled = $true }
  }
  exit 0
} catch {
  $msg = ([string]$_.Exception.Message) -replace '[\r\n]+', ' '
  if ($msg.Length -gt 200) { $msg = $msg.Substring(0, 200) }
  Write-PickerJson @{ ok = $false; error = $msg }
  exit 1
} finally {
  if ($dialog) { try { $dialog.Dispose() } catch { } }
  if ($owner) {
    try { $owner.Close() } catch { }
    try { $owner.Dispose() } catch { }
  }
}
