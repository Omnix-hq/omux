'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter,once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {phoneHost} = require('../src/phone-host.cjs');
const {timedAccess} = require('../src/mobile-review.cjs');
const {account} = require('../src/account.cjs');
const {visibleApproval} = require('../src/codex-status.js');

function fixture(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'omux-modes-')));
  const worker=new EventEmitter(), powerMonitor=new EventEmitter(), writes=[];
  worker.kill=()=>{};
  worker.send=msg=>worker.emit('reply',msg.response);
  const layout={active:'first',tabs:[
    {id:'first',name:'First',tree:{axis:'columns',first:{id:'one'},second:{id:'two'}}},
    {id:'second',name:'Second',tree:{id:'three'}}
  ]};
  const auth={
    authorized:()=>true, owner:()=>1, state:()=>({name:'test@example.org'}),stop(){},
    email:async address=>assert.equal(address,'test@example.org'),
    verifyControl:async code=>code==='123456'
  };
  let elapsed=0;
  const trust=timedAccess(()=>Date.now()+elapsed,()=>performance.now()+elapsed);
  const webContents=new EventEmitter();
  webContents.isDestroyed=()=>false;
  webContents.send=(name,msg)=>webContents.emit(name,msg);
  const desktop=phoneHost({
    userData:dir,layout:()=>layout,folder:()=>dir,
    terminals:{running:()=>true,instance:id=>id,write:(...args)=>writes.push(args)},
    window:{isFocused:()=>true,webContents},dialog:{showMessageBox(){assert.fail('unexpected desktop approval');}}
  },{app:{},powerMonitor},{trust,auth,node:process.execPath,loopback:true,fork:()=>worker});
  t.after(()=>{desktop.stop();fs.rmSync(dir,{recursive:true,force:true});});
  const action=desktop.action;
  const event=msg=>worker.emit('message',msg);
  async function request(operation,params={}) {
    const reply=once(worker,'reply');
    event({id:'req',type:'request',connection:'phone',request:{operation,...params}});
    return (await reply)[0];
  }
  async function pair(settings={}) {
    await action('start',{address:'127.0.0.1',workspaceID:'first',minutes:60,mode:'strict',...settings});
    event({paired:true});
    event({authenticated:'phone'});
    await action('frames',['one','two','three'].map(id=>({id,isRunning:true,lines:[id],
      workspaceID:id==='three'?'second':'first',profile:'bash'})));
  }
  return {request,action,pair,event,writes,auth,layout,powerMonitor,desktop,dir,webContents,advance:min=>{elapsed+=min*60000;}};
}

const input={sessionID:'one',bytes:Buffer.from('pwd\r').toString('base64')};

test('a scoped invitation includes split panes, never follows focus or a moved pane',async t=>{
  const {request,action,pair,layout}=fixture(t);
  await assert.rejects(pair({workspaceID:'second'}),/Workspace changed/);
  await pair();
  layout.active='second';
  const list=await request('list');
  assert.deepEqual(list.sessions.map(s=>s.id),['one','two']);
  assert.ok((await request('screen',{sessionID:'three'})).error);
  assert.ok((await request('input',{...input,sessionID:'three',trustedSession:list.trustedSession})).error);
  await assert.rejects(action('share-work',{workspace:'second',kind:'Changes'}));
  layout.tabs[0].tree={id:'one'};
  assert.ok((await request('screen',{sessionID:'two'})).error);
  await action('frames',[{id:'three',workspaceID:'first'}]);
  assert.deepEqual((await request('list')).sessions,[]);
});

test('Strict Mode pauses writes, rotates the grant on verification and preserves the original expiry',async t=>{
  const {pair,request,action,writes,advance,event,dir}=fixture(t);
  await pair();
  const initial=await request('list');
  const token=initial.trustedSession;
  const end=(await action('state')).trustedUntil;
  assert.ok((await request('input',input)).error);
  assert.ok((await request('input',{...input,trustedSession:token})).accepted);
  assert.deepEqual(writes,[['one','pwd\r']]);
  assert.equal((await request('attachmentStart',{sessionID:'one',trustedSession:token,
    attachmentName:'test.txt',uploadFolder:''})).error,undefined);
  advance(15);
  event({closed:'phone'});
  assert.equal((await action('state')).connected,false);
  assert.equal((await action('state')).paired,true);
  event({authenticated:'phone'});
  assert.equal((await action('state')).connected,true);
  assert.equal((await request('list')).trustedSession,token);
  advance(15);
  const paused=await request('list');
  assert.equal(paused.viewOnly,true);
  assert.equal(paused.trustedSession,undefined);
  assert.match(paused.accessNotice,/Verify Strict/);
  assert.ok(paused.sessions.every(s=>!s.supportsWorkspaceUploads && !s.supportsAttachments));
  for (const op of ['input','pasteReceived','reviewProposal','attachmentChunk','attachmentFinish','commandPermission']) {
    assert.ok((await request(op,{...input,trustedSession:token})).error);
  }
  assert.ok(!fs.readdirSync(dir).some(name=>name.startsWith('.omux-')));
  await assert.rejects(action('verifyControl','123456'));
  await action('sendCheck');
  await assert.rejects(action('verifyControl','000000'));
  assert.equal((await request('list')).viewOnly,true);
  await action('verifyControl','123456');
  const refreshed=(await request('list')).trustedSession;
  assert.ok(refreshed && refreshed!==token);
  assert.equal((await action('state')).trustedUntil,end);
  assert.ok((await request('input',{...input,trustedSession:token})).error);
  assert.ok((await request('input',{...input,trustedSession:refreshed})).accepted);
  advance(30);
  assert.equal((await request('list')).viewOnly,true);
  await action('sendCheck');
  await action('verifyControl','123456');
  assert.ok((await request('list')).trustedSession);
  await action('endControl');
  assert.equal((await request('list')).viewOnly,true);
});

test('Approve Mode validates custom durations and does not interrupt the session at 30 minutes',async t=>{
  const {pair,request,action,advance,powerMonitor}=fixture(t);
  for (const minutes of [0,-1,1441,2.5,NaN,'480']) await assert.rejects(pair({minutes}),/duration/);
  await pair({mode:'approve',minutes:607,currentOnly:false});
  const list=await request('list');
  assert.equal(list.sessions.length,3);
  advance(606);
  assert.equal((await request('list')).trustedSession,list.trustedSession);
  advance(1);
  assert.equal((await request('list')).viewOnly,true);
  powerMonitor.emit('lock-screen');
  assert.equal((await action('state')).active,false);
});

test('View Only cannot acquire control, and account switches end pairing',async t=>{
  const {pair,request,action,auth}=fixture(t);
  await pair({mode:'view',agentApprovals:true});
  assert.equal((await request('list')).viewOnly,true);
  assert.ok((await request('input',input)).error);
  await assert.rejects(action('sendCheck'));
  await assert.rejects(action('trust',60));
  auth.owner=()=>2;
  assert.ok((await request('list')).error);
  assert.equal((await action('state')).paired,false);
});

const prompt=['Would you like to run the following command?','$ npm test','› 1. Yes, proceed (y)',
  '2. No, and tell Codex what to do differently (esc)','Press enter to confirm or esc to cancel'];
test('a title and visible prompt can flag the sidebar but cannot grant a phone decision',async t=>{
  const {desktop,request,pair}=fixture(t);
  assert.equal(visibleApproval(prompt),true);
  assert.equal(visibleApproval(prompt.slice(0,-1)),false);
  assert.equal(visibleApproval([...prompt,'finished']),false);
  await pair({agentApprovals:true});
  await desktop.observeOutput('one','\x1b]0;[ . ] Action Required | Codex\x07'+prompt.join('\r\n'));
  const list=await request('list');
  assert.equal(list.sessions[0].requiresMacReview,true);
  assert.equal(list.sessions[0].canApproveCodexPermission,undefined);
  assert.ok((await request('input',{...input,trustedSession:list.trustedSession})).error);
});

for (const enabled of [false,true]) test('timed command approvals with opt-in '+enabled,async t=>{
  const {desktop,request,pair,writes}=fixture(t);
  await pair({mode:'approve',agentApprovals:enabled});
  desktop.resizeTerminal('one',100,30);
  await desktop.observeOutput('one','\x1b]7501;state=blocked:app=codex:kind=permission\x07'+prompt.join('\r\n'));
  const list=await request('list'), pane=list.sessions[0];
  assert.equal(!!pane.canApproveCodexPermission,enabled);
  const decision={sessionID:'one',attentionID:pane.attentionID,trustedSession:list.trustedSession,
    approvalToken:pane.commandPermissionReview?.token,approveCommand:true};
  assert.ok((await request('input',{...decision,bytes:'eQ=='})).error);
  assert.equal(!!(await request('commandPermission',decision)).accepted,enabled);
  assert.ok((await request('commandPermission',decision)).error);
  assert.deepEqual(writes,enabled?[['one','y']]:[]);
});

test('desktop verification rejects a failed code or a different account without replacing sign-in', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omux-check-'));
  fs.writeFileSync(path.join(dir,'account.bin'),JSON.stringify({name:'test@example.org',user:'person',access:'a',expires:Date.now()+3600000}));
  const auth=account(dir,{isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',
    decryptString:bytes=>bytes.toString(),encryptString:text=>Buffer.from(text)},{},
    {url:'https://example.invalid',publicKey:'test'},async (_,opt)=>{
      const req=JSON.parse(opt.body);
      if (req.token==='222222') throw Error('Offline');
      return req.token==='000000'?Response.json({}, {status:400}):Response.json({
        access_token:'new',refresh_token:'r',expires_in:3600,user:{id:req.token==='111111'?'other':'person',email:req.email}});
    });
  t.after(()=>{auth.stop();fs.rmSync(dir,{recursive:true,force:true});});
  assert.equal(await auth.verifyControl('000000'),false);
  assert.equal(await auth.verifyControl('111111'),false);
  assert.equal(await auth.verifyControl('222222'),false);
  assert.equal(auth.owner(),'person');
  assert.equal(auth.authorized(),true);
  assert.equal(await auth.verifyControl('123456'),true);
});

test('turning off agent approvals invalidates outstanding command receipts across re-enabling',async t=>{
  const {desktop,request,pair,action,writes}=fixture(t);
  await pair({mode:'strict',agentApprovals:true});
  await desktop.observeOutput('one','\x1b]7501;state=blocked:app=codex:kind=permission\x07'+prompt.join('\r\n'));
  const list=await request('list'), pane=list.sessions[0];
  const decision={sessionID:'one',attentionID:pane.attentionID,trustedSession:list.trustedSession,
    approvalToken:pane.commandPermissionReview.token,approveCommand:true};
  await action('agentApprovals',false);
  await action('agentApprovals',true);
  assert.ok((await request('commandPermission',decision)).error);
  assert.deepEqual(writes,[]);
  await action('endControl');
  await action('sendCheck');
  await action('verifyControl','123456');
  assert.equal((await action('state')).commandTrust,false);
});

test('only ordinary timed input accepts long UTF-8 drafts up to 64 KiB', async t=>{
  const {pair,request,writes}=fixture(t);
  await pair();
  const {trustedSession}=await request('list');
  const send=text=>request('input',{...input,trustedSession,bytes:Buffer.from(text).toString('base64')});
  const draft='👋'.repeat(16384);
  assert.ok((await send(draft)).accepted);
  assert.ok((await send(draft+'x')).error);
  assert.ok((await send([0xff])).error);
  assert.deepEqual(writes,[['one',draft]]);
});

test('renderer replies are bound to a live pane and are rechecked after asynchronous capture',async t=>{
  const {pair,request,webContents,action,layout}=fixture(t);
  await pair({mode:'view'});
  let calls=0;
  webContents.on('terminal:phone-screen',({ticket,options,id})=>{
    calls++;
    assert.equal(id,'one');
    assert.equal(options.styled,true);
    if (calls===2) layout.tabs[0].tree={id:'two'};
    action('screen-result',{ticket,frame:{lines:['visible']}});
  });
  const read=sessionID=>request('screen',{sessionID,includeAppearance:true});
  assert.ok((await read('three')).error);
  assert.deepEqual((await read('one')).screen.lines,['visible']);
  assert.ok((await read('one')).error);
  assert.equal(calls,2);
});

test('a failed checkpoint save preserves both the login and the paused pairing',async t=>{
  const {auth,action,pair,request,advance,dir}=fixture(t);
  const file=path.join(dir,'account.bin');
  const original=JSON.stringify({name:'test@example.org',user:'person',access:'original',expires:Date.now()+3600000});
  fs.writeFileSync(file,original);
  let fail=true;
  const login=account(dir,{isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',
    decryptString:bytes=>bytes.toString(),encryptString:text=>{
      if (fail) throw Error('Storage unavailable');
      return Buffer.from(text);
    }},{},{url:'https://example.invalid',publicKey:'test'},async url=>url.endsWith('/otp')
      ? Response.json({}) : Response.json({access_token:'new',refresh_token:'r',expires_in:3600,
        user:{id:'person',email:'updated@example.org'}}));
  Object.assign(auth,login);
  await pair();
  advance(30);
  await action('sendCheck');
  await assert.rejects(action('verifyControl','123456'),/Verification failed/);
  const paused=await action('state');
  assert.ok(paused.paired && paused.paused && paused.viewOnly);
  assert.equal(paused.account.name,'test@example.org');
  assert.equal(paused.account.issue,'');
  assert.equal((await request('list')).trustedSession,undefined);
  fail=false;
  await login.finish();
  assert.equal(fs.readFileSync(file,'utf8'),original);
  await action('sendCheck');
  await action('verifyControl','123456');
  assert.equal((await action('state')).viewOnly,false);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).access,'new');
});

test('narrow terminal soft wraps keep a title-only approval local and visible',async t=>{
  const {Terminal}=require('@xterm/xterm');
  const {promptRows}=require('../src/codex-status.js');
  const terminal=new Terminal({cols:25,rows:22});
  t.after(()=>terminal.dispose());
  const text='\x1b]0;[ . ] Action Required | Codex\x07'+prompt.join('\r\n');
  await new Promise(resolve=>terminal.write(text,resolve));
  assert.ok(visibleApproval(promptRows(terminal)));
  const {desktop,request,pair}=fixture(t);
  await pair({agentApprovals:true});
  desktop.resizeTerminal('one',25,22);
  await desktop.observeOutput('one',text);
  const list=await request('list');
  assert.equal(list.sessions[0].requiresMacReview,true);
  assert.equal(list.sessions[0].canApproveCodexPermission,undefined);
  assert.ok((await request('input',{...input,trustedSession:list.trustedSession})).error);
});
