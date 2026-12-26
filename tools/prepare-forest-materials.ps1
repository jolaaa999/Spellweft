# 森林材质包 v0.3 → 运行时资源准备（可重复执行，幂等）
#
# 为什么需要这一步：
# - 源包是散装 PNG（ground/cliff/transitions/props），运行时需要固定 URL、可寻址的图集和显式 ID；
# - 装饰道具是异构尺寸（51~183px），SpriteManager 要求等宽单元格 → 必须拼成图集；
# - 16 张邻接遮罩需要按 alpha 语义重排成「code → 单元格」的图集，运行时才能用位掩码直接算 UV。
#
# 约束：所有裁切/拼版参数只出现在这里和产出的 material-manifest.json，
# 业务代码不允许硬编码 crop 数值。

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'

$repo    = Split-Path -Parent $PSScriptRoot
$src     = Join-Path $repo 'Spellweft_A3E6979DE8A88C%85_v0.3\assets\art\materials\forest-v0.3'
$dst     = Join-Path $repo 'apps\web\public\assets\art\materials\forest-v0.3'
$derived = Join-Path $dst 'derived'

if (-not (Test-Path $src)) { throw "找不到源材质包：$src" }
foreach ($d in @($dst, (Join-Path $dst 'ground'), (Join-Path $dst 'cliff'), (Join-Path $dst 'noise'), $derived)) {
  New-Item -ItemType Directory -Force $d | Out-Null
}

# ---------- 1. 平铺材质：原样拷贝 ----------
$copy = @(
  @('ground\grass_base_clean.png','ground'),    @('ground\grass_shadow_clean.png','ground'),
  @('ground\dirt_base_clean.png','ground'),     @('ground\rock_base_clean.png','ground'),
  @('ground\leaf_mull_clean.png','ground'),     @('ground\forest_soil_clean.png','ground'),
  @('ground\grass_meadow_01.png','ground'),     @('ground\grass_herbs_02.png','ground'),
  @('ground\dirt_forest_01.png','ground'),      @('ground\moss_stone_01.png','ground'),
  @('ground\leaf_litter_01.png','ground'),      @('ground\dark_soil_01.png','ground'),
  @('cliff\cliff_rock_face_01.png','cliff'),    @('cliff\cliff_rock_face_02.png','cliff'),
  @('cliff\cliff_root_face_01.png','cliff'),    @('cliff\grass_lip_alpha_01.png','cliff'),
  @('transitions\noise_low_frequency.png','noise'),
  @('transitions\noise_medium_frequency.png','noise'),
  @('transitions\noise_fine_erosion.png','noise')
)
foreach ($pair in $copy) {
  Copy-Item -Force (Join-Path $src $pair[0]) (Join-Path (Join-Path $dst $pair[1]) (Split-Path $pair[0] -Leaf))
}
Write-Output ('copied ' + $copy.Count + ' tiles')

# ---------- 2. 装饰图集：4x4 / 每格 256px / 原像素不放大 / 底边对齐 ----------
$propOrder = @(
  'bush_plain_01','bush_flower_01','shrub_broad_01','wide_leaves_01',
  'flower_white_01','flower_pink_01','flower_blue_01','mushroom_red_01',
  'mushroom_orange_01','pebbles_01','rocks_group_01','rocks_group_02',
  'tree_stump_01','fallen_roots_01'
)
$cell = 256; $cols = 4; $rows = 4; $margin = 10
$atlas = New-Object System.Drawing.Bitmap ($cell * $cols), ($cell * $rows)
$ag = [System.Drawing.Graphics]::FromImage($atlas)
$ag.Clear([System.Drawing.Color]::FromArgb(0,0,0,0))
$ag.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$propsMeta = @(); $i = 0
foreach ($name in $propOrder) {
  $img = [System.Drawing.Image]::FromFile((Join-Path $src ("props\$name.png")))
  # 不放大：源图最大 183px，256 单元格足够原样放入
  $scale = [math]::Min(1.0, [math]::Min(($cell - $margin) / $img.Width, ($cell - 2 * $margin) / $img.Height))
  $w = [int][math]::Round($img.Width * $scale); $h = [int][math]::Round($img.Height * $scale)
  $col = $i % $cols; $row = [math]::Floor($i / $cols)
  $ag.DrawImage($img, ($col * $cell + [int](($cell - $w) / 2)), ($row * $cell + ($cell - $margin - $h)), $w, $h)
  $propsMeta += [ordered]@{
    id = 'forest.' + $name; cell = $i; contentW = $w; contentH = $h
    srcW = $img.Width; srcH = $img.Height
    source = 'assets/art/materials/forest-v0.3/props/' + $name + '.png'
  }
  $img.Dispose(); $i++
}
$ag.Dispose(); $atlas.Save((Join-Path $derived 'props-atlas.png'), [System.Drawing.Imaging.ImageFormat]::Png); $atlas.Dispose()
Write-Output ('props atlas: ' + $propsMeta.Count + ' cells')

# ---------- 3. 邻接遮罩图集：cell 索引 = fadeCode ----------
# 实测（tools 里的测量方法见报告）：blend_nesw_XX 淡出的边集合 = 0x0f XOR XX，
# 重新按 fadeCode 摆放后，运行时用「未连接边」的位掩码就能直接取到对应遮罩。
$maskCell = 256
$maskAtlas = New-Object System.Drawing.Bitmap ($maskCell * 4), ($maskCell * 4)
$mg = [System.Drawing.Graphics]::FromImage($maskAtlas)
$mg.Clear([System.Drawing.Color]::FromArgb(0,0,0,0))
$mg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
for ($code = 0; $code -lt 16; $code++) {
  $img = [System.Drawing.Image]::FromFile((Join-Path $src ('transitions\blend_nesw_{0:x2}.png' -f (0x0f - $code))))
  $mg.DrawImage($img, (($code % 4) * $maskCell), ([math]::Floor($code / 4) * $maskCell), $maskCell, $maskCell)
  $img.Dispose()
}
$mg.Dispose(); $maskAtlas.Save((Join-Path $derived 'masks-atlas.png'), [System.Drawing.Imaging.ImageFormat]::Png); $maskAtlas.Dispose()
Write-Output 'masks atlas: 16 cells'

# ---------- 4. 运行时 manifest ----------
$manifest = [ordered]@{
  pack = 'spellweft-forest-materials-v0.3'
  revision = 1
  generatedBy = 'tools/prepare-forest-materials.ps1'
  note = '视觉层资源。empty 仍是可通行格；贴图不参与碰撞/耐久判定。'
  version = 'art03-1'
  textures = [ordered]@{
    groundGrass     = [ordered]@{ url='ground/grass_base_clean.png';   size=@(512,512); wrap='wrap' }
    groundGrassDark = [ordered]@{ url='ground/grass_shadow_clean.png'; size=@(512,512); wrap='wrap' }
    groundDirt      = [ordered]@{ url='ground/dirt_base_clean.png';    size=@(512,512); wrap='wrap' }
    groundRock      = [ordered]@{ url='ground/rock_base_clean.png';    size=@(512,512); wrap='wrap' }
    groundLeafMull  = [ordered]@{ url='ground/leaf_mull_clean.png';    size=@(512,512); wrap='wrap' }
    groundSoil      = [ordered]@{ url='ground/forest_soil_clean.png';  size=@(512,512); wrap='wrap' }
    detailHerbs     = [ordered]@{ url='ground/grass_herbs_02.png';     size=@(512,512); wrap='wrap' }
    detailMeadow    = [ordered]@{ url='ground/grass_meadow_01.png';    size=@(512,512); wrap='wrap' }
    detailLitter    = [ordered]@{ url='ground/leaf_litter_01.png';     size=@(512,512); wrap='wrap' }
    detailMossStone = [ordered]@{ url='ground/moss_stone_01.png';      size=@(512,512); wrap='wrap' }
    cliffRockA      = [ordered]@{ url='cliff/cliff_rock_face_01.png';  size=@(512,512); wrap='wrap' }
    cliffRockB      = [ordered]@{ url='cliff/cliff_rock_face_02.png';  size=@(512,512); wrap='wrap' }
    cliffRoot       = [ordered]@{ url='cliff/cliff_root_face_01.png';  size=@(512,512); wrap='wrap' }
    grassLip        = [ordered]@{ url='cliff/grass_lip_alpha_01.png';  size=@(512,128); wrap='wrapU' }
    noiseLow        = [ordered]@{ url='noise/noise_low_frequency.png';    size=@(512,512); wrap='wrap' }
    noiseMedium     = [ordered]@{ url='noise/noise_medium_frequency.png'; size=@(512,512); wrap='wrap' }
    noiseFine       = [ordered]@{ url='noise/noise_fine_erosion.png';     size=@(512,512); wrap='wrap' }
  }
  atlases = [ordered]@{
    props = [ordered]@{
      url='derived/props-atlas.png'; size=@(1024,1024); cell=$cell; cols=$cols; rows=$rows; bottomMargin=$margin
      props=$propsMeta
    }
    masks = [ordered]@{
      url='derived/masks-atlas.png'; size=@(1024,1024); cell=$maskCell; cols=4; rows=4; inset=2
      bits=[ordered]@{ N=1; E=2; S=4; W=8 }
      cellByCode='row=floor(code/4), col=code%4；code 的每一位表示该边淡出'
    }
  }
}
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $dst 'material-manifest.json'), ($manifest | ConvertTo-Json -Depth 8), $utf8)
Write-Output ('manifest written: ' + (Join-Path $dst 'material-manifest.json'))
Get-ChildItem -Recurse -File $dst | ForEach-Object { $_.FullName.Replace($dst + '\','') + '  ' + [math]::Round($_.Length/1024) + 'KB' }
