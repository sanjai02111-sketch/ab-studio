/* Dessins vectoriels E87, sans ressource distante.
   Source unique : l'aperçu de l'application les dessine en direct, et
   tools/gen_layers.html en tire les images fixes de l'écran (firmware). */
(()=>{
  function circle(c,x,y,r,fill,stroke,width=1) {c.beginPath();c.arc(x,y,r,0,Math.PI*2);if(fill){c.fillStyle=fill;c.fill();}if(stroke){c.lineWidth=width;c.strokeStyle=stroke;c.stroke();}}
  // Contours des lettres (Arial Bold, hauteur 52, centrés sur 0,0) : identiques
  // sur tous les téléphones, sans dépendre des polices installées.
  const GLYPHS={
    B:'M-21.78 -26 L-0.99 -26 C3.12 -26 6.19 -25.83 8.21 -25.49 C10.23 -25.14 12.04 -24.43 13.64 -23.34 C15.23 -22.25 16.56 -20.8 17.63 -18.99 C18.69 -17.19 19.23 -15.16 19.23 -12.91 C19.23 -10.48 18.57 -8.24 17.26 -6.21 C15.94 -4.17 14.16 -2.65 11.92 -1.63 C15.09 -0.71 17.52 0.86 19.23 3.09 C20.93 5.31 21.78 7.92 21.78 10.92 C21.78 13.29 21.23 15.59 20.13 17.82 C19.03 20.06 17.53 21.84 15.62 23.18 C13.72 24.52 11.37 25.34 8.58 25.65 C6.83 25.83 2.61 25.95 -4.08 26 L-21.78 26 Z M-11.28 -17.35 L-11.28 -5.32 L-4.4 -5.32 C-0.31 -5.32 2.23 -5.38 3.23 -5.5 C5.03 -5.71 6.44 -6.33 7.47 -7.36 C8.5 -8.39 9.01 -9.74 9.01 -11.42 C9.01 -13.03 8.57 -14.34 7.68 -15.34 C6.79 -16.35 5.47 -16.95 3.72 -17.17 C2.68 -17.29 -0.31 -17.35 -5.25 -17.35 Z M-11.28 3.33 L-11.28 17.24 L-1.56 17.24 C2.22 17.24 4.62 17.13 5.64 16.92 C7.2 16.64 8.47 15.94 9.45 14.84 C10.43 13.74 10.92 12.27 10.92 10.43 C10.92 8.87 10.55 7.54 9.79 6.46 C9.03 5.37 7.94 4.58 6.51 4.08 C5.08 3.58 1.97 3.33 -2.8 3.33 Z',
    M:'M-25.11 26 L-25.11 -26 L-9.4 -26 L0.04 9.47 L9.36 -26 L25.11 -26 L25.11 26 L15.36 26 L15.36 -14.93 L5.04 26 L-5.07 26 L-15.36 -14.93 L-15.36 26 Z',
    W:'M-21.71 26 L-34.12 -26 L-23.38 -26 L-15.54 9.72 L-6.03 -26 L6.46 -26 L15.57 10.32 L23.55 -26 L34.12 -26 L21.5 26 L10.36 26 L0 -12.88 L-10.32 26 Z'
  };
  // Logo BMW classique (celui de l'E87) : cerclage chromé, anneau noir, lettres
  // blanches à -45°, 0°, +45°, quartiers bleus en haut à gauche et en bas à droite.
  function drawBMW(c) {
    const lin=(x0,y0,x1,y1,stops)=>{const g=c.createLinearGradient(x0,y0,x1,y1);stops.forEach(([o,col])=>g.addColorStop(o,col));return g;};
    // Couleurs uniformes : même luminosité en haut et en bas de l'écran.
    // Cerclages chromés : dégradé radial (symétrique tout autour), pas de diagonale.
    const rad=(r0,r1,stops)=>{const g=c.createRadialGradient(240,240,r0,240,240,r1);stops.forEach(([o,col])=>g.addColorStop(o,col));return g;};
    circle(c,240,240,236,rad(229,236,[[0,'#7d848c'],[.45,'#e9ecef'],[1,'#8a9198']]));
    circle(c,240,240,230,'#141619');
    // Anneau noir uniforme
    circle(c,240,240,228,'#1a1c20');
    // Lettres
    c.fillStyle='#f7f8f9';
    [['B',-.79],['M',0],['W',.79]].forEach(([s,a])=>{c.save();c.translate(240,240);c.rotate(a);c.translate(0,-189);c.fill(new Path2D(GLYPHS[s]));c.restore();});
    // Cerclage chromé intérieur
    circle(c,240,240,151,'#0d0e10');
    circle(c,240,240,149,rad(143,149,[[0,'#8d949b'],[.5,'#e6e9ec'],[1,'#9aa1a8']]));
    // Quartiers, couleurs pleines
    const r=143,blue='#2385d3',white='#f3f5f7';
    [blue,white,blue,white].forEach((fill,i)=>{c.beginPath();c.moveTo(240,240);c.arc(240,240,r,-Math.PI+i*Math.PI/2,-Math.PI+(i+1)*Math.PI/2);c.closePath();c.fillStyle=fill;c.fill();});
    // Séparations argentées
    c.strokeStyle='#aab2ba';c.lineWidth=2.5;c.beginPath();c.moveTo(240-r,240);c.lineTo(240+r,240);c.moveTo(240,240-r);c.lineTo(240,240+r);c.stroke();
  }

  // ---- M Performance : partie fixe, puis arc tournant et reflet ----
  function drawMStatic(c) {
    circle(c,240,240,222,null,'#1d2634',2);
    // Bloc bandes + M (0..293 x 0..112) centré horizontalement, ensemble avec le texte centré verticalement.
    c.save();c.translate(93.5,161);['#59b9ef','#3e45bc','#e94054'].forEach((color,i)=>{const x=i*39;c.fillStyle=color;c.beginPath();c.moveTo(x+40,0);c.lineTo(x+72,0);c.lineTo(x+32,112);c.lineTo(x,112);c.closePath();c.fill();});
    c.fillStyle='#f3f5f8';c.beginPath();[[130,112],[162,0],[198,0],[210,55],[255,0],[293,0],[261,112],[227,112],[248,40],[197,112],[181,112],[170,40],[150,112]].forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fill();c.restore();
    c.font='600 21px Arial, sans-serif';c.fillStyle='#bfcbd9';c.textAlign='center';c.fillText('P E R F O R M A N C E',240,320);
  }
  function drawMDynamic(c,t) {
    const a=t*.6;c.beginPath();c.arc(240,240,222,a,a+1.3);c.strokeStyle='#69b9f6';c.lineWidth=3;c.stroke();
    const x=(t*.26%1)*720-180,g=c.createLinearGradient(x-80,0,x+80,0);g.addColorStop(0,'#a7d4ff00');g.addColorStop(.5,'#a7d4ff16');g.addColorStop(1,'#a7d4ff00');c.fillStyle=g;c.fillRect(20,150,440,200);
  }
  function drawM(c,t) {drawMStatic(c);drawMDynamic(c,t);}

  // ---- Radar : fond fixe, puis balayage, échos et centre ----
  function drawRadarStatic(c) {
    const center=240,r=210;
    circle(c,center,center,r,'#04120e','#286a4f',2);
    [52,105,157].forEach(n=>circle(c,center,center,n,null,'#173c2f',1.5));
    c.strokeStyle='#194632';c.lineWidth=1;c.beginPath();c.moveTo(30,240);c.lineTo(450,240);c.moveTo(240,30);c.lineTo(240,450);c.stroke();
    for(let i=0;i<60;i++){const z=i*Math.PI/30;c.strokeStyle=i%5===0?'#459571':'#284a3b';c.beginPath();c.moveTo(240+Math.cos(z)*(i%5===0?199:205),240+Math.sin(z)*(i%5===0?199:205));c.lineTo(240+Math.cos(z)*210,240+Math.sin(z)*210);c.stroke();}
  }
  function drawRadarDynamic(c,t) {
    const a=(t*.85)%(Math.PI*2);
    for(let i=0;i<48;i++){const end=a-i*.023;c.beginPath();c.moveTo(240,240);c.arc(240,240,196,end-.025,end);c.closePath();c.fillStyle='rgba(66,239,159,'+(.28*(1-i/48))+')';c.fill();}
    c.beginPath();c.moveTo(240,240);c.lineTo(240+Math.cos(a)*197,240+Math.sin(a)*197);c.strokeStyle='#8cfdc5';c.lineWidth=2;c.stroke();
    [[-.8,122],[1.9,155],[3.8,87],[.5,61]].forEach(([angle,d])=>{const age=(a-angle+Math.PI*4)%(Math.PI*2),opacity=Math.max(.10,1-age/4);c.globalAlpha=opacity;circle(c,240+Math.cos(angle)*d,240+Math.sin(angle)*d,4,'#afffe0');circle(c,240+Math.cos(angle)*d,240+Math.sin(angle)*d,10,null,'#5cdc9b',1);});
    c.globalAlpha=1;circle(c,240,240,4,'#a6fdd0');
  }
  function drawRadar(c,t) {drawRadarStatic(c);drawRadarDynamic(c,t);}

  // ---- Regard : forme des yeux (fixe) + pupilles qui bougent + clignement ----
  function eyePath(c) {c.beginPath();c.moveTo(24,7);c.quadraticCurveTo(105,31,181,-34);c.quadraticCurveTo(152,57,72,54);c.quadraticCurveTo(36,47,24,7);c.closePath();}
  function eyesOpen(t) {const blink=t%5.8;return blink>5.52?Math.max(.03,Math.abs(blink-5.66)/.14):1;}
  function eyesShift(t) {return Math.sin(t*.75)*15;}
  function drawEyes(c,t,{pupils=true,glow=true,maskOnly=false}={}) {
    const shift=eyesShift(t),open=eyesOpen(t);
    c.save();c.translate(240,243);c.scale(1,open);
    [-1,1].forEach(side=>{c.save();c.scale(side,1);eyePath(c);
      if(maskOnly){c.fillStyle='#fff';c.fill();c.restore();return;}
      if(glow){c.shadowColor='#49aaff';c.shadowBlur=20;}c.fillStyle='#d9f3ff';c.fill();c.shadowBlur=0;
      if(pupils){c.clip();const px=99+shift*side;circle(c,px,18,27,'#238bd0');circle(c,px,18,15,'#062335');circle(c,px-7,9,5,'#dff7ff');}
      c.restore();});
    c.restore();
  }

  function frame(c,size,body) {
    c.save();c.setTransform(size/480,0,0,size/480,0,0);c.fillStyle='#000';c.fillRect(0,0,480,480);c.beginPath();c.arc(240,240,240,0,Math.PI*2);c.clip();body();c.restore();
  }
  function draw(c,size,mode,time,brightness=100) {
    frame(c,size,()=>{
      // 'off' : noir complet (mode route).
      if(mode==='bmw')drawBMW(c);else if(mode==='m')drawM(c,time);else if(mode==='radar')drawRadar(c,time);else if(mode==='eyes')drawEyes(c,time);
      if(brightness<100){c.fillStyle='rgba(0,0,0,'+(1-brightness/100)+')';c.fillRect(0,0,480,480);}
    });
  }

  // Couches fixes de l'écran (480x480, fond noir sauf eyesMask : transparent).
  const layers={
    bmw:c=>frame(c,480,()=>drawBMW(c)),
    mStatic:c=>frame(c,480,()=>drawMStatic(c)),
    radarStatic:c=>frame(c,480,()=>drawRadarStatic(c)),
    eyesBase:c=>frame(c,480,()=>drawEyes(c,0,{pupils:false})),
    eyesMask:c=>{c.clearRect(0,0,480,480);drawEyes(c,0,{maskOnly:true});}
  };

  window.EmblemRenderer={draw,layers};
})();
