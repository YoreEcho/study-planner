using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

// Runs after consent and exits after a single transaction. No network, elevation or arbitrary command.
internal class UpdateGuard {
    const string AppFile = "__HOST__.exe";
    const string Id = "__GUID__";
    static readonly string Tx = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    static string Data, Root, Exe, Before, After;
    static string Join(string a, string b) { return Path.Combine(a,b); }
    static void Require(bool ok) { if (!ok) throw new InvalidDataException(); }
    static void Log(string s) {
        File.AppendAllText(Join(Tx,"guard.log"), DateTime.UtcNow.ToString("o")+" "+s+Environment.NewLine);
    }
    static void Plain(string path) {
        for (string item = path; !String.IsNullOrEmpty(item); item = Path.GetDirectoryName(item))
            Require((File.GetAttributes(item) & FileAttributes.ReparsePoint) == 0);
    }
    static string Key(string key,string name) {
        return Registry.GetValue("HKEY_CURRENT_USER\\Software\\"+key,name,"") as string;
    }
    // NSIS uses x.y.z, Windows VERSIONINFO may add a zero revision.
    static bool MatchesProduct(string actual, string version) {
        return actual == version || actual == version + ".0";
    }
    static bool Installed(string version) {
        string dir = Key(Id,"InstallLocation");
        string reg = "Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + Id;
        return !String.IsNullOrEmpty(dir) && String.Equals(dir.TrimEnd('\\'),Root,StringComparison.OrdinalIgnoreCase)
          && Key(reg,"DisplayVersion")==version && File.Exists(Exe)
          && MatchesProduct(FileVersionInfo.GetVersionInfo(Exe).ProductVersion, version);
    }
    static FileStream Secure(string file,string pin) {
        Plain(file);
        FileStream handle = new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.Read);
        try {
            Require(handle.Length>0 && handle.Length<=800L*1024*1024);
            using (var sha = SHA256.Create())
                Require(BitConverter.ToString(sha.ComputeHash(handle)).Replace("-","").ToLowerInvariant()==pin);
            return handle;
        } catch { handle.Dispose(); throw; }
    }
    static bool Idle() {
        foreach(var proc in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(AppFile)))
            using(proc) { if (!proc.HasExited) return false; }
        return true;
    }
    static bool Install(string file,string version) {
        Require(Idle());
        var info = new ProcessStartInfo(file,"/S /currentuser /D="+Root) {
            WorkingDirectory=Tx, UseShellExecute=false, CreateNoWindow=true
        };
        using(var task = Process.Start(info)){
            Log("install "+version+" pid "+task.Id);
            if (!task.WaitForExit(240000)) throw new TimeoutException();
            Log("installer-exit "+task.ExitCode);
            return task.ExitCode==0 && Installed(version);
        }
    }
    static int Boot(string version) {
        Require(Installed(version) && Idle());
        Plain(Exe);
        var info = new ProcessStartInfo(Exe, "\"--user-data-dir="+Data+"\"") {
            WorkingDirectory=Root, UseShellExecute=false
        };
        info.EnvironmentVariables["STUDY_UPDATE_TX"] = Path.GetFileName(Tx);
        using(var proc = Process.Start(info)) {
            Log("boot "+version+" pid "+proc.Id);
            string ack=Join(Tx,"health-"+version);
            for(int i=0;i<360;i++) {
                if(proc.WaitForExit(250)) {
                    Log("early-exit "+proc.ExitCode);
                    return proc.ExitCode==0 ? 0 : -1;
                }
                if(File.Exists(ack) && File.ReadAllText(ack)==proc.Id.ToString()) {
                    if(!proc.WaitForExit(2000)) return 1;
                    Log("post-ack-exit "+proc.ExitCode);
                    return proc.ExitCode==0 ? 0 : -1;
                }
            }
            Log("health-timeout-live");
            return 0;
        }
    }
    static int Main(string[] args) {
        try {
            Require(args.Length==1 && Regex.IsMatch(Path.GetFileName(Tx),@"^txn-[a-f0-9]{32}$"));
            Plain(Tx);
            Data = Directory.GetParent(Tx).Parent.FullName;
            Require(Directory.GetParent(Tx).Name=="updates");
            using(var parent=Process.GetProcessById(int.Parse(args[0]))) {
                // Keep the process handle alive through COMMIT and ExitCode on .NET Framework.
                Require(parent.Handle != IntPtr.Zero);
                Exe=parent.MainModule.FileName;
                Root=Path.GetDirectoryName(Exe);
                Require(Path.GetFileName(Exe)==AppFile && !Root.StartsWith(@"\\") && !Data.StartsWith(@"\\"));
                Plain(Exe);
                Before=Console.ReadLine(); After=Console.ReadLine();
                Require(Regex.IsMatch(Before,@"^\d{1,8}\.\d{1,8}\.\d{1,8}$") && Regex.IsMatch(After,@"^\d{1,8}\.\d{1,8}\.\d{1,8}$"));
                Require(new Version(After)>new Version(Before));
                if (!Installed(Before)) { Log("identity-mismatch"); return 6; }
                var prior=Join(Directory.GetParent(Tx).FullName,"study-planner-setup-"+Before+".exe");
                var target=Join(Directory.GetParent(Tx).FullName,"study-planner-setup-"+After+".exe");
                using(var old=Secure(prior,Console.ReadLine()))
                using(var next=Secure(target,Console.ReadLine())) {
                    Log("verified "+Before+" "+After);
                    Console.WriteLine("READY");
                    if(Console.ReadLine()!="COMMIT" || !parent.WaitForExit(60000) || parent.ExitCode!=0) return 3;
                    Thread.Sleep(1200);
                    Require(Installed(Before) && Idle());
                    bool success=Install(target,After);
                    if(success){
                        int state=Boot(After);
                        if(state==1){Log("healthy");return 0;}
                        if(state==0){Log("manual-review");return 4;}
                    }
                    // Never downgrade another installation, kill a live app or loop on a bad package.
                    Thread.Sleep(1500);
                    if(Installed(Before)){Log("previous-intact");return 5;}
                    Require(Installed(After) && Idle());
                    Log("rollback-start");
                    Require(Install(prior,Before));
                    Log("rollback-installed");
                    Require(Boot(Before)==1);
                    Log("rollback-healthy");
                    return 0;
                }
            }
        } catch(Exception e) {
            try { Log("stopped "+e.GetType().Name+" "+e.HResult); } catch {}
            return 2;
        }
    }
}
