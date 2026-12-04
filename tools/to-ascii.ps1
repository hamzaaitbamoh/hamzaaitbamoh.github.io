param(
  [string]$Image,
  [string]$Out,
  [int]$Cols = 180,
  [double]$CropTop = 0.22,     # fraction of height to drop from the top
  [double]$CropBottom = 0.88,  # fraction of height to keep up to
  [double]$CharAspect = 0.55   # char width / line height
)
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Bitmap]::FromFile($Image)
$y0 = [int]($src.Height * $CropTop); $y1 = [int]($src.Height * $CropBottom)
$cropH = $y1 - $y0
$rows = [int]($Cols * ($cropH / $src.Width) * $CharAspect)

# downscale the cropped region to Cols x Rows (high quality averaging)
$small = New-Object System.Drawing.Bitmap $Cols, $rows
$g = [System.Drawing.Graphics]::FromImage($small)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $Cols, $rows), (New-Object System.Drawing.Rectangle 0, $y0, $src.Width, $cropH), [System.Drawing.GraphicsUnit]::Pixel)
$g.Dispose(); $src.Dispose()

# luminance + histogram equalisation so the mostly-grey painting keeps detail
$lum = New-Object 'double[,]' $rows, $Cols
$all = New-Object System.Collections.Generic.List[double]
for ($y = 0; $y -lt $rows; $y++) { for ($x = 0; $x -lt $Cols; $x++) {
  $c = $small.GetPixel($x, $y)
  $l = (0.2126 * $c.R + 0.7152 * $c.G + 0.0722 * $c.B) / 255
  $lum[$y, $x] = $l; $all.Add($l)
} }
$small.Dispose()
$sorted = $all.ToArray(); [Array]::Sort($sorted)
$n = $sorted.Length

# dark page: bright pixels -> dense glyphs. No < > & so it is HTML-safe.
$ramp = " .,:;~-=+*!?ixcoa#%@"
$sb = New-Object System.Text.StringBuilder
for ($y = 0; $y -lt $rows; $y++) {
  for ($x = 0; $x -lt $Cols; $x++) {
    $v = $lum[$y, $x]
    $rank = [Array]::BinarySearch($sorted, $v); if ($rank -lt 0) { $rank = -$rank - 1 }
    $eq = $rank / ($n - 1)
    $i = [int][Math]::Floor($eq * ($ramp.Length - 1))
    [void]$sb.Append($ramp[$i])
  }
  [void]$sb.Append("`n")
}
[IO.File]::WriteAllText($Out, $sb.ToString().TrimEnd("`n"), (New-Object System.Text.UTF8Encoding $false))
"cols=$Cols rows=$rows"
