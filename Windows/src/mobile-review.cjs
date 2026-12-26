'use strict';

const {codexStatus} = require('./codex-status.js');

function currentQuestion(req, session) {
  return req.operation === 'input' && session.isRunning && !session.requiresMacReview &&
    session.activity === 'blocked' && session.codexAction === 'question' &&
    !!session.attentionID && req.attentionID === session.attentionID;
}

// Terminal input is a byte stream. Even an innocuous fragment can execute
// previous input, so never treat a command prefix as authorization.
function reviewText(req, session) {
  let text;
  switch (req.operation) {
    case 'input': {
      if ((req.attentionID != null || session.attentionID) && !currentQuestion(req, session)) return null;
      if(typeof req.bytes!=='string'||req.bytes.length>2048)return null;
      const raw=Buffer.from(req.bytes,'base64');
      if(!raw.length || raw.toString('base64')!==req.bytes) return null;
      try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw); } catch { return null; }
      break;
    }
    case 'pasteReceived': text=req.uploadedPath; break;
    case 'attachmentStart':
      if(req.uploadConflict==='replace' || typeof req.attachmentName!=='string') return null;
      text=(req.uploadFolder ?? '[temporary]')+'/'+req.attachmentName+
        (req.uploadFolder==null || req.pasteUpload===true?' (paste path)':'');
      break;
    default: return null;
  }
  if(typeof text!=='string' || !text || text.length>512 ||
     /[\p{Cf}\p{Zl}\p{Zp}\x00-\x08\x0b\x0c\x0e-\x1a\x1c-\x1f\x7f-\x9f]/u.test(text)) return null;
  if(text.includes('\x1b') && !/^\x1b(\[[ABCD])?$/.test(text) &&
     !(currentQuestion(req, session) && ['\x1b[1;2D','\x1b[Z'].includes(text))) return null;
  if(/[\r\n]/.test(text.slice(0,-1))) return null;
  return 'Terminal '+session.id+'\nFolder '+JSON.stringify(session.directory)+'\nAction '+req.operation+'\n'+JSON.stringify(text);
}
module.exports={reviewText,codexStatus};

// One authenticated pairing per desktop worker. Never persist grants.
function timedAccess(now=Date.now, ticks=()=>performance.now()) {
  let grant;
  function session() {
    if (grant && (now() >= grant.until || ticks() >= grant.deadline)) grant=null;
    if (grant && (now() >= grant.checkAt || ticks() >= grant.checkTick)) grant.paused=true;
    return grant;
  }
  function active() {
    return session()?.paused ? null : grant;
  }
  function renew() {
    grant.id=require('node:crypto').randomUUID();
    grant.paused=false;
    const interval=30*60000;
    const check=grant.strict && now()+interval < grant.until && ticks()+interval < grant.deadline;
    grant.checkAt=check ? now()+interval : undefined;
    grant.checkTick=check ? ticks()+interval : undefined;
  }
  return {
    session,
    verify(id) {
      if (!session()?.paused || grant.id!==id) return false;
      renew();
      return true;
    },
    start(minutes,commands=false,strict=false) {
      if (!Number.isInteger(minutes) || minutes<1 || minutes>1440) throw Error('Invalid duration');
      const ms=minutes*60000;
      grant={commands,strict,until:now()+ms,deadline:ticks()+ms};
      renew();
    },
    end(){grant=null;},
    active,
    permits(req,session) {
      return req.operation==='input' && !!req.trustedSession && req.trustedSession===active()?.id &&
        (currentQuestion(req, session) || (!req.attentionID && !session.attentionID && !session.requiresMacReview &&
        !session.codexAction && session.activity!=='blocked'));
    }
  };
}
module.exports.timedAccess=timedAccess;

// One pending decision per host. A disconnected caller cannot consume a later approval.
function approvalGate(window, dialog, timeout = 90000) {
  let pending;
  function cancel(connection) {
    if (pending && (connection === undefined || pending.connection === connection)) pending.controller.abort();
  }
  async function ask(connection, detail) {
    if (pending || window.isDestroyed()) return false;
    const controller = new AbortController();
    pending = {connection, controller};
    const deadline = performance.now() + timeout;
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      if (window.isMinimized()) window.restore();
      if (!window.isVisible()) window.show();
      if (!window.isFocused()) window.flashFrame(true);
      const choice = await dialog.showMessageBox(window, {
        type:'warning', message:'Allow this phone action once?',
        detail:detail+'\nCheck the active prompt and pending input. This can run code as you.',
        buttons:['Deny','Allow once'], defaultId:0, cancelId:0, signal:controller.signal
      });
      return choice.response === 1 && !controller.signal.aborted && performance.now() < deadline;
    } catch { return false; }
    finally {
      clearTimeout(timer);
      pending = null;
      if (!window.isDestroyed()) window.flashFrame(false);
    }
  }
  return {ask,cancel};
}
module.exports.approvalGate = approvalGate;

const rules = require('node:fs').existsSync(require('node:path').join(__dirname, 'CommandRules.json'))
  ? require('./CommandRules.json') : require('../../Sources/OmuxSessions/Resources/CommandRules.json');

// Describe only recognizable operations. Arguments never enter the summary.
function explain(text) {
  const command = text.trim().replace(/^\$ /,'');
  const wrapper = /^(?:rtk\s+(?:proxy\s+)?)?(?:\/bin\/)?(?:bash|sh|zsh)\s+-l?c\s+(?:'([^']*)'|"([^"]*)")$/.exec(command);
  if (wrapper) return 'Runs a shell script. These are the visible steps.\n\n' + describe(wrapper[1] ?? wrapper[2]);
  return describe(command);
}
module.exports.explain = explain;

function describe(command) {
  const notes = new Set();
  let complex = /['"\x60$\\()\n<…]|\.\.\./.test(command);
  const masked = command.replace(/\\[\s\S]|'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|\x60[^\x60]*(?:\x60|$)/g, '_');
  const parts = masked.split(/[;&|\n]/).map(part=>part.trim()).filter(Boolean);
  for (const part of parts.slice(0,6)) {
    const words = part.split(/\s+/);
    if (words[0] === 'rtk') { words.shift(); if (words[0] === 'proxy') words.shift(); }
    if (words[0] === 'sudo') { notes.add('Requests administrator privileges.'); words.shift(); }
    if (words[0] === 'env') words.shift();
    while (/^[A-Za-z_]\w*=/.test(words[0])) { words.shift(); complex = true; }
    if (words[0] === 'git' && words[1] === '-C' && words.length >= 4) {
      notes.add('Uses a different Git working folder.');
      words.splice(1,2);
    }
    const aliases = new Map([['python3','python'],['sh','bash'],['zsh','bash'],['./gradlew','gradlew'],
      ['pnpm','npm'],['yarn','npm'],['remove-item','rm'],['get-content','cat'],['get-childitem','ls']]);
    const tool = aliases.get(words[0]?.toLowerCase()) ?? words[0], verb = words[1];
    if (tool === 'git' && verb === 'push' && words.some(w=>w.startsWith('--force') || w === '-f'))
      notes.add('A forced push can overwrite remote history.');
    if (tool === 'git' && verb === 'reset' && words.includes('--hard'))
      notes.add('A hard reset discards local changes to tracked files.');
    if (tool === 'find' && words.includes('-delete')) notes.add('Deletes matching files.');
    const key = tool + ' ' + verb;
    notes.add(Object.hasOwn(rules,key) ? rules[key] : Object.hasOwn(rules,tool) ? rules[tool]
      : 'An operation could not be identified. Check the command before deciding.');
  }
  if (masked.includes('>')) notes.add('Output may be written to a file, replacing existing contents.');
  if (masked.includes('|') && !masked.includes('||')) notes.add('Output can become input to another command.');
  if (complex || parts.length > 6) notes.add('Partial explanation. Quoting, code or wrapped lines can change what runs. Check the full prompt.');
  else if (parts.length > 1) notes.add('Which steps run can depend on earlier results.');
  return [...notes].join('\n\n') || 'Check the original command. Its effects are unknown.';
}

function explainPrompt(lines) {
  if (!Array.isArray(lines) || lines.length > 4096 || lines.some(row=>typeof row !== 'string') ||
      lines.reduce((size,row)=>size + row.length,0) > 262144) return;
  const visible = lines.map(line=>line.trim());
  const start = visible.lastIndexOf('Would you like to run the following command?');
  if (start < 0 || !visible.filter(Boolean).at(-1)?.startsWith('Press enter to confirm or esc to cancel')) return;
  const prompt = visible.slice(start);
  const first = prompt.findIndex(line=>line.startsWith('$ '));
  const choice = prompt.findIndex(line=>/^[›>]?\s*\d+\. Yes, proceed \(y\)$/.test(line));
  if (first < 0 || first >= choice) return;
  const options = prompt.slice(choice + 1);
  const denial = options.some(line=>/^[›>]?\s*\d+\. No, continue without running it \(n\)$/.test(line)) ? 'n'
    : options.some(line=>/^[›>]?\s*\d+\. No, and tell Codex what to do differently \(esc\)$/.test(line)) ? '\x1b' : null;
  if (!denial) return;
  const rows = lines.slice(start+first,start+choice);
  rows[0] = rows[0].slice(rows[0].indexOf('$ ') + 2);
  while (rows.length && !rows.at(-1).trim()) rows.pop();
  const command = rows.join('\n');
  if (!command || Buffer.byteLength(command)>65536) return;
  return {command, summary:explain(command), denial, start};
}
module.exports.explainPrompt = explainPrompt;

// A decision is valid for one visible, explicitly signalled Codex prompt only.
// Keep terminal output in the host and send a random receipt token with the list.
function commandReview() {
  let pending, answered;
  function inspect(session, lines, grant) {
    if (!grant?.commands || !session.isRunning || session.codexAction!=='permission' ||
        !session.attentionID || session.attentionID===answered || !Array.isArray(lines)) {
      pending=undefined;
      return;
    }
    const prompt = explainPrompt(lines);
    if (!prompt) { pending=undefined; return; }
    const {denial,summary,start} = prompt;
    const key=JSON.stringify([session.attentionID,grant.id,lines.slice(start)]);
    if (pending?.key!==key) pending={key,denial,token:require('node:crypto').randomBytes(32).toString('base64')};
    return {summary,token:pending.token};
  }
  function decide(req,session,lines,grant) {
    const current=inspect(session,lines,grant);
    if (!current || req.trustedSession!==grant.id || req.attentionID!==session.attentionID ||
        typeof req.approveCommand!=='boolean' || req.approvalToken!==current.token) return;
    const key=req.approveCommand?'y':pending.denial;
    answered=session.attentionID;
    pending=undefined;
    return key;
  }
  return {inspect,decide,invalidate(){pending=undefined;}};
}
module.exports.commandReview=commandReview;
