using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;

namespace Urtzi {
    // Settings → 크롬 연결: register Urtzi as the native messaging host of the "Urtzi 보내기"
    // extension for Chrome and Edge (current user only), or remove it.
    sealed partial class Reader {
        // Self-test hook: where the host manifest goes (the registry place is ChromeHost.RegistryBase).
        internal static string ChromeManifestOverride;
        static string ChromeManifest {get{return ChromeManifestOverride ?? ChromeHost.ManifestPath;}}
        static string ExePath {get{return System.Reflection.Assembly.GetExecutingAssembly().Location;}}
        // Ctrl+Shift+E: the open document in Explorer, selected.
        internal void RevealOpenFile() {
            if(currentPath==null || !File.Exists(currentPath)) { status.Text="파일로 열린 문서가 없습니다."; return; }
            if(Confirm==null) Process.Start(new ProcessStartInfo("explorer.exe","/select,\""+currentPath+"\"") {UseShellExecute=false});
            status.Text="탐색기에서 보기: "+currentPath;
        }
        // Is this folder inside the document folder (so Claude Desktop and folder search see it)?
        static bool InDocuments(string folder) {
            string docs=LoadSettings().documents;
            if(String.IsNullOrEmpty(docs)) return false;
            string a=Path.GetFullPath(folder).TrimEnd('\\')+"\\", b=Path.GetFullPath(docs).TrimEnd('\\')+"\\";
            return a.StartsWith(b,StringComparison.OrdinalIgnoreCase);
        }
        Dictionary<string,object> ChromeInfo() {
            var on=ChromeHost.RegisteredFor(ExePath);
            return new Dictionary<string,object>{{"browsers",on.ToArray()},{"id",ChromeHost.ExtensionId},{"folder",Path.Combine(AppFolder,"chrome")},
                {"saveTo",ChromeHost.SaveFolder},{"inDocuments",InDocuments(ChromeHost.SaveFolder)}};
        }
        string ChromeAction(string action) {
            if(action=="chrome-saved") {
                string saved=ChromeHost.SaveFolder;
                Directory.CreateDirectory(saved);
                if(Confirm==null) Process.Start(new ProcessStartInfo("explorer.exe","\""+saved+"\"") {UseShellExecute=false});
                return "보낸 페이지 폴더: "+saved;
            }
            if(action=="chrome-folder") {
                string folder=Path.Combine(AppFolder,"chrome");
                if(!Directory.Exists(folder)) return "확장 폴더가 없습니다: "+folder;
                if(Confirm==null) Process.Start(new ProcessStartInfo("explorer.exe","\""+folder+"\"") {UseShellExecute=false});
                return "확장 폴더를 열었습니다. chrome://extensions → 개발자 모드 → ‘압축해제된 확장 프로그램을 로드합니다’로 이 폴더를 고르세요.";
            }
            if(action=="chrome-off") {
                try { ChromeHost.Unregister(ChromeManifest); } catch(Exception e) { return "끄지 못했습니다: "+e.Message; }
                return "크롬 연결을 껐습니다. 확장은 크롬에서 직접 지우세요.";
            }
            if(!Ask("크롬과 엣지가 ‘Urtzi 보내기’ 확장을 통해 Urtzi를 실행할 수 있게 등록할까요?\n\n현재 사용자 레지스트리에 연결 정보 하나를 씁니다. 열린 포트는 없고, Urtzi는 그 확장에만 답합니다. 확장 버튼을 누른 탭만 문서 폴더에 저장됩니다.")) return null;
            try { ChromeHost.Register(ExePath,ChromeManifest); } catch(Exception e) { return "등록하지 못했습니다: "+e.Message; }
            return "등록했습니다. 보낸 페이지는 "+ChromeHost.SaveFolder+"에 저장됩니다. 이제 크롬에 확장을 로드하세요(‘확장 폴더 열기’).";
        }
    }
}
