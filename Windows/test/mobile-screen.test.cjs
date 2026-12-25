'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {Terminal}=require('@xterm/xterm');
const {reader}=require('../src/mobile-screen.js');

function screen(t) {
  const term=new Terminal({cols:60,rows:4,scrollback:5000,theme:{red:'#aa2244',brightRed:'#ff3355',foreground:'#eeeedd',background:'#101010'}});
  t.after(()=>term.dispose());
  return {term,read:reader(term),write:text=>new Promise(resolve=>term.write(text,resolve))};
}

test('phone frames preserve Unicode offsets, true color, indexed color, style and reverse video',async t=>{
  const {write,read}=screen(t);
  await write('😀\x1b[1;4;31mred\x1b[0m \x1b[38;2;11;22;33;48;5;21mXYZ\x1b[0m\r\n\x1b[7mab\x1b[0m\x1b[8mhidden\x1b[0m');
  const {appearance,lines}=read({styled:true});
  assert.equal(appearance.text,lines.join('\n'));
  assert.doesNotMatch(appearance.text,/hidden/);
  const [red,trueColor,inverted]=appearance.runs;
  assert.equal(red.foreground,0xff3355);
  assert.equal(red.style,3);
  assert.equal(appearance.text.slice(red.offset,red.offset+red.length),'red');
  assert.equal(trueColor.foreground,0x0b1621);
  assert.equal(trueColor.background,0x0000ff);
  assert.equal(inverted.foreground,0x101010);
  assert.equal(inverted.background,0xeeeedd);
  assert.equal(read({}).appearance,undefined);
});

test('history pages remain contiguous during writes and stale cursors fail after resize',async t=>{
  const {term,write,read}=screen(t);
  await write(Array.from({length:1020},(_,i)=>i+'\r\n').join(''));
  const live=read({history:true});
  assert.equal(live.scrollback.length,400);
  await write('more\r\n');
  const page=read({history:true,before:live.historyCursor,styled:true});
  assert.deepEqual(page.lines,[]);
  assert.equal(page.appearance,undefined);
  assert.equal(Number(page.scrollback.at(-1))+1,Number(live.scrollback[0]));
  const first=read({history:true,before:page.historyCursor});
  assert.equal(first.scrollback[0],'0');
  assert.equal(first.historyCursor,undefined);
  assert.equal(Number(first.scrollback.at(-1))+1,Number(page.scrollback[0]));
  assert.equal(read({history:true,before:'unknown'}),null);
  term.resize(40,5);
  assert.equal(read({history:true,before:live.historyCursor}),null);
});

test('bold palette follows xterm preferences and applies to the visible foreground', async t=>{
  const {term,write,read}=screen(t);
  await write('\x1b[1;31mA\x1b[0;1;7;41mB\x1b[0m');
  const bright=read({styled:true}).appearance;
  assert.equal(bright.runs[0].foreground,0xff3355);
  assert.equal(bright.runs[1].foreground,0xff3355);
  term.options.drawBoldTextInBrightColors=false;
  const normal=read({styled:true}).appearance;
  assert.equal(normal.runs[0].foreground,0xaa2244);
  assert.equal(normal.runs[1].foreground,0xaa2244);
});

test('the last allowed style run keeps all its characters',async t=>{
  const {term,write,read}=screen(t);
  term.resize(101,20);
  await write('\x1b[31mA\x1b[32mB'.repeat(900)+'C');
  const {runs}=read({styled:true}).appearance;
  assert.equal(runs.length,1800);
  assert.equal(runs.at(-1).length,2);
});
