using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        bool firstInstance;
        using (var instance = new Mutex(true, @"Local\JotLite.WebView2", out firstInstance))
        {
            if (!firstInstance)
            {
                MessageBox.Show("JotLite 已在运行。", "JotLite");
                return;
            }
            Application.Run(new MainWindow());
        }
    }
}

internal sealed partial class MainWindow : Form
{
    private const string AppHost = "jotlite.local";
    private const string AppUrl = "https://" + AppHost + "/index.html";
    private static readonly Size StartupWindowSize = new Size(1800, 1100);
    private static readonly Encoding Utf8 = new UTF8Encoding(false);
    private readonly string appRoot = AppDomain.CurrentDomain.BaseDirectory;
    private readonly string profile = Path.Combine(Environment.GetFolderPath(
        Environment.SpecialFolder.LocalApplicationData), "JotLite-WebView2");
    private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    private readonly JavaScriptSerializer json = new JavaScriptSerializer
    {
        MaxJsonLength = int.MaxValue,
        RecursionLimit = 256
    };
    private readonly SemaphoreSlim sendLock = new SemaphoreSlim(1);
    private Process worker;
    private bool watchClose;
    private bool shuttingDown;

    internal MainWindow()
    {
        AutoScaleDimensions = new SizeF(96F, 96F);
        AutoScaleMode = AutoScaleMode.Dpi;
        Text = "JotLite";
        MinimumSize = new Size(480, 360);
        StartPosition = FormStartPosition.CenterScreen;
        using (var icon = typeof(MainWindow).Assembly.GetManifestResourceStream("JotLite.ico"))
            Icon = new Icon(icon);
        Controls.Add(view);
        Shown += Initialize;
        FormClosing += SaveBeforeClose;
        FormClosed += StopWorker;
    }

    protected override void OnLoad(EventArgs args)
    {
        base.OnLoad(args);

        // This is the outer window size in screen pixels, after WinForms DPI scaling.
        var workArea = Screen.FromHandle(Handle).WorkingArea;
        int width = Math.Min(StartupWindowSize.Width, workArea.Width);
        int height = Math.Min(StartupWindowSize.Height, workArea.Height);
        Bounds = new Rectangle(workArea.X + (workArea.Width - width) / 2,
            workArea.Y + (workArea.Height - height) / 2, width, height);
    }

    private async void Initialize(object sender, EventArgs args)
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(profile, "WebView2"));
            await view.EnsureCoreWebView2Async(environment);
            if (shuttingDown) return;
            var web = view.CoreWebView2;
            web.Settings.AreHostObjectsAllowed = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.AreBrowserAcceleratorKeysEnabled = false;
            web.Settings.IsStatusBarEnabled = false;
            try
            {
                web.Settings.IsNonClientRegionSupportEnabled = true;
                EnableIntegratedChrome();
            }
            catch (NotImplementedException) { }
            web.SetVirtualHostNameToFolderMapping(AppHost, Path.Combine(appRoot, "dist"),
                CoreWebView2HostResourceAccessKind.Deny);
            web.NavigationStarting += (_, navigation) => { navigation.Cancel = navigation.Uri != AppUrl; };
            web.FrameNavigationStarting += (_, navigation) => { navigation.Cancel = true; };
            web.NewWindowRequested += (_, window) => { window.Handled = true; };
            web.PermissionRequested += (_, request) => { request.State = CoreWebView2PermissionState.Deny; };
            web.ProcessFailed += (_, failure) =>
            {
                if (failure.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    failure.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                    Abort("界面进程已停止，请重新打开应用。");
            };
            web.WebMessageReceived += ReceiveWebMessage;
            web.NavigationCompleted += (_, navigation) =>
            {
                if (navigation.IsSuccess) UpdateCaptionLayout();
            };
            var bridge = File.ReadAllText(Path.Combine(appRoot, "webview2", "bridge.js"), Utf8);
            if (integratedChrome) bridge = "window.jotliteIntegratedFrame = true;\n" + bridge;
            await web.AddScriptToExecuteOnDocumentCreatedAsync(bridge);
            if (shuttingDown) return;
            StartWorker();
            web.Navigate(AppUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            Abort("缺少 Microsoft Edge WebView2 Runtime。请安装后重新打开 JotLite。");
        }
        catch (Exception error)
        {
            if (!shuttingDown) Abort("无法启动 JotLite。\n" + error.Message);
        }
    }

    private void StartWorker()
    {
        var info = new ProcessStartInfo
        {
            FileName = Path.Combine(appRoot, "runtime", "node.exe"),
            Arguments = "\"webview2\\worker.cjs\" \"" + profile + "\"",
            WorkingDirectory = appRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Utf8,
            StandardErrorEncoding = Utf8
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        worker = Process.Start(info);
        worker.ErrorDataReceived += (_, ignored) => { };
        worker.BeginErrorReadLine();
        ReadWorker(worker.StandardOutput);
    }

    private async void ReadWorker(StreamReader output)
    {
        try
        {
            string line;
            while (!shuttingDown && (line = await output.ReadLineAsync()) != null)
            {
                if (shuttingDown) return;
                var message = json.Deserialize<Dictionary<string, object>>(line);
                switch (Field(message, "type") as string)
                {
                    case "result":
                        view.CoreWebView2.PostWebMessageAsJson(line);
                        break;
                    case "credential":
                        await ReplyToCredential(message);
                        break;
                }
            }
            if (!shuttingDown) Abort("笔记存储进程已停止，请重新打开应用。");
        }
        catch (Exception)
        {
            if (!shuttingDown) Abort("与笔记存储进程的连接已中断，请重新打开应用。");
        }
    }

    private async Task ReplyToCredential(Dictionary<string, object> message)
    {
        object id = Field(message, "id");
        string value = Field(message, "value") as string;
        string result = null;
        try
        {
            switch (Field(message, "operation") as string)
            {
                case "encrypt":
                    result = Convert.ToBase64String(ProtectedData.Protect(Utf8.GetBytes(value),
                        null, DataProtectionScope.CurrentUser));
                    break;
                case "decrypt":
                    result = Utf8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(value),
                        null, DataProtectionScope.CurrentUser));
                    break;
            }
        }
        catch (CryptographicException) { }
        catch (ArgumentException) { }
        catch (FormatException) { }
        await SendToWorker(json.Serialize(new { type = "credential-result", id, ok = result != null, value = result }));
    }

    private static object Field(Dictionary<string, object> message, string name)
    {
        object value;
        return message.TryGetValue(name, out value) ? value : null;
    }

    private async void ReceiveWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (shuttingDown || args.Source != AppUrl) return;
        Dictionary<string, object> message;
        try { message = json.Deserialize<Dictionary<string, object>>(args.WebMessageAsJson); }
        catch (ArgumentException) { return; }
        catch (InvalidOperationException) { return; }
        if (message == null) return;

        switch (Field(message, "type") as string)
        {
            case "window-theme":
                if (integratedChrome) ApplyCaptionTheme((Field(message, "theme") as string) == "dark");
                break;
            case "watch-close":
                watchClose = true;
                break;
            case "unwatch-close":
                watchClose = false;
                break;
            case "close-after-save":
                if (watchClose) { watchClose = false; Close(); }
                break;
            case "invoke":
                try { await SendToWorker(args.WebMessageAsJson); }
                catch (Exception)
                {
                    if (!shuttingDown) Abort("无法访问本地笔记存储，请重新打开应用。");
                }
                break;
        }
    }

    private async Task SendToWorker(string message)
    {
        await sendLock.WaitAsync();
        try
        {
            if (shuttingDown) return;
            // Use explicit UTF-8 instead of the Windows console code page.
            byte[] bytes = Utf8.GetBytes(message + "\n");
            var stream = worker.StandardInput.BaseStream;
            await stream.WriteAsync(bytes, 0, bytes.Length);
            await stream.FlushAsync();
        }
        finally { sendLock.Release(); }
    }

    private void SaveBeforeClose(object sender, FormClosingEventArgs args)
    {
        if (!watchClose || args.CloseReason != CloseReason.UserClosing) return;
        args.Cancel = true;
        view.CoreWebView2.PostWebMessageAsJson("{\"type\":\"request-close\"}");
    }

    private void StopWorker(object sender, FormClosedEventArgs args)
    {
        shuttingDown = true;
        if (worker == null) return;
        try { worker.StandardInput.Close(); }
        catch (IOException) { }
        worker.Dispose();
    }

    private void Abort(string message)
    {
        shuttingDown = true;
        watchClose = false;
        MessageBox.Show(this, message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }
}
