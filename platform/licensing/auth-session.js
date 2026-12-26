/* Short-lived bearer in sessionStorage only. Persistent login is a server-side
 * HttpOnly refresh cookie bound to ChamPro's one-browser v66 slot. */
(function(){
"use strict";
if(window.champroAuthSession)return;
const KEY="champro.auth.session.v1", PREF="champro.auth.remember.v2";
const API="https://mrhien.com/wp-json/champro/v1/";
let memory=null,pending=null,epoch=0,retryAt=0,logoutPending=false,logoutToken=null;
const channel=typeof BroadcastChannel==="function"?new BroadcastChannel("champro.auth.logout.v1"):null;
function pref(){try{return localStorage.getItem(PREF)||"";}catch{return "";}}
function setPref(v){try{localStorage.setItem(PREF,v);}catch{}}
function claim(token){
 if(typeof token!=="string"||token.length>4096||token.length<20)return null;
 try{const parts=token.split(".");if(parts.length!==3)return null;
  const b=parts[1].replace(/-/g,"+").replace(/_/g,"/");
  const p=JSON.parse(atob(b.padEnd(Math.ceil(b.length/4)*4,"=")));
  return p.iss==="https://mrhien.com"&&p.aud==="champro-platform"&&/^[1-9]\d*$/.test(String(p.sub))&&Number.isSafeInteger(p.exp)?p:null;
 }catch{return null;}
}
function expires(token){return Number(claim(token)?.exp||0);}
function valid(token){return expires(token)>Date.now()/1000+5;}
function clearLocal(){memory=null;try{sessionStorage.removeItem(KEY);}catch{}}
function getToken(){
 if(pref()==="off"||pref()==="logout-pending"){clearLocal();return null;}
 if(memory&&valid(memory))return memory;memory=null;
 try{const saved=sessionStorage.getItem(KEY);if(valid(saved)){memory=saved;return saved;}if(saved)sessionStorage.removeItem(KEY);}catch{}
 return null;
}
function store(token){if(!valid(token))return false;memory=token;try{sessionStorage.setItem(KEY,token);}catch{}return true;}
function save(token){if(!valid(token))return false;epoch++;retryAt=0;setPref("on");store(token);void ensure(true);return true;}
async function request(path,body){
 const res=await fetch(API+path,{method:"POST",mode:"cors",credentials:"include",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),keepalive:path==="web-logout"});
 return {res,data:await res.json().catch(()=>({}))};
}
async function revoke(){
 if(logoutPending||pref()!=="logout-pending"||!navigator.onLine)return;logoutPending=true;
 try{const {res,data}=await request("web-logout",logoutToken?{platformToken:logoutToken}:{});if(res.ok&&data.ok&&pref()==="logout-pending"){setPref("off");logoutToken=null;}}catch{}finally{logoutPending=false;}
}
function clear(){
 logoutToken=getToken();epoch++;clearLocal();setPref("logout-pending");window.dispatchEvent(new Event("champro-auth-logout"));
 try{channel?.postMessage({type:"logout"});}catch{}void revoke();
}
function lost(){
 const had=!!memory||pref()==="on";epoch++;clearLocal();setPref("off");if(had)window.dispatchEvent(new Event("champro-auth-logout"));
}
async function ensure(force=false){
 const current=getToken(),p=pref();
 if(p==="logout-pending"){void revoke();return null;}
 if(p==="off")return null;
 if(!navigator.onLine)return current;
 if(!force&&current&&expires(current)>Date.now()/1000+300&&p==="on")return current;
 if(!force&&Date.now()<retryAt)return current;
 if(pending)return pending;
 const e=epoch,uid=claim(current)?.sub;
 pending=(async()=>{
  try{
   const {res,data}=await request("web-renew",current?{upgradeToken:current}:{});
   if(e!==epoch||["off","logout-pending"].includes(pref()))return getToken();
   if(res.ok&&data.ok&&valid(data.token)){
    if(uid&&claim(data.token)?.sub!==uid){lost();return null;}
    store(data.token);setPref("on");retryAt=0;
    if(data.token!==current)window.dispatchEvent(new Event("champro-auth-updated"));
    return data.token;
   }
   if(res.status===401||res.status===403){
    // Confirmed revocation/missing browser grant. Never mint a new device slot.
    if(current&&valid(current)&&p!=="on"){retryAt=Date.now()+60000;return current;}
    lost();return null;
   }
   retryAt=Date.now()+30000;return getToken();
  }catch{retryAt=Date.now()+30000;return getToken();}
  finally{pending=null;}
 })();
 return pending;
}
if(channel)channel.onmessage=event=>{if(event.data?.type==="logout"){epoch++;clearLocal();window.dispatchEvent(new Event("champro-auth-logout"));}};
window.addEventListener("storage",event=>{if(event.key===PREF&&["off","logout-pending"].includes(event.newValue)){epoch++;clearLocal();window.dispatchEvent(new Event("champro-auth-logout"));}else if(event.key===PREF&&event.newValue==="on")void ensure(true);});
window.addEventListener("focus",()=>void ensure());window.addEventListener("pageshow",()=>void ensure());window.addEventListener("online",()=>{retryAt=0;void ensure();});document.addEventListener("visibilitychange",()=>{if(!document.hidden)void ensure();});
setInterval(()=>{if(!document.hidden||getToken())void ensure();},60000);
window.champroAuthSession=Object.freeze({getToken,save,clear,ensure,remembered:()=>pref()==="on",recover:()=>ensure(true)});
void ensure();
})();
