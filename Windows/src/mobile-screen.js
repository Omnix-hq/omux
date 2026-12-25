'use strict';

// Preserve xterm's UTF-16 offsets for the Android and Apple clients.
const mobileScreen = (() => {
  const names='black red green yellow blue magenta cyan white brightBlack brightRed brightGreen brightYellow brightBlue brightMagenta brightCyan brightWhite'.split(' ');
  const defaults=[0x2e3436,0xcc0000,0x4e9a06,0xc4a000,0x3465a4,0x75507b,0x06989a,0xd3d7cf,
    0x555753,0xef2929,0x8ae234,0xfce94f,0x729fcf,0xad7fa8,0x34e2e2,0xeeeeec];
  const rgb=(value,fallback)=>/^#[\da-f]{6}$/i.test(value) ? parseInt(value.slice(1),16) : fallback;
  function palette(index,theme) {
    if (index<16) return rgb(theme[names[index]],defaults[index]);
    if (index>=232) return (8+10*(index-232))*0x010101;
    const level=n=>n===0 ? 0 : 55+40*n;
    const i=index-16;
    return (level(Math.floor(i/36))<<16) | (level(Math.floor(i/6)%6)<<8) | level(i%6);
  }

  function historyText(line,cell) {
    let text='';
    for (let col=0;col<line.length;col++) {
      if (!line.getCell(col,cell) || !cell.getWidth()) continue;
      text+=cell.isInvisible() ? ' '.repeat(cell.getWidth()) : cell.getChars() || ' ';
    }
    return text.trimEnd();
  }

  function viewport(terminal,styled) {
    const buffer=terminal.buffer.active;
    const theme=terminal.options.theme ?? {};
    const ink=rgb(theme.foreground,0xffffff), paper=rgb(theme.background,0);
    const brightBold=terminal.options.drawBoldTextInBrightColors;
    const lines=[], runs=[];
    let offset=0;
    const cell=buffer.getNullCell();
    for (let row=0;row<terminal.rows;row++) {
      const line=buffer.getLine(buffer.baseY+row);
      let text='';
      for (let col=0;line && col<line.length;col++) {
        if (!line.getCell(col,cell) || !cell.getWidth()) continue;
        const chars=cell.isInvisible() ? ' '.repeat(cell.getWidth()) : cell.getChars() || ' ';
        if (styled) {
          const inverse=cell.isInverse();
          const fgIndex=inverse ? cell.getBgColor() : cell.getFgColor();
          const indexed=inverse ? cell.isBgPalette() : cell.isFgPalette();
          let fg=cell.isFgDefault()?ink:cell.isFgRGB()?cell.getFgColor():palette(cell.getFgColor(),theme);
          let bg=cell.isBgDefault()?paper:cell.isBgRGB()?cell.getBgColor():palette(cell.getBgColor(),theme);
          if (inverse) [fg,bg]=[bg,fg];
          if (indexed && brightBold && cell.isBold() && fgIndex<8) fg=palette(fgIndex+8,theme);
          const style=(cell.isBold()?1:0)|(cell.isUnderline()?2:0)|(cell.isItalic()?64:0)|(cell.isStrikethrough()?128:0);
          if (fg!==ink || bg!==paper || style) {
            const start=offset+text.length;
            const last=runs.at(-1);
            if (last && last.offset+last.length===start && last.foreground===fg && last.background===bg && last.style===style)
              last.length+=chars.length;
            else if (runs.length<1800) runs.push({offset:start,length:chars.length,foreground:fg,background:bg,style});
          }
        }
        text+=chars;
      }
      const last=runs.at(-1);
      const keep=last ? Math.max(0,last.offset+last.length-offset) : 0;
      const trimmed=text.slice(0,Math.max(keep,text.trimEnd().length));
      lines.push(trimmed);
      offset+=trimmed.length+1;
    }
    const appearance=styled ? {text:lines.join('\n'),foreground:ink,background:paper,runs} : undefined;
    return {lines,appearance};
  }

  // A marker follows the first returned line as new output trims the buffer.
  // A cursor belongs to this pane and becomes invalid after reflow or eviction.
  function reader(terminal) {
    const cursors=new Map();
    function clear() {
      for (const marker of cursors.values()) marker.dispose();
      cursors.clear();
    }
    const resize=terminal.onResize(clear);
    function cursor(line) {
      for (const [id,marker] of cursors) {
        if (marker.isDisposed) cursors.delete(id);
        else if (marker.line===line) return id;
      }
      const buffer=terminal.buffer.active;
      const marker=terminal.registerMarker(line-buffer.baseY-buffer.cursorY);
      if (!marker) return;
      if (cursors.size>=32) {
        const [old,first]=cursors.entries().next().value;
        first.dispose();
        cursors.delete(old);
      }
      const id=crypto.randomUUID();
      cursors.set(id,marker);
      return id;
    }
    function read({before,styled,history}) {
      const buffer=terminal.buffer.active;
      const marker=before && cursors.get(before);
      if (before && (!marker || marker.isDisposed || buffer.type!=='normal')) return null;
      const frame=before ? {lines:[]} : viewport(terminal,styled);
      if (!history || buffer.type!=='normal') return frame;
      let row=before ? marker.line : buffer.baseY;
      let budget=90000;
      const rows=[],cell=buffer.getNullCell();
      while (row>0 && rows.length<400) {
        const line=buffer.getLine(row-1);
        if (!line) break;
        const text=historyText(line,cell);
        budget-=text.length+2;
        if (budget<0) break;
        rows.push(text);
        row--;
      }
      frame.scrollback=rows.reverse();
      if (row>0 && rows.length) frame.historyCursor=cursor(row);
      return frame;
    }
    read.dispose=()=>{clear();resize.dispose();};
    return read;
  }
  return {reader};
})();
if (typeof module!=='undefined') module.exports=mobileScreen;
