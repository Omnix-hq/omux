const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const {fork,spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {uploads} = require('./phone-files.cjs');
const {account} = require('./account.cjs');
const {visibleApproval,promptRows} = require('./codex-status.js');

const linux = process.platform === 'linux';
function addresses() {
  return Object.values(os.networkInterfaces()).flat().filter(x=>x.family==='IPv4' && !x.internal)
    .map(x=>x.address).filter(ip=>/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip));
}
function probe(port,address) {
  return new Promise(resolve=>{
    const socket=net.connect(port,address,()=>{socket.destroy();resolve(true);});
    socket.setTimeout(1500,()=>socket.destroy());
    socket.on('error',()=>resolve(false));
    socket.on('close',()=>resolve(false));
  });
}

function containsPane(node,id) {
  return node.axis ? containsPane(node.first,id) || containsPane(node.second,id) : node.id===id;
}

function phoneHost({window,dialog,userData,terminals,folder,layout}, runtime=require('electron'), options={}) {
  const {app,shell,clipboard,safeStorage,powerMonitor} = runtime;
  const auth=options.auth ?? account(userData,safeStorage,shell,require(app.isPackaged ? './OmnixAccount.json' : '../../Sources/OmuxSessions/Resources/OmnixAccount.json'));
  const files=uploads(userData,(id,text)=>{if(!terminals.running(id))return false;terminals.write(id,text);return true;});
  let worker, network, login, address, link, paired, viewOnly, status='', grant, snapshots=[];
  const trust=options.trust ?? require('./mobile-review.cjs').timedAccess();
  let access, checkpointTimer, challenge;
  const connections=new Set();
  function visible(frame) {
    if (access?.scope && frame.workspaceID!==access.scope) return false;
    if (!layout) return true;
    const tab=layout().tabs.find(t=>t.id===frame.workspaceID);
    return !!tab && containsPane(tab.tree,frame.id);
  }
  function authorized() {
    return auth.authorized() && access?.owner===auth.owner?.();
  }
  function canControl() {
    return paired && authorized() && !viewOnly && (!access.timed || !!trust.active());
  }
  function pauseControl() {
    clearTimeout(checkpointTimer);
    files.cancelTransfers();
    unshare();
  }
  function scheduleCheck() {
    clearTimeout(checkpointTimer);
    const current=trust.active();
    if (!current) return pauseControl();
    const delay=Math.min((current.checkAt ?? current.until)-Date.now(),
      (current.checkTick ?? current.deadline)-performance.now());
    checkpointTimer=setTimeout(scheduleCheck,Math.max(1,delay)).unref();
  }
  function startControl(commands=false) {
    trust.start(access.minutes,commands,access.mode==='strict');
    scheduleCheck();
  }
  function accessNotice() {
    return trust.session()?.paused ? 'Verify Strict Mode in Mobile Access on your computer.'
      : 'Control ended. Restart control in Mobile Access on your computer.';
  }
  const gate = require('./mobile-review.cjs').approvalGate(window, dialog);
  const reviews = new Map();
  const codex = new Map();
  const sizes=new Map();
  const prompt = id => {
    const entry=codex.get(id);
    const info=entry?.status.snapshot() ?? {};
    if (entry?.status.awaitingPrompt() && !entry.pending &&
        visibleApproval(promptRows(entry.parser))) info.requiresMacReview=true;
    return info;
  };
  function resizeTerminal(id,cols,rows) {
    if (!Number.isInteger(cols) || cols<2 || cols>500 || !Number.isInteger(rows) || rows<1 || rows>300) return;
    sizes.set(id,{cols,rows});
    codex.get(id)?.parser.resize(cols,rows);
  }
  function forgetTerminal(id) {
    codex.get(id)?.parser.dispose();
    codex.delete(id);
    sizes.delete(id);
  }
  function clearTerminals() {
    for (const id of codex.keys()) forgetTerminal(id);
    sizes.clear();
  }
  function observeOutput(id, data) {
    let entry = codex.get(id);
    if (!entry) {
      if (!/[\x1b\x9d]/.test(data)) return;
      const {Terminal} = app.isPackaged ? require('./xterm.js') : require('@xterm/xterm');
      const parser = new Terminal({rows:48, cols:80, ...sizes.get(id), scrollback:0});
      const status = require('./mobile-review.cjs').codexStatus();
      parser.parser.registerOscHandler(7501, value => {
        if (value.length <= 120) status.update('status',value);
        return true;
      });
      parser.onTitleChange(title => status.update('title',title.slice(0,120)));
      entry = {status,parser,pending:0,review:require('./mobile-review.cjs').commandReview()};
      codex.set(id,entry);
    }
    // Never authorize a write against the previous prompt while xterm catches up.
    entry.pending++;
    return new Promise(resolve => entry.parser.write(data, () => {
      entry.pending--;
      resolve();
    }));
  }
  let expiry;
  function unshare() {
    clearTimeout(expiry);
    grant=null;
    if(worker?.connected) worker.send({revoke:true});
  }
  const pending=new Map();
  const screens=new Map();
  function readScreen(id,req) {
    if (screens.size>=24 || window.webContents.isDestroyed()) return null;
    const ticket=require('node:crypto').randomUUID();
    const options={before:req.historyBefore?.toLowerCase(),styled:req.includeAppearance===true,history:req.includeScrollback===true};
    return new Promise(resolve=>{
      const timer=setTimeout(()=>screens.get(ticket)?.(null),3000);
      screens.set(ticket,frame=>{clearTimeout(timer);screens.delete(ticket);resolve(frame);});
      window.webContents.send('terminal:phone-screen',{ticket,id,options});
    });
  }

  function stop(message='') {
    gate.cancel(); reviews.clear();
    trust.end();
    clearTimeout(checkpointTimer);
    challenge=access=null;
    connections.clear();
    unshare();
    const child=worker;
    worker=null;
    child?.kill();
    network?.stdin.end();
    network=null;
    for(const done of pending.values()) done(false);
    pending.clear();
    for (const done of screens.values()) done(null);
    link=grant=login=address=null;
    paired=false;
    status=message;
    snapshots=[];
    files.stop();
  }
  function route(port) {
    if(options.route) return options.route(port);
    if(!network) return true;
    return new Promise(resolve=>{
      const timer=setTimeout(()=>{pending.delete(port);resolve(false);},6000);
      pending.set(port,ok=>{clearTimeout(timer);pending.delete(port);resolve(ok);});
      network.stdin.write('+'+port+'\n');
    });
  }
  function approvalLines(entry) {
    if (!entry || entry.pending) return;
    const buffer=entry.parser.buffer.active;
    return Array.from({length:entry.parser.rows},(_,row)=>buffer.getLine(buffer.baseY+row)?.translateToString(true) || '');
  }
  async function request(connection,req) {
    if(!authorized()) return {error:'Sign in to Omnix on the desktop.'};
    const currentGrant=trust.active();
    const writable=canControl();
    if (access.timed && !writable && grant) pauseControl();
    if (typeof req.trustedSession === 'string') req.trustedSession = req.trustedSession.toLowerCase();
    const read=['list','screen','reviewSnapshot','attachmentCancel','previewOpen'].includes(req.operation);
    if (access.timed && !read && (!writable || !currentGrant || req.trustedSession!==currentGrant.id)) {
      if (req.operation?.startsWith('attachment')) files.discard(connection);
      return {error:writable?'Access changed. Refresh the terminal.':accessNotice()};
    }
    const sessions=snapshots.filter(s=>visible(s) && terminals.running(s.id)).map(snapshot=>{
      const session={...snapshot,...prompt(snapshot.id),supportsAttachments:writable,supportsWorkspaceUploads:writable};
      const entry=codex.get(session.id);
      if (writable && entry && session.codexAction==='permission' && currentGrant?.commands) {
        const review=entry.review.inspect(session,approvalLines(entry),currentGrant);
        if (review) Object.assign(session,{canApproveCodexPermission:true,requiresMacReview:false,commandPermissionReview:review});
      }
      return session;
    });
    if(req.operation==='list') return {
      supportsReview:true, trustedSession:writable ? currentGrant?.id : undefined, viewOnly:!writable,
      accessNotice:access.timed && !writable ? accessNotice() : undefined,
      sessions:sessions.map(({lines,scrollback,profile,...info})=>info),
      previewPorts:writable && grant && grant.until>Date.now()?[grant.port]:[]
    };
    if(req.operation==='previewOpen' && writable && grant && grant.until>Date.now() && req.previewPort===grant.port)
      return {forward:grant};
    // Foundation serializes UUIDs in uppercase. Match the original pane ID
    // and the UUIDs issued by this host before checking the current prompt.
    const current=sessions.find(s=>typeof req.sessionID==='string' &&
      s.id.toLowerCase()===req.sessionID.toLowerCase());
    if (typeof req.attentionID === 'string') req.attentionID = req.attentionID.toLowerCase();
    if (req.operation === 'attachmentCancel') {
      files.discard(connection);
      return {};
    }
    if(!current) return {error:'Terminal unavailable'};
    if (current.requiresMacReview || (req.operation !== 'screen' && codex.get(current.id)?.pending)) {
      if (req.operation?.startsWith('attachment')) files.discard(connection);
      return {error:current.requiresMacReview ? 'Review this request on the desktop.' : 'Terminal updating. Retry shortly.'};
    }
    if (current.codexAction==='permission' && req.operation!=='screen') {
      const entry=codex.get(current.id);
      if (!current.canApproveCodexPermission || !entry || req.operation!=='commandPermission' || !paired || viewOnly)
        return {error:'Review the request on the desktop.'};
      const key=entry.review.decide(req,current,approvalLines(entry),trust.active());
      if(!key) return {error:'Permission changed or trust ended. Review the current request.'};
      terminals.write(current.id,key);
      return {accepted:true};
    }
    if(req.operation==='screen') {
      const {lines,scrollback,profile,...session}=current;
      if (session.canApproveCodexPermission) {
        return {screen:{session,sequence:0,lines:approvalLines(codex.get(session.id)),scrollback:[]}};
      }
      if (req.historyBefore!=null && !require('./workspace.cjs').isID(req.historyBefore))
        return {error:'Invalid history cursor.'};
      const target=terminals.instance(current.id);
      const source=worker;
      const frame=await readScreen(current.id,req);
      const latest=prompt(current.id);
      if (!frame || !target || terminals.instance(current.id)!==target || !visible(current) ||
          source!==worker || !authorized() || !paired || latest.requiresMacReview ||
          latest.attentionID!==current.attentionID)
        return {error:'Screen changed. Return to live output.'};
      const screen={...frame,session,sequence:0};
      // The transport caps JSON at one MiB. Prefer a plain viewport to dropping the connection.
      if (Buffer.byteLength(JSON.stringify(screen))>1000000) {
        delete screen.appearance;
        if (Buffer.byteLength(JSON.stringify(screen))>1000000) return {error:'Screen too large. Reduce the terminal size.'};
      }
      return {screen};
    }
    if(req.operation==='reviewSnapshot'){
      const key=current.workspaceID+'/'+req.reviewKind;
      const review=reviews.get(key);
      if(review && review.until>Date.now())return {reviewID:review.id,reviewRows:review.rows};
      reviews.delete(key);
      return {error:'On your computer open GitHub or Changes in this workspace and choose Share with phone.'};
    }
    if(!writable) return {error:'View only'};
    if (access.timed && req.operation?.startsWith('attachment') && current.attentionID) {
      files.discard(connection);
      return {error:'Finish the active prompt before uploading.'};
    }
    if(req.operation==='reviewProposal'){
      const review=reviews.get(current.workspaceID+'/Changes');
      if(!review || review.until<=Date.now() || review.id!==req.replyID ||
         !['Commit','PR'].includes(req.reviewKind) || typeof req.bytes!=='string' || req.bytes.length>21848)
        return {error:'Refresh Changes and try again.'};
      const bytes=Buffer.from(req.bytes,'base64');
      const text=bytes.toString('utf8');
      if(!text.trim() || bytes.length>16384 || bytes.toString('base64')!==req.bytes ||
          !Buffer.from(text).equals(bytes) || /[\p{Cf}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(text))
        return {error:'Use plain text under 16 KB.'};
      review[req.reviewKind]=text;
      return {accepted:true};
    }
    if(['input','pasteReceived','attachmentStart'].includes(req.operation)) {
      const ordinary=access.timed && req.operation==='input' && !current.attentionID && req.attentionID==null;
      const detail=ordinary ? null : require('./mobile-review.cjs').reviewText(req,current);
      if(!ordinary && !detail) return {error:'Desktop review unavailable.'};
      if(req.trustedSession && req.trustedSession!==trust.active()?.id)
        return {error:'Trust ended. Refresh and retry in Strict Mode.'};
      const source = worker;
      const target = terminals.instance(current.id);
      if (access.timed) {
        const allowed=req.operation==='input' ? trust.permits(req,current) :
          !current.attentionID && !current.codexAction && current.activity!=='blocked';
        if (!allowed || trust.active()?.id!==req.trustedSession)
          return {error:'Review this request on the desktop.'};
      } else if (!trust.permits(req,current) && !await gate.ask(connection, detail)) {
        return {error:'Desktop approval denied or expired.'};
      }
      if (!target || terminals.instance(current.id) !== target || worker !== source || !canControl() || !visible(current) || !terminals.running(current.id)
          || codex.get(current.id)?.pending || prompt(current.id).attentionID !== current.attentionID
          || !snapshots.some(s=>s.id===current.id && s.directory===current.directory && s.workspaceID===current.workspaceID))
        return {error:'Desktop approval denied or expired.'};
    }
    if(req.operation==='pasteReceived'){
      const item=files.list().find(x=>x.file===req.uploadedPath);
      const text=item && fs.existsSync(item.file) && require('./phone-files.cjs').quote(item.file,current.profile);
      if(!text)return {error:'File unavailable for this shell.'};
      terminals.write(current.id,text);
      return {accepted:true};
    }
    if(req.operation==='input' && typeof req.bytes==='string') {
      if (req.bytes.length>87384) return {error:'Input exceeds 64 KiB.'};
      const bytes=Buffer.from(req.bytes,'base64');
      if(!bytes.length || bytes.length>65536 || bytes.toString('base64')!==req.bytes ||
          !Buffer.from(bytes.toString()).equals(bytes)) return {error:'Invalid terminal input.'};
      terminals.write(current.id,bytes.toString());
      return {accepted:true};
    }
    if(req.operation?.startsWith('attachment')) return files.receive(connection,req,current);
    return {error:'Unsupported operation'};
  }
  function listen(ip) {
    const node=options.node || (app.isPackaged?path.join(process.resourcesPath,linux?'omux-node':'omux-node.exe'):
      path.resolve(__dirname,linux?'../node_modules/node-linux-x64/bin/node':'../node_modules/node-win-x64/bin/node.exe'));
    if(!fs.existsSync(node)) throw Error('Install the desktop Node helper first.');
    const child=worker=(options.fork ?? fork)(path.join(__dirname,'phone-transport.cjs'),[network?'127.0.0.1':ip],{
      execPath:node,execArgv:[],windowsHide:true,env:{SystemRoot:process.env.SystemRoot}
    });
    const ended=()=>{if(worker===child)stop('Mobile access stopped.');};
    child.on('error',ended);child.on('exit',ended);
    child.on('message',async msg=>{
      if(worker!==child)return;
      try {
        if(msg.expired)return stop('Pairing expired or declined.');
        if(msg.closed){ connections.delete(msg.closed); gate.cancel(msg.closed); return files.discard(msg.closed); }
        if(msg.authenticated){ connections.add(msg.authenticated); return; }
        if(msg.paired){
          if (!authorized()) return stop('Sign in again to pair a phone.');
          if (!paired && access.timed) startControl(access.commands);
          paired=true;
          link=null;
          status='';
          return;
        }
        if(msg.key){
          if(!await route(msg.port))return ended();
          if(worker!==child)return;
          link='omux-remote://pair?v=3&host='+ip+'&port='+msg.port+'#'+msg.key;
          status='Scan within two minutes.';
          return;
        }
        let response;
        if(msg.type==='approve'){
          link=null;
          const choice=await dialog.showMessageBox(window,{type:'warning',message:'Does your phone show '+msg.code+'?',
            detail:[access.scope ? 'Current workspace only · '+access.label : 'All workspaces',
              viewOnly ? 'View only' : 'This phone can run commands and write files as you.',
              access.timed ? access.labelMode+' · '+access.minutes+' min · Agent approvals '+(access.commands?'on':'off') : '',
              'Only approve your own device.'].filter(Boolean).join('\n'),
            buttons:['Decline','Approve'],defaultId:0,cancelId:0});
          response={ok:choice.response===1 && authorized(),viewOnly};
        } else if(msg.type==='route') response={ok:await route(msg.port)};
        else if(msg.type==='request' && paired) response=await request(msg.connection,msg.request);
        if(worker===child)child.send({id:msg.id,response:response||{error:'Access denied'}});
      }catch{ended();}
    });
  }
  function embedded() {
    const exe=app.isPackaged?path.join(process.resourcesPath,linux?'omux-network':'omux-network.exe'):path.join(__dirname,linux?'omux-network':'omux-network.exe');
    if(!fs.existsSync(exe))throw Error('Build the desktop networking helper first.');
    const child=network=spawn(exe,[],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    const ended=()=>{if(network===child)stop('Private network disconnected.');};
    child.on('exit',ended);child.on('error',ended);child.stdin.on('error',ended);
    createInterface({input:child.stdout}).on('line',line=>{
      if(child!==network)return;
      const [kind,value]=line.split(' ');
      try {
        if(kind==='login' && /^https:\/\/login\.tailscale\.com\//.test(value)){login=value;status='Sign in to Tailscale.';}
        if(kind==='approval')status='Awaiting network approval.';
        if(kind==='address' && net.isIPv4(value)){address=value;login=null;listen(value);}
        if(kind==='ready'||kind==='error')pending.get(Number(value))?.(kind==='ready');
      }catch{ended();}
    });
  }
  function lock(){stop('Access stopped when the screen locked.');}
  powerMonitor.on('lock-screen',lock);
  powerMonitor.on('suspend',lock);
  return {
    observeOutput, forgetTerminal, resizeTerminal,
    callback:auth.callback,finish:auth.finish,
    stop(){powerMonitor.off('lock-screen',lock);powerMonitor.off('suspend',lock);auth.stop();stop();clearTerminals();},
    reset(){stop();clearTerminals();},
    async action(op,arg) {
      switch(op) {
        case 'work': return auth.work(arg);
        case 'open-work': return shell.openExternal(require('./account.cjs').workLink(arg));
        case 'phone-draft': {
          const review=reviews.get(arg.workspace+'/Changes');
          if(!paired || !authorized() || (access.scope && arg.workspace!==access.scope) || !review || review.until<=Date.now() ||
              review.rows[0][1]!==arg.diff || !['PR','Commit'].includes(arg.kind)) return '';
          return review[arg.kind] || '';
        }
        case 'share-work': {
          if(!paired || !authorized() || !snapshots.some(s=>visible(s) && s.workspaceID===arg.workspace))
            throw Error('Connect a phone and open a running workspace first.');
          const key=arg.workspace+'/'+arg.kind;
          if(!arg.rows){reviews.delete(key);return;}
          if(!Array.isArray(arg.rows)||!arg.rows.length||Buffer.byteLength(JSON.stringify(arg.rows))>800000)
            throw Error('Filter the list before sharing.');
          reviews.set(key,{rows:arg.rows,id:require('node:crypto').randomUUID(),until:Date.now()+600000});
          return;
        }
        case 'state': {
          if ((worker || network) && !authorized()) stop('Account changed. Sign in and pair again.');
          const connected=connections.size>0;
          const session=trust.session();
          const writable=canControl();
          if (grant && !writable) pauseControl();
          const current=layout?.();
          const activeTab=current?.tabs.find(tab=>tab.id===current.active);
          return {account:auth.state(),addresses:addresses(),active:!!worker||!!network,
            workspaceID:activeTab?.id,workspaceName:activeTab?.name || path.basename(activeTab?.folder || current?.folder || ''),
            status,link,paired,connected,viewOnly:!writable,scope:access?.scope,scopeName:access?.label,
            mode:access?.labelMode,minutes:access?.minutes,commandTrust:paired ? !!session?.commands : access?.commands,
            trustedUntil:session?.until,checkAt:session?.checkAt,paused:session?.paused,
            login:!!login,preview:grant?.until>Date.now()?grant.port:null,
            files:arg ? files.list() : [],streaming:!!worker};
        }
        case 'screen-result':
          screens.get(arg.ticket)?.(arg.frame);
          break;
        case 'frames':
          if(worker && Array.isArray(arg))snapshots=arg.filter(visible).map(s=>({...s,directory:folder(s.id),
            workspacePath:folder(s.id),uploadLimitBytes:67108864}));
          break;
        case 'start': {
          if(!auth.authorized())throw Error('Sign in to Omnix from Account before pairing.');
          if(worker||network)throw Error('Stop the current session first.');
          const {mode,minutes}=arg;
          const timed=mode==='strict'||mode==='approve';
          if (!timed && mode!=='view' && mode!=='control') throw Error('Choose a phone access mode.');
          if (timed && (!Number.isInteger(minutes) || minutes<1 || minutes>1440))
            throw Error('Choose a duration from 1 to 1,440 minutes.');
          const current=layout?.();
          const tab=current?.tabs.find(item=>item.id===current.active);
          const scoped=arg.currentOnly!==false && mode!=='control';
          if (scoped && (!tab || tab.id!==arg.workspaceID)) throw Error('Workspace changed. Reopen Mobile Access.');
          access={mode,timed,minutes:timed?minutes:undefined,commands:timed && arg.agentApprovals===true,
            labelMode:({view:'View Only',strict:'Strict Mode',approve:'Approve Mode',control:'Review each action'})[mode],
            scope:scoped?tab.id:null,label:scoped?(tab.name || path.basename(tab.folder || current.folder || '') || 'Current workspace'):null,
            owner:auth.owner?.()};
          viewOnly=mode==='view';
          status='Connecting…';
          try {
            if(arg.address==='embedded')embedded();
            else if(addresses().includes(arg.address) || (options.loopback && arg.address==='127.0.0.1'))listen(arg.address);
            else throw Error('Select a private network.');
          } catch (error) {
            stop();
            throw error;
          }
          break;
        }
        case 'agentApprovals': {
          const current=trust.active();
          if (!access?.timed || !current || !canControl() || !window.isFocused() || typeof arg!=='boolean')
            throw Error('Verify control before changing agent approvals.');
          current.commands=arg;
          if (!arg) {
            // Invalidate every issued decision receipt, even if re-enabled immediately.
            for (const entry of codex.values()) entry.review.invalidate();
          }
          break;
        }
        case 'endControl':
          if (paired && access.timed) {
            challenge=null;
            trust.end();
            pauseControl();
          }
          break;
        case 'sendCheck':
        case 'verifyControl': {
          if (!paired || !access.timed || !window.isFocused() || !authorized() || trust.active())
            throw Error('Control cannot be verified right now.');
          const current=access;
          const id=trust.session()?.id;
          if (op==='sendCheck') {
            challenge=null;
            await auth.email(auth.state().name);
            if (access===current && authorized() && trust.session()?.id===id)
              challenge={id,until:performance.now()+5*60000};
            break;
          }
          const check=challenge;
          if (!check || check.id!==id || performance.now()>=check.until)
            throw Error('Send a new verification code.');
          const verified=await auth.verifyControl(arg);
          if (!verified || challenge!==check || access!==current || !authorized() || !window.isFocused() ||
              performance.now()>=check.until || trust.session()?.id!==id)
            throw Error('Verification failed. Control remains off.');
          challenge=null;
          if (id) {
            if (!trust.verify(id)) throw Error('The session ended. Restart control.');
            scheduleCheck();
          } else startControl();
          break;
        }
        case 'trust': {
          if(!paired || viewOnly || access.timed || !authorized() || !window.isFocused() || ![15,60,480].includes(arg))
            throw Error('Select a paired phone in Strict Mode.');
          const owner=worker;
          const result=dialog.showMessageBoxSync(window,{
            type:'warning',message:'Trust this phone for '+arg+' minutes?',
            detail:'This phone can run arbitrary commands as you in all terminals. Uploads and saved path pastes still require approval.',
            buttons:['Cancel','Trust input only','Trust input and Codex command decisions'],defaultId:0,cancelId:0
          });
          if([1,2].includes(result) && owner===worker && paired && !viewOnly && auth.authorized())trust.start(arg,result===2);
          break;
        }
        case 'endTrust':if (!access?.timed) trust.end();break;
        case 'stop':stop();break;
        case 'emailCode':return auth.email(arg);
        case 'emailVerify':if(arg?.code)return auth.email(arg.email,arg.code);break;
        case 'register':return shell.openExternal('https://www.omni-x.co.in/register');
        case 'networkLogin':if(login)return shell.openExternal(login);break;
        case 'logout':stop();return auth.logout();
        case 'clear':files.clear();break;
        case 'open': return files.preview(arg);
        case 'rename': return files.rename(arg.file,arg.name);
        case 'delete': {
          const entry=files.checked(arg);
          const {response}=await dialog.showMessageBox(window,{type:'warning',buttons:['Cancel','Delete'],
            cancelId:0,defaultId:0,message:linux?'Move this file to Trash?':'Move this file to the Recycle Bin?',detail:arg});
          if(response!==1) return false;
          if(files.checked(arg)!==entry) throw Error('Receipt changed. Try again.');
          await files.remove(arg,file=>shell.trashItem(file));
          return true;
        }
        case 'copy':
        case 'reveal':{
          const entry=files.list().find(item=>item.file===arg);
          if(entry && op==='copy')clipboard.writeText(entry.file);
          if(entry && op==='reveal')shell.showItemInFolder(entry.file);
          break;
        }
        case 'share':{
          if(!canControl()||!Number.isInteger(arg)||arg<1024||arg>65535)throw Error('Choose a port between 1024 and 65535.');
          const current=worker;
          const host=await probe(arg,'127.0.0.1')?'127.0.0.1':await probe(arg,'::1')?'::1':null;
          if(!host||worker!==current||!canControl())throw Error('Start the local server first.');
          unshare();
          grant={port:arg,address:host,until:Date.now()+900000};
          expiry=setTimeout(unshare,900000);
          break;
        }
        case 'unshare':unshare();break;
        default:throw Error('Unknown mobile action.');
      }
    }
  };
}
module.exports={phoneHost};
