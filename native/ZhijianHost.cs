using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ZhijianReader
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                Application.Run(new MainForm(args));
            }
            catch (Exception ex)
            {
                try
                {
                    var logDirs = new List<string>();
                    string explicitDir = Environment.GetEnvironmentVariable("ZHIJIAN_USER_DATA");
                    if (!string.IsNullOrEmpty(explicitDir)) logDirs.Add(explicitDir);
                    else
                    {
                        logDirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ZhijianReader"));
                        logDirs.Add(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data"));
                        logDirs.Add(Path.Combine(Path.GetTempPath(), "ZhijianReader"));
                    }
                    foreach (var dir in logDirs)
                    {
                        try
                        {
                            Directory.CreateDirectory(dir);
                            File.AppendAllText(Path.Combine(dir, "fatal.log"), DateTime.Now.ToString("s") + " " + ex.ToString() + Environment.NewLine);
                            break;
                        }
                        catch { }
                    }
                }
                catch { }
                MessageBox.Show("纸间启动失败：" + ex.Message, "纸间", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }
    }

    internal sealed class MainForm : Form
    {
        private const int HTCLIENT = 1;
        private const int HTCAPTION = 2;
        private const int HTLEFT = 10;
        private const int HTRIGHT = 11;
        private const int HTTOP = 12;
        private const int HTTOPLEFT = 13;
        private const int HTTOPRIGHT = 14;
        private const int HTBOTTOM = 15;
        private const int HTBOTTOMLEFT = 16;
        private const int HTBOTTOMRIGHT = 17;
        private const int WM_NCLBUTTONDOWN = 0xA1;
        private const int DEFAULT_MIN_WIDTH = 1040;
        private const int DEFAULT_MIN_HEIGHT = 700;

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

        private readonly WebView2 webView = new WebView2();
        private readonly JavaScriptSerializer serializer = new JavaScriptSerializer();
        private readonly string userDataDir;
        private readonly string booksDir;
        private readonly string fontsDir;
        private readonly string stateFile;
        private readonly string windowStateFile;
        private readonly string webDir;
        private readonly string demoDir;
        private readonly string logFile;
        private readonly bool usedFallbackDataDir;
        private readonly Timer windowSaveTimer = new Timer();
        private readonly List<string> launchFiles = new List<string>();
        private bool initialized;
        private bool fullscreen;
        private bool closingAfterFlush;
        private Rectangle fullscreenReturnBounds;
        private FormWindowState fullscreenReturnState = FormWindowState.Normal;
        private DateTime lastWindowSave = DateTime.MinValue;

        public MainForm(string[] args)
        {
            serializer.MaxJsonLength = int.MaxValue;
            serializer.RecursionLimit = 200;

            bool fallbackData;
            userDataDir = PrepareUserDataDirectory(out fallbackData);
            usedFallbackDataDir = fallbackData;
            booksDir = Path.Combine(userDataDir, "library", "books");
            fontsDir = Path.Combine(userDataDir, "library", "fonts");
            stateFile = Path.Combine(userDataDir, "state.json");
            windowStateFile = Path.Combine(userDataDir, "window-state.json");
            logFile = Path.Combine(userDataDir, "host.log");
            Directory.CreateDirectory(booksDir);
            Directory.CreateDirectory(fontsDir);
            if (usedFallbackDataDir) Log("default data directory is not writable; using fallback: " + userDataDir);

            webDir = Environment.GetEnvironmentVariable("ZHIJIAN_WEB_DIR");
            if (string.IsNullOrEmpty(webDir)) webDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web");
            webDir = Path.GetFullPath(webDir);

            demoDir = Environment.GetEnvironmentVariable("ZHIJIAN_DEMO_DIR");
            if (string.IsNullOrEmpty(demoDir))
            {
                string candidate = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "demo");
                if (Directory.Exists(candidate)) demoDir = candidate;
                else demoDir = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "resources", "demo");
            }
            demoDir = Path.GetFullPath(demoDir);

            Text = "纸间";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(244, 239, 230);
            DoubleBuffered = true;
            MinimumSize = new Size(DEFAULT_MIN_WIDTH, DEFAULT_MIN_HEIGHT);
            Size = new Size(1440, 900);
            KeyPreview = false;
            AutoScaleMode = AutoScaleMode.None;

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            LoadWindowState();
            CollectLaunchFiles(args);

            webView.Dock = DockStyle.Fill;
            webView.DefaultBackgroundColor = Color.FromArgb(244, 239, 230);
            Controls.Add(webView);

            windowSaveTimer.Interval = 420;
            windowSaveTimer.Tick += delegate { windowSaveTimer.Stop(); SaveWindowState(); };
            Resize += delegate { if (initialized && WindowState != FormWindowState.Minimized) ScheduleWindowSave(); };
            Move += delegate { if (initialized && WindowState != FormWindowState.Minimized) ScheduleWindowSave(); };
            Shown += async delegate { await InitializeWebViewAsync(); };
            FormClosing += OnFormClosing;
        }

        private void Log(string message)
        {
            try
            {
                File.AppendAllText(logFile, DateTime.Now.ToString("s") + " " + message + Environment.NewLine);
            }
            catch { }
        }

        /// <summary>
        /// Pick the first writable data directory. A normal desktop launch uses
        /// %APPDATA%\ZhijianReader. Restricted / portable launches (where AppData
        /// may be read-only) automatically fall back to LocalAppData, a "data"
        /// folder beside the executable, or %TEMP%\ZhijianReader.
        /// </summary>
        private static string PrepareUserDataDirectory(out bool fallback)
        {
            string explicitDir = Environment.GetEnvironmentVariable("ZHIJIAN_USER_DATA");
            bool hasExplicit = !string.IsNullOrEmpty(explicitDir);
            var candidates = new List<string>();
            if (hasExplicit)
            {
                candidates.Add(Path.GetFullPath(explicitDir));
            }
            else
            {
                string roaming = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
                string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (!string.IsNullOrEmpty(roaming)) candidates.Add(Path.Combine(roaming, "ZhijianReader"));
                if (!string.IsNullOrEmpty(local)) candidates.Add(Path.Combine(local, "ZhijianReader"));
                candidates.Add(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data"));
                candidates.Add(Path.Combine(Path.GetTempPath(), "ZhijianReader"));
            }

            var failures = new List<string>();
            for (int i = 0; i < candidates.Count; i += 1)
            {
                string raw = candidates[i];
                try
                {
                    string dir = Path.GetFullPath(raw);
                    Directory.CreateDirectory(dir);
                    Directory.CreateDirectory(Path.Combine(dir, "library", "books"));
                    Directory.CreateDirectory(Path.Combine(dir, "library", "fonts"));
                    string probe = Path.Combine(dir, ".write-probe-" + Guid.NewGuid().ToString("N") + ".tmp");
                    File.WriteAllText(probe, "paper");
                    File.Delete(probe);
                    fallback = !hasExplicit && i > 0;
                    return dir;
                }
                catch (Exception ex)
                {
                    failures.Add("  · " + raw + " — " + ex.Message);
                }
            }
            fallback = false;
            throw new Exception("无法创建可写的数据目录。已尝试：\n" + string.Join("\n", failures.ToArray()) + "\n\n请检查文件夹权限或磁盘空间，关闭占用程序后重试；也可以通过环境变量 ZHIJIAN_USER_DATA 指定其他可写目录。");
        }

        private void LoadWindowState()
        {
            try
            {
                if (!File.Exists(windowStateFile)) return;
                var state = serializer.Deserialize<Dictionary<string, object>>(File.ReadAllText(windowStateFile, Encoding.UTF8));
                if (state == null) return;
                bool maximized = state.ContainsKey("maximized") && Convert.ToBoolean(state["maximized"]);
                if (!state.ContainsKey("bounds")) return;
                var bounds = state["bounds"] as Dictionary<string, object>;
                if (bounds == null) return;
                int w = Math.Max(DEFAULT_MIN_WIDTH, Convert.ToInt32(bounds["width"]));
                int h = Math.Max(DEFAULT_MIN_HEIGHT, Convert.ToInt32(bounds["height"]));
                int x = Convert.ToInt32(bounds["x"]);
                int y = Convert.ToInt32(bounds["y"]);
                Rectangle rect = new Rectangle(x, y, w, h);
                bool visible = false;
                foreach (var screen in Screen.AllScreens)
                {
                    Rectangle overlap = Rectangle.Intersect(rect, screen.WorkingArea);
                    if (overlap.Width > 180 && overlap.Height > 120) { visible = true; break; }
                }
                if (!visible) return;
                StartPosition = FormStartPosition.Manual;
                Bounds = rect;
                if (maximized) WindowState = FormWindowState.Maximized;
            }
            catch (Exception ex)
            {
                Log("window state restore failed: " + ex.Message);
            }
        }

        private void SaveWindowState()
        {
            if (!initialized || fullscreen) return;
            try
            {
                Rectangle bounds = WindowState == FormWindowState.Maximized || WindowState == FormWindowState.Minimized ? RestoreBounds : Bounds;
                if (bounds.Width < 200 || bounds.Height < 200) return;
                var state = new Dictionary<string, object>();
                state["bounds"] = new Dictionary<string, object>
                {
                    { "x", bounds.X }, { "y", bounds.Y }, { "width", bounds.Width }, { "height", bounds.Height }
                };
                state["maximized"] = WindowState == FormWindowState.Maximized;
                WriteTextAtomic(windowStateFile, serializer.Serialize(state));
                lastWindowSave = DateTime.Now;
            }
            catch (Exception ex)
            {
                Log("window state save failed: " + ex.Message);
            }
        }

        private void ScheduleWindowSave()
        {
            if (fullscreen || closingAfterFlush) return;
            windowSaveTimer.Stop();
            windowSaveTimer.Start();
        }

        private static void WriteTextAtomic(string path, string text)
        {
            string tmp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
            File.WriteAllText(tmp, text, new UTF8Encoding(false));
            try
            {
                if (File.Exists(path)) File.Delete(path);
                File.Move(tmp, path);
            }
            catch
            {
                try { File.Delete(tmp); } catch { }
                throw;
            }
        }

        private void CollectLaunchFiles(string[] args)
        {
            foreach (var arg in args)
            {
                if (string.IsNullOrEmpty(arg) || arg.StartsWith("-")) continue;
                try
                {
                    string full = Path.GetFullPath(arg);
                    string ext = Path.GetExtension(full).ToLowerInvariant();
                    if ((ext == ".epub" || ext == ".txt" || ext == ".pdf") && File.Exists(full)) launchFiles.Add(full);
                }
                catch { }
            }
        }

        private async Task InitializeWebViewAsync()
        {
            try
            {
                if (!File.Exists(Path.Combine(webDir, "index.html")))
                {
                    MessageBox.Show("找不到界面资源：" + webDir, "纸间", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    Close();
                    return;
                }

                // Optional remote debugging for automated end-to-end checks.
                string debugPort = Environment.GetEnvironmentVariable("ZHIJIAN_REMOTE_DEBUG_PORT");
                string extraArgs = "";
                if (!string.IsNullOrEmpty(debugPort))
                {
                    extraArgs = "--remote-debugging-port=" + debugPort + " --remote-allow-origins=*";
                }

                var options = new CoreWebView2EnvironmentOptions(extraArgs);
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(userDataDir, "WebView2"), options);
                await webView.EnsureCoreWebView2Async(env);

                var core = webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = !string.IsNullOrEmpty(debugPort);
                core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.IsZoomControlEnabled = false;
                core.Settings.IsBuiltInErrorPageEnabled = false;
                core.Settings.IsSwipeNavigationEnabled = false;
                try { core.Settings.IsPasswordAutosaveEnabled = false; } catch { }
                try { core.Settings.IsGeneralAutofillEnabled = false; } catch { }

                core.WebMessageReceived += OnWebMessage;
                core.NavigationStarting += OnNavigationStarting;
                core.NewWindowRequested += OnNewWindowRequested;
                core.PermissionRequested += OnPermissionRequested;
                core.DownloadStarting += OnDownloadStarting;
                core.ProcessFailed += OnProcessFailed;
                core.DocumentTitleChanged += delegate
                {
                    try { Text = string.IsNullOrEmpty(core.DocumentTitle) ? "纸间" : core.DocumentTitle; } catch { }
                };
                core.NavigationCompleted += delegate(object sender, CoreWebView2NavigationCompletedEventArgs e)
                {
                    if (!e.IsSuccess) Log("navigation failed: " + e.WebErrorStatus);
                    if (launchFiles.Count > 0)
                    {
                        PostEvent("open-files", launchFiles.ToArray());
                    }
                };

                core.SetVirtualHostNameToFolderMapping("zhijian.local", webDir, CoreWebView2HostResourceAccessKind.Allow);
                initialized = true;
                core.Navigate("https://zhijian.local/index.html");
            }
            catch (Exception ex)
            {
                Log("webview init failed: " + ex);
                MessageBox.Show(
                    "无法启动阅读界面。请确认已安装 Microsoft Edge WebView2 运行时。\n\n" + ex.Message,
                    "纸间",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
                Close();
            }
        }

        private static bool IsSafeStoredName(string name)
        {
            if (string.IsNullOrEmpty(name)) return false;
            if (name != Path.GetFileName(name)) return false;
            if (name.Contains("..") || name.Contains("/") || name.Contains("\\")) return false;
            return System.Text.RegularExpressions.Regex.IsMatch(name, @"^[a-fA-F0-9\-]{36}\.[a-zA-Z0-9]{2,5}$");
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (e.Uri.StartsWith("https://zhijian.local/")) return;
            e.Cancel = true;
            OpenExternal(e.Uri);
        }

        private void OpenExternal(string uri)
        {
            try
            {
                if (!string.IsNullOrEmpty(uri) && (uri.StartsWith("http://") || uri.StartsWith("https://")))
                {
                    Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                }
            }
            catch { }
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            e.State = CoreWebView2PermissionState.Deny;
        }

        private void OnDownloadStarting(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            e.Cancel = true;
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            Log("webview process failed: " + e.ProcessFailedKind + " " + e.Reason);
        }

        private void PostEvent(string name, object data)
        {
            try
            {
                if (webView == null || webView.CoreWebView2 == null) return;
                var message = new Dictionary<string, object>();
                message["event"] = name;
                message["data"] = data;
                webView.CoreWebView2.PostWebMessageAsJson(serializer.Serialize(message));
            }
            catch (Exception ex)
            {
                Log("post event failed: " + ex.Message);
            }
        }

        private async void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            object id = null;
            try
            {
                var message = serializer.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (message == null) return;
                if (message.ContainsKey("id")) id = message["id"];
                string method = message.ContainsKey("method") ? Convert.ToString(message["method"]) : "";
                object[] args = message.ContainsKey("args") ? AsArray(message["args"]) : new object[0];
                if (string.IsNullOrEmpty(method)) return;
                if (method == "saveStateSync")
                {
                    if (args.Length > 0 && args[0] != null)
                    {
                        string raw = args[0] is string ? (string)args[0] : serializer.Serialize(args[0]);
                        SaveStateText(raw);
                    }
                    return;
                }
                object result = await DispatchAsync(method, args);
                if (id != null)
                {
                    var response = new Dictionary<string, object>();
                    response["id"] = id;
                    response["result"] = result;
                    webView.CoreWebView2.PostWebMessageAsJson(serializer.Serialize(response));
                }
            }
            catch (Exception ex)
            {
                Log("rpc " + ex.Message);
                if (id != null)
                {
                    try
                    {
                        var response = new Dictionary<string, object>();
                        response["id"] = id;
                        response["error"] = ex.Message;
                        webView.CoreWebView2.PostWebMessageAsJson(serializer.Serialize(response));
                    }
                    catch { }
                }
            }
        }

        private static string ArgString(object[] args, int index)
        {
            if (index >= args.Length || args[index] == null) return "";
            return Convert.ToString(args[index]);
        }

        private static object[] AsArray(object value)
        {
            if (value == null) return new object[0];
            if (value is object[]) return (object[])value;
            if (value is string) return new object[0];
            var enumerable = value as System.Collections.IEnumerable;
            if (enumerable == null) return new object[0];
            var list = new List<object>();
            foreach (var item in enumerable) list.Add(item);
            return list.ToArray();
        }

        private static int ArgInt(object[] args, int index, int fallback)
        {
            if (index >= args.Length || args[index] == null) return fallback;
            try { return Convert.ToInt32(args[index]); } catch { return fallback; }
        }

        private async Task<object> DispatchAsync(string method, object[] args)
        {
            switch (method)
            {
                case "minimize":
                    WindowState = FormWindowState.Minimized;
                    return null;
                case "toggleMaximize":
                    if (fullscreen) ToggleFullscreen();
                    if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                    else WindowState = FormWindowState.Maximized;
                    PostEvent("maximized", WindowState == FormWindowState.Maximized);
                    ScheduleWindowSave();
                    return WindowState == FormWindowState.Maximized;
                case "isMaximized":
                    return WindowState == FormWindowState.Maximized;
                case "unmaximize":
                    if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                    PostEvent("maximized", false);
                    return null;
                case "close":
                    Close();
                    return null;
                case "toggleFullscreen":
                    return ToggleFullscreen();
                case "getFullscreen":
                    return fullscreen;
                case "getBounds":
                    return BoundsToDictionary(Bounds);
                case "setBounds":
                    {
                        var map = args.Length > 0 ? args[0] as Dictionary<string, object> : null;
                        if (map == null) throw new Exception("窗口尺寸参数无效");
                        int x = Convert.ToInt32(map["x"]);
                        int y = Convert.ToInt32(map["y"]);
                        int w = Math.Max(320, Convert.ToInt32(map["width"]));
                        int h = Math.Max(280, Convert.ToInt32(map["height"]));
                        if (WindowState != FormWindowState.Normal) WindowState = FormWindowState.Normal;
                        Bounds = new Rectangle(x, y, w, h);
                        return BoundsToDictionary(Bounds);
                    }
                case "setMinimumSize":
                    {
                        int w = Math.Max(320, Math.Min(4000, ArgInt(args, 0, DEFAULT_MIN_WIDTH)));
                        int h = Math.Max(280, Math.Min(3000, ArgInt(args, 1, DEFAULT_MIN_HEIGHT)));
                        MinimumSize = new Size(w, h);
                        return null;
                    }
                case "startDrag":
                    if (WindowState != FormWindowState.Minimized && !fullscreen)
                    {
                        ReleaseCapture();
                        SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)HTCAPTION, IntPtr.Zero);
                    }
                    return null;
                case "startResize":
                    {
                        if (fullscreen) return null;
                        string dir = ArgString(args, 0).ToLowerInvariant();
                        int hit = 0;
                        if (dir == "n") hit = HTTOP;
                        else if (dir == "s") hit = HTBOTTOM;
                        else if (dir == "e") hit = HTRIGHT;
                        else if (dir == "w") hit = HTLEFT;
                        else if (dir == "ne") hit = HTTOPRIGHT;
                        else if (dir == "nw") hit = HTTOPLEFT;
                        else if (dir == "se") hit = HTBOTTOMRIGHT;
                        else if (dir == "sw") hit = HTBOTTOMLEFT;
                        if (hit != 0)
                        {
                            ReleaseCapture();
                            SendMessage(Handle, WM_NCLBUTTONDOWN, (IntPtr)hit, IntPtr.Zero);
                        }
                        return null;
                    }
                case "pickBooks":
                    return PickFiles(true);
                case "pickFonts":
                    return PickFiles(false);
                case "importBooks":
                    return await ImportBooksFromPathsAsync(args);
                case "importFonts":
                    return await ImportFontsFromPathsAsync(args);
                case "importDroppedBooks":
                    return await ImportDroppedAsync(args, true);
                case "importDroppedFonts":
                    return await ImportDroppedAsync(args, false);
                case "readBook":
                    return await ReadStoredAsync(ArgString(args, 0), booksDir);
                case "readFont":
                    return await ReadStoredAsync(ArgString(args, 0), fontsDir);
                case "deleteBook":
                    DeleteStored(ArgString(args, 0), booksDir);
                    return null;
                case "deleteFont":
                    DeleteStored(ArgString(args, 0), fontsDir);
                    return null;
                case "loadState":
                    return LoadStateObject();
                case "saveState":
                    {
                        string raw = args.Length > 0 && args[0] != null
                            ? (args[0] is string ? (string)args[0] : serializer.Serialize(args[0]))
                            : null;
                        if (raw == null) throw new Exception("状态数据为空");
                        SaveStateText(raw);
                        return null;
                    }
                case "getDemoBookPaths":
                    {
                        var list = new List<string>();
                        try
                        {
                            if (Directory.Exists(demoDir))
                            {
                                var files = Directory.GetFiles(demoDir).OrderBy(f => f, StringComparer.OrdinalIgnoreCase);
                                foreach (var file in files)
                                {
                                    string ext = Path.GetExtension(file).ToLowerInvariant();
                                    if (ext == ".epub" || ext == ".txt" || ext == ".pdf") list.Add(file);
                                }
                            }
                        }
                        catch { }
                        return list.ToArray();
                    }
                case "getAppInfo":
                    {
                        var info = new Dictionary<string, object>();
                        info["version"] = "1.3.1";
                        info["userData"] = userDataDir;
                        info["isPackaged"] = true;
                        info["platform"] = "win32";
                        info["fallbackData"] = usedFallbackDataDir;
                        return info;
                    }
                case "consumeLaunchFiles":
                    {
                        var copy = launchFiles.ToArray();
                        launchFiles.Clear();
                        return copy;
                    }
                default:
                    throw new Exception("未知操作：" + method);
            }
        }

        private static Dictionary<string, object> BoundsToDictionary(Rectangle bounds)
        {
            return new Dictionary<string, object>
            {
                { "x", bounds.X }, { "y", bounds.Y }, { "width", bounds.Width }, { "height", bounds.Height }
            };
        }

        private bool ToggleFullscreen()
        {
            if (!fullscreen)
            {
                fullscreen = true;
                fullscreenReturnState = WindowState;
                fullscreenReturnBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
                if (WindowState == FormWindowState.Maximized) WindowState = FormWindowState.Normal;
                TopMost = true;
                Bounds = Screen.FromHandle(Handle).Bounds;
            }
            else
            {
                fullscreen = false;
                TopMost = false;
                Bounds = fullscreenReturnBounds;
                if (fullscreenReturnState == FormWindowState.Maximized) WindowState = FormWindowState.Maximized;
            }
            PostEvent("fullscreen", fullscreen);
            return fullscreen;
        }

        private string[] PickFiles(bool books)
        {
            using (var dialog = new OpenFileDialog())
            {
                dialog.Title = books ? "导入书籍" : "导入字体";
                dialog.Multiselect = true;
                dialog.CheckFileExists = true;
                dialog.RestoreDirectory = true;
                if (books)
                {
                    dialog.Filter = "支持的书籍|*.epub;*.txt;*.pdf|EPUB 电子书|*.epub|TXT 纯文本|*.txt|PDF 文档|*.pdf";
                    dialog.FilterIndex = 1;
                }
                else
                {
                    dialog.Filter = "字体文件|*.ttf;*.otf;*.woff;*.woff2|TrueType 字体|*.ttf|OpenType 字体|*.otf|Web 字体|*.woff;*.woff2";
                    dialog.FilterIndex = 1;
                }
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    return dialog.FileNames;
                }
                return new string[0];
            }
        }

        private static readonly HashSet<string> BOOK_EXTS = new HashSet<string>(new[] { ".epub", ".txt", ".pdf" });
        private static readonly HashSet<string> FONT_EXTS = new HashSet<string>(new[] { ".ttf", ".otf", ".woff", ".woff2" });
        private const long MAX_BOOK_BYTES = 500L * 1024L * 1024L;
        private const long MAX_FONT_BYTES = 100L * 1024L * 1024L;

        private static string ValidateImport(string path, bool book)
        {
            if (string.IsNullOrEmpty(path)) throw new Exception("文件路径无效");
            string full = Path.GetFullPath(path);
            if (!File.Exists(full)) throw new Exception("找不到文件");
            string ext = Path.GetExtension(full).ToLowerInvariant();
            bool ok = book ? BOOK_EXTS.Contains(ext) : FONT_EXTS.Contains(ext);
            if (!ok) throw new Exception("不支持的文件格式" + (string.IsNullOrEmpty(ext) ? "" : "（" + ext + "）"));
            long length = new FileInfo(full).Length;
            if (length <= 0) throw new Exception("文件内容为空");
            if (length > (book ? MAX_BOOK_BYTES : MAX_FONT_BYTES)) throw new Exception("文件过大");
            return full;
        }

        private static string BookExt(string path)
        {
            return Path.GetExtension(path).ToLowerInvariant().TrimStart('.');
        }

        private async Task<object> ImportBooksFromPathsAsync(object[] args)
        {
            var imported = new List<object>();
            var failed = new List<object>();
            string[] paths = new string[0];
            if (args.Length > 0) paths = AsArray(args[0]).Select(x => Convert.ToString(x)).ToArray();
            foreach (var raw in paths.Take(100))
            {
                string name = "";
                try
                {
                    name = Path.GetFileName(raw);
                    string full = ValidateImport(raw, true);
                    string ext = BookExt(full);
                    string id = Guid.NewGuid().ToString();
                    string storedName = id + "." + ext;
                    string dest = Path.Combine(booksDir, storedName);
                    await Task.Run(delegate { File.Copy(full, dest, true); });
                    imported.Add(new Dictionary<string, object>
                    {
                        { "id", id }, { "originalName", name }, { "ext", ext }, { "size", new FileInfo(dest).Length }, { "storedName", storedName }
                    });
                }
                catch (Exception ex)
                {
                    failed.Add(new Dictionary<string, object> { { "name", name }, { "error", ex.Message } });
                }
            }
            var result = new Dictionary<string, object>();
            result["imported"] = imported.ToArray();
            result["failed"] = failed.ToArray();
            return result;
        }

        private async Task<object> ImportFontsFromPathsAsync(object[] args)
        {
            var imported = new List<object>();
            var failed = new List<object>();
            string[] paths = new string[0];
            if (args.Length > 0) paths = AsArray(args[0]).Select(x => Convert.ToString(x)).ToArray();
            foreach (var raw in paths.Take(100))
            {
                string name = "";
                try
                {
                    name = Path.GetFileName(raw);
                    string full = ValidateImport(raw, false);
                    string ext = BookExt(full);
                    string id = Guid.NewGuid().ToString();
                    string storedName = id + "." + ext;
                    string dest = Path.Combine(fontsDir, storedName);
                    await Task.Run(delegate { File.Copy(full, dest, true); });
                    imported.Add(new Dictionary<string, object>
                    {
                        { "id", id }, { "originalName", name }, { "ext", ext }, { "size", new FileInfo(dest).Length }, { "storedName", storedName }
                    });
                }
                catch (Exception ex)
                {
                    failed.Add(new Dictionary<string, object> { { "name", name }, { "error", ex.Message } });
                }
            }
            var result = new Dictionary<string, object>();
            result["imported"] = imported.ToArray();
            result["failed"] = failed.ToArray();
            return result;
        }

        private async Task<object> ImportDroppedAsync(object[] args, bool book)
        {
            var imported = new List<object>();
            var failed = new List<object>();
            object[] entries = args.Length > 0 ? AsArray(args[0]) : new object[0];
            foreach (var raw in entries.Take(100))
            {
                var entry = raw as Dictionary<string, object>;
                string name = entry != null && entry.ContainsKey("name") ? Convert.ToString(entry["name"]) : "";
                try
                {
                    if (entry == null || string.IsNullOrEmpty(name)) throw new Exception("文件信息无效");
                    name = Path.GetFileName(name);
                    string ext = Path.GetExtension(name).ToLowerInvariant();
                    bool ok = book ? BOOK_EXTS.Contains(ext) : FONT_EXTS.Contains(ext);
                    if (!ok) throw new Exception("不支持的文件格式");
                    string b64 = entry.ContainsKey("dataBase64") ? Convert.ToString(entry["dataBase64"]) : "";
                    if (string.IsNullOrEmpty(b64)) throw new Exception("文件内容为空");
                    byte[] bytes = Convert.FromBase64String(b64);
                    if (bytes.Length == 0) throw new Exception("文件内容为空");
                    if (bytes.Length > (book ? MAX_BOOK_BYTES : MAX_FONT_BYTES)) throw new Exception("文件过大");
                    string id = Guid.NewGuid().ToString();
                    string storedName = id + "." + ext.TrimStart('.');
                    string dir = book ? booksDir : fontsDir;
                    string dest = Path.Combine(dir, storedName);
                    await Task.Run(delegate { File.WriteAllBytes(dest, bytes); });
                    imported.Add(new Dictionary<string, object>
                    {
                        { "id", id }, { "originalName", name }, { "ext", ext.TrimStart('.') }, { "size", bytes.Length }, { "storedName", storedName }
                    });
                }
                catch (Exception ex)
                {
                    failed.Add(new Dictionary<string, object> { { "name", name }, { "error", ex.Message } });
                }
            }
            var result = new Dictionary<string, object>();
            result["imported"] = imported.ToArray();
            result["failed"] = failed.ToArray();
            return result;
        }

        private async Task<object> ReadStoredAsync(string storedName, string dir)
        {
            if (!IsSafeStoredName(storedName)) throw new Exception("无效的文件标识");
            string path = Path.Combine(dir, storedName);
            if (!File.Exists(path)) throw new Exception("文件不存在或已被移除");
            byte[] data = await Task.Run(delegate { return File.ReadAllBytes(path); });
            return Convert.ToBase64String(data);
        }

        private void DeleteStored(string storedName, string dir)
        {
            if (!IsSafeStoredName(storedName)) throw new Exception("无效的文件标识");
            string path = Path.Combine(dir, storedName);
            if (File.Exists(path)) File.Delete(path);
        }

        private object LoadStateObject()
        {
            try
            {
                if (!File.Exists(stateFile)) return null;
                string raw = File.ReadAllText(stateFile, Encoding.UTF8);
                if (string.IsNullOrWhiteSpace(raw)) return null;
                return serializer.DeserializeObject(raw);
            }
            catch (Exception ex)
            {
                Log("state load failed: " + ex.Message);
                return null;
            }
        }

        private void SaveStateText(string raw)
        {
            try
            {
                if (raw == null || raw.Length > 40 * 1024 * 1024) throw new Exception("状态数据过大");
                WriteTextAtomic(stateFile, raw);
            }
            catch (Exception ex)
            {
                Log("state save failed: " + ex.Message);
                throw;
            }
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (closingAfterFlush) return;
            try
            {
                windowSaveTimer.Stop();
                SaveWindowState();
            }
            catch { }
            closingAfterFlush = true;
        }
    }
}
