# Compiles just the guard's version and exit-code checks without Windows installation access.
param([string]$Source=(Join-Path $PSScriptRoot '../build/UpdateGuard.cs'))
$ErrorActionPreference='Stop'
$code=Get-Content -Raw -LiteralPath $Source
$head=$code.Substring(0,$code.IndexOf('    static FileStream Secure'))
$open=$code.Substring($code.IndexOf('using(var parent='))
$open=$open.Substring(0,$open.IndexOf('Root=Path.GetDirectoryName'))
$commit=[regex]::Match($code,'if\(Console\.ReadLine\(\)!="COMMIT".*?return 3;').Value
if(!$commit -or !$open){throw 'Guard source changed'}
$test=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'guard-test.cs.in') -Raw
$lab=Join-Path ([IO.Path]::GetTempPath()) ('guard-test-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $lab|Out-Null
$cs=Join-Path $lab guard.cs
$exe=Join-Path $lab guard.exe
$head+$test.Replace('// OPEN',$open).Replace('// COMMIT',$commit) | Set-Content -LiteralPath $cs -Encoding utf8
& "$env:windir/Microsoft.NET/Framework64/v4.0.30319/csc.exe" /nologo /nowarn:0169,0649 "/out:$exe" $cs
if($LASTEXITCODE){throw 'Compilation failed'}
& $exe
exit $LASTEXITCODE
