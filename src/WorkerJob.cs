using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

namespace Urtzi {
    static class WorkerJob {
        [StructLayout(LayoutKind.Sequential)] struct BasicLimits {
            public long processTime,jobTime;public uint flags;
            public UIntPtr minWorkingSet,maxWorkingSet;public uint active;
            public UIntPtr affinity;public uint priority,scheduling;
        }
        [StructLayout(LayoutKind.Sequential)] struct Limits {
            public BasicLimits basic;public ulong readOps,writeOps,otherOps,readBytes,writeBytes,otherBytes;
            public UIntPtr processMemory,jobMemory,peakProcess,peakJob;
        }
        [DllImport("kernel32.dll",SetLastError=true)] static extern SafeFileHandle CreateJobObject(IntPtr attributes,string name);
        [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(SafeFileHandle job,int kind,ref Limits limits,int size);
        [DllImport("kernel32.dll",SetLastError=true)] static extern bool AssignProcessToJobObject(SafeFileHandle job,IntPtr process);
        public static SafeFileHandle Attach(Process process) {
            var job=CreateJobObject(IntPtr.Zero,null);
            try {
                var limits=new Limits {basic=new BasicLimits {flags=0x2000|0x100|0x8,active=1},
                    processMemory=new UIntPtr(512u*1024u*1024u)};
                if(job.IsInvalid || !SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(typeof(Limits))) ||
                    !AssignProcessToJobObject(job,process.Handle)) throw new Win32Exception(Marshal.GetLastWin32Error());
                return job;
            } catch {job.Dispose();throw;}
        }
    }
}
