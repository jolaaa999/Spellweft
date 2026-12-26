// Spellweft offline launcher. Requires only the .NET Framework supplied with Windows.
// The static site is identical to the distribution used by the hosted edition.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Spellweft")]
[assembly: System.Reflection.AssemblyProduct("咒织 · Spellweft")]
[assembly: System.Reflection.AssemblyDescription("咒织 · 本地冒险")]
[assembly: System.Reflection.AssemblyVersion("0.56.0.0")]

namespace Spellweft {
    internal sealed class GameServer : IDisposable {
        const int Port = 5360, InspectionPort = 5371;
        internal const string Address = "http://127.0.0.1:5360/";
        readonly string root;
        readonly TcpListener server;
        readonly string expectedHost;
        readonly SemaphoreSlim room = new SemaphoreSlim(16);
        volatile bool stopping;
        static readonly Dictionary<string, string> Types = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
            { ".html", "text/html; charset=utf-8" }, { ".js", "text/javascript; charset=utf-8" },
            { ".css", "text/css; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
            { ".wasm", "application/wasm" }, { ".woff2", "font/woff2" }, { ".glb", "model/gltf-binary" },
            { ".svg", "image/svg+xml" }, { ".png", "image/png" }, { ".jpg", "image/jpeg" },
            { ".jpeg", "image/jpeg" }, { ".webp", "image/webp" }, { ".ico", "image/x-icon" },
            { ".ogg", "audio/ogg" }, { ".wav", "audio/wav" }, { ".mp3", "audio/mpeg" },
            { ".txt", "text/plain; charset=utf-8" }, { ".md", "text/plain; charset=utf-8" }
        };
        internal GameServer(string folder, bool isolated) {
            int listenPort = isolated ? InspectionPort : Port;
            server = new TcpListener(IPAddress.Loopback, listenPort);
            expectedHost = "127.0.0.1:" + listenPort.ToString(CultureInfo.InvariantCulture);
            root = Path.GetFullPath(folder);
            if (!File.Exists(Path.Combine(root, "index.html")) || (File.GetAttributes(root) & FileAttributes.ReparsePoint) != 0)
                throw new IOException("缺少完整的 web 目录。请将压缩包全部解压到同一个文件夹。");
            server.ExclusiveAddressUse = true;
            server.Start(64);
            new Thread(Listen) { IsBackground = true, Name = "Spellweft local files" }.Start();
        }
        void Listen() {
            while (!stopping) {
                try {
                    TcpClient client = server.AcceptTcpClient();
                    if (!room.Wait(0)) {
                        client.Close();
                        continue;
                    }
                    ThreadPool.QueueUserWorkItem(Handle, client);
                } catch (SocketException) {
                    if (!stopping) Thread.Sleep(50);
                } catch (ObjectDisposedException) { return; }
            }
        }
        static void Header(Stream stream, string status, long size, string mime) {
            string msg = "HTTP/1.1 " + status + "\r\nConnection: close\r\nContent-Type: " + mime +
                "\r\nContent-Length: " + size.ToString(CultureInfo.InvariantCulture) +
                "\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\n" +
                "Cross-Origin-Resource-Policy: same-origin\r\nReferrer-Policy: no-referrer\r\n\r\n";
            byte[] bytes = Encoding.ASCII.GetBytes(msg);
            stream.Write(bytes, 0, bytes.Length);
        }
        static void Reject(Stream stream, string status) { Header(stream, status, 0, "text/plain"); }
        void Handle(object value) {
            using (var client = (TcpClient)value) {
                try {
                    client.ReceiveTimeout = 5000;
                    client.SendTimeout = 15000;
                    client.NoDelay = true;
                    using (var stream = client.GetStream()) {
                        var buffer = new byte[16384];
                        int end = 0, length = 0;
                        var started = Stopwatch.StartNew();
                        while (end == 0 && length < buffer.Length && started.ElapsedMilliseconds < 5000) {
                            int start = Math.Max(3, length);
                            int read = stream.Read(buffer, length, buffer.Length - length);
                            if (read <= 0) return;
                            length += read;
                            for (int i = start; i < length; i++) {
                                if (buffer[i - 3] == 13 && buffer[i - 2] == 10 && buffer[i - 1] == 13 && buffer[i] == 10) {
                                    end = i + 1;
                                    break;
                                }
                            }
                        }
                        if (end == 0) { Reject(stream, "400 Bad Request"); return; }
                        var lines = Encoding.ASCII.GetString(buffer, 0, end).Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries);
                        if (lines.Length == 0) { Reject(stream, "400 Bad Request"); return; }
                        var req = lines[0].Split(' ');
                        if (req.Length != 3 || !req[1].StartsWith("/", StringComparison.Ordinal)) { Reject(stream, "400 Bad Request"); return; }
                        if (req[0] != "GET" && req[0] != "HEAD") { Reject(stream, "405 Method Not Allowed"); return; }
                        string host = null;
                        for (int i = 1; i < lines.Length; i++) {
                            if (!lines[i].StartsWith("Host:", StringComparison.OrdinalIgnoreCase)) continue;
                            if (host != null) { Reject(stream, "400 Bad Request"); return; }
                            host = lines[i].Substring(5).Trim();
                        }
                        if (host != expectedHost) { Reject(stream, "400 Bad Request"); return; }
                        string path = Uri.UnescapeDataString(req[1].Split('?')[0]);
                        if (path == "/") path = "/index.html";
                        string full = root;
                        foreach (var piece in path.Substring(1).Split('/')) {
                            if (piece.Length == 0 || piece[0] == '.' || piece.EndsWith(".") || piece.EndsWith(" ") ||
                                piece.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) {
                                Reject(stream, "404 Not Found");
                                return;
                            }
                            full = Path.Combine(full, piece);
                            if (!Directory.Exists(full) && !File.Exists(full)) { Reject(stream, "404 Not Found"); return; }
                            if ((File.GetAttributes(full) & FileAttributes.ReparsePoint) != 0) { Reject(stream, "404 Not Found"); return; }
                        }
                        string mime;
                        if (!Types.TryGetValue(Path.GetExtension(full), out mime) || !File.Exists(full)) {
                            Reject(stream, "404 Not Found");
                            return;
                        }
                        using (var file = new FileStream(full, FileMode.Open, FileAccess.Read, FileShare.Read, 65536, FileOptions.SequentialScan)) {
                            Header(stream, "200 OK", file.Length, mime);
                            if (req[0] == "GET") file.CopyTo(stream, 65536);
                        }
                    }
                } catch (IOException) {
                    // A page change can legitimately cancel an asset request.
                } catch (SocketException) {
                } catch (ObjectDisposedException) {
                } catch (UnauthorizedAccessException) {
                } catch (ArgumentException) {
                } catch (FormatException) {
                } catch (NotSupportedException) {
                } finally { room.Release(); }
            }
        }
        public void Dispose() {
            stopping = true;
            server.Stop();
        }
    }

    internal sealed class Launcher : Form {
        readonly Image backdrop;
        readonly Label state;
        readonly Button openButton;
        readonly Button closeButton;
        internal Launcher(string folder) {
            Text = "咒织 · Spellweft";
            Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96f, 96f);
            ClientSize = new Size(584, 390);
            MaximizeBox = false;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            DoubleBuffered = true;
            Font = new Font("Microsoft YaHei UI", 10f);
            BackColor = Color.FromArgb(11, 18, 31);
            ForeColor = Color.FromArgb(255, 236, 197);
            string art = Path.Combine(folder, "assets", "art", "library", "backgrounds", "hall-starlight.png");
            if (File.Exists(art)) backdrop = Image.FromFile(art);
            var info = new Label {
                Text = "本地冒险     ·     进度保存在当前浏览器中",
                AutoSize = true, BackColor = Color.Transparent, Location = new Point(28, 207),
            };
            Controls.Add(info);
            state = new Label {
                Text = GameServer.Address, AutoSize = true, ForeColor = Color.FromArgb(149, 223, 207),
                Font = new Font("Consolas", 13), Location = new Point(28, 239)
            };
            Controls.Add(state);
            var note = new Label {
                Text = "游玩时请保留这个窗口。退出前，在游戏中保存并返回大厅。",
                Location = new Point(28, 345), ForeColor = Color.FromArgb(192, 201, 207), AutoSize = true
            };
            Controls.Add(note);
            openButton = new Button {
                Text = "打开游戏", FlatStyle = FlatStyle.Flat, Size = new Size(346, 46),
                BackColor = Color.FromArgb(243, 207, 139), ForeColor = Color.FromArgb(35, 26, 37),
                Location = new Point(30, 282), Font = new Font("Microsoft YaHei UI", 12f, FontStyle.Bold)
            };
            openButton.FlatAppearance.BorderSize = 0;
            openButton.Click += delegate { LaunchBrowser(); };
            closeButton = new Button {
                Text = "关闭本地服务", FlatStyle = FlatStyle.Flat, Location = new Point(390, 282), Size = new Size(164,46)
            };
            closeButton.FlatAppearance.BorderColor = Color.FromArgb(118, 116, 133);
            closeButton.Click += delegate { Close(); };
            Controls.Add(openButton); Controls.Add(closeButton);
            AcceptButton = openButton;
            Shown += delegate { LaunchBrowser(); };
        }
        void LaunchBrowser() {
            try {
                Process.Start(new ProcessStartInfo(GameServer.Address) { UseShellExecute = true });
                openButton.Text = "重新打开游戏";
            } catch (System.ComponentModel.Win32Exception) {
                MessageBox.Show("请打开浏览器并访问 " + GameServer.Address, Text);
            }
        }
        protected override void OnPaint(PaintEventArgs e) {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.ScaleTransform(ClientSize.Width / 584f, ClientSize.Height / 390f);
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            if (backdrop != null) {
                var src = new RectangleF(0, backdrop.Height * .12f, backdrop.Width, backdrop.Width * 189f / 584);
                g.DrawImage(backdrop, new RectangleF(0, 0, 584, 189), src, GraphicsUnit.Pixel);
            }
            using (var shade = new LinearGradientBrush(new Rectangle(0,0,584,190), Color.FromArgb(228,12,15,32), Color.FromArgb(10,12,15,32), 2f))
            using (var title = new Font("Microsoft YaHei UI", 42, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var roman = new Font("Georgia", 20, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var ink = new SolidBrush(ForeColor))
            using (var trim = new Pen(Color.FromArgb(208,169,103))) {
                g.FillRectangle(shade, 0, 0, 584, 189);
                g.DrawString("S P E L L W E F T", roman, ink, 30, 54);
                g.DrawString("咒 织", title, ink, 26, 82);
                g.DrawLine(trim, 0, 189, 584, 189);
            }
        }
        protected override void Dispose(bool disposing) {
            if (disposing && backdrop != null) backdrop.Dispose();
            base.Dispose(disposing);
        }
    }

    static class Program {
        [STAThread]
        static int Main(string[] args) {
            bool isolated = args.Length == 1 && args[0] == "--verify-isolated";
            bool verify = isolated || (args.Length == 1 && args[0] == "--verify");
            try {
                string web = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web");
                using (var server = new GameServer(web, isolated)) {
                    if (verify) {
                        // Bounded, silent verification only. No browser and no resident background helper.
                        using (var input = Console.OpenStandardInput())
                        using (var done = new ManualResetEvent(false)) {
                            var reader = new Thread(delegate() {
                                try { input.ReadByte(); } catch (IOException) {} catch (ObjectDisposedException) {}
                                try { done.Set(); } catch (ObjectDisposedException) {}
                            });
                            reader.IsBackground = true;
                            reader.Start();
                            done.WaitOne(TimeSpan.FromMinutes(20));
                        }
                        return 0;
                    }
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    Application.Run(new Launcher(web));
                }
                return 0;
            } catch (Exception ex) {
                if (!verify) {
                    var message = ex is SocketException
                        ? "本地端口 5360 已被占用。请先检查有没有已打开的咒织窗口。"
                        : ex.Message;
                    MessageBox.Show(message, "咒织 · 启动失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
                return 1;
            }
        }
    }
}
