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
    snapshot() {
      if (failure) return {activity:'error', attentionID};
      if (!action) return {};
      return {activity:'blocked', codexAction:action, attentionID, requiresMacReview:action !== 'question'};
    }
  };
}

if (typeof module !== 'undefined') module.exports = {codexStatus};
