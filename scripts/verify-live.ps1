$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$oldPath = $env:QUICKOPS_DB_PATH
$port = 3101
$base = "http://127.0.0.1:$port"
$testDb = Join-Path $root ("data\live-test-" + [guid]::NewGuid().ToString("N") + ".sqlite")
$env:QUICKOPS_DB_PATH = $testDb
$server = $null

function Assert-Check($condition, $message) {
    if (-not $condition) { throw "FAIL: $message" }
    Write-Host "PASS: $message" -ForegroundColor Green
}
function Start-QueueServer {
    $script:server = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList @('node_modules/next/dist/bin/next','start','--port',"$port",'--hostname','127.0.0.1') -WorkingDirectory $root -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 30; $i++) {
        if ($script:server.HasExited) { throw 'Next.js server stopped unexpectedly.' }
        try { $null = Invoke-RestMethod "$base/api/queue" -TimeoutSec 2; return } catch { Start-Sleep -Milliseconds 500 }
    }
    throw 'Next.js server did not respond.'
}
function Stop-QueueServer {
    if ($script:server -and -not $script:server.HasExited) {
        Stop-Process -Id $script:server.Id -ErrorAction SilentlyContinue
        $script:server.WaitForExit(5000) | Out-Null
    }
    $script:server = $null
}
try {
    if (-not (Test-Path (Join-Path $root '.next\BUILD_ID'))) { throw 'Run npm run build first.' }
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { throw "Port $port is already in use. Close the existing local server first." }
    Start-QueueServer
    $seed = Invoke-RestMethod "$base/api/queue"
    Assert-Check ($seed.requests.Count -eq 9 -and $seed.agents.Count -eq 3) 'Fresh seed: 9 requests and 3 agents'
    $agents = Invoke-RestMethod "$base/api/agents"
    $requests = Invoke-RestMethod "$base/api/requests"
    Assert-Check ($agents.Count -eq 3 -and $requests.Count -eq 9) 'Agent and request list endpoints'
    $first = Invoke-RestMethod "$base/api/assign" -Method Post
    Assert-Check ($first.assignedCount -eq 6 -and ($first.unassignedIds -join ',') -eq 'R105,R106,R108') 'Exact first-run assignment'
    $before = Invoke-RestMethod "$base/api/queue" | ConvertTo-Json -Depth 10 -Compress
    $second = Invoke-RestMethod "$base/api/assign" -Method Post
    $after = Invoke-RestMethod "$base/api/queue" | ConvertTo-Json -Depth 10 -Compress
    Assert-Check ($second.assignedCount -eq 0 -and $before -ceq $after) 'Idempotent second run, unchanged state'
    $invalid = Invoke-WebRequest "$base/api/requests" -Method Post -ContentType 'application/json' -Body '{"title":"x","priority":7,"skill":"invalid","effortPoints":0}' -SkipHttpErrorCheck
    Assert-Check ($invalid.StatusCode -eq 400) 'Invalid request rejected with HTTP 400'
    $malformed = Invoke-WebRequest "$base/api/requests" -Method Post -ContentType 'application/json' -Body '{' -SkipHttpErrorCheck
    Assert-Check ($malformed.StatusCode -eq 400) 'Malformed JSON rejected with HTTP 400'
    $created = Invoke-WebRequest "$base/api/requests" -Method Post -ContentType 'application/json' -Body '{"title":"Live test data request","priority":3,"skill":"data","effortPoints":1}'
    Assert-Check ($created.StatusCode -eq 201) 'Create request returns HTTP 201'
    $item = $created.Content | ConvertFrom-Json
    $third = Invoke-RestMethod "$base/api/assign" -Method Post
    $state = Invoke-RestMethod "$base/api/queue"
    $newItem = $state.requests | Where-Object id -eq $item.id
    Assert-Check ($third.assignedCount -eq 1 -and $newItem.assignedAgentId -eq 'A3') 'New request uses remaining data capacity'
    $snapshot = $state | ConvertTo-Json -Depth 10 -Compress
    Stop-QueueServer
    Start-QueueServer
    $restarted = Invoke-RestMethod "$base/api/queue" | ConvertTo-Json -Depth 10 -Compress
    Assert-Check ($restarted -ceq $snapshot) 'State survives actual server restart'
    $page = Invoke-WebRequest "$base/"
    Assert-Check ($page.StatusCode -eq 200 -and $page.Content -match 'Request queue') 'Frontend route returns the queue page'
    Write-Host 'ALL LIVE HTTP CHECKS PASSED' -ForegroundColor Green
} finally {
    Stop-QueueServer
    $env:QUICKOPS_DB_PATH = $oldPath
    foreach ($p in @($testDb, "$testDb-journal", "$testDb-wal", "$testDb-shm")) {
        if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p }
    }
}
