'use strict';
(() => {
  const api = window.omux?.phone;
  if (!api) return;
  const el = id => document.getElementById(id);
  const panel = el('connection');
  let previous = {}, polling = false, lastFiles = '';
  function error(e) { el('phone-error').textContent = e.message; }
  function qr(link) {
    const canvas = el('qr');
    canvas.hidden = !link;
    if (!link) { canvas.width = 0; return; }
    const code = window.qrcode(0, 'M');
    code.addData(link);
    code.make();
    const n = code.getModuleCount();
    const size = 5;
    canvas.width = canvas.height = (n+8)*size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = 'black';
    for (let y=0; y<n; y++) for(let x=0; x<n; x++) {
      if(code.isDark(y,x)) ctx.fillRect((x+4)*size,(y+4)*size,size,size);
    }
  }
  let url, opened;
  function closePreview() {
    el('received-preview').hidden=true;
    el('received-content').replaceChildren();
    if(url) URL.revokeObjectURL(url);
    url=opened=null;
  }
  el('close-received').onclick=closePreview;
  el('show-preview').addEventListener('click',closePreview);
  async function openFile(file,title) {
    const {bytes,type}=await api('open',file);
    if(!panel.open)return;
    closePreview();
    opened=file;
    const content=el('received-content');
    if(type==='text/plain') content.textContent=new TextDecoder().decode(bytes);
    else {
      const media=document.createElement(type.startsWith('video/')?'video':'img');
      media.alt=title;
      media.controls=true;
      media.onerror=()=>{if(opened===file) content.textContent='Preview unavailable. Use Show in folder.';};
      url=URL.createObjectURL(new Blob([bytes],{type}));
      media.src=url;
      content.append(media);
    }
    el('received-title').textContent=title;
    el('received-preview').hidden=false;
    panel.close();
    el('close-received').focus();
  }
  function history(files) {
    const records = el('records');
    records.replaceChildren();
    el('clear').hidden = !files.length;
    if (!files.length) records.textContent = 'Files uploaded from your phone will appear here.';
    for (const { file, time, temporary } of files) {
      const row = document.createElement('article');
      const title = document.createElement('strong');
      title.textContent = file.split(/[\\/]/).pop();
      const detail = document.createElement('p');
      detail.textContent = (temporary ? 'Temporary · ' : '') + new Date(time).toLocaleString();
      const path = document.createElement('code');
      path.textContent = file;
      row.append(title,detail,path);
      title.title='Double-click to rename';
      title.tabIndex=0;
      function rename() {
        const input=document.createElement('input');
        input.setAttribute('aria-label','File name');
        input.value=title.textContent;
        const save=document.createElement('button'),cancel=document.createElement('button');
        save.textContent='Save';
        cancel.textContent='Cancel';
        const editor=document.createElement('div');
        editor.append(input,save,cancel);
        title.replaceWith(editor);
        cancel.onclick=()=>{editor.replaceWith(title);title.focus();};
        save.onclick=async()=>{
          save.disabled=true;
          try {
            await api('rename',{file,name:input.value});
            if(opened===file)closePreview();
            el('phone-error').textContent='';
            cancel.click();
            await refresh();
          } catch(e){error(e);save.disabled=false;input.focus();}
        };
        input.onkeydown=e=>{
          if(e.key==='Enter')save.click();
          if(e.key==='Escape'){e.preventDefault();cancel.click();}
        };
        input.focus();
        input.select();
      }
      title.ondblclick=rename;
      title.onkeydown=e=>{if(e.key==='F2'||e.key==='Enter')rename();};
      for(const [op,label] of [['open','Open'],['copy','Copy path'],['reveal','Show in folder'],['delete','Delete']]) {
        const button = document.createElement('button');
        button.textContent = label;
        button.onclick = async () => {
          try {
            el('phone-error').textContent='';
            if(op==='open')return await openFile(file,title.textContent);
            const result=await api(op,file);
            if(op==='delete' && result){if(opened===file)closePreview();await refresh();}
            if(op==='copy')button.textContent='Copied';
          } catch(e) {error(e);}
        };
        row.append(button);
      }
      records.append(row);
    }
  }
  const hints = {
    view:'Read terminal output without sending input or uploading files.',
    strict:'Control terminals from your phone. Every 30 minutes, enter an Omnix email code on this computer to continue.',
    approve:'Control terminals and upload files until the timer ends, without desktop check-ins.'
  };
  const tailnet = ip => /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
  function configure(state=previous) {
    const mode=el('access').value;
    const address=el('network').value;
    el('network-hint').textContent=address==='embedded'
      ? 'Built-in Tailscale disconnects when sharing stops. This computer keeps its Tailscale identity.'
      : tailnet(address) ? 'Use Tailscale on both devices. Omux leaves your existing connection running.'
      : 'Connect both devices to the same private network.';
    el('scope-hint').textContent=el('current-only').checked
      ? (state.workspaceName || 'Current workspace')+' · Includes all its split panes.'
      : 'This phone can see all open workspaces, including ones you open later.';
    el('mode-hint').textContent=hints[mode];
    el('timed-options').hidden=mode==='view';
    el('custom-duration').hidden=el('duration').value!=='custom';
  }
  for (const id of ['network','current-only','access','duration']) el(id).onchange=()=>{
    if (id==='access') el('agent-approvals').checked=false;
    configure();
  };
  function clearCode() {
    el('enter-check').hidden=true;
    el('check-code').value='';
  }
  panel.addEventListener('close',clearCode);
  const time = value => new Date(value).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  function showAccess(state) {
    const live=state.connected;
    const label=live ? 'Phone connected' : state.paired ? 'Phone paired · Offline' : 'Mobile access';
    const mobile=el('mobile');
    mobile.dataset.connected=String(!!live);
    if (mobile.textContent!==label) mobile.textContent=label;
    if (JSON.stringify(state.addresses)!==JSON.stringify(previous.addresses)) {
      const network=el('network');
      const selected=network.value;
      network.replaceChildren(...state.addresses.map(ip=>new Option((tailnet(ip)?'Tailscale':'Private network')+' · '+ip,ip)),
        new Option('Built-in Tailscale','embedded'));
      if (selected && [...network.options].some(o=>o.value===selected)) network.value=selected;
    }
    if (!state.active) configure(state);
    else el('agent-approvals').checked=false;
    el('phone-status').textContent = state.paired ? (live ? 'Connected · 1 phone' : 'Paired · Waiting for your phone to reconnect')
      : state.status || 'Choose how your phone can use this computer.';
    el('access-summary').hidden=!state.active;
    el('access-summary').textContent=[state.mode,state.scopeName || 'All workspaces',
      state.minutes && state.minutes+' min',state.minutes && 'Agent approvals '+(state.commandTrust?'on':'off')].filter(Boolean).join(' · ');
    const timed=state.paired && !!state.minutes;
    el('control-panel').hidden=!timed;
    el('end-control').hidden=!state.trustedUntil;
    el('paired-agents').hidden=state.viewOnly;
    el('allow-commands').checked=!!state.commandTrust;
    el('verify-panel').hidden=!state.viewOnly;
    if (!timed || !state.viewOnly || previous.paused!==state.paused) clearCode();
    if (timed) {
      const end=state.trustedUntil ? 'Ends '+time(state.trustedUntil)+'.' : '';
      el('control-detail').textContent=state.paused ? 'View only. Verify here to continue Strict Mode. '+end :
        !state.trustedUntil ? 'View only. Verify here to restart control for '+state.minutes+' minutes.' :
        end+(state.checkAt?' Verify again at '+time(state.checkAt)+'.':'');
      el('verify-control').textContent=state.paused ? 'Resume Strict Mode' : 'Restart control';
    }
  }
  async function refresh() {
    if (polling) return;
    polling = true;
    try {
      const state = await api('state', panel.open && !el('history').hidden);
      if (!state) return;
      if (state.streaming) window.dispatchEvent(new CustomEvent('omux-snapshot',{detail:state.scope}));
      showAccess(state);
      el('configure').hidden = state.active;
      el('pair-stop').hidden = !state.active;
      el('network-login').hidden = !state.login;
      el('sharing').hidden = !state.paired || state.viewOnly;
      el('share').textContent = state.preview ? 'Stop sharing port '+state.preview : 'Share with phone';
      if (state.link !== previous.link) qr(state.link);
      const {name, issue, waiting} = state.account;
      el('pair-start').disabled = !name || !!issue;
      if (!name && !state.active) el('phone-status').textContent='Sign in from Account before connecting your phone.';
      el('login-state').textContent = issue || (waiting ? 'Verifying your account…' : name || 'Sign in with your Omnix account on this PC.');
      el('login').hidden = !!name && !issue;
      el('logout').hidden = !name;
      el('link-account').hidden = !name || !!issue || waiting;
      if (!el('history').hidden && panel.open) {
        const key = JSON.stringify(state.files);
        if (key!==lastFiles) {history(state.files);lastFiles=key;}
      }
      previous = state;
    } catch(e) {error(e);} finally {polling=false;}
  }
  for (const [id,section,title] of [['mobile','pair','Mobile access'],['received','history','Received from mobile'],['account','identity','Account']]) {
    el(id).onclick = async () => {
      if (!el('local-preview').hidden) el('close-preview').click();
      el('phone-error').textContent = '';
      for (const name of ['pair','history','identity']) el(name).hidden = name !== section;
      el('heading').textContent = title;
      panel.showModal();
      await refresh();
    };
  }
  el('link-account').onclick = () => {
    panel.close();
    window.dispatchEvent(new Event('omux-link-account'));
  };
  el('dismiss').onclick = () => panel.close();
  function action(id, operation, arg) {
    el(id).onclick = async () => {
      el(id).disabled = true;
      el('phone-error').textContent = '';
      try { await api(operation(),arg?.()); await refresh(); }
      catch(e) {error(e);}
      finally { el(id).disabled = false; }
    };
  }
  action('pair-start',()=> 'start',()=>({
    address:el('network').value,mode:el('access').value,
    currentOnly:el('current-only').checked,workspaceID:previous.workspaceID,
    minutes:el('duration').value==='custom' ? el('minutes').valueAsNumber : Number(el('duration').value),
    agentApprovals:el('agent-approvals').checked
  }));
  action('end-control',()=> 'endControl');
  action('allow-commands',()=> 'agentApprovals',()=>el('allow-commands').checked);
  el('send-check').onclick=async()=>{
    el('send-check').disabled=true;
    el('phone-error').textContent='';
    clearCode();
    try {
      await api('sendCheck');
      el('enter-check').hidden=false;
      el('check-code').focus();
    } catch(e) {error(e);} finally {el('send-check').disabled=false;}
  };
  action('verify-control',()=> 'verifyControl',()=>el('check-code').value.trim());
  action('pair-stop',()=> 'stop');
  action('network-login',()=> 'networkLogin');
  action('share',()=>previous.preview?'unshare':'share',()=>Number(el('port').value));
  el('account-register').onclick=()=>api('register').catch(error);
  el('account-email').oninput=()=>{el('email-confirm').hidden=true;el('account-code').value='';};
  for(const id of ['email-send','email-verify']) el(id).onclick=async()=>{
    const email=el('account-email').value.trim();
    el(id).disabled=true;
    el('phone-error').textContent='';
    try {
      if(id==='email-send'){
        await api('emailCode',email);
        el('email-confirm').hidden=false;
        el('account-code').focus();
      } else {
        await api('emailVerify',{email,code:el('account-code').value.trim()});
        el('account-code').value='';
        el('email-confirm').hidden=true;
      }
    } catch(e){error(e);} finally{el(id).disabled=false;}
  };
  for (const op of ['logout','clear']) action(op,()=>op);
  setInterval(()=>{if(panel.open || previous.active) refresh();},450);
  refresh();
})();
