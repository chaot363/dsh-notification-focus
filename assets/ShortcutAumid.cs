// origin: lead/deepseek-v4.1-flash | 2026-11-29T23:4x | 编译期源码：创建带 AppUserModelID 的快捷方式（install-aumid.ps1 优先加载同名 .dll）
//
// 为什么要有预编译 DLL（2026-11-29 真机根因）：
//   install-aumid.ps1 原来在用户机器上现场 Add-Type -TypeDefinition 编译这段 C#。Add-Type 会继承
//   LIB/INCLUDE，而真实用户的 LIB/INCLUDE 可能指向已删除的编译器目录（如 旧版 VC 目录）→ 编译失败 →
//   整个注册脚本中止 → 通知身份从来没注册上 → 一条通知都不弹。
//   这里在**开发期**用系统自带的 csc 编译成 assets/ShortcutAumid.dll，运行期只 Add-Type -Path
//   （不调用编译器），从此与 LIB/INCLUDE 无关。运行期编译路径保留作兜底（DLL 缺失/加载失败时）。
//
// 改编自 kongdexu/dsh-win-notify 的 DshToast.cs（MIT，见 THIRD_PARTY_NOTICES.md）：快捷方式必须写
// PKEY_AppUserModel_ID 并在 Commit 后二次 Save，否则 Windows 无法解析通知身份。
// 重新生成：见 tools/build-aumid-dll.mjs
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class DshShortcut
{
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellLinkW
    {
        void GetPath(StringBuilder pszFile, int cch, IntPtr pfd, uint fFlags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription(StringBuilder pszName, int cch);
        void SetDescription(string pszName);
        void GetWorkingDirectory(StringBuilder pszDir, int cch);
        void SetWorkingDirectory(string pszDir);
        void GetArguments(StringBuilder pszArgs, int cch);
        void SetArguments(string pszArgs);
        void GetHotkey(out short pwHotkey);
        void SetHotkey(short wHotkey);
        void GetShowCmd(out int piShowCmd);
        void SetShowCmd(int iShowCmd);
        void GetIconLocation(StringBuilder pszIconPath, int cch, out int piIcon);
        void SetIconLocation(string pszIconPath, int iIcon);
        void SetRelativePath(string pszPathRel, uint dwReserved);
        void Resolve(IntPtr hwnd, uint fFlags);
        void SetPath(string pszFile);
    }

    [ComImport, Guid("0000010B-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPersistFile
    {
        void GetClassID(out Guid pClassID);
        void IsDirty();
        void Load(string pszFileName, uint dwMode);
        void Save(string pszFileName, bool fRemember);
        void SaveCompleted(string pszFileName);
        void GetCurFile(out string ppszFileName);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct PROPERTYKEY { public Guid fmtid; public uint pid; }

    [StructLayout(LayoutKind.Explicit)]
    struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pwszVal;
        public void SetString(string s) { vt = 31; pwszVal = Marshal.StringToCoTaskMemUni(s); }
        public void Clear() { if (pwszVal != IntPtr.Zero) { Marshal.FreeCoTaskMem(pwszVal); pwszVal = IntPtr.Zero; } vt = 0; }
    }

    [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IPropertyStore
    {
        void GetCount(out uint cProps);
        void GetAt(uint iProp, out PROPERTYKEY pkey);
        void GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        void SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        void Commit();
    }

    static PROPERTYKEY AumidKey()
    {
        return new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
    }

    public static string Create(string lnkPath, string target, string args, string icon, string aumid)
    {
        try
        {
            Type t = Type.GetTypeFromCLSID(new Guid("00021401-0000-0000-C000-000000000046"));
            object obj = Activator.CreateInstance(t);
            IShellLinkW sl = (IShellLinkW)obj;
            sl.SetPath(target);
            sl.SetArguments(args);
            sl.SetIconLocation(icon, 0);
            IPersistFile pf = (IPersistFile)obj;
            pf.Save(lnkPath, true);
            IPropertyStore ps = (IPropertyStore)obj;
            PROPERTYKEY pkey = AumidKey();
            PROPVARIANT v = new PROPVARIANT();
            v.SetString(aumid);
            ps.SetValue(ref pkey, ref v);
            ps.Commit();
            v.Clear();
            // AUMID 只有在 Commit 之后再 Save 一次才会真正落盘（实测：只 Save 一次读回 vt=0）
            pf.Save(lnkPath, true);
            Marshal.ReleaseComObject(ps);
            Marshal.ReleaseComObject(pf);
            Marshal.ReleaseComObject(sl);
            Marshal.ReleaseComObject(obj);
            return "OK";
        }
        catch (Exception e)
        {
            return "FAIL: " + e.GetType().Name + ": " + e.Message;
        }
    }
}
