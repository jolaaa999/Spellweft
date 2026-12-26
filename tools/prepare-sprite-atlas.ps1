# 角色图集加边：原图集每格 196px 且内容贴边（包围盒实测 x=2..193），
# SpriteManager 按格取 UV + 线性采样时格子边缘会采到隔壁格的像素，
# 屏幕上就表现为「角色被一个矩形框住 / 被直线切掉」。
# 这里把每格内容居中画进 200px 的格子、四周留 2px 全透明，采样越界只会采到透明，
# 边缘因此是干净的轮廓。生成物是派生资源，原图集不动。
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Join-Path (Split-Path -Parent $PSScriptRoot) 'apps\web\public\assets\art\characters'
$src = Join-Path $root 'characters-atlas.png'
$dst = Join-Path $root 'characters-atlas-padded.png'
$bmp = [System.Drawing.Bitmap]::FromFile($src)
$cell = 196
$pad = 2
$out = $cell + $pad * 2
$cols = [int]($bmp.Width / $cell)
$rows = [int]($bmp.Height / $cell)
$canvas = New-Object System.Drawing.Bitmap ($cols * $out), ($rows * $out), ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($canvas)
$g.Clear([System.Drawing.Color]::Transparent)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::Half
for ($r = 0; $r -lt $rows; $r++) {
  for ($c = 0; $c -lt $cols; $c++) {
    $srcRect = New-Object System.Drawing.Rectangle ($c * $cell), ($r * $cell), $cell, $cell
    $dstRect = New-Object System.Drawing.Rectangle ($c * $out + $pad), ($r * $out + $pad), $cell, $cell
    $g.DrawImage($bmp, $dstRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  }
}
$g.Dispose()
$canvas.Save($dst, [System.Drawing.Imaging.ImageFormat]::Png)
$canvas.Dispose(); $bmp.Dispose()
Write-Output ('padded atlas: ' + (Get-Item $dst).FullName + ' ' + [int]((Get-Item $dst).Length / 1024) + 'KB  grid=' + ($cols * $out) + 'x' + ($rows * $out) + ' cell=' + $out)