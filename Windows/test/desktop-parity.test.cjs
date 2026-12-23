const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {approvalGate} = require('../src/mobile-review.cjs');
const {timeoutFor} = require('../src/phone-transport.cjs');
const {account,workLink} = require('../src/account.cjs');
const {freshWorkspace,validateWorkspace} = require('../src/workspace.cjs');
const id = 'f17e2fd0-4dc2-4eb8-9961-f5ffc551255c';

function fixture(showMessageBox,ms) {
  const calls=[];
  const window={isDestroyed:()=>false,isVisible:()=>false,isMinimized:()=>true,isFocused:()=>false,
    show:()=>calls.push('show'),restore:()=>calls.push('restore'),flashFrame:v=>calls.push(v)};
  return {gate:approvalGate(window,{showMessageBox},ms),calls};
}
test('background approval restores hidden window, defaults to deny and allows only explicit choice',async()=>{
  for(const response of [0,1,-1]){
    const {gate,calls}=fixture(async(_,options)=>{
      assert.equal(options.cancelId,0);
      assert.equal(options.defaultId,0);
      return {response};
    });
    assert.equal(await gate.ask('device','command'),response===1);
    assert.deepEqual(calls,['restore','show',true,false]);
  }
});
test('pending decision cannot be reused after disconnect or superseded by another device',async()=>{
  const deferred=Promise.withResolvers();
  const {gate}=fixture(()=>deferred.promise);
  const first=gate.ask('a','test');
  assert.equal(await gate.ask('b','second'),false);
  gate.cancel('a');
  deferred.resolve({response:1});
  assert.equal(await first,false);
});
test('late decision is denied and transport waits longer than the dialog',async()=>{
  const {gate}=fixture(async()=>{await new Promise(resolve=>setTimeout(resolve,15));return {response:1};},5);
  assert.equal(await gate.ask('a','test'),false);
  for(const operation of ['input','attachmentStart','pasteReceived'])
    assert.ok(timeoutFor({type:'request',request:{operation}})>90000);
  assert.equal(timeoutFor({type:'request',request:{operation:'screen'}}),8000);
});
test('only trusted work destinations and task links persist',()=>{
  const workspace=freshWorkspace(null);
  const tab=workspace.tabs[0];
  tab.workLink=workLink({kind:'Tasks',id});
  assert.equal(validateWorkspace(workspace,null).tabs[0].workLink,tab.workLink);
  tab.workLink='file:///etc';
  assert.equal(validateWorkspace(workspace,null).tabs[0].workLink,undefined);
  for(const kind of ['Tasks','Initiatives','Decisions']){
    assert.equal(workLink({kind,id}),'https://www.omni-x.co.in/'+kind.toLowerCase()+'?id='+id);
    assert.throws(()=>workLink({kind,id:id+'/other'}));
  }
  assert.throws(()=>workLink({kind:'GitHub',id:'https://github.com.evil/a/b/issues/1'}));
});
test('work requests stay scoped, never follow redirects and never expose credentials',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omux-work-'));
  const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
  const client=account(dir,safe,{}, {url:'https://example.test'},async(url,options)=>{
    if(url.endsWith('/verify'))return Response.json({access_token:'fixture-secret',refresh_token:'refresh',expires_in:600,user:{id}});
    assert.equal(url,'https://api.omni-x.co.in/workspaces/'+id+'/tasks');
    assert.equal(options.redirect,'error');
    assert.equal(options.headers.Authorization,'Bearer fixture-secret');
    return Response.json([{id,workspace_id:id,title:'One',owner_user_id:id,secret:'fixture-secret'},{id,workspace_id:'other'}]);
  });
  t.after(()=>{client.stop();fs.rmSync(dir,{recursive:true,force:true});});
  await assert.rejects(client.work({kind:'Tasks',id}));
  await client.email('test@example.test','123456');
  const data=await client.work({kind:'Tasks',id});
  assert.equal(data.length,1);
  assert.equal(data[0].mine,true);
  assert.ok(!JSON.stringify(data).includes('fixture-secret'));
  await assert.rejects(client.work({kind:'Tasks',id:'../other'}));
});

test('Omux account links match the project UUID and synced issue workspace',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'omux-links-'));
  const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
  const projectID=require('node:crypto').randomUUID();
  const issue=require('node:crypto').randomUUID();
  const client=account(dir,safe,{}, {url:'https://example.test'},async(url,options)=>{
    if(url.endsWith('/verify'))return Response.json({access_token:'token',refresh_token:'refresh',expires_in:600,user:{id}});
    assert.equal(options.redirect,'error');
    if(url.endsWith('/omux/links'))return Response.json([{project_id:projectID,workspace_id:id,active:true,task_ids:[],issue_ids:[issue],private:'omit'}]);
    if(url.endsWith('/omux/links/'+projectID)){
      assert.equal(options.method,'POST');
      assert.deepEqual(JSON.parse(options.body),{workspace_id:id,previous_id:id,kind:'GitHub',item_id:issue,assigned:true});
      return Response.json({project_id:projectID,workspace_id:id});
    }
    assert.equal(url,'https://api.omni-x.co.in/integrations/github/issues?workspace_id='+id);
    const row={id:issue,workspace_id:id,repository_full_name:'a/b',issue_number:2,title:'Example'};
    return Response.json([row,{...row,workspace_id:projectID},{...row,repository_full_name:'a/b/other'}]);
  });
  t.after(()=>{client.stop();fs.rmSync(dir,{recursive:true,force:true});});
  await client.email('test@example.test','123456');
  assert.deepEqual(await client.work({kind:'Links'}),[{project:projectID,space:id,active:true,Tasks:[],GitHub:[issue]}]);
  const rows=await client.work({kind:'GitHub',id});
  assert.equal(rows.length,1);
  assert.equal(rows[0].url,'https://github.com/a/b/issues/2');
  const change={kind:'Link',projectID,id,previous:id,item:issue,source:'GitHub',assigned:true};
  assert.equal(await client.work(change),true);
  await assert.rejects(client.work({...change,projectID:'../invalid'}));
  await assert.rejects(client.work({...change,previous:issue}));
});
