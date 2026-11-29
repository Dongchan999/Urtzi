using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace Urtzi {
    public sealed class WebPage { public string url, type, text, charset; public int bytes; }

    // Static web reading for the app, with the same guards as cli/web.js: http(s) only,
    // no user:password, no private or local addresses (checked after every redirect),
    // at most 5 redirects, 3 MB, 15 seconds, HTML or plain text only. No scripts, images
    // or style files are fetched: only the page's own HTML.
    sealed partial class Reader {
        const int WebMaxBytes=3*1024*1024, WebMaxRedirects=5;
        static readonly HttpClient WebHttp=new HttpClient(new HttpClientHandler {AllowAutoRedirect=false,UseCookies=false}) {Timeout=TimeSpan.FromSeconds(15)};
        // Self-test hooks: a fake site and a fake name lookup.
        internal static HttpClient WebClientOverride;
        internal static Func<string,IPAddress[]> ResolveOverride;

        internal static Uri CheckWebUrl(string text) {
            Uri u;
            if(!Uri.TryCreate((text ?? "").Trim(),UriKind.Absolute,out u)) throw new ArgumentException("웹 주소가 아닙니다: "+text);
            if(u.Scheme!=Uri.UriSchemeHttp && u.Scheme!=Uri.UriSchemeHttps) throw new ArgumentException("http와 https 주소만 읽습니다.");
            if(!String.IsNullOrEmpty(u.UserInfo)) throw new ArgumentException("사용자 이름이나 비밀번호가 든 주소는 읽지 않습니다.");
            return new UriBuilder(u) {Fragment=""}.Uri;
        }
        internal static bool PrivateAddress(IPAddress ip) {
            if(ip.AddressFamily==AddressFamily.InterNetworkV6) {
                if(ip.IsIPv4MappedToIPv6) return PrivateAddress(ip.MapToIPv4());
                byte[] v6=ip.GetAddressBytes();
                return IPAddress.IPv6Loopback.Equals(ip) || IPAddress.IPv6Any.Equals(ip) || ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || ip.IsIPv6Multicast || (v6[0]&0xfe)==0xfc;
            }
            byte[] b=ip.GetAddressBytes();
            return b[0]==0 || b[0]==10 || b[0]==127 || (b[0]==100 && b[1]>=64 && b[1]<=127) || (b[0]==169 && b[1]==254) ||
                (b[0]==172 && b[1]>=16 && b[1]<=31) || (b[0]==192 && b[1]==168) || (b[0]==198 && (b[1]==18 || b[1]==19)) || b[0]>=224;
        }
        static async Task CheckWebHost(Uri u) {
            string host=u.DnsSafeHost; IPAddress literal; IPAddress[] addresses;
            if(IPAddress.TryParse(host,out literal)) addresses=new[]{literal};
            else addresses=ResolveOverride!=null ? ResolveOverride(host) : await Dns.GetHostAddressesAsync(host);
            if(addresses==null || addresses.Length==0) throw new IOException("주소를 찾을 수 없습니다: "+host);
            if(addresses.Any(PrivateAddress)) throw new IOException("이 PC나 내부 네트워크의 주소는 읽지 않습니다: "+host);
        }
        internal static void CheckWebHostSync(Uri u) { CheckWebHost(u).GetAwaiter().GetResult(); }
        // Text of a page: the header's charset, else <meta charset> in the first 4 KB, else UTF-8.
        internal static string DecodeWeb(byte[] bytes,string charset,out string used) {
            if(String.IsNullOrEmpty(charset)) {
                var meta=Regex.Match(Encoding.ASCII.GetString(bytes,0,Math.Min(bytes.Length,4096)),@"<meta[^>]+charset\s*=\s*[""']?([\w-]+)",RegexOptions.IgnoreCase);
                if(meta.Success) charset=meta.Groups[1].Value;
            }
            var encoding=WebEncoding(charset);
            string text=encoding.GetString(bytes);
            if(text.Length>0 && text[0]=='\uFEFF') text=text.Substring(1);
            used=encoding.WebName;
            return text;
        }
        static Encoding WebEncoding(string charset) {
            if(String.IsNullOrEmpty(charset)) return new UTF8Encoding(false);
            string name=charset.Trim().Trim('"','\'').ToLowerInvariant();
            if(name=="ks_c_5601-1987" || name=="ks_c_5601" || name=="x-windows-949" || name=="cp949") name="euc-kr";
            try { return Encoding.GetEncoding(name); } catch(ArgumentException) { return new UTF8Encoding(false); }
        }

        internal static async Task<WebPage> FetchWeb(string address,CancellationToken cancel,Func<Uri,Task<bool>> allowRedirect) {
            var client=WebClientOverride ?? WebHttp;
            Uri u=CheckWebUrl(address);
            for(int hop=0;;hop++) {
                await CheckWebHost(u);
                using(var req=new HttpRequestMessage(HttpMethod.Get,u)) {
                    req.Headers.TryAddWithoutValidation("User-Agent","Urtzi/0.5 (static reader; no scripts)");
                    req.Headers.TryAddWithoutValidation("Accept","text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1");
                    using(var res=await client.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,cancel)) {
                        int code=(int)res.StatusCode;
                        if(code>=300 && code<400 && res.Headers.Location!=null) {
                            if(hop>=WebMaxRedirects) throw new IOException("다른 주소로 너무 여러 번 넘어갑니다.");
                            u=CheckWebUrl(new Uri(u,res.Headers.Location).AbsoluteUri);
                            cancel.ThrowIfCancellationRequested();
                            if(!await allowRedirect(u)) throw new IOException("이동할 주소를 허락하지 않았습니다: "+u.Host);
                            continue;
                        }
                        if(!res.IsSuccessStatusCode) throw new IOException("사이트가 HTTP "+code+"로 답했습니다.");
                        var type=res.Content.Headers.ContentType;
                        string media=type==null ? "" : (type.MediaType ?? "").ToLowerInvariant();
                        string kind=(media=="text/html" || media=="application/xhtml+xml") ? "html" : media=="text/plain" ? "txt" : null;
                        if(kind==null) throw new IOException("웹 페이지가 아닙니다("+(media.Length>0 ? media : "형식 모름")+").");
                        var buffer=new MemoryStream();
                        using(var stream=await res.Content.ReadAsStreamAsync()) {
                            var chunk=new byte[81920]; int n;
                            while((n=await stream.ReadAsync(chunk,0,chunk.Length,cancel))>0) {
                                if(buffer.Length+n>WebMaxBytes) throw new IOException("페이지가 3MB보다 큽니다.");
                                buffer.Write(chunk,0,n);
                            }
                        }
                        byte[] bytes=buffer.ToArray();
                        string used, text=DecodeWeb(bytes,type==null ? null : type.CharSet,out used);
                        return new WebPage {url=u.AbsoluteUri,type=kind,text=text,charset=used,bytes=bytes.Length};
                    }
                }
            }
        }
    }
}
