// Caption Fx Setup: one window that installs Caption Fx for this Windows user. No admin rights, no internet, and nothing
// has to be on the PC first. Built by build.mjs, twice from this one file: CaptionFx-Setup-<version>.exe has everything
// inside it (the payload), and Uninstall.exe, which goes along into the installed folder, has nothing and takes it away.
//
//   <home>\versions\<version>\   the app          <home>\runtime\   Node, ffmpeg and whisper.cpp; models\ and downloads\ there are the panel's
//   <home>\data\                 the user's own   <home>\install.json, Uninstall.exe
//   %APPDATA%\Adobe\CEP\extensions\com.captionfx  ->  a link to <home>\versions\<version>\panel
//
//   /S            no window; the exit code says how it went (0 = well)
//   /DIR=folder   where to install          /EXT=folder   Premiere's extensions folder   (both for tests)
//   /NOREG        leaves the registry alone (for tests)
//   /KEEPOLD      with /S: the old Caption Fx is not removed (in the window: the tick box)
// The window also asks for the user's own OpenRouter key, as the setup of Cut-Fx does; it goes into data\openrouter_key.txt.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;

[assembly: AssemblyTitle("Caption Fx Setup")]
[assembly: AssemblyProduct("Caption Fx")]
[assembly: AssemblyDescription("Animated captions for Premiere Pro")]

class Problem : Exception { public string Title; public Problem(string m, string title = null) : base(m) { Title = title; } }        // said to the user as it is

static class Program
{
    public const int Port = 8796;
    public const string LinkName = "com.captionfx";
    public const string RegKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CaptionFx";
    static readonly Dictionary<string, string> Args = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    public static bool Registry_ { get { return !Args.ContainsKey("NOREG"); } }
    public static string Arg(string k) { string v; return Args.TryGetValue(k, out v) ? v : null; }

    public static string Extensions
    {
        get { return Arg("EXT") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"Adobe\CEP\extensions"); }
    }
    public static string DefaultHome()
    {
        if (Arg("DIR") != null) return Path.GetFullPath(Arg("DIR"));
        if (Registry_) using (var k = Registry.CurrentUser.OpenSubKey(RegKey))      // installed already: the same place again
        {
            var was = k == null ? null : k.GetValue("InstallLocation") as string;
            if (!string.IsNullOrEmpty(was) && File.Exists(Path.Combine(was, "install.json"))) return was;
        }
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\Caption Fx");
    }

    [STAThread]
    static int Main(string[] args)
    {
        foreach (var a in args)
        {
            if (!a.StartsWith("/")) continue;
            int i = a.IndexOf('=');
            Args[i < 0 ? a.Substring(1) : a.Substring(1, i - 1)] = i < 0 ? "" : a.Substring(i + 1).Trim('"');
        }
        bool remove = Assembly.GetExecutingAssembly().GetManifestResourceInfo("payload.zip") == null, silent = Args.ContainsKey("S");
        if (remove && Arg("FROM") == null) return FromTemp(args);
        if (silent)
        {
            try
            {
                if (remove) Remover.Run(Arg("FROM"), !Args.ContainsKey("ALL"), (p, t) => { }); else Installer.Run(DefaultHome(), "", !Args.ContainsKey("KEEPOLD"), (p, t) => { });
                return 0;
            }
            catch (Exception e) { Console.Error.WriteLine(e.Message); Log(e); return 1; }
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Window(remove, remove ? Arg("FROM") : DefaultHome()));
        return Window.Ended;
    }
    // The uninstaller can't take away the folder it runs from: a copy in the temp folder does it
    static int FromTemp(string[] args)
    {
        string me = Application.ExecutablePath, copy = Path.Combine(Path.GetTempPath(), "CaptionFx-Uninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe");
        File.Copy(me, copy);
        Process.Start(new ProcessStartInfo(copy, string.Join(" ", args.Select(a => "\"" + a + "\"")) + " \"/FROM=" + Path.GetDirectoryName(me) + "\"") { UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
        return 0;
    }
    public static void Log(Exception e)
    {
        try { File.AppendAllText(Path.Combine(Path.GetTempPath(), "CaptionFx-Setup.log"), DateTime.Now.ToString("s") + " " + e + "\r\n"); } catch { }
    }
}

// What installing and uninstalling both need
static class Shared
{
    public static Dictionary<string, object> Json(string text) { return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(text); }
    public static Dictionary<string, object> Health(int port, int ms)
    {
        try
        {
            var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/health");
            r.Proxy = null; r.Timeout = ms; r.ReadWriteTimeout = ms;
            using (var a = r.GetResponse()) using (var s = new StreamReader(a.GetResponseStream(), Encoding.UTF8))
            {
                var h = Json(s.ReadToEnd());
                return h.ContainsKey("app") && (string)h["app"] == "caption-fx" ? h : null;
            }
        }
        catch { return null; }
    }
    public static void StopServer(int port, string home) { AskServer(port, home); EndPrograms(home); }
    // Caption Fx's own programs that still run: a server that did not listen, or that an open panel just started again
    static void EndPrograms(string home)
    {
        var own = Path.Combine(home, "runtime").TrimEnd('\\') + "\\";
        foreach (var p in Process.GetProcesses()) using (p)
        {
            try { if (p.MainModule.FileName.StartsWith(own, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); } }
            catch { }                                                    // Windows' own programs don't say where they are
        }
    }
    static void AskServer(int port, string home)
    {
        if (Health(port, 1500) == null) return;
        var key = "";                                                // only with the panel's key does it stop
        try { key = File.ReadAllText(Path.Combine(home, @"data\panel.key")).Trim(); } catch { }
        try
        {
            var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/shutdown?key=" + Uri.EscapeDataString(key));
            r.Proxy = null; r.Timeout = 3000; r.Method = "POST"; r.ContentLength = 0;
            r.GetResponse().Close();
        }
        catch { }
        for (int i = 0; i < 40 && Health(port, 500) != null; i++) Thread.Sleep(150);
        Thread.Sleep(300);
    }
    public static bool IsLink(string dir)
    {
        try { return (File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0; } catch { return false; }
    }
    // Virus scanners, and programs that are just closing, hold files for a moment
    public static void Again(Action f)
    {
        for (int n = 0; ; n++)
        {
            try { f(); return; }
            catch (Exception e) { if (n >= 20 || !(e is IOException || e is UnauthorizedAccessException)) throw; Thread.Sleep(250); }
        }
    }
    public static void Delete(string dir) { if (Directory.Exists(dir)) Again(() => { if (Directory.Exists(dir)) Directory.Delete(dir, true); }); }
    public static string[] Versions(string home)
    {
        var v = Path.Combine(home, "versions");
        return Directory.Exists(v) ? Directory.GetDirectories(v) : new string[0];
    }
}

// An older Caption Fx on this PC, and the speech models it has
static class Old
{
    const string FirstPanel = "com.sri.captionfx";                       // its name in Premiere before the first public version
    static readonly string[] Models = { "ggml-large-v3.bin", "indic-conformer-600m-multilingual", "indicwav2vec-hindi", "wav2vec2-large-960h-lv60-self" };
    static string Panel(string name) { return Path.Combine(Program.Extensions, name); }
    static bool There(string dir) { return Shared.IsLink(dir) || Directory.Exists(dir); }
    public static string[] Versions(string home) { return Shared.Versions(home).Where(d => Regex.IsMatch(Path.GetFileName(d), @"^\d+\.\d+\.\d+$") && Path.GetFileName(d) != Build.Version).ToArray(); }
    public static bool Any(string home) { return There(Panel(FirstPanel)) || Versions(home).Length > 0; }
    public static string Name(string home) { var v = Versions(home); return "the old Caption Fx" + (v.Length == 1 ? " " + Path.GetFileName(v[0]) : ""); }

    // Once the new one runs. Removed: the app only, never captions, settings or speech models. Not removed: it is set aside in
    // <home>\old, because updates clear the versions folder.
    public static void Away(string home, bool remove)
    {
        foreach (var d in Versions(home))
            try
            {
                if (remove) { Shared.Delete(d); continue; }
                var to = Path.Combine(home, "old", Path.GetFileName(d));
                Directory.CreateDirectory(Path.GetDirectoryName(to)); Shared.Delete(to); Shared.Again(() => Directory.Move(d, to));
            }
            catch (Exception e) { Program.Log(e); }                      // in use: the first update check clears it
        if (remove && There(Panel(FirstPanel))) TakeOut(Panel(FirstPanel));
    }
    // Out of Premiere. Only a link goes, not what it points to; a real folder may be somebody's own work and is put beside
    public static void TakeOut(string panel)
    {
        if (Shared.IsLink(panel)) Directory.Delete(panel);
        else if (Directory.Exists(panel)) Directory.Move(panel, Path.Combine(Path.GetDirectoryName(Program.Extensions), Path.GetFileName(panel) + ".before-" + DateTime.Now.ToString("yyyyMMdd-HHmmss")));
    }

    // The model folders of Caption Fx copies that are somewhere else than home: found through their panels in Premiere
    public static string[] ModelPlaces(string home)
    {
        var all = new List<string>();
        foreach (var name in new[] { Program.LinkName, FirstPanel })
            foreach (var up in new[] { @"..\runtime\models", @"..\..\..\runtime\models" })        // run from its code · installed
                try
                {
                    var at = Path.GetFullPath(Path.Combine(Target(Panel(name)), up));
                    if (Directory.Exists(at) && !all.Contains(at, StringComparer.OrdinalIgnoreCase) && !at.StartsWith(home.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) all.Add(at);
                }
                catch { }                                                // no such panel
        return all.ToArray();
    }
    // The panel's server takes the models from there (server/models.js)
    public static void Note(string home, string[] places)
    {
        if (places.Length == 0) return;
        Directory.CreateDirectory(Path.Combine(home, "data"));
        File.WriteAllText(Path.Combine(home, @"data\old_models.json"), new JavaScriptSerializer().Serialize(places), new UTF8Encoding(false));
    }
    public static double ModelSize(string home)                          // bytes of speech models that need no download
    {
        var seen = new Dictionary<string, long>(StringComparer.OrdinalIgnoreCase); var cache = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".cache");
        foreach (var at in new[] { Path.Combine(home, @"runtime\models"), Path.Combine(cache, "cut-fx"), Path.Combine(cache, "whisper-cpp") }.Concat(ModelPlaces(home)))
            foreach (var m in Models)
                try
                {
                    var p = Path.Combine(at, m);
                    if (File.Exists(p)) seen[m] = new FileInfo(p).Length;
                    else if (Directory.Exists(p)) foreach (var f in new DirectoryInfo(p).EnumerateFiles("*", SearchOption.AllDirectories)) seen[f.FullName.Substring(at.Length)] = f.Length;
                }
                catch { }
        return seen.Values.Sum(n => (double)n);
    }

    // Where a link goes: asked of Windows, .NET Framework can't tell
    static string Target(string dir)
    {
        if (!Shared.IsLink(dir)) { if (Directory.Exists(dir)) return dir; throw new DirectoryNotFoundException(dir); }
        using (var h = CreateFile(dir, 0, FileShare.ReadWrite | FileShare.Delete, IntPtr.Zero, FileMode.Open, 0x02000000, IntPtr.Zero))      // 0x02000000: it is a folder
        {
            var s = new StringBuilder(1024);
            if (h.IsInvalid || GetFinalPathNameByHandle(h, s, s.Capacity, 0) == 0) throw new DirectoryNotFoundException(dir);
            return s.ToString().StartsWith(@"\\?\") ? s.ToString().Substring(4) : s.ToString();
        }
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern SafeFileHandle CreateFile(string name, uint access, FileShare share, IntPtr security, FileMode mode, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint GetFinalPathNameByHandle(SafeFileHandle file, StringBuilder path, int size, uint flags);
}

static class Installer
{
    static long Size(ZipArchive z) { return z.Entries.Sum(e => e.Length); }
    public static string Check(string home)                            // null, or why this folder won't do
    {
        if (!Environment.Is64BitOperatingSystem) return "Caption Fx needs 64-bit Windows.";
        try
        {
            if (!Path.IsPathRooted(home) || home.StartsWith(@"\\")) return "Pick a folder on this PC, not on the network.";
            var drive = new DriveInfo(Path.GetPathRoot(home));
            if (!drive.IsReady || drive.DriveType == DriveType.Network) return "Pick a folder on this PC, not on the network.";
            if (home.TrimEnd('\\').Length < 4) return "Pick a folder, not a whole drive.";
            if (home.Length > 140) return "That folder's path is too long. Pick a shorter one.";
            if (Directory.Exists(home) && !Ours(home)) return "That folder has other files in it. Pick an empty or a new one.";
            using (var z = Payload())
            {
                double need = Size(z) + 300e6;
                if (drive.AvailableFreeSpace < need) return string.Format("Not enough space on {0} It needs {1:0.0} GB, and {2:0.0} GB is free.", drive.Name.TrimEnd('\\'), need / 1e9, drive.AvailableFreeSpace / 1e9);
            }
        }
        catch (Exception e) { return "That folder can't be used: " + e.Message; }
        return null;
    }
    // May this folder be used: an installed copy, an empty one, or what an uninstall that kept the settings, or an install
    // that was cut off, left there. Anything else in it belongs to someone else.
    static bool Ours(string home)
    {
        if (File.Exists(Path.Combine(home, "install.json"))) return true;
        foreach (var f in Directory.GetFileSystemEntries(home))
        {
            var n = Path.GetFileName(f).ToLowerInvariant();
            if (n == "data" ? !File.Exists(Path.Combine(f, "panel.key")) && !File.Exists(Path.Combine(f, "openrouter_key.txt"))
                : n == "versions" ? Directory.GetFileSystemEntries(f).Any(v => !IsVersion(v))
                : n == "runtime" ? Directory.GetFileSystemEntries(f).Any(r => !new[] { "node", "tools", "python", "models", "downloads", "runtime.json" }.Contains(Path.GetFileName(r).ToLowerInvariant()))
                : n != "uninstall.exe") return false;
        }
        return true;
    }
    static bool IsVersion(string path) { return Regex.IsMatch(Path.GetFileName(path), @"^(\d+\.\d+\.\d+|\.new-.*|\.updating)$"); }
    static ZipArchive Payload() { return new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"), ZipArchiveMode.Read); }

    public static void Run(string home, string key, bool removeOld, Action<int, string> say)      // key: the OpenRouter key that was pasted, or ''
    {
        var no = Check(home); if (no != null) throw new Problem(no);
        // an open panel starts its server again as soon as it is stopped, and that holds the files that are replaced here
        if (File.Exists(Path.Combine(home, "install.json")) && PremiereRuns()) throw new Problem("Save your work and close Premiere Pro, then click Try again. Nothing has been changed yet.", "Close Premiere Pro first");
        say(1, "Getting ready");
        Old.Note(home, Old.ModelPlaces(home));                           // before its panel is replaced
        Shared.StopServer(Program.Port, home);
        string versions = Path.Combine(home, "versions"), fresh = Path.Combine(versions, ".new-setup"), app = Path.Combine(versions, Build.Version);
        Directory.CreateDirectory(versions);
        Shared.Delete(fresh);

        // ---------- the files ----------
        using (var z = Payload())
        {
            long all = Size(z), done = 0; var buf = new byte[1 << 20];
            foreach (var e in z.Entries)
            {
                if (e.Name == "") continue;                             // a folder
                var to = Path.GetFullPath(e.FullName.StartsWith("app/") ? Path.Combine(fresh, e.FullName.Substring(4)) : Path.Combine(home, e.FullName));
                if (!to.StartsWith(home.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) throw new Problem("The installer is damaged. Download it again.");
                Directory.CreateDirectory(Path.GetDirectoryName(to));
                using (var from = e.Open()) using (var f = Open(to))
                    for (int n; (n = from.Read(buf, 0, buf.Length)) > 0; )
                    {
                        f.Write(buf, 0, n); done += n;
                        say(2 + (int)(78 * done / all), "Copying Caption Fx");
                    }
            }
        }
        say(81, "Putting it in place");
        // the version that is there steps aside whole or not at all, so that a file in use never leaves half of it
        var aside = Path.Combine(versions, ".new-before"); Shared.Delete(aside);
        try
        {
            if (Directory.Exists(app)) Shared.Again(() => Directory.Move(app, aside));
            try { Shared.Again(() => Directory.Move(fresh, app)); }
            catch { if (Directory.Exists(aside) && !Directory.Exists(app)) Directory.Move(aside, app); throw; }
        }
        catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; throw new Problem("Caption Fx is in use. Close Premiere Pro and the Caption Fx Studio, then try again."); }

        // ---------- Premiere ----------
        string link = Path.Combine(Program.Extensions, Program.LinkName), panel = Path.Combine(app, "panel");
        var info = new Dictionary<string, object> { { "version", Build.Version }, { "panel", link }, { "installed", DateTime.UtcNow.ToString("o") } };
        if (Program.Registry_) info["registry"] = Program.RegKey;
        File.WriteAllText(Path.Combine(home, "install.json"), new JavaScriptSerializer().Serialize(info), new UTF8Encoding(false));
        say(85, "Adding the panel to Premiere");
        Directory.CreateDirectory(Program.Extensions);
        Old.TakeOut(link);
        Link(link, panel);
        if (Program.Registry_)
            // Premiere only loads panels that don't come from Adobe's store with this on (this Windows user only)
            for (int v = 9; v <= 20; v++) using (var k = Registry.CurrentUser.CreateSubKey(@"Software\Adobe\CSXS." + v)) k.SetValue("PlayerDebugMode", "1");

        say(88, "Starting it once, to see that it runs");
        Try(home, app);
        Old.Away(home, removeOld);
        foreach (var d in Shared.Versions(home)) if (IsVersion(d) && !string.Equals(d, app, StringComparison.OrdinalIgnoreCase)) try { Directory.Delete(d, true); } catch { }
        if (Program.Registry_) using (var k = Registry.CurrentUser.CreateSubKey(Program.RegKey))
        {
            var exe = Path.Combine(home, "Uninstall.exe");
            k.SetValue("DisplayName", "Caption Fx"); k.SetValue("DisplayVersion", Build.Version); k.SetValue("Publisher", "Caption Fx");
            k.SetValue("InstallLocation", home); k.SetValue("DisplayIcon", exe);
            k.SetValue("UninstallString", "\"" + exe + "\""); k.SetValue("QuietUninstallString", "\"" + exe + "\" /S");
            k.SetValue("NoModify", 1); k.SetValue("NoRepair", 1);
            k.SetValue("EstimatedSize", (int)(new DirectoryInfo(home).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) / 1024));
        }
        Key.Save(home, key);
        say(100, "Done");
    }
    // CFX_PREMIERE: another program instead, for a test (/NOREG looks for none)
    public static bool PremiereRuns()
    {
        var name = Environment.GetEnvironmentVariable("CFX_PREMIERE") ?? (Program.Registry_ ? "Adobe Premiere Pro" : "");
        return name != "" && Process.GetProcesses().Any(p => p.ProcessName.StartsWith(name, StringComparison.OrdinalIgnoreCase));
    }
    static FileStream Open(string file)
    {
        FileStream f = null;
        try { Shared.Again(() => f = new FileStream(file, FileMode.Create, FileAccess.Write)); }
        catch (Exception e) { if (e is IOException || e is UnauthorizedAccessException) throw new Problem("Could not write " + Path.GetFileName(file) + ". Close Premiere Pro and the Caption Fx Studio, then try again."); throw; }
        return f;
    }
    static void Link(string link, string target)
    {
        using (var p = Process.Start(new ProcessStartInfo("cmd.exe", "/d /c mklink /J \"" + link + "\" \"" + target + "\"") { UseShellExecute = false, CreateNoWindow = true })) p.WaitForExit();
        if (!File.Exists(Path.Combine(link, @"CSXS\manifest.xml"))) throw new Problem("The panel could not be added to Premiere's folder " + Path.GetDirectoryName(link));
    }
    static void Try(string home, string app)
    {
        var l = new TcpListener(IPAddress.Loopback, 0); l.Start(); int port = ((IPEndPoint)l.LocalEndpoint).Port; l.Stop();
        string data = Path.Combine(Path.GetTempPath(), "cfx-try-" + Guid.NewGuid().ToString("N").Substring(0, 8));
        var i = new ProcessStartInfo(Path.Combine(home, @"runtime\node\node.exe"), "\"" + Path.Combine(app, @"server\server.js") + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = home };
        i.EnvironmentVariables["CFX_PORT"] = port.ToString(); i.EnvironmentVariables["CFX_DATA"] = data;
        using (var p = Process.Start(i))
        {
            Dictionary<string, object> h = null;
            for (int n = 0; n < 120 && h == null && !p.HasExited; n++) { Thread.Sleep(250); h = Shared.Health(port, 3000); }
            if (!p.HasExited) { p.Kill(); p.WaitForExit(5000); }
            try { Shared.Delete(data); } catch { }
            if (h == null || (string)h["version"] != Build.Version) throw new Problem("Caption Fx is copied, but it does not start on this PC. A virus scanner may be blocking it: allow " + home + " there, then try again.");
        }
    }
}

// The user's own OpenRouter key: the AI that corrects the spelling, writes in English letters and translates runs on it
static class Key
{
    public const string KeysPage = "https://openrouter.ai/settings/keys";
    static string Saved(string home) { return Path.Combine(home, @"data\openrouter_key.txt"); }
    static string CutFx { get { return Path.Combine(Environment.GetEnvironmentVariable("CUTFX_DIR") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Cut-Fx"), "openrouter_key.txt"); } }
    static string Read(string file) { try { return File.ReadAllText(file).Trim(); } catch { return ""; } }
    static bool Fits(string key) { return Regex.IsMatch(key, @"\A[!-~]+\z"); }

    public static string Found(string home)                            // where a key is already, in words; '' when there is none
    {
        if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("OPENROUTER_API_KEY"))) return "This PC already has a key, in the Windows setting OPENROUTER_API_KEY. Caption Fx uses that one.";
        if (Read(Saved(home)) != "") return "Your key is already saved. Leave this empty to keep it.";
        if (Fits(Read(CutFx))) return "Your key from Cut-Fx was found. Leave this empty to use the same one.";
        return "";
    }
    public static string Problem(string key)                           // '' when the key is fine, or can't be checked right now
    {
        if (!Fits(key)) return "That is not a key: it has spaces or other characters in it. Copy it again from openrouter.ai.";
        try
        {
            ServicePointManager.SecurityProtocol |= (SecurityProtocolType)3072;      // TLS 1.2
            var r = (HttpWebRequest)WebRequest.Create("https://openrouter.ai/api/v1/key");
            r.Timeout = r.ReadWriteTimeout = 10000; r.Headers["Authorization"] = "Bearer " + key;
            r.GetResponse().Close();
        }
        catch (WebException e)
        {
            var a = e.Response as HttpWebResponse;
            if (a != null && a.StatusCode == HttpStatusCode.Unauthorized) return "OpenRouter does not accept this key. Copy it again: it starts with sk-or- and is shown only once, so you may have to create a new one.";
        }
        catch { }
        return "";
    }
    public static void Save(string home, string key)
    {
        if (key == "" && Read(Saved(home)) == "" && Fits(Read(CutFx))) key = Read(CutFx);
        if (key == "") return;
        Directory.CreateDirectory(Path.GetDirectoryName(Saved(home)));
        File.WriteAllText(Saved(home), key, new UTF8Encoding(false));
    }
}

static class Remover
{
    public static void Run(string home, bool keepData, Action<int, string> say)
    {
        home = Path.GetFullPath(home);
        var file = Path.Combine(home, "install.json");
        if (!File.Exists(file)) throw new Problem("There is no Caption Fx in " + home);
        var info = Shared.Json(File.ReadAllText(file));
        if (Installer.PremiereRuns()) throw new Problem("Save your work and close Premiere Pro, then click Try again. Nothing has been changed yet.", "Close Premiere Pro first");
        say(10, "Stopping Caption Fx");
        Shared.StopServer(Program.Port, home);
        say(30, "Taking the panel out of Premiere");
        var link = info.ContainsKey("panel") ? info["panel"] as string : null;
        if (link != null && Shared.IsLink(link)) Directory.Delete(link);
        say(45, "Removing the files");
        try
        {
            // only what the installer and the updates put there
            foreach (var d in new[] { "versions", "runtime", "old" }) Shared.Delete(Path.Combine(home, d));
            if (!keepData) Shared.Delete(Path.Combine(home, "data"));
            Shared.Again(() => File.Delete(Path.Combine(home, "Uninstall.exe")));
            File.Delete(file);
            if (!Directory.EnumerateFileSystemEntries(home).Any()) Directory.Delete(home);
        }
        catch (Exception e) { if (e is IOException || e is UnauthorizedAccessException) throw new Problem("Some files are in use. Close Premiere Pro and the Caption Fx Studio, then try again."); throw; }
        if (Program.Registry_) Registry.CurrentUser.DeleteSubKeyTree(Program.RegKey, false);
        // this copy of the uninstaller, once it has ended
        Process.Start(new ProcessStartInfo("cmd.exe", "/d /c ping -n 4 127.0.0.1 >nul & del \"" + Application.ExecutablePath + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() });
        say(100, "Done");
    }
}

class Window : Form
{
    public static int Ended = 1;                                         // 1: closed without doing it
    static readonly Color Back = Color.FromArgb(10, 10, 11), Field = Color.FromArgb(24, 24, 27), Edge = Color.FromArgb(58, 58, 64), Fore = Color.FromArgb(242, 242, 243),
        Dim = Color.FromArgb(160, 160, 168), Accent = Color.FromArgb(122, 139, 167), Bad = Color.FromArgb(240, 140, 130);
    readonly bool remove; string home, pasted = ""; bool busy, asking;       // asking: the page for the key is up
    readonly Label title = new Label(), text = new Label(), where = new Label(), step = new Label();
    readonly Button go = new Button(), close = new Button(), change = new Button();
    readonly CheckBox keep = new CheckBox(), see = new CheckBox(), old = new CheckBox();
    readonly Label models = new Label(), found = new Label();
    readonly TextBox key = new TextBox();
    readonly Button keys = new Button(), back = new Button();
    readonly Panel bar = new Panel(), fill = new Panel(), box = new Panel();

    public Window(bool remove, string home)
    {
        this.remove = remove; this.home = home;
        Text = remove ? "Uninstall Caption Fx" : "Caption Fx Setup";
        AutoScaleMode = AutoScaleMode.None;                               // Windows Forms' own scaling makes labels too wide: Grow does it
        using (var g = CreateGraphics()) scale = g.DpiY / 96;
        int foot = remove ? 308 : 432;                                    // the page for the key needs more room
        ClientSize = new Size(520, foot + 64); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        BackColor = Back; ForeColor = Fore; Font = new Font("Segoe UI", 9.75f);
        try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
        var logo = new PictureBox { Left = 32, Top = 32, Width = 180, Height = 18, SizeMode = PictureBoxSizeMode.Zoom, BackColor = Back };
        using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo.png")) if (s != null) logo.Image = new Bitmap(Image.FromStream(s));
        title.SetBounds(30, 76, 460, 34); title.Font = new Font("Segoe UI Semibold", 15.75f);
        text.SetBounds(32, 116, 456, 100); text.ForeColor = Dim;
        where.SetBounds(32, 220, 352, 34); where.BackColor = Field; where.TextAlign = ContentAlignment.MiddleLeft; where.Padding = new Padding(8, 0, 8, 0); where.AutoEllipsis = true;
        Style(change, "Change…", 392, 220, 96, 34, false); change.Click += delegate { Pick(); };
        keep.SetBounds(32, 220, 456, 24); keep.Text = "Keep my settings, my OpenRouter key and the fonts I added"; keep.Checked = true; keep.FlatStyle = FlatStyle.Flat;
        old.SetBounds(32, 270, 456, 24); old.Checked = true; old.FlatStyle = FlatStyle.Flat;
        models.SetBounds(32, 304, 456, 84); models.ForeColor = Dim;
        step.SetBounds(32, 220, 456, 22); step.ForeColor = Dim;
        bar.SetBounds(32, 248, 456, 4); bar.BackColor = Edge; fill.SetBounds(0, 0, 0, 4); fill.BackColor = Accent; bar.Controls.Add(fill);
        Style(go, remove ? "Uninstall" : "Next", 372, foot, 116, 38, true); go.Click += delegate { Next(); };
        Style(close, "Cancel", 264, foot, 100, 38, false); close.Click += delegate { Close(); };
        // the page for the OpenRouter key
        box.SetBounds(32, 260, 384, 34); box.BackColor = Field; box.BorderStyle = BorderStyle.FixedSingle; box.Click += delegate { key.Focus(); };
        key.SetBounds(9, 8, 364, 20); key.BorderStyle = BorderStyle.None; key.BackColor = Field; key.ForeColor = Fore; key.UseSystemPasswordChar = true; key.MaxLength = 300; key.AccessibleName = "OpenRouter key"; box.Controls.Add(key);
        see.SetBounds(428, 265, 64, 24); see.Text = "Show"; see.FlatStyle = FlatStyle.Flat; see.CheckedChanged += delegate { key.UseSystemPasswordChar = !see.Checked; };
        Style(keys, "Get a key", 32, 306, 110, 32, false); keys.Click += delegate { Open(Key.KeysPage); };
        found.SetBounds(32, 350, 456, 66); found.ForeColor = Dim;
        Style(back, "Back", 32, foot, 100, 38, false); back.Click += delegate { Ready(); };
        Controls.AddRange(new Control[] { logo, title, text, where, change, keep, old, models, step, bar, box, see, keys, found, close, go, back });
        AcceptButton = go; CancelButton = close;
        ClientSize = new Size(Px(ClientSize.Width), Px(ClientSize.Height)); Grow(Controls);
        Ready();
    }
    static void Style(Button b, string t, int x, int y, int w, int h, bool main)
    {
        b.Text = t; b.SetBounds(x, y, w, h); b.FlatStyle = FlatStyle.Flat; b.ForeColor = main ? Back : Fore; b.BackColor = main ? Color.FromArgb(226, 230, 238) : Field;
        b.FlatAppearance.BorderColor = main ? b.BackColor : Edge; b.Cursor = Cursors.Hand;
    }
    void Show(bool ready, bool working)
    {
        where.Visible = change.Visible = ready && !remove; keep.Visible = ready && remove; old.Visible = models.Visible = ready && !remove;
        step.Visible = bar.Visible = working; busy = working;
        go.Visible = !working; close.Visible = !working;
        asking = false; foreach (var c in new Control[] { box, see, keys, found, back }) c.Visible = false;
    }
    static void Open(string page) { try { Process.Start(page); } catch { } }
    void Ready()
    {
        text.Height = Px(100);
        bool there = File.Exists(Path.Combine(home, "install.json"));
        title.Text = remove ? "Uninstall Caption Fx?" : there ? "Update or repair Caption Fx" : "Install Caption Fx " + Build.Version;
        text.ForeColor = Dim;
        text.Text = remove ? "The panel is taken out of Premiere Pro, and the speech models are deleted. Your captions and clips stay: they are in the \"Caption Fx\" folder beside each project."
            : "Animated captions for Premiere Pro. Installs for you only, without admin rights. It turns on the Adobe setting that lets Premiere load panels from outside the Adobe store.";
        go.Text = remove ? "Uninstall" : "Next";
        where.Text = home; Show(true, false);
        if (there) change.Visible = false;                               // it is updated where it is
        if (remove) return;
        bool before = Old.Any(home); double size = Old.ModelSize(home);
        old.Visible = before; old.Text = "Remove " + Old.Name(home);
        models.Top = before ? old.Bottom + Px(10) : old.Top;
        models.Text = (before ? "Your captions, settings and OpenRouter key stay. Without the tick, " + (Old.Versions(home).Length > 0 ? "the old one is only set aside." : "the old one stays in Premiere's menu.") + "\r\n\r\n" : "")
            + (size > 1e8 ? string.Format("Speech models on this PC are used again: {0:0.0} GB less to download.", size / 1e9) : "");
    }
    float scale = 1;                                                     // of the screen: 1.5 = 150% in Windows' settings
    int Px(int n) { return (int)Math.Round(n * scale); }
    void Grow(Control.ControlCollection all) { foreach (Control c in all) { c.SetBounds(Px(c.Left), Px(c.Top), Px(c.Width), Px(c.Height)); Grow(c.Controls); } }
    static int Tall(Label l) { return l.GetPreferredSize(new Size(l.Width, 0)).Height; }
    void Flow()                                                          // the page for the key: each part below the one before, however tall its text is
    {
        text.Height = Tall(text); box.Top = text.Bottom + Px(18); see.Top = box.Top + Px(5);
        keys.Top = box.Bottom + Px(12); found.Top = keys.Bottom + Px(22); found.Height = Tall(found);
    }
    void AskKey()
    {
        Show(false, false);
        asking = true; foreach (var c in new Control[] { box, see, keys, found, back }) c.Visible = true;
        title.Text = "OpenRouter key"; go.Text = "Install";
        Say("Optional. It fixes spelling and translates captions. Only the words are sent, never your audio.", false);
        var at = Key.Found(home);
        found.Text = at != "" ? at : "No key? Leave this empty and add one later by running the setup again.\r\nA new key needs a little credit on openrouter.ai.";
        Flow(); key.Focus();
    }
    void Next()
    {
        if (go.Text == "Close") { Close(); return; }
        if (!remove) { var no = Installer.Check(home); if (no != null) { if (asking) Ready(); Say(no, true); return; } }
        if (remove || go.Text == "Try again") { Start(); return; }
        if (!asking) { AskKey(); return; }
        pasted = key.Text.Trim();
        if (pasted == "") { Start(); return; }
        Hold(true);
        new Thread(() => { var why = Key.Problem(pasted); BeginInvoke((Action)(() => { Hold(false); if (why == "") Start(); else { Say(why, true); key.Focus(); key.SelectAll(); } })); }) { IsBackground = true }.Start();
    }
    void Hold(bool on)                                                   // while OpenRouter is asked about the key
    {
        busy = on; go.Text = on ? "Checking…" : "Install";
        foreach (var c in new Control[] { go, close, back, key }) c.Enabled = !on;
    }
    void Pick()
    {
        using (var d = new FolderBrowserDialog { Description = "Where should Caption Fx go?", SelectedPath = Directory.Exists(home) ? home : Path.GetPathRoot(home) })
        {
            if (d.ShowDialog(this) != DialogResult.OK) return;
            var to = d.SelectedPath;
            if (!File.Exists(Path.Combine(to, "install.json")) && Path.GetFileName(to) != "Caption Fx") to = Path.Combine(to, "Caption Fx");
            home = to; Ready();
            var no = Installer.Check(home); if (no != null) Say(no, true);
        }
    }
    void Say(string t, bool bad) { text.Text = t; text.ForeColor = bad ? Bad : Dim; if (asking) Flow(); else text.Height = Px(100); }
    void Start()
    {
        title.Text = remove ? "Uninstalling…" : "Installing…"; Say("", false); Show(false, true);
        bool keepData = keep.Checked, removeOld = old.Checked; int shown = -1;
        Action<int, string> say = (p, t) => { if (p == shown) return; shown = p; BeginInvoke((Action)(() => { step.Text = t; fill.Width = bar.Width * p / 100; })); };
        new Thread(() =>
        {
            Exception bad = null;
            try { if (remove) Remover.Run(home, keepData, say); else Installer.Run(home, pasted, removeOld, say); } catch (Exception e) { bad = e; Program.Log(e); }
            BeginInvoke((Action)(() => Finish(bad)));
        }) { IsBackground = true }.Start();
    }
    void Finish(Exception bad)
    {
        Show(false, false);
        if (bad != null)
        {
            title.Text = bad is Problem && ((Problem)bad).Title != null ? ((Problem)bad).Title : remove ? "It could not be uninstalled" : "It could not be installed";
            Say(bad is Problem ? bad.Message : bad.Message + "\r\n\r\nMore in " + Path.Combine(Path.GetTempPath(), "CaptionFx-Setup.log"), true);
            go.Text = "Try again"; return;
        }
        Ended = 0;
        title.Text = remove ? "Caption Fx is uninstalled" : "Caption Fx is installed";
        Say(remove ? "Restart Premiere Pro if it is open." : (Process.GetProcessesByName("Adobe Premiere Pro").Length > 0 ? "Premiere Pro is open: save your work and restart it. Then open" : "Open Premiere Pro, then")
            + "  Window  ›  Extensions  ›  Caption Fx.\r\n\r\nThe first time, the panel downloads the speech models you don't have yet, up to 11.9 GB. It starts by itself. You can delete this installer now.", false);
        go.Text = "Close"; close.Visible = false;
    }
    protected override void OnFormClosing(FormClosingEventArgs e) { if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; base.OnFormClosing(e); }
}
