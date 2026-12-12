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
    // AI on this PC, beside OpenAI, Anthropic and Gemini. No key for either.
    //
    // - Ollama (https://ollama.com): its own API (/api/chat) rather than its OpenAI-compatible
    //   one, because only the own API takes the context length (num_ctx): without it a long
    //   request is cut silently at Ollama's default. Its address may be another computer.
    // - 로컬 서버: an OpenAI-compatible server such as LM Studio or llama.cpp's llama-server
    //   (/v1/chat/completions, /v1/models). Its address must be this PC (localhost, 127.0.0.1,
    //   ::1): another address is refused when it is set and again before anything is sent. The
    //   server loads the model with its own context length; ours only sizes what we send.
    //
    // The person's rules stay: blocked documents are never sent. Sensitive ones are sent without
    // asking only while the address is this PC; an Ollama address on another computer asks like
    // any company's API.
    sealed partial class Reader {
        internal const string LocalProvider="Ollama", ServerProvider="로컬 서버";
        internal const string DefaultLocalUrl="http://localhost:11434", DefaultServerUrl="http://localhost:1234";
        // Context for every request, and what is sent in it: about three characters of Korean per
        // two tokens, so 20000 characters in 16384 tokens leaves room for the answer. Both can be
        // changed in 설정 (UrtziSettingsData.localContext/localChars, serverContext/serverChars);
        // characters left empty follow the context. The summary sends 40% of the characters.
        internal const int LocalContext=16384, LocalChars=20000, LocalSummaryBudget=8000;
        internal const int MinContext=2048, MaxContext=262144, MinChars=2000, MaxChars=1000000;
        // A small model on a small PC (an N100 without a GPU) can take minutes for one answer.
        static readonly HttpClient LocalClient=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false}) {Timeout=TimeSpan.FromMinutes(30)};
        internal static Func<string,string,string> LocalOverride;   // self-test: (path, request JSON or null for GET) -> response JSON

        internal static bool IsOllama(string provider) { return provider==LocalProvider; }
        internal static bool IsServer(string provider) { return provider==ServerProvider; }
        // No key, a model on this PC (or the person's Ollama on another computer).
        internal static bool IsLocal(string provider) { return IsOllama(provider) || IsServer(provider); }
        internal static string LocalUrl(UrtziSettingsData s) { return String.IsNullOrWhiteSpace(s.localUrl) ? DefaultLocalUrl : s.localUrl.Trim().TrimEnd('/'); }
        internal static string ServerUrl(UrtziSettingsData s) { return String.IsNullOrWhiteSpace(s.serverUrl) ? DefaultServerUrl : s.serverUrl.Trim().TrimEnd('/'); }
        internal static string UrlFor(string provider,UrtziSettingsData s) { return IsServer(provider) ? ServerUrl(s) : LocalUrl(s); }
        // http or https, a host, nothing else (no user name, query or fragment).
        internal static string CheckLocalUrl(string text) {
            Uri uri;
            if(String.IsNullOrWhiteSpace(text) || !Uri.TryCreate(text.Trim(),UriKind.Absolute,out uri)) return null;
            if((uri.Scheme!="http" && uri.Scheme!="https") || uri.UserInfo.Length>0 || uri.Query.Length>0 || uri.Fragment.Length>0 || uri.Host.Length==0) return null;
            return uri.GetLeftPart(UriPartial.Path).TrimEnd('/');
        }
        // The OpenAI-compatible server: as above, and on this PC only. A /v1 at the end is dropped
        // (LM Studio shows its address with it); the requests add it.
        internal static string CheckServerUrl(string text) {
            string ok=CheckLocalUrl(text);
            if(ok==null || !OnThisPc(ok)) return null;
            if(ok.EndsWith("/v1",StringComparison.OrdinalIgnoreCase)) ok=ok.Substring(0,ok.Length-3).TrimEnd('/');
            return ok;
        }
        internal static bool OnThisPc(string url) { Uri uri; return Uri.TryCreate(url,UriKind.Absolute,out uri) && uri.IsLoopback; }
        // Sent without the sensitive-document question: a provider on this PC at an address on this PC.
        internal static bool StaysOnPc(string provider) { return IsLocal(provider) && OnThisPc(UrlFor(provider,LoadSettings())); }

        // The limits for a provider on this PC: the person's numbers when they are in range, else the defaults.
        internal static int ContextFor(string provider,UrtziSettingsData s) {
            int v=IsServer(provider) ? s.serverContext : s.localContext;
            return v>=MinContext && v<=MaxContext ? v : LocalContext;
        }
        internal static bool CharsAuto(string provider,UrtziSettingsData s) {
            int v=IsServer(provider) ? s.serverChars : s.localChars;
            return !(v>=MinChars && v<=MaxChars);
        }
        internal static int CharsFromContext(int context) { return Math.Max(MinChars,(int)Math.Round(context*1.22/1000.0)*1000); }
        internal static int CharsFor(string provider,UrtziSettingsData s) {
            return CharsAuto(provider,s) ? CharsFromContext(ContextFor(provider,s)) : (IsServer(provider) ? s.serverChars : s.localChars);
        }
        internal static int SummaryBudgetFor(string provider,UrtziSettingsData s) { return Math.Max(1000,CharsFor(provider,s)*2/5); }
        // A number the person typed (spaces and thousands separators allowed); -1 when it is not one.
        internal static int ParseLimit(string text) {
            int v; string t=(text ?? "").Replace(",","").Replace(" ","").Replace("_","").Trim();
            return Int32.TryParse(t,NumberStyles.None,CultureInfo.InvariantCulture,out v) ? v : -1;
        }

        // For the settings page: the numbers in use, and whether the characters follow the context.
        internal static Dictionary<string,object> LimitsInfo(string provider,UrtziSettingsData s) {
            return new Dictionary<string,object>{{"context",ContextFor(provider,s)},{"chars",CharsFor(provider,s)},{"auto",CharsAuto(provider,s)},
                {"summary",SummaryBudgetFor(provider,s)}};
        }
        // 설정 → 길이 바꾸기: two questions, the context then the characters (empty: follow the context).
        // Returns what to show in the status bar, or null when nothing changed.
        internal string AskLimits(string provider,UrtziSettingsData s) {
            bool server=IsServer(provider);
            string text=AskText(provider+" 문맥 길이",server ?
                "서버가 모델을 불러올 때 정한 문맥 길이(토큰)를 적으세요. LM Studio는 모델을 불러올 때의 Context Length, llama-server는 -c 값입니다. Urtzi는 이 값으로 보낼 글의 양만 정하고, 서버의 설정은 바꾸지 않습니다. ("+MinContext+"–"+MaxContext+", 기본 "+LocalContext+")" :
                "요청마다 Ollama에 보내는 문맥 길이(토큰, num_ctx)입니다. 크게 하면 긴 글을 한 번에 읽지만 메모리를 더 쓰고 느려집니다. ("+MinContext+"–"+MaxContext+", 기본 "+LocalContext+")",
                ContextFor(provider,s).ToString(CultureInfo.InvariantCulture));
            if(text==null) return null;
            int context=text.Trim().Length==0 ? LocalContext : ParseLimit(text);
            if(context<MinContext || context>MaxContext) { status.Text="문맥 길이는 "+MinContext+"에서 "+MaxContext+" 사이의 수로 적으세요."; return null; }
            string chars=AskText(provider+" 보내는 글자 수","한 번에 보내는 글의 최대 글자 수입니다. 비우면 문맥 길이에 맞춰 "+CharsFromContext(context)+"자로 정합니다(한국어는 대략 2토큰에 3글자). AI 요약은 이 값의 40%를 보냅니다. ("+MinChars+"–"+MaxChars+")",
                CharsAuto(provider,s) ? "" : CharsFor(provider,s).ToString(CultureInfo.InvariantCulture));
            if(chars==null) return null;
            int count=chars.Trim().Length==0 ? 0 : ParseLimit(chars);
            if(count!=0 && (count<MinChars || count>MaxChars)) { status.Text="보내는 글자 수는 비우거나 "+MinChars+"에서 "+MaxChars+" 사이의 수로 적으세요."; return null; }
            int storedContext=context==LocalContext ? 0 : context;
            if(server) { s.serverContext=storedContext; s.serverChars=count; } else { s.localContext=storedContext; s.localChars=count; }
            SaveSettings(s);
            int used=CharsFor(provider,s);
            return provider+" · 문맥 "+context+"토큰 · 보내는 글 "+used+"자"+(count==0 ? " (문맥에 맞춤)" : "")+
                (used>context*3/2 ? " · 글이 문맥보다 길어 모델이 앞쪽을 놓칠 수 있습니다" : "")+".";
        }

        static string Who(bool server) { return server ? ServerProvider : LocalProvider; }
        static string StartHint(bool server) {
            return server ? "LM Studio에서 서버를 켰는지(Developer 탭), llama-server가 실행 중인지, 주소의 포트가 맞는지 확인하세요." : "Ollama가 켜져 있는지 확인하세요.";
        }
        static string LocalError(string body) {
            try {
                var data=new JavaScriptSerializer().DeserializeObject(body) as Dictionary<string,object>;
                if(data!=null && data.ContainsKey("error")) {
                    // Ollama: "error": "…"; OpenAI-compatible servers: "error": {"message": "…"}
                    var inner=data["error"] as Dictionary<string,object>;
                    object said=inner!=null ? (inner.ContainsKey("message") ? inner["message"] : "") : data["error"];
                    string m=Convert.ToString(said,CultureInfo.InvariantCulture) ?? "";
                    return m.Length>200 ? m.Substring(0,200)+"…" : m;
                }
            } catch(Exception) {}
            return "";
        }
        static async Task<string> LocalSend(HttpClient client,bool server,string url,string path,string body,CancellationToken cancel) {
            // The server is this PC's only: an address changed by hand in settings.json is not used.
            if(server && !OnThisPc(url)) throw new IOException("로컬 서버 주소가 이 PC가 아닙니다 ("+url+"). 로컬 서버는 이 PC(localhost)에만 연결합니다. 설정에서 주소를 고치세요.");
            if(LocalOverride!=null) return LocalOverride(path,body);
            string who=Who(server);
            try {
                using(var req=new HttpRequestMessage(body==null ? HttpMethod.Get : HttpMethod.Post,url+path)) {
                    if(body!=null) req.Content=new StringContent(body,Encoding.UTF8,"application/json");
                    using(var response=await client.SendAsync(req,cancel)) {
                        string text=await response.Content.ReadAsStringAsync();
                        int status=(int)response.StatusCode;
                        if(status<200 || status>=300) {
                            string said=LocalError(text);
                            if(!server && status==404 && said.IndexOf("model",StringComparison.OrdinalIgnoreCase)>=0)
                                throw new IOException("Ollama에 그 모델이 없습니다 · "+said+" · 명령 프롬프트에서 ollama pull <모델>로 받거나, 모델 칸에 설치된 이름을 쓰세요.");
                            throw new IOException(who+" HTTP "+status+(said.Length>0 ? " · "+said : ""));
                        }
                        return text;
                    }
                }
            } catch(HttpRequestException e) {
                throw new IOException(who+"에 연결하지 못했습니다 ("+url+"). "+StartHint(server)+" "+(e.InnerException!=null ? e.InnerException.Message : e.Message));
            }
        }
        // The models: Ollama's installed ones (GET /api/tags), or the server's (GET /v1/models,
        // without embedding models, which cannot answer).
        internal static async Task<string[]> LocalModels(string provider,string url,CancellationToken cancel) {
            bool server=IsServer(provider);
            string text=await LocalSend(LocalClient,server,url,server ? "/v1/models" : "/api/tags",null,cancel);
            var data=new JavaScriptSerializer().DeserializeObject(text) as Dictionary<string,object>;
            string list=server ? "data" : "models", field=server ? "id" : "name";
            var models=data!=null && data.ContainsKey(list) ? data[list] as object[] : null;
            return (models ?? new object[0]).OfType<Dictionary<string,object>>().Select(m=>m.ContainsKey(field) ? Convert.ToString(m[field],CultureInfo.InvariantCulture) ?? "" : "")
                .Where(n=>n.Length>0 && !(server && n.IndexOf("embedding",StringComparison.OrdinalIgnoreCase)>=0))
                .Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(n=>n,StringComparer.OrdinalIgnoreCase).ToArray();
        }
        static string NoModels(string provider) {
            return IsServer(provider) ? "로컬 서버에 모델이 없습니다. LM Studio에서 모델을 받아 불러오거나, llama-server를 모델과 함께 실행하세요."
                : "Ollama에 받은 모델이 없습니다. 명령 프롬프트에서 예를 들어 ollama pull qwen3:4b 로 받으세요.";
        }
        // AI 대화 with Ollama or the server chosen: the models on the model box (tooltip, right-click
        // to pick); the first one when the box is empty.
        int localModelRequest;
        internal async void FillLocalModels() {
            if(chatModel==null) return;
            int request=++localModelRequest;
            chatModel.ContextMenu=null;
            string provider=(string)chatProvider.SelectedItem;
            if(!IsLocal(provider)) return;
            string url=UrlFor(provider,LoadSettings());
            try {
                string[] models;
                using(var wait=new CancellationTokenSource(TimeSpan.FromSeconds(5))) models=await LocalModels(provider,url,wait.Token);
                if(request!=localModelRequest || (string)chatProvider.SelectedItem!=provider) return;
                var menu=new System.Windows.Controls.ContextMenu();
                foreach(var m in models) {
                    var item=new System.Windows.Controls.MenuItem {Header=m};
                    string chosen=m;
                    item.Click+=delegate { chatModel.Text=chosen; };
                    menu.Items.Add(item);
                }
                chatModel.ContextMenu=models.Length>0 ? menu : null;
                chatModel.ToolTip=models.Length>0 ? "설치된 모델 (오른쪽 클릭으로 고르기): "+String.Join(", ",models) : provider+"에 모델이 없습니다";
                if(models.Length==0) Note(NoModels(provider));
                else if(chatModel.Text.Trim().Length==0) chatModel.Text=models[0];
                else if(!models.Contains(chatModel.Text.Trim(),StringComparer.OrdinalIgnoreCase)) Note("모델 칸의 "+chatModel.Text.Trim()+"은(는) "+provider+"에 없습니다. 모델 칸을 오른쪽 클릭해 있는 모델을 고르세요.");
            } catch(Exception e) {
                if(request!=localModelRequest || (string)chatProvider.SelectedItem!=provider) return;
                chatModel.ToolTip="모델 이름 ("+provider+"에 연결하지 못함)";
                Note(e is OperationCanceledException ? provider+"가 응답하지 않습니다 ("+url+"). "+StartHint(IsServer(provider)) : e.Message);
            }
        }
        // 설정 → 연결 확인: the answer goes on the settings page itself, under the provider's line
        // (the status bar at the bottom of the window was easy to miss), and in the status bar.
        internal string LocalCheck, ServerCheck;
        internal bool LocalCheckOk, ServerCheckOk;
        internal async void CheckLocal(string provider=LocalProvider) {
            bool server=IsServer(provider);
            string url=UrlFor(provider,LoadSettings());
            Action<string,bool> say=(text,ok)=>{
                if(server) { ServerCheck=text; ServerCheckOk=ok; } else { LocalCheck=text; LocalCheckOk=ok; }
                status.Text=text; if(onSettings) ShowSettings(); status.Text=text;
            };
            say("확인 중… ("+url+")",true);
            try {
                string[] models;
                using(var wait=new CancellationTokenSource(TimeSpan.FromSeconds(5))) models=await LocalModels(provider,url,wait.Token);
                say("연결됨 · "+url+(OnThisPc(url) ? " (이 PC)" : " (다른 컴퓨터)")+" · "+(server ? "모델 " : "받은 모델 ")+models.Length+"개"+
                    (models.Length>0 ? ": "+String.Join(", ",models.Take(8))+(models.Length>8 ? " …" : "")+". AI 대화창에서 공급자를 "+provider+"로 고르세요." :
                        ". "+NoModels(provider)+" 그 뒤 다시 확인하세요."),models.Length>0);
            } catch(OperationCanceledException) { say("응답 없음 · "+url+" · "+(server ? StartHint(true) : "Ollama가 켜져 있는지(작업 표시줄 아이콘), 주소가 맞는지 확인하세요."),false); }
              catch(Exception e) { say(e.Message,false); }
        }
        static readonly Regex Thinking=new Regex(@"<think>[\s\S]*?</think>\s*",RegexOptions.IgnoreCase);

        // A request to a provider on this PC with the person's address and limits.
        internal static Task<string> RunLocal(HttpClient client,string provider,string model,List<ChatTurn> turns,string system,
                Func<string,Dictionary<string,object>,Task<string>> tool,Action<string> progress,CancellationToken cancel,bool jsonAnswer) {
            var s=LoadSettings();
            return RunOllama(client,UrlFor(provider,s),model,turns,system,tool,progress,cancel,jsonAnswer,IsServer(provider),ContextFor(provider,s),CharsFor(provider,s));
        }
        static bool Mentions(Exception e,string a,string b) {
            return e.Message.IndexOf(a,StringComparison.OrdinalIgnoreCase)>=0 && (b==null || e.Message.IndexOf(b,StringComparison.OrdinalIgnoreCase)>=0);
        }

        // A conversation with tools, like RunChat. Turns beyond what fits are left out from the oldest;
        // a last turn too long by itself is cut at the end, with a note to the model.
        // Models without tool support answer from the turns alone (the server says so; asked again without tools).
        // server: the OpenAI-compatible /v1/chat/completions; otherwise Ollama's /api/chat with num_ctx.
        internal static async Task<string> RunOllama(HttpClient client,string url,string model,List<ChatTurn> turns,string system,
                Func<string,Dictionary<string,object>,Task<string>> tool,Action<string> progress,CancellationToken cancel,bool jsonAnswer,
                bool server=false,int context=LocalContext,int chars=LocalChars) {
            var json=new JavaScriptSerializer {MaxJsonLength=int.MaxValue};
            string who=Who(server);
            if(String.IsNullOrWhiteSpace(model)) throw new ArgumentException(server ? "모델 이름을 정하세요. 서버에 있는 모델은 AI 대화창의 모델 칸 풍선 도움말에 나옵니다." :
                "모델 이름을 정하세요 (예: qwen3:4b). 설치된 모델은 AI 대화창의 모델 칸 풍선 도움말에 나옵니다.");
            var recent=RecentTurns(turns).Select(t=>new KeyValuePair<string,string>(t.role,WithAttachments(t))).ToList();
            if(recent.Count==0) throw new ArgumentException("보낼 메시지가 없습니다.");
            int room=chars-(system ?? "").Length;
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
            bool useTools=tools!=null, useFormat=jsonAnswer;
            string answer="";
            for(int round=0;;round++) {
                var payload=new Dictionary<string,object>{{"model",model},{"messages",messages.ToArray()},{"stream",false}};
                if(!server) payload["options"]=new Dictionary<string,object>{{"num_ctx",context}};
                if(useFormat) { if(server) payload["response_format"]=new Dictionary<string,object>{{"type","json_object"}}; else payload["format"]="json"; }
                if(useTools && round<MaxToolRounds) payload["tools"]=tools;
                string text;
                try { text=await LocalSend(client,server,url,server ? "/v1/chat/completions" : "/api/chat",json.Serialize(payload),cancel); }
                catch(IOException e) {
                    // "… does not support tools" (Ollama), "tools param requires --jinja flag" (llama.cpp): the same request without them
                    if(useTools && (server ? Mentions(e,"tool",null) : Mentions(e,"tools","support"))) { useTools=false; round--; continue; }
                    // a server without a JSON mode: the summary's own words ask for JSON anyway
                    if(useFormat && server && Mentions(e,"response_format",null)) { useFormat=false; round--; continue; }
                    throw;
                }
                var data=json.DeserializeObject(text) as Dictionary<string,object>;
                Dictionary<string,object> message=null;
                if(server) {
                    var choices=data!=null && data.ContainsKey("choices") ? data["choices"] as object[] : null;
                    var first=choices!=null && choices.Length>0 ? choices[0] as Dictionary<string,object> : null;
                    message=first!=null && first.ContainsKey("message") ? first["message"] as Dictionary<string,object> : null;
                } else message=data!=null && data.ContainsKey("message") ? data["message"] as Dictionary<string,object> : null;
                if(message==null) throw new IOException(who+" 응답에 본문이 없습니다.");
                string content=message.ContainsKey("content") ? Convert.ToString(message["content"],CultureInfo.InvariantCulture) ?? "" : "";
                answer=Thinking.Replace(content,"").Trim();
                var calls=(message.ContainsKey("tool_calls") ? message["tool_calls"] as object[] : null) ?? new object[0];
                if(calls.Length==0 || !useTools) break;
                if(round>=MaxToolRounds) { answer+=(answer.Length>0 ? "\n" : "")+"(도구 사용 횟수 한도에 닿아 여기서 멈췄습니다.)"; break; }
                var asked=new List<object>();
                var results=new List<object>();
                int index=0;
                foreach(var call in calls.OfType<Dictionary<string,object>>()) {
                    var fn=call.ContainsKey("function") ? call["function"] as Dictionary<string,object> : null;
                    string name=fn!=null && fn.ContainsKey("name") ? fn["name"] as string : null;
                    object raw=fn!=null && fn.ContainsKey("arguments") ? fn["arguments"] : null;
                    var args=raw as Dictionary<string,object>;
                    if(args==null && raw is string) { try { args=json.DeserializeObject((string)raw) as Dictionary<string,object>; } catch(Exception) {} }
                    string id=call.ContainsKey("id") ? Convert.ToString(call["id"],CultureInfo.InvariantCulture) : null;
                    if(String.IsNullOrEmpty(id)) id="call_"+round+"_"+index;
                    index++;
                    // OpenAI's form: every call with its id and its arguments as a JSON string
                    if(server) asked.Add(new Dictionary<string,object>{{"id",id},{"type","function"},{"function",new Dictionary<string,object>{
                        {"name",name ?? ""},{"arguments",(raw as string) ?? json.Serialize(args ?? new Dictionary<string,object>())}}}});
                    if(progress!=null) progress(name);
                    string result;
                    try { result=await tool(name,args ?? new Dictionary<string,object>()); } catch(Exception e) { result=ToolJson(new Dictionary<string,object>{{"error",e.Message}}); }
                    if(result.Length>chars/2) result=result.Substring(0,chars/2)+" …(이 PC 모델의 길이 한도로 잘랐습니다)";
                    results.Add(server ? new Dictionary<string,object>{{"role","tool"},{"tool_call_id",id},{"content",result}} :
                        new Dictionary<string,object>{{"role","tool"},{"tool_name",name ?? ""},{"content",result}});
                }
                messages.Add(server ? new Dictionary<string,object>{{"role","assistant"},{"content",content},{"tool_calls",asked.ToArray()}} : message);
                messages.AddRange(results);
            }
            if(answer.Length==0) throw new IOException("응답에 표시할 본문이 없습니다.");
            return answer;
        }
    }
}
