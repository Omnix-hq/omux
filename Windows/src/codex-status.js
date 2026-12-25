'use strict';

// xterm assembles complete OSC records even across split PTY reads.
function codexStatus() {
  let failure = false, active = false, working = false, titleQuestion = false, explicit, action, attentionID;
  return {
    update(kind, value) {
      if (kind === 'status' && value === 'state=clear') {
        failure = active = working = titleQuestion = false;
        explicit = undefined;
      } else if (kind === 'title') {
        titleQuestion = /^(?:● )?\[(?: ! | \. |!)\] Action Required(?:$| \|)/.test(value);
      } else if (kind === 'status') {
        const match = /^state=blocked:app=codex:kind=(question|permission|auth)$/.exec(value);
        if (!match && !/^state=(working|idle|done|error):app=codex$/.test(value)) return;
        failure = value === 'state=error:app=codex';
        active = true;
        working = value === 'state=working:app=codex';
        if (!working) titleQuestion = false;
        explicit = match?.[1];
      } else return;
      const next = active ? (explicit ?? (working && titleQuestion ? 'question' : undefined)) : undefined;
      if (!next && !failure) attentionID = undefined;
      else if (action !== next || !attentionID) attentionID = crypto.randomUUID();
      action = next;
    },
    awaitingPrompt() { return titleQuestion && !explicit && !failure; },
    snapshot() {
      if (failure) return {activity:'error', attentionID};
      if (!action) return {};
      return {activity:'blocked', codexAction:action, attentionID, requiresMacReview:action !== 'question'};
    }
  };
}

// Join only xterm soft wraps. A hard newline separates prompt fields.
function promptRows(terminal) {
  const buffer=terminal.buffer.active;
  const lines=[];
  for (let row=0;row<terminal.rows;row++) {
    const line=buffer.getLine(buffer.baseY+row);
    if (line?.isWrapped && lines.length) lines[lines.length-1]+=line.translateToString(false);
    else lines.push(line?.translateToString(false) ?? '');
  }
  return lines.map(line=>line.trimEnd());
}

// Text can flag a local review, never authorize a remote permission decision.
function visibleApproval(lines) {
  const rows=lines.map(row=>row.trim()).filter(Boolean);
  const start=rows.lastIndexOf('Would you like to run the following command?');
  if (start<0 || !rows.at(-1).startsWith('Press enter to confirm or esc to cancel')) return false;
  const command=rows.findIndex((line,i)=>i>start && line.startsWith('$ '));
  const yes=rows.findIndex((line,i)=>i>command && /^[›>]?\s*\d+\. Yes, proceed \(y\)$/.test(line));
  return command>start && yes>command && rows.slice(yes+1).some(line=>
    /^[›>]?\s*\d+\. No, (?:continue without running it \(n\)|and tell Codex what to do differently \(esc\))$/.test(line));
}

if (typeof module !== 'undefined') module.exports = {codexStatus,visibleApproval,promptRows};
