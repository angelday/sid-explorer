const path = require("path"), here = f => path.join(__dirname, "..", f);
// instrument mode: the voices not being played must stay silent and never read song patterns
const {Player}=require(here("src/engine.js"));const fs=require("fs");
const P=new Player(fs.readFileSync(here("tunes/Tour_De_Force.sid")));
const buf=new Float32Array(960);
let runs=0, fails=[];
for (const [k,p] of P.rip.parts.entries()) { if (!p.voices.length) continue;
  for (const u of P.usage(k)) for (let j=0;j<3;j++) {
    P.jamStart(k); runs++;
    const gates=[0,0,0]; let prev=P.chip.v.map(v=>v.ctrl&1), stray=0, maxOrd=0, frames=0;
    const tick=n=>{for(let f=0;f<n;f++){P.jamStep();P.chip.render(buf,0,960);frames++;
      P.chip.v.forEach((v,i)=>{const g=v.ctrl&1; if(g&&!prev[i]) gates[i]++; prev[i]=g;});
      p.voices.forEach(v=>{const ptr=P.mem[v.ptrOp]|P.mem[v.ptrOp+1]<<8; if(ptr<0x300||ptr>0x330) stray++; maxOrd=Math.max(maxOrd,P.mem[v.ordPos]);});}};
    tick(6);
    for (let n=0;n<30;n++){ P.jamNoteOn(j,24+(n*5)%36,u.ins,n%4===3); tick(n%3?4:12); if(n%2) {P.jamNoteOff(j); tick(n%5?3:10);} }
    P.jamNoteOff(j); tick(30);
    const other=gates.filter((g,i)=>i!==j&&g).length, open=P.chip.v[j].ctrl&1;
    if (other||stray||maxOrd>1||open) fails.push(`part ${k+1} ins ${u.ins} voice ${j+1}: gate-ons ${gates} stray ${stray} maxOrd ${maxOrd} open ${open}`);
  }}
// a note held on one voice while another plays: it keeps sounding, is not struck again
P.jamStart(0); const ins=P.usage(0)[0].ins; let strikes=0, pg=P.chip.v[0].ctrl&1;
const run=n=>{for(let f=0;f<n;f++){P.jamStep();P.chip.render(buf,0,960);const g=P.chip.v[0].ctrl&1;if(g&&!pg)strikes++;pg=g;}};
run(6); P.jamNoteOn(0,36,ins,false); run(10); const held=P.chip.v[0].ctrl&1;
for(let n=0;n<8;n++){P.jamNoteOn(1,40+n,ins,false);run(6);P.jamNoteOff(1);run(4);}
console.log(`${runs} part × instrument × voice runs, ${fails.length} failures`); fails.slice(0,10).forEach(f=>console.log(" ",f));
console.log(`held voice 1 while voice 2 played 8 notes: gate ${P.chip.v[0].ctrl&1 && held ? "still on" : "OFF"}, struck ${strikes} time(s)`);
