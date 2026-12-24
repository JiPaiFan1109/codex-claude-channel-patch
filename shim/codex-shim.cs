// Starts the newest codex.exe bundled with the Codex desktop app. The app keeps it in a
// folder whose name changes with every update, so no fixed path to it stays valid.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;

static class Shim
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint length);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    // The command line without the program name, exactly as it was typed.
    static string Arguments(string line)
    {
        int i = 0;
        line = line.TrimStart();
        if (line.StartsWith("\"")) i = line.IndexOf('"', 1) + 1;
        else while (i < line.Length && !char.IsWhiteSpace(line[i])) i++;
        return line.Substring(i).TrimStart();
    }

    static int Main()
    {
        string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OpenAI", "Codex", "bin");
        string exe = !Directory.Exists(root) ? null : Directory.GetDirectories(root)
            .Select(folder => Path.Combine(folder, "codex.exe")).Where(File.Exists)
            .OrderByDescending(File.GetLastWriteTimeUtc).FirstOrDefault();
        if (exe == null)
        {
            Console.Error.WriteLine("codex.exe not found under " + root + ". Open the Codex desktop app once to restore it.");
            return 127;
        }
        // Closing or killing this process also ends the real one: JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE.
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        int size = IntPtr.Size == 8 ? 144 : 112;
        IntPtr info = Marshal.AllocHGlobal(size);
        for (int i = 0; i < size; i++) Marshal.WriteByte(info, i, 0);
        Marshal.WriteInt32(info, 16, 0x2000);
        SetInformationJobObject(job, 9, info, (uint)size);
        Console.CancelKeyPress += (sender, e) => e.Cancel = true;
        var process = Process.Start(new ProcessStartInfo(exe, Arguments(Environment.CommandLine)) { UseShellExecute = false });
        AssignProcessToJobObject(job, process.Handle);
        process.WaitForExit();
        return process.ExitCode;
    }
}
