using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed partial class MainWindow
{
    private const int WmNcCalcSize = 0x0083;
    private const int WmNcHitTest = 0x0084;
    private const int WmNcMouseMove = 0x00a0;
    private const int WmNcLeftDown = 0x00a1;
    private const int WmNcLeftUp = 0x00a2;
    private const int WmNcLeftDoubleClick = 0x00a3;
    private const int WmNcMouseLeave = 0x02a2;
    private const int WmDpiChanged = 0x02e0;
    private const int WmSystemCommand = 0x0112;
    private const int HtClient = 1;
    private const int HtCaption = 2;
    private const int HtMinimize = 8;
    private const int HtMaximize = 9;
    private const int HtTop = 12;
    private const int HtTopLeft = 13;
    private const int HtTopRight = 14;
    private const int HtClose = 20;
    private const int DwmBorderColor = 34;
    private const int DwmCaptionColor = 35;
    private const int CaptionButtonWidth = 46;
    private const int TitlebarHeight = 48;
    private const int SwpRecalculateFrame = 0x0037;
    private static readonly int[] CaptionButtons = { HtMinimize, HtMaximize, HtClose };

    private bool integratedChrome;
    private bool captionUpdateQueued;
    private bool darkCaption;
    private bool windowActive;
    private int hoveredCaptionButton;
    private int pressedCaptionButton;

    private void EnableIntegratedChrome()
    {
        integratedChrome = true;
        ApplyCaptionTheme(false);
        SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, SwpRecalculateFrame);
        QueueCaptionLayout();
    }

    private int DevicePixels(int logical)
    {
        return (int)Math.Round(logical * GetDpiForWindow(Handle) / 96.0);
    }

    private Rectangle CaptionButton(int index)
    {
        int width = DevicePixels(CaptionButtonWidth);
        return new Rectangle(ClientSize.Width - (CaptionButtons.Length - index) * width, 0, width, DevicePixels(TitlebarHeight));
    }

    private void ApplyCaptionTheme(bool dark)
    {
        darkCaption = dark;
        BackColor = dark ? Color.FromArgb(0x1b, 0x21, 0x1e) : Color.FromArgb(0xfc, 0xfc, 0xf7);
        int captionColor = ColorTranslator.ToWin32(BackColor);
        DwmSetWindowAttribute(Handle, DwmCaptionColor, ref captionColor, sizeof(int));
        UpdateBorderColor();
        Invalidate();
    }

    private void UpdateBorderColor()
    {
        if (!integratedChrome) return;
        Color border = darkCaption
            ? (windowActive ? Color.FromArgb(0x5a, 0x65, 0x5e) : Color.FromArgb(0x3b, 0x49, 0x40))
            : (windowActive ? Color.FromArgb(0xac, 0xb6, 0xad) : Color.FromArgb(0xd3, 0xda, 0xd0));
        int borderColor = ColorTranslator.ToWin32(border);
        DwmSetWindowAttribute(Handle, DwmBorderColor, ref borderColor, sizeof(int));
    }

    protected override void OnActivated(EventArgs args)
    {
        base.OnActivated(args);
        windowActive = true;
        UpdateBorderColor();
    }

    protected override void OnDeactivate(EventArgs args)
    {
        base.OnDeactivate(args);
        windowActive = false;
        UpdateBorderColor();
    }

    protected override void OnPaint(PaintEventArgs args)
    {
        base.OnPaint(args);
        if (!integratedChrome) return;

        for (int index = 0; index < CaptionButtons.Length; index++)
        {
            var bounds = CaptionButton(index);
            if (!args.ClipRectangle.IntersectsWith(bounds)) continue;
            int button = CaptionButtons[index];
            bool highlighted = hoveredCaptionButton == button;
            bool closing = button == HtClose && highlighted;
            if (highlighted)
            {
                Color tint = closing ? Color.FromArgb(0xb4, 0x37, 0x30)
                    : darkCaption ? Color.FromArgb(0x34, 0x3e, 0x38) : Color.FromArgb(0xe9, 0xee, 0xe8);
                using (var brush = new SolidBrush(tint)) args.Graphics.FillRectangle(brush, bounds);
            }

            Color ink = closing ? Color.White : darkCaption ? Color.FromArgb(0xd4, 0xe0, 0xd7) : Color.FromArgb(0x43, 0x53, 0x49);
            using (var pen = new Pen(ink, Math.Max(1, DevicePixels(1))))
            {
                int x = bounds.Left + bounds.Width / 2;
                int y = bounds.Top + bounds.Height / 2;
                int radius = DevicePixels(5);
                int offset = DevicePixels(2);
                switch (button)
                {
                    case HtMinimize:
                        args.Graphics.DrawLine(pen, x - radius, y, x + radius, y);
                        break;
                    case HtMaximize:
                        if (WindowState == FormWindowState.Maximized)
                        {
                            args.Graphics.DrawLines(pen, new[] {
                                new Point(x - radius + offset, y - radius),
                                new Point(x - radius + offset, y - radius - offset),
                                new Point(x + radius + offset, y - radius - offset),
                                new Point(x + radius + offset, y + radius - offset),
                                new Point(x + radius, y + radius - offset),
                            });
                        }
                        args.Graphics.DrawRectangle(pen, x - radius, y - radius, radius * 2, radius * 2);
                        break;
                    case HtClose:
                        args.Graphics.DrawLine(pen, x - radius, y - radius, x + radius, y + radius);
                        args.Graphics.DrawLine(pen, x + radius, y - radius, x - radius, y + radius);
                        break;
                }
            }
        }
    }

    protected override void OnResize(EventArgs args)
    {
        base.OnResize(args);
        QueueCaptionLayout();
    }

    private void QueueCaptionLayout()
    {
        if (!integratedChrome || captionUpdateQueued || shuttingDown || !IsHandleCreated) return;
        captionUpdateQueued = true;
        BeginInvoke((Action)(() =>
        {
            captionUpdateQueued = false;
            if (!shuttingDown && !IsDisposed) UpdateCaptionLayout();
        }));
    }

    private void UpdateCaptionLayout()
    {
        if (!integratedChrome || view.CoreWebView2 == null || WindowState == FormWindowState.Minimized) return;
        var cutout = Rectangle.FromLTRB(CaptionButton(0).Left, 0, ClientSize.Width, CaptionButton(0).Bottom);
        var resizeStrip = new Rectangle(0, 0, ClientSize.Width, TopResizeHeight());
        var clip = new Region(view.ClientRectangle);
        clip.Exclude(cutout);
        clip.Exclude(resizeStrip);
        var previous = view.Region;
        view.Region = clip;
        if (previous != null) previous.Dispose();
        Invalidate(cutout);
        if (resizeStrip.Height > 0) Invalidate(resizeStrip);

        if (view.CoreWebView2.Source == AppUrl)
            view.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { type = "window-caption", width = CaptionButtonWidth * CaptionButtons.Length }));
    }

    private Point ClientPoint(IntPtr coordinates)
    {
        int packed = unchecked((int)coordinates.ToInt64());
        return PointToClient(new Point((short)packed, (short)(packed >> 16)));
    }

    private int CaptionHit(Point location)
    {
        if (location.Y < TopResizeHeight()) return 0;
        for (int index = 0; index < CaptionButtons.Length; index++)
            if (CaptionButton(index).Contains(location)) return CaptionButtons[index];
        return 0;
    }

    private int TopResizeHeight()
    {
        return IsZoomed(Handle) ? 0 : DevicePixels(5);
    }

    private int TopResizeHit(Point position)
    {
        int top = TopResizeHeight();
        if (position.Y < 0 || position.Y >= top || position.X < 0 || position.X >= ClientSize.Width) return 0;
        if (position.X < top) return HtTopLeft;
        if (position.X >= ClientSize.Width - top) return HtTopRight;
        return HtTop;
    }

    private void SetCaptionHover(int button)
    {
        if (hoveredCaptionButton == button) return;
        hoveredCaptionButton = button;
        Invalidate(Rectangle.FromLTRB(CaptionButton(0).Left, 0, ClientSize.Width, CaptionButton(0).Bottom));
        if (button != 0)
        {
            var tracking = new MouseTracking
            {
                Size = Marshal.SizeOf(typeof(MouseTracking)), Flags = 0x12, Window = Handle,
            };
            TrackMouseEvent(ref tracking);
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (!integratedChrome)
        {
            base.WndProc(ref message);
            return;
        }

        if (message.Msg == WmNcCalcSize && message.WParam != IntPtr.Zero)
        {
            var proposed = (NativeRect)Marshal.PtrToStructure(message.LParam, typeof(NativeRect));
            base.WndProc(ref message);
            var client = (NativeRect)Marshal.PtrToStructure(message.LParam, typeof(NativeRect));
            // A restored window paints its top resize strip in the client area. A
            // maximized window still needs the system inset to clear the monitor edges.
            client.Top = proposed.Top;
            if (IsZoomed(Handle)) client.Top += Math.Max(0, proposed.Bottom - client.Bottom);
            Marshal.StructureToPtr(client, message.LParam, false);
            message.Result = IntPtr.Zero;
            return;
        }

        if (message.Msg == WmNcHitTest)
        {
            var position = ClientPoint(message.LParam);
            int hit = TopResizeHit(position);
            if (hit == 0) hit = CaptionHit(position);
            if (hit != 0)
            {
                // Windows 11 uses HTMAXBUTTON to discover the Snap Layout target.
                message.Result = new IntPtr(hit);
                return;
            }

            base.WndProc(ref message);
            if (message.Result.ToInt32() == HtCaption && ClientRectangle.Contains(position))
                message.Result = new IntPtr(HtClient);
            return;
        }

        if (message.Msg == WmNcMouseMove) SetCaptionHover(CaptionHit(ClientPoint(message.LParam)));
        if (message.Msg == WmNcMouseLeave)
        {
            SetCaptionHover(0);
            pressedCaptionButton = 0;
        }
        if (message.Msg == WmNcLeftDown || message.Msg == WmNcLeftDoubleClick)
        {
            pressedCaptionButton = CaptionHit(ClientPoint(message.LParam));
            if (pressedCaptionButton != 0) return;
        }
        if (message.Msg == WmNcLeftUp && pressedCaptionButton != 0)
        {
            int pressed = pressedCaptionButton;
            pressedCaptionButton = 0;
            if (CaptionHit(ClientPoint(message.LParam)) == pressed)
            {
                int command = pressed == HtMinimize ? 0xf020 : pressed == HtClose ? 0xf060
                    : WindowState == FormWindowState.Maximized ? 0xf120 : 0xf030;
                PostMessage(Handle, WmSystemCommand, new IntPtr(command), IntPtr.Zero);
            }
            return;
        }

        base.WndProc(ref message);
        if (message.Msg == WmDpiChanged) QueueCaptionLayout();
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeRect { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseTracking
    {
        public int Size, Flags;
        public IntPtr Window;
        public int HoverTime;
    }

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool IsZoomed(IntPtr window);
    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, int flags);
    [DllImport("user32.dll")]
    private static extern bool TrackMouseEvent(ref MouseTracking tracking);
    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr window, int message, IntPtr wParam, IntPtr lParam);
}
