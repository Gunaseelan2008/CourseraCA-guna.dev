using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CourseraCASetup
{
    static class Program
    {
        public const string AppName = "CourseraCA-guna.dev";
        public const string AppVersion = "2.1.0";
        public const string ResourceName = "extension.zip";
        public const string ApiKeyUrl = "https://aistudio.google.com/api-keys";
        public const string CourseraUrl = "https://www.coursera.org";

        public static string BaseInstallDir
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    AppName
                );
            }
        }

        public static string ExtensionDir
        {
            get { return Path.Combine(BaseInstallDir, "extension"); }
        }

        public static string EdgeProfileDir
        {
            get { return Path.Combine(BaseInstallDir, "edge-profile"); }
        }

        public static string DesktopShortcutPath
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                    AppName + ".lnk"
                );
            }
        }

        public static string StartMenuShortcutPath
        {
            get
            {
                return Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                    AppName + ".lnk"
                );
            }
        }

        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        static int Main(string[] args)
        {
            if (args != null && args.Length > 0)
            {
                string mode = args[0].Trim().ToLowerInvariant();
                if (mode == "--self-test")
                {
                    return RunSelfTest();
                }
                if (mode == "--extract-to" && args.Length >= 2)
                {
                    try
                    {
                        ExtractEmbeddedExtension(args[1]);
                        Console.WriteLine("EXTRACTED_OK: " + args[1]);
                        return 0;
                    }
                    catch (Exception ex)
                    {
                        Console.Error.WriteLine("EXTRACT_FAILED: " + ex.Message);
                        return 1;
                    }
                }
            }

            try
            {
                SetProcessDPIAware();
            }
            catch
            {
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
            return 0;
        }

        public static void ExtractEmbeddedExtension(string targetDir)
        {
            if (string.IsNullOrEmpty(targetDir))
            {
                throw new ArgumentException("Target directory cannot be empty.");
            }

            string fullTarget = Path.GetFullPath(targetDir);
            if (Directory.Exists(fullTarget))
            {
                try
                {
                    Directory.Delete(fullTarget, true);
                }
                catch
                {
                    // Proceed and overwrite files if a handle is briefly held.
                }
            }
            Directory.CreateDirectory(fullTarget);

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream(ResourceName))
            {
                if (stream == null)
                {
                    throw new InvalidOperationException("Embedded extension archive not found.");
                }
                using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        string relativePath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        if (string.IsNullOrEmpty(relativePath))
                        {
                            continue;
                        }
                        string destPath = Path.GetFullPath(Path.Combine(fullTarget, relativePath));
                        if (!destPath.StartsWith(fullTarget, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidDataException("Archive entry escapes target directory.");
                        }
                        if (entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\"))
                        {
                            Directory.CreateDirectory(destPath);
                            continue;
                        }
                        string parent = Path.GetDirectoryName(destPath);
                        if (!string.IsNullOrEmpty(parent))
                        {
                            Directory.CreateDirectory(parent);
                        }
                        using (Stream entryStream = entry.Open())
                        using (FileStream fs = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            entryStream.CopyTo(fs);
                        }
                    }
                }
            }
        }

        private static int RunSelfTest()
        {
            string tempDir = Path.Combine(Path.GetTempPath(), "cqa_selftest_" + Guid.NewGuid().ToString("N"));
            try
            {
                ExtractEmbeddedExtension(tempDir);
                string[] required = new string[]
                {
                    "manifest.json",
                    "src\\background.js",
                    "src\\content.js",
                    "src\\lib\\gemini-core.js",
                    "src\\lib\\coursera-utils.js",
                    "src\\popup.html",
                    "src\\settings.html",
                    "assets\\icon128.png"
                };

                List<string> missing = new List<string>();
                for (int i = 0; i < required.Length; i++)
                {
                    if (!File.Exists(Path.Combine(tempDir, required[i])))
                    {
                        missing.Add(required[i]);
                    }
                }

                if (missing.Count > 0)
                {
                    Console.Error.WriteLine("SELF_TEST_FAILED: missing " + string.Join(", ", missing.ToArray()));
                    return 1;
                }

                string manifestText = File.ReadAllText(Path.Combine(tempDir, "manifest.json"));
                if (manifestText.IndexOf("\"" + AppVersion + "\"", StringComparison.Ordinal) < 0)
                {
                    Console.Error.WriteLine("SELF_TEST_FAILED: manifest version mismatch.");
                    return 1;
                }

                Console.WriteLine("SELF_TEST_OK");
                return 0;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("SELF_TEST_FAILED: " + ex.Message);
                return 1;
            }
            finally
            {
                try
                {
                    if (Directory.Exists(tempDir))
                    {
                        Directory.Delete(tempDir, true);
                    }
                }
                catch
                {
                }
            }
        }

        public static string FindBrowser(string[] candidates)
        {
            for (int i = 0; i < candidates.Length; i++)
            {
                if (!string.IsNullOrEmpty(candidates[i]) && File.Exists(candidates[i]))
                {
                    return candidates[i];
                }
            }
            return null;
        }

        public static string FindEdge()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindBrowser(new string[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                Path.Combine(local, @"Microsoft\Edge\Application\msedge.exe")
            });
        }

        public static string FindChrome()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindBrowser(new string[]
            {
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
                Path.Combine(local, @"Google\Chrome\Application\chrome.exe")
            });
        }

        public static string FindBrave()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return FindBrowser(new string[]
            {
                @"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
                @"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
                Path.Combine(local, @"BraveSoftware\Brave-Browser\Application\brave.exe")
            });
        }

        public static void CreateShortcut(string linkPath, string targetPath, string arguments, string description)
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null)
            {
                throw new InvalidOperationException("Windows Script Host is unavailable.");
            }
            object shell = Activator.CreateInstance(shellType);
            object shortcut = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                null,
                shell,
                new object[] { linkPath }
            );
            Type scType = shortcut.GetType();
            scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { targetPath });
            scType.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, new object[] { arguments });
            scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { description });
            scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { BaseInstallDir });
            scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { Application.ExecutablePath + ",0" });
            scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
        }
    }

    public class SetupForm : Form
    {
        private readonly Color BgColor = Color.FromArgb(11, 16, 32);
        private readonly Color CardColor = Color.FromArgb(19, 27, 49);
        private readonly Color AccentCyan = Color.FromArgb(34, 211, 238);
        private readonly Color AccentGreen = Color.FromArgb(16, 185, 129);
        private readonly Color TextLight = Color.FromArgb(241, 245, 249);
        private readonly Color TextMuted = Color.FromArgb(148, 163, 184);
        private readonly Color BorderColor = Color.FromArgb(40, 55, 92);

        private readonly string edgePath;
        private readonly string chromePath;
        private readonly string bravePath;

        private TextBox statusBox;

        public SetupForm()
        {
            edgePath = Program.FindEdge();
            chromePath = Program.FindChrome();
            bravePath = Program.FindBrave();

            Text = Program.AppName + " v" + Program.AppVersion + " - One-Click Setup";
            ClientSize = new Size(560, 500);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = BgColor;
            ForeColor = TextLight;
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch
            {
            }

            BuildUi();
        }

        private void BuildUi()
        {
            // Header banner
            Panel header = new Panel();
            header.Location = new Point(0, 0);
            header.Size = new Size(560, 86);
            header.BackColor = Color.FromArgb(15, 23, 42);
            Controls.Add(header);

            Label title = new Label();
            title.Text = Program.AppName + "  v" + Program.AppVersion;
            title.Font = new Font("Segoe UI", 17f, FontStyle.Bold);
            title.ForeColor = AccentCyan;
            title.Location = new Point(24, 16);
            title.Size = new Size(512, 32);
            header.Controls.Add(title);

            Label subtitle = new Label();
            subtitle.Text = "One-Click Setup Installer  |  by Gunaseelan B (< guna.dev />)";
            subtitle.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            subtitle.ForeColor = TextMuted;
            subtitle.Location = new Point(26, 52);
            subtitle.Size = new Size(512, 22);
            header.Controls.Add(subtitle);

            // Browser detection panel
            Panel detectPanel = new Panel();
            detectPanel.Location = new Point(24, 102);
            detectPanel.Size = new Size(512, 58);
            detectPanel.BackColor = CardColor;
            detectPanel.BorderStyle = BorderStyle.FixedSingle;
            Controls.Add(detectPanel);

            Label detectTitle = new Label();
            detectTitle.Text = "DETECTED BROWSERS";
            detectTitle.Font = new Font("Segoe UI", 8f, FontStyle.Bold);
            detectTitle.ForeColor = AccentCyan;
            detectTitle.Location = new Point(12, 8);
            detectTitle.Size = new Size(480, 16);
            detectPanel.Controls.Add(detectTitle);

            string edgeLabel = edgePath != null ? "Edge: Ready" : "Edge: Not found";
            string chromeLabel = chromePath != null ? "Chrome: Ready" : "Chrome: Not found";
            string braveLabel = bravePath != null ? "Brave: Ready" : "Brave: Not found";

            Label detectText = new Label();
            detectText.Text = edgeLabel + "    |    " + chromeLabel + "    |    " + braveLabel;
            detectText.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            detectText.ForeColor = TextLight;
            detectText.Location = new Point(12, 28);
            detectText.Size = new Size(488, 22);
            detectPanel.Controls.Add(detectText);

            // Primary button: Instant 1-Click Edge Install & Launch
            Button edgeBtn = MakeButton(
                "1-Click Install & Launch in Edge  (Instant - Zero Manual Steps!)",
                new Point(24, 176),
                new Size(512, 48),
                AccentGreen,
                Color.FromArgb(6, 28, 20),
                true
            );
            edgeBtn.Enabled = edgePath != null;
            edgeBtn.Click += OnInstallEdgeClick;
            Controls.Add(edgeBtn);

            Label edgeNote = new Label();
            edgeNote.Text = "Extracts to AppData, creates Desktop & Start Menu shortcuts, and opens Coursera ready to use.";
            edgeNote.Font = new Font("Segoe UI", 8.5f, FontStyle.Regular);
            edgeNote.ForeColor = TextMuted;
            edgeNote.Location = new Point(26, 228);
            edgeNote.Size = new Size(510, 18);
            Controls.Add(edgeNote);

            // Secondary button: Guided Chrome / Brave / Main Edge setup
            Button chromeBtn = MakeButton(
                "Setup in Chrome / Brave / Main Edge  (Guided 3-Second Load)",
                new Point(24, 256),
                new Size(512, 42),
                AccentCyan,
                Color.FromArgb(8, 26, 36),
                true
            );
            chromeBtn.Click += OnSetupChromeGuidedClick;
            Controls.Add(chromeBtn);

            // Utility buttons row
            Button openFolderBtn = MakeButton(
                "Open Folder",
                new Point(24, 310),
                new Size(122, 34),
                CardColor,
                TextLight,
                false
            );
            openFolderBtn.FlatAppearance.BorderColor = BorderColor;
            openFolderBtn.FlatAppearance.BorderSize = 1;
            openFolderBtn.Click += OnOpenFolderClick;
            Controls.Add(openFolderBtn);

            Button copyPathBtn = MakeButton(
                "Copy Path",
                new Point(154, 310),
                new Size(122, 34),
                CardColor,
                TextLight,
                false
            );
            copyPathBtn.FlatAppearance.BorderColor = BorderColor;
            copyPathBtn.FlatAppearance.BorderSize = 1;
            copyPathBtn.Click += OnCopyPathClick;
            Controls.Add(copyPathBtn);

            Button apiKeyBtn = MakeButton(
                "Free API Key",
                new Point(284, 310),
                new Size(122, 34),
                CardColor,
                TextLight,
                false
            );
            apiKeyBtn.FlatAppearance.BorderColor = BorderColor;
            apiKeyBtn.FlatAppearance.BorderSize = 1;
            apiKeyBtn.Click += OnApiKeyClick;
            Controls.Add(apiKeyBtn);

            Button uninstallBtn = MakeButton(
                "Uninstall",
                new Point(414, 310),
                new Size(122, 34),
                Color.FromArgb(69, 20, 28),
                Color.FromArgb(252, 165, 165),
                false
            );
            uninstallBtn.FlatAppearance.BorderColor = Color.FromArgb(127, 29, 29);
            uninstallBtn.FlatAppearance.BorderSize = 1;
            uninstallBtn.Click += OnUninstallClick;
            Controls.Add(uninstallBtn);

            // Status / guide log box
            statusBox = new TextBox();
            statusBox.Multiline = true;
            statusBox.ReadOnly = true;
            statusBox.ScrollBars = ScrollBars.Vertical;
            statusBox.Location = new Point(24, 360);
            statusBox.Size = new Size(512, 108);
            statusBox.BackColor = Color.FromArgb(7, 11, 22);
            statusBox.ForeColor = Color.FromArgb(203, 213, 225);
            statusBox.BorderStyle = BorderStyle.FixedSingle;
            statusBox.Font = new Font("Consolas", 8.8f, FontStyle.Regular);
            statusBox.Text = "Ready.\r\nInstall path: " + Program.ExtensionDir + "\r\nChoose Edge (instant 1-click) or Chrome/Brave (guided 3-second load).";
            Controls.Add(statusBox);

            Label footer = new Label();
            footer.Text = "100% local storage - no developer login, no external backend. MIT Open-Source.";
            footer.Font = new Font("Segoe UI", 8f, FontStyle.Regular);
            footer.ForeColor = TextMuted;
            footer.TextAlign = ContentAlignment.MiddleCenter;
            footer.Location = new Point(24, 474);
            footer.Size = new Size(512, 18);
            Controls.Add(footer);
        }

        private Button MakeButton(string text, Point location, Size size, Color bg, Color fg, bool bold)
        {
            Button btn = new Button();
            btn.Text = text;
            btn.Location = location;
            btn.Size = size;
            btn.BackColor = bg;
            btn.ForeColor = fg;
            btn.FlatStyle = FlatStyle.Flat;
            btn.FlatAppearance.BorderSize = 0;
            btn.Cursor = Cursors.Hand;
            btn.Font = new Font("Segoe UI", bold ? 10f : 9f, bold ? FontStyle.Bold : FontStyle.Regular);
            return btn;
        }

        private void Log(string msg)
        {
            statusBox.Text = msg;
        }

        private void EnsureExtracted()
        {
            Program.ExtractEmbeddedExtension(Program.ExtensionDir);
        }

        private void OnInstallEdgeClick(object sender, EventArgs e)
        {
            if (edgePath == null)
            {
                Log("Microsoft Edge was not found on this PC.");
                return;
            }
            try
            {
                Cursor = Cursors.WaitCursor;
                EnsureExtracted();
                Directory.CreateDirectory(Program.EdgeProfileDir);

                string args = string.Format(
                    "--user-data-dir=\"{0}\" --load-extension=\"{1}\" --no-first-run \"{2}\"",
                    Program.EdgeProfileDir,
                    Program.ExtensionDir,
                    Program.CourseraUrl
                );

                Program.CreateShortcut(
                    Program.DesktopShortcutPath,
                    edgePath,
                    args,
                    "Launch " + Program.AppName + " on Coursera"
                );
                Program.CreateShortcut(
                    Program.StartMenuShortcutPath,
                    edgePath,
                    args,
                    "Launch " + Program.AppName + " on Coursera"
                );

                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = edgePath;
                psi.Arguments = args;
                psi.UseShellExecute = true;
                Process.Start(psi);

                Log(
                    "SUCCESS! Extension installed & launched in Microsoft Edge.\r\n" +
                    "Desktop shortcut created: " + Program.DesktopShortcutPath + "\r\n" +
                    "Tip: Video skipping works right away. For AI quiz solving, paste a free Gemini API key in extension Settings."
                );
            }
            catch (Exception ex)
            {
                Log("Install failed: " + ex.Message);
            }
            finally
            {
                Cursor = Cursors.Default;
            }
        }

        private void OnSetupChromeGuidedClick(object sender, EventArgs e)
        {
            try
            {
                Cursor = Cursors.WaitCursor;
                EnsureExtracted();
                Clipboard.SetText(Program.ExtensionDir);

                string browserExe = chromePath ?? bravePath ?? edgePath;
                string extUrl = chromePath != null
                    ? "chrome://extensions"
                    : (bravePath != null ? "brave://extensions" : "edge://extensions");

                if (browserExe != null)
                {
                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browserExe;
                    psi.Arguments = extUrl;
                    psi.UseShellExecute = true;
                    Process.Start(psi);
                }

                Log(
                    "PATH COPIED TO CLIPBOARD!\r\n" +
                    "Now finish in 3 seconds inside your browser:\r\n" +
                    "  1) Turn ON 'Developer mode' (top-right toggle)\r\n" +
                    "  2) Click 'Load unpacked'\r\n" +
                    "  3) Press Ctrl+V in the folder box and hit Enter!\r\n" +
                    "Folder: " + Program.ExtensionDir
                );
            }
            catch (Exception ex)
            {
                Log("Setup failed: " + ex.Message);
            }
            finally
            {
                Cursor = Cursors.Default;
            }
        }

        private void OnOpenFolderClick(object sender, EventArgs e)
        {
            try
            {
                if (!Directory.Exists(Program.ExtensionDir))
                {
                    EnsureExtracted();
                }
                Process.Start("explorer.exe", "\"" + Program.ExtensionDir + "\"");
                Log("Opened folder: " + Program.ExtensionDir);
            }
            catch (Exception ex)
            {
                Log("Could not open folder: " + ex.Message);
            }
        }

        private void OnCopyPathClick(object sender, EventArgs e)
        {
            try
            {
                if (!Directory.Exists(Program.ExtensionDir))
                {
                    EnsureExtracted();
                }
                Clipboard.SetText(Program.ExtensionDir);
                Log("Copied extension folder path:\r\n" + Program.ExtensionDir);
            }
            catch (Exception ex)
            {
                Log("Could not copy path: " + ex.Message);
            }
        }

        private void OnApiKeyClick(object sender, EventArgs e)
        {
            try
            {
                Process.Start(Program.ApiKeyUrl);
                Log("Opened Google AI Studio to create a free Gemini API key.");
            }
            catch (Exception ex)
            {
                Log("Could not open browser: " + ex.Message);
            }
        }

        private void OnUninstallClick(object sender, EventArgs e)
        {
            DialogResult confirm = MessageBox.Show(
                "Remove " + Program.AppName + " files and Desktop/Start Menu shortcuts?\n\nFolder: " + Program.BaseInstallDir,
                "Uninstall " + Program.AppName,
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (confirm != DialogResult.Yes)
            {
                return;
            }
            try
            {
                if (File.Exists(Program.DesktopShortcutPath))
                {
                    File.Delete(Program.DesktopShortcutPath);
                }
                if (File.Exists(Program.StartMenuShortcutPath))
                {
                    File.Delete(Program.StartMenuShortcutPath);
                }
                if (Directory.Exists(Program.BaseInstallDir))
                {
                    Directory.Delete(Program.BaseInstallDir, true);
                }
                Log("Uninstalled cleanly. All local files and shortcuts were removed.");
            }
            catch (Exception ex)
            {
                Log("Uninstall partially failed (close Edge if open): " + ex.Message);
            }
        }
    }
}
