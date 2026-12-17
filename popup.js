const $ = id => document.getElementById(id);
const defaults = {gesture:true,sound:true,intensity:70};
chrome.storage.sync.get(defaults, s => {
  $("gesture").checked=s.gesture; $("sound").checked=s.sound;
  $("intensity").value=s.intensity; $("intensityValue").value=s.intensity+"%";
});
function send(action, extra={}) {
  chrome.tabs.query({active:true,currentWindow:true}, tabs => {
    const tab=tabs[0]; if(!tab?.id) return;
    chrome.tabs.sendMessage(tab.id,{type:"SNAPAWAY",action,...extra}, response=>{
      if(chrome.runtime.lastError) $("status").textContent="Reload this tab to activate SnapAway";
      else $("status").textContent=response?.message || "Refresh the meeting and turn on camera";
    });
  });
}
$("hide").addEventListener("click",()=>send("DISAPPEAR"));
$("show").addEventListener("click",()=>send("REAPPEAR"));
$("gesture").addEventListener("change",e=>{chrome.storage.sync.set({gesture:e.target.checked});send("SETTINGS",{gesture:e.target.checked});});
$("sound").addEventListener("change",e=>{chrome.storage.sync.set({sound:e.target.checked});send("SETTINGS",{sound:e.target.checked});});
$("intensity").addEventListener("input",e=>{$("intensityValue").value=e.target.value+"%";chrome.storage.sync.set({intensity:+e.target.value});send("SETTINGS",{intensity:+e.target.value});});
send("STATUS");
$("capture").onclick=()=>send("CAPTURE"); setInterval(()=>send("STATUS"),800);

