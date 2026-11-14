# Opens a DOCX in Microsoft Word without showing it (COM automation), read-only and not added to the
# recent files, and reports what Word sees: paragraphs, headings by style, list paragraphs, tables,
# pictures (with their alternative text), hyperlinks, footnotes. Word is closed again without saving.
# Optional (milestone 8): run only when Word is installed and MDEDIT_E2E_WORD=1. A Word that was
# already running is left alone: the script refuses to run then.
param([Parameter(Mandatory)] [string] $File)
$before = @(Get-Process WINWORD -ErrorAction SilentlyContinue)
if ($before.Count -gt 0) { Write-Output '{"skipped":"Word is running"}'; exit 0 }
try { $word = New-Object -ComObject Word.Application } catch { Write-Output '{"skipped":"no Word"}'; exit 0 }
try {
  $word.Visible = $false
  $word.DisplayAlerts = 0
  # Open(FileName, ConfirmConversions, ReadOnly, AddToRecentFiles)
  $doc = $word.Documents.Open($File, $false, $true, $false)
  $styles = @{}
  $lists = 0
  foreach ($p in $doc.Paragraphs) {
    $name = $p.Range.ParagraphFormat.Style.NameLocal
    $styles[$name] = 1 + [int]$styles[$name]
    if ($p.Range.ListFormat.ListType -ne 0) { $lists++ }
  }
  $alts = @()
  foreach ($s in $doc.InlineShapes) { $alts += [string]$s.AlternativeText }
  $out = [ordered]@{
    version = $word.Version
    paragraphs = $doc.Paragraphs.Count
    styles = $styles
    listParagraphs = $lists
    tables = $doc.Tables.Count
    pictures = $doc.InlineShapes.Count
    alt = $alts
    hyperlinks = $doc.Hyperlinks.Count
    footnotes = $doc.Footnotes.Count
    footnote1 = if ($doc.Footnotes.Count -gt 0) { $doc.Footnotes.Item(1).Range.Text } else { "" }
    pages = $doc.ComputeStatistics(2)
  }
  $doc.Close(0)
  Write-Output ($out | ConvertTo-Json -Compress -Depth 4)
} catch {
  Write-Output (@{ error = $_.Exception.Message } | ConvertTo-Json -Compress)
} finally {
  try { $word.Quit(0) } catch {}
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
  Start-Sleep -Milliseconds 500
  # Only the Word this script started.
  Get-Process WINWORD -ErrorAction SilentlyContinue | Where-Object { $before.Id -notcontains $_.Id } | Stop-Process -Force -ErrorAction SilentlyContinue
}
