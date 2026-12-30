// The editor is shared. Only this boundary chooses native IPC or the web API.
export const isWeb=!!window.notenticaPlatform;
export const invoke=(command,args={})=>(window.notenticaPlatform||window.__TAURI__.core).invoke(command,args);
