# 授权包自检脚本（PowerShell）
# 用法：pwsh -File verify.ps1
# 校验授权包自身的完整性：文件齐备、排除项到位、声明互相一致。

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$fail = 0

function Check($name, $ok, $detail) {
    if ($ok) { Write-Host "  [OK]   $name" -ForegroundColor Green }
    else { Write-Host "  [FAIL] $name  $detail" -ForegroundColor Red; $script:fail++ }
}

Write-Host "`n== 1. 必需文件 ==" -ForegroundColor Cyan
$required = @(
    'LICENSE', 'LICENSE-MODEL.txt', 'NOTICE.md', 'README.md',
    '.gitignore', 'package.json',
    'docs\MODEL-SETUP.md', 'docs\CUBISM-CORE-SETUP.md',
    'resources\app\NOTICE.md', 'resources\app\package.json'
)
foreach ($f in $required) {
    $p = Join-Path $root $f
    Check $f (Test-Path $p) "缺失"
}

Write-Host "`n== 2. 排除项不得进入分发范围 ==" -ForegroundColor Cyan
# 两种情况分开判：已 git init 的工作副本，看 index；纯文件包，看磁盘。
$isRepo = Test-Path (Join-Path $root '.git')
if ($isRepo) {
    Write-Host "  (检测到 .git，按 git index 判定)" -ForegroundColor DarkGray
    $tracked = @(git -C $root ls-files)
    Check 'core 未被 git 跟踪' (($tracked -match 'live2dcubismcore\.min\.js').Count -eq 0) "已被跟踪"
    Check 'model 素材未被 git 跟踪' (($tracked -match 'assets/model/').Count -eq 0) `
        "被跟踪 $((($tracked -match 'assets/model/')).Count) 个"
    Check 'exe 未被 git 跟踪' (($tracked -match '\.exe$').Count -eq 0) "已被跟踪"
} else {
    Write-Host "  (纯文件包，按磁盘判定)" -ForegroundColor DarkGray
    Check 'core 不在包内' `
        (-not (Test-Path (Join-Path $root 'resources\app\vendor\live2dcubismcore.min.js'))) "不该存在"
    $modelDir = Join-Path $root 'resources\app\assets\model'
    $modelFiles = if (Test-Path $modelDir) { @(Get-ChildItem $modelDir -Recurse -File) } else { @() }
    Check 'assets/model 无素材文件' ($modelFiles.Count -eq 0) "发现 $($modelFiles.Count) 个文件"
}

Write-Host "`n== 3. .gitignore 覆盖关键排除 ==" -ForegroundColor Cyan
$gi = Get-Content (Join-Path $root '.gitignore') -Raw -Encoding UTF8
Check '忽略 live2dcubismcore.min.js' ($gi -match 'live2dcubismcore\.min\.js') ""
Check '忽略 assets/model/' ($gi -match 'resources/app/assets/model/') ""
Check '忽略 pet-data/' ($gi -match 'pet-data/') ""
Check '忽略 *.exe' ($gi -match '\*\.exe') ""
Check '忽略 .env' ($gi -match '\.env') ""

Write-Host "`n== 4. package.json 授权字段 ==" -ForegroundColor Cyan
foreach ($pkgRel in @('package.json', 'resources\app\package.json')) {
    $pkg = Get-Content (Join-Path $root $pkgRel) -Raw -Encoding UTF8 | ConvertFrom-Json
    Check "$pkgRel 有 license 字段" ($null -ne $pkg.license -and $pkg.license -ne '') ""
    Check "$pkgRel license=MIT" ($pkg.license -eq 'MIT') "实为 '$($pkg.license)'"
    Check "$pkgRel 有 author" ($null -ne $pkg.author) ""
}

Write-Host "`n== 5. LICENSE 的 SCOPE 段 ==" -ForegroundColor Cyan
$lic = Get-Content (Join-Path $root 'LICENSE') -Raw -Encoding UTF8
Check '含 SCOPE 段' ($lic -match 'SCOPE') ""
Check '排除 model 目录' ($lic -match 'assets/model') ""
Check '排除 live2dcubismcore' ($lic -match 'live2dcubismcore') ""
Check '声明 Core 非 MIT' ($lic -match 'NOT MIT|not MIT') ""

Write-Host "`n== 6. NOTICE 三方署名 ==" -ForegroundColor Cyan
$notice = Get-Content (Join-Path $root 'NOTICE.md') -Raw -Encoding UTF8
foreach ($who in @('氵六青', '上善无形', 'ZipZipPipe')) {
    Check "署名 $who" ($notice -match [regex]::Escape($who)) ""
}
Check '含 CC BY-NC-SA 4.0' ($notice -match 'CC BY-NC-SA 4\.0') ""
Check '含 EULA 链接' ($notice -match 'live2d-proprietary-software-license-agreement') ""
Check '含 pixi-live2d-display MIT 全文' ($notice -match 'Copyright \(c\) 2020 Guan') ""

Write-Host "`n== 7. README 不得暗示官方认证 ==" -ForegroundColor Cyan
$readme = Get-Content (Join-Path $root 'README.md') -Raw -Encoding UTF8
# 只检查"声称"语境：同一行里出现禁用词但带有禁止/否定措辞的（不得/不要/禁止/切勿）不算违规。
$banned = @('官方认证', '官方推荐', '官方认可', '官方合作', 'official partner')
$violations = @()
foreach ($line in ($readme -split "`r?`n")) {
    $isProhibition = $line -match '不得|不要|禁止|切勿|不构成|不算'
    foreach ($w in $banned) {
        if (-not $isProhibition -and $line -match [regex]::Escape($w)) {
            $violations += "$w :: $($line.Trim())"
        }
    }
}
Check '无官方背书措辞（禁用语境的除外）' ($violations.Count -eq 0) "命中：$($violations -join ' | ')"
Check 'README 指向 LICENSE-MODEL.txt' ($readme -match 'LICENSE-MODEL\.txt') ""
Check 'README 说明不进仓库的原因' ($readme -match '为什么不把模型放进仓库') ""

Write-Host "`n== 8. 文档计数与实测一致 ==" -ForegroundColor Cyan
$ms = Get-Content (Join-Path $root 'docs\MODEL-SETUP.md') -Raw -Encoding UTF8
Check 'MODEL-SETUP 写 59 文件' ($ms -match '59 个文件') ""
Check 'MODEL-SETUP 写 Sum 4110111' ($ms -match '4110111') ""

Write-Host ""
if ($fail -eq 0) {
    Write-Host "全部通过。" -ForegroundColor Green
    exit 0
} else {
    Write-Host "$fail 项未通过。" -ForegroundColor Red
    exit 1
}
