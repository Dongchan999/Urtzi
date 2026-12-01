using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace Urtzi {
    // AI on this PC through Ollama (https://ollama.com), the fourth provider beside OpenAI,
    // Anthropic and Gemini. No key; nothing leaves the PC while the address is this PC
    // (localhost). Ollama's own API (/api/chat) is used rather than its OpenAI-compatible one,
    // because only the own API takes the context length (num_ctx): without it a long request is
    // cut silently at Ollama's default.
    //
    // The person's rules stay: blocked documents are never sent. Sensitive ones are sent without
    // asking only while the address is this PC; an address on another computer asks like any
    // company's API.
    sealed partial class Reader {
        internal const string LocalProvider="Ollama";
        internal const string DefaultLocalUrl="http://localhost:11434";
        // Context for every request, and what is sent in it: about two characters of Korean per
        // three tokens leaves room for the answer.
        internal const int LocalContext=16384, LocalChars=20000, LocalSummaryBudget=8000;
        // A small model on a small PC (an N100 without a GPU) can take minutes for one answer.
        static readonly HttpClient LocalClient=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false}) {Timeout=TimeSpan.FromMinutes(30)};
        internal static Func<string,string> LocalOverride;   // self-test: (request JSON) -> response JSON

        internal static bool IsLocal(string provider) { return provider==LocalProvider; }
        internal static string LocalUrl(UrtziSettingsData s) { return String.IsNullOrWhiteSpace(s.localUrl) ? DefaultLocalUrl : s.localUrl.Trim().TrimEnd('/'); }
        // http or https, a host, nothing else (no user name, query or fragment).
        internal static string CheckLocalUrl(string text) {
            Uri uri;
            if(String.IsNullOrWhiteSpace(text) || !Uri.TryCreate(text.Trim(),UriKind.Absolute,out uri)) return null;
            if((uri.Scheme!="http" && uri.Scheme!="https") || uri.UserInfo.Length>0 || uri.Query.Length>0 || uri.Fragment.Length>0 || uri.Host.Length==0) return null;
            return uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
        }
        internal static bool OnThisPc(string url) { Uri uri; return Uri.TryCreate(url,UriKind.Absolute,out uri) && uri.IsLoopback; }
        // Sent without the sensitive-document question: the local provider at an address on this PC.
        internal static bool StaysOnPc(string provider) { return IsLocal(provider) && OnThisPc(LocalUrl(LoadSettings())); }

        static string LocalError(string body) {
            try {
                var data=new JavaScriptSerializer().DeserializeObject(body) as Dictionary<string,object>;
                if(data!=null && data.ContainsKey("error")) { string m=Convert.ToString(data["error"],CultureInfo.InvariantCulture); return m.Length>200 ? m.Substring(0,200)+"…" : m; }
            } catch(Exception) {}
            return "";
        }
        static async Task<string> LocalSend(HttpClient client,string url,string path,string body,CancellationToken cancel) {
            if(LocalOverride!=null) return LocalOverride(body ?? path);
            try {
                using(var req=new HttpRequestMessage(body==null ? HttpMethod.Get : HttpMethod.Post,url+path)) {
                    if(body!=null) req.Content=new StringContent(body,Encoding.UTF8,"application/json");
                    using(var response=await client.SendAsync(req,cancel)) {
                        string text=await response.Content.ReadAsStringAsync();
                        int status=(int)response.StatusCode;
                        if(status<200 || status>=300) {
                            string said=LocalError(text);
                            if(status==404 && said.IndexOf("model",StringComparison.OrdinalIgnoreCase)>=0)
                                throw new IOException("Ollama에 그 모델이 없습니다 · "+said+" · 명령 프롬프트에서 ollama pull <모델>로 받거나, 모델 칸에 설치된 이름을 쓰세요.");
                            throw new IOException("Ollama HTTP "+status+(said.Length>0 ? " · "+said : ""));
                        }
                        return text;
                    }
                }
            } catch(HttpRequestException e) {
                throw new IOException("Ollama에 연결하지 못했습니다 ("+url+"). Ollama가 켜져 있는지 확인하세요. "+(e.InnerException!=null ? e.InnerException.Message : e.Message));
            }
        }
        // The models installed in Ollama (GET /api/tags), by name.
        internal static async Task<string[]> LocalModels(string url,CancellationToken cancel) {
            string text=await LocalSend(LocalClient,url,"/api/tags",null,cancel);
            var data=new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string,object>;
            var models=data!=null && data.ContainsKey("models") ? data["models"] as object[] : null;
            return (models ?? new object[0]).OfType<Dictionary<string,object>>().Select(m=>m.ContainsKey("name") ? Convert.ToString(m["name"],CultureInfo.InvariantCulture) : "")
                .Where(n=>n.Length>0).OrderBy(n=>n,StringComparer.OrdinalIgnoreCase).ToArray();
        }
        // AI 대화 with Ollama chosen: the installed models on the model box (tooltip, right-click to
        // pick); the first one when the box is empty.
        int localModelRequest;
        internal async void FillLocalModels() {
            if(chatModel==null) return;
            int request=++localModelRequest;
            chatModel.ContextMenu=null;
            string url=LocalUrl(LoadSettings());
            try {
                string[] models;
                using(var wait=new CancellationTokenSource(TimeSpan.FromSeconds(5))) models=await LocalModels(url,wait.Token);
                if(request!=localModelRequest || !IsLocal((string)chatProvider.SelectedItem)) return;
                var menu=new System.Windows.Controls.ContextMenu();
                foreach(var m in models) {
                    var item=new System.Windows.Controls.MenuItem {Header=m};
                    string chosen=m;
                    item.Click+=delegate { chatModel.Text=chosen; };
                    menu.Items.Add(item);
                }
                chatModel.ContextMenu=models.Length>0 ? menu : null;
                chatModel.ToolTip=models.Length>0 ? "설치된 모델 (오른쪽 클릭으로 고르기): "+String.Join(", ",models) : "Ollama에 받은 모델이 없습니다";
                if(models.Length==0) Note("Ollama에 받은 모델이 없습니다. 명령 프롬프트에서 예를 들어 ollama pull qwen3:4b 로 받으세요.");
                else if(chatModel.Text.Trim().Length==0) chatModel.Text=models[0];
                else if(!models.Contains(chatModel.Text.Trim(),StringComparer.OrdinalIgnoreCase)) Note("모델 칸의 "+chatModel.Text.Trim()+"은(는) Ollama에 없습니다. 모델 칸을 오른쪽 클릭해 설치된 모델을 고르세요.");
            } catch(Exception e) {
                if(request!=localModelRequest || !IsLocal((string)chatProvider.SelectedItem)) return;
                chatModel.ToolTip="모델 이름 (Ollama에 연결하지 못함)";
                Note(e is OperationCanceledException ? "Ollama가 응답하지 않습니다 ("+url+"). Ollama가 켜져 있는지 확인하세요." : e.Message);
            }
        }
        // 설정 → 연결 확인: the answer goes on the settings page itself, under the Ollama line (the
        // status bar at the bottom of the window was easy to miss), and in the status bar.
        internal string LocalCheck;
        internal bool LocalCheckOk;
        internal async void CheckLocal() {
            string url=LocalUrl(LoadSettings());
            Action<string,bool> say=(text,ok)=>{ LocalCheck=text; LocalCheckOk=ok; status.Text=text; if(onSettings) ShowSettings(); status.Text=text; };
            say("확인 중… ("+url+")",true);
            try {
                string[] models;
                using(var wait=new CancellationTokenSource(TimeSpan.FromSeconds(5))) models=await LocalModels(url,wait.Token);
                say("연결됨 · "+url+(OnThisPc(url) ? " (이 PC)" : " (다른 컴퓨터)")+" · 받은 모델 "+models.Length+"개"+
                    (models.Length>0 ? ": "+String.Join(", ",models.Take(8))+(models.Length>8 ? " …" : "")+". AI 대화창에서 공급자를 Ollama로 고르세요." :
                        ". 아직 모델이 없습니다. 명령 프롬프트에서 예를 들어 ollama pull qwen3:4b 로 받은 뒤 다시 확인하세요."),models.Length>0);
            } catch(OperationCanceledException) { say("응답 없음 · "+url+" · Ollama가 켜져 있는지(작업 표시줄 아이콘), 주소가 맞는지 확인하세요.",false); }
              catch(Exception e) { say(e.Message,false); }
        }
        static readonly Regex Thinking=new Regex(@"<think>[\s\S]*?</think>\s*",RegexOptions.IgnoreCase);

        // A conversation with tools, like RunChat. Turns beyond what fits are left out from the oldest;
        // a last turn too long by itself is cut at the end, with a note to the model.
        // Models without tool support answer from the turns alone (Ollama says so; asked again without tools).
        internal static async Task<string> RunOllama(HttpClient client,string url,string model,List<ChatTurn> turns,string system,
                Func<string,Dictionary<string,object>,Task<string>> tool,Action<string> progress,CancellationToken cancel,bool jsonAnswer) {
            var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
            if(String.IsNullOrWhiteSpace(model)) throw new ArgumentException("모델 이름을 정하세요 (예: qwen3:4b). 설치된 모델은 AI 대화창의 모델 칸 풍선 도움말에 나옵니다.");
            var recent=RecentTurns(turns).Select(t=>new KeyValuePair<string,string>(t.role,WithAttachments(t))).ToList();
            if(recent.Count==0) throw new ArgumentException("보낼 메시지가 없습니다.");
            int room=LocalChars-(system ?? "").Length;
            while(recent.Count>1 && recent.Sum(t=>t.Value.Length)>room) recent.RemoveAt(0);
            while(recent.Count>1 && recent[0].Key!="user") recent.RemoveAt(0);
            if(recent[recent.Count-1].Value.Length>room) {
                var last=recent[recent.Count-1];
                recent[recent.Count-1]=new KeyValuePair<string,string>(last.Key,last.Value.Substring(0,Math.Max(0,room-80))+"\n\n(이 PC 모델의 길이 한도로 여기서 잘랐습니다. 잘린 뒤쪽은 보지 못했습니다.)");
            }
            var messages=new List<object>{new Dictionary<string,object>{{"role","system"},{"content",system ?? ""}}};
            messages.AddRange(recent.Select(t=>(object)new Dictionary<string,object>{{"role",t.Key},{"content",t.Value}}));
            object[] tools=tool==null ? null : ChatToolSpecs.Select(s=>(object)new Dictionary<string,object>{{"type","function"},
                {"function",new Dictionary<string,object>{{"name",s.name},{"description",s.description},{"parameters",s.parameters}}}}).ToArray();
            bool useTools=tools!=null;
            string answer="";
            for(int round=0;;round++) {
                var payload=new Dictionary<string,object>{{"model",model},{"messages",messages.ToArray()},{"stream",false},
                    {"options",new Dictionary<string,object>{{"num_ctx",LocalContext}}}};
                if(jsonAnswer) payload["format"]="json";
                if(useTools && round<MaxToolRounds) payload["tools"]=tools;
                string text;
                try { text=await LocalSend(client,url,"/api/chat",json.Serialize(payload),cancel); }
                catch(IOException e) {
                    // "… does not support tools": the same request without them
                    if(useTools && e.Message.IndexOf("tools",StringComparison.OrdinalIgnoreCase)>=0 && e.Message.IndexOf("support",StringComparison.OrdinalIgnoreCase)>=0) { useTools=false; round--; continue; }
                    throw;
                }
                var data=json.DeserializeObject(text) as Dictionary<string,object>;
                var message=data!=null && data.ContainsKey("message") ? data["message"] as Dictionary<string,object> : null;
                if(message==null) throw new IOException("Ollama 응답에 본문이 없습니다.");
                answer=Thinking.Replace(message.ContainsKey("content") ? Convert.ToString(message["content"],CultureInfo.InvariantCulture) ?? "" : "","").Trim();
                var calls=(message.ContainsKey("tool_calls") ? message["tool_calls"] as object[] : null) ?? new object[0];
                if(calls.Length==0 || !useTools) break;
                if(round>=MaxToolRounds) { answer+=(answer.Length>0 ? "\n" : "")+"(도구 사용 횟수 한도에 닿아 여기서 멈췄습니다.)"; break; }
                messages.Add(message);
                foreach(var call in calls.OfType<Dictionary<string,object>>()) {
                    var fn=call.ContainsKey("function") ? call["function"] as Dictionary<string,object> : null;
                    string name=fn!=null && fn.ContainsKey("name") ? fn["name"] as string : null;
                    object raw=fn!=null && fn.ContainsKey("arguments") ? fn["arguments"] : null;
                    var args=raw as Dictionary<string,object>;
                    if(args==null && raw is string) { try { args=json.DeserializeObject((string)raw) as Dictionary<string,object>; } catch(Exception) {} }
                    if(progress!=null) progress(name);
                    string result;
                    try { result=await tool(name,args ?? new Dictionary<string,object>()); } catch(Exception e) { result=ToolJson(new Dictionary<string,object>{{"error",e.Message}}); }
                    if(result.Length>LocalChars/2) result=result.Substring(0,LocalChars/2)+" …(이 PC 모델의 길이 한도로 잘랐습니다)";
                    messages.Add(new Dictionary<string,object>{{"role","tool"},{"tool_name",name ?? ""},{"content",result}});
                }
            }
            if(answer.Length==0) throw new IOException("응답에 표시할 본문이 없습니다.");
            return answer;
        }
    }
}
