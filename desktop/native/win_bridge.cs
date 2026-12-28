using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace StationCafeWinBridge
{
    internal static class NativeMethods
    {
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct LASTINPUTINFO
        {
            public uint cbSize;
            public uint dwTime;
        }

        public const int GWL_STYLE = -16;
        public const int GWL_EXSTYLE = -20;
        public const long WS_VISIBLE = 0x10000000L;
        public const long WS_EX_TOPMOST = 0x00000008L;
        public const long WS_EX_TOOLWINDOW = 0x00000080L;
        public const long WS_EX_LAYERED = 0x00080000L;
        public const long WS_EX_NOACTIVATE = 0x08000000L;
        public const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        public const int DWMWA_CLOAKED = 14;
        public const uint MONITOR_DEFAULTTONEAREST = 2;
        public const int SW_HIDE = 0;
        public const int SW_RESTORE = 9;
        public const int SW_SHOW = 5;
        public const int SW_SHOWNOACTIVATE = 4;
        public const uint LWA_ALPHA = 0x00000002;
        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_SHOWWINDOW = 0x0040;
        public const int VK_LBUTTON = 0x01;
        public const int VK_MENU = 0x12;
        public const short CF_HDROP = 15;

        [DllImport("user32.dll")]
        public static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll")]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
        private static extern IntPtr GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
        private static extern IntPtr SetWindowLong32(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        public static long GetWindowLongVal(IntPtr hWnd, int nIndex)
        {
            return IntPtr.Size == 8
                ? GetWindowLongPtr64(hWnd, nIndex).ToInt64()
                : GetWindowLong32(hWnd, nIndex).ToInt64();
        }

        public static long SetWindowLongVal(IntPtr hWnd, int nIndex, long value)
        {
            return IntPtr.Size == 8
                ? SetWindowLongPtr64(hWnd, nIndex, new IntPtr(value)).ToInt64()
                : SetWindowLong32(hWnd, nIndex, new IntPtr((int)value)).ToInt64();
        }

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out RECT pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

        [DllImport("user32.dll")]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [DllImport("user32.dll")]
        public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint crKey, byte bAlpha, uint dwFlags);

        [DllImport("ole32.dll")]
        public static extern int OleInitialize(IntPtr pvReserved);

        [DllImport("ole32.dll")]
        public static extern void OleUninitialize();

        [DllImport("ole32.dll")]
        public static extern int RegisterDragDrop(IntPtr hwnd, IOleDropTarget pDropTarget);

        [DllImport("ole32.dll")]
        public static extern int RevokeDragDrop(IntPtr hwnd);

        [DllImport("ole32.dll")]
        public static extern void ReleaseStgMedium(ref STGMEDIUM pmedium);

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        public static extern uint DragQueryFile(IntPtr hDrop, uint iFile, StringBuilder lpszFile, uint cch);
    }

    [ComImport, Guid("00000122-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IOleDropTarget
    {
        [PreserveSig]
        int DragEnter([In] System.Runtime.InteropServices.ComTypes.IDataObject pDataObj, [In] uint grfKeyState, [In] NativeMethods.POINT pt, [In, Out] ref uint pdwEffect);

        [PreserveSig]
        int DragOver([In] uint grfKeyState, [In] NativeMethods.POINT pt, [In, Out] ref uint pdwEffect);

        [PreserveSig]
        int DragLeave();

        [PreserveSig]
        int Drop([In] System.Runtime.InteropServices.ComTypes.IDataObject pDataObj, [In] uint grfKeyState, [In] NativeMethods.POINT pt, [In, Out] ref uint pdwEffect);
    }

    [ComImport, Guid("4657278B-411B-11d2-839A-00C04FD918D0"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IDropTargetHelper
    {
        void DragEnter([In] IntPtr hwndTarget, [In] System.Runtime.InteropServices.ComTypes.IDataObject pDataObject, [In] ref NativeMethods.POINT ppt, [In] uint dwEffect);
        void DragLeave();
        void DragOver([In] ref NativeMethods.POINT ppt, [In] uint dwEffect);
        void Drop([In] System.Runtime.InteropServices.ComTypes.IDataObject pDataObject, [In] ref NativeMethods.POINT ppt, [In] uint dwEffect);
        void Show([In, MarshalAs(UnmanagedType.Bool)] bool fShow);
    }

    /// <summary>
    /// Transparent topmost Win32 OLE IDropTarget overlay that ONLY activates while an external file drag
    /// is in progress! In DragEnter/DragOver it calls IDropTargetHelper::Show(FALSE) to hide Windows Explorer's
    /// large white preview box AND reads real file paths/extensions via CF_HDROP BEFORE drop!
    /// </summary>
    internal sealed class NativeDropTargetHost
    {
        private const uint DROPEFFECT_NONE = 0;
        private const uint DROPEFFECT_COPY = 1;
        private const uint DROPEFFECT_MOVE = 2;

        private readonly Action<string, Dictionary<string, object>> _emitEvent;
        private readonly object _zoneLock = new object();
        private bool _zoneActive = false;
        private int _zoneLeft = 0, _zoneTop = 0, _zoneRight = 0, _zoneBottom = 0;
        private int _coreLeft = 0, _coreTop = 0, _coreRight = 0, _coreBottom = 0;
        private volatile uint _desiredEffect = DROPEFFECT_COPY;
        private Thread _staThread;
        private DropOverlayForm _form;

        public NativeDropTargetHost(Action<string, Dictionary<string, object>> emitEvent)
        {
            _emitEvent = emitEvent;
        }

        public void Start()
        {
            if (_staThread != null) return;
            _staThread = new Thread(RunStaLoop);
            _staThread.SetApartmentState(ApartmentState.STA);
            _staThread.IsBackground = true;
            _staThread.Start();
        }

        public void SetDropZone(bool active, int left, int top, int right, int bottom, int coreLeft, int coreTop, int coreRight, int coreBottom)
        {
            lock (_zoneLock)
            {
                _zoneActive = active && (right - left >= 40) && (bottom - top >= 40);
                _zoneLeft = left;
                _zoneTop = top;
                _zoneRight = right;
                _zoneBottom = bottom;
                _coreLeft = coreLeft;
                _coreTop = coreTop;
                _coreRight = coreRight;
                _coreBottom = coreBottom;
            }
        }

        public void SetDragEffect(string effect)
        {
            _desiredEffect = string.Equals(effect, "move", StringComparison.OrdinalIgnoreCase)
                ? DROPEFFECT_MOVE
                : DROPEFFECT_COPY;
        }

        private void GetZoneSnapshot(out bool active, out int l, out int t, out int r, out int b, out int cl, out int ct, out int cr, out int cb)
        {
            lock (_zoneLock)
            {
                active = _zoneActive;
                l = _zoneLeft; t = _zoneTop; r = _zoneRight; b = _zoneBottom;
                cl = _coreLeft; ct = _coreTop; cr = _coreRight; cb = _coreBottom;
            }
        }

        private void RunStaLoop()
        {
            try
            {
                NativeMethods.OleInitialize(IntPtr.Zero);
                _form = new DropOverlayForm(this);
                Application.Run(_form);
            }
            catch { }
            finally
            {
                try { NativeMethods.OleUninitialize(); } catch { }
            }
        }

        private sealed class DropOverlayForm : Form, IOleDropTarget
        {
            private readonly NativeDropTargetHost _owner;
            private readonly System.Windows.Forms.Timer _pollTimer;
            private bool _registered = false;
            private bool _overlayShown = false;
            private bool _inDragSession = false;
            private bool _prevLButtonDown = false;
            private bool _prevAltDown = false;
            private bool _startedOutsideCat = false;
            private bool _approachEmitted = false;
            private long _lastOverEmitTick = 0;
            private long _cooldownUntilTick = 0;
            private string[] _activePaths = null;

            public DropOverlayForm(NativeDropTargetHost owner)
            {
                _owner = owner;
                FormBorderStyle = FormBorderStyle.None;
                ShowInTaskbar = false;
                StartPosition = FormStartPosition.Manual;
                BackColor = Color.Black;
                Bounds = new Rectangle(-32000, -32000, 10, 10);

                _pollTimer = new System.Windows.Forms.Timer();
                _pollTimer.Interval = 22;
                _pollTimer.Tick += OnPollTick;
            }

            protected override bool ShowWithoutActivation { get { return true; } }

            protected override CreateParams CreateParams
            {
                get
                {
                    CreateParams cp = base.CreateParams;
                    cp.ExStyle |= (int)(NativeMethods.WS_EX_TOPMOST | NativeMethods.WS_EX_TOOLWINDOW | NativeMethods.WS_EX_NOACTIVATE | NativeMethods.WS_EX_LAYERED);
                    return cp;
                }
            }

            protected override void OnHandleCreated(EventArgs e)
            {
                base.OnHandleCreated(e);
                // 1/255 alpha: 100% invisible to human eyes while remaining solid to Win32 OLE hit-testing!
                // CRITICAL: Intentionally do NOT invoke IDropTargetHelper::DragEnter/DragOver!
                // Windows Shell hides the giant white Explorer drag preview box automatically whenever
                // the active IDropTarget window does not request IDropTargetHelper rendering!
                NativeMethods.SetLayeredWindowAttributes(Handle, 0, 1, NativeMethods.LWA_ALPHA);
                NativeMethods.ShowWindow(Handle, NativeMethods.SW_HIDE);
                _overlayShown = false;

                try
                {
                    int hr = NativeMethods.RegisterDragDrop(Handle, this);
                    _registered = (hr == 0);
                }
                catch { _registered = false; }

                _pollTimer.Start();
            }

            protected override void OnHandleDestroyed(EventArgs e)
            {
                _pollTimer.Stop();
                if (_registered)
                {
                    try { NativeMethods.RevokeDragDrop(Handle); } catch { }
                    _registered = false;
                }
                base.OnHandleDestroyed(e);
            }

            private void HideOverlay()
            {
                if (_overlayShown)
                {
                    NativeMethods.ShowWindow(Handle, NativeMethods.SW_HIDE);
                    _overlayShown = false;
                }
            }

            private void PositionAndShowOverlay(int l, int t, int r, int b)
            {
                int w = Math.Max(40, r - l);
                int h = Math.Max(40, b - t);
                NativeMethods.SetWindowPos(
                    Handle,
                    NativeMethods.HWND_TOPMOST,
                    l, t, w, h,
                    NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_SHOWWINDOW
                );
                _overlayShown = true;
            }

            private void OnPollTick(object sender, EventArgs e)
            {
                if (!_registered) return;
                bool active;
                int zl, zt, zr, zb, cl, ct, cr, cb;
                _owner.GetZoneSnapshot(out active, out zl, out zt, out zr, out zb, out cl, out ct, out cr, out cb);

                bool altDown = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_MENU) & 0x8000) != 0;
                if (altDown != _prevAltDown)
                {
                    _prevAltDown = altDown;
                    _owner._emitEvent("modifier_state", new Dictionary<string, object>
                    {
                        { "altDown", altDown }
                    });
                }

                bool lDown = (NativeMethods.GetAsyncKeyState(NativeMethods.VK_LBUTTON) & 0x8000) != 0;
                NativeMethods.POINT cur;
                NativeMethods.GetCursorPos(out cur);

                if (lDown && !_prevLButtonDown)
                {
                    _startedOutsideCat = !(cur.X >= cl && cur.X <= cr && cur.Y >= ct && cur.Y <= cb);
                }
                else if (!lDown)
                {
                    _startedOutsideCat = false;
                }
                _prevLButtonDown = lDown;

                if (!active)
                {
                    if (_approachEmitted)
                    {
                        _approachEmitted = false;
                        _owner._emitEvent("drag_approach", new Dictionary<string, object> { { "active", false } });
                    }
                    if (!_inDragSession) HideOverlay();
                    return;
                }

                // Freeze cat idle wandering immediately whenever an external drag approaches within 240px!
                int catCx = (cl + cr) / 2;
                int catCy = (ct + cb) / 2;
                bool nearApproach = _inDragSession || (lDown && _startedOutsideCat
                    && Math.Abs(cur.X - catCx) <= 240
                    && Math.Abs(cur.Y - catCy) <= 240);
                if (nearApproach != _approachEmitted)
                {
                    _approachEmitted = nearApproach;
                    _owner._emitEvent("drag_approach", new Dictionary<string, object>
                    {
                        { "active", nearApproach },
                        { "x", cur.X },
                        { "y", cur.Y }
                    });
                }

                long nowTick = Environment.TickCount;
                if (_inDragSession)
                {
                    PositionAndShowOverlay(zl, zt, zr, zb);
                    if (!lDown)
                    {
                        _inDragSession = false;
                        _activePaths = null;
                        HideOverlay();
                        _owner._emitEvent("native_drag", new Dictionary<string, object> { { "phase", "leave" } });
                    }
                    return;
                }

                if (!lDown || nowTick < _cooldownUntilTick)
                {
                    HideOverlay();
                    return;
                }

                IntPtr sysDragHwnd = NativeMethods.FindWindow("SysDragImage", null);
                bool hasSysDrag = sysDragHwnd != IntPtr.Zero && NativeMethods.IsWindowVisible(sysDragHwnd);
                bool nearCatCore = _startedOutsideCat && cur.X >= (cl - 36) && cur.X <= (cr + 36) && cur.Y >= (ct - 36) && cur.Y <= (cb + 36);

                if (hasSysDrag || nearCatCore)
                {
                    // Before entering a drag session, only cover the cat's own body (+22px) so passing drags don't false-trigger!
                    PositionAndShowOverlay(cl - 22, ct - 22, cr + 22, cb + 22);
                }
                else
                {
                    HideOverlay();
                }
            }

            private static string[] ExtractFileDropPaths(System.Runtime.InteropServices.ComTypes.IDataObject dataObj)
            {
                if (dataObj == null) return new string[0];
                var fmt = new FORMATETC
                {
                    cfFormat = NativeMethods.CF_HDROP,
                    ptd = IntPtr.Zero,
                    dwAspect = DVASPECT.DVASPECT_CONTENT,
                    lindex = -1,
                    tymed = TYMED.TYMED_HGLOBAL
                };
                STGMEDIUM med;
                try
                {
                    dataObj.GetData(ref fmt, out med);
                }
                catch
                {
                    return new string[0];
                }

                var list = new List<string>();
                try
                {
                    if (med.unionmember != IntPtr.Zero)
                    {
                        uint count = NativeMethods.DragQueryFile(med.unionmember, 0xFFFFFFFFu, null, 0);
                        uint cap = Math.Min(count, 64u);
                        for (uint i = 0; i < cap; i++)
                        {
                            uint len = NativeMethods.DragQueryFile(med.unionmember, i, null, 0);
                            if (len == 0) continue;
                            var sb = new StringBuilder((int)len + 2);
                            if (NativeMethods.DragQueryFile(med.unionmember, i, sb, (uint)sb.Capacity) > 0)
                            {
                                string p = sb.ToString();
                                if (!string.IsNullOrWhiteSpace(p)) list.Add(p);
                            }
                        }
                    }
                }
                finally
                {
                    try { NativeMethods.ReleaseStgMedium(ref med); } catch { }
                }
                return list.ToArray();
            }

            private uint ResolveEffect(uint allowed)
            {
                uint want = _owner._desiredEffect;
                if ((allowed & want) != 0) return want;
                if ((allowed & DROPEFFECT_COPY) != 0) return DROPEFFECT_COPY;
                if ((allowed & DROPEFFECT_MOVE) != 0) return DROPEFFECT_MOVE;
                return DROPEFFECT_NONE;
            }

            int IOleDropTarget.DragEnter(System.Runtime.InteropServices.ComTypes.IDataObject pDataObj, uint grfKeyState, NativeMethods.POINT pt, ref uint pdwEffect)
            {
                string[] paths = ExtractFileDropPaths(pDataObj);
                if (paths.Length == 0)
                {
                    _inDragSession = false;
                    _activePaths = null;
                    pdwEffect = DROPEFFECT_NONE;
                    return 0;
                }

                _inDragSession = true;
                _activePaths = paths;
                pdwEffect = ResolveEffect(pdwEffect);

                // Expand instantly to full radial-wheel bounds so user can slide smoothly to any button!
                bool active;
                int zl, zt, zr, zb, cl, ct, cr, cb;
                _owner.GetZoneSnapshot(out active, out zl, out zt, out zr, out zb, out cl, out ct, out cr, out cb);
                PositionAndShowOverlay(zl, zt, zr, zb);

                _owner._emitEvent("native_drag", new Dictionary<string, object>
                {
                    { "phase", "enter" },
                    { "x", pt.X },
                    { "y", pt.Y },
                    { "paths", paths }
                });
                return 0;
            }

            int IOleDropTarget.DragOver(uint grfKeyState, NativeMethods.POINT pt, ref uint pdwEffect)
            {
                if (!_inDragSession || _activePaths == null || _activePaths.Length == 0)
                {
                    pdwEffect = DROPEFFECT_NONE;
                    return 0;
                }

                pdwEffect = ResolveEffect(pdwEffect);

                long now = Environment.TickCount;
                if (now - _lastOverEmitTick >= 16)
                {
                    _lastOverEmitTick = now;
                    _owner._emitEvent("native_drag", new Dictionary<string, object>
                    {
                        { "phase", "over" },
                        { "x", pt.X },
                        { "y", pt.Y }
                    });
                }
                return 0;
            }

            int IOleDropTarget.DragLeave()
            {
                if (_inDragSession)
                {
                    _inDragSession = false;
                    _activePaths = null;
                    _cooldownUntilTick = Environment.TickCount + 120;
                    HideOverlay();
                    _owner._emitEvent("native_drag", new Dictionary<string, object> { { "phase", "leave" } });
                }
                return 0;
            }

            int IOleDropTarget.Drop(System.Runtime.InteropServices.ComTypes.IDataObject pDataObj, uint grfKeyState, NativeMethods.POINT pt, ref uint pdwEffect)
            {
                string[] paths = ExtractFileDropPaths(pDataObj);
                if (paths.Length == 0 && _activePaths != null) paths = _activePaths;
                pdwEffect = paths.Length > 0 ? ResolveEffect(pdwEffect) : DROPEFFECT_NONE;

                _inDragSession = false;
                _activePaths = null;
                HideOverlay();

                if (paths.Length > 0)
                {
                    _owner._emitEvent("native_drag", new Dictionary<string, object>
                    {
                        { "phase", "drop" },
                        { "x", pt.X },
                        { "y", pt.Y },
                        { "paths", paths }
                    });
                }
                return 0;
            }
        }
    }

    // Pure COM P/Invoke for Windows Core Audio (WASAPI) Master Peak Meter — zero external SDK/NuGet!
    internal static class AudioMeterHelper
    {
        private static readonly Guid CLSID_MMDeviceEnumerator = new Guid("BCDE0395-E52F-467C-83D1-C4579291692E");
        private static readonly Guid IID_IAudioMeterInformation = new Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064");

        [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            int NotImpl1();
            [PreserveSig]
            int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
        }

        [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            [PreserveSig]
            int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        }

        [ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IAudioMeterInformation
        {
            [PreserveSig]
            int GetPeakValue(out float pfPeak);
        }

        private static IAudioMeterInformation _meter;
        private static long _lastInitAttemptTick;

        private static void EnsureMeter()
        {
            if (_meter != null) return;
            long now = Environment.TickCount;
            if (_lastInitAttemptTick != 0 && Math.Abs(now - _lastInitAttemptTick) < 5000) return;
            _lastInitAttemptTick = now;
            try
            {
                Type t = Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator);
                if (t == null) return;
                var enumerator = (IMMDeviceEnumerator)Activator.CreateInstance(t);
                IMMDevice dev;
                // eRender = 0, eMultimedia = 1
                if (enumerator.GetDefaultAudioEndpoint(0, 1, out dev) == 0 && dev != null)
                {
                    Guid iid = IID_IAudioMeterInformation;
                    object obj;
                    if (dev.Activate(ref iid, 23, IntPtr.Zero, out obj) == 0 && obj is IAudioMeterInformation)
                    {
                        _meter = (IAudioMeterInformation)obj;
                    }
                }
            }
            catch
            {
                _meter = null;
            }
        }

        public static double ReadPeak()
        {
            try
            {
                EnsureMeter();
                if (_meter == null) return 0.0;
                float peak = 0f;
                int hr = _meter.GetPeakValue(out peak);
                if (hr != 0)
                {
                    // Default audio device may have changed (e.g. headphones plugged/unplugged) -> reset & re-init next cycle
                    _meter = null;
                    return 0.0;
                }
                if (float.IsNaN(peak) || float.IsInfinity(peak)) return 0.0;
                return Math.Round(Math.Max(0.0, Math.Min(1.0, (double)peak)), 4);
            }
            catch
            {
                _meter = null;
                return 0.0;
            }
        }
    }

    internal sealed class Program
    {
        private static readonly object StdoutLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 4 * 1024 * 1024 };
        private static readonly HashSet<int> ExcludedPids = new HashSet<int>();
        private static readonly Dictionary<int, string> ProcNameCache = new Dictionary<int, string>();
        private static int _pollIntervalMs = 150;
        private static volatile bool _pushEnabled = false;
        private static volatile bool _audioEnabled = true;
        private static volatile bool _running = true;
        private static string _lastPushKey = "";
        private static long _lastAudioPushTick = 0;
        private static long _trackedHwndVal = 0;
        private static NativeDropTargetHost _dropHost = null;

        private static readonly HashSet<string> ShellClasses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
            "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland",
            "Windows.UI.Core.CoreWindow", "ApplicationFrameWindow"
        };

        private static void WriteLineJson(object payload)
        {
            string line = Json.Serialize(payload);
            lock (StdoutLock)
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
        }

        private static string GetProcessNameSafe(int pid)
        {
            if (pid <= 0) return "";
            string cached;
            if (ProcNameCache.TryGetValue(pid, out cached)) return cached;
            string name = "";
            try
            {
                using (Process p = Process.GetProcessById(pid))
                {
                    name = p.ProcessName ?? "";
                }
            }
            catch
            {
                name = "";
            }
            if (ProcNameCache.Count > 256) ProcNameCache.Clear();
            ProcNameCache[pid] = name;
            return name;
        }

        private static string GetWindowTitleSafe(IntPtr hwnd)
        {
            int len = NativeMethods.GetWindowTextLength(hwnd);
            if (len <= 0 || len > 512) return "";
            var sb = new StringBuilder(len + 1);
            NativeMethods.GetWindowText(hwnd, sb, sb.Capacity);
            return sb.ToString();
        }

        private static string GetClassNameSafe(IntPtr hwnd)
        {
            var sb = new StringBuilder(128);
            int n = NativeMethods.GetClassName(hwnd, sb, sb.Capacity);
            return n > 0 ? sb.ToString() : "";
        }

        private static bool IsCloaked(IntPtr hwnd)
        {
            int cloaked = 0;
            try
            {
                if (NativeMethods.DwmGetWindowAttribute(hwnd, NativeMethods.DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0)
                {
                    return cloaked != 0;
                }
            }
            catch { }
            return false;
        }

        private static bool TryGetVisualRect(IntPtr hwnd, out NativeMethods.RECT rect)
        {
            rect = new NativeMethods.RECT();
            try
            {
                if (NativeMethods.DwmGetWindowAttribute(hwnd, NativeMethods.DWMWA_EXTENDED_FRAME_BOUNDS, out rect, Marshal.SizeOf(typeof(NativeMethods.RECT))) == 0)
                {
                    if (rect.Right > rect.Left && rect.Bottom > rect.Top) return true;
                }
            }
            catch { }
            if (NativeMethods.GetWindowRect(hwnd, out rect))
            {
                return rect.Right > rect.Left && rect.Bottom > rect.Top;
            }
            return false;
        }

        private static Dictionary<string, object> RectToDict(NativeMethods.RECT r)
        {
            return new Dictionary<string, object>
            {
                { "left", r.Left },
                { "top", r.Top },
                { "right", r.Right },
                { "bottom", r.Bottom },
                { "width", r.Right - r.Left },
                { "height", r.Bottom - r.Top }
            };
        }

        private static bool IsShellClass(string className)
        {
            return className.Equals("Progman", StringComparison.OrdinalIgnoreCase)
                || className.Equals("WorkerW", StringComparison.OrdinalIgnoreCase)
                || className.Equals("Shell_TrayWnd", StringComparison.OrdinalIgnoreCase)
                || className.Equals("Shell_SecondaryTrayWnd", StringComparison.OrdinalIgnoreCase);
        }

        private static bool IsAntigravityWindow(string procName, string title, string className)
        {
            if (string.IsNullOrEmpty(procName) && string.IsNullOrEmpty(title)) return false;
            if (IsShellClass(className)) return false;
            bool procMatch = procName.IndexOf("antigravity", StringComparison.OrdinalIgnoreCase) >= 0;
            bool titleMatch = title.IndexOf("Antigravity", StringComparison.OrdinalIgnoreCase) >= 0;
            if (procMatch)
            {
                // Skip tiny DevTools / empty helper popups unless they look like main app windows
                if (title.StartsWith("DevTools", StringComparison.OrdinalIgnoreCase)) return false;
                return true;
            }
            if (titleMatch && procName.IndexOf("electron", StringComparison.OrdinalIgnoreCase) >= 0)
            {
                return true;
            }
            return false;
        }

        private static bool IsWindowFullscreen(IntPtr hwnd, NativeMethods.RECT rect, string className, bool minimized)
        {
            if (minimized || IsShellClass(className)) return false;
            IntPtr hMon = NativeMethods.MonitorFromWindow(hwnd, NativeMethods.MONITOR_DEFAULTTONEAREST);
            if (hMon == IntPtr.Zero) return false;
            var mi = new NativeMethods.MONITORINFO { cbSize = Marshal.SizeOf(typeof(NativeMethods.MONITORINFO)) };
            if (!NativeMethods.GetMonitorInfo(hMon, ref mi)) return false;
            int tol = 4;
            return rect.Left <= mi.rcMonitor.Left + tol
                && rect.Top <= mi.rcMonitor.Top + tol
                && rect.Right >= mi.rcMonitor.Right - tol
                && rect.Bottom >= mi.rcMonitor.Bottom - tol;
        }

        private static long GetIdleMs()
        {
            var lii = new NativeMethods.LASTINPUTINFO { cbSize = (uint)Marshal.SizeOf(typeof(NativeMethods.LASTINPUTINFO)) };
            if (!NativeMethods.GetLastInputInfo(ref lii)) return 0;
            uint nowTick = unchecked((uint)Environment.TickCount);
            uint diff = unchecked(nowTick - lii.dwTime);
            return diff;
        }

        private static bool IsComposerAreaVisible(NativeMethods.RECT agRect, List<NativeMethods.RECT> higherOccluders)
        {
            int w = agRect.Right - agRect.Left;
            int h = agRect.Bottom - agRect.Top;
            if (w < 200 || h < 160) return false;
            // Sample 6 points across the lower composer region where the Antigravity cat sits
            int[] xs = new int[] {
                agRect.Left + (int)(w * 0.22),
                agRect.Left + (int)(w * 0.48),
                agRect.Left + (int)(w * 0.72)
            };
            int[] ys = new int[] {
                Math.Max(agRect.Top + 40, agRect.Bottom - 165),
                Math.Max(agRect.Top + 40, agRect.Bottom - 95)
            };
            int visiblePoints = 0;
            foreach (int sx in xs)
            {
                foreach (int sy in ys)
                {
                    bool covered = false;
                    foreach (var occ in higherOccluders)
                    {
                        if (sx >= occ.Left && sx <= occ.Right && sy >= occ.Top && sy <= occ.Bottom)
                        {
                            covered = true;
                            break;
                        }
                    }
                    if (!covered) visiblePoints++;
                }
            }
            return visiblePoints >= 2;
        }

        private static Dictionary<string, object> CaptureState()
        {
            IntPtr fgHwnd = NativeMethods.GetForegroundWindow();
            var agWindows = new List<Dictionary<string, object>>();
            var perchTargets = new List<Dictionary<string, object>>();
            var higherOccluders = new List<NativeMethods.RECT>();
            Dictionary<string, object> fgInfo = null;
            bool anyFullscreen = false;

            NativeMethods.EnumWindows((hwnd, lParam) =>
            {
                if (!NativeMethods.IsWindowVisible(hwnd)) return true;
                if (IsCloaked(hwnd)) return true;

                uint pidU;
                NativeMethods.GetWindowThreadProcessId(hwnd, out pidU);
                int pid = (int)pidU;
                if (pid <= 0 || ExcludedPids.Contains(pid)) return true;

                string className = GetClassNameSafe(hwnd);
                string title = GetWindowTitleSafe(hwnd);
                string procName = GetProcessNameSafe(pid);
                long exStyle = NativeMethods.GetWindowLongVal(hwnd, NativeMethods.GWL_EXSTYLE);
                bool minimized = NativeMethods.IsIconic(hwnd);
                bool isFg = (hwnd == fgHwnd);
                bool isShell = IsShellClass(className);

                NativeMethods.RECT rect = default(NativeMethods.RECT);
                bool hasRect = !minimized && TryGetVisualRect(hwnd, out rect);
                int width = hasRect ? (rect.Right - rect.Left) : 0;
                int height = hasRect ? (rect.Bottom - rect.Top) : 0;
                bool isAg = IsAntigravityWindow(procName, title, className);
                bool isTool = (exStyle & NativeMethods.WS_EX_TOOLWINDOW) != 0;
                bool isNoAct = (exStyle & NativeMethods.WS_EX_NOACTIVATE) != 0;

                if (isFg)
                {
                    bool isFs = hasRect && IsWindowFullscreen(hwnd, rect, className, minimized);
                    if (isFs) anyFullscreen = true;
                    fgInfo = new Dictionary<string, object>
                    {
                        { "hwnd", hwnd.ToInt64().ToString() },
                        { "pid", pid },
                        { "processName", procName },
                        { "className", className },
                        { "title", title },
                        { "minimized", minimized },
                        { "isShell", isShell },
                        { "isAntigravity", isAg },
                        { "isFullscreen", isFs },
                        { "rect", hasRect ? RectToDict(rect) : null }
                    };
                }

                if (isAg && (minimized || (width >= 300 && height >= 200)))
                {
                    bool composerVis = !minimized && hasRect && IsComposerAreaVisible(rect, higherOccluders);
                    agWindows.Add(new Dictionary<string, object>
                    {
                        { "hwnd", hwnd.ToInt64().ToString() },
                        { "pid", pid },
                        { "title", title },
                        { "minimized", minimized },
                        { "foreground", isFg },
                        { "composerVisible", composerVis },
                        { "rect", hasRect ? RectToDict(rect) : null }
                    });
                }

                // Track normal higher Z-order non-shell windows as occluders for lower Antigravity windows
                if (!minimized && hasRect && !isShell && !isTool && !isNoAct && !isAg && width >= 180 && height >= 120)
                {
                    higherOccluders.Add(rect);
                }

                // Perchable desktop windows: visible, non-minimized, non-toolwindow, non-shell, reasonable size
                if (!minimized && hasRect && !isShell && !isTool && !isNoAct
                    && width >= 280 && height >= 160 && !string.IsNullOrEmpty(title)
                    && perchTargets.Count < 10)
                {
                    bool isFs = IsWindowFullscreen(hwnd, rect, className, false);
                    if (!isFs)
                    {
                        perchTargets.Add(new Dictionary<string, object>
                        {
                            { "hwnd", hwnd.ToInt64().ToString() },
                            { "pid", pid },
                            { "processName", procName },
                            { "title", title },
                            { "isForeground", isFg },
                            { "isAntigravity", isAg },
                            { "rect", RectToDict(rect) }
                        });
                    }
                }

                return true;
            }, IntPtr.Zero);

            // Pick best Antigravity window (foreground > composerVisible > visible > first minimized)
            Dictionary<string, object> bestAg = null;
            bool agFg = false;
            bool agVisible = false;
            bool agComposerVisible = false;
            foreach (var w in agWindows)
            {
                bool wFg = (bool)w["foreground"];
                bool wMin = (bool)w["minimized"];
                bool wCompVis = (bool)w["composerVisible"];
                if (wFg) agFg = true;
                if (!wMin) agVisible = true;
                if (wCompVis) agComposerVisible = true;
                if (bestAg == null) bestAg = w;
                else if (wFg) bestAg = w;
                else if (!(bool)bestAg["foreground"] && wCompVis && !(bool)bestAg["composerVisible"]) bestAg = w;
                else if (!(bool)bestAg["foreground"] && !(bool)bestAg["composerVisible"] && !wMin && (bool)bestAg["minimized"]) bestAg = w;
            }

            var agSummary = new Dictionary<string, object>
            {
                { "running", agWindows.Count > 0 },
                { "count", agWindows.Count },
                { "foreground", agFg },
                { "visible", agVisible },
                { "composerVisible", agComposerVisible },
                { "minimized", agWindows.Count > 0 && !agVisible },
                { "activeHwnd", bestAg != null ? bestAg["hwnd"] : "" },
                { "rect", bestAg != null ? bestAg["rect"] : null },
                { "windows", agWindows }
            };

            return new Dictionary<string, object>
            {
                { "ts", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() },
                { "idleMs", GetIdleMs() },
                { "audioPeak", _audioEnabled ? AudioMeterHelper.ReadPeak() : 0.0 },
                { "altDown", (NativeMethods.GetAsyncKeyState(NativeMethods.VK_MENU) & 0x8000) != 0 },
                { "fullscreenActive", anyFullscreen },
                { "foreground", fgInfo },
                { "antigravity", agSummary },
                { "perchTargets", perchTargets }
            };
        }

        private static bool FocusWindowHandle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !NativeMethods.IsWindow(hwnd)) return false;
            if (NativeMethods.IsIconic(hwnd))
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_RESTORE);
            }
            else
            {
                NativeMethods.ShowWindow(hwnd, NativeMethods.SW_SHOW);
            }

            IntPtr fg = NativeMethods.GetForegroundWindow();
            uint fgPid;
            uint fgTid = fg != IntPtr.Zero ? NativeMethods.GetWindowThreadProcessId(fg, out fgPid) : 0;
            uint targetPid;
            uint targetTid = NativeMethods.GetWindowThreadProcessId(hwnd, out targetPid);
            uint curTid = NativeMethods.GetCurrentThreadId();

            bool attachedFg = false;
            bool attachedTarget = false;
            try
            {
                if (fgTid != 0 && fgTid != curTid)
                    attachedFg = NativeMethods.AttachThreadInput(curTid, fgTid, true);
                if (targetTid != 0 && targetTid != curTid)
                    attachedTarget = NativeMethods.AttachThreadInput(curTid, targetTid, true);

                NativeMethods.BringWindowToTop(hwnd);
                return NativeMethods.SetForegroundWindow(hwnd);
            }
            finally
            {
                if (attachedTarget) NativeMethods.AttachThreadInput(curTid, targetTid, false);
                if (attachedFg) NativeMethods.AttachThreadInput(curTid, fgTid, false);
            }
        }

        private static bool FocusAntigravity(string preferredHwndStr)
        {
            long parsed;
            if (!string.IsNullOrEmpty(preferredHwndStr) && long.TryParse(preferredHwndStr, out parsed) && parsed != 0)
            {
                var h = new IntPtr(parsed);
                if (NativeMethods.IsWindow(h) && FocusWindowHandle(h)) return true;
            }
            var state = CaptureState();
            var ag = (Dictionary<string, object>)state["antigravity"];
            string best = ag["activeHwnd"] as string;
            if (!string.IsNullOrEmpty(best) && long.TryParse(best, out parsed) && parsed != 0)
            {
                return FocusWindowHandle(new IntPtr(parsed));
            }
            return false;
        }

        private static string BuildDiffKey(Dictionary<string, object> state)
        {
            // Ignore rapidly changing ts & audioPeak (audio is emitted via lightweight dedicated audio_meter event)
            var copy = new Dictionary<string, object>(state);
            copy.Remove("ts");
            copy.Remove("audioPeak");
            long idle = Convert.ToInt64(copy["idleMs"]);
            copy["idleSecBucket"] = idle >= 30000 ? (idle / 5000) : (idle / 1000);
            copy.Remove("idleMs");
            return Json.Serialize(copy);
        }

        private static void PushLoop()
        {
            double lastEmittedPeak = 0.0;
            while (_running)
            {
                if (_pushEnabled)
                {
                    try
                    {
                        var st = CaptureState();
                        string key = BuildDiffKey(st);
                        if (key != _lastPushKey)
                        {
                            _lastPushKey = key;
                            WriteLineJson(new Dictionary<string, object>
                            {
                                { "event", "windows_state" },
                                { "data", st }
                            });
                        }

                        if (_audioEnabled)
                        {
                            double peak = Convert.ToDouble(st["audioPeak"]);
                            long nowTick = Environment.TickCount;
                            bool activeAudio = peak > 0.008 || lastEmittedPeak > 0.008;
                            if (activeAudio && Math.Abs(nowTick - _lastAudioPushTick) >= 110)
                            {
                                _lastAudioPushTick = nowTick;
                                lastEmittedPeak = peak;
                                WriteLineJson(new Dictionary<string, object>
                                {
                                    { "event", "audio_meter" },
                                    { "data", new Dictionary<string, object> { { "peak", peak }, { "ts", st["ts"] } } }
                                });
                            }
                        }
                    }
                    catch { }
                }
                Thread.Sleep(Math.Max(60, _pollIntervalMs));
            }
        }

        // 60Hz ultra-lightweight single-window rect tracker when cat is perched on a moving window!
        private static void TrackedRectLoop()
        {
            string lastKey = "";
            while (_running)
            {
                long hv = Interlocked.Read(ref _trackedHwndVal);
                if (hv == 0)
                {
                    lastKey = "";
                    Thread.Sleep(110);
                    continue;
                }
                try
                {
                    var hwnd = new IntPtr(hv);
                    bool alive = NativeMethods.IsWindow(hwnd);
                    bool vis = alive && NativeMethods.IsWindowVisible(hwnd) && !IsCloaked(hwnd);
                    bool min = !alive || NativeMethods.IsIconic(hwnd);
                    NativeMethods.RECT rect = default(NativeMethods.RECT);
                    bool hasRect = vis && !min && TryGetVisualRect(hwnd, out rect);
                    string key = hasRect
                        ? string.Format("{0}:{1}:{2}:{3}:{4}", hv, rect.Left, rect.Top, rect.Right, rect.Bottom)
                        : string.Format("{0}:gone:{1}:{2}", hv, vis ? 1 : 0, min ? 1 : 0);

                    if (key != lastKey)
                    {
                        lastKey = key;
                        WriteLineJson(new Dictionary<string, object>
                        {
                            { "event", "tracked_rect" },
                            { "data", new Dictionary<string, object>
                                {
                                    { "hwnd", hv.ToString() },
                                    { "visible", vis },
                                    { "minimized", min },
                                    { "rect", hasRect ? RectToDict(rect) : null }
                                }
                            }
                        });
                    }
                }
                catch { }
                Thread.Sleep(16); // ~60Hz smooth zero-lag window perch tracking!
            }
        }

        // Native Windows CF_HDROP + Preferred DropEffect clipboard setter (supports files & folders, Copy=1 or Cut/Move=2)
        private static bool SetClipboardFilesNative(string[] paths, bool isCut)
        {
            if (paths == null || paths.Length == 0) return false;
            var valid = new StringCollection();
            foreach (string p in paths)
            {
                if (!string.IsNullOrWhiteSpace(p) && (File.Exists(p) || Directory.Exists(p)))
                {
                    valid.Add(p);
                }
            }
            if (valid.Count == 0) return false;

            bool ok = false;
            Exception err = null;
            var t = new Thread(() =>
            {
                try
                {
                    var data = new DataObject();
                    data.SetFileDropList(valid);
                    byte[] dropEffect = BitConverter.GetBytes(isCut ? 2 : 1); // 2=DROPEFFECT_MOVE (Cut), 1=DROPEFFECT_COPY
                    data.SetData("Preferred DropEffect", new MemoryStream(dropEffect));
                    Clipboard.SetDataObject(data, true, 6, 40);
                    ok = true;
                }
                catch (Exception ex)
                {
                    err = ex;
                }
            });
            t.SetApartmentState(ApartmentState.STA);
            t.Start();
            t.Join(2000);
            if (!ok && err != null) throw err;
            return ok;
        }

        private static bool HardenOverlayWindow(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero || !NativeMethods.IsWindow(hWnd)) return false;
            const long WS_POPUP = 0x80000000L;
            const long WS_CAPTION_BITS = 0x00CF0000L;
            const long WS_EX_FRAME_BITS = 0x00000301L;
            const uint SWP_NOSIZE = 0x0001;
            const uint SWP_NOMOVE = 0x0002;
            const uint SWP_NOZORDER = 0x0004;
            const uint SWP_NOACTIVATE = 0x0010;
            const uint SWP_FRAMECHANGED = 0x0020;

            long style = NativeMethods.GetWindowLongVal(hWnd, NativeMethods.GWL_STYLE);
            long newStyle = (style & ~WS_CAPTION_BITS) | WS_POPUP;
            if (newStyle != style)
            {
                NativeMethods.SetWindowLongVal(hWnd, NativeMethods.GWL_STYLE, newStyle);
            }

            long ex = NativeMethods.GetWindowLongVal(hWnd, NativeMethods.GWL_EXSTYLE);
            long newEx = (ex & ~WS_EX_FRAME_BITS) | NativeMethods.WS_EX_TOOLWINDOW;
            if (newEx != ex)
            {
                NativeMethods.SetWindowLongVal(hWnd, NativeMethods.GWL_EXSTYLE, newEx);
            }

            int ncPolicyDisabled = 1; // DWMNCRP_DISABLED
            NativeMethods.DwmSetWindowAttribute(hWnd, 2, ref ncPolicyDisabled, 4);
            int cornerDoNotRound = 1; // DWMWCP_DONOTROUND (Win11)
            NativeMethods.DwmSetWindowAttribute(hWnd, 33, ref cornerDoNotRound, 4);
            int borderNone = unchecked((int)0xFFFFFFFE); // DWMWA_COLOR_NONE (Win11)
            NativeMethods.DwmSetWindowAttribute(hWnd, 34, ref borderNone, 4);

            if (newStyle != style || newEx != ex)
            {
                NativeMethods.SetWindowPos(
                    hWnd,
                    IntPtr.Zero,
                    0, 0, 0, 0,
                    SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED
                );
            }

            // Electron's showInactive() on a focusable:false window re-shows the top-level Chrome_WidgetWin_1
            // and Intermediate D3D Window (so pixels draw), but can leave Chrome_RenderWidgetHostHWND without
            // WS_VISIBLE after an earlier hide() — causing all left/right clicks to miss Blink until restart!
            if (NativeMethods.IsWindowVisible(hWnd))
            {
                NativeMethods.EnumChildWindows(hWnd, (child, lParam) =>
                {
                    if (string.Equals(GetClassNameSafe(child), "Chrome_RenderWidgetHostHWND", StringComparison.Ordinal))
                    {
                        long cst = NativeMethods.GetWindowLongVal(child, NativeMethods.GWL_STYLE);
                        if ((cst & NativeMethods.WS_VISIBLE) == 0)
                        {
                            NativeMethods.ShowWindow(child, NativeMethods.SW_SHOWNOACTIVATE);
                        }
                    }
                    return true;
                }, IntPtr.Zero);
            }
            return true;
        }

        private static Dictionary<string, object> HandleCommand(string method, Dictionary<string, object> p)
        {
            switch (method)
            {
                case "ping":
                    return new Dictionary<string, object> { { "pong", true }, { "pid", Process.GetCurrentProcess().Id } };

                case "capabilities":
                    return new Dictionary<string, object>
                    {
                        { "version", "2.2.0" },
                        { "protocol", "ndjson-rpc-v1" },
                        { "features", new[] {
                            "windows.track", "windows.track_60hz", "windows.perch", "windows.focus",
                            "windows.occlusion", "system.idle", "system.fullscreen",
                            "audio.wasapi_peak", "clipboard.files", "drag.native_drop_target",
                            "input.modifier_alt"
                        } }
                    };

                case "set_drop_zone":
                {
                    if (_dropHost != null && p != null)
                    {
                        bool act = p.ContainsKey("active") && Convert.ToBoolean(p["active"]);
                        int l = p.ContainsKey("left") ? Convert.ToInt32(p["left"]) : 0;
                        int t = p.ContainsKey("top") ? Convert.ToInt32(p["top"]) : 0;
                        int r = p.ContainsKey("right") ? Convert.ToInt32(p["right"]) : 0;
                        int b = p.ContainsKey("bottom") ? Convert.ToInt32(p["bottom"]) : 0;
                        int cl = p.ContainsKey("coreLeft") ? Convert.ToInt32(p["coreLeft"]) : l;
                        int ct = p.ContainsKey("coreTop") ? Convert.ToInt32(p["coreTop"]) : t;
                        int cr = p.ContainsKey("coreRight") ? Convert.ToInt32(p["coreRight"]) : r;
                        int cb = p.ContainsKey("coreBottom") ? Convert.ToInt32(p["coreBottom"]) : b;
                        _dropHost.SetDropZone(act, l, t, r, b, cl, ct, cr, cb);
                    }
                    return new Dictionary<string, object> { { "ok", true } };
                }

                case "set_drag_effect":
                {
                    if (_dropHost != null && p != null && p.ContainsKey("effect"))
                    {
                        _dropHost.SetDragEffect(Convert.ToString(p["effect"]));
                    }
                    return new Dictionary<string, object> { { "ok", true } };
                }

                case "set_tracked_hwnd":
                {
                    long hv = 0;
                    if (p != null && p.ContainsKey("hwnd"))
                    {
                        long.TryParse(Convert.ToString(p["hwnd"]), out hv);
                    }
                    Interlocked.Exchange(ref _trackedHwndVal, hv);
                    return new Dictionary<string, object> { { "trackedHwnd", hv.ToString() } };
                }

                case "harden_overlay_window":
                {
                    long hv = 0;
                    if (p != null && p.ContainsKey("hwnd"))
                    {
                        long.TryParse(Convert.ToString(p["hwnd"]), out hv);
                    }
                    bool ok = hv != 0 && HardenOverlayWindow(new IntPtr(hv));
                    return new Dictionary<string, object> { { "ok", ok } };
                }

                case "clipboard_set_files":
                {
                    bool isCut = p != null && p.ContainsKey("mode") && string.Equals(Convert.ToString(p["mode"]), "cut", StringComparison.OrdinalIgnoreCase);
                    var list = new List<string>();
                    if (p != null && p.ContainsKey("paths") && p["paths"] is System.Collections.IEnumerable)
                    {
                        foreach (var item in (System.Collections.IEnumerable)p["paths"])
                        {
                            string s = Convert.ToString(item);
                            if (!string.IsNullOrWhiteSpace(s)) list.Add(s);
                        }
                    }
                    bool ok = SetClipboardFilesNative(list.ToArray(), isCut);
                    return new Dictionary<string, object> { { "ok", ok }, { "count", list.Count }, { "mode", isCut ? "cut" : "copy" } };
                }

                case "set_audio_monitor":
                {
                    bool en = p != null && p.ContainsKey("enabled") && Convert.ToBoolean(p["enabled"]);
                    _audioEnabled = en;
                    return new Dictionary<string, object> { { "audioEnabled", _audioEnabled } };
                }

                case "poll_state":
                    return CaptureState();

                case "subscribe_windows":
                {
                    if (p != null && p.ContainsKey("intervalMs"))
                    {
                        int ms = Convert.ToInt32(p["intervalMs"]);
                        _pollIntervalMs = Math.Max(80, Math.Min(2000, ms));
                    }
                    if (p != null && p.ContainsKey("excludePid"))
                    {
                        ExcludedPids.Add(Convert.ToInt32(p["excludePid"]));
                    }
                    _lastPushKey = "";
                    _pushEnabled = true;
                    return new Dictionary<string, object> { { "subscribed", true }, { "intervalMs", _pollIntervalMs } };
                }

                case "unsubscribe_windows":
                    _pushEnabled = false;
                    return new Dictionary<string, object> { { "subscribed", false } };

                case "focus_antigravity":
                {
                    string hwndStr = (p != null && p.ContainsKey("hwnd")) ? Convert.ToString(p["hwnd"]) : "";
                    bool ok = FocusAntigravity(hwndStr);
                    return new Dictionary<string, object> { { "focused", ok } };
                }

                case "focus_hwnd":
                {
                    long val = (p != null && p.ContainsKey("hwnd")) ? Convert.ToInt64(p["hwnd"]) : 0;
                    bool ok = val != 0 && FocusWindowHandle(new IntPtr(val));
                    return new Dictionary<string, object> { { "focused", ok } };
                }

                default:
                    throw new InvalidOperationException("Unknown method: " + method);
            }
        }

        public static void Main(string[] args)
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;
            ExcludedPids.Add(Process.GetCurrentProcess().Id);

            // Enable Per-Monitor V2 DPI Awareness so window coordinates match physical screen pixels accurately
            try
            {
                if (!NativeMethods.SetProcessDpiAwarenessContext(new IntPtr(-4)))
                {
                    NativeMethods.SetProcessDPIAware();
                }
            }
            catch
            {
                try { NativeMethods.SetProcessDPIAware(); } catch { }
            }

            // Optional CLI flag: --exclude-pid <pid>
            for (int i = 0; i < args.Length - 1; i++)
            {
                int pid;
                if (args[i] == "--exclude-pid" && int.TryParse(args[i + 1], out pid) && pid > 0)
                {
                    ExcludedPids.Add(pid);
                }
            }

            var pusher = new Thread(PushLoop) { IsBackground = true };
            pusher.Start();

            var tracker = new Thread(TrackedRectLoop) { IsBackground = true };
            tracker.Start();

            _dropHost = new NativeDropTargetHost((evName, data) =>
            {
                WriteLineJson(new Dictionary<string, object>
                {
                    { "event", evName },
                    { "data", data }
                });
            });
            _dropHost.Start();

            WriteLineJson(new Dictionary<string, object>
            {
                { "event", "ready" },
                { "data", new Dictionary<string, object> { { "version", "1.0.0" }, { "pid", Process.GetCurrentProcess().Id } } }
            });

            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                object id = null;
                try
                {
                    var req = Json.Deserialize<Dictionary<string, object>>(line);
                    if (req == null) continue;
                    if (req.ContainsKey("id")) id = req["id"];
                    string method = req.ContainsKey("method") ? Convert.ToString(req["method"]) : "";
                    Dictionary<string, object> p = null;
                    if (req.ContainsKey("params") && req["params"] is Dictionary<string, object>)
                    {
                        p = (Dictionary<string, object>)req["params"];
                    }
                    var result = HandleCommand(method, p);
                    WriteLineJson(new Dictionary<string, object>
                    {
                        { "id", id },
                        { "ok", true },
                        { "result", result }
                    });
                }
                catch (Exception ex)
                {
                    WriteLineJson(new Dictionary<string, object>
                    {
                        { "id", id },
                        { "ok", false },
                        { "error", ex.Message }
                    });
                }
            }

            _running = false;
        }
    }
}
