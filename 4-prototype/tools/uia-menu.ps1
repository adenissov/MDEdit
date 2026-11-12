# Lists the items of an open native context menu that belongs to the given process tree (UI Automation),
# and optionally invokes one item by name. Reads only our own prototype's UI. Output: JSON.
param([string]$Pids = "", [string]$Invoke = "")
$PidList = @($Pids -split "," | Where-Object { $_ } | ForEach-Object { [int]$_ })
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$AE = [System.Windows.Automation.AutomationElement]
$CT = [System.Windows.Automation.ControlType]
$root = $AE::RootElement
$menus = $root.FindAll([System.Windows.Automation.TreeScope]::Children,
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::Menu)))
$out = @()
foreach ($m in $menus) {
  if ($PidList.Count -and -not ($PidList -contains $m.Current.ProcessId)) { continue }
  $items = $m.FindAll([System.Windows.Automation.TreeScope]::Descendants,
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $CT::MenuItem)))
  $names = @(); foreach ($i in $items) { $names += $i.Current.Name }
  $invoked = $null
  if ($Invoke) {
    foreach ($i in $items) {
      if ($i.Current.Name -eq $Invoke) {
        try { $i.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke(); $invoked = "ok" } catch { $invoked = "error: $_" }
        break
      }
    }
  }
  $out += [pscustomobject]@{ pid = $m.Current.ProcessId; class = $m.Current.ClassName; items = $names; invoked = $invoked }
}
# also report top-level windows of those processes that are not menus (diagnostics)
ConvertTo-Json -Depth 4 -InputObject @($out)
