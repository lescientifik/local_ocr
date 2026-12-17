# List the physical cores: logical processors (mask), efficiency class, and the four-processor sets used by the benchmarks.
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Topo {
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetLogicalProcessorInformationEx(int rel, IntPtr buf, ref uint len);
  public static List<long[]> Read(int rel) {
    uint len = 0; GetLogicalProcessorInformationEx(rel, IntPtr.Zero, ref len);
    var p = Marshal.AllocHGlobal((int)len); var all = new List<long[]>();
    GetLogicalProcessorInformationEx(rel, p, ref len);
    for (int at = 0; at < len; ) {
      int size = Marshal.ReadInt32(p, at + 4);
      if (rel == 0) all.Add(new long[]{ Marshal.ReadByte(p, at + 9), Marshal.ReadInt64(p, at + 32) });
      else all.Add(new long[]{ Marshal.ReadByte(p, at + 8), Marshal.ReadInt32(p, at + 12), Marshal.ReadInt64(p, at + 40) });
      at += size;
    }
    Marshal.FreeHGlobal(p); return all;
  }
}
'@
$cores = [Topo]::Read(0)
foreach ($c in $cores) { 'coeur classe={0} masque=0x{1:X}' -f $c[0], $c[1] }
foreach ($c in [Topo]::Read(2)) { 'cache L{0} {1} Ko masque=0x{2:X}' -f $c[0], ($c[1] / 1024), $c[2] }
