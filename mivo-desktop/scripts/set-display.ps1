# Put the runner's virtual display into a mode big enough for the design's
# widest tier. The hosted Windows image runs at 1024x768, and a window wider
# than the screen is clamped by the OS, so the proof would land in tier C no
# matter what the app asks for.
#
# Best effort by design: if the mode is not offered, this says so and the
# proof still runs (the bar just lays out in whatever tier fits).

param(
  [int]$Width = 1920,
  [int]$Height = 1080
)

$ErrorActionPreference = "Continue"
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class MivoDisplay {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
  public struct DEVMODE {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
    public short dmSpecVersion;
    public short dmDriverVersion;
    public short dmSize;
    public short dmDriverExtra;
    public int dmFields;
    public int dmPositionX;
    public int dmPositionY;
    public int dmDisplayOrientation;
    public int dmDisplayFixedOutput;
    public short dmColor;
    public short dmDuplex;
    public short dmYResolution;
    public short dmTTOption;
    public short dmCollate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
    public short dmLogPixels;
    public int dmBitsPerPel;
    public int dmPelsWidth;
    public int dmPelsHeight;
    public int dmDisplayFlags;
    public int dmDisplayFrequency;
    public int dmICMMethod;
    public int dmICMIntent;
    public int dmMediaType;
    public int dmDitherType;
    public int dmReserved1;
    public int dmReserved2;
    public int dmPanningWidth;
    public int dmPanningHeight;
  }
  [DllImport("user32.dll", CharSet = CharSet.Ansi)]
  public static extern int EnumDisplaySettings(string deviceName, int modeNum, ref DEVMODE devMode);
  [DllImport("user32.dll", CharSet = CharSet.Ansi)]
  public static extern int ChangeDisplaySettings(ref DEVMODE devMode, int flags);

  public static string Set(int w, int h) {
    DEVMODE dm = new DEVMODE();
    dm.dmDeviceName = new string(new char[32]);
    dm.dmFormName = new string(new char[32]);
    dm.dmSize = (short)Marshal.SizeOf(typeof(DEVMODE));
    int mode = 0;
    while (EnumDisplaySettings(null, mode, ref dm) != 0) {
      if (dm.dmPelsWidth == w && dm.dmPelsHeight == h) {
        dm.dmFields = 0x80000 | 0x100000; // DM_PELSWIDTH | DM_PELSHEIGHT
        int rc = ChangeDisplaySettings(ref dm, 0);
        return "ChangeDisplaySettings(" + w + "x" + h + ") rc=" + rc;
      }
      mode++;
    }
    return "mode " + w + "x" + h + " not offered by this display (" + mode + " modes seen)";
  }
}
"@

try {
  $result = [MivoDisplay]::Set($Width, $Height)
  Write-Host "display: $result"
  Start-Sleep -Seconds 2
} catch {
  Write-Host "display: could not change the mode: $($_.Exception.Message)"
}
