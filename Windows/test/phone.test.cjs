const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const tls = require('node:tls');
const {fork} = require('node:child_process');
const {EventEmitter, once} = require('node:events');
const {createInterface} = require('node:readline');
const {setImmediate:nextTurn, setTimeout:delay} = require('node:timers/promises');
const {start, cipher, identity, exporter} = require('../src/phone-transport.cjs');
const host = '127.0.0.1';
async function connect(port, key) {
  const s = tls.connect({host, port, ciphers: cipher, maxVersion:'TLSv1.2', minVersion:'TLSv1.2',
    pskCallback: () => ({identity, psk: key}), checkServerIdentity: () => undefined});
  s.on('error', () => {});
  try {
    await once(s,'secureConnect',{signal:AbortSignal.timeout(5000)});
    return s;
  } catch(error) {
    s.destroy();
    throw error;
  }
}
async function send(socket, operation, bytes, fields = {}) {
  const id = crypto.randomUUID();
  const lines = createInterface({input:socket, crlfDelay:Infinity});
  const finished = new AbortController();
  const signal = AbortSignal.any([finished.signal, AbortSignal.timeout(5000)]);
  try {
    socket.write(JSON.stringify({...fields, id, operation, bytes:bytes?.toString('base64')}) + '\n');
    const reply = Promise.race([
      once(lines,'line',{signal}),
      once(socket,'close',{signal}).then(() => { throw Error('Phone connection closed'); })
    ]);
    const [line] = await reply;
    const response = JSON.parse(line);
    assert.equal(response.id,id);
    return response;
  } finally {
    finished.abort();
    lines.close();
  }
}
test('pair, verify proof, restrict view-only, revoke', {timeout:8000}, async t => {
  let pin;
  const service = await start(host, async msg => {
    if (msg.type === 'approve') pin = msg.code;
    if (msg.type === 'request') return {sessions:[]};
    return {ok:true,viewOnly:true};
  }, () => {});
  t.after(service.stop);
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const invite = await connect(service.port,Buffer.from(service.key,'base64url'));
  const expected = exporter(invite,'pairing-confirmation',4).readUInt32BE() % 1000000;
  const result = await send(invite,'redeem', publicKey.export({type:'spki',format:'der'}).subarray(-65));
  assert.equal(Number(pin),expected);
  const device = await connect(result.pairingPort,Buffer.from(result.pairingKey,'base64'));
  const proof = crypto.sign('sha256',exporter(device,'device-proof',32),privateKey);
  assert.equal(result.computerName, undefined);
  const authentication = await send(device,'authenticate',proof);
  assert.equal(authentication.accepted,true);
  assert.equal(authentication.computerName,os.hostname().slice(0,120));
  assert.deepEqual((await send(device,'list')).sessions,[]);
  assert.ok((await send(device,'input', Buffer.from('x'))).error);
  const closed = once(device,'close');
  service.stop();
  await closed;
});

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {account} = require('../src/account.cjs');
const {phoneHost} = require('../src/phone-host.cjs');
const {terminalSessions} = require('../src/terminal.cjs');
const {uploads, quote} = require('../src/phone-files.cjs');

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'omux-test-')));
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

const nativeDesktop = {skip:!['win32','linux'].includes(process.platform), timeout:20000};
const windows = process.platform === 'win32';
const connectionClosed = error => error.message === 'Phone connection closed' || error.code === 'ECONNRESET';

async function waitFor(description, condition) {
  const deadline = performance.now() + 5000;
  do {
    const value = await condition();
    if (value) return value;
    await delay(25);
  } while (performance.now() < deadline);
  assert.fail('Timed out waiting for ' + description);
}

function echoMarker(label) {
  // Split the marker in the command so its PTY input echo cannot match the output.
  return windows ? `echo OMUX-PHONE-^${label}\r` : `echo OMUX-PHONE-''${label}\r`;
}

async function livePhoneFixture(t) {
  // Use the loopback test route independently of the runner's network interfaces.
  t.mock.method(os, 'networkInterfaces', () => ({}));
  const {Terminal} = require('@xterm/xterm');
  const desktop = new Terminal({allowProposedApi:true, cols:100, rows:28});
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'omux-phone-shell-')));
  const pane = {id:crypto.randomUUID(), workspaceID:crypto.randomUUID(), title:'Fixture shell',
    workspaceName:'Fixture project', profile:windows ? 'cmd' : 'bash', isRunning:true};
  const writes = [], approvals = [], sockets = new Set();
  const terminals = terminalSessions({isDestroyed:()=>false, send(event, id, data) {
    if (event === 'terminal:output' && id === pane.id) desktop.write(data);
  }});
  const write = terminals.write;
  terminals.write = (id, input) => { writes.push([id, input]); write(id, input); };
  let workerExit, pairingCode;
  const window = {isDestroyed:()=>false, isVisible:()=>true, isMinimized:()=>false, isFocused:()=>true,
    flashFrame() { approvals.at(-1)?.settled.resolve(); }};
  const dialog = {showMessageBox(_window, options) {
    if (!options.signal) {
      pairingCode = /\d{6}/.exec(options.message)?.[0];
      return Promise.resolve({response:1});
    }
    const choice = Promise.withResolvers(), settled = Promise.withResolvers();
    const aborted = once(options.signal, 'abort');
    approvals.push({options, choice, settled, aborted});
    return choice.promise;
  }};
  const server = phoneHost({window, dialog, userData:dir, terminals, folder:()=>dir},
    {app:{}, powerMonitor:new EventEmitter()}, {
      auth:{authorized:()=>true, state:()=>({}), stop() {}}, node:process.execPath, loopback:true,
      fork(...args) {
        const worker = fork(...args);
        workerExit = once(worker,'exit');
        return worker;
      }
    });
  t.after(async () => {
    server.stop();
    for (const approval of approvals) approval.choice.resolve({response:0});
    for (const socket of sockets) socket.destroy();
    await Promise.all([terminals.closeAll(), workerExit]);
    desktop.dispose();
    fs.rmSync(dir,{recursive:true,force:true});
  });

  function screen() {
    const buffer = desktop.buffer.active;
    return Array.from({length:desktop.rows},(_, row) =>
      buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? '');
  }
  async function dial(port, key) {
    const socket = await connect(port,key);
    sockets.add(socket);
    socket.once('close',() => sockets.delete(socket));
    return socket;
  }

  await terminals.start({...pane, cols:desktop.cols, rows:desktop.rows}, dir);
  write(pane.id, echoMarker('READY'));
  await waitFor('the disposable shell to report ready',() => screen().includes('OMUX-PHONE-READY'));
  await server.action('start',{address:host,mode:'control'});
  const link = await waitFor('the loopback pairing link',async () => (await server.action('state')).link);
  const invitation = new URL(link);
  const invite = await dial(Number(invitation.searchParams.get('port')),Buffer.from(invitation.hash.slice(1),'base64url'));
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const expected = exporter(invite,'pairing-confirmation',4).readUInt32BE() % 1000000;
  const route = await send(invite,'redeem',publicKey.export({type:'spki',format:'der'}).subarray(-65));
  assert.equal(pairingCode,String(expected).padStart(6,'0'));

  async function dialDevice() { return dial(route.pairingPort,Buffer.from(route.pairingKey,'base64')); }
  async function reconnect() {
    const socket = await dialDevice();
    const proof = crypto.sign('sha256',exporter(socket,'device-proof',32),privateKey);
    const reply = await send(socket,'authenticate',proof);
    assert.equal(reply.accepted,true);
    assert.equal(reply.viewOnly,false);
    return socket;
  }
  const device = await reconnect();
  await waitFor('desktop to mark the phone paired',async () => (await server.action('state')).paired);
  const publish = () => server.action('frames',[{...pane,lines:screen(),scrollback:[]}]);
  await publish();
  const input = (socket, command) => send(socket,'input',Buffer.from(command),{sessionID:pane.id});
  const approval = (index = 0) => waitFor('desktop approval dialog',() => approvals[index]);
  return {device, dialDevice, reconnect, server, terminals, pane, screen, publish, input, approval,
    approvals, writes, workerExit};
}

test('a paired phone lists a live shell and receives output from approved input', nativeDesktop, async t => {
  const f = await livePhoneFixture(t);
  const listed = await send(f.device,'list');
  assert.deepEqual(listed.sessions.map(({id,title,workspaceName}) => ({id,title,workspaceName})),[
    {id:f.pane.id,title:f.pane.title,workspaceName:f.pane.workspaceName}
  ]);
  const readScreen = () => send(f.device,'screen',undefined,{sessionID:f.pane.id});
  assert.ok((await readScreen()).screen.lines.includes('OMUX-PHONE-READY'));

  const command = echoMarker('APPROVED');
  const receipt = f.input(f.device,command);
  receipt.catch(() => {});
  const approval = await f.approval();
  assert.ok(approval.options.detail.includes(JSON.stringify(command)));
  assert.deepEqual(f.writes,[]);
  approval.choice.resolve({response:1});
  assert.equal((await receipt).accepted,true);
  assert.deepEqual(f.writes,[[f.pane.id,command]]);
  await waitFor('the approved command output in the desktop shell',() => f.screen().includes('OMUX-PHONE-APPROVED'));
  await f.publish();
  assert.ok((await readScreen()).screen.lines.includes('OMUX-PHONE-APPROVED'));
});

test('disconnect cancels pending phone input and reconnect does not replay it', nativeDesktop, async t => {
  const f = await livePhoneFixture(t);
  const rejected = assert.rejects(f.input(f.device,echoMarker('DISCONNECTED')),connectionClosed);
  const approval = await f.approval();
  f.device.destroy();
  await approval.aborted;
  approval.choice.resolve({response:1});
  await Promise.all([approval.settled.promise,rejected]);
  await nextTurn();

  const device = await f.reconnect();
  assert.deepEqual((await send(device,'list')).sessions.map(item => item.id),[f.pane.id]);
  assert.deepEqual(f.writes,[]);
  assert.ok(!f.screen().includes('OMUX-PHONE-DISCONNECTED'));
});

test('closing the selected terminal removes it and rejects further phone input', nativeDesktop, async t => {
  const f = await livePhoneFixture(t);
  f.terminals.close(f.pane.id);
  assert.deepEqual((await send(f.device,'list')).sessions,[]);
  assert.equal((await f.input(f.device,echoMarker('CLOSED'))).error,'Terminal unavailable');
  assert.deepEqual(f.approvals,[]);
  assert.deepEqual(f.writes,[]);
});

test('revoking Mobile Access closes the phone connection and cancels pending input', nativeDesktop, async t => {
  const f = await livePhoneFixture(t);
  const rejected = assert.rejects(f.input(f.device,echoMarker('REVOKED')),connectionClosed);
  const approval = await f.approval();
  await f.server.action('stop');
  await approval.aborted;
  approval.choice.resolve({response:1});
  await Promise.all([approval.settled.promise,rejected,f.workerExit]);
  await assert.rejects(f.dialDevice(),{code:'ECONNREFUSED'});
  const state = await f.server.action('state');
  assert.equal(state.active,false);
  assert.equal(state.paired,false);
  assert.equal(f.terminals.running(f.pane.id),true);
  assert.deepEqual(f.writes,[]);
});

test('only a matching browser callback signs in, quit retains the session and logout removes it', async t => {
  const dir = fixture(t);
  let url;
  const storage = { isEncryptionAvailable:()=>true,
    encryptString:s=>Buffer.from(s).reverse(), decryptString:b=>b.reverse().toString() };
  const open = () => account(dir,storage,{openExternal:value=>{url=new URL(value);}},
    {url:'https://example.invalid',publicKey:'test'},async () => ({ok:true,json:async()=>({
      refresh_token:'refresh',access_token:'access',expires_in:3600,user:{id:'test-user'}
    })}));
  const first=open();
  await first.login();
  await first.callback('app.omux.desktop://auth/callback/wrong?code=ignored');
  assert.equal(first.state().name,undefined);
  await first.callback(url.searchParams.get('redirect_to')+'?code=ok');
  await first.finish();
  first.stop();
  const second=open();
  assert.equal(second.state().name,'test-user');
  await second.logout();
  second.stop();
  const third=open();
  assert.equal(third.state().name,undefined);
  third.stop();
});

test('uploads reject Windows device names and traversal, preserve duplicates and restore only permanent receipts',t=>{
  const dir=fixture(t);
  const session={id:'pane',profile:'cmd',directory:dir};
  let input;
  const files=uploads(dir,(_,text)=>{input=text;return true;});
  const start={operation:'attachmentStart',attachmentName:'image 1.png',uploadFolder:'',uploadConflict:'keepBoth',pasteUpload:true};
  const send=req=>files.receive('phone',req,session);
  for(const attachmentName of ['NUL.txt','a:ads','../escape','trailing.'])assert.ok(send({...start,attachmentName}).error);
  assert.ok(send({...start,uploadFolder:'..'}).error);
  function upload(req) {
    assert.deepEqual(send(req),{});
    assert.deepEqual(send({operation:'attachmentChunk',bytes:'YWJj'}),{});
    return send({operation:'attachmentFinish'});
  }
  const one=upload(start);
  assert.equal(input,'"'+one.uploadedPath+'" ');
  assert.equal(fs.readFileSync(one.uploadedPath,'utf8'),'abc');
  assert.equal(upload(start).uploadedName,'image 1 (1).png');
  const temp=upload({...start,uploadFolder:null});
  assert.ok(fs.existsSync(temp.uploadedPath));
  files.stop();
  assert.ok(!fs.existsSync(temp.uploadedPath));
  const restored=uploads(dir,()=>false);
  assert.equal(restored.list().length,2);
  restored.clear();
  assert.ok(fs.existsSync(one.uploadedPath));
  assert.equal(quote("it's.png",'powershell'),"'it''s.png' ");
  assert.equal(quote('%PATH%','cmd'),null);
});

test('receipt preview, rename and trash are scoped to a saved file and survive reopening',async t=>{
  const dir=fixture(t);
  const files=uploads(dir,()=>true);
  const session={id:'id',profile:'cmd',directory:dir};
  const send=req=>files.receive('transfer',req,session);
  function upload(uploadFolder){
    send({operation:'attachmentStart',attachmentName:'file.png',uploadFolder});
    send({operation:'attachmentChunk',bytes:'YWJj'});
    return send({operation:'attachmentFinish'}).uploadedPath;
  }
  const file=upload('');
  assert.equal((await files.preview(file)).bytes.toString(),'abc');
  await assert.rejects(files.preview(path.join(dir,'received.json')));
  for(const name of ['../escape','NUL','received.json'])assert.throws(()=>files.rename(file,name));
  files.rename(file,'new name.png');
  const reopened=uploads(dir,()=>false);
  const renamed=path.join(dir,'new name.png');
  assert.equal(reopened.list()[0].file,renamed);
  await assert.rejects(reopened.remove(renamed,async()=>{throw Error('cancelled');}));
  assert.equal(reopened.list().length,1);
  await reopened.remove(renamed,async f=>fs.renameSync(f,file));
  assert.equal(uploads(dir,()=>false).list().length,0);
  fs.unlinkSync(file);
  upload('');
  fs.renameSync(file,renamed);
  fs.writeFileSync(file,'replacement');
  await assert.rejects(files.remove(file,async()=>assert.fail('must refuse replacement')));
  assert.equal(fs.readFileSync(file,'utf8'),'replacement');
  const temp=upload(null);
  files.rename(temp,'short.png');
  const temporary=files.list()[0].file;
  assert.ok(fs.existsSync(temporary));
  files.stop();
  assert.ok(!fs.existsSync(temporary));
});

test('a receipt stays on disk until the user explicitly approves the trash dialog', async t=>{
  const dir=fixture(t);
  const file=path.join(dir,'image.png');
  fs.writeFileSync(file,'abc');
  fs.writeFileSync(path.join(dir,'received.json'),JSON.stringify([{file,time:Date.now()}]));
  let response=0;
  const {phoneHost}=require('../src/phone-host.cjs');
  const host=phoneHost({userData:dir,dialog:{showMessageBox:async(_,opts)=>{
    assert.equal(opts.detail,file);
    assert.equal(opts.defaultId,0);
    assert.equal(opts.cancelId,0);
    return {response};
  }}},{app:{},powerMonitor:new (require('node:events').EventEmitter)(),
    shell:{trashItem:async f=>fs.renameSync(f,path.join(dir,'trash'))}});
  t.after(()=>host.stop());
  assert.equal(await host.action('delete',file),false);
  assert.ok(fs.existsSync(file));
  response=1;
  assert.equal(await host.action('delete',file),true);
  assert.ok(!fs.existsSync(file));
  assert.equal(uploads(dir,()=>false).list().length,0);
});

test('paired phone opens only the current Codex question during trusted access', {timeout:15000}, async t => {
  t.mock.method(os, 'networkInterfaces', () => ({}));
  const dir=fixture(t), writes=[];
  let trustChoice=1;
  fs.writeFileSync(path.join(dir,'account.bin'), JSON.stringify({user:'fixture',access:'fixture',expires:Date.now()+3600000}));
  const {phoneHost}=require('../src/phone-host.cjs');
  const desktop=phoneHost({
    userData:dir, folder:()=>dir, terminals:{instance:id=>id==='pane'?id:null,running:id=>id==='pane',write:(_,text)=>writes.push(text)},
    window:{isFocused:()=>true,isDestroyed:()=>false,isMinimized:()=>false,isVisible:()=>true,flashFrame(){}},
    dialog:{showMessageBox:async(_,opts)=>({response:opts.message.startsWith('Does your phone') || opts.detail.includes('Action attachmentStart') ? 1 : 0}),
      showMessageBoxSync:()=>trustChoice}
  },{app:{},powerMonitor:new (require('node:events').EventEmitter)(),
    safeStorage:{decryptString:b=>b.toString(),isEncryptionAvailable:()=>true}},
  {node:process.execPath,loopback:true});
  t.after(()=>desktop.stop());
  await desktop.action('start',{address:host,mode:'control'});
  let link;
  for(let i=0;i<200 && !link;i++){
    await new Promise(resolve=>setTimeout(resolve,20));
    link=(await desktop.action('state')).link;
  }
  const url=new URL(link);
  const invite=await connect(Number(url.searchParams.get('port')),Buffer.from(url.hash.slice(1),'base64url'));
  t.after(()=>invite.destroy());
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const result=await send(invite,'redeem',publicKey.export({type:'spki',format:'der'}).subarray(-65));
  const device=await connect(result.pairingPort,Buffer.from(result.pairingKey,'base64'));
  t.after(()=>device.destroy());
  await send(device,'authenticate',crypto.sign('sha256',exporter(device,'device-proof',32),privateKey));
  await desktop.action('frames',[{id:'pane',workspaceID:'workspace',isRunning:true,lines:[]}]);
  const status=async value=>{
    await desktop.observeOutput('pane','\x1b]7501;'+value+'\x07');
  };
  await desktop.observeOutput('pane','\x1b]7501;state=working:app=codex\x07');
  await desktop.observeOutput('pane','\x1b]0;[!] Action Required | Codex\x07');
  const attentionID=(await send(device,'list')).sessions[0].attentionID;
  assert.ok(attentionID);
  const input=(text,trustedSession)=>send(device,'input',Buffer.from(text),{sessionID:'pane',attentionID,trustedSession});
  const open='\x1b[1;2D';
  assert.match((await input(open)).error,/approval denied/);
  await desktop.action('trust',15);
  const grant=(await send(device,'list')).trustedSession;
  for(const key of [open,'\x1b[B','\r']) assert.ok((await input(key,grant)).accepted);
  assert.ok((await input('Green',grant.toUpperCase())).accepted);
  const upload=operation=>send(device,operation,undefined,{sessionID:'pane',attachmentName:'a.txt',uploadFolder:''});
  const staged=()=>fs.readdirSync(dir).filter(name=>name.startsWith('.omux-'));
  assert.equal((await upload('attachmentStart')).error,undefined);
  assert.equal(staged().length,1);
  // No renderer flush or selection release occurs before this request.
  const changed=status('state=blocked:app=codex:kind=permission');
  assert.ok((await input(open,grant)).error);
  await changed;
  assert.equal((await upload('attachmentCancel')).error,undefined);
  assert.equal(staged().length,0);
  assert.ok((await input('\r',grant)).error);
  await status('state=clear');
  assert.ok((await input(open,grant)).error);
  assert.deepEqual(writes,[open,'\x1b[B','\r','Green']);
  await status('state=blocked:app=codex:kind=permission');
  const command=text=>desktop.observeOutput('pane','\x1b[2J\x1b[H'+[
    'Would you like to run the following command?', '$ '+text, '› 1. Yes, proceed (y)',
    '2. No, and tell Codex what to do differently (esc)', 'Press enter to confirm or esc to cancel'
  ].join('\r\n'));
  await command('git status');
  assert.equal((await send(device,'list')).sessions[0].commandPermissionReview,undefined);
  await desktop.action('endTrust');
  trustChoice=2;
  await desktop.action('trust',15);
  const pending=await send(device,'list');
  assert.equal(pending.supportsReview,true);
  const decide=async list=>{
    const session=list.sessions[0];
    device.write(JSON.stringify({id:'4',operation:'commandPermission',sessionID:'pane',
      attentionID:session.attentionID,trustedSession:list.trustedSession,
      approvalToken:session.commandPermissionReview.token,approveCommand:true})+'\n');
    return JSON.parse((await once(device,'data'))[0]);
  };
  await command('git diff');
  assert.ok((await decide(pending)).error);
  const updated=await send(device,'list');
  assert.equal((await decide(updated)).accepted,true);
  assert.ok((await decide(updated)).error);
  assert.deepEqual(writes,[open,'\x1b[B','\r','Green','y']);
});

test('an authenticated reconnect restores the same timed grant and only live sockets count', {timeout:10000}, async t=>{
  const dir=fixture(t);
  const {phoneHost}=require('../src/phone-host.cjs');
  const desktop=phoneHost({
    userData:dir,folder:()=>dir,terminals:{running:()=>true},
    layout:()=>({active:'project',tabs:[{id:'project',tree:{id:'shell'}}]}),
    window:{isFocused:()=>true},dialog:{showMessageBox:async()=>({response:1})}
  },{app:{},powerMonitor:new (require('node:events').EventEmitter)()},
  {auth:{authorized:()=>true,state:()=>({}),stop(){}},node:process.execPath,loopback:true});
  t.after(()=>desktop.stop());
  await desktop.action('start',{address:host,mode:'strict',minutes:480,workspaceID:'project'});
  const waitFor=async predicate=>{
    for(let i=0;i<200;i++){
      const state=await desktop.action('state');
      if(predicate(state))return state;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.fail('mobile connection state did not settle');
  };
  const url=new URL((await waitFor(s=>s.link)).link);
  const invite=await connect(Number(url.searchParams.get('port')),Buffer.from(url.hash.slice(1),'base64url'));
  t.after(()=>invite.destroy());
  const {publicKey,privateKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const result=await send(invite,'redeem',publicKey.export({type:'spki',format:'der'}).subarray(-65));
  const reconnect=async()=>{
    const socket=await connect(result.pairingPort,Buffer.from(result.pairingKey,'base64'));
    t.after(()=>socket.destroy());
    const reply=await send(socket,'authenticate',crypto.sign('sha256',exporter(socket,'device-proof',32),privateKey));
    assert.equal(reply.computerName,os.hostname().slice(0,120));
    return socket;
  };
  const first=await reconnect();
  const initial=await waitFor(s=>s.connected);
  const grant=(await send(first,'list')).trustedSession;
  assert.ok(grant);
  first.destroy();
  assert.equal((await waitFor(s=>!s.connected)).paired,true);
  const second=await reconnect();
  assert.equal((await waitFor(s=>s.connected)).trustedUntil,initial.trustedUntil);
  assert.equal((await send(second,'list')).trustedSession,grant);
  await desktop.action('endControl');
  const last=await send(second,'list');
  assert.equal(last.viewOnly,true);
  assert.equal(last.trustedSession,undefined);
});

test('authenticated computer labels fit Android without splitting a surrogate pair',()=>{
  const {computerName}=require('../src/phone-transport.cjs');
  const prefix='a'.repeat(119);
  assert.equal(computerName(prefix+'😀'),prefix);
  assert.equal(computerName('😀'.repeat(61)),'😀'.repeat(60));
  assert.equal(computerName(' \r\n\u202e'),'Computer');
  assert.equal(computerName(' Work\u2028station '),'Workstation');
});
