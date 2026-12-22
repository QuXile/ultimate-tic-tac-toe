using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("终极井字棋")]
[assembly: AssemblyProduct("Ultimate Tic-Tac-Toe")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyInformationalVersion("1.0.0")]

static class Launcher
{
    const string Title = "终极井字棋";
    const string Port = "47823";
    static readonly bool Silent = Environment.GetEnvironmentVariable("UTTT_NO_BROWSER") == "1";

    static bool Matches(string path, string digest)
    {
        if (!File.Exists(path)) return false;
        using (var file = File.OpenRead(path))
        using (var hash = new SHA256Cng())
            return BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "") == digest;
    }

    static Process StartServer()
    {
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "UltimateTicTacToe");
        var app = Assembly.GetExecutingAssembly();
        var game = Path.Combine(root, app.ManifestModule.ModuleVersionId.ToString("N"));
        var node = Path.Combine(root, "node.exe");
        Directory.CreateDirectory(game);
        using (var stream = app.GetManifestResourceStream("game.zip"))
        using (var zip = new ZipArchive(stream))
        {
            foreach (var file in zip.Entries)
            {
                if (file.Name == "node.exe")
                {
                    if (!Matches(node, file.FullName.Split('/')[0])) file.ExtractToFile(node, true);
                    continue;
                }
                var path = Path.Combine(game, file.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                file.ExtractToFile(path, true);
            }
        }

        var start = new ProcessStartInfo(node, "server.mjs") {
            WorkingDirectory = game, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
        };
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables["UTTT_PORT"] = Port;
        start.EnvironmentVariables["UTTT_DESKTOP"] = "1";
        start.EnvironmentVariables["UTTT_TLS_DIR"] = Path.Combine(root, "https");
        return Process.Start(start);
    }

    static void Open()
    {
        if (!Silent) Process.Start("http://127.0.0.1:" + Port + "/");
    }

    static void Run(Process server, EventWaitHandle reopen)
    {
        if (server.StandardOutput.ReadLine() != Port)
            throw new Exception("本机游戏服务启动失败。请确认端口 " + Port + " 未被其他程序占用。");
        using (var menu = new ContextMenuStrip())
        using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
        using (var tray = new NotifyIcon { Text = Title, Icon = icon, ContextMenuStrip = menu, Visible = !Silent })
        using (var timer = new System.Windows.Forms.Timer { Interval = 500 })
        {
            menu.Items.Add("打开游戏", null, (s, e) => Open());
            menu.Items.Add("退出游戏并关闭服务", null, (s, e) => Application.Exit());
            tray.DoubleClick += (s, e) => Open();
            timer.Tick += (s, e) => {
                if (server.HasExited) Application.Exit();
                else if (reopen.WaitOne(0)) Open();
            };
            timer.Start();
            Open();
            Application.Run();
            if (server.HasExited) throw new Exception("游戏服务已停止，请重新打开游戏。");
        }
    }

    [STAThread]
    static int Main()
    {
        try
        {
            bool first;
            using (var reopen = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\UTTT.open." + Port, out first))
            {
                if (!first) { reopen.Set(); return 0; }
                using (var server = StartServer())
                {
                    try { Run(server, reopen); }
                    finally
                    {
                        server.StandardInput.Close();
                        if (!server.WaitForExit(3000)) server.Kill();
                    }
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (!Silent) MessageBox.Show(error.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
